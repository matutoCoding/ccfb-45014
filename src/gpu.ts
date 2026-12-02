// WebGPU 渲染器:投影机深度预渲染 + 观众视角投影融合合成 + 照度分析
import { MAX_PROJ, compositeWGSL, depthWGSL, lineWGSL, pointWGSL } from './shaders';
import type { MeshData } from './mesh';
import type { Mat4, Vec3 } from './math';

export interface ProjGPU { viewProj: Mat4; gain: number; }

export interface SceneParams {
  viewProj: Mat4;
  camPos: Vec3;
  exposure: number;
  moonDir: Vec3;
  moonInt: number;
  moonColor: Vec3;
  lamps: { pos: Vec3; intensity: number; color: Vec3 }[];
  feather: number;
  numProj: number;
  mode: number;      // 0最终 1热力图 2覆盖数 3单机权重 4照度分析 5单机分析
  selProj: number;
  projBrightness: number;
  heatRef: number;
}

export interface AnalysisStats {
  buildingPx: number;
  coveredPx: number;
  coverFrac: number;        // 立面覆盖率
  overlap: { mean: number; min: number; max: number; errPct: number } | null;
  overall: { mean: number; min: number; max: number; errPct: number } | null;
  ambientMean: number;      // 环境光照度均值(任意单位)
  soloMean?: number;        // 单机分析时的平均投递照度
}

const CONTENT_SIZE = 1024;
const ANALYSIS_W = 512, ANALYSIS_H = 320;

export class Renderer {
  device!: GPUDevice;
  queue!: GPUQueue;
  format!: GPUTextureFormat;

  private meshVB: GPUBuffer | null = null;
  private meshIB: GPUBuffer | null = null;
  private indexCount = 0;

  private depthTex!: GPUTexture;          // 投影机阴影图数组
  private depthLayerViews: GPUTextureView[] = [];
  private depthArrayView!: GPUTextureView;
  private contentTex!: GPUTexture;
  private contentView!: GPUTextureView;

  private sceneUB!: GPUBuffer;
  private projUB!: GPUBuffer;
  private depthUBs: GPUBuffer[] = [];
  private camUB!: GPUBuffer;

  private compositeBG!: GPUBindGroup;
  private analysisBG!: GPUBindGroup;
  private depthBGs: GPUBindGroup[] = [];
  private camBG!: GPUBindGroup;

  private compositePipe!: GPURenderPipeline;
  private analysisPipe!: GPURenderPipeline;
  private depthPipe!: GPURenderPipeline;
  private linePipe!: GPURenderPipeline;
  private pointPipe!: GPURenderPipeline;

  private lineVB!: GPUBuffer;
  private lineCapacity = 32768; // 顶点数
  private pointVB: GPUBuffer | null = null;
  private pointCount = 0;

  private sceneDepth: GPUTexture | null = null;
  private sceneDepthView: GPUTextureView | null = null;
  private sceneDepthSize = [0, 0];

  private analysisTex!: GPUTexture;
  private analysisDepth!: GPUTexture;
  private readbackBuf!: GPUBuffer;

  private contexts = new Map<HTMLCanvasElement, GPUCanvasContext>();

  static async create(): Promise<Renderer> {
    const r = new Renderer();
    if (!navigator.gpu) throw new Error('WebGPU 不可用');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('无法获取 WebGPU 适配器');
    r.device = await adapter.requestDevice();
    r.queue = r.device.queue;
    r.format = navigator.gpu.getPreferredCanvasFormat();
    r.initResources();
    return r;
  }

