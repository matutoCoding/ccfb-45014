// 建筑模型页:内置门楼 / OBJ 导入 / 照片+点云导入,模型预览与分区查看
import { App } from '../state';
import { db, uid } from '../db';
import { buildGateTower, serializeMesh, parseOBJ, parsePointCloud, exportOBJ } from '../mesh';
import { ZONES, ZONE_COLORS, type ModelRec } from '../types';
import { OrbitCamera } from '../controls';
import { h, row, sceneFromProject, buildHelperLines, type Page } from './common';

export function modelPage(app: App, refresh: () => void): Page {
  const cam = new OrbitCamera();
  const canvas = h('canvas', { class: 'gl' }) as HTMLCanvasElement;
  const info = h('div', { class: 'overlay' });

  const sidebar = h('div', { class: 'sidebar' });
  sidebar.append(h('h3', {}, '模型来源'));

  const builtinBtn = h('button', { class: 'btn', onclick: useBuiltin }, '使用内置门楼模型');
  const objInput = h('input', { type: 'file', accept: '.obj', style: 'display:none' }) as HTMLInputElement;
  const objBtn = h('button', { class: 'btn', onclick: () => objInput.click() }, '导入 OBJ 模型');
  const pcInput = h('input', { type: 'file', accept: '.xyz,.ply,.txt', style: 'display:none' }) as HTMLInputElement;
  const pcBtn = h('button', { class: 'btn', onclick: () => pcInput.click() }, '导入点云(.xyz/.ply)');
  const photoInput = h('input', { type: 'file', accept: 'image/*', multiple: true, style: 'display:none' }) as HTMLInputElement;
  const photoBtn = h('button', { class: 'btn', onclick: () => photoInput.click() }, '添加参考照片');
  sidebar.append(h('div', { class: 'toolbar' }, builtinBtn, objBtn), h('div', { class: 'toolbar' }, pcBtn, photoBtn), objInput, pcInput, photoInput);
  sidebar.append(h('p', { class: 'hint' }, 'OBJ 按组名(o/g)自动识别部位(屋顶/斗拱/墙体/柱子/匾额/台基)。照片用于人工参考,点云叠加显示用于对齐校核。'));

  const photoList = h('div');
  sidebar.append(h('h3', {}, '参考照片'), photoList);

  const zoneList = h('div');
  sidebar.append(h('h3', {}, '建筑部位分区'), zoneList);
  ZONES.forEach((z, i) => {
    zoneList.append(h('div', { class: 'checkline' },
      h('span', { class: 'zone-chip', style: `background:${ZONE_COLORS[i]}` }), z));
  });

  sidebar.append(h('h3', {}, '操作'));
  const exportBtn = h('button', {
    class: 'btn', onclick: () => {
      if (!app.mesh) return;
      const blob = new Blob([exportOBJ(app.mesh, app.state.model?.name ?? 'model')], { type: 'text/plain' });
      const a = h('a', { href: URL.createObjectURL(blob), download: 'menlou.obj' }) as HTMLAnchorElement;
      a.click();
    },
  }, '导出 OBJ');
  sidebar.append(h('div', { class: 'toolbar' }, exportBtn));

  async function useBuiltin() {
    const mesh = buildGateTower();
    const rec: ModelRec = {
      id: uid(), name: '古城门楼(内置)', kind: 'builtin',
      mesh: serializeMesh(mesh), bounds: mesh.bounds,
    };
    await db.saveModel(rec);
    app.state.project!.modelId = rec.id;
    await app.saveProject();
    app.state.model = rec;
    app.loadModelMesh();
    refresh();
  }

  objInput.addEventListener('change', async () => {
    const f = objInput.files?.[0];
    if (!f) return;
    const mesh = parseOBJ(await f.text());
    const rec: ModelRec = {
      id: uid(), name: f.name, kind: 'obj', mesh: serializeMesh(mesh), bounds: mesh.bounds,
    };
    await db.saveModel(rec);
    app.state.project!.modelId = rec.id;
    await app.saveProject();
    app.state.model = rec;
    app.loadModelMesh();
    refresh();
  });

  pcInput.addEventListener('change', async () => {
    const f = pcInput.files?.[0];
    if (!f) return;
    const { positions, colors } = parsePointCloud(await f.text());
    const buf = new Float32Array(positions.length + colors.length);
    buf.set(positions, 0); buf.set(colors, positions.length);
    const cur = app.state.model;
    const rec: ModelRec = cur ? { ...cur } : {
      id: uid(), name: '点云模型', kind: 'pointcloud', bounds: { min: [0, 0, 0], max: [0, 0, 0] },
    };
    rec.points = buf.buffer; rec.pointCount = positions.length / 3;
    await db.saveModel(rec);
    if (!app.state.project!.modelId) { app.state.project!.modelId = rec.id; await app.saveProject(); }
    app.state.model = rec;
    app.loadModelMesh();
    refresh();
  });

  photoInput.addEventListener('change', async () => {
    const files = Array.from(photoInput.files ?? []);
    const cur = app.state.model;
    if (!cur || !files.length) return;
    cur.photos = [...(cur.photos ?? []), ...files.map(f => ({ name: f.name, blob: f }))];
    await db.saveModel(cur);
    refresh();
  });

  // 渲染照片列表
  const m = app.state.model;
  if (m?.photos?.length) {
    for (const ph of m.photos) {
      const img = h('img', { src: URL.createObjectURL(ph.blob), style: 'width:80px;height:60px;object-fit:cover;border-radius:4px' });
      photoList.append(h('span', { style: 'display:inline-block;margin:2px', title: ph.name }, img));
    }
  } else {
    photoList.append(h('span', { class: 'hint' }, '无'));
  }

  if (m) {
    const b = m.bounds;
    info.append(h('div', {}, `模型:${m.name}`),
      h('div', { class: 'hint' }, `范围 X[${b.min[0].toFixed(1)}, ${b.max[0].toFixed(1)}] Y[${b.min[1].toFixed(1)}, ${b.max[1].toFixed(1)}] Z[${b.min[2].toFixed(1)}, ${b.max[2].toFixed(1)}] m`),
      h('div', { class: 'hint' }, m.pointCount ? `点云 ${m.pointCount.toLocaleString()} 点` : '拖拽旋转 · 滚轮缩放'));
  }

  const viewport = h('div', { class: 'viewport' }, canvas, info);
  cam.attach(viewport);
  const el = h('div', { class: 'page' }, sidebar, viewport);

  return {
    el,
    frame() {
      const r = app.renderer; if (!r || !app.state.project) return;
      const dpr = Math.min(devicePixelRatio, 2);
      const w = canvas.clientWidth * dpr | 0, hh = canvas.clientHeight * dpr | 0;
      if (w && (canvas.width !== w || canvas.height !== hh)) { canvas.width = w; canvas.height = hh; }
      if (!canvas.width) return;
      const ctx = r.contextFor(canvas);
      const vp = cam.viewProj(canvas.width / canvas.height);
      const scene = sceneFromProject(app, vp, cam.pos, 0);
      r.render(ctx, canvas, scene, app.projGPUList(), buildHelperLines(app, false));
    },
  };
}
