// Обычный чат: история в базе, навык и база знаний подмешиваются в системную подсказку.
import path from 'node:path';
import { all, get, run, getSettings, emit, log, DATA } from './db.mjs';
import { build as buildFiles } from './attach.mjs';
import { ensureSingleModel, unloadAllModels } from './sys.mjs';
import { current } from './agent.mjs';
import { kbContext } from './kb.mjs';
import { streamChat, fitContext, budgetFor, modelOptions } from './llm.mjs';

const active = new Map(); // chat_id -> AbortController
export const stopChat = (id) => active.get(+id)?.abort();
export const chatDir = (id) => path.join(DATA, 'chat-files', String(id));
export const chatBusy = (id) => active.has(+id);
const ids = (s) => String(s || '').split(',').map(Number).filter(Boolean);

export async function sendChat(chatId, text, files = []) {
  const chat = get('SELECT * FROM chats WHERE id=?', chatId);
  if (!chat) throw Object.assign(new Error('Чат не найден'), { code: 400 });
  if (active.has(chat.id)) throw Object.assign(new Error('Модель ещё отвечает'), { code: 400 });
  const ac = new AbortController(); active.set(chat.id, ac);
  const now = Date.now();
  files = (files || []).map(String).slice(0, 10);
  run('INSERT INTO chat_messages(chat_id,ts,role,content,meta) VALUES(?,?,?,?,?)', chat.id, now, 'user', text, JSON.stringify({ files }));
  if (/^Новый чат/.test(chat.title)) run('UPDATE chats SET title=? WHERE id=?', text.replace(/\s+/g, ' ').slice(0, 50), chat.id);
  run('UPDATE chats SET updated_at=? WHERE id=?', now, chat.id);
  emit('change', { what: 'chats' });
  (async () => {
    const s = getSettings();
    let reply = '', meta = {};
    try {
      const skill = chat.skill_id ? get('SELECT * FROM skills WHERE id=?', chat.skill_id) : null;
      const kbIds = [...new Set([...ids(chat.kb_ids), ...ids(skill?.kb_ids)])];
      const kb = await kbContext(text, kbIds);
      meta.sources = kb.sources;
      const system = [s.chat_system, skill ? `Навык «${skill.name}»:\n${skill.instructions}` : '',
        kb.text ? `Используй фрагменты базы знаний, если они относятся к вопросу. Ссылайся на номер [n]. Если ответа в них нет, скажи об этом.\n\n${kb.text}` : ''].filter(Boolean).join('\n\n');
      // одна модель в памяти: если идёт задача кода, отвечаем её моделью
      const model = current.ctl ? current.ctl.task.model : (chat.model || s.chat_model || s.model);
      const rows = all('SELECT role,content,meta FROM chat_messages WHERE chat_id=? ORDER BY id', chat.id);
      const hist = [];
      for (let i = 0; i < rows.length; i++) {
        const m = rows[i]; let fl = []; try { fl = JSON.parse(m.meta || '{}').files || []; } catch {}
        if (m.role === 'user' && fl.length) {
          const b = await buildFiles(chatDir(chat.id), fl, model, {
            onStage: (_, msg) => { if (i === rows.length - 1) emit('chat', { chat_id: chat.id, text: `*(${msg})*` }); },
          }); // картинки только к последнему сообщению
          if (i === rows.length - 1) { meta.notes = b.notes; hist.push({ role: 'user', content: m.content + (b.text ? '\n\n' + b.text : ''), ...(b.images.length ? { images: b.images } : {}) }); }
          else hist.push({ role: 'user', content: m.content + (b.text ? '\n\n' + b.text : '') });
        } else hist.push({ role: m.role, content: m.content });
      }
      const msgs = fitContext([{ role: 'system', content: system }, ...hist], budgetFor(s));
      if (!current.ctl) await ensureSingleModel(model);
      const body = { model, messages: msgs, stream: true, keep_alive: 0, options: modelOptions(s), think: s.think === 'off' ? false : s.think };
      const r = await streamChat(body, { signal: ac.signal, maxCont: +s.auto_continue || 0, onText: (t) => { reply = t; emit('chat', { chat_id: chat.id, text: t }); } });
      reply = r.content; meta.cont = r.stats.cont; meta.truncated = r.stats.truncated; meta.model = model;
      meta.tps = r.stats.evalNs ? +(r.stats.out / (r.stats.evalNs / 1e9)).toFixed(1) : null;
      if (!reply.trim()) { reply = '(модель вернула пустой ответ: попробуйте ещё раз или поднимите лимит ответа в настройках)'; meta.error = true; }
    } catch (e) {
      if (ac.signal.aborted) { meta.stopped = true; if (!reply) reply = '(остановлено)'; }
      else { log('error', 'chat: ' + (e.stack || e.message)); reply = reply || 'Ошибка: ' + e.message; meta.error = true; }
    } finally {
      active.delete(chat.id);
      if (!current.ctl) await unloadAllModels().catch(() => {});
      run('INSERT INTO chat_messages(chat_id,ts,role,content,meta) VALUES(?,?,?,?,?)', chat.id, Date.now(), 'assistant', reply, JSON.stringify(meta));
      emit('chat', { chat_id: chat.id, done: true });
      emit('change', { what: 'chats' });
    }
  })();
}
