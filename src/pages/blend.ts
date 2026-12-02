// 融合校正页:边缘融合、增益校准、均匀性测量、直线检测(中心观众位)
import { App } from '../state';
import { lookAt, perspective, mat4Mul, transformPoint, type Vec3 } from '../math';
import { h, row, slider, sceneFromProject, buildHelperLines, type Page } from './common';
import type { AnalysisStats } from '../gpu';

const CENTER_POS: Vec3 = [0, 1.7, 38];
const CENTER_TGT: Vec3 = [0, 6.5, 0];

export function blendPage(app: App, refresh: () => void): Page {
  const canvas = h('canvas', { class: 'gl' }) as HTMLCanvasElement;
  const overlay = h('div', { class: 'overlay right', style: 'min-width:230px' });
  const svgOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svgOverlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:none';

  let mode = 0;
  let selProj = 0;
  let showRefLines = false;
  let lastStats: AnalysisStats | null = null;
  let measuring = false;

  const sidebar = h('div', { class: 'sidebar' });
  sidebar.append(h('h3', {}, '显示模式'));
  const modeBtns: HTMLButtonElement[] = [];
  const modes: [number, string][] = [[0, '最终画面'], [1, '亮度热力图'], [2, '覆盖数'], [3, '单机权重']];
  const modeBar = h('div', { class: 'toolbar' });
  for (const [m, label] of modes) {
    const b = h('button', { class: 'btn' + (m === 0 ? ' primary' : ''), onclick: () => {
      mode = m as number;
      modeBtns.forEach((x, i) => x.className = 'btn' + (i === m ? ' primary' : ''));
    } }, label as string) as HTMLButtonElement;
    modeBtns.push(b); modeBar.append(b);
  }
  sidebar.append(modeBar);

  sidebar.append(h('h3', {}, '边缘融合'));
  const featherS = slider(app.state.project!.feather, 0.02, 0.4, 0.01, v => {
    app.state.project!.feather = v; app.saveProject();
  });
  sidebar.append(row('融合带宽度', featherS.wrap));
  sidebar.append(h('p', { class: 'hint' }, '融合带内多台投影机权重平滑过渡且归一化(Σw=1),重叠区亮度自动均匀。'));

  sidebar.append(h('h3', {}, '单机增益与开关'));
  const gainBox = h('div');
  sidebar.append(gainBox);
  function renderGains() {
    gainBox.innerHTML = '';
    app.state.projectors.forEach((p, i) => {
      const s = slider(p.gain, 0.2, 2, 0.01, v => { p.gain = v; app.saveProjector(p); });
      const chk = h('input', { type: 'checkbox' }) as HTMLInputElement;
      chk.checked = p.enabled;
      chk.addEventListener('change', () => { p.enabled = chk.checked; app.saveProjector(p); });
      gainBox.append(row('', chk, h('span', { style: 'flex:0 0 90px' }, p.name.replace('投影机 ', '')), s.wrap));
      if (i === selProj) void 0;
    });
  }
  renderGains();

  sidebar.append(h('h3', {}, '自动校准'));
  const calibBtn = h('button', {
    class: 'btn primary',
    onclick: async () => {
      if (!app.renderer || measuring) return;
      measuring = true; calibBtn.textContent = '校准中…';
      try {
        const projs = app.projGPUList();
        const enabledIdx = app.state.projectors.map((p, i) => p.enabled ? i : -1).filter(i => i >= 0).slice(0, 4);
        const means: number[] = [];
        for (let k = 0; k < projs.length; k++) {
          const st = await app.renderer.analyze(centerScene(4, k), projs, k);
          means.push(st.soloMean ?? 0);
        }
        const target = Math.min(...means.filter(m => m > 1e-6));
        if (isFinite(target) && target > 0) {
          means.forEach((m, k) => {
            if (m > 1e-6) {
              const rec = app.state.projectors[enabledIdx[k]];
              rec.gain = Math.round(rec.gain * (target / m) * 1000) / 1000;
              app.saveProjector(rec);
            }
          });
        }
        renderGains();
        await measure();
      } finally {
        measuring = false; calibBtn.textContent = '自动校准增益';
      }
    },
  }, '自动校准增益') as HTMLButtonElement;
  sidebar.append(h('p', { class: 'hint' }, '逐台测量实际投递照度,把各台增益拉齐到最暗一台,消除单机亮度差。'), calibBtn);

  sidebar.append(h('h3', {}, '均匀性测量(中心观众位)'));
  const measureBtn = h('button', { class: 'btn primary', onclick: () => measure() }, '测量亮度均匀性') as HTMLButtonElement;
  const kpiBox = h('div', { class: 'kpi' });
  sidebar.append(h('div', { class: 'toolbar' }, measureBtn), kpiBox);

  const refChk = h('input', { type: 'checkbox' }) as HTMLInputElement;
  refChk.addEventListener('change', () => {
    showRefLines = refChk.checked;
    svgOverlay.style.display = showRefLines ? 'block' : 'none';
    if (showRefLines) drawRefLines();
  });
  sidebar.append(h('h3', {}, '几何校正检验'));
  sidebar.append(h('div', { class: 'checkline' }, refChk, h('span', {}, '叠加理想直线参考(2m 网格)')));
  sidebar.append(h('p', { class: 'hint' },
    '内容按立面 UV 贴图(以中心观众位正投影定义),斗拱凹进处画面连续不断;从中心位看,墙面网格横平竖直。切换到「最终画面」配合墙体网格测试图查看。'));

  function centerScene(mode_: number, sel = 0) {
    const aspect = canvas.width / Math.max(canvas.height, 1);
    const vp = mat4Mul(perspective(0.95, aspect, 0.5, 500), lookAt(CENTER_POS, CENTER_TGT));
    return sceneFromProject(app, vp, CENTER_POS, mode_, sel);
  }

  async function measure() {
    if (!app.renderer || measuring) return;
    measuring = true; measureBtn.textContent = '测量中…';
    try {
      lastStats = await app.renderer.analyze(centerScene(4), app.projGPUList());
      renderKpis();
    } finally {
      measuring = false; measureBtn.textContent = '测量亮度均匀性';
    }
  }

  function renderKpis() {
    kpiBox.innerHTML = '';
    if (!lastStats) return;
    const card = (num: string, lbl: string, cls = '') =>
      h('div', { class: 'card' }, h('div', { class: 'num ' + cls }, num), h('div', { class: 'lbl' }, lbl));
    kpiBox.append(
      card(`${(lastStats.coverFrac * 100).toFixed(1)}%`, '立面覆盖率'),
      lastStats.overlap
        ? card(`${lastStats.overlap.errPct.toFixed(2)}%`, '重叠区亮度误差', lastStats.overlap.errPct < 5 ? 'good' : 'bad')
        : card('—', '无重叠区'),
      lastStats.overall
        ? card(`${lastStats.overall.errPct.toFixed(2)}%`, '全立面亮度误差', lastStats.overall.errPct < 5 ? 'good' : 'warn')
        : card('—', '无覆盖'),
    );
    overlay.innerHTML = '';
    if (lastStats.overlap) {
      overlay.append(
        h('div', {}, '重叠区照度'),
        h('div', { class: 'hint' }, `均值 ${lastStats.overlap.mean.toFixed(3)} · 最小 ${lastStats.overlap.min.toFixed(3)} · 最大 ${lastStats.overlap.max.toFixed(3)}`),
        h('div', { class: lastStats.overlap.errPct < 5 ? 'good' : 'bad' },
          lastStats.overlap.errPct < 5 ? '✓ 误差 < 5%,达标' : '✗ 误差 ≥ 5%,请调整增益或融合带'),
      );
    }
  }

  function drawRefLines() {
    if (!showRefLines) return;
    const aspect = canvas.width / Math.max(canvas.height, 1);
    const vp = mat4Mul(perspective(0.95, aspect, 0.5, 500), lookAt(CENTER_POS, CENTER_TGT));
    const w = canvas.clientWidth, hh = canvas.clientHeight;
    svgOverlay.setAttribute('viewBox', `0 0 ${w} ${hh}`);
    svgOverlay.innerHTML = '';
    const proj = (x: number, y: number, z = 2): [number, number] => {
      const p = transformPoint(vp, [x, y, z]);
      return [(p[0] * 0.5 + 0.5) * w, (0.5 - p[1] * 0.5) * hh];
    };
    const ns = 'http://www.w3.org/2000/svg';
    for (let x = -10; x <= 10; x += 2) {
      const a = proj(x, 2), b = proj(x, 12);
      const ln = document.createElementNS(ns, 'line');
      ln.setAttribute('x1', String(a[0])); ln.setAttribute('y1', String(a[1]));
      ln.setAttribute('x2', String(b[0])); ln.setAttribute('y2', String(b[1]));
      ln.setAttribute('stroke', x === 0 ? '#ff5c5c' : '#5cff8a');
      ln.setAttribute('stroke-width', x === 0 ? '2' : '1');
      ln.setAttribute('stroke-dasharray', '4 3');
      svgOverlay.append(ln);
    }
    for (let y = 2; y <= 12; y += 2) {
      const a = proj(-11, y), b = proj(11, y);
      const ln = document.createElementNS(ns, 'line');
      ln.setAttribute('x1', String(a[0])); ln.setAttribute('y1', String(a[1]));
      ln.setAttribute('x2', String(b[0])); ln.setAttribute('y2', String(b[1]));
      ln.setAttribute('stroke', '#5cff8a'); ln.setAttribute('stroke-width', '1');
      ln.setAttribute('stroke-dasharray', '4 3');
      svgOverlay.append(ln);
    }
  }

  const viewport = h('div', { class: 'viewport' }, canvas, svgOverlay, overlay,
    h('div', { class: 'overlay bottom' }, h('span', { class: 'hint' },
      `中心观众位 (${CENTER_POS.join(', ')}) — 测量与直线检验均以此视角为准`)));
  const el = h('div', { class: 'page' }, sidebar, viewport);

  return {
    el,
    frame() {
      const r = app.renderer; if (!r || !app.state.project) return;
      const dpr = Math.min(devicePixelRatio, 2);
      const w = canvas.clientWidth * dpr | 0, hh = canvas.clientHeight * dpr | 0;
      if (w && (canvas.width !== w || canvas.height !== hh)) { canvas.width = w; canvas.height = hh; drawRefLines(); }
      if (!canvas.width) return;
      const ctx = r.contextFor(canvas);
      const scene = centerScene(mode, selProj);
      r.render(ctx, canvas, scene, app.projGPUList(), buildHelperLines(app, false));
    },
  };
}
