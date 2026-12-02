// 投影机模型:视锥计算、投射比换算、视锥线框
import { perspective, lookAt, mat4Mul, sub, norm, len, dist, type Vec3, type Mat4 } from './math';
import type { ProjectorRec } from './types';

export function projectorViewProj(p: ProjectorRec): Mat4 {
  const d = Math.max(dist(p.pos, p.target), 0.1);
  const hHalf = Math.atan(1 / (2 * p.throwRatio));          // 水平半视角
  const vHalf = Math.atan(Math.tan(hHalf) * (p.resY / p.resX));
  const proj = perspective(vHalf * 2, p.resX / p.resY, Math.max(0.5, d * 0.2), d * 2.5 + 60);
  return mat4Mul(proj, lookAt(p.pos, p.target));
}

export function imageWidthAt(p: ProjectorRec, distance?: number): number {
  const d = distance ?? dist(p.pos, p.target);
  return d / p.throwRatio;
}

// 视锥线框(近/远截面矩形 + 四条棱 + 光轴线),返回 xyz 序列
export function frustumCorners(p: ProjectorRec): Vec3[] {
  const d = dist(p.pos, p.target);
  const fwd = norm(sub(p.target, p.pos));
  const up0: Vec3 = [0, 1, 0];
  const r = norm([fwd[1] * up0[2] - fwd[2] * up0[1], fwd[2] * up0[0] - fwd[0] * up0[2], fwd[0] * up0[1] - fwd[1] * up0[0]]);
  const u: Vec3 = [r[1] * fwd[2] - r[2] * fwd[1], r[2] * fwd[0] - r[0] * fwd[2], r[0] * fwd[1] - r[1] * fwd[0]];
  const hHalf = Math.atan(1 / (2 * p.throwRatio));
  const vHalf = Math.atan(Math.tan(hHalf) * (p.resY / p.resX));
  const corner = (dist2: number, sx: number, sy: number): Vec3 => {
    const w = Math.tan(hHalf) * dist2 * sx, h = Math.tan(vHalf) * dist2 * sy;
    return [
      p.pos[0] + fwd[0] * dist2 + r[0] * w + u[0] * h,
      p.pos[1] + fwd[1] * dist2 + r[1] * w + u[1] * h,
      p.pos[2] + fwd[2] * dist2 + r[2] * w + u[2] * h,
    ];
  };
  const near = Math.max(1, d * 0.25), far = d * 1.4;
  const c = (dd: number) => [corner(dd, -1, -1), corner(dd, 1, -1), corner(dd, 1, 1), corner(dd, -1, 1)];
  const cn = c(near), cf = c(far);
  const lines: Vec3[] = [];
  const quad = (q: Vec3[]) => { for (let i = 0; i < 4; i++) lines.push(q[i], q[(i + 1) % 4]); };
  quad(cn); quad(cf);
  for (let i = 0; i < 4; i++) lines.push(cn[i], cf[i]);
  lines.push(p.pos, p.target); // 光轴
  return lines;
}

// 估算立面照度(lux): 流明 / 覆盖面积
export function estimateLux(p: ProjectorRec): number {
  const d = dist(p.pos, p.target);
  const w = imageWidthAt(p, d);
  const h = w * (p.resY / p.resX);
  return p.lumens / Math.max(w * h, 0.01);
}

export function fmt(v: number, digits = 1): string {
  return v.toLocaleString('zh-CN', { maximumFractionDigits: digits });
}
export { len, sub, dist };
