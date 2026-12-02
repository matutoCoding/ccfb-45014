// 网格数据、程序化门楼模型、OBJ / 点云导入导出
import { ZONES, ZONE_ENV } from './types';

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;      // 立面 UV(以中心观众位正投影定义,保证直线不弯)
  zones: Uint32Array;
  indices: Uint32Array;
  bounds: { min: [number, number, number]; max: [number, number, number] };
}

// ---------- 网格构建辅助 ----------
class Builder {
  pos: number[] = []; nrm: number[] = []; idx: number[] = []; zone: number[] = [];
  vert() { return this.pos.length / 3; }
  // 添加一个四边形(两个三角形),自动算法线
  quad(a: number[], b: number[], c: number[], d: number[], zone: number) {
    const n = quadNormal(a, b, c);
    const base = this.vert();
    for (const p of [a, b, c, d]) { this.pos.push(...p); this.nrm.push(...n); this.zone.push(zone); }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  tri(a: number[], b: number[], c: number[], zone: number) {
    const n = quadNormal(a, b, c);
    const base = this.vert();
    for (const p of [a, b, c]) { this.pos.push(...p); this.nrm.push(...n); this.zone.push(zone); }
    this.idx.push(base, base + 1, base + 2);
  }
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, zone: number) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], zone); // 前
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], zone); // 后
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], zone); // 左
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z0], zone); // 右
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], zone); // 顶
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], zone); // 底
  }
  cylinder(cx: number, cz: number, r: number, y0: number, y1: number, seg: number, zone: number) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const p00 = [cx + r * Math.cos(a0), y0, cz + r * Math.sin(a0)];
      const p01 = [cx + r * Math.cos(a1), y0, cz + r * Math.sin(a1)];
      const p10 = [cx + r * Math.cos(a0), y1, cz + r * Math.sin(a0)];
      const p11 = [cx + r * Math.cos(a1), y1, cz + r * Math.sin(a1)];
      this.quad(p00, p01, p11, p10, zone);
    }
  }
  // 参数曲面:fn(u,v)->[x,y,z],nu×nv 网格
  surface(nu: number, nv: number, fn: (u: number, v: number) => number[], zone: number) {
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u0 = i / nu, u1 = (i + 1) / nu, v0 = j / nv, v1 = (j + 1) / nv;
      this.quad(fn(u0, v0), fn(u1, v0), fn(u1, v1), fn(u0, v1), zone);
    }
  }
}

