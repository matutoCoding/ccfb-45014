// 应用入口:初始化 WebGPU、路由、全局渲染循环
import { App, ensureDemoProject } from './state';
import { Renderer } from './gpu';
import { ContentPlayer } from './content';
import { db } from './db';
import { projectsPage } from './pages/projects';
import { modelPage } from './pages/model';
import { projectorsPage } from './pages/projectors';
import { blendPage } from './pages/blend';
import { showPage } from './pages/show';
import { audiencePage } from './pages/audience';
import { reportPage } from './pages/report';
import type { Page } from './pages/common';

const TABS: [string, string][] = [
  ['projects', '项目'],
  ['model', '建筑模型'],
  ['projectors', '投影机'],
  ['blend', '融合校正'],
  ['show', '节目编排'],
  ['audience', '观众视角'],
  ['report', '报表'],
];

const app = new App();
let currentPage: Page | null = null;
let currentTab = '';

async function go(tab: string) {
  if (!app.state.project && tab !== 'projects') tab = 'projects';
  currentPage?.onHide?.();
  currentTab = tab;
  document.querySelectorAll('#tabs button').forEach(b =>
    b.classList.toggle('active', (b as HTMLElement).dataset.tab === tab));
  const host = document.getElementById('page')!;
  host.innerHTML = '';
  const needProject = () => {
    host.append(Object.assign(document.createElement('p'), { textContent: '请先在「项目」页打开一个项目', style: 'padding:24px' }));
    return { el: document.createElement('div') } as Page;
  };
  let page: Page;
  switch (tab) {
    case 'projects': page = await projectsPage(app, go); break;
    case 'model': page = app.state.project ? modelPage(app, () => go(tab)) : needProject(); break;
    case 'projectors': page = app.state.project ? projectorsPage(app, () => go(tab)) : needProject(); break;
    case 'blend': page = app.state.project ? blendPage(app, () => go(tab)) : needProject(); break;
    case 'show': page = app.state.project ? showPage(app, () => go(tab)) : needProject(); break;
    case 'audience': page = app.state.project ? audiencePage(app, () => go(tab)) : needProject(); break;
    case 'report': page = app.state.project ? reportPage(app, () => go(tab)) : needProject(); break;
    default: page = await projectsPage(app, go);
  }
  currentPage = page;
  host.append(page.el);
  updateLabel();
}

function updateLabel() {
  document.getElementById('project-label')!.textContent =
    app.state.project ? `当前项目:${app.state.project.name}` : '未打开项目';
}

async function boot() {
  // 标签栏
  const tabs = document.getElementById('tabs')!;
  for (const [key, label] of TABS) {
    const b = document.createElement('button');
    b.textContent = label;
    b.dataset.tab = key;
    b.addEventListener('click', () => go(key));
    tabs.append(b);
  }

  // WebGPU 初始化
  try {
    app.renderer = await Renderer.create();
  } catch (err) {
    document.getElementById('gpu-error')!.hidden = false;
    console.error(err);
    return;
  }
  app.player = new ContentPlayer(app.renderer);

  await ensureDemoProject();
  const projects = await db.projects();
  if (projects.length && !app.state.project) await app.openProject(projects[0].id);
  app.onChange = updateLabel;

  await go(app.state.project ? 'model' : 'projects');

  // 调试/自动化测试钩子
  (window as any).__app = app;
  (window as any).__go = go;

  // 全局渲染循环
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (app.player && app.state.project) app.player.tick(app.state.show, now);
    currentPage?.frame?.(dt, now);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

boot();
