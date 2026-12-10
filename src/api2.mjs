// Дополнительные маршруты API: чат, базы знаний, навыки, железо и профили.
import { all, get, run, getSettings, setSetting, emit, DATA } from './db.mjs';
import { oget, opost, pullStream } from './sys.mjs';
import * as hw from './hw.mjs';
import * as kb from './kb.mjs';
import { sendChat, stopChat, chatBusy, chatDir } from './chat.mjs';
import path from 'node:path';
import { saveFile, removeFile, hasVision } from './attach.mjs';

export function install({ R, body, need }) {
  setTimeout(() => hw.syncModel(), 1500); setInterval(() => hw.syncModel(), 30000).unref();
  const row = (t, id, m) => { const r = get(`SELECT * FROM ${t} WHERE id=?`, id); need(r, m); return r; };

  // ---- железо, подбор, профили ----
  R('GET', '/api/hw', async () => {
    await hw.syncModel(); const h = hw.hardware(), s = getSettings();
    let models = [], ok = true, error = '';
    try {
      const tags = await oget('/api/tags');
      models = await Promise.all((tags.models || []).map(async (m) => {
        const info = await hw.modelInfo(m.name, m.size), ctx = +s.num_ctx;
        return { name: m.name, size: m.size, params: m.details?.parameter_size, quant: m.details?.quantization_level, maxCtx: info.maxCtx,
          now: hw.fit(m.size, info.kvPerTok, ctx, h), rec: hw.recommend(m.size, info, h) };
      }));
    } catch (e) { ok = false; error = 'Ollama недоступен: ' + e.message; }
    return { ok, error, hw: h, models, catalog: hw.catalogFor(h), active: s.model, profiles: hw.listProfiles() };
  });
  R('POST', '/api/hw/autotune', async (req) => { const b = await body(req); need(b.name, 'Нет имени модели'); const r = await hw.autotune(b.name); emit('change', { what: 'settings' }); return r; });
  R('POST', '/api/hw/estimate', async (req) => {
    const b = await body(req), tags = await oget('/api/tags'), m = (tags.models || []).find((x) => x.name === b.name); need(m, 'Модель не найдена');
    const info = await hw.modelInfo(m.name, m.size); return hw.fit(m.size, info.kvPerTok, +b.ctx || 4096, hw.hardware());
  });
  R('POST', '/api/profiles', async (req) => { const b = await body(req); need(b.name && String(b.name).trim(), 'Нужно название профиля'); const id = hw.saveProfile(String(b.name).trim().slice(0, 80)); emit('change', { what: 'profiles' }); return { id }; });
  R('POST', '/api/profiles/:id/apply', (_q, _r, { id }) => { hw.applyProfile(id); emit('change', { what: 'settings' }); return { ok: true }; });
  R('DELETE', '/api/profiles/:id', (_q, _r, { id }) => { run('DELETE FROM profiles WHERE id=?', id); emit('change', { what: 'profiles' }); return { ok: true }; });

  // ---- чат ----
  R('GET', '/api/chats', () => all('SELECT id,title,model,skill_id,kb_ids,updated_at FROM chats ORDER BY updated_at DESC LIMIT 200'));
  R('POST', '/api/chats', async (req) => {
    const b = await body(req), now = Date.now();
    return { id: Number(run('INSERT INTO chats(title,model,skill_id,kb_ids,created_at,updated_at) VALUES(?,?,?,?,?,?)', 'Новый чат', b.model || '', b.skill_id || null, b.kb_ids || '', now, now).lastInsertRowid) };
  });
  R('GET', '/api/chats/:id', (_q, _r, { id }) => ({ chat: row('chats', id, 'Чат не найден'), busy: chatBusy(id), messages: all('SELECT * FROM chat_messages WHERE chat_id=? ORDER BY id', id) }));
  R('PUT', '/api/chats/:id', async (req, _r, { id }) => {
    row('chats', id, 'Чат не найден'); const b = await body(req);
    for (const k of ['title', 'model', 'skill_id', 'kb_ids']) if (k in b) run(`UPDATE chats SET ${k}=? WHERE id=?`, b[k] === '' && k === 'skill_id' ? null : b[k], id);
    emit('change', { what: 'chats' }); return { ok: true };
  });
  R('DELETE', '/api/chats/:id', (_q, _r, { id }) => { stopChat(id); run('DELETE FROM chat_messages WHERE chat_id=?', id); run('DELETE FROM chats WHERE id=?', id); emit('change', { what: 'chats' }); return { ok: true }; });
  R('POST', '/api/chats/:id/send', async (req, _r, { id }) => { const b = await body(req); need((b.text && String(b.text).trim()) || (b.files || []).length, 'Пустое сообщение'); await sendChat(+id, String(b.text || '(см. вложения)'), b.files || []); return { ok: true }; });
  R('POST', '/api/chats/:id/attach', async (req, _r, { id }) => { row('chats', id, 'Чат не найден'); const b = await body(req); need(b.name && b.data, 'Нужны имя и данные'); return saveFile(chatDir(id), b.name, b.data); });
  R('DELETE', '/api/chats/:id/attach/:name', (_q, _r, { id, name }) => { removeFile(chatDir(id), decodeURIComponent(name)); return { ok: true }; });
  R('POST', '/api/projects/:id/references', async (req, _r, { id }) => { const p = row('projects', id, 'Проект не найден'); const b = await body(req); need(b.name && b.data, 'Нужны имя и данные'); return saveFile(path.join(p.path, 'references'), b.name, b.data); });
  R('DELETE', '/api/projects/:id/references/:name', (_q, _r, { id, name }) => { const p = row('projects', id, 'Проект не найден'); removeFile(path.join(p.path, 'references'), decodeURIComponent(name)); return { ok: true }; });
  R('GET', '/api/vision', async (req) => { const m = new URL(req.url, 'http://x').searchParams.get('model') || getSettings().model; return { model: m, vision: await hasVision(m) }; });
  R('POST', '/api/chats/:id/stop', (_q, _r, { id }) => { stopChat(id); return { ok: true }; });

  // ---- базы знаний ----
  R('GET', '/api/kbs', () => all('SELECT k.*, (SELECT COUNT(*) FROM kb_docs d WHERE d.kb_id=k.id) docs, (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id=k.id) chunks, (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id=k.id AND c.emb IS NOT NULL) embedded FROM kbs k ORDER BY id DESC'));
  R('POST', '/api/kbs', async (req) => { const b = await body(req); need(b.name && String(b.name).trim(), 'Нужно название'); const id = Number(run('INSERT INTO kbs(name,description,created_at) VALUES(?,?,?)', String(b.name).trim().slice(0, 80), b.description || '', Date.now()).lastInsertRowid); emit('change', { what: 'kb' }); return { id }; });
  R('GET', '/api/kbs/:id', (_q, _r, { id }) => ({ kb: row('kbs', id, 'База не найдена'), docs: all('SELECT * FROM kb_docs WHERE kb_id=? ORDER BY id DESC', id) }));
  R('DELETE', '/api/kbs/:id', (_q, _r, { id }) => { kb.deleteKb(+id); return { ok: true }; });
  R('POST', '/api/kbs/:id/docs', async (req, _r, { id }) => { row('kbs', id, 'База не найдена'); const b = await body(req); need(b.name && typeof b.text === 'string', 'Нужны имя и текст'); return await kb.addDocument(+id, String(b.name).slice(0, 200), b.text); });
  R('DELETE', '/api/kb-docs/:id', (_q, _r, { id }) => { kb.deleteDoc(+id); return { ok: true }; });
  R('POST', '/api/kbs/:id/import-folder', async (req, _r, { id }) => { row('kbs', id, 'База не найдена'); const b = await body(req); need(b.path, 'Нужен путь'); return await kb.importFolder(+id, String(b.path)); });
  R('POST', '/api/kbs/:id/embed', async (_q, _r, { id }) => ({ embedded: await kb.embedPending(+id) }));
  R('POST', '/api/kbs/:id/search', async (req, _r, { id }) => { const b = await body(req); return await kb.search(String(b.q || ''), [+id], 5); });

  // ---- навыки ----
  R('GET', '/api/skills', () => all('SELECT * FROM skills ORDER BY id'));
  const skillArgs = (b) => { need(b.name && String(b.name).trim() && b.instructions && String(b.instructions).trim(), 'Нужны название и инструкции'); return [String(b.name).trim().slice(0, 80), b.description || '', String(b.instructions), ['chat', 'code', 'both'].includes(b.scope) ? b.scope : 'both', b.kb_ids || '', b.enabled ? 1 : 0]; };
  R('POST', '/api/skills', async (req) => { const b = await body(req); return { id: Number(run('INSERT INTO skills(name,description,instructions,scope,kb_ids,enabled) VALUES(?,?,?,?,?,?)', ...skillArgs(b)).lastInsertRowid) }; });
  R('PUT', '/api/skills/:id', async (req, _r, { id }) => { row('skills', id, 'Навык не найден'); const b = await body(req); run('UPDATE skills SET name=?,description=?,instructions=?,scope=?,kb_ids=?,enabled=? WHERE id=?', ...skillArgs(b), id); emit('change', { what: 'skills' }); return { ok: true }; });
  R('POST', '/api/skills/:id/toggle', (_q, _r, { id }) => { run('UPDATE skills SET enabled=1-enabled WHERE id=?', id); return { ok: true }; });
  R('DELETE', '/api/skills/:id', (_q, _r, { id }) => { run('DELETE FROM skills WHERE id=?', id); return { ok: true }; });
}
