// IndexedDB 存储层:项目、模型、投影机、节目、素材
import type { Project, ModelRec, ProjectorRec, ShowRec, AssetRec } from './types';

const DB_NAME = 'gulou-projection-mapping';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of ['projects', 'models', 'projectors', 'shows', 'assets']) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(db => new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

export const db = {
  put: (store: 'projects' | 'models' | 'projectors' | 'shows' | 'assets', rec: any): Promise<any> =>
    tx(store, 'readwrite', s => s.put(rec)),
  get: <T>(store: string, id: string): Promise<T | undefined> =>
    tx(store as any, 'readonly', s => s.get(id) as IDBRequest<T>),
  del: (store: string, id: string): Promise<any> => tx(store as any, 'readwrite', s => s.delete(id)),
  all: <T>(store: string): Promise<T[]> => tx(store as any, 'readonly', s => s.getAll() as IDBRequest<T[]>),

  projects: () => db.all<Project>('projects'),
  saveProject: (p: Project) => db.put('projects', p),
  deleteProject: async (id: string) => {
    await db.del('projects', id);
    for (const pr of await db.all<ProjectorRec>('projectors')) if (pr.projectId === id) await db.del('projectors', pr.id);
    for (const s of await db.all<ShowRec>('shows')) if (s.projectId === id) await db.del('shows', s.id);
    for (const a of await db.all<AssetRec>('assets')) if (a.projectId === id) await db.del('assets', a.id);
  },
  models: () => db.all<ModelRec>('models'),
  saveModel: (m: ModelRec) => db.put('models', m),
  projectorsOf: async (pid: string) => (await db.all<ProjectorRec>('projectors')).filter(p => p.projectId === pid),
  saveProjector: (p: ProjectorRec) => db.put('projectors', p),
  deleteProjector: (id: string) => db.del('projectors', id),
  showsOf: async (pid: string) => (await db.all<ShowRec>('shows')).filter(s => s.projectId === pid),
  saveShow: (s: ShowRec) => db.put('shows', s),
  assetsOf: async (pid: string) => (await db.all<AssetRec>('assets')).filter(a => a.projectId === pid),
  saveAsset: (a: AssetRec) => db.put('assets', a),
  deleteAsset: (id: string) => db.del('assets', id),
};

export const uid = () => crypto.randomUUID();
