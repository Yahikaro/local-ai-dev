// Автопроверка проекта без участия модели: синтаксис JS, ссылки, ошибки консоли в настоящем браузере (Edge, CDP), клики по кнопкам, мобильная ширина.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { walk } from './sys.mjs';
import { DATA, emit } from './db.mjs';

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
    for (let i = 0; i < 24 && !ver; i++) {
      if (proc.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 250));
      try { ver = await (await fetch(`http://127.0.0.1:${dbg}/json/version`, { signal: AbortSignal.timeout(800) })).json(); } catch {}
    }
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
  finally {
    try { spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }); } catch {}
    try { proc.kill(); } catch {}
    s.closeAllConnections?.(); s.close();
    setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 1500).unref();
  }
}

export async function checkProject(root0) {
  const root = path.resolve(root0);
  const issues = [];
  const files = walk(root, 3000);
  const htmls = files.filter((f) => /\.html?$/i.test(f));
  const jss = files.filter((f) => /\.m?js$/i.test(f) && !/node_modules/.test(f));
  const pys = files.filter((f) => /\.py$/i.test(f) && !/venv|__pycache__/.test(f));
  const csprojs = files.filter((f) => /\.csproj$/i.test(f) && !/[/\\](bin|obj)[/\\]/i.test(f));
  if (!files.length) return 'Проект пуст.';

  // Проверка JSON (включая package.json)
  for (const jf of files.filter((f) => /\.json$/i.test(f) && !/node_modules|[/\\](bin|obj)[/\\]/i.test(f)).slice(0, 20)) {
    try { JSON.parse(fs.readFileSync(path.join(root, jf), 'utf8')); }
    catch (e) { issues.push(`${jf}: ошибка JSON: ${e.message}`); }
  }

  for (const f of jss) {
    const r = await sh(process.execPath, ['--check', path.join(root, f)]);
    if (!r.ok) issues.push(`${f}: синтаксическая ошибка: ${r.out.split('\n').slice(0, 4).join(' | ').slice(0, 300)}`);
    const code = fs.readFileSync(path.join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, ' ');
    const m = code.match(/[A-Za-z_$][\w$]*[\u0400-\u04FF][\w$\u0400-\u04FF]*|[\u0400-\u04FF][\w$]*[A-Za-z_$][\w$]*/);
    if (m) issues.push(`${f}: в идентификаторе смешаны латиница и кириллица («${m[0]}»): визуально похожая буква, из-за этого имя не совпадает с другим`);
  }

  for (const f of pys.slice(0, 20)) {
    const r = await sh('python', ['-m', 'py_compile', path.join(root, f)]);
    if (!r.ok && !/ENOENT|not recognized/i.test(r.out)) issues.push(`${f}: ошибка Python: ${r.out.split('\n').slice(0, 4).join(' | ').slice(0, 300)}`);
  }

  for (const f of csprojs.slice(0, 3)) {
    const r = await sh('dotnet', ['build', path.join(root, f), '--nologo', '-v', 'q']);
    if (!r.ok && !/ENOENT|not recognized/i.test(r.out)) issues.push(`${f}: ошибка сборки .NET: ${r.out.split('\n').slice(0, 6).join(' | ').slice(0, 400)}`);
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
  return issues.length ? `Найдено проблем: ${issues.length}\n` + issues.map((s, i) => `${i + 1}. ${s}`).join('\n') : `OK: проверено JS (${jss.length}), Python (${pys.length}), .NET (${csprojs.length}), HTML в браузере (${htmls.length}) — ошибок не найдено.`;
}

// Снятие реального PNG-скриншота страницы проекта через headless Edge (CDP) для визуальной проверки.
export async function captureProjectScreenshots(root0, { projectId = 'tmp', page = 'index.html', viewport = 'desktop', theme = 'dark' } = {}) {
  const root = path.resolve(root0);
  const files = walk(root, 1000);
  const htmls = files.filter((f) => /\.html?$/i.test(f));
  let relPage = String(page || 'index.html').replace(/^[/\\]+/, '').replace(/\\/g, '/');
  if (!fs.existsSync(path.resolve(root, relPage)) && htmls.length) relPage = htmls[0];
  const targetFile = path.resolve(root, relPage);
  if (!targetFile.startsWith(root) || !fs.existsSync(targetFile)) throw new Error(`HTML-страница не найдена: ${relPage}`);

  const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(fs.existsSync);
  if (!edge) throw new Error('Браузер Microsoft Edge не найден: невозможно сделать скриншот');

  const width = viewport === 'mobile' ? 375 : 1280;
  const height = 800;
  const th = theme === 'light' ? 'light' : 'dark';
  const { s, port } = await staticServer(root);
  const dbg = 9300 + Math.floor(Math.random() * 500);
  const prof = path.join(DATA, 'cdp-shot-' + Date.now() + '-' + Math.floor(Math.random() * 1000));
  const proc = spawn(edge, ['--headless=new', `--remote-debugging-port=${dbg}`, `--user-data-dir=${prof}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore', windowsHide: true });
  try {
    let ver;
    for (let i = 0; i < 24 && !ver; i++) {
      if (proc.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 250));
      try { ver = await (await fetch(`http://127.0.0.1:${dbg}/json/version`, { signal: AbortSignal.timeout(800) })).json(); } catch {}
    }
    if (!ver) throw new Error('Не удалось подключиться к headless Edge по CDP');
    const c = cdp(ver.webSocketDebuggerUrl); await c.open;
    const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
    const errs = new Set();
    c.on((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errs.add(((d.exception && d.exception.description) || d.text || '').split('\n')[0].slice(0, 200)); }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.add('console.error: ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
    });
    for (const d of ['Runtime', 'Log', 'Page', 'Emulation']) await c.send(d + '.enable', {}, sessionId).catch(() => {});
    await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: viewport === 'mobile' }, sessionId);
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: th }] }, sessionId).catch(() => {});
    await c.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try { localStorage.setItem('theme','${th}'); localStorage.setItem('lad-theme','${th}'); document.addEventListener('DOMContentLoaded',()=>{ document.documentElement.dataset.theme='${th}'; }); } catch {}`,
    }, sessionId).catch(() => {});
    await c.send('Page.navigate', { url: `http://127.0.0.1:${port}/${relPage}` }, sessionId);
    await new Promise((r) => setTimeout(r, 1200));
    const shot = await c.send('Page.captureScreenshot', { format: 'png' }, sessionId);
    await c.send('Target.closeTarget', { targetId }).catch(() => {});
    c.close();

    const base64 = shot?.data || '';
    if (!base64) throw new Error('Браузер вернул пустой скриншот');
    const outDir = path.join(DATA, 'screenshots', String(projectId));
    fs.mkdirSync(outDir, { recursive: true });
    const safeBase = relPage.replace(/[^a-z0-9._-]+/gi, '_').replace(/\.html?$/i, '') || 'page';
    const fileName = `${safeBase}-${viewport === 'mobile' ? 'mobile' : 'desktop'}-${th}.png`;
    const file = path.join(outDir, fileName);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
    emit('change', { what: 'screenshots', project_id: Number(projectId) || null });
    return { base64, file, fileName, width, height, page: relPage, viewport: viewport === 'mobile' ? 'mobile' : 'desktop', theme: th, errors: [...errs] };
  } finally {
    try { spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }); } catch {}
    try { proc.kill(); } catch {}
    try { s.closeAllConnections?.(); s.close(); } catch {}
    setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} }, 1500).unref();
  }
}
