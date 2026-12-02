// 投影机页:设备库录入、广场摆位(俯视图拖拽)、视锥预览
import { App } from '../state';
import { db, uid } from '../db';
import type { ProjectorRec } from '../types';
import { OrbitCamera } from '../controls';
import { imageWidthAt, estimateLux, fmt } from '../projector';
import { dist } from '../math';
import { h, row, numInput, sceneFromProject, buildHelperLines, PROJ_COLORS, type Page } from './common';

export function projectorsPage(app: App, refresh: () => void): Page {
  const cam = new OrbitCamera();
  cam.yaw = 0.4; cam.pitch = 0.5; cam.dist = 60;
  const canvas = h('canvas', { class: 'gl' }) as HTMLCanvasElement;
  const mapCanvas = h('canvas', { class: 'map', width: '388', height: '260' }) as HTMLCanvasElement;

  const sidebar = h('div', { class: 'sidebar wide' });
  const tableWrap = h('div');

  function saveAndRefresh(p: ProjectorRec) { app.saveProjector(p).then(refresh); }

  function renderTable() {
    tableWrap.innerHTML = '';
    const tbl = h('table', { class: 'data' });
    tbl.append(h('tr', {},
      ...['名称', '流明', '分辨率', '投射比', '位置(x,y,z)', '对准点(x,y,z)', '启用', ''].map(t => h('th', {}, t))));
    app.state.projectors.forEach((p, i) => {
      const vecInputs = (v: [number, number, number], cb: (v: [number, number, number]) => void) => {
        const wrap = h('span', { style: 'display:flex;gap:2px' });
        v.forEach((c, k) => {
          const inp = h('input', { type: 'number', value: c.toFixed(1), step: '0.5', style: 'width:52px' }) as HTMLInputElement;
          inp.addEventListener('change', () => {
            const nv: [number, number, number] = [...v];
            nv[k] = parseFloat(inp.value) || 0;
            cb(nv);
          });
          wrap.append(inp);
        });
        return wrap;
      };
      const tr = h('tr', { style: `border-left:3px solid rgb(${PROJ_COLORS[i % 4].map(c => c * 255 | 0).join(',')})` });
      const nameInp = h('input', { value: p.name }) as HTMLInputElement;
      nameInp.addEventListener('change', () => { p.name = nameInp.value; saveAndRefresh(p); });
      const lumInp = h('input', { type: 'number', value: String(p.lumens), step: '1000' }) as HTMLInputElement;
      lumInp.addEventListener('change', () => { p.lumens = Math.max(1000, parseInt(lumInp.value) || 1000); saveAndRefresh(p); });
      const resInp = h('input', { value: `${p.resX}×${p.resY}`, style: 'width:88px' }) as HTMLInputElement;
      resInp.addEventListener('change', () => {
        const m = resInp.value.split(/[×x,]/).map(s => parseInt(s));
        if (m[0] > 0 && m[1] > 0) { p.resX = m[0]; p.resY = m[1]; saveAndRefresh(p); }
      });
      const trInp = h('input', { type: 'number', value: String(p.throwRatio), step: '0.05', style: 'width:56px' }) as HTMLInputElement;
      trInp.addEventListener('change', () => { p.throwRatio = Math.max(0.2, parseFloat(trInp.value) || 1); saveAndRefresh(p); });
      const enInp = h('input', { type: 'checkbox' }) as HTMLInputElement;
      enInp.checked = p.enabled;
      enInp.addEventListener('change', () => { p.enabled = enInp.checked; saveAndRefresh(p); });
      tr.append(
        h('td', {}, nameInp), h('td', {}, lumInp), h('td', {}, resInp), h('td', {}, trInp),
        h('td', {}, vecInputs(p.pos, v => { p.pos = v; saveAndRefresh(p); })),
        h('td', {}, vecInputs(p.target, v => { p.target = v; saveAndRefresh(p); })),
        h('td', {}, enInp),
        h('td', {}, h('button', {
          class: 'btn danger', onclick: async () => {
            app.state.projectors = app.state.projectors.filter(x => x.id !== p.id);
            await db.deleteProjector(p.id);
            refresh();
          },
        }, '×')),
      );
      tbl.append(tr);
      // 第二行:派生参数
      const d = dist(p.pos, p.target);
      tbl.append(h('tr', {}, h('td', { colspan: '8', class: 'hint' },
        `投射距离 ${fmt(d)} m · 画面宽 ${fmt(imageWidthAt(p))} m · 估算照度 ${fmt(estimateLux(p), 0)} lux`)));
    });
    tableWrap.append(tbl);
  }

  sidebar.append(h('h3', {}, '投影机库(最多同时启用 4 台)'), tableWrap);
  sidebar.append(h('div', { class: 'toolbar' },
    h('button', {
      class: 'btn', onclick: async () => {
        const p: ProjectorRec = {
          id: uid(), projectId: app.state.project!.id, name: `投影机 ${String.fromCharCode(65 + app.state.projectors.length)}`,
          lumens: 16000, resX: 1920, resY: 1200, throwRatio: 1.6,
          pos: [0, 2.5, 32], target: [0, 6.5, 0], gain: 1, enabled: true,
        };
        app.state.projectors.push(p);
        await app.saveProjector(p);
        refresh();
      },
    }, '+ 添加投影机'),
    h('span', { class: 'hint' }, '画面宽 = 距离 ÷ 投射比'),
  ));
  sidebar.append(h('h3', {}, '广场俯视图(拖拽投影机移动,门楼在上方)'), mapCanvas,
    h('p', { class: 'hint' }, '网格 5m。门楼立面朝 +Z(向下为广场方向)。'));

  // ---- 俯视图 ----
  let dragIdx = -1;
  const toMap = (x: number, z: number): [number, number] => [mapCanvas.width / 2 + x * 5, 20 + z * 5];
  const toWorld = (mx: number, my: number): [number, number] => [(mx - mapCanvas.width / 2) / 5, (my - 20) / 5];
  function drawMap() {
    const g = mapCanvas.getContext('2d')!;
    g.fillStyle = '#10131a'; g.fillRect(0, 0, mapCanvas.width, mapCanvas.height);
    g.strokeStyle = '#23272f';
    for (let x = 0; x < mapCanvas.width; x += 25) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, mapCanvas.height); g.stroke(); }
    for (let y = 0; y < mapCanvas.height; y += 25) { g.beginPath(); g.moveTo(0, y); g.lineTo(mapCanvas.width, y); g.stroke(); }
    // 门楼 footprint
    const [bx0, by0] = toMap(-11, -6), [bx1, by1] = toMap(11, 6);
    g.fillStyle = '#3a3f47'; g.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
    g.fillStyle = '#8b93a1'; g.font = '11px sans-serif'; g.textAlign = 'center';
    g.fillText('门楼', (bx0 + bx1) / 2, (by0 + by1) / 2 + 4);
    app.state.projectors.forEach((p, i) => {
      const [px, py] = toMap(p.pos[0], p.pos[2]);
      const [tx, ty] = toMap(p.target[0], p.target[2]);
      const col = `rgb(${PROJ_COLORS[i % 4].map(c => c * 255 | 0).join(',')})`;
      g.strokeStyle = col; g.globalAlpha = p.enabled ? 1 : 0.3;
      g.beginPath(); g.moveTo(px, py); g.lineTo(tx, ty); g.stroke();
      g.fillStyle = col;
      g.beginPath(); g.arc(px, py, 6, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#14161a'; g.fillText(p.name.replace('投影机 ', ''), px, py + 3.5);
      g.globalAlpha = 1;
    });
  }
  const mapPos = (e: PointerEvent) => {
    const r = mapCanvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (mapCanvas.width / r.width), (e.clientY - r.top) * (mapCanvas.height / r.height)];
  };
  mapCanvas.addEventListener('pointerdown', e => {
    const [mx, my] = mapPos(e);
    app.state.projectors.forEach((p, i) => {
      const [px, py] = toMap(p.pos[0], p.pos[2]);
      if (Math.hypot(mx - px, my - py) < 10) dragIdx = i;
    });
    mapCanvas.setPointerCapture(e.pointerId);
  });
  mapCanvas.addEventListener('pointermove', e => {
    if (dragIdx < 0) return;
    const [mx, my] = mapPos(e);
    const [x, z] = toWorld(mx, my);
    const p = app.state.projectors[dragIdx];
    p.pos = [Math.round(x * 2) / 2, p.pos[1], Math.round(z * 2) / 2];
    drawMap();
  });
  mapCanvas.addEventListener('pointerup', () => {
    if (dragIdx >= 0) { saveAndRefresh(app.state.projectors[dragIdx]); dragIdx = -1; }
  });

  const viewport = h('div', { class: 'viewport' }, canvas,
    h('div', { class: 'overlay' }, h('div', {}, '视锥预览'), h('div', { class: 'hint' }, '彩色线框 = 各投影机投射范围')));
  cam.attach(viewport);
  const el = h('div', { class: 'page' }, sidebar, viewport);

  renderTable();
  // 地图需要每帧重画以反映拖拽
  return {
    el,
    frame() {
      drawMap();
      const r = app.renderer; if (!r || !app.state.project) return;
      const dpr = Math.min(devicePixelRatio, 2);
      const w = canvas.clientWidth * dpr | 0, hh = canvas.clientHeight * dpr | 0;
      if (w && (canvas.width !== w || canvas.height !== hh)) { canvas.width = w; canvas.height = hh; }
      if (!canvas.width) return;
      const ctx = r.contextFor(canvas);
      const vp = cam.viewProj(canvas.width / canvas.height);
      const scene = sceneFromProject(app, vp, cam.pos, 0);
      r.render(ctx, canvas, scene, app.projGPUList(), buildHelperLines(app, true));
    },
  };
}
