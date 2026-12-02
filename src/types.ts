import type { Vec3 } from './math';

// 建筑部位分区(着色器内 zone id 与此一致)
export const ZONES = ['屋顶', '斗拱', '墙体', '柱子', '匾额', '台基'] as const;
export const ZONE_ENV = 6; // 环境(地面等,不接收投影内容)
export const ZONE_COLORS = ['#8a8f99', '#c8a45c', '#b0563f', '#9c3d31', '#2f4d7a', '#6b6f77', '#3a3f47'];

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  modelId: string | null;
  // 环境光设置
  ambient: AmbientSettings;
  // 观众视角预设之外的自由相机状态
  audienceCam: { pos: Vec3; yaw: number; pitch: number };
  // 融合参数
  feather: number;      // 融合带宽度(投影机 UV 空间,0~0.5)
  projBrightness: number; // 投影亮度整体曝光
}

export interface AmbientSettings {
  moonIntensity: number;   // 月光强度 (任意单位,0~1)
  moonElevation: number;   // 度
  moonAzimuth: number;     // 度
  lamps: StreetLamp[];     // 路灯,最多 4
}

export interface StreetLamp { pos: Vec3; intensity: number; color: Vec3; on: boolean; }

export type ModelKind = 'builtin' | 'obj' | 'pointcloud';

export interface ModelRec {
  id: string;
  name: string;
  kind: ModelKind;
  // obj / 内置模型: 序列化网格; 点云: 点数组
  mesh?: ArrayBuffer;       // 自定义二进制布局,见 mesh.ts serializeMesh
  points?: ArrayBuffer;     // xyz + rgb f32/u8 点云
  pointCount?: number;
  photos?: { name: string; blob: Blob }[]; // 参考照片
  bounds: { min: Vec3; max: Vec3 };
}

export interface ProjectorRec {
  id: string;
  projectId: string;
  name: string;
  lumens: number;      // 流明
  resX: number; resY: number;
  throwRatio: number;  // 投射比 = 距离/画面宽
  pos: Vec3;           // 广场上的位置
  target: Vec3;        // 对准点
  gain: number;        // 校正增益(融合校准用)
  enabled: boolean;
}

export interface ShowSegment { assetId: string; start: number; duration: number; }
export interface ShowTrack { zone: number; segments: ShowSegment[]; }
export interface ShowRec {
  id: string;
  projectId: string;
  name: string;
  tracks: ShowTrack[];
}

export type AssetType = 'video' | 'image' | 'sequence';
export interface AssetRec {
  id: string;
  projectId: string;
  name: string;
  type: AssetType;
  blob?: Blob;          // video / image
  frames?: Blob[];      // 图片序列
  fps?: number;
}

export interface AppState {
  project: Project | null;
  projectors: ProjectorRec[];
  show: ShowRec | null;
  assets: AssetRec[];
  model: ModelRec | null;
}