  private initResources() {
    const d = this.device;

    this.depthTex = d.createTexture({
      size: [1024, 1024, MAX_PROJ], format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    for (let i = 0; i < MAX_PROJ; i++)
      this.depthLayerViews.push(this.depthTex.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 }));
    this.depthArrayView = this.depthTex.createView({ dimension: '2d-array' });

    this.contentTex = d.createTexture({
      size: [CONTENT_SIZE, CONTENT_SIZE, 6], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.contentView = this.contentTex.createView({ dimension: '2d-array' });

    this.sceneUB = d.createBuffer({ size: 272, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.projUB = d.createBuffer({ size: 272, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.camUB = d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    for (let i = 0; i < MAX_PROJ; i++)
      this.depthUBs.push(d.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));

    this.lineVB = d.createBuffer({ size: this.lineCapacity * 24, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });

    this.analysisTex = d.createTexture({
      size: [ANALYSIS_W, ANALYSIS_H], format: 'rgba32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    this.analysisDepth = d.createTexture({
      size: [ANALYSIS_W, ANALYSIS_H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.readbackBuf = d.createBuffer({
      size: ANALYSIS_W * ANALYSIS_H * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    // ---- 管线 ----
    const compositeMod = d.createShaderModule({ code: compositeWGSL });
    const depthMod = d.createShaderModule({ code: depthWGSL });
    const lineMod = d.createShaderModule({ code: lineWGSL });
    const pointMod = d.createShaderModule({ code: pointWGSL });

    const meshLayout: GPUVertexBufferLayout[] = [{
      arrayStride: 36,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x2' },
        { shaderLocation: 3, offset: 32, format: 'uint32' },
      ],
    }];
    const depthStencil: GPUDepthStencilState = {
      format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less',
    };

    this.compositePipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: { module: compositeMod, entryPoint: 'vs', buffers: meshLayout },
      fragment: { module: compositeMod, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil,
    });
    this.analysisPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: { module: compositeMod, entryPoint: 'vs', buffers: meshLayout },
      fragment: { module: compositeMod, entryPoint: 'fs', targets: [{ format: 'rgba32float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil,
    });
    this.depthPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: { module: depthMod, entryPoint: 'vs', buffers: [meshLayout[0]] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil,
    });
    const lineLayout: GPUVertexBufferLayout[] = [{
      arrayStride: 24,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
      ],
    }];
    this.linePipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: { module: lineMod, entryPoint: 'vs', buffers: lineLayout },
      fragment: { module: lineMod, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'line-list' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });
    this.pointPipe = d.createRenderPipeline({
      layout: 'auto',
      vertex: { module: pointMod, entryPoint: 'vs', buffers: lineLayout },
      fragment: { module: pointMod, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'point-list' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });

    // ---- 绑定组 ----
    const cmpSampler = d.createSampler({ compare: 'less' });
    const contentSampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.compositeBG = d.createBindGroup({
      layout: this.compositePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.sceneUB } },
        { binding: 1, resource: { buffer: this.projUB } },
        { binding: 2, resource: this.depthArrayView },
        { binding: 3, resource: cmpSampler },
        { binding: 4, resource: this.contentView },
        { binding: 5, resource: contentSampler },
      ],
    });
    // 分析管线用 auto layout,绑定组布局应与合成管线一致(同 shader),仍单独创建以确保兼容
    this.analysisBG = d.createBindGroup({
      layout: this.analysisPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.sceneUB } },
        { binding: 1, resource: { buffer: this.projUB } },
        { binding: 2, resource: this.depthArrayView },
        { binding: 3, resource: cmpSampler },
        { binding: 4, resource: this.contentView },
        { binding: 5, resource: contentSampler },
      ],
    });
    this.depthBGs = this.depthUBs.map(buf => d.createBindGroup({
      layout: this.depthPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: buf } }],
    }));
    this.camBG = d.createBindGroup({
      layout: this.linePipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.camUB } }],
    });
  }

  contextFor(canvas: HTMLCanvasElement): GPUCanvasContext {
    let ctx = this.contexts.get(canvas);
    if (!ctx) {
      ctx = canvas.getContext('webgpu') as GPUCanvasContext;
      ctx.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });
      this.contexts.set(canvas, ctx);
    }
    return ctx;
  }

  setMesh(mesh: MeshData) {
    const d = this.device;
    this.meshVB?.destroy(); this.meshIB?.destroy();
    const n = mesh.zones.length;
    const inter = new ArrayBuffer(n * 36);
    const f = new Float32Array(inter);
    const u = new Uint32Array(inter);
    for (let i = 0; i < n; i++) {
      f[i * 9] = mesh.positions[i * 3]; f[i * 9 + 1] = mesh.positions[i * 3 + 1]; f[i * 9 + 2] = mesh.positions[i * 3 + 2];
      f[i * 9 + 3] = mesh.normals[i * 3]; f[i * 9 + 4] = mesh.normals[i * 3 + 1]; f[i * 9 + 5] = mesh.normals[i * 3 + 2];
      f[i * 9 + 6] = mesh.uvs[i * 2]; f[i * 9 + 7] = mesh.uvs[i * 2 + 1];
      u[i * 9 + 8] = mesh.zones[i];
    }
    this.meshVB = d.createBuffer({ size: inter.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.queue.writeBuffer(this.meshVB, 0, inter);
    this.meshIB = d.createBuffer({ size: mesh.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.queue.writeBuffer(this.meshIB, 0, mesh.indices as Uint32Array<ArrayBuffer>);
    this.indexCount = mesh.indices.length;
  }

  setPointCloud(positions: Float32Array, colors: Float32Array) {
    this.pointVB?.destroy(); this.pointVB = null; this.pointCount = 0;
    const n = positions.length / 3;
    if (!n) return;
    const inter = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) {
      inter[i * 6] = positions[i * 3]; inter[i * 6 + 1] = positions[i * 3 + 1]; inter[i * 6 + 2] = positions[i * 3 + 2];
      inter[i * 6 + 3] = colors[i * 3]; inter[i * 6 + 4] = colors[i * 3 + 1]; inter[i * 6 + 5] = colors[i * 3 + 2];
    }
    this.pointVB = this.device.createBuffer({ size: inter.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.queue.writeBuffer(this.pointVB, 0, inter);
    this.pointCount = n;
  }

  uploadZoneContent(zone: number, source: TexImageSource) {
    this.queue.copyExternalImageToTexture(
      { source },
      { texture: this.contentTex, origin: [0, 0, zone] },
      [CONTENT_SIZE, CONTENT_SIZE],
    );
  }

  private writeSceneUniforms(scene: SceneParams, projs: ProjGPU[]) {
    const buf = new ArrayBuffer(272);
    const f = new Float32Array(buf);
    f.set(scene.viewProj, 0);
    f.set([scene.camPos[0], scene.camPos[1], scene.camPos[2], scene.exposure], 16);
    f.set([scene.moonDir[0], scene.moonDir[1], scene.moonDir[2], scene.moonInt], 20);
    f.set([scene.moonColor[0], scene.moonColor[1], scene.moonColor[2], Math.min(scene.lamps.length, 4)], 24);
    f.set([scene.feather, scene.numProj, scene.mode, scene.selProj], 28);
    f.set([scene.projBrightness, scene.heatRef, 0, 0], 32);
    for (let i = 0; i < 4; i++) {
      const l = scene.lamps[i];
      f.set(l ? [l.pos[0], l.pos[1], l.pos[2], l.intensity] : [0, 0, 0, 0], 36 + i * 4);
      f.set(l ? [l.color[0], l.color[1], l.color[2], 0] : [0, 0, 0, 0], 52 + i * 4);
    }
    this.queue.writeBuffer(this.sceneUB, 0, buf);

    const pb = new ArrayBuffer(272);
    const pf = new Float32Array(pb);
    for (let i = 0; i < MAX_PROJ; i++) {
      if (projs[i]) pf.set(projs[i].viewProj, i * 16);
      else pf.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], i * 16);
    }
    for (let i = 0; i < MAX_PROJ; i++) pf[64 + i] = projs[i]?.gain ?? 0;
    this.queue.writeBuffer(this.projUB, 0, pb);

    for (let i = 0; i < MAX_PROJ; i++)
      if (projs[i]) this.queue.writeBuffer(this.depthUBs[i], 0, projs[i].viewProj as Float32Array<ArrayBuffer>);

    this.queue.writeBuffer(this.camUB, 0, scene.viewProj as Float32Array<ArrayBuffer>);
  }

  private ensureSceneDepth(w: number, h: number) {
    if (this.sceneDepthSize[0] === w && this.sceneDepthSize[1] === h) return;
    this.sceneDepth?.destroy();
    this.sceneDepth = this.device.createTexture({
      size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.sceneDepthView = this.sceneDepth.createView();
    this.sceneDepthSize = [w, h];
  }

  /** 渲染一帧:先各投影机深度,再合成主画面,再叠加线框/点云 */
  render(ctx: GPUCanvasContext, canvas: HTMLCanvasElement, scene: SceneParams, projs: ProjGPU[],
    lines?: { data: Float32Array; count: number }) {
    if (!this.meshVB || !this.meshIB) return;
    this.writeSceneUniforms(scene, projs);

    const enc = this.device.createCommandEncoder();

    // 1. 投影机深度预渲染
    for (let i = 0; i < Math.min(scene.numProj, MAX_PROJ); i++) {
      const pass = enc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: this.depthLayerViews[i], depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store',
        },
      });
      pass.setPipeline(this.depthPipe);
      pass.setBindGroup(0, this.depthBGs[i]);
      pass.setVertexBuffer(0, this.meshVB);
      pass.setIndexBuffer(this.meshIB, 'uint32');
      pass.drawIndexed(this.indexCount);
      pass.end();
    }

    // 2. 主画面
    const w = canvas.width, h = canvas.height;
    this.ensureSceneDepth(w, h);
    const pass = enc.beginRenderPass({
      colorAttachments: [{
        view: ctx.getCurrentTexture().createView(),
        clearValue: { r: 0.03, g: 0.035, b: 0.05, a: 1 }, loadOp: 'clear', storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.sceneDepthView!, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store',
      },
    });
    pass.setPipeline(this.compositePipe);
    pass.setBindGroup(0, this.compositeBG);
    pass.setVertexBuffer(0, this.meshVB);
    pass.setIndexBuffer(this.meshIB, 'uint32');
    pass.drawIndexed(this.indexCount);

    if (lines && lines.count > 0) {
      this.queue.writeBuffer(this.lineVB, 0, lines.data as Float32Array<ArrayBuffer>, 0, Math.min(lines.count, this.lineCapacity) * 6);
      pass.setPipeline(this.linePipe);
      pass.setBindGroup(0, this.camBG);
      pass.setVertexBuffer(0, this.lineVB);
      pass.draw(Math.min(lines.count, this.lineCapacity));
    }
    if (this.pointVB && this.pointCount) {
      pass.setPipeline(this.pointPipe);
      pass.setBindGroup(0, this.camBG);
      pass.setVertexBuffer(0, this.pointVB);
      pass.draw(this.pointCount);
    }
    pass.end();
    this.queue.submit([enc.finish()]);
  }

  /** 离屏照度分析(中心观众位),返回均匀性统计。soloIdx>=0 时只开该台投影机 */
  async analyze(scene: SceneParams, projs: ProjGPU[], soloIdx = -1): Promise<AnalysisStats> {
    const s = { ...scene, mode: soloIdx >= 0 ? 5 : 4, selProj: soloIdx >= 0 ? soloIdx : 0 };
    this.writeSceneUniforms(s, projs);
    const enc = this.device.createCommandEncoder();
    for (let i = 0; i < Math.min(scene.numProj, MAX_PROJ); i++) {
      const pass = enc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: this.depthLayerViews[i], depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store',
        },
      });
      pass.setPipeline(this.depthPipe);
      pass.setBindGroup(0, this.depthBGs[i]);
      pass.setVertexBuffer(0, this.meshVB!);
      pass.setIndexBuffer(this.meshIB!, 'uint32');
      pass.drawIndexed(this.indexCount);
      pass.end();
    }
    const pass = enc.beginRenderPass({
      colorAttachments: [{
        view: this.analysisTex.createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.analysisDepth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store',
      },
    });
    pass.setPipeline(this.analysisPipe);
    pass.setBindGroup(0, this.analysisBG);
    pass.setVertexBuffer(0, this.meshVB!);
    pass.setIndexBuffer(this.meshIB!, 'uint32');
    pass.drawIndexed(this.indexCount);
    pass.end();
    enc.copyTextureToBuffer(
      { texture: this.analysisTex },
      { buffer: this.readbackBuf, bytesPerRow: ANALYSIS_W * 16 },
      [ANALYSIS_W, ANALYSIS_H],
    );
    this.queue.submit([enc.finish()]);

    await this.readbackBuf.mapAsync(GPUMapMode.READ);
    const data = new Float32Array(this.readbackBuf.getMappedRange());
    const stats = this.computeStats(data, soloIdx);
    this.readbackBuf.unmap();
    return stats;
  }

  private computeStats(data: Float32Array, soloIdx: number): AnalysisStats {
    let buildingPx = 0, coveredPx = 0;
    const ov: number[] = []; const all: number[] = [];
    let ambSum = 0, ambN = 0;
    for (let i = 0; i < data.length; i += 4) {
      const delivered = data[i], cover = data[i + 1], zone = data[i + 2], amb = data[i + 3];
      if (zone < 0.5) continue; // 非建筑表面
      buildingPx++;
      ambSum += amb; ambN++;
      if (cover >= 0.5) {
        coveredPx++;
        all.push(delivered);
        if (cover >= 1.5) ov.push(delivered);
      }
    }
    const stat = (arr: number[]) => {
      if (!arr.length) return null;
      let mean = 0, min = Infinity, max = -Infinity;
      for (const v of arr) { mean += v; min = Math.min(min, v); max = Math.max(max, v); }
      mean /= arr.length;
      return { mean, min, max, errPct: mean > 1e-6 ? ((max - min) / mean) * 100 : 0 };
    };
    const result: AnalysisStats = {
      buildingPx, coveredPx,
      coverFrac: buildingPx ? coveredPx / buildingPx : 0,
      overlap: stat(ov),
      overall: stat(all),
      ambientMean: ambN ? ambSum / ambN : 0,
    };
    if (soloIdx >= 0) {
      const soloArr: number[] = [];
      for (let i = 0; i < data.length; i += 4)
        if (data[i + 2] >= 0.5 && data[i + 1] >= 0.5) soloArr.push(data[i]);
      result.soloMean = stat(soloArr)?.mean ?? 0;
    }
    return result;
  }
}
