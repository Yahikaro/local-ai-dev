// HTTP-шлюз: один API для интерфейса (позже для Telegram). Слушает только 127.0.0.1.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { all, get, run, getSettings, setSetting, bus, emit, log, backup, autoBackupIfDue, cleanupEphemeralChats, searchMemory, addMemory, DATA, DEFAULTS } from './db.mjs';
import { install as installApi2 } from './api2.mjs';
import { syncModel } from './hw.mjs';
import { oget, opost, pullStream, resources, analyzeProject, git, isRepo, walk, unloadAllModels } from './sys.mjs';
import { startScheduler, tick, control, answerApproval, current, queueState } from './agent.mjs';
import { lanAuth, ensureLanPin, generatePin, listLanAddresses, isLoopbackIp, getCloudflareStatus, startCloudflareTunnel, stopCloudflareTunnel } from './lan.mjs';

const PORT = +(process.env.LAD_PORT || 7471);
const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(REPO_ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };
const J = (res, data, code = 200) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
const body = (req) => new Promise((ok, no) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > 14e6) no(new Error('Слишком большой запрос')); }); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch { no(new Error('Некорректный JSON')); } }); });
const need = (c, m) => { if (!c) { const e = new Error(m); e.code = 400; throw e; } };
const proj = (id) => { const p = get('SELECT * FROM projects WHERE id=?', id); need(p, 'Проект не найден'); return p; };
const safe = (p, rel) => { const full = path.resolve(p.path, rel || '.'); const r = path.relative(p.path, full); need(!r.startsWith('..') && !path.isAbsolute(r), 'Путь вне проекта'); return full; };

const routes = [];
const R = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

R('GET', '/api/state', () => {
  const s = getSettings();
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) n FROM tasks GROUP BY status').map((r) => [r.status, r.n]));
  return { settings: s, resources: resources(), counts, hold: queueState.hold, running: current.ctl ? { id: current.ctl.task.id, title: current.ctl.task.title } : null,
    approvals: all(`SELECT a.*, t.title task_title FROM approvals a JOIN tasks t ON t.id=a.task_id WHERE a.status='pending' ORDER BY a.id`), dataDir: DATA, defaults: DEFAULTS };
});
R('PUT', '/api/settings', async (req, res) => {
  const b = await body(req);
  const local = isLoopbackIp(req.socket?.remoteAddress || '');
  const prev = getSettings();
  const PROTECTED = new Set(['lan_enabled', 'lan_pin', 'cf_enabled', 'cf_token', 'perm_fs_write', 'perm_fs_delete', 'perm_fs_outside', 'perm_run', 'perm_git', 'perm_network', 'perm_cmd_allowlist', 'projects_dir']);
  for (const [k, v] of Object.entries(b)) {
    if (!local && PROTECTED.has(k)) throw Object.assign(new Error('Изменение прав и настроек сети доступно только на самом ПК'), { code: 403 });
    setSetting(k, v);
  }
  const next = getSettings();
  if ((next.lan_enabled === '1' || next.cf_enabled === '1') && !/^\d{6}$/.test(next.lan_pin)) ensureLanPin(getSettings, setSetting);
  if (prev.lan_pin !== next.lan_pin || (prev.lan_enabled === '1' && next.lan_enabled !== '1') || (prev.cf_enabled === '1' && next.cf_enabled !== '1')) lanAuth.revokeAll();
  if (prev.lan_enabled !== next.lan_enabled) {
    res.once('finish', () => {
      applyServerBind().catch((e) => log('error', 'rebind: ' + e.message));
    });
  }
  if (prev.cf_enabled !== next.cf_enabled || prev.cf_token !== next.cf_token) {
    if (next.cf_enabled === '1') {
      startCloudflareTunnel(PORT, next.cf_token, () => emit('change', { what: 'cf' })).catch((e) => log('error', 'cf: ' + e.message));
    } else {
      stopCloudflareTunnel();
    }
  }
  emit('change', { what: 'settings' }); tick(); return { ok: true };
});
R('POST', '/api/queue/:action', (req, _r, { action }) => { setSetting('queue_paused', action === 'pause' ? '1' : '0'); emit('change', { what: 'tasks' }); tick(); return { ok: true }; });

