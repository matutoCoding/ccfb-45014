// WGSL 着色器:投影机深度、投影融合合成、线条、点云
// 融合核心思想:每台投影机按"到投射画面边缘的距离"计算羽化权重,
// 所有覆盖该像素的投影机权重归一化(Σw=1),重叠区亮度天然均匀。

export const MAX_PROJ = 4;

const sceneStruct = /* wgsl */`
struct SceneU {
  viewProj: mat4x4f,
  camPos_exp: vec4f,      // xyz=相机位置, w=曝光
  moonDir_int: vec4f,     // xyz=指向月光方向, w=月光强度
  moonCol_lamps: vec4f,   // rgb=月光颜色, w=路灯数量
  params: vec4f,          // x=融合带宽, y=投影机数量, z=显示模式, w=选中投影机
  params2: vec4f,         // x=投影整体亮度, y=热力图参考亮度, z=保留, w=保留
  lampPos: array<vec4f,4>,   // xyz=位置, w=强度
  lampColor: array<vec4f,4>, // rgb=颜色
};
struct ProjU {
  mats: array<mat4x4f, ${MAX_PROJ}>,
  gains: vec4f,
};
@group(0) @binding(0) var<uniform> scene: SceneU;
@group(0) @binding(1) var<uniform> projU: ProjU;
`;

export const depthWGSL = /* wgsl */`
struct DepthU { m: mat4x4f };
@group(0) @binding(0) var<uniform> du: DepthU;
@vertex fn vs(@location(0) pos: vec3f) -> @builtin(position) vec4f {
  return du.m * vec4f(pos, 1.0);
}
`;

