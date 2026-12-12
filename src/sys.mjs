// Системные вещи: Ollama, ресурсы, анализ проекта, git.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { getSettings, DATA } from './db.mjs';

// ---------- Ollama ----------
let cachedBase = '';
export const resetOllamaBaseCache = () => { cachedBase = ''; };

function normOllamaUrl(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  try {
    const u = new URL(s);
    if (u.hostname === '0.0.0.0' || u.hostname === '::' || u.hostname === '[::]') u.hostname = '127.0.0.1';
    if (!u.port) u.port = '11434';
    return `${u.protocol}//${u.host}`;
  } catch { return ''; }
}

export function ollamaCandidates(cfgUrl, envHost = process.env.OLLAMA_HOST) {
  let cfg = cfgUrl;
  if (cfg === undefined) { try { cfg = getSettings().ollama_url; } catch { cfg = 'http://127.0.0.1:11434'; } }
  const list = [normOllamaUrl(cfg), normOllamaUrl(envHost), 'http://127.0.0.1:11434', 'http://localhost:11434', 'http://[::1]:11434'].filter(Boolean);
  return [...new Set(list)];
}

async function fetchOllama(p, init) {
  const cands = ollamaCandidates();
  const order = cachedBase && cands.includes(cachedBase) ? [cachedBase, ...cands.filter((x) => x !== cachedBase)] : cands;
  let lastErr = null;
  for (const b of order) {
    try {
      const r = await fetch(b + p, init());
      cachedBase = b;
      return r;
    } catch (e) {
      if (e?.name === 'AbortError' && init().signal?.aborted) throw e;
      lastErr = e;
    }
  }
  throw new Error('Ollama недоступна (проверены 127.0.0.1 и localhost). Запустите Ollama кнопкой в приложении или командой ollama serve. (' + (lastErr?.message || 'нет связи') + ')');
}

export async function oget(p) {
  const r = await fetchOllama(p, () => ({ signal: AbortSignal.timeout(6000) }));
  if (!r.ok) throw new Error(`Ollama ${p}: ${r.status}`);
  return r.json();
}
export async function opost(p, body, { method = 'POST', timeout = 20000 } = {}) {
  const r = await fetchOllama(p, () => ({
    method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(timeout),
  }));
  const t = (await r.text()).trim();
  if (!r.ok) throw new Error(`Ollama ${p}: ${r.status} ${t.slice(0, 300)}`);
  if (!t) return {};
  try { return JSON.parse(t); } catch {
    const last = t.split('\n').filter(Boolean).pop();
    return last ? JSON.parse(last) : {};
  }
}
export async function* ndjson(pOrUrl, body, signal) {
  const isRel = pOrUrl.startsWith('/');
  const r = isRel
    ? await fetchOllama(pOrUrl, () => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, signal }))
    : await fetch(pOrUrl, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, signal });
  if (!r.ok) {
    let t = await r.text();
    try { t = JSON.parse(t).error || t; } catch {}
    throw new Error(`Модель: ${r.status} ${t.slice(0, 400)}`);
  }
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) { const j = JSON.parse(line); if (j.error) throw new Error(j.error); yield j; }
    }
  }
}
export const chatStream = (body, signal) => ndjson('/api/chat', body, signal);
export const pullStream = (name) => ndjson('/api/pull', { model: name, stream: true });

