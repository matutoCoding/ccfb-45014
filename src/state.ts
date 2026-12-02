// 应用状态:加载/保存项目,内置演示数据(一座门楼 + 三台投影机)
import { db, uid } from './db';
import { buildGateTower, serializeMesh, deserializeMesh, type MeshData } from './mesh';
import type { AppState, Project, ProjectorRec, ShowRec, ModelRec } from './types';
import { projectorViewProj } from './projector';
import type { ProjGPU, Renderer } from './gpu';
import { ContentPlayer } from './content';

export class App {
  state: AppState = { project: null, projectors: [], show: null, assets: [], model: null };
  mesh: MeshData | null = null;
  renderer: Renderer | null = null;
  player: ContentPlayer | null = null;
  onChange: () => void = () => {};

  async openProject(id: string) {
    const p = await db.get<Project>('projects', id);
    if (!p) return;
    this.state.project = p;
    this.state.projectors = await db.projectorsOf(id);
    const shows = await db.showsOf(id);
    this.state.show = shows[0] ?? null;
    this.state.assets = await db.assetsOf(id);
    if (p.modelId) {
      this.state.model = (await db.get<ModelRec>('models', p.modelId)) ?? null;
      this.loadModelMesh();
    }
    if (this.player) await this.player.setAssets(this.state.assets);
    this.onChange();
  }

  loadModelMesh() {
    const m = this.state.model;
    if (!m || !this.renderer) return;
    if (m.mesh) {
      this.mesh = deserializeMesh(m.mesh);
      this.renderer.setMesh(this.mesh);
    }
    if (m.points && m.pointCount) {
      const f = new Float32Array(m.points);
      const n = m.pointCount;
      this.renderer.setPointCloud(f.subarray(0, n * 3), f.subarray(n * 3, n * 6));
    } else {
      this.renderer.setPointCloud(new Float32Array(0), new Float32Array(0));
    }
  }

  async saveProject() { if (this.state.project) await db.saveProject(this.state.project); }
  async saveProjector(p: ProjectorRec) { await db.saveProjector(p); }
  async saveShow() { if (this.state.show) await db.saveShow(this.state.show); }

  projGPUList(): ProjGPU[] {
    return this.state.projectors
      .filter(p => p.enabled)
      .slice(0, 4)
      .map(p => ({ viewProj: projectorViewProj(p), gain: p.gain * (p.lumens / 16000) }));
  }
}

// ---------- 演示项目 ----------
export async function ensureDemoProject(): Promise<void> {
  const projects = await db.projects();
  if (projects.length) return;

  // 内置门楼模型
  const mesh = buildGateTower();
  const modelId = uid();
  await db.saveModel({
    id: modelId,
    name: '古城门楼(内置示例)',
    kind: 'builtin',
    mesh: serializeMesh(mesh),
    bounds: mesh.bounds,
  } as ModelRec);

  const pid = uid();
  const project: Project = {
    id: pid,
    name: '古城门楼投影秀(演示)',
    createdAt: Date.now(),
    modelId,
    ambient: {
      moonIntensity: 0.25,
      moonElevation: 45,
      moonAzimuth: 160,
      lamps: [
        { pos: [-14, 6, 20], intensity: 0.5, color: [1, 0.85, 0.6], on: true },
        { pos: [14, 6, 20], intensity: 0.5, color: [1, 0.85, 0.6], on: true },
      ],
    },
    audienceCam: { pos: [0, 1.7, 40], yaw: Math.PI, pitch: 0.08 },
    feather: 0.12,
    projBrightness: 1.0,
  };
  await db.saveProject(project);

  // 三台投影机:左/中/右,覆盖立面,中间重叠
  const projs: Omit<ProjectorRec, 'id' | 'projectId'>[] = [
    { name: '投影机 A(左)', lumens: 20000, resX: 1920, resY: 1200, throwRatio: 1.4, pos: [-13, 3, 28], target: [-5, 7, 0], gain: 1, enabled: true },
    { name: '投影机 B(中)', lumens: 20000, resX: 1920, resY: 1200, throwRatio: 1.4, pos: [0, 3, 30], target: [0, 7, 0], gain: 1, enabled: true },
    { name: '投影机 C(右)', lumens: 20000, resX: 1920, resY: 1200, throwRatio: 1.4, pos: [13, 3, 28], target: [5, 7, 0], gain: 1, enabled: true },
  ];
  for (const p of projs) await db.saveProjector({ ...p, id: uid(), projectId: pid } as ProjectorRec);

  const show: ShowRec = { id: uid(), projectId: pid, name: '默认节目', tracks: [] };
  await db.saveShow(show);
}
