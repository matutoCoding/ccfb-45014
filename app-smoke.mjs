// 应用级冒烟测试:启动应用 → 切到融合校正页 → 测量均匀性 → 读取 KPI
const url = 'http://localhost:5199/';
const list = await fetch('http://127.0.0.1:9222/json/list').then(r => r.json());
let target = list.find(t => t.type === 'page');
if (!target) target = await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' }).then(r => r.json());
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve) => {
  const mid = ++id;
  pending.set(mid, resolve);
  ws.send(JSON.stringify({ id: mid, method, params }));
});
const logs = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown')
    logs.push('EXCEPTION: ' + (msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text));
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error')
    logs.push('CONSOLE.ERROR: ' + msg.params.args.map(a => a.value ?? a.description ?? '').join(' '));
};
await new Promise(r => (ws.onopen = r));
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });

const evalJs = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return 'EVAL-ERR: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r?.result?.value;
};

// 等应用启动
let ok = false;
for (let i = 0; i < 30; i++) {
  await new Promise(r => setTimeout(r, 1000));
  ok = await evalJs('!!(window.__app && window.__app.state.project && window.__app.renderer)');
  if (ok === true) break;
}
console.log('app booted:', ok);
if (ok !== true) { console.log(logs.join('\n')); process.exit(1); }

// 切到融合校正页
await evalJs('window.__go("blend"), "ok"');
await new Promise(r => setTimeout(r, 2000));

// 点击测量按钮
const clicked = await evalJs(`(() => {
  const btns = [...document.querySelectorAll('button')];
  const b = btns.find(x => x.textContent.includes('测量亮度均匀性'));
  if (b) { b.click(); return 'clicked'; }
  return 'not found: ' + btns.map(x => x.textContent).join('|');
})()`);
console.log('measure button:', clicked);

// 等 KPI 出现
let kpi = '';
for (let i = 0; i < 30; i++) {
  await new Promise(r => setTimeout(r, 1000));
  kpi = await evalJs(`[...document.querySelectorAll('.kpi .card')].map(c => c.innerText.replace(/\\n/g,' ')).join(' | ')`);
  if (kpi && kpi.includes('%')) break;
}
console.log('KPI:', kpi);

const overlay = await evalJs(`[...document.querySelectorAll('.overlay')].map(o => o.innerText).join(' || ')`);
console.log('overlay:', overlay);

// 自动校准后再测一次
await evalJs(`[...document.querySelectorAll('button')].find(x => x.textContent.includes('自动校准'))?.click(), 'ok'`);
let kpi2 = '';
for (let i = 0; i < 40; i++) {
  await new Promise(r => setTimeout(r, 1000));
  kpi2 = await evalJs(`[...document.querySelectorAll('.kpi .card')].map(c => c.innerText.replace(/\\n/g,' ')).join(' | ')`);
  if (kpi2 && kpi2 !== kpi && kpi2.includes('%')) break;
}
console.log('KPI after calib:', kpi2);

// 其他页面轮一遍,抓异常
for (const tab of ['projectors', 'show', 'audience', 'report', 'model', 'projects']) {
  await evalJs(`window.__go("${tab}"), "ok"`);
  await new Promise(r => setTimeout(r, 1500));
  const err = await evalJs('document.querySelector("#page") ? "ok" : "missing"');
  console.log(`tab ${tab}:`, err);
}

if (logs.length) { console.log('=== ERRORS ==='); console.log(logs.join('\n').slice(0, 3000)); process.exit(1); }
console.log('APP SMOKE OK');
process.exit(0);