function quadNormal(a: number[], b: number[], c: number[]): number[] {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

// zone id 与 ZONES 数组对应
const Z = { roof: 0, dougong: 1, wall: 2, column: 3, plaque: 4, base: 5 };

// ---------- 程序化门楼 ----------
// 面阔 22m,台基高 2m,城台高 6m,斗拱层 1m,屋顶总高约 12.5m,立面朝 +Z
export function buildGateTower(): MeshData {
  const b = new Builder();

  // 广场地面(环境,不接收投影内容)
  b.quad([-70, 0, -40], [70, 0, -40], [70, 0, 80], [-70, 0, 80], ZONE_ENV);

  // 台基:两层须弥座
  b.box(0, 0.6, 0, 24, 1.2, 12, Z.base);
  b.box(0, 1.5, 0, 22.5, 0.8, 10.5, Z.base);
  // 台阶(正面)
  for (let i = 0; i < 4; i++) b.box(0, 0.25 + i * 0.45, 6.6 - i * 0.45, 6, 0.5 + i * 0.0, 1.0, Z.base);

  // 城台墙体(带门洞): y 2~8, 宽 16, 深 4 (z -2..2);门洞宽 4,从台基面 y=2 起高 4.5
  const wallTop = 8, doorW = 4, doorH = 4.5;
  b.box(-5, (2 + wallTop) / 2, 0, 6, wallTop - 2, 4, Z.wall);   // 左墙
  b.box(5, (2 + wallTop) / 2, 0, 6, wallTop - 2, 4, Z.wall);    // 右墙
  b.box(0, (2 + doorH + wallTop) / 2, 0, doorW, wallTop - doorH - 2, 4, Z.wall); // 门洞上方

  // 门柱(檐柱),立在台基上 y2~8
  const colX = [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5];
  for (const x of colX) {
    b.cylinder(x, 2.35, 0.32, 2, 8, 10, Z.column);
    b.cylinder(x, -2.35, 0.32, 2, 8, 10, Z.column);
  }

  // 斗拱层: y 8~9.6,沿面阔每 1.5m 一朵,三层出挑
  for (let x = -8.25; x <= 8.25; x += 1.5) {
    for (let t = 0; t < 3; t++) {
      const y = 8.15 + t * 0.42;
      const protrude = 0.4 * (t + 1);
      const w = 1.0 + 0.45 * t;
      // 前檐斗拱(出挑向 +Z)
      b.box(x, y, 2.3 + protrude / 2, w, 0.36, protrude + 0.3, Z.dougong);
      // 后檐斗拱
      b.box(x, y, -2.3 - protrude / 2, w, 0.36, protrude + 0.3, Z.dougong);
    }
    // 斗拱间垫拱板
    b.box(x, 8.0, 2.3, 1.2, 0.25, 0.5, Z.dougong);
    b.box(x, 8.0, -2.3, 1.2, 0.25, 0.5, Z.dougong);
  }
  // 山面斗拱(两侧)
  for (let z = -1.5; z <= 1.5; z += 1.5) {
    for (let t = 0; t < 3; t++) {
      const y = 8.15 + t * 0.42, protrude = 0.4 * (t + 1), w = 1.0 + 0.45 * t;
      b.box(8.4 + protrude / 2, y, z, protrude + 0.3, 0.36, w, Z.dougong);
      b.box(-8.4 - protrude / 2, y, z, protrude + 0.3, 0.36, w, Z.dougong);
    }
  }

  // 匾额(挂在两层檐之间的墙面上)
  b.box(0, 6.9, 2.12, 3.6, 1.2, 0.2, Z.plaque);

  // 屋顶:庑殿顶,檐口 y≈9.9,屋脊 y≈12.6,凹曲线坡面。
  // 前后两坡的 x 随高度向屋脊范围压缩,端部自然形成山花坡面,屋顶闭合。
  const eaveY = 9.9, ridgeY = 12.6, eaveX = 10.5, eaveZ = 5.8, ridgeHalfX = 7;
  const curve = (s: number) => eaveY + (ridgeY - eaveY) * Math.pow(s, 1.7); // 凹曲屋面
  const taper = (x: number, v: number) => x * (1 + (ridgeHalfX / eaveX - 1) * v);
  // 前坡
  b.surface(24, 8, (u, v) => {
    const x = -eaveX + u * 2 * eaveX;
    return [taper(x, v), curve(v), eaveZ * (1 - v)];
  }, Z.roof);
  // 后坡
  b.surface(24, 8, (u, v) => {
    const x = eaveX - u * 2 * eaveX;
    return [taper(x, v), curve(v), -eaveZ * (1 - v)];
  }, Z.roof);
  // 正脊与鸱吻
  b.box(0, ridgeY + 0.25, 0, 2 * ridgeHalfX + 0.6, 0.5, 0.6, Z.roof);
  b.box(ridgeHalfX + 0.2, ridgeY + 0.55, 0, 0.6, 1.1, 0.7, Z.roof);
  b.box(-ridgeHalfX - 0.2, ridgeY + 0.55, 0, 0.6, 1.1, 0.7, Z.roof);
  // 檐口瓦当(一排小圆当)
  for (let x = -eaveX + 0.3; x <= eaveX - 0.3; x += 0.6) {
    b.cylinder(x, eaveZ + 0.05, 0.09, eaveY - 0.05, eaveY + 0.12, 6, Z.roof);
  }

  return finalize(b);
}

function finalize(b: Builder): MeshData {
  const positions = new Float32Array(b.pos);
  const normals = new Float32Array(b.nrm);
  const zones = new Uint32Array(b.zone);
  const indices = new Uint32Array(b.idx);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k]);
      max[k] = Math.max(max[k], positions[i + k]);
    }
  }
  // 立面 UV:以建筑主体(不含地面)在中心观众位的正投影定义
  // u 沿面阔(x),v 沿高度(y)。凹进处与凸出处共享 (x,y) 投影坐标,
  // 与物理投影一致;从正面中心看,UV 直线即画面直线。
  const uvs = new Float32Array(zones.length * 2);
  const bx0 = -11, bx1 = 11, by0 = 0, by1 = 13.2; // 建筑主体范围
  for (let i = 0; i < zones.length; i++) {
    uvs[i * 2] = (positions[i * 3] - bx0) / (bx1 - bx0);
    uvs[i * 2 + 1] = (positions[i * 3 + 1] - by0) / (by1 - by0);
  }
  return { positions, normals, uvs, zones, indices, bounds: { min, max } };
}

// ---------- 序列化(存 IndexedDB) ----------
export function serializeMesh(m: MeshData): ArrayBuffer {
  const header = new Uint32Array([5, m.positions.length, m.normals.length, m.uvs.length, m.zones.length, m.indices.length]);
  const total = header.byteLength + m.positions.byteLength + m.normals.byteLength + m.uvs.byteLength + m.zones.byteLength + m.indices.byteLength + 24;
  const buf = new ArrayBuffer(total);
  const u8 = new Uint8Array(buf);
  let o = 0;
  const put = (arr: ArrayBufferView) => { u8.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), o); o += arr.byteLength; };
  put(header); put(m.positions); put(m.normals); put(m.uvs); put(m.zones); put(m.indices);
  put(new Float32Array(m.bounds.min)); put(new Float32Array(m.bounds.max));
  return buf;
}

