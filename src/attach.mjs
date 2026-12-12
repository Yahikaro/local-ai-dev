// Вложения и двухмодельное зрение: безопасное сохранение, разбор текста, строгая эстафета моделей в VRAM.
import fs from 'node:fs';
import path from 'node:path';
import { oget, opost, unloadAllModels } from './sys.mjs';
import { getSettings, emit } from './db.mjs';

export const MAX_FILE = 8 * 2 ** 20; // 8 МБ на файл
export const MAX_TEXT_INLINE = 12000; // символов текстового файла в промпт
const IMG = /\.(png|jpe?g|webp|gif|bmp)$/i;
const TXT = /\.(txt|md|markdown|csv|tsv|json|html?|xml|ya?ml|toml|ini|log|js|mjs|cjs|ts|tsx|jsx|css|scss|py|java|cs|go|rs|c|h|cpp|sql|sh|ps1|bat|vue|svelte|svg)$/i;
export const isImage = (n) => IMG.test(n);
export const isText = (n) => TXT.test(n);

export function safeName(name) {
  let n = path.basename(String(name || 'file').replace(/\\/g, '/')).replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim().replace(/^\.+/, '');
  if (!n) n = 'file';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
  return n.slice(0, 120);
}

// Сохраняет base64-файл в папку dir, не перезаписывая существующие (добавляет -1, -2).
export function saveFile(dir, name, b64) {
  const buf = Buffer.from(String(b64 || ''), 'base64');
  const err = (m) => Object.assign(new Error(m), { code: 400 });
  if (!buf.length) throw err('Пустой файл');
  if (buf.length > MAX_FILE) throw err(`Файл «${name}» больше ${MAX_FILE / 2 ** 20} МБ`);
  fs.mkdirSync(dir, { recursive: true });
  const base = safeName(name), ext = path.extname(base), stem = base.slice(0, base.length - ext.length);
  let n = base, i = 0;
  while (fs.existsSync(path.join(dir, n))) n = `${stem}-${++i}${ext}`;
  const full = path.join(dir, n);
  if (path.relative(dir, full).startsWith('..')) throw err('Недопустимое имя файла');
  fs.writeFileSync(full, buf);
  return { name: n, size: buf.length, image: isImage(n), text: isText(n) };
}

export function removeFile(dir, name) {
  const full = path.join(dir, safeName(name));
  if (path.relative(dir, full).startsWith('..')) return;
  try { fs.unlinkSync(full); } catch { /* уже нет */ }
}

const capsCache = new Map();
export const clearCapsCache = () => capsCache.clear();

export async function modelCaps(model) {
  if (!model) return { vision: false, tools: false };
  if (capsCache.has(model)) return capsCache.get(model);
  try {
    const j = await opost('/api/show', { model });
    let vision = false, tools = true;
    if (Array.isArray(j.capabilities) && j.capabilities.length) {
      vision = j.capabilities.includes('vision') || !!j.projector_info;
      tools = j.capabilities.includes('tools');
    } else {
      vision = !!j.projector_info || /vl|vision|llava|minicpm-v|moondream/i.test(model);
      const tpl = String(j.template || '');
      tools = tpl ? /\.Tools\b|tool_calls/i.test(tpl) : !vision;
    }
    const res = { vision, tools };
    capsCache.set(model, res);
    return res;
  } catch {
    return { vision: /vl|vision|llava|minicpm-v|moondream/i.test(model), tools: true };
  }
}

export async function hasVision(model) {
  return (await modelCaps(model)).vision;
}

export async function pickVisionHelper(mainModel) {
  const cfg = getSettings().vision_model;
  if (cfg && cfg !== mainModel) return cfg;
  try {
    const tags = (await oget('/api/tags')).models || [];
    for (const m of tags) {
      if (m.name === mainModel) continue;
      if (/vl|vision|llava|minicpm-v|moondream/i.test(m.name) && (await hasVision(m.name))) return m.name;
    }
    for (const m of tags) {
      if (m.name !== mainModel && (await hasVision(m.name))) return m.name;
    }
  } catch {}
  return '';
}

