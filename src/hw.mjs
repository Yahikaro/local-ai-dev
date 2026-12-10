// Железо и подгонка модели: оценка памяти, автоподбор контекста, профили.
import os from 'node:os';
import { resources, oget, opost } from './sys.mjs';
import { getSettings, setSetting, all, get, run } from './db.mjs';

export function hardware() {
  const r = resources(), c = os.cpus();
  return { cpu: (c[0]?.model || '').trim(), cores: c.length, ramGb: +(os.totalmem() / 2 ** 30).toFixed(1), freeRamGb: +(os.freemem() / 2 ** 30).toFixed(1),
    gpu: r?.gpu ? { name: r.gpu.name, vramGb: +(r.gpu.totalMb / 1024).toFixed(1) } : null };
}

const cache = new Map();
export async function modelInfo(name, size) {
  const key = name + ':' + size;
  if (cache.has(key)) return cache.get(key);
  let kvPerTok = 0, maxCtx = 8192;
  try {
    const j = await opost('/api/show', { model: name });
    const mi = j.model_info || {}, arch = mi['general.architecture'];
    const g = (k) => mi[`${arch}.${k}`];
    const layers = g('block_count'), heads = g('attention.head_count'), kvh = g('attention.head_count_kv') || heads, emb = g('embedding_length');
    const keyLen = g('attention.key_length') || (emb && heads ? emb / heads : 0);
    if (layers && kvh && keyLen) kvPerTok = 2 * layers * kvh * keyLen * 1.06; // q8_0 кэш ≈ 1 байт на значение
    maxCtx = g('context_length') || maxCtx;
  } catch { /* оценим грубо */ }
  if (!kvPerTok) kvPerTok = (size / 2 ** 30) * 28 * 1024; // запасной грубый расчёт
  const info = { kvPerTok, maxCtx };
  cache.set(key, info);
  return info;
}

const GB = 2 ** 30;
export function fit(sizeBytes, kvPerTok, ctx, hw) {
  const need = (sizeBytes + kvPerTok * ctx) / GB + 0.4;
  const gpu = hw.gpu ? Math.max(0, hw.gpu.vramGb - 0.7) : 0;
  const ram = Math.max(0, hw.ramGb - 6);
  const level = hw.gpu && need <= gpu ? 'gpu' : need <= gpu + ram * 0.7 ? 'split' : 'no';
  return { level, needGb: +need.toFixed(1), gpuGb: +gpu.toFixed(1), ramGb: +ram.toFixed(1),
    text: { gpu: 'Целиком в видеопамяти: быстро', split: 'Часть уйдёт в оперативную память: заметно медленнее', no: 'Не поместится' }[level] };
}

export function recommend(sizeBytes, info, hw) {
  const cands = [32768, 24576, 16384, 12288, 8192, 6144, 4096].filter((c) => c <= info.maxCtx);
  let pick = cands.find((c) => fit(sizeBytes, info.kvPerTok, c, hw).level === 'gpu');
  let f;
  if (pick) f = fit(sizeBytes, info.kvPerTok, pick, hw);
  else { pick = cands.filter((c) => c <= 16384).find((c) => fit(sizeBytes, info.kvPerTok, c, hw).level === 'split'); if (pick) f = fit(sizeBytes, info.kvPerTok, pick, hw); }
  if (!pick) { pick = 4096; f = fit(sizeBytes, info.kvPerTok, pick, hw); }
  const warn = pick < 8192 ? 'Контекст меньше 8192: для режима «Код» это тесно, лучше модель поменьше или квантование поплотнее.' : '';
  return { num_ctx: pick, num_predict: Math.min(4096, Math.floor(pick / 3)), think: 'off', fit: f, warn };
}