export function deserializeMesh(buf: ArrayBuffer): MeshData {
  const header = new Uint32Array(buf, 0, 6);
  let o = 24;
  const take = (T: any, n: number) => { const a = new T(buf, o, n); o += a.byteLength; return a; };
  const positions = take(Float32Array, header[1]);
  const normals = take(Float32Array, header[2]);
  const uvs = take(Float32Array, header[3]);
  const zones = take(Uint32Array, header[4]);
  const indices = take(Uint32Array, header[5]);
  const min = Array.from(take(Float32Array, 3)) as [number, number, number];
  const max = Array.from(take(Float32Array, 3)) as [number, number, number];
  return { positions, normals, uvs, zones, indices, bounds: { min, max } };
}

// ---------- OBJ 导入 ----------
export function parseOBJ(text: string): MeshData {
  const vs: number[][] = [], vns: number[][] = [];
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [], zone: number[] = [];
  let curZone = 2; // 默认墙体
  const zoneOfName = (name: string): number => {
    const i = ZONES.findIndex(z => name.includes(z));
    return i >= 0 ? i : curZone;
  };
  const vertMap = new Map<string, number>();
  const addVert = (spec: string): number => {
    const cached = vertMap.get(spec);
    if (cached !== undefined) return cached;
    const [vi, , ni] = spec.split('/').map(s => parseInt(s));
    const p = vs[vi > 0 ? vi - 1 : vs.length + vi];
    const n = ni ? vns[ni > 0 ? ni - 1 : vns.length + ni] : null;
    const id = pos.length / 3;
    pos.push(p[0], p[1], p[2]);
    nrm.push(...(n ?? [0, 1, 0]));
    zone.push(curZone);
    vertMap.set(spec, id);
    return id;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('v ')) vs.push(line.slice(2).trim().split(/\s+/).map(Number));
    else if (line.startsWith('vn ')) vns.push(line.slice(3).trim().split(/\s+/).map(Number));
    else if (line.startsWith('o ') || line.startsWith('g ')) curZone = zoneOfName(line.slice(2).trim());
    else if (line.startsWith('f ')) {
      const ids = line.slice(2).trim().split(/\s+/).map(addVert);
      for (let i = 1; i + 1 < ids.length; i++) idx.push(ids[0], ids[i], ids[i + 1]);
    }
  }
  // 无法线则按面重算
  if (!vns.length) {
    nrm.length = 0;
    const acc = new Float32Array(pos.length);
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) { acc[k] += nx; acc[k + 1] += ny; acc[k + 2] += nz; }
    }
    for (let i = 0; i < acc.length; i += 3) {
      const l = Math.hypot(acc[i], acc[i + 1], acc[i + 2]) || 1;
      nrm.push(acc[i] / l, acc[i + 1] / l, acc[i + 2] / l);
    }
  }
  const b = new Builder();
  b.pos = pos; b.nrm = nrm; b.idx = idx; b.zone = zone;
  return finalize(b);
}

// ---------- OBJ 导出 ----------
export function exportOBJ(m: MeshData, name: string): string {
  const lines = [`o ${name}`];
  for (let i = 0; i < m.positions.length; i += 3)
    lines.push(`v ${m.positions[i].toFixed(4)} ${m.positions[i + 1].toFixed(4)} ${m.positions[i + 2].toFixed(4)}`);
  for (let i = 0; i < m.normals.length; i += 3)
    lines.push(`vn ${m.normals[i].toFixed(4)} ${m.normals[i + 1].toFixed(4)} ${m.normals[i + 2].toFixed(4)}`);
  let cur = -1;
  for (let i = 0; i < m.indices.length; i += 3) {
    const z = m.zones[m.indices[i]];
    if (z !== cur) { cur = z; lines.push(`g ${ZONES[z] ?? '环境'}`); }
    const a = m.indices[i] + 1, b = m.indices[i + 1] + 1, c = m.indices[i + 2] + 1;
    lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
  }
  return lines.join('\n');
}

// ---------- 点云导入(.xyz / .ply ascii) ----------
export function parsePointCloud(text: string): { positions: Float32Array; colors: Float32Array } {
  const pos: number[] = [], col: number[] = [];
  const lines = text.split('\n');
  let isPly = false, headerDone = true, vertexCount = 0, seen = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('ply')) { isPly = true; headerDone = false; continue; }
    if (isPly && !headerDone) {
      if (line.startsWith('element vertex')) vertexCount = parseInt(line.split(/\s+/)[2]);
      if (line === 'end_header') headerDone = true;
      continue;
    }
    const parts = line.split(/[\s,]+/).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some(isNaN)) continue;
    pos.push(parts[0], parts[1], parts[2]);
    if (parts.length >= 6) {
      const s = Math.max(parts[3], parts[4], parts[5]) > 1 ? 255 : 1;
      col.push(parts[3] / s, parts[4] / s, parts[5] / s);
    } else col.push(0.7, 0.7, 0.7);
    if (isPly && ++seen >= vertexCount) break;
  }
  return { positions: new Float32Array(pos), colors: new Float32Array(col) };
}
