// 观众视角页:广场任意站位、环境光(月光/路灯)影响、对比度评估
import { App } from '../state';
import { FreeCamera } from '../controls';
import { h, row, slider, sceneFromProject, buildHelperLines, type Page } from './common';
import { lookAt, perspective, mat4Mul, type Vec3 } from '../math';

const PRESETS: { name: string; pos: Vec3; yaw: number; pitch: number }[] = [
  { name: '中心位', pos: [0, 1.7, 38], yaw: Math.PI, pitch: 0.1 },
  { name: '左侧位', pos: [-20, 1.7, 30], yaw: Math.PI - 0.55, pitch: 0.1 },
  { name: '右侧位', pos: [20, 1.7, 30], yaw: Math.PI + 0.55, pitch: 0.1 },
  { name: '近处', pos: [0, 1.7, 15], yaw: Math.PI, pitch: 0.35 },
  { name: '远处', pos: [0, 1.7, 65], yaw: Math.PI, pitch: 0.02 },
  { name: '高角度', pos: [8, 12, 30], yaw: Math.PI + 0.2, pitch: -0.1 },
];

export function audiencePage(app: App, refresh: () => void): Page {
  const cam = new FreeCamera();
  const saved = app.state.project!.audienceCam;
  cam.pos = [...saved.pos]; cam.yaw = saved.yaw; cam.pitch = saved.pitch;

  const canvas = h('canvas', { class: 'gl' }) as HTMLCanvasElement;
  let mode = 0;
  let contrastInfo = h('div', { class: 'hint' }, '点击「评估对比度」查看环境光影响');

  const sidebar = h('div', { class: 'sidebar' });
  sidebar.append(h('h3', {}, '站位预设'));
  const presetBar = h('div', { class: 'toolbar' });
  for (const p of PRESETS) {
    presetBar.append(h('button', {
      class: 'btn', onclick: () => { cam.pos = [...p.pos]; cam.yaw = p.yaw; cam.pitch = p.pitch; },
    }, p.name));
  }
  sidebar.append(presetBar);
  sidebar.append(h('p', { class: 'hint' }, '拖拽转向 · WASD 移动 · Q/E 升降 · Shift 加速'));

  sidebar.append(h('h3', {}, '显示模式'));
  const modeBar = h('div', { class: 'toolbar' });
  const modeDefs: [number, string][] = [[0, '最终画面'], [1, '亮度热力图'], [2, '覆盖数']];
  const modeBtns: HTMLButtonElement[] = [];
  for (const [m, label] of modeDefs) {
    const b = h('button', { class: 'btn' + (m === 0 ? ' primary' : ''), onclick: () => {
      mode = m as number;
      modeBtns.forEach((x, i) => x.className = 'btn' + (i === m ? ' primary' : ''));
    } }, label as string) as HTMLButtonElement;
    modeBtns.push(b); modeBar.append(b);
  }
  sidebar.append(modeBar);

  // ---- 环境光 ----
  const amb = app.state.project!.ambient;
  sidebar.append(h('h3', {}, '环境光'));
  const moonS = slider(amb.moonIntensity, 0, 1, 0.01, v => { amb.moonIntensity = v; app.saveProject(); });
  sidebar.append(row('月光强度', moonS.wrap));
  const moonElS = slider(amb.moonElevation, 5, 85, 1, v => { amb.moonElevation = v; app.saveProject(); });
  sidebar.append(row('月亮高度角°', moonElS.wrap));
  const moonAzS = slider(amb.moonAzimuth, 0, 360, 5, v => { amb.moonAzimuth = v; app.saveProject(); });
  sidebar.append(row('月亮方位角°', moonAzS.wrap));

  const lampBox = h('div');
  sidebar.append(row('路灯', lampBox));
  amb.lamps.forEach((l, i) => {
    const chk = h('input', { type: 'checkbox' }) as HTMLInputElement;
    chk.checked = l.on;
    chk.addEventListener('change', () => { l.on = chk.checked; app.saveProject(); });
    const s = slider(l.intensity, 0, 1.5, 0.05, v => { l.intensity = v; app.saveProject(); });
    lampBox.append(h('div', { style: 'display:flex;align-items:center;gap:4px;flex:1' },
      chk, h('span', { class: 'hint', style: 'flex:0 0 40px' }, `灯${i + 1}`), s.wrap));
  });
  sidebar.append(h('div', { class: 'toolbar' },
    h('button', {
      class: 'btn', onclick: async () => {
        if (amb.lamps.length >= 4) return;
        amb.lamps.push({ pos: [0, 6, 24], intensity: 0.5, color: [1, 0.85, 0.6], on: true });
        await app.saveProject(); refresh();
      },
    }, '+ 路灯')));

  sidebar.append(h('h3', {}, '环境光影响评估'));
  sidebar.append(h('div', { class: 'toolbar' }, h('button', {
    class: 'btn primary',
    onclick: async (e: Event) => {
      if (!app.renderer) return;
      const btn = e.target as HTMLButtonElement;
      btn.textContent = '评估中…';
      try {
        // 从当前站位视角分析投影照度与环境光照度
        const aspect = canvas.width / Math.max(canvas.height, 1);
        const scene = sceneFromProject(app, cam.viewProj(aspect), cam.pos, 4);
        const st = await app.renderer.analyze(scene, app.projGPUList());
        const proj = st.overall?.mean ?? 0;
        const ambL = st.ambientMean;
        const ratio = ambL > 1e-5 ? (proj + ambL) / ambL : Infinity;
        contrastInfo.innerHTML = '';
        contrastInfo.append(
          h('div', {}, `投影照度(相对):${proj.toFixed(3)}`),
          h('div', {}, `环境光照度(相对):${ambL.toFixed(3)}`),
          h('div', { class: ratio > 10 ? 'good' : ratio > 3 ? 'warn' : 'bad' },
            `等效对比度 ≈ ${isFinite(ratio) ? ratio.toFixed(1) : '∞'} : 1 ` +
            (ratio > 10 ? '(效果清晰)' : ratio > 3 ? '(勉强可看,建议降低环境光或加大流明)' : '(会被环境光淹没)')),
        );
      } finally { btn.textContent = '评估对比度'; }
    },
  }, '评估对比度')));
  sidebar.append(contrastInfo);

  const posLabel = h('div', { class: 'hint' }, '');
  const viewport = h('div', { class: 'viewport' }, canvas,
    h('div', { class: 'overlay' }, h('div', {}, '观众视角'), posLabel));
  cam.attach(viewport);
  const el = h('div', { class: 'page' }, sidebar, viewport);

  let saveTimer = 0;
  return {
    el,
    frame(dt) {
      const r = app.renderer; if (!r || !app.state.project) return;
      cam.update(dt);
      const dpr = Math.min(devicePixelRatio, 2);
      const w = canvas.clientWidth * dpr | 0, hh = canvas.clientHeight * dpr | 0;
      if (w && (canvas.width !== w || canvas.height !== hh)) { canvas.width = w; canvas.height = hh; }
      if (!canvas.width) return;
      posLabel.textContent = `站位 (${cam.pos[0].toFixed(1)}, ${cam.pos[1].toFixed(1)}, ${cam.pos[2].toFixed(1)})`;
      saveTimer += dt;
      if (saveTimer > 2) {
        saveTimer = 0;
        const p = app.state.project;
        p.audienceCam = { pos: [...cam.pos], yaw: cam.yaw, pitch: cam.pitch };
        app.saveProject();
      }
      const ctx = r.contextFor(canvas);
      const scene = sceneFromProject(app, cam.viewProj(canvas.width / canvas.height), cam.pos, mode);
      r.render(ctx, canvas, scene, app.projGPUList(), buildHelperLines(app, false));
    },
  };
}
