// 节目内容:默认测试图生成、素材播放(视频/图片/图片序列)、按部位分区上屏
import { ZONES, type AssetRec, type ShowRec } from './types';
import type { Renderer } from './gpu';

export const CONTENT_SIZE = 1024;

// ---------- 默认测试图(无素材时每个部位一张) ----------
export function makeDefaultPattern(zone: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = CONTENT_SIZE;
  const g = c.getContext('2d')!;
  const name = ZONES[zone];
  if (zone === 2) {
    // 墙体:1m 网格测试图(几何校正直线检测用)
    g.fillStyle = '#20242c'; g.fillRect(0, 0, CONTENT_SIZE, CONTENT_SIZE);
    g.strokeStyle = '#4a5160'; g.lineWidth = 1;
    const step = CONTENT_SIZE / 22; // 立面 UV 全宽 22m → 每格 1m
    for (let i = 0; i <= 22; i++) {
      g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, CONTENT_SIZE); g.stroke();
      g.beginPath(); g.moveTo(0, i * step); g.lineTo(CONTENT_SIZE, i * step); g.stroke();
    }
    g.strokeStyle = '#c8a45c'; g.lineWidth = 3;
    g.strokeRect(2, 2, CONTENT_SIZE - 4, CONTENT_SIZE - 4);
    g.beginPath(); g.moveTo(CONTENT_SIZE / 2, 0); g.lineTo(CONTENT_SIZE / 2, CONTENT_SIZE); g.stroke();
    g.fillStyle = '#8b93a1'; g.font = '28px sans-serif'; g.textAlign = 'center';
    g.fillText('网格测试图 · 墙体', CONTENT_SIZE / 2, CONTENT_SIZE / 2 - 12);
    g.fillText('1m × 1m', CONTENT_SIZE / 2, CONTENT_SIZE / 2 + 24);
  } else if (zone === 4) {
    // 匾额
    g.fillStyle = '#1c2f57'; g.fillRect(0, 0, CONTENT_SIZE, CONTENT_SIZE);
    g.strokeStyle = '#c8a45c'; g.lineWidth = 10;
    g.strokeRect(20, 20, CONTENT_SIZE - 40, CONTENT_SIZE - 40);
    g.fillStyle = '#e8c96a'; g.font = 'bold 300px "KaiTi","STKaiti",serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('古城门', CONTENT_SIZE / 2, CONTENT_SIZE / 2);
  } else if (zone === 0) {
    // 屋顶:横向渐变
    const grad = g.createLinearGradient(0, 0, CONTENT_SIZE, 0);
    grad.addColorStop(0, '#2b3a55'); grad.addColorStop(0.5, '#7fb4d8'); grad.addColorStop(1, '#2b3a55');
    g.fillStyle = grad; g.fillRect(0, 0, CONTENT_SIZE, CONTENT_SIZE);
    g.fillStyle = 'rgba(255,255,255,.6)'; g.font = '28px sans-serif'; g.textAlign = 'center';
    g.fillText('屋顶 · 渐变测试', CONTENT_SIZE / 2, CONTENT_SIZE / 2);
  } else if (zone === 1) {
    // 斗拱:彩条
    const bars = ['#c03a3a', '#c07a3a', '#c0b03a', '#3ac05a', '#3a8ac0', '#7a3ac0'];
    const w = CONTENT_SIZE / bars.length;
    bars.forEach((col, i) => { g.fillStyle = col; g.fillRect(i * w, 0, w, CONTENT_SIZE); });
    g.fillStyle = '#fff'; g.font = '28px sans-serif'; g.textAlign = 'center';
    g.fillText('斗拱 · 彩条', CONTENT_SIZE / 2, CONTENT_SIZE / 2);
  } else if (zone === 3) {
    // 柱子:竖向红金渐变
    const grad = g.createLinearGradient(0, 0, 0, CONTENT_SIZE);
    grad.addColorStop(0, '#e8c96a'); grad.addColorStop(1, '#8c2f22');
    g.fillStyle = grad; g.fillRect(0, 0, CONTENT_SIZE, CONTENT_SIZE);
  } else {
    // 台基:棋盘格
    const s = CONTENT_SIZE / 8;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      g.fillStyle = (i + j) % 2 ? '#3a3f47' : '#565d68';
      g.fillRect(i * s, j * s, s, s);
    }
  }
  void name;
  return c;
}