export function buildVisionPrompt(question = '', isScreenshot = false) {
  const base = isScreenshot
    ? 'Перед тобой реальный скриншот веб-интерфейса проекта. Твоя задача — дать точный отчёт разработчику в двух разделах:\n' +
      '1. Описание экрана: композиция и сетка, блоки сверху вниз, цвета (приблизительные HEX), размеры текста, отступы, кнопки и читаемый текст.\n' +
      '2. Найденные ошибки и дефекты: внимательно проверь и перечисли любые проблемы вёрстки — слипшиеся элементы без отступов, обрезанный или наложенный текст, слабый контраст, съехавшее выравнивание, пустые/сломанные блоки, выход за границы экрана, визуальные штампы ИИ. Если дефектов нет, так и напиши.'
    : 'Подробно проанализируй это изображение и ответь строго в двух разделах:\n' +
      '1. Подробное описание: общая композиция и сетка, блоки сверху вниз, цвета (приблизительные HEX), шрифты и размеры, отступы, форма элементов и весь читаемый текст дословно.\n' +
      '2. Ошибки и важные детали: подметь любые ошибки, несостыковки, проблемы на изображении либо критичные нюансы, которые нельзя упустить при работе.';
  return question ? `${base}\n\nДополнительный фокус проверки: ${question}` : base;
}

const descCache = new Map();

// Строгая эстафета в памяти: основная модель полностью выгружается -> работает visionModel (без tools, keep_alive: 0) -> выгружается -> возвращается результат.
export async function relayVisionAnalysis({ imagesB64, name = 'image.png', mainModel = '', visionModel, question = '', isScreenshot = false, onStage } = {}) {
  if (!visionModel) throw new Error('Не выбрана модель для анализа изображений');
  const cacheable = !isScreenshot && !question && imagesB64?.length === 1;
  const key = cacheable ? `${visionModel}:${imagesB64[0].length}:${imagesB64[0].slice(0, 64)}:${imagesB64[0].slice(-64)}` : '';
  if (key && descCache.has(key)) return descCache.get(key);

  onStage?.('unload_main', `Выгружаю основную модель${mainModel ? ` (${mainModel})` : ''} из памяти…`);
  emit('relay', { stage: 'unload_main', mainModel, visionModel, name });
  await unloadAllModels();

  onStage?.('analyze', `Модель зрения (${visionModel}) анализирует «${name}»…`);
  emit('relay', { stage: 'analyze', mainModel, visionModel, name });
  let text = '';
  try {
    const r = await opost('/api/chat', {
      model: visionModel,
      stream: false,
      think: false,
      keep_alive: 0,
      options: { temperature: 0.1, num_predict: 1400 },
      messages: [{ role: 'user', content: buildVisionPrompt(question, isScreenshot), images: imagesB64 }],
    }, { timeout: 300000 });
    text = String(r.message?.content || '').trim();
  } finally {
    await unloadAllModels().catch(() => {});
    onStage?.('reload_main', `Анализ завершён, модель зрения выгружена.${mainModel ? ` Возвращаю ${mainModel}…` : ''}`);
    emit('relay', { stage: 'reload_main', mainModel, visionModel, name });
  }
  if (key && text) descCache.set(key, text);
  return text;
}

export async function describeImage(b64, name, visionModel) {
  return relayVisionAnalysis({ imagesB64: [b64], name, visionModel });
}

// Собирает вложения: текст для промпта и картинки (напрямую или через эстафету vision_model).
export async function build(dir, names, model, { onStage } = {}) {
  const parts = [], images = [], notes = [];
  const hasImg = (names || []).some(isImage);
  const vision = hasImg ? await hasVision(model) : false;
  const helper = hasImg && !vision ? await pickVisionHelper(model) : '';
  for (const raw of names || []) {
    const name = safeName(raw), full = path.join(dir, name);
    if (!fs.existsSync(full)) continue;
    if (isImage(name)) {
      const b64 = fs.readFileSync(full).toString('base64');
      if (vision) images.push(b64);
      else if (helper) {
        try {
          const d = await relayVisionAnalysis({ imagesB64: [b64], name, mainModel: model, visionModel: helper, onStage });
          if (d) parts.push(`--- Анализ изображения «${name}» (модель зрения ${helper}) ---\n${d}`);
          else notes.push(`Модель зрения ${helper} не вернула описание «${name}».`);
        } catch (e) { notes.push(`Модель зрения ${helper} недоступна, «${name}» не передано: ${e.message}`); }
      } else {
        notes.push(`Модель «${model}» не умеет смотреть изображения: «${name}» ей не передано. Установите модель со зрением (например qwen2.5vl:7b) и выберите её в поле «Модель для изображений» в разделе «Модели и железо».`);
      }
    } else if (isText(name)) {
      const t = fs.readFileSync(full, 'utf8');
      parts.push(`--- Файл «${name}» ---\n${t.length > MAX_TEXT_INLINE ? t.slice(0, MAX_TEXT_INLINE) + `\n…[обрезано, всего ${t.length} симв.]` : t}`);
    } else notes.push(`Файл «${name}» не текстовый, его содержимое не передано (имя сохранено).`);
  }
  return { text: parts.join('\n\n'), images, notes };
}
