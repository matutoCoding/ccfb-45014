// 节目编排页:素材上传(视频/图片/图片序列)、按建筑部位分区贴图、时间线播放
import { App } from '../state';
import { db, uid } from '../db';
import { ZONES, ZONE_COLORS, type AssetRec, type ShowTrack } from '../types';
import { OrbitCamera } from '../controls';
import { h, row, numInput, sceneFromProject, buildHelperLines, type Page } from './common';

export function showPage(app: App, refresh: () => void): Page {
  const cam = new OrbitCamera();
  cam.yaw = 0; cam.pitch = 0.25; cam.dist = 42;
  const canvas = h('canvas', { class: 'gl' }) as HTMLCanvasElement;

  const sidebar = h('div', { class: 'sidebar wide' });

  // ---- 素材库 ----
  sidebar.append(h('h3', {}, '素材库'));
  const fileInput = h('input', { type: 'file', accept: 'video/*,image/*', multiple: true, style: 'display:none' }) as HTMLInputElement;
  const seqInput = h('input', { type: 'file', accept: 'image/*', multiple: true, style: 'display:none' }) as HTMLInputElement;
  sidebar.append(h('div', { class: 'toolbar' },
    h('button', { class: 'btn', onclick: () => fileInput.click() }, '导入视频/图片'),
    h('button', { class: 'btn', onclick: () => seqInput.click() }, '导入图片序列'),
    fileInput, seqInput));
  const assetList = h('div');
  sidebar.append(assetList);

  fileInput.addEventListener('change', async () => {
    for (const f of Array.from(fileInput.files ?? [])) {
      const a: AssetRec = {
        id: uid(), projectId: app.state.project!.id, name: f.name,
        type: f.type.startsWith('video') ? 'video' : 'image', blob: f,
      };
      await db.saveAsset(a);
      app.state.assets.push(a);
    }
    await app.player?.setAssets(app.state.assets);
    refresh();
  });
  seqInput.addEventListener('change', async () => {
    const files = Array.from(seqInput.files ?? []);
    if (files.length < 2) return;
    const a: AssetRec = {
      id: uid(), projectId: app.state.project!.id,
      name: `序列(${files.length}帧) ${files[0].name}…`, type: 'sequence',
      frames: files, fps: 12,
    };
    await db.saveAsset(a);
    app.state.assets.push(a);
    await app.player?.setAssets(app.state.assets);
    refresh();
  });

  function renderAssets() {
    assetList.innerHTML = '';
    if (!app.state.assets.length) assetList.append(h('p', { class: 'hint' }, '暂无素材,各部位显示默认测试图'));
    for (const a of app.state.assets) {
      assetList.append(h('div', { class: 'list-item' },
        h('div', { class: 'grow' },
          h('div', { class: 'name' }, a.name),
          h('div', { class: 'hint' }, a.type === 'video' ? '视频' : a.type === 'image' ? '图片' : `图片序列 ${a.frames?.length ?? 0}帧`)),
        h('button', {
          class: 'btn danger', onclick: async () => {
            await db.deleteAsset(a.id);
            app.state.assets = app.state.assets.filter(x => x.id !== a.id);
            if (app.state.show) for (const t of app.state.show.tracks)
              t.segments = t.segments.filter(s => s.assetId !== a.id);
            await app.saveShow();
            await app.player?.setAssets(app.state.assets);
            refresh();
          },
        }, '×')));
    }
  }
  renderAssets();

  // ---- 分区时间线 ----
  sidebar.append(h('h3', {}, '分区贴图(按建筑部位)'));
  const trackBox = h('div');
  sidebar.append(trackBox);

  function ensureTrack(zone: number): ShowTrack {
    const show = app.state.show!;
    let t = show.tracks.find(t => t.zone === zone);
    if (!t) { t = { zone, segments: [] }; show.tracks.push(t); }
    return t;
  }

  function renderTracks() {
    trackBox.innerHTML = '';
    ZONES.forEach((zname, zone) => {
      const track = app.state.show?.tracks.find(t => t.zone === zone);
      const zoneDiv = h('div', { class: 'timeline-zone' });
      const segBox = h('div', { class: 'segs' });
      if (track?.segments.length) {
        for (const s of track.segments) {
          const a = app.state.assets.find(x => x.id === s.assetId);
          segBox.append(h('span', { class: 'seg', title: a?.name ?? '?' },
            `${s.start}s+${s.duration}s ${a?.name ?? '(已删)'}`,
            h('a', {
              href: '#', style: 'margin-left:4px;color:#d87f7f',
              onclick: (e: Event) => {
                e.preventDefault();
                track.segments = track.segments.filter(x => x !== s);
                app.saveShow().then(refresh);
              },
            }, '×')));
        }
      } else {
        segBox.append(h('span', { class: 'hint' }, '默认测试图'));
      }
      // 添加片段
      const sel = h('select') as HTMLSelectElement;
      sel.append(h('option', { value: '' }, '选择素材…'));
      for (const a of app.state.assets) sel.append(h('option', { value: a.id }, a.name));
      const startInp = numInput(0, () => {}, 1); startInp.style.flex = '0 0 56px'; startInp.title = '开始(秒)';
      const durInp = numInput(10, () => {}, 1); durInp.style.flex = '0 0 56px'; durInp.title = '时长(秒)';
      const addBtn = h('button', {
        class: 'btn', onclick: async () => {
          if (!sel.value) return;
          const t = ensureTrack(zone);
          t.segments.push({ assetId: sel.value, start: parseFloat(startInp.value) || 0, duration: parseFloat(durInp.value) || 10 });
          t.segments.sort((a, b) => a.start - b.start);
          await app.saveShow();
          refresh();
        },
      }, '+');
      zoneDiv.append(
        h('div', { class: 'checkline' }, h('span', { class: 'zone-chip', style: `background:${ZONE_COLORS[zone]}` }),
          h('b', {}, zname)),
        segBox,
        h('div', { class: 'row' }, sel, startInp, durInp, addBtn),
      );
      trackBox.append(zoneDiv);
    });
  }
  renderTracks();

  // ---- 播放控制 ----
  sidebar.append(h('h3', {}, '播放'));
  const timeLabel = h('span', { class: 'val', style: 'flex:0 0 90px' }, '0.0 s');
  const playBtn = h('button', {
    class: 'btn primary', onclick: () => {
      const p = app.player!;
      p.playing = !p.playing;
      playBtn.textContent = p.playing ? '⏸ 暂停' : '▶ 播放';
    },
  }, '▶ 播放') as HTMLButtonElement;
  const seek = h('input', { type: 'range', min: '0', max: '60', step: '0.1', value: '0', style: 'flex:1' }) as HTMLInputElement;
  seek.addEventListener('input', () => app.player?.seek(parseFloat(seek.value)));
  sidebar.append(h('div', { class: 'row' }, playBtn, seek, timeLabel));

  const viewport = h('div', { class: 'viewport' }, canvas,
    h('div', { class: 'overlay' }, h('div', {}, '节目预览'), h('div', { class: 'hint' }, '内容按立面 UV 分区贴到建筑表面')));
  cam.attach(viewport);
  const el = h('div', { class: 'page' }, sidebar, viewport);

  return {
    el,
    frame(_dt, now) {
      const r = app.renderer; if (!r || !app.state.project) return;
      const dpr = Math.min(devicePixelRatio, 2);
      const w = canvas.clientWidth * dpr | 0, hh = canvas.clientHeight * dpr | 0;
      if (w && (canvas.width !== w || canvas.height !== hh)) { canvas.width = w; canvas.height = hh; }
      if (!canvas.width) return;
      const dur = app.player?.duration(app.state.show) ?? 0;
      if (app.player) {
        if (app.player.playing && dur > 0 && app.player.time > dur) app.player.seek(0);
        seek.max = String(Math.max(dur, 1));
        if (!app.player.playing) seek.value = String(app.player.time);
        else seek.value = String(app.player.time);
        timeLabel.textContent = `${app.player.time.toFixed(1)} / ${dur.toFixed(1)} s`;
      }
      const ctx = r.contextFor(canvas);
      const vp = cam.viewProj(canvas.width / canvas.height);
      const scene = sceneFromProject(app, vp, cam.pos, 0);
      r.render(ctx, canvas, scene, app.projGPUList(), buildHelperLines(app, false));
    },
  };
}
