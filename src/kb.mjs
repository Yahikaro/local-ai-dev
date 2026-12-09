// База знаний: документы режутся на фрагменты, поиск по эмбеддингам (если задана модель) или по словам.
import fs from 'node:fs';
import path from 'node:path';
import { all, get, run, getSettings, log, emit } from './db.mjs';
import { opost } from './sys.mjs';

export const TEXT_EXT = /\.(txt|md|markdown|csv|json|html?|xml|ya?ml|toml|ini|log|js|mjs|cjs|ts|tsx|jsx|css|scss|py|java|cs|go|rs|c|h|cpp|sql|sh|ps1|bat|vue|svelte)$/i;

export function chunkText(text, size = 900) {
  const parts = text.replace(/\r/g, '').split(/\n{2,}/), out = [];
  let cur = '';
  for (let p of parts) {
    while (p.length > size * 1.5) { out.push((cur + '\n' + p.slice(0, size)).trim()); cur = ''; p = p.slice(size - 100); }
    if ((cur + '\n\n' + p).length > size && cur) { out.push(cur.trim()); cur = cur.slice(-100) + '\n\n' + p; } else cur = cur ? cur + '\n\n' + p : p;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter((c) => c.length > 20);
}

const toBuf = (v) => Buffer.from(new Float32Array(v).buffer);
const fromBuf = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
async function embed(texts) {
  const s = getSettings(); if (!s.embed_model) return null;
  const r = await opost('/api/embed', { model: s.embed_model, input: texts }, { timeout: 120000 });
  return r.embeddings;
}
export async function embedPending(kbId) {
  const s = getSettings(); if (!s.embed_model) throw Object.assign(new Error('Не выбрана модель эмбеддингов (Настройки → База знаний)'), { code: 400 });
  const rows = all('SELECT id,text FROM kb_chunks WHERE emb IS NULL' + (kbId ? ' AND kb_id=' + +kbId : ''));
  let done = 0;
  for (let i = 0; i < rows.length; i += 16) {
    const batch = rows.slice(i, i + 16), e = await embed(batch.map((r) => r.text));
    batch.forEach((r, j) => run('UPDATE kb_chunks SET emb=? WHERE id=?', toBuf(e[j]), r.id));
    done += batch.length;
  }
  return done;
}

export async function addDocument(kbId, name, text) {
  if (text.includes('\u0000')) throw Object.assign(new Error('Файл бинарный. Сохраните его как текст (txt, md).'), { code: 400 });
  const s = getSettings(), chunks = chunkText(text, +s.kb_chunk || 900);
  if (!chunks.length) throw Object.assign(new Error('В файле нет текста'), { code: 400 });
  const id = Number(run('INSERT INTO kb_docs(kb_id,name,size,chunks,ts) VALUES(?,?,?,?,?)', kbId, name, text.length, chunks.length, Date.now()).lastInsertRowid);
  chunks.forEach((c, i) => run('INSERT INTO kb_chunks(doc_id,kb_id,idx,text) VALUES(?,?,?,?)', id, kbId, i, c));
  if (s.embed_model) embedPending(kbId).catch((e) => log('error', 'эмбеддинги: ' + e.message));
  emit('change', { what: 'kb' });
  return { id, chunks: chunks.length };
}
export function deleteDoc(id) { run('DELETE FROM kb_chunks WHERE doc_id=?', id); run('DELETE FROM kb_docs WHERE id=?', id); emit('change', { what: 'kb' }); }
export function deleteKb(id) { run('DELETE FROM kb_chunks WHERE kb_id=?', id); run('DELETE FROM kb_docs WHERE kb_id=?', id); run('DELETE FROM kbs WHERE id=?', id); emit('change', { what: 'kb' }); }

export async function importFolder(kbId, dir) {
  dir = path.resolve(dir);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw Object.assign(new Error('Папка не найдена: ' + dir), { code: 400 });
  let n = 0, skipped = 0;
  const walk = async (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['.git', 'node_modules', 'dist', 'build'].includes(e.name)) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) { await walk(f); continue; }
      if (n >= 300) { skipped++; continue; }
      if (!TEXT_EXT.test(e.name) || fs.statSync(f).size > 1e6) { skipped++; continue; }
      try { await addDocument(kbId, path.relative(dir, f), fs.readFileSync(f, 'utf8')); n++; } catch { skipped++; }
    }
  };
  await walk(dir);
  return { added: n, skipped };
}

const ids = (s) => String(s || '').split(',').map(Number).filter(Boolean);
export async function search(query, kbIds, k = 5) {
  kbIds = Array.isArray(kbIds) ? kbIds : ids(kbIds);
  if (!kbIds.length || !query.trim()) return [];
  const inList = kbIds.join(',');
  const name = (r) => get('SELECT name FROM kb_docs WHERE id=?', r.doc_id)?.name || '';
  const s = getSettings();
  if (s.embed_model) {
    try {
      const rows = all(`SELECT id,doc_id,text,emb FROM kb_chunks WHERE kb_id IN (${inList}) AND emb IS NOT NULL`);
      if (rows.length) {
        const q = new Float32Array((await embed([query]))[0]);
        const qn = Math.hypot(...q) || 1;
        return rows.map((r) => { const v = fromBuf(r.emb); let d = 0, n = 0; for (let i = 0; i < v.length; i++) { d += v[i] * q[i]; n += v[i] * v[i]; } return { r, score: d / (Math.sqrt(n) * qn || 1) }; })
          .sort((a, b) => b.score - a.score).slice(0, k).map(({ r, score }) => ({ doc: name(r), text: r.text, score: +score.toFixed(3) }));
      }
    } catch (e) { log('error', 'поиск по эмбеддингам, переход на слова: ' + e.message); }
  }
  const terms = query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];
  if (!terms.length) return [];
  const match = terms.map((t) => '"' + t.slice(0, 6).replace(/"/g, '') + '"*').join(' OR ');
  return all(`SELECT c.doc_id, c.text FROM kb_fts JOIN kb_chunks c ON c.id=kb_fts.rowid WHERE kb_fts MATCH ? AND c.kb_id IN (${inList}) ORDER BY bm25(kb_fts) LIMIT ?`, match, k)
    .map((r) => ({ doc: name(r), text: r.text, score: null }));
}
export async function kbContext(query, kbIds, k) {
  const hits = await search(query, kbIds, k || +getSettings().kb_topk || 5);
  if (!hits.length) return { text: '', sources: [] };
  return { text: hits.map((h, i) => `[${i + 1}] (${h.doc})\n${h.text.slice(0, 1200)}`).join('\n\n'), sources: [...new Set(hits.map((h) => h.doc))] };
}
