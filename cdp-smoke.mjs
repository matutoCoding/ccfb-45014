// 通过 CDP 驱动无头 Chrome 打开页面并取回渲染结果文本
// 用法: node cdp-smoke.mjs <url> [timeoutMs]
const url = process.argv[2];
const timeoutMs = parseInt(process.argv[3] ?? '30000');

const list = await fetch('http://127.0.0.1:9222/json/list').then(r => r.json());
let target = list.find(t => t.type === 'page');
if (!target) {
  target = await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' }).then(r => r.json());
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const mid = ++id;
  pending.set(mid, { resolve, reject });
  ws.send(JSON.stringify({ id: mid, method, params }));
});
const logs = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id).resolve(msg.result); pending.delete(msg.id); }
  if (msg.method === 'Runtime.consoleAPICalled') {
    logs.push(msg.params.args.map(a => a.value ?? a.description ?? '').join(' '));
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    logs.push('EXCEPTION: ' + (msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text));
  }
};
await new Promise(r => (ws.onopen = r));
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });

const deadline = Date.now() + timeoutMs;
let text = '';
while (Date.now() < deadline) {
  await new Promise(r => setTimeout(r, 1000));
  const res = await send('Runtime.evaluate', { expression: 'document.body ? document.body.innerText : ""', returnByValue: true });
  text = res?.result?.value ?? '';
  if (/SMOKE (OK|FAIL)/.test(text)) break;
}
console.log('=== PAGE TEXT ===');
console.log(text.slice(0, 4000));
if (logs.length) { console.log('=== CONSOLE ==='); console.log(logs.slice(0, 40).join('\n')); }
await send('Page.close').catch(() => {});
process.exit(/SMOKE OK/.test(text) ? 0 : 1);