// проекты
R('GET', '/api/projects', () => all(`SELECT p.*, (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id) tasks, (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.status='done') done FROM projects p ORDER BY id DESC`));
R('POST', '/api/projects', async (req) => {
  const b = await body(req);
  const s = getSettings();
  let dir = b.path ? path.resolve(String(b.path)) : '';
  let created = false;
  if (b.import) {
    need(dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory(), 'Папка не найдена: ' + dir);
  } else {
    need(b.name && String(b.name).trim(), 'Нужно название');
    dir = dir || path.join(s.projects_dir, String(b.name).trim().replace(/[<>:"/\\|?*]/g, '_'));
    need(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0, 'Папка уже существует и не пуста: ' + dir);
    fs.mkdirSync(dir, { recursive: true });
    created = true;
  }
  need(!get('SELECT 1 FROM projects WHERE path=?', dir), 'Этот проект уже добавлен');
  if (created) await git(dir, ['init']);
  const an = await analyzeProject(dir);
  const name = (b.name && String(b.name).trim()) || path.basename(dir);
  const id = run('INSERT INTO projects(name,path,description,stack,spec,analysis,created_at) VALUES(?,?,?,?,?,?,?)', name, dir, b.description || '', an.stack.join(', '), b.spec || '', JSON.stringify(an), Date.now()).lastInsertRowid;
  if (b.import) addMemory({ project_id: Number(id), kind: 'import', title: 'Импорт проекта', body: `Стек: ${an.stack.join(', ') || 'не определён'}. Файлов: ${an.files}. Точки входа: ${an.entries.join(', ') || '-'}. TODO/FIXME: ${an.todo}. Тестовых файлов: ${an.tests}. ${an.git ? `Git: ${an.git.branch}, коммитов ${an.git.commits}, несохранённых изменений ${an.git.dirty}.` : 'Git нет.'}` });
  emit('change', { what: 'projects' });
  return { id: Number(id) };
});
R('GET', '/api/projects/:id', (_q, _r, { id }) => proj(id));
R('PUT', '/api/projects/:id', async (req, _r, { id }) => { proj(id); const b = await body(req); for (const k of ['name', 'description', 'spec', 'kb_ids']) if (k in b) run(`UPDATE projects SET ${k}=? WHERE id=?`, String(b[k]), id); emit('change', { what: 'projects' }); return { ok: true }; });
R('DELETE', '/api/projects/:id', (_q, _r, { id }) => { proj(id); run(`DELETE FROM tasks WHERE project_id=? AND status IN ('draft','queued','paused')`, id); run('DELETE FROM projects WHERE id=?', id); emit('change', { what: 'projects' }); return { ok: true, note: 'Файлы проекта на диске не тронуты' }; });
R('POST', '/api/projects/:id/analyze', async (_q, _r, { id }) => { const p = proj(id); const an = await analyzeProject(p.path); run('UPDATE projects SET analysis=?, stack=? WHERE id=?', JSON.stringify(an), an.stack.join(', '), id); emit('change', { what: 'projects' }); return an; });
R('POST', '/api/projects/:id/plan', async (req, _r, { id }) => {
  const p = proj(id); const b = await body(req);
  const spec = String(b.spec || p.spec || ''); need(spec.trim(), 'Нет технического задания');
  run('UPDATE projects SET spec=? WHERE id=?', spec, id);
  const tid = run('INSERT INTO tasks(project_id,kind,title,prompt,criteria,status,priority,created_at) VALUES(?,?,?,?,?,?,?,?)', id, 'plan', 'Разбить ТЗ на задачи', spec, b.auto ? 'auto' : '', 'queued', 5, Date.now()).lastInsertRowid;
  emit('change', { what: 'tasks' }); tick(); return { id: Number(tid) };
});
R('GET', '/api/projects/:id/files', (req, _r, { id }) => {
  const p = proj(id); const rel = new URL(req.url, 'http://x').searchParams.get('path') || '';
  const full = safe(p, rel);
  return fs.readdirSync(full, { withFileTypes: true }).filter((e) => e.name !== '.git' && e.name !== 'node_modules')
    .map((e) => ({ name: e.name, dir: e.isDirectory() })).sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name));
});
R('GET', '/api/projects/:id/file', (req, _r, { id }) => {
  const p = proj(id); const full = safe(p, new URL(req.url, 'http://x').searchParams.get('path'));
  const st = fs.statSync(full); need(st.isFile(), 'Не файл'); need(st.size < 1.5e6, 'Файл слишком большой для просмотра');
  const buf = fs.readFileSync(full); need(!buf.includes(0), 'Бинарный файл');
  return { text: buf.toString('utf8') };
});
R('PUT', '/api/projects/:id/file', async (req, _r, { id }) => {
  const p = proj(id); const b = await body(req); const full = safe(p, b.path);
  need(!/^\.git([\\/]|$)/.test(path.relative(p.path, full)), 'Запись в .git запрещена');
  fs.writeFileSync(full, String(b.text ?? '')); return { ok: true };
});
R('GET', '/api/projects/:id/git', async (_q, _r, { id }) => {
  const p = proj(id);
  if (!(await isRepo(p.path))) return { repo: false };
  return { repo: true, status: (await git(p.path, ['status', '--short'])).out, log: (await git(p.path, ['log', '-15', '--pretty=%h|%ar|%s'])).out.split('\n').filter(Boolean).map((l) => l.split('|')), diff: (await git(p.path, ['diff', '--stat'])).out };
});
R('GET', '/api/projects/:id/diff', async (_q, _r, { id }) => ({ diff: (await git(proj(id).path, ['diff', 'HEAD'], 30000)).out.slice(0, 200000) }));
R('POST', '/api/projects/:id/git/:act', async (req, _r, { id, act }) => {
  const p = proj(id); const b = await body(req);
  if (act === 'init') { const r = await git(p.path, ['init']); need(r.ok, r.err); return { ok: true }; }
  if (act === 'checkpoint') {
    await git(p.path, ['add', '-A']);
    const r = await git(p.path, ['-c', 'user.name=LocalAIDev', '-c', 'user.email=lad@localhost', 'commit', '-m', b.message || 'lad: ручная контрольная точка']);
    return { ok: r.ok, out: r.out || r.err };
  }
  if (act === 'rollback') {
    need(b.confirm === true && /^[0-9a-f]{4,40}$/.test(b.hash || ''), 'Нужны hash и подтверждение');
    await git(p.path, ['add', '-A']);
    await git(p.path, ['-c', 'user.name=LocalAIDev', '-c', 'user.email=lad@localhost', 'commit', '-m', 'lad: сохранение перед откатом']);
    const r = await git(p.path, ['reset', '--hard', b.hash]);
    return { ok: r.ok, out: r.out || r.err, note: 'Состояние до отката сохранено отдельным коммитом (git reflog)' };
  }
  need(false, 'Неизвестное действие');
});

// задачи
R('GET', '/api/tasks', (req) => {
  const q = new URL(req.url, 'http://x').searchParams; const w = [], a = [];
  if (q.get('project')) { w.push('t.project_id=?'); a.push(+q.get('project')); }
  if (q.get('status')) { w.push('t.status=?'); a.push(q.get('status')); }
  return all(`SELECT t.id,t.project_id,t.parent_id,t.kind,t.title,t.status,t.priority,t.attempts,t.max_attempts,t.model,t.error,t.run_after,t.created_at,t.started_at,t.finished_at,t.checkpoint, p.name project FROM tasks t LEFT JOIN projects p ON p.id=t.project_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY t.id DESC LIMIT 300`, ...a);
});
R('POST', '/api/tasks', async (req) => {
  const b = await body(req); proj(b.project_id); need(b.title && b.prompt, 'Нужны название и описание задачи');
  const refs = (b.files || []).map((f) => path.basename(String(f))).slice(0, 20);
  const prompt = String(b.prompt) + (refs.length ? '\n\nРеференсы от пользователя (папка references/ в проекте):\n' + refs.map((f) => `- references/${f}`).join('\n') : '');
  const id = run('INSERT INTO tasks(project_id,title,prompt,criteria,priority,max_attempts,run_after,model,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    b.project_id, String(b.title).slice(0, 200), prompt, String(b.criteria || ''), +b.priority || 0, +b.max_attempts || 2, b.run_after || null, b.model || '', b.draft ? 'draft' : 'queued', Date.now()).lastInsertRowid;
  emit('change', { what: 'tasks' }); tick(); return { id: Number(id) };
});
R('GET', '/api/tasks/:id', (_q, _r, { id }) => {
  const t = get('SELECT * FROM tasks WHERE id=?', id); need(t, 'Нет такой задачи'); delete t.state;
  return { task: t, events: all('SELECT * FROM task_events WHERE task_id=? ORDER BY id', id), approvals: all('SELECT * FROM approvals WHERE task_id=? ORDER BY id', id) };
});
R('POST', '/api/tasks/:id/:act', (_q, _r, { id, act }) => { need(['pause', 'resume', 'cancel', 'retry', 'queue', 'skip'].includes(act), 'Неизвестное действие'); control(+id, act); return { ok: true }; });
R('DELETE', '/api/tasks/:id', (_q, _r, { id }) => { const t = get('SELECT status FROM tasks WHERE id=?', id); need(t && !['running', 'waiting'].includes(t.status), 'Нельзя удалить выполняющуюся задачу'); run('DELETE FROM task_events WHERE task_id=?', id); run('DELETE FROM tasks WHERE id=?', id); emit('change', { what: 'tasks' }); return { ok: true }; });
R('POST', '/api/approvals/:id', async (req, _r, { id }) => { const b = await body(req); answerApproval(id, b.decision, b.answer || ''); return { ok: true }; });

// модели
R('GET', '/api/models', async () => {
  const s = getSettings();
  try {
    const [tags, ps] = await Promise.all([oget('/api/tags'), oget('/api/ps')]);
    return { ok: true, active: s.model, loaded: (ps.models || []).map((m) => ({ name: m.name, vram: m.size_vram, size: m.size })),
      models: (tags.models || []).map((m) => ({ name: m.name, size: m.size, family: m.details?.family, params: m.details?.parameter_size, quant: m.details?.quantization_level, modified: m.modified_at })) };
  } catch (e) { return { ok: false, error: 'Ollama недоступен: ' + e.message, active: s.model, models: [], loaded: [] }; }
});
R('POST', '/api/models/select', async (req) => { const b = await body(req); need(b.name, 'Нет имени'); setSetting('model', b.name); emit('change', { what: 'settings' }); return { ok: true }; });
R('POST', '/api/models/unload', async () => { const ps = await oget('/api/ps'); for (const m of ps.models || []) await opost('/api/generate', { model: m.name, keep_alive: 0 }); emit('change', { what: 'models' }); return { ok: true }; });
R('POST', '/api/models/pull', async (req) => {
  const b = await body(req); need(/^[\w.\-:/]+$/.test(b.name || ''), 'Некорректное имя модели');
  (async () => { try { let last = 0; for await (const j of pullStream(b.name)) { if (Date.now() - last > 500) { last = Date.now(); emit('pull', { name: b.name, status: j.status, total: j.total, completed: j.completed }); } } emit('pull', { name: b.name, status: 'done' }); emit('change', { what: 'models' }); log('info', 'Загружена модель ' + b.name); } catch (e) { emit('pull', { name: b.name, status: 'error', error: e.message }); log('error', 'pull ' + b.name + ': ' + e.message); } })();
  return { ok: true };
});
R('POST', '/api/models/delete', async (req) => {
  const b = await body(req); need(b.confirm === true && b.name, 'Нужно подтверждение');
  await opost('/api/delete', { model: b.name }, { method: 'DELETE' });
  if (b.name === getSettings().model) await syncModel();
  log('info', 'Удалена модель ' + b.name); emit('change', { what: 'models' }); return { ok: true };
});

// память
R('GET', '/api/memory', (req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const d = (v, end) => (v ? new Date(v + (end ? 'T23:59:59' : 'T00:00:00')).getTime() : null);
  return searchMemory({ q: q.get('q'), project: q.get('project') ? +q.get('project') : null, kind: q.get('kind') || null, from: d(q.get('from')), to: d(q.get('to'), true), limit: 100 });
});
R('POST', '/api/memory', async (req) => { const b = await body(req); need(b.title, 'Нужен заголовок'); return { id: Number(addMemory({ project_id: b.project_id || null, kind: b.kind || 'note', title: b.title, body: b.body || '' })) }; });
R('DELETE', '/api/memory/:id', (_q, _r, { id }) => { run('UPDATE memory SET archived=1 WHERE id=?', id); emit('change', { what: 'memory' }); return { ok: true }; });
R('GET', '/api/memory-export', () => all('SELECT * FROM memory WHERE archived=0 ORDER BY id'));

// статистика, журнал, резерв
R('GET', '/api/usage', () => ({
  total: get('SELECT COUNT(*) calls, COALESCE(SUM(in_tok),0) in_tok, COALESCE(SUM(out_tok),0) out_tok, AVG(tps) tps, AVG(ttft_ms) ttft, AVG(prompt_tps) ptps FROM usage'),
  byModel: all('SELECT model, COUNT(*) calls, SUM(in_tok) in_tok, SUM(out_tok) out_tok, AVG(tps) tps, AVG(ttft_ms) ttft FROM usage GROUP BY model'),
  recent: all('SELECT * FROM usage ORDER BY id DESC LIMIT 30'),
}));
R('GET', '/api/logs', () => all('SELECT * FROM logs ORDER BY id DESC LIMIT 300'));
R('POST', '/api/backup', () => ({ file: backup() }));
R('POST', '/api/quit', () => { stopCloudflareTunnel(); setTimeout(() => process.exit(0), 200); return { ok: true }; });

// мобильный LAN-доступ и Cloudflare Tunnel
R('GET', '/api/lan/status', (req) => {
  const s = getSettings();
  const isTunnel = isLoopbackIp(req.socket?.remoteAddress || '') && Boolean(req.headers?.['cf-connecting-ip'] || req.headers?.['cf-ray']);
  const local = !isTunnel && isLoopbackIp(req.socket?.remoteAddress || '');
  return { lanEnabled: s.lan_enabled === '1', cfEnabled: s.cf_enabled === '1', local, authed: local || lanAuth.isAuthenticated(req) };
});
R('POST', '/api/lan/auth', async (req, res) => {
  const s = getSettings();
  const isTunnel = isLoopbackIp(req.socket?.remoteAddress || '') && Boolean(req.headers?.['cf-connecting-ip'] || req.headers?.['cf-ray']);
  if (isTunnel) need(s.cf_enabled === '1', 'Внешний доступ через Cloudflare выключен на компьютере');
  else need(s.lan_enabled === '1', 'Доступ по локальной сети выключен на компьютере');
  const b = await body(req);
  const pin = ensureLanPin(getSettings, setSetting);
  const r = isTunnel
    ? lanAuth.loginTunnel(req.headers?.['cf-connecting-ip'] || '', String(b.pin || ''), pin)
    : lanAuth.login(req.socket?.remoteAddress || '', String(b.pin || ''), pin);
  if (!r.ok) { res.writeHead(r.code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify({ error: r.error })); return null; }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': r.cookie });
  res.end(JSON.stringify({ ok: true }));
  return null;
});
R('GET', '/api/cf/status', () => getCloudflareStatus());
R('POST', '/api/cf/start', async (req) => {
  const b = await body(req);
  if (typeof b.token === 'string') setSetting('cf_token', b.token.trim());
  setSetting('cf_enabled', '1');
  ensureLanPin(getSettings, setSetting);
  const st = await startCloudflareTunnel(PORT, getSettings().cf_token, () => emit('change', { what: 'cf' }));
  emit('change', { what: 'settings' });
  return st;
});
R('POST', '/api/cf/stop', () => {
  setSetting('cf_enabled', '0');
  const st = stopCloudflareTunnel();
  lanAuth.revokeAll();
  emit('change', { what: 'settings' });
  return st;
});
R('POST', '/api/lan/logout', (req, res) => {
  const ck = lanAuth.logout(req);
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': ck });
  res.end(JSON.stringify({ ok: true }));
  return null;
});
R('GET', '/api/lan/info', () => {
  const s = getSettings();
  const pin = ensureLanPin(getSettings, setSetting);
  return { enabled: s.lan_enabled === '1', cfEnabled: s.cf_enabled === '1', cfToken: s.cf_token || '', cf: getCloudflareStatus(), pin, port: PORT, urls: listLanAddresses(PORT), sessions: lanAuth.sessionCount() };
});
R('POST', '/api/lan/reset-pin', () => {
  const pin = generatePin();
  setSetting('lan_pin', pin);
  lanAuth.revokeAll();
  emit('change', { what: 'settings' });
  return { pin };
});
R('POST', '/api/lan/revoke', () => ({ revoked: lanAuth.revokeAll() }));

installApi2({ R, body, need });

const server = http.createServer(async (req, res) => {
  try {
    const auth = lanAuth.authorizeHttpRequest(req, getSettings());
    if (!auth.allow) return J(res, { error: auth.error }, auth.code || 403);
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      const f = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
      bus.on('ev', f); const ka = setInterval(() => res.write(': ka\n\n'), 20000);
      req.on('close', () => { bus.off('ev', f); clearInterval(ka); }); return res.write('retry: 2000\n\n');
    }
    if (u.pathname.startsWith('/api/screenshots/')) {
      const m = u.pathname.match(/^\/api\/screenshots\/(\d+)\/([^/]+)$/);
      if (!m) { res.writeHead(404); return res.end('not found'); }
      const dir = path.join(DATA, 'screenshots', m[1]);
      const full = path.resolve(dir, decodeURIComponent(m[2]));
      if (!full.startsWith(path.resolve(dir)) || !fs.existsSync(full) || !fs.statSync(full).isFile()) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      return fs.createReadStream(full).pipe(res);
    }
    if (u.pathname.startsWith('/api/')) {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = u.pathname.match(r.re); if (!m) continue;
        try {
          const out = await r.fn(req, res, m.groups || {});
          if (out === null || res.writableEnded) return;
          return J(res, out);
        } catch (e) {
          if (e.code !== 400 && e.code !== 403) log('error', `${req.method} ${u.pathname}: ${e.stack || e.message}`);
          return J(res, { error: e.message }, e.code === 400 || e.code === 403 ? e.code : 500);
        }
      }
      return J(res, { error: 'Нет такого метода' }, 404);
    }
    let f = path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { if (!res.writableEnded) { res.writeHead(500); res.end(String(e.message)); } }
});

function openWindow() {
  const nativeExe = path.join(REPO_ROOT, 'app', 'LocalAIDev.exe');
  if (fs.existsSync(nativeExe)) {
    spawn(nativeExe, [], { cwd: REPO_ROOT, detached: true, stdio: 'ignore' }).unref();
    return;
  }
  const url = `http://127.0.0.1:${PORT}/`;
  const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(fs.existsSync);
  const profile = path.join(DATA, 'window');
  if (edge) spawn(edge, [`--app=${url}`, `--user-data-dir=${profile}`, '--window-size=1360,860', '--no-first-run'], { detached: true, stdio: 'ignore' }).unref();
  else spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}

let boundHost = null;
async function applyServerBind() {
  const want = getSettings().lan_enabled === '1' ? '0.0.0.0' : '127.0.0.1';
  if (boundHost === want && server.listening) return;
  if (server.listening) {
    const closing = new Promise((r) => server.close(() => r()));
    server.closeAllConnections?.();
    await closing;
  }
  await new Promise((resolve, reject) => {
    const onErr = (e) => { server.off('listening', onOk); reject(e); };
    const onOk = () => { server.off('error', onErr); boundHost = want; resolve(); };
    server.once('error', onErr);
    server.once('listening', onOk);
    server.listen(PORT, want);
  });
  log('info', `HTTP-сервер слушает ${boundHost}:${PORT}`);
}

try { autoBackupIfDue(); } catch (e) { log('error', 'autobackup: ' + e.message); }
try { cleanupEphemeralChats(); } catch (e) { log('error', 'ephemeral cleanup: ' + e.message); }

const initHost = getSettings().lan_enabled === '1' ? '0.0.0.0' : '127.0.0.1';
if (initHost === '0.0.0.0') ensureLanPin(getSettings, setSetting);

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && !boundHost) { console.log('Уже запущено, открываю окно'); if (process.argv.includes('--open')) openWindow(); setTimeout(() => process.exit(0), 300); }
  else if (!boundHost) { console.error(e); process.exit(1); }
});
server.listen(PORT, initHost, () => {
  boundHost = initHost;
  console.log(`Local AI Dev: http://${initHost}:${PORT}  (данные: ${DATA})`);
  // По умолчанию при старте приложения в памяти не должно оставаться запущенных моделей
  unloadAllModels().catch(() => {});
  startScheduler();
  if (getSettings().cf_enabled === '1') {
    startCloudflareTunnel(PORT, getSettings().cf_token, () => emit('change', { what: 'cf' })).catch((e) => log('error', 'cf: ' + e.message));
  }
  if (process.argv.includes('--open')) openWindow();
});
process.on('uncaughtException', (e) => { log('error', 'uncaught: ' + (e.stack || e)); });
process.on('unhandledRejection', (e) => { log('error', 'unhandled: ' + (e?.stack || e)); });