// ---------- 播放状态 ----------
interface PlayingAsset {
  asset: AssetRec;
  video?: HTMLVideoElement;
  bitmaps?: ImageBitmap[];   // 图片 / 序列帧
  url?: string;
}

export class ContentPlayer {
  private renderer: Renderer;
  private assets = new Map<string, PlayingAsset>();
  private scratch: HTMLCanvasElement;
  private scratchCtx: CanvasRenderingContext2D;
  private lastUpload = new Map<number, number>(); // zone -> 上传指纹
  playing = false;
  time = 0;              // 节目时间(秒)
  private lastTick = 0;

  constructor(renderer: Renderer) {
    this.renderer = renderer;
    this.scratch = document.createElement('canvas');
    this.scratch.width = this.scratch.height = CONTENT_SIZE;
    this.scratchCtx = this.scratch.getContext('2d')!;
  }

  async setAssets(assets: AssetRec[]) {
    // 清理不再存在的
    const ids = new Set(assets.map(a => a.id));
    for (const [id, pa] of this.assets) {
      if (!ids.has(id)) {
        pa.video?.pause();
        if (pa.url) URL.revokeObjectURL(pa.url);
        this.assets.delete(id);
      }
    }
    for (const a of assets) {
      if (this.assets.has(a.id)) continue;
      const pa: PlayingAsset = { asset: a };
      if (a.type === 'video' && a.blob) {
        pa.url = URL.createObjectURL(a.blob);
        pa.video = document.createElement('video');
        pa.video.src = pa.url;
        pa.video.muted = true;
        pa.video.loop = true;
        pa.video.playsInline = true;
      } else if (a.type === 'image' && a.blob) {
        pa.bitmaps = [await createImageBitmap(a.blob)];
      } else if (a.type === 'sequence' && a.frames?.length) {
        pa.bitmaps = await Promise.all(a.frames.slice(0, 120).map(f => createImageBitmap(f)));
      }
      this.assets.set(a.id, pa);
    }
  }

  /** 每帧调用:按节目时间把各部位内容上传到 GPU */
  tick(show: ShowRec | null, now: number) {
    const dt = this.lastTick ? Math.min((now - this.lastTick) / 1000, 0.1) : 0;
    this.lastTick = now;
    if (this.playing) this.time += dt;

    for (let zone = 0; zone < 6; zone++) {
      const track = show?.tracks.find(t => t.zone === zone);
      const seg = track?.segments.find(s => this.time >= s.start && this.time < s.start + s.duration);
      const pa = seg ? this.assets.get(seg.assetId) : undefined;
      if (!pa) {
        // 无素材:上传默认测试图(只传一次)
        if (this.lastUpload.get(zone) !== -1) {
          this.renderer.uploadZoneContent(zone, makeDefaultPattern(zone));
          this.lastUpload.set(zone, -1);
        }
        continue;
      }
      if (pa.video) {
        const v = pa.video;
        if (this.playing && v.paused) v.play().catch(() => {});
        if (!this.playing && !v.paused) v.pause();
        if (v.readyState >= 2) {
          const fp = Math.floor(v.currentTime * 60);
          if (this.lastUpload.get(zone) !== fp) {
            this.scratchCtx.drawImage(v, 0, 0, CONTENT_SIZE, CONTENT_SIZE);
            this.renderer.uploadZoneContent(zone, this.scratch);
            this.lastUpload.set(zone, fp);
          }
        }
      } else if (pa.bitmaps?.length) {
        const fps = pa.asset.fps ?? 12;
        const fi = pa.bitmaps.length === 1 ? 0 :
          Math.floor(((this.time - (seg!.start)) * fps)) % pa.bitmaps.length;
        const fp = 100000 + fi; // 指纹
        if (this.lastUpload.get(zone) !== fp) {
          this.scratchCtx.drawImage(pa.bitmaps[fi], 0, 0, CONTENT_SIZE, CONTENT_SIZE);
          this.renderer.uploadZoneContent(zone, this.scratch);
          this.lastUpload.set(zone, fp);
        }
      }
    }
  }

  duration(show: ShowRec | null): number {
    if (!show) return 0;
    let d = 0;
    for (const t of show.tracks) for (const s of t.segments) d = Math.max(d, s.start + s.duration);
    return d;
  }

  seek(t: number) {
    this.time = t;
    this.lastUpload.clear();
    for (const pa of this.assets.values()) if (pa.video) pa.video.currentTime = t % (pa.video.duration || 1);
  }
}