export const CATALOG = [
  ['qwen3:4b', 2.5, 'chat', 'Лёгкая, для слабых видеокарт'], ['qwen3:8b', 5.2, 'chat', 'Универсальная'], ['qwen3:14b', 9.3, 'chat', 'Умнее, нужна видеопамять'],
  ['qwen3:30b-a3b', 19, 'chat', 'MoE: быстрая при большом размере, нужна RAM'], ['qwen2.5-coder:7b', 4.7, 'code', 'Для кода'], ['qwen2.5-coder:14b', 9, 'code', 'Для кода, точнее'],
  ['qwen2.5-coder:32b', 20, 'code', 'Для кода, нужна RAM', 16.4], ['gemma3:4b', 3.3, 'chat', 'Лёгкая'], ['gemma3:27b', 17, 'chat', 'Большая Gemma, нужна RAM', 4.9], ['qwen3:32b', 20, 'code', 'Лучший замер на коде среди локальных', 40.0], ['gpt-oss:120b', 65, 'code', 'Очень большая, нужна серверная память', 41.8], ['gemma3:12b', 8.1, 'chat', 'Хорошая для текстов'],
  ['llama3.1:8b', 4.9, 'chat', 'Универсальная'], ['llama3.2:3b', 2, 'chat', 'Очень лёгкая'], ['qwen2.5vl:7b', 6, 'vision', 'Понимает изображения и скриншоты'], ['llava:7b', 4.7, 'vision', 'Лёгкая, понимает изображения'], ['deepseek-coder-v2:16b', 8.9, 'code', 'MoE для кода, быстрая'], ['nomic-embed-text', 0.3, 'embed', 'Для базы знаний (эмбеддинги)'], ['bge-m3', 1.2, 'embed', 'Для базы знаний, многоязычная'],
].map(([name, sizeGb, kind, note, bench]) => {
  return { name, sizeGb, kind, note, bench: bench ?? null };
});
export function catalogFor(hw) {
  const gpu = hw.gpu ? Math.max(0, hw.gpu.vramGb - 0.7) : 0, ram = Math.max(0, hw.ramGb - 6);
  return CATALOG.map((m) => { const need = m.sizeGb + (m.kind === 'embed' ? 0.2 : 1.0); return { ...m, level: need <= gpu ? 'gpu' : need <= gpu + ram * 0.7 ? 'split' : 'no' }; });
}

// ---- профили настроек модели ----
export const PROFILE_KEYS = ['model', 'num_ctx', 'num_predict', 'temperature', 'think', 'auto_continue'];
export const snapshot = () => { const s = getSettings(); return Object.fromEntries(PROFILE_KEYS.map((k) => [k, s[k]])); };
export function saveProfile(name, auto = 0) {
  return Number(run('INSERT INTO profiles(name,data,auto,ts) VALUES(?,?,?,?)', name, JSON.stringify(snapshot()), auto, Date.now()).lastInsertRowid);
}
export const listProfiles = () => all('SELECT * FROM profiles ORDER BY id DESC').map((p) => ({ ...p, data: JSON.parse(p.data) }));
export function applyProfile(id) {
  const p = get('SELECT * FROM profiles WHERE id=?', id); if (!p) throw Object.assign(new Error('Профиль не найден'), { code: 400 });
  saveProfile('Копия перед применением «' + p.name + '»', 1);
  for (const [k, v] of Object.entries(JSON.parse(p.data))) if (PROFILE_KEYS.includes(k)) setSetting(k, v);
}
// Автоподбор никогда не затирает ручные настройки: сначала сохраняется профиль с текущими значениями.
export async function autotune(name) {
  const hw = hardware(), tags = await oget('/api/tags');
  const m = (tags.models || []).find((x) => x.name === name); if (!m) throw Object.assign(new Error('Модель не найдена в Ollama'), { code: 400 });
  const info = await modelInfo(m.name, m.size), rec = recommend(m.size, info, hw);
  const backup = saveProfile('Мои настройки до автоподбора ' + new Date().toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }), 1);
  setSetting('model', m.name); setSetting('num_ctx', rec.num_ctx); setSetting('num_predict', rec.num_predict);
  return { ...rec, backupProfile: backup };
}

// Если выбранной модели нет среди установленных, берём подходящую из уже установленных (не эмбеддинги).
export async function syncModel() {
  try {
    const tags = (await oget('/api/tags')).models || [], s = getSettings();
    if (!tags.length || tags.some((m) => m.name === s.model)) return null;
    const gen = tags.filter((m) => !/embed|bge|minilm/i.test(m.name)), pool = gen.length ? gen : tags;
    const budget = (hardware().gpu?.vramGb || 0) * 2 ** 30 * 0.9;
    const pick = pool.filter((m) => m.size <= budget).sort((a, b) => b.size - a.size)[0] || [...pool].sort((a, b) => a.size - b.size)[0];
    setSetting('model', pick.name);
    return pick.name;
  } catch { return null; }
}
