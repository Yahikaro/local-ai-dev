// Хранилище: SQLite (встроенный node:sqlite), настройки, журнал, шина событий.
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const DATA = process.env.LAD_DATA || path.join(process.env.LOCALAPPDATA || os.homedir(), 'LocalAIDev');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(path.join(DATA, 'backups'), { recursive: true });
export const db = new DatabaseSync(path.join(DATA, 'app.db'));

db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS projects(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, description TEXT DEFAULT '',
  stack TEXT DEFAULT '', spec TEXT DEFAULT '', analysis TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, parent_id INTEGER, kind TEXT DEFAULT 'task',
  title TEXT NOT NULL, prompt TEXT NOT NULL, criteria TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'queued',
  priority INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, max_attempts INTEGER DEFAULT 2,
  result TEXT DEFAULT '', error TEXT DEFAULT '', model TEXT DEFAULT '', checkpoint TEXT DEFAULT '',
  state TEXT DEFAULT '', run_after INTEGER, created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS tasks_status ON tasks(status, priority DESC, id);
CREATE TABLE IF NOT EXISTS task_events(
  id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL, ts INTEGER NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ev_task ON task_events(task_id, id);
CREATE TABLE IF NOT EXISTS approvals(
  id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL, ts INTEGER NOT NULL, kind TEXT NOT NULL,
  detail TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', answer TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS memory(
  id INTEGER PRIMARY KEY, project_id INTEGER, task_id INTEGER, ts INTEGER NOT NULL, kind TEXT DEFAULT 'note',
  title TEXT NOT NULL, body TEXT DEFAULT '', files TEXT DEFAULT '', model TEXT DEFAULT '', archived INTEGER DEFAULT 0);
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(title, body, files, content='memory', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS memory_ai AFTER INSERT ON memory BEGIN
  INSERT INTO memory_fts(rowid,title,body,files) VALUES (new.id,new.title,new.body,new.files); END;
CREATE TRIGGER IF NOT EXISTS memory_ad AFTER DELETE ON memory BEGIN
  INSERT INTO memory_fts(memory_fts,rowid,title,body,files) VALUES('delete',old.id,old.title,old.body,old.files); END;
CREATE TRIGGER IF NOT EXISTS memory_au AFTER UPDATE ON memory BEGIN
  INSERT INTO memory_fts(memory_fts,rowid,title,body,files) VALUES('delete',old.id,old.title,old.body,old.files);
  INSERT INTO memory_fts(rowid,title,body,files) VALUES (new.id,new.title,new.body,new.files); END;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS usage(
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, task_id INTEGER, model TEXT, in_tok INTEGER, out_tok INTEGER,
  tps REAL, ttft_ms INTEGER, prompt_tps REAL);
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, level TEXT, text TEXT);
CREATE TABLE IF NOT EXISTS chats(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, model TEXT DEFAULT '', skill_id INTEGER, kb_ids TEXT DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chat_messages(
  id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL, ts INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, meta TEXT DEFAULT '');
CREATE INDEX IF NOT EXISTS cm_chat ON chat_messages(chat_id, id);
CREATE TABLE IF NOT EXISTS kbs(id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kb_docs(id INTEGER PRIMARY KEY, kb_id INTEGER NOT NULL, name TEXT NOT NULL, size INTEGER DEFAULT 0, chunks INTEGER DEFAULT 0, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kb_chunks(id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, kb_id INTEGER NOT NULL, idx INTEGER, text TEXT NOT NULL, emb BLOB);
CREATE INDEX IF NOT EXISTS kc_kb ON kb_chunks(kb_id);
CREATE VIRTUAL TABLE IF NOT EXISTS kb_fts USING fts5(text, content='kb_chunks', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS kc_ai AFTER INSERT ON kb_chunks BEGIN INSERT INTO kb_fts(rowid,text) VALUES (new.id,new.text); END;
CREATE TRIGGER IF NOT EXISTS kc_ad AFTER DELETE ON kb_chunks BEGIN INSERT INTO kb_fts(kb_fts,rowid,text) VALUES('delete',old.id,old.text); END;
CREATE TABLE IF NOT EXISTS skills(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '', instructions TEXT NOT NULL,
  scope TEXT DEFAULT 'both', kb_ids TEXT DEFAULT '', enabled INTEGER DEFAULT 1, builtin INTEGER DEFAULT 0);
`);
db.exec('CREATE TABLE IF NOT EXISTS profiles(id INTEGER PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, auto INTEGER DEFAULT 0, ts INTEGER NOT NULL)');
try { db.exec("ALTER TABLE projects ADD COLUMN kb_ids TEXT DEFAULT ''"); } catch { /* колонка уже есть */ }
try { db.exec('ALTER TABLE chats ADD COLUMN ephemeral INTEGER DEFAULT 0'); } catch { /* колонка уже есть */ }
if (db.prepare('SELECT COUNT(*) n FROM skills').get().n === 0) {
  const ins = db.prepare('INSERT INTO skills(name,description,instructions,scope,enabled,builtin) VALUES(?,?,?,?,?,1)');
  ins.run('Строгий веб-дизайн', 'Плоский современный интерфейс без шаблонных примет ИИ.', 'Дизайн: плоский, без градиентов, теней-свечений, эмодзи и стоковых иконок. Реальные состояния hover/active/focus с короткими переходами (150-250 мс), светлая и тёмная темы через CSS-переменные, уважай prefers-reduced-motion. Не выдумывай цифры, отзывы и логотипы клиентов.', 'code', 0);
  ins.run('Проверка перед сдачей', 'Агент обязан сверить результат с планом и требованиями.', 'Перед финальным отчётом пройди по требованиям задачи пунктами и для каждого укажи, где в коде оно выполнено. Если пункт не выполнен, исправь, а не пропускай. Имена классов в HTML обязаны существовать в CSS.', 'code', 1);
  ins.run('Редактор текстов', 'Правит тексты: ясно, без воды и канцелярита.', 'Ты редактор. Сокращай, убирай воду и штампы, сохраняй смысл и тон автора. Показывай исправленный текст целиком, затем коротко перечисли, что изменил.', 'chat', 0);
  ins.run('Объясняй просто', 'Объяснения без жаргона, с примерами.', 'Объясняй простым языком, как умному человеку не из этой области. Сначала суть одним предложением, потом пример, потом нюансы. Термины расшифровывай при первом упоминании.', 'chat', 0);
  ins.run('Ревью кода', 'Ищет ошибки и риски в присланном коде.', 'Проверь код как строгий ревьюер: сначала реальные ошибки, затем риски безопасности, затем читаемость. Для каждой проблемы укажи место, почему это проблема и как исправить. Не хвали без повода.', 'both', 0);
}

const clean = (a) => a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? +v : v));
export const all = (sql, ...a) => db.prepare(sql).all(...clean(a));
export const get = (sql, ...a) => db.prepare(sql).get(...clean(a));
export const run = (sql, ...a) => db.prepare(sql).run(...clean(a));

export const DEFAULTS = {
  provider: 'ollama',
  ollama_url: 'http://127.0.0.1:11434',
  model: 'qwen3:8b',
  num_ctx: '8192',
  temperature: '0.2',
  model_params: '{}', // дополнительные параметры модели {имя: {on, value}}
  vision_model: '', // модель со зрением для описания картинок, если у основной модели зрения нет
  think: 'off', // режим размышления модели: off | low | medium | high
  num_predict: '4096', // максимум токенов в одном ответе (-1 без лимита)
  auto_continue: '3', // сколько раз дописывать ответ, если он оборвался по лимиту
  chat_model: '', // пусто = активная модель
  chat_system: 'Ты полезный ассистент. Отвечай по-русски, кратко и по делу. Если не знаешь, так и скажи.',
  embed_model: '', // модель эмбеддингов для базы знаний (пусто = поиск по словам)
  kb_topk: '5', // сколько фрагментов из базы знаний подмешивать
  kb_chunk: '900', // размер фрагмента, символов
  perm_fs_write: 'allow', // allow | ask | deny, внутри папки проекта
  perm_fs_delete: 'ask', // удаление файлов внутри проекта
  perm_fs_outside: 'deny', // доступ за пределами папки проекта
  perm_run: 'ask', // запуск обычных команд PowerShell
  perm_git: 'ask', // опасные команды git (push, reset, clean)
  perm_network: 'ask', // сетевые запросы и установка пакетов
  perm_cmd_allowlist: 'node --check\ngit status\ngit diff\ngit log', // безопасные префиксы команд без подтверждения
  max_steps: '30',
  min_free_ram_gb: '4',
  max_gpu_temp: '85',
  min_free_disk_gb: '5',
  projects_dir: path.join(os.homedir(), 'LocalAIProjects'),
  queue_paused: '0',
  lan_enabled: '0', // доступ с телефона в локальной сети
  lan_pin: '', // 6-значный PIN-код для входа по локальной сети
  cf_enabled: '0', // внешний доступ через Cloudflare Tunnel
  cf_token: '', // опциональный токен именованного туннеля (пусто = быстрый trycloudflare)
};
export function getSettings() {
  const s = { ...DEFAULTS };
  for (const r of all('SELECT key,value FROM settings')) s[r.key] = r.value;
  return s;
}
export function setSetting(k, v) {
  if (!(k in DEFAULTS)) throw new Error('Неизвестная настройка: ' + k);
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v));
}

export const bus = new EventEmitter();
bus.setMaxListeners(50);
export const emit = (type, data = {}) => bus.emit('ev', { type, ...data });

export function log(level, text) {
  run('INSERT INTO logs(ts,level,text) VALUES(?,?,?)', Date.now(), level, String(text).slice(0, 2000));
  run('DELETE FROM logs WHERE id < (SELECT MAX(id) FROM logs) - 5000');
}

export function backup(prefix = 'app') {
  const safePrefix = String(prefix || 'app').replace(/[^a-z0-9_-]/gi, '') || 'app';
  const f = path.join(DATA, 'backups', safePrefix + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db');
  db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
  return f;
}

export function autoBackupIfDue(maxAgeMs = 12 * 3600e3, keepAuto = 10) {
  const dir = path.join(DATA, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const files = fs.readdirSync(dir).filter((n) => n.endsWith('.db')).map((n) => {
    const full = path.join(dir, n);
    try { return { name: n, full, mtime: fs.statSync(full).mtimeMs }; } catch { return null; }
  }).filter(Boolean);
  const now = Date.now();
  if (files.some((f) => now - f.mtime < maxAgeMs)) return null;
  const created = backup('auto');
  const autos = files.filter((f) => f.name.startsWith('auto-')).sort((a, b) => b.mtime - a.mtime);
  for (const old of autos.slice(Math.max(0, keepAuto - 1))) {
    try { fs.unlinkSync(old.full); } catch {}
  }
  return created;
}

export function cleanupEphemeralChats() {
  const rows = all('SELECT id FROM chats WHERE ephemeral=1');
  if (!rows.length) return 0;
  for (const r of rows) {
    run('DELETE FROM chat_messages WHERE chat_id=?', r.id);
    run('DELETE FROM chats WHERE id=?', r.id);
    try { fs.rmSync(path.join(DATA, 'chat-files', String(r.id)), { recursive: true, force: true }); } catch {}
  }
  emit('change', { what: 'chats' });
  return rows.length;
}

// Поиск по памяти: грубая «основа слова» (6 букв + *), чтобы находить русские формы.
export function searchMemory({ q, project, from, to, kind, limit = 30 }) {
  const where = ['m.archived=0'];
  const args = [];
  if (project) { where.push('m.project_id=?'); args.push(project); }
  if (from) { where.push('m.ts>=?'); args.push(from); }
  if (to) { where.push('m.ts<=?'); args.push(to); }
  if (kind) { where.push('m.kind=?'); args.push(kind); }
  const terms = (q || '').toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];
  if (terms.length) {
    const match = terms.map((t) => '"' + t.slice(0, 6).replace(/"/g, '') + '"*').join(' OR ');
    return all(
      `SELECT m.* FROM memory_fts JOIN memory m ON m.id=memory_fts.rowid
       WHERE memory_fts MATCH ? AND ${where.join(' AND ')} ORDER BY bm25(memory_fts), m.ts DESC LIMIT ?`,
      match, ...args, limit);
  }
  return all(`SELECT m.* FROM memory m WHERE ${where.join(' AND ')} ORDER BY m.ts DESC LIMIT ?`, ...args, limit);
}
export function addMemory({ project_id = null, task_id = null, kind = 'note', title, body = '', files = '', model = '' }) {
  const r = run('INSERT INTO memory(project_id,task_id,ts,kind,title,body,files,model) VALUES(?,?,?,?,?,?,?,?)',
    project_id, task_id, Date.now(), kind, title, body, files, model);
  emit('change', { what: 'memory' });
  return r.lastInsertRowid;
}
