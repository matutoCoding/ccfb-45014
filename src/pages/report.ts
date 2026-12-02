// 报表页:投影机清单、架设位置图、CSV/PNG 导出
import { App } from '../state';
import { imageWidthAt, estimateLux, fmt } from '../projector';
import { dist } from '../math';
import { h, PROJ_COLORS, type Page } from './common';

export function reportPage(app: App, _refresh: () => void): Page {
  const el = h('div', { style: 'padding:20px;max-width:1100px;margin:0 auto;overflow:auto' });
  const p = app.state.project;
  if (!p) { el.append(h('p', {}, '请先打开项目')); return { el }; }
  const proj = p; // 闭包内使用的非空引用

  el.append(h('h3', {}, `投影机清单 — ${proj.name}`));

  const tbl = h('table', { class: 'data' });
  const heads = ['名称', '亮度(流明)', '分辨率', '投射比', '位置 X(m)', 'Y(m)', 'Z(m)', '对准点', '投射距离(m)', '画面宽(m)', '画面高(m)', '估算照度(lux)', '状态'];
  tbl.append(h('tr', {}, ...heads.map(t => h('th', {}, t))));
  const projs = app.state.projectors;
  projs.forEach((pr, i) => {
    const d = dist(pr.pos, pr.target);
    const w = imageWidthAt(pr);
    const hh = w * pr.resY / pr.resX;
    const cells = [
      pr.name, fmt(pr.lumens, 0), `${pr.resX}×${pr.resY}`, String(pr.throwRatio),
      pr.pos[0].toFixed(1), pr.pos[1].toFixed(1), pr.pos[2].toFixed(1),
      `(${pr.target.map(v => v.toFixed(1)).join(', ')})`,
      fmt(d), fmt(w), fmt(hh), fmt(estimateLux(pr), 0), pr.enabled ? '启用' : '停用',
    ];
    tbl.append(h('tr', { style: `border-left:3px solid rgb(${PROJ_COLORS[i % 4].map(c => c * 255 | 0).join(',')})` },
      ...cells.map(c => h('td', {}, c))));
  });
  el.append(tbl);

  // ---- 架设位置图 ----
  el.append(h('h3', {}, '架设位置图(俯视)'));
  const mapW = 900, mapH = 560;
  const mapCanvas = h('canvas', { width: String(mapW), height: String(mapH), class: 'map', style: 'max-width:100%' }) as HTMLCanvasElement;
  el.append(mapCanvas);

  function drawDiagram(scaleBar = true) {
    const g = mapCanvas.getContext('2d')!;
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, mapW, mapH);
    const toMap = (x: number, z: number): [number, number] => [mapW / 2 + x * 12, 90 + z * 12];
    // 网格 5m
    g.strokeStyle = '#e3e6ea'; g.lineWidth = 1;
    for (let gx = -35; gx <= 35; gx += 5) {
      const [x0] = toMap(gx, 0);
      g.beginPath(); g.moveTo(x0, 0); g.lineTo(x0, mapH); g.stroke();
    }
    for (let gz = -10; gz <= 40; gz += 5) {
      const [, y0] = toMap(0, gz);
      g.beginPath(); g.moveTo(0, y0); g.lineTo(mapW, y0); g.stroke();
    }
    // 门楼
    const [bx0, by0] = toMap(-11, -6), [bx1, by1] = toMap(11, 6);
    g.fillStyle = '#8a8f99'; g.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
    g.fillStyle = '#333'; g.font = '13px sans-serif'; g.textAlign = 'center';
    g.fillText('门楼(立面朝南)', (bx0 + bx1) / 2, (by0 + by1) / 2 + 4);
    // 立面方向箭头
    g.strokeStyle = '#333'; g.beginPath();
    g.moveTo(mapW / 2, by1 + 6); g.lineTo(mapW / 2, by1 + 26); g.stroke();
    g.beginPath(); g.moveTo(mapW / 2 - 5, by1 + 20); g.lineTo(mapW / 2, by1 + 28); g.lineTo(mapW / 2 + 5, by1 + 20); g.stroke();
    g.fillText('观众广场', mapW / 2 + 60, by1 + 24);
    // 投影机
    projs.forEach((pr, i) => {
      const col = `rgb(${PROJ_COLORS[i % 4].map(c => c * 255 | 0).join(',')})`;
      const [px, py] = toMap(pr.pos[0], pr.pos[2]);
      const [tx, ty] = toMap(pr.target[0], pr.target[2]);
      g.strokeStyle = col; g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.beginPath(); g.moveTo(px, py); g.lineTo(tx, ty); g.stroke();
      g.setLineDash([]);
      g.fillStyle = col;
      g.beginPath(); g.arc(px, py, 8, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.font = 'bold 10px sans-serif';
      g.fillText(String.fromCharCode(65 + i), px, py + 3.5);
      g.fillStyle = '#333'; g.font = '12px sans-serif'; g.textAlign = 'left';
      g.fillText(`${pr.name} (${pr.pos[0].toFixed(1)}, ${pr.pos[2].toFixed(1)})`, px + 12, py + 4);
      g.textAlign = 'center';
    });
    if (scaleBar) {
      // 比例尺 10m
      const [sx0, sy] = toMap(-34, 38); const [sx1] = toMap(-24, 38);
      g.strokeStyle = '#333'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(sx0, sy); g.lineTo(sx1, sy); g.stroke();
      g.fillStyle = '#333'; g.textAlign = 'center'; g.fillText('10 m', (sx0 + sx1) / 2, sy - 6);
      g.fillText(`架设位置图 · ${proj.name} · 网格 5m`, mapW / 2, 30);
    }
  }
  drawDiagram();

  // ---- 导出 ----
  el.append(h('h3', {}, '导出'));
  const exportCsvBtn = h('button', {
    class: 'btn primary',
    onclick: () => {
      const rows = [heads.join(',')];
      projs.forEach(pr => {
        const d = dist(pr.pos, pr.target);
        const w = imageWidthAt(pr);
        rows.push([
          pr.name, String(pr.lumens), `${pr.resX}x${pr.resY}`, String(pr.throwRatio),
          pr.pos[0].toFixed(1), pr.pos[1].toFixed(1), pr.pos[2].toFixed(1),
          `"(${pr.target.map(v => v.toFixed(1)).join(', ')})"`,
          d.toFixed(1), w.toFixed(1), (w * pr.resY / pr.resX).toFixed(1),
          estimateLux(pr).toFixed(0), pr.enabled ? '启用' : '停用',
        ].join(','));
      });
      const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = h('a', { href: URL.createObjectURL(blob), download: '投影机清单.csv' }) as HTMLAnchorElement;
      a.click();
    },
  }, '导出清单 CSV');
  const exportPngBtn = h('button', {
    class: 'btn',
    onclick: () => {
      mapCanvas.toBlob(b => {
        if (!b) return;
        const a = h('a', { href: URL.createObjectURL(b), download: '架设位置图.png' }) as HTMLAnchorElement;
        a.click();
      });
    },
  }, '导出位置图 PNG');
  el.append(h('div', { class: 'toolbar' }, exportCsvBtn, exportPngBtn));
  el.append(h('p', { class: 'hint' }, '提示:清单含投射距离、画面尺寸与估算照度,可直接交给投影公司核对设备选型与架设位。'));

  return { el };
}
