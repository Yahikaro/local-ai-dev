// Автопроверка проекта без участия модели: синтаксис JS, ссылки, ошибки консоли в настоящем браузере (Edge, CDP), клики по кнопкам, мобильная ширина.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { walk } from './sys.mjs';
import { DATA } from './db.mjs';

const MIME = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.mjs': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.xml': 'text/xml', '.txt': 'text/plain;charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const sh = (cmd, args) => new Promise((res) => execFile(cmd, args, { timeout: 15000, windowsHide: true }, (e, o, er) => res({ ok: !e, out: (er || o || (e && e.message) || '').trim() })));

function staticServer(root) {
  return new Promise((resolve) => {
    const s = http.createServer((q, r) => {
      let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const f = path.join(root, p);
      if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('not found'); }
      r.writeHead(200, { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(r);
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, port: s.address().port }));
  });
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl); let id = 0; const pend = new Map(); const ls = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } else ls.forEach((f) => f(m)); };
  const open = new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('CDP недоступен')); });
  return { open, on: (f) => ls.push(f), close: () => ws.close(), send: (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); }) };
}

async function browserCheck(root, pages, issues) {
  const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(fs.existsSync);
  if (!edge) { issues.push('Браузер Edge не найден: проверка в браузере пропущена'); return; }
  const { s, port } = await staticServer(root);
  const dbg = 9300 + Math.floor(Math.random() * 500);
  const prof = path.join(DATA, 'cdp-' + Date.now());
  const proc = spawn(edge, ['--headless=new', `--remote-debugging-port=${dbg}`, `--user-data-dir=${prof}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore', windowsHide: true });
  try {
    let ver;
    for (let i = 0; i < 40 && !ver; i++) { await new Promise((r) => setTimeout(r, 250)); try { ver = await (await fetch(`http://127.0.0.1:${dbg}/json/version`)).json(); } catch {} }
    if (!ver) { issues.push('Не удалось запустить браузер для проверки'); return; }
    const c = cdp(ver.webSocketDebuggerUrl); await c.open;
    for (const page of pages) {
      const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
      const errs = new Set();
      c.on((m) => {
        if (m.sessionId !== sessionId) return;
        if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errs.add(((d.exception && d.exception.description) || d.text || '').split('\n')[0].slice(0, 200)); }
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.add('console.error: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
        if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon\.ico/.test(m.params.entry.url || '')) errs.add(`${m.params.entry.text}${m.params.entry.url ? ' ' + m.params.entry.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, '') : ''}`.slice(0, 200));
      });
      for (const d of ['Runtime', 'Log', 'Page']) await c.send(d + '.enable', {}, sessionId);
      await c.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: true }, sessionId);
      await c.send('Page.navigate', { url: `http://127.0.0.1:${port}/${page}` }, sessionId);
      await new Promise((r) => setTimeout(r, 1800));
      const ev = async (expr) => (await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId)).result?.value;
      const info = await ev(`(() => ({ over: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('h1').length, imgNoAlt: [...document.images].filter(i => !i.hasAttribute('alt')).length }))()`);
      await ev(`document.querySelectorAll('button, [role=button]').forEach(b => { try { b.click(); } catch (e) { console.error('click: ' + e.message); } })`);
      await new Promise((r) => setTimeout(r, 700));
      if (info) {
        if (info.over > 4) issues.push(`${page}: горизонтальная прокрутка на ширине 375 px (выступает на ${info.over} px)`);
        if (info.h1 !== 1) issues.push(`${page}: заголовков h1 ${info.h1}, должен быть 1`);
        if (info.imgNoAlt) issues.push(`${page}: изображений без alt: ${info.imgNoAlt}`);
      }
      for (const e of errs) issues.push(`${page}: ошибка в браузере: ${e}`);
      await c.send('Target.closeTarget', { targetId });
    }
    c.close();
  } catch (e) { issues.push('Проверка в браузере прервана: ' + e.message); }
  finally { proc.kill(); s.close(); setTimeout(() => fs.rmSync(prof, { recursive: true, force: true }), 2500); }
}

export async function checkProject(root0) {
  const root = path.resolve(root0);
  const issues = [];
  const files = walk(root, 3000);
  const htmls = files.filter((f) => /\.html?$/i.test(f));
  const jss = files.filter((f) => /\.m?js$/i.test(f) && !/node_modules/.test(f));
  if (!files.length) return 'Проект пуст.';
  for (const f of jss) {
    const r = await sh(process.execPath, ['--check', path.join(root, f)]);
    if (!r.ok) issues.push(`${f}: синтаксическая ошибка: ${r.out.split('\n').slice(0, 4).join(' | ').slice(0, 300)}`);
    const code = fs.readFileSync(path.join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, ' ');
    const m = code.match(/[A-Za-z_$][\w$]*[\u0400-\u04FF][\w$\u0400-\u04FF]*|[\u0400-\u04FF][\w$]*[A-Za-z_$][\w$]*/);
    if (m) issues.push(`${f}: в идентификаторе смешаны латиница и кириллица («${m[0]}»): визуально похожая буква, из-за этого имя не совпадает с другим`);
  }
  for (const f of htmls) {
    const t = fs.readFileSync(path.join(root, f), 'utf8');
    for (const [, u] of t.matchAll(/(?:href|src)=["']([^"']+)["']/g)) {
      if (/^(https?:|mailto:|tel:|data:|javascript:|#|\/\/)/i.test(u)) continue;
      const clean = u.split(/[?#]/)[0]; if (!clean) continue;
      if (!fs.existsSync(path.resolve(root, path.dirname(f), clean))) issues.push(`${f}: ссылка на несуществующий файл «${u}»`);
    }
  }
  if (htmls.length) await browserCheck(root, htmls, issues);
  return issues.length ? `Найдено проблем: ${issues.length}\n` + issues.map((s, i) => `${i + 1}. ${s}`).join('\n') : `OK: синтаксис ${jss.length} JS-файлов, ссылки и ${htmls.length} страниц(ы) в браузере без ошибок.`;
}