// Полная выгрузка всех моделей из памяти с проверкой /api/ps.
export async function unloadAllModels(waitMs = 5000) {
  const ps = await oget('/api/ps');
  const out = [];
  for (const m of ps.models || []) {
    await opost('/api/generate', { model: m.name, keep_alive: 0 });
    out.push(m.name);
  }
  if (out.length) {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      const cur = await oget('/api/ps').catch(() => ({ models: [] }));
      if (!(cur.models || []).length) break;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  return out;
}

// Только одна модель в памяти: выгружаем всё, кроме выбранной.
export async function ensureSingleModel(model) {
  const ps = await oget('/api/ps');
  const out = [];
  for (const m of ps.models || []) {
    if (m.name !== model && m.model !== model) {
      await opost('/api/generate', { model: m.name, keep_alive: 0 });
      out.push(m.name);
    }
  }
  return out;
}

function findOllamaBin() {
  const local = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe');
  if (local && fs.existsSync(local)) return local;
  return 'ollama';
}

export function listLocalOllamaManifests() {
  const baseDir = process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models');
  const libDir = path.join(baseDir, 'manifests', 'registry.ollama.ai', 'library');
  const out = [];
  if (!fs.existsSync(libDir)) return out;
  try {
    for (const modelDir of fs.readdirSync(libDir, { withFileTypes: true })) {
      if (!modelDir.isDirectory()) continue;
      const p = path.join(libDir, modelDir.name);
      for (const tagFile of fs.readdirSync(p, { withFileTypes: true })) {
        if (!tagFile.isFile()) continue;
        let size = 0;
        try {
          const j = JSON.parse(fs.readFileSync(path.join(p, tagFile.name), 'utf8'));
          size = (j.layers || []).reduce((acc, l) => acc + (Number(l.size) || 0), 0) + (Number(j.config?.size) || 0);
        } catch {}
        out.push({ name: `${modelDir.name}:${tagFile.name}`, size });
      }
    }
  } catch {}
  return out;
}

let startingOllama = null;
export async function startOllamaDaemon() {
  if (startingOllama) return startingOllama;
  startingOllama = (async () => {
    try { await oget('/api/tags'); return { ok: true, up: true, already: true }; } catch {}
    const bin = findOllamaBin();
    try {
      resetOllamaBaseCache();
      const escaped = bin.replace(/'/g, "''");
      await new Promise((resolve, reject) => {
        execFile('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command',
          `Start-Process -FilePath '${escaped}' -ArgumentList 'serve' -WindowStyle Hidden`,
        ], { windowsHide: true, timeout: 8000 }, (err) => (err ? reject(err) : resolve()));
      });
    } catch (e) {
      throw new Error('Не удалось запустить ollama serve: ' + e.message);
    }
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try { await oget('/api/tags'); return { ok: true, up: true }; } catch {}
    }
    return { ok: false, up: false };
  })().finally(() => { startingOllama = null; });
  return startingOllama;
}

// ---------- Ресурсы ----------
let cpuPrev = os.cpus();
let snap = { cpu: 0, ramFreeGb: 0, ramTotalGb: 0, gpu: null, disks: [], ts: 0 };
const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { timeout: 4000, windowsHide: true }, (e, o) => res(e ? '' : o)));
async function sample() {
  const cur = os.cpus();
  let idle = 0, total = 0;
  cur.forEach((c, i) => {
    const p = cpuPrev[i];
    for (const k of Object.keys(c.times)) total += c.times[k] - p.times[k];
    idle += c.times.idle - p.times.idle;
  });
  cpuPrev = cur;
  const g = (await run('nvidia-smi', ['--query-gpu=name,memory.used,memory.total,temperature.gpu,utilization.gpu', '--format=csv,noheader,nounits'])).trim().split(/\r?\n/)[0];
  let gpu = null;
  if (g) {
    const [name, used, tot, temp, util] = g.split(',').map((s) => s.trim());
    gpu = { name, usedMb: +used, totalMb: +tot, temp: +temp, util: +util };
  }
  const disks = [];
  let projRoot = path.parse(path.resolve(DATA)).root;
  try { projRoot = path.parse(path.resolve(getSettings().projects_dir)).root; } catch {}
  for (const p of new Set([path.parse(path.resolve(DATA)).root, projRoot])) {
    try { const s = fs.statfsSync(p); disks.push({ root: p, freeGb: +(s.bavail * s.bsize / 2 ** 30).toFixed(1) }); } catch {}
  }
  snap = {
    cpu: total ? Math.round(100 * (1 - idle / total)) : 0,
    ramFreeGb: +(os.freemem() / 2 ** 30).toFixed(1), ramTotalGb: +(os.totalmem() / 2 ** 30).toFixed(1),
    gpu, disks, ts: Date.now(),
  };
}
sample();
setInterval(sample, 3000).unref();
export const resources = () => snap;
export function resourceProblem() {
  const s = getSettings(), r = snap;
  if (!r.ts) return null;
  if (r.ramFreeGb < +s.min_free_ram_gb) return `Мало свободной RAM: ${r.ramFreeGb} ГБ (порог ${s.min_free_ram_gb})`;
  if (r.gpu && r.gpu.temp > +s.max_gpu_temp) return `GPU горячий: ${r.gpu.temp}°C (порог ${s.max_gpu_temp})`;
  for (const d of r.disks) if (d.freeGb < +s.min_free_disk_gb) return `Мало места на ${d.root}: ${d.freeGb} ГБ`;
  return null;
}

