// 项目页:项目列表、新建、打开、删除
import { db, uid } from '../db';
import type { App } from '../state';
import type { Project } from '../types';
import { h, type Page } from './common';

export async function projectsPage(app: App, go: (page: string) => void): Promise<Page> {
  const el = h('div', { style: 'padding:24px;max-width:760px;margin:0 auto' });
  const projects = await db.projects();

  el.append(h('h3', {}, '项目列表'));
  if (!projects.length) el.append(h('p', { class: 'hint' }, '暂无项目'));

  for (const p of projects) {
    const isCur = app.state.project?.id === p.id;
    el.append(h('div', { class: 'list-item' + (isCur ? ' active' : '') },
      h('div', { class: 'grow' },
        h('div', { class: 'name' }, p.name),
        h('div', { class: 'hint' }, `创建于 ${new Date(p.createdAt).toLocaleString('zh-CN')}`),
      ),
      h('button', {
        class: 'btn primary', onclick: async () => { await app.openProject(p.id); go('model'); },
      }, isCur ? '已打开' : '打开'),
      h('button', {
        class: 'btn danger', onclick: async () => {
          if (confirm(`删除项目「${p.name}」及其投影机/节目/素材?`)) {
            await db.deleteProject(p.id);
            if (app.state.project?.id === p.id) app.state.project = null;
            go('projects');
          }
        },
      }, '删除'),
    ));
  }

  el.append(h('h3', {}, '新建项目'));
  const nameInp = h('input', { type: 'text', placeholder: '项目名称,如:南门楼中秋投影秀', style: 'flex:1' }) as HTMLInputElement;
  el.append(h('div', { class: 'row' }, nameInp, h('button', {
    class: 'btn primary',
    onclick: async () => {
      const name = nameInp.value.trim() || '未命名项目';
      // 复制演示项目的环境与投影机配置作为模板
      const demo = (await db.projects())[0];
      const p: Project = {
        id: uid(), name, createdAt: Date.now(),
        modelId: demo?.modelId ?? null,
        ambient: demo ? structuredClone(demo.ambient) : { moonIntensity: 0.25, moonElevation: 45, moonAzimuth: 160, lamps: [] },
        audienceCam: { pos: [0, 1.7, 40], yaw: Math.PI, pitch: 0.08 },
        feather: 0.12, projBrightness: 1,
      };
      await db.saveProject(p);
      if (demo) {
        for (const pr of await db.projectorsOf(demo.id))
          await db.saveProjector({ ...pr, id: uid(), projectId: p.id });
        await db.saveShow({ id: uid(), projectId: p.id, name: '默认节目', tracks: [] });
      }
      await app.openProject(p.id);
      go('model');
    },
  }, '新建并打开')));

  el.append(h('h3', {}, '说明'));
  el.append(h('p', { class: 'hint' },
    '所有数据保存在浏览器 IndexedDB 中,刷新不丢失。建议流程:建筑模型 → 投影机 → 融合校正 → 节目编排 → 观众视角 → 报表输出。'));

  return { el };
}
