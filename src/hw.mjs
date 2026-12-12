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
  ['qwen4:35b-a3b-q4_K_M', 21, 'code', 2026, 'Флагман MoE для кода и агентов (активно ~3B)', 'Пинг-понг / сложные проекты'],
  ['gemma4:26b', 16, 'chat', 2026, 'Универсальная модель нового поколения для чата и анализа', 'Пинг-понг / тексты и код'],
  ['qwen3:32b', 20, 'code', 2025, 'Сильная локальная модель для кода', 'Пинг-понг / лидерборд Aider', 40.0],
  ['qwen3:30b-a3b', 19, 'chat', 2025, 'Быстрая MoE для чата и кода (нужна RAM)', 'Пинг-понг / быстрый MoE'],
  ['qwen3:14b', 9.3, 'code', 2025, 'Оптимальная для видеокарт 12–16 ГБ', 'Пинг-понг / веб-сайты'],
  ['qwen3:8b', 5.2, 'chat', 2025, 'Быстрая универсальная для 8 ГБ VRAM', 'Пинг-понг / чат и код'],
  ['qwen3:4b', 2.5, 'chat', 2025, 'Лёгкая, работает даже на 4 ГБ VRAM', 'Базовые задачи и чат'],
  ['qwen2.5-coder:14b', 9, 'code', 2024, 'Специализированная модель для кода (14B)', 'Пинг-понг / JS, Python, C#'],
  ['qwen2.5-coder:7b', 4.7, 'code', 2024, 'Лёгкая кодовая модель для 8 ГБ VRAM', 'Пинг-понг / быстрая правка'],
  ['qwen2.5-coder:32b', 20, 'code', 2024, 'Крупная модель для кода (нужна RAM)', 'Сложные проекты', 16.4],
  ['deepseek-coder-v2:16b', 8.9, 'code', 2024, 'MoE для программирования, быстрая генерация', 'Пинг-понг / код'],
  ['gemma3:12b', 8.1, 'chat', 2025, 'Качественный русский текст и диалоги', 'Статьи, правка, чат'],
  ['gemma3:4b', 3.3, 'chat', 2025, 'Лёгкая модель для текста и картинок', 'Чат и описание фото'],
  ['gemma3:27b', 17, 'chat', 2025, 'Крупная Gemma для текстов и зрения', 'Сложные тексты', 4.9],
  ['qwen2.5vl:7b', 6, 'vision', 2025, 'Зрение: анализ скриншотов и фото (без tools)', 'Разбор макетов и ошибок вёрстки'],
  ['llava:7b', 4.7, 'vision', 2024, 'Лёгкая модель зрения для описаний фото', 'Описание изображений'],
  ['llama3.1:8b', 4.9, 'chat', 2024, 'Классическая универсальная 8B', 'Чат и переводы'],
  ['llama3.2:3b', 2, 'chat', 2024, 'Сверхлёгкая для слабых ПК', 'Быстрый чат'],
  ['gpt-oss:120b', 65, 'code', 2025, 'Серверная модель высшего класса', 'Только серверная RAM', 41.8],
  ['nomic-embed-text', 0.3, 'embed', 2024, 'Эмбеддинги для поиска по смыслу в БЗ', 'Поиск по документам'],
  ['bge-m3', 1.2, 'embed', 2024, 'Многоязычные эмбеддинги (лучше для русского)', 'Поиск по русским БЗ'],
].map(([name, sizeGb, kind, year, note, demo, bench]) => ({
  name, sizeGb, kind, year, note, demo, bench: bench ?? null,
}));

const GPU_BW = [[/5090/, 1790], [/5080/, 960], [/5070 ?ti/, 896], [/5070/, 672], [/4090/, 1008], [/4080/, 716], [/4070 ?ti/, 504], [/4070/, 504], [/4060/, 272], [/3090/, 936], [/3080/, 760], [/3070/, 448], [/3060 ?ti/, 448], [/3060/, 360], [/2080/, 448], [/2070/, 448], [/2060/, 336]];

export function estimateSpeedTps(name, sizeGb, level, hw) {
  if (/embed|bge/i.test(name)) return 0;
  // У MoE (a3b, v2) активных весов при генерации токена примерно в 4-5 раз меньше общего веса
  const isMoe = /a3b|v2:16b/i.test(name);
  const activeGb = isMoe ? Math.max(2.2, sizeGb * 0.24) : Math.max(1.2, sizeGb);
  if (level === 'gpu' && hw?.gpu) {
    const bw = (GPU_BW.find(([re]) => re.test(hw.gpu.name))?.[1]) || 320;
    return Math.max(8, Math.min(180, Math.round((bw * 0.72) / activeGb)));
  }
  const ramBw = 42; // типичная пропускная способность DDR4/DDR5
  if (level === 'split') return Math.max(3, Math.min(38, Math.round((ramBw * 0.75) / (activeGb * 0.6))));
  return Math.max(1, Math.min(18, Math.round((ramBw * 0.5) / activeGb)));
}

export function catalogFor(hw) {
  const gpu = hw.gpu ? Math.max(0, hw.gpu.vramGb - 0.7) : 0, ram = Math.max(0, hw.ramGb - 6);
  return CATALOG.map((m) => {
    const need = m.sizeGb + (m.kind === 'embed' ? 0.2 : 1.0);
    const level = need <= gpu ? 'gpu' : need <= gpu + ram * 0.7 ? 'split' : 'no';
    return { ...m, level, estTps: estimateSpeedTps(m.name, m.sizeGb, level, hw) };
  });
}

// ---- профили настроек модели ----
export const PROFILE_KEYS = ['model', 'num_ctx', 'num_predict', 'temperature', 'think', 'auto_continue', 'model_params'];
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