// ---------- Git ----------
export function git(cwd, args, timeout = 20000) {
  return new Promise((res) =>
    execFile('git', args, { cwd, timeout, windowsHide: true, maxBuffer: 8 << 20 }, (e, out, err) =>
      res({ ok: !e, out: (out || '').trim(), err: (err || (e && e.message) || '').trim() })));
}
export const isRepo = async (cwd) => (await git(cwd, ['rev-parse', '--is-inside-work-tree'])).out === 'true';
export async function checkpoint(cwd, msg) {
  if (!(await isRepo(cwd))) return '';
  await git(cwd, ['add', '-A']);
  await git(cwd, ['-c', 'user.name=LocalAIDev', '-c', 'user.email=lad@localhost', 'commit', '--allow-empty', '-m', msg]);
  return (await git(cwd, ['rev-parse', '--short', 'HEAD'])).out;
}

// ---------- Анализ проекта ----------
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', '.venv', 'venv', 'target', 'bin', 'obj', '.idea', '.vscode', 'coverage']);
export function walk(root, limit = 4000) {
  const files = [];
  (function rec(d) {
    let es;
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (files.length >= limit) return;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) rec(path.join(d, e.name)); }
      else files.push(path.relative(root, path.join(d, e.name)).replace(/\\/g, '/'));
    }
  })(root);
  return files;
}
export async function analyzeProject(root) {
  const files = walk(root);
  const has = (n) => files.includes(n);
  const stack = new Set();
  const ext = {};
  for (const f of files) { const e = path.extname(f).toLowerCase(); if (e) ext[e] = (ext[e] || 0) + 1; }
  if (has('package.json')) {
    stack.add('Node.js');
    try {
      const p = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      const deps = { ...p.dependencies, ...p.devDependencies };
      for (const [k, n] of [['react', 'React'], ['vue', 'Vue'], ['svelte', 'Svelte'], ['next', 'Next.js'], ['vite', 'Vite'], ['express', 'Express'], ['electron', 'Electron'], ['typescript', 'TypeScript'], ['wrangler', 'Cloudflare Workers']])
        if (deps[k]) stack.add(n);
    } catch {}
  }
  if (has('requirements.txt') || has('pyproject.toml') || ext['.py']) stack.add('Python');
  if (has('Cargo.toml')) stack.add('Rust');
  if (has('go.mod')) stack.add('Go');
  if (files.some((f) => f.endsWith('.csproj') || f.endsWith('.sln'))) stack.add('.NET');
  if (has('index.html') || ext['.html']) stack.add('HTML/CSS/JS');
  if (has('Dockerfile')) stack.add('Docker');
  const entries = files.filter((f) => /^(index\.(html|js|ts)|main\.(py|js|ts|go|rs)|app\.(py|js|ts)|server\.(js|ts|mjs)|src\/(index|main|app)\.[a-z]+|package\.json|README\.md)$/i.test(f)).slice(0, 12);
  const readme = ['README.md', 'readme.md', 'README.txt'].find(has);
  let readmeText = '';
  if (readme) readmeText = fs.readFileSync(path.join(root, readme), 'utf8').slice(0, 1500);
  let todo = 0;
  for (const f of files.slice(0, 600)) {
    if (!/\.(js|mjs|ts|tsx|jsx|py|go|rs|cs|html|css|md)$/i.test(f)) continue;
    try { const t = fs.readFileSync(path.join(root, f), 'utf8'); todo += (t.match(/\b(TODO|FIXME|HACK)\b/g) || []).length; } catch {}
  }
  let gitInfo = null;
  if (await isRepo(root)) {
    gitInfo = {
      branch: (await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).out,
      commits: (await git(root, ['rev-list', '--count', 'HEAD'])).out,
      last: (await git(root, ['log', '-5', '--pretty=%h %s'])).out.split('\n'),
      dirty: (await git(root, ['status', '--porcelain'])).out.split('\n').filter(Boolean).length,
    };
  }
  const topExt = Object.entries(ext).sort((a, b) => b[1] - a[1]).slice(0, 6);
  return { stack: [...stack], files: files.length, topExt, entries, readme: readmeText, todo, git: gitInfo,
    docs: files.filter((f) => /\.(md|txt)$/i.test(f)).slice(0, 15), tests: files.filter((f) => /(test|spec)\./i.test(f)).length };
}
