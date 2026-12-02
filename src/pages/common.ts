// 页面共享工具:DOM 构建、场景参数、辅助线框
import type { App } from '../state';
import type { SceneParams } from '../gpu';
import { frustumCorners } from '../projector';
import { deg2rad, type Mat4, type Vec3 } from '../math';

export const PROJ_COLORS: Vec3[] = [
  [0.95, 0.45, 0.40], [0.45, 0.90, 0.50], [0.45, 0.65, 0.95], [0.90, 0.85, 0.40],
];

export function h(tag: string, attrs: Record<string, any> = {}, ...children: (Node | string)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v);
  }
  for (const c of children) el.append(c);
  return el;
}

export function row(label: string, ...controls: HTMLElement[]): HTMLElement {
  return h('div', { class: 'row' }, h('label', {}, label), ...controls);
}

export function numInput(value: number, onChange: (v: number) => void, step = 0.1): HTMLInputElement {
  const inp = h('input', { type: 'number', value: String(value), step: String(step) }) as HTMLInputElement;
  inp.addEventListener('change', () => { const v = parseFloat(inp.value); if (!isNaN(v)) onChange(v); });
  return inp;
}

export function slider(value: number, min: number, max: number, step: number, onInput: (v: number) => void): { wrap: HTMLElement; set(v: number): void } {
  const inp = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) }) as HTMLInputElement;
  const val = h('span', { class: 'val' }, String(value));
  inp.addEventListener('input', () => { const v = parseFloat(inp.value); val.textContent = String(v); onInput(v); });
  return { wrap: h('div', { style: 'display:flex;flex:1;gap:8px;align-items:center' }, inp, val), set(v: number) { inp.value = String(v); val.textContent = String(v); } };
}

export function moonDir(azimuthDeg: number, elevationDeg: number): Vec3 {
  const az = deg2rad(azimuthDeg), el = deg2rad(elevationDeg);
  return [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
}

export function sceneFromProject(app: App, viewProj: Mat4, camPos: Vec3, mode: number, selProj = 0, heatRef = 2.5): SceneParams {
  const p = app.state.project!;
  const lamps = p.ambient.lamps.filter(l => l.on).slice(0, 4);
  return {
    viewProj, camPos,
    exposure: 1.2,
    moonDir: moonDir(p.ambient.moonAzimuth, p.ambient.moonElevation),
    moonInt: p.ambient.moonIntensity,
    moonColor: [0.75, 0.82, 1.0],
    lamps,
    feather: p.feather,
    numProj: app.state.projectors.filter(x => x.enabled).length,
    mode, selProj,
    projBrightness: p.projBrightness,
    heatRef,
  };
}

/** 辅助线:地面网格 + 投影机视锥 + 路灯标记 */
export function buildHelperLines(app: App, showFrustums: boolean): { data: Float32Array; count: number } {
  const verts: number[] = [];
  const push = (a: Vec3, b: Vec3, c: Vec3) => verts.push(...a, ...c, ...b, ...c);

  // 地面网格(每 5m)
  const gc: Vec3 = [0.22, 0.24, 0.28];
  for (let i = -14; i <= 14; i++) {
    push([i * 5, 0.02, -40], [i * 5, 0.02, 80], gc);
    push([-70, 0.02, i * 5], [70, 0.02, i * 5], gc);
  }
  // 中轴线(观众中心参考)
  push([0, 0.03, 0], [0, 0.03, 80], [0.5, 0.5, 0.3]);

  const projs = app.state.projectors.filter(p => p.enabled).slice(0, 4);
  if (showFrustums) {
    projs.forEach((p, i) => {
      const col = PROJ_COLORS[i % 4];
      const lines = frustumCorners(p);
      for (let k = 0; k < lines.length; k += 2) push(lines[k], lines[k + 1], col);
    });
  }
  // 路灯
  for (const l of app.state.project?.ambient.lamps ?? []) {
    if (!l.on) continue;
    const c: Vec3 = [1, 0.85, 0.5];
    push([l.pos[0], 0, l.pos[2]], l.pos, c);
    push([l.pos[0] - 0.5, l.pos[1], l.pos[2]], [l.pos[0] + 0.5, l.pos[1], l.pos[2]], c);
    push([l.pos[0], l.pos[1], l.pos[2] - 0.5], [l.pos[0], l.pos[1], l.pos[2] + 0.5], c);
  }
  return { data: new Float32Array(verts), count: verts.length / 6 };
}

export interface Page {
  el: HTMLElement;
  frame?: (dt: number, now: number) => void;
  onHide?: () => void;
}
