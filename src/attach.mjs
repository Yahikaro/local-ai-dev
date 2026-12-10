// Вложения: безопасное сохранение, разбор текста, изображения для моделей со зрением.
import fs from 'node:fs';
import path from 'node:path';
import { opost } from './sys.mjs';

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

const visionCache = new Map();
export async function hasVision(model) {
  if (visionCache.has(model)) return visionCache.get(model);
  let ok = false;
  try {
    const j = await opost('/api/show', { model });
    ok = (j.capabilities || []).includes('vision') || !!j.projector_info;
  } catch { /* не знаем: считаем, что нет */ }
  visionCache.set(model, ok);
  return ok;
}

// Собирает вложения: текст для промпта и картинки для поля images.
export async function build(dir, names, model) {
  const parts = [], images = [], notes = [];
  const vision = (names || []).some(isImage) ? await hasVision(model) : false;
  for (const raw of names || []) {
    const name = safeName(raw), full = path.join(dir, name);
    if (!fs.existsSync(full)) continue;
    if (isImage(name)) {
      if (vision) images.push(fs.readFileSync(full).toString('base64'));
      else notes.push(`Модель «${model}» не умеет смотреть изображения: «${name}» ей не передано. Выберите модель со зрением (например qwen2.5vl, gemma3, llava).`);
    } else if (isText(name)) {
      const t = fs.readFileSync(full, 'utf8');
      parts.push(`--- Файл «${name}» ---\n${t.length > MAX_TEXT_INLINE ? t.slice(0, MAX_TEXT_INLINE) + `\n…[обрезано, всего ${t.length} симв.]` : t}`);
    } else notes.push(`Файл «${name}» не текстовый, его содержимое не передано (имя сохранено).`);
  }
  return { text: parts.join('\n\n'), images, notes };
}