export const compositeWGSL = sceneStruct + /* wgsl */`
@group(0) @binding(2) var depthTex: texture_depth_2d_array;
@group(0) @binding(3) var cmpSamp: sampler_comparison;
@group(0) @binding(4) var contentTex: texture_2d_array<f32>;
@group(0) @binding(5) var contentSamp: sampler;

struct VIn {
  @location(0) pos: vec3f,
  @location(1) nrm: vec3f,
  @location(2) uv: vec2f,
  @location(3) zone: u32,
};
struct VOut {
  @builtin(position) cp: vec4f,
  @location(0) wp: vec3f,
  @location(1) nrm: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(flat) zone: u32,
};

@vertex fn vs(in: VIn) -> VOut {
  var o: VOut;
  o.cp = scene.viewProj * vec4f(in.pos, 1.0);
  o.wp = in.pos; o.nrm = in.nrm; o.uv = in.uv; o.zone = in.zone;
  return o;
}

fn albedoOf(zone: u32) -> vec3f {
  switch zone {
    case 0u: { return vec3f(0.26, 0.25, 0.24); } // 屋顶瓦
    case 1u: { return vec3f(0.38, 0.32, 0.24); } // 斗拱
    case 2u: { return vec3f(0.46, 0.30, 0.24); } // 墙体
    case 3u: { return vec3f(0.48, 0.16, 0.13); } // 柱子
    case 4u: { return vec3f(0.16, 0.26, 0.46); } // 匾额
    case 5u: { return vec3f(0.42, 0.42, 0.44); } // 台基
    default: { return vec3f(0.16, 0.16, 0.17); } // 广场地面
  }
}

fn heatRamp(t: f32) -> vec3f {
  let x = clamp(t, 0.0, 1.0);
  let c0 = vec3f(0.05, 0.05, 0.25);
  let c1 = vec3f(0.10, 0.45, 0.75);
  let c2 = vec3f(0.15, 0.75, 0.35);
  let c3 = vec3f(0.95, 0.85, 0.25);
  let c4 = vec3f(0.90, 0.20, 0.15);
  if (x < 0.25) { return mix(c0, c1, x * 4.0); }
  if (x < 0.5)  { return mix(c1, c2, (x - 0.25) * 4.0); }
  if (x < 0.75) { return mix(c2, c3, (x - 0.5) * 4.0); }
  return mix(c3, c4, (x - 0.75) * 4.0);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let mode = i32(scene.params.z);
  let selProj = i32(scene.params.w);
  let numProj = i32(scene.params.y);
  let feather = max(scene.params.x, 1e-3);

  // 节目内容(按立面 UV 采样,几何校正的关键:凹进处画面不断裂)
  let zc = min(in.zone, 5u);
  let content = textureSample(contentTex, contentSamp, in.uv, i32(zc)).rgb;

  // 逐投影机:视锥内判定 + 阴影图遮挡 + 边缘羽化权重
  var sumW = 0.0;
  var sumWG = 0.0;
  var cover = 0.0;
  var wSel = 0.0;
  for (var i = 0u; i < ${MAX_PROJ}u; i++) {
    if (i >= u32(numProj)) { break; }
    let c = projU.mats[i] * vec4f(in.wp, 1.0);
    let cw = max(c.w, 1e-4);
    let ndc = c.xyz / cw;
    let uv = ndc.xy * vec2f(0.5, -0.5) + vec2f(0.5);
    let inside = f32(c.w > 0.0)
      * f32(ndc.x > -1.0 && ndc.x < 1.0 && ndc.y > -1.0 && ndc.y < 1.0)
      * f32(ndc.z > 0.0 && ndc.z < 1.0);
    let vis = textureSampleCompare(depthTex, cmpSamp,
      clamp(uv, vec2f(0.0), vec2f(1.0)), i32(i), clamp(ndc.z - 0.002, 0.0, 1.0));
    let dEdge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    var wi = smoothstep(0.0, feather, dEdge) * inside * vis;
    if (mode == 5 && i != u32(selProj)) { wi = 0.0; } // 单机分析模式
    let g = projU.gains[i];
    sumW += wi;
    sumWG += wi * g;
    cover += step(0.001, wi);
    if (i == u32(selProj)) { wSel = wi; }
  }

  // 归一化:重叠区 Σw=1,亮度均匀
  let normGain = sumWG / max(sumW, 1e-4);
  let onBuilding = f32(in.zone <= 5u);
  var proj = vec3f(0.0);
  if (sumW > 1e-4 && in.zone <= 5u) {
    proj = content * normGain * scene.params2.x;
  }

  // 环境光:月光(方向光) + 路灯(点光)
  let n = normalize(in.nrm);
  let albedo = albedoOf(in.zone);
  var amb = albedo * 0.05 * scene.moonDir_int.w; // 天空微光
  amb += albedo * scene.moonCol_lamps.rgb * scene.moonDir_int.w
       * max(dot(n, scene.moonDir_int.xyz), 0.0);
  let nLamp = i32(scene.moonCol_lamps.w);
  for (var i = 0; i < 4; i++) {
    if (i >= nLamp) { break; }
    let lp = scene.lampPos[i];
    let L = lp.xyz - in.wp;
    let att = lp.w * 60.0 / (60.0 + dot(L, L));
    amb += albedo * scene.lampColor[i].rgb * att * max(dot(n, normalize(L)), 0.0);
  }

  let lumW = vec3f(0.2126, 0.7152, 0.0722);

  if (mode == 4 || mode == 5) {
    // 分析模式:线性输出 照度/覆盖数/部位/环境光,不做色调映射
    let delivered = select(0.0, normGain, sumW > 1e-4) * onBuilding;
    let soloW = select(0.0, wSel * projU.gains[u32(selProj)], sumW > 1e-4) * onBuilding;
    let r = select(delivered, soloW, mode == 5);
    return vec4f(r, cover, f32(in.zone + 1u) * onBuilding, dot(amb, lumW));
  }

  let lit = proj + amb;
  if (mode == 1) { // 亮度热力图
    let lum = dot(lit, lumW);
    return vec4f(heatRamp(lum / max(scene.params2.y, 1e-3)), 1.0);
  }
  if (mode == 2) { // 覆盖数
    if (in.zone > 5u) { return vec4f(0.08, 0.08, 0.09, 1.0); }
    if (cover < 0.5) { return vec4f(0.02, 0.02, 0.03, 1.0); }
    if (cover < 1.5) { return vec4f(0.1, 0.7, 0.3, 1.0); }
    if (cover < 2.5) { return vec4f(0.9, 0.8, 0.15, 1.0); }
    return vec4f(0.9, 0.25, 0.2, 1.0);
  }
  if (mode == 3) { // 选中投影机权重
    return vec4f(vec3f(wSel), 1.0);
  }
  // 最终画面:简单色调映射 + gamma
  let expv = scene.camPos_exp.w;
  let mapped = vec3f(1.0) - exp(-lit * expv);
  return vec4f(pow(mapped, vec3f(1.0 / 2.2)), 1.0);
}
`;

export const lineWGSL = /* wgsl */`
struct CamU { viewProj: mat4x4f };
@group(0) @binding(0) var<uniform> cam: CamU;
struct VOut { @builtin(position) cp: vec4f, @location(0) col: vec3f };
@vertex fn vs(@location(0) pos: vec3f, @location(1) col: vec3f) -> VOut {
  var o: VOut;
  o.cp = cam.viewProj * vec4f(pos, 1.0);
  o.col = col;
  return o;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f { return vec4f(in.col, 1.0); }
`;

export const pointWGSL = /* wgsl */`
struct CamU { viewProj: mat4x4f };
@group(0) @binding(0) var<uniform> cam: CamU;
struct VOut { @builtin(position) cp: vec4f, @location(0) col: vec3f };
@vertex fn vs(@location(0) pos: vec3f, @location(1) col: vec3f) -> VOut {
  var o: VOut;
  o.cp = cam.viewProj * vec4f(pos, 1.0);
  o.col = col;
  return o;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f { return vec4f(in.col, 1.0); }
`;
