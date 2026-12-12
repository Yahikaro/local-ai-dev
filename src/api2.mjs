// Дополнительные маршруты API: чат, базы знаний, навыки, железо и профили.
import { all, get, run, getSettings, setSetting, emit, DATA, cleanupEphemeralChats } from './db.mjs';
import { oget, opost, pullStream, startOllamaDaemon, unloadAllModels, listLocalOllamaManifests } from './sys.mjs';
import * as hw from './hw.mjs';
import * as kb from './kb.mjs';
import { sendChat, stopChat, chatBusy, chatDir } from './chat.mjs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs';
import { saveFile, removeFile, hasVision, modelCaps } from './attach.mjs';
import { captureProjectScreenshots } from './check.mjs';

export function buildSkillsGuide(s = getSettings()) {
  const ctx = +s.num_ctx || 8192;
  const maxChars = Math.round(ctx * 4 * 0.15);
  return {
    model: s.model || 'qwen3:8b',
    numCtx: ctx,
    maxChars,
    sections: [
      {
        title: 'Как работают навыки в разных режимах',
        body: 'В режиме «Чат» навык выбирается вручную в верхней панели конкретного диалога — так можно переключать роль модели под задачу (редактор, ревьюер, переводчик). В режиме «Код» все включённые навыки с областью «Только код» или «Чат и код» автоматически добавляются в системную инструкцию каждого задания проекта.',
      },
      {
        title: 'Бюджет контекста для вашей модели',
        body: `При текущем контексте ${ctx} токенов (модель ${s.model || 'qwen3:8b'}) рекомендуется держать один навык в пределах ${maxChars} символов (около 15% окна контекста), чтобы у модели оставалось место под файлы проекта, историю шагов и ответ.`,
      },
      {
        title: 'Что можно и чего нельзя использовать в инструкциях',
        body: 'Пишите конкретные проверяемые правила: структура ответа, запреты, формат кода, чек-лист самопроверки. Не включайте навыки, рассчитанные на облачные среды Claude/Cursor с вызовами mcp__*, bash tool или computer_use — у локального агента свой набор инструментов (list_dir, read_file, write_file, edit_file, delete_file, search, run_command, check_project, inspect_visual, analyze_image, ask_user).',
      },
      {
        title: 'Форматы импорта (SKILL.md и JSON)',
        body: 'По ссылке HTTPS можно импортировать Markdown-файл SKILL.md с YAML-шапкой (поля name и description между строками ---) либо JSON-файл со списком объектов { name, description, instructions, scope }. Все скачанные навыки добавляются выключенными, чтобы вы могли проверить их текст перед включением.',
      },
    ],
    formatMarkdown: '---\nname: Строгий ревьюер\ndescription: Проверяет код на баги и уязвимости\n---\nИщи реальные ошибки, гонки данных и проблемы экранирования. Для каждой укажи файл, строку и точное исправление.',
    formatJson: '[\n  {\n    "name": "Конспект без воды",\n    "description": "Выжимка сути из длинных текстов",\n    "scope": "chat",\n    "instructions": "Выдели главную мысль в 2 предложениях, затем перечисли факты списком без вводных слов."\n  }\n]',
    templates: [
      {
        name: 'Аудит вёрстки и доступности',
        description: 'Проверяет контраст, клавиатурный фокус, мобильную ширину 375px и отсутствие визуальных штампов ИИ.',
        scope: 'code',
        instructions: 'Проверяй каждую страницу на ширине 375px и 1280px: ровно один h1, явный label у каждого поля, alt у всех изображений, видимый :focus-visible, рабочие состояния :hover и :active (150-220 мс), поддержка prefers-reduced-motion. После check_project вызывай inspect_visual, если доступна модель зрения.',
      },
      {
        name: 'Модульный Vanilla JS без сборщика',
        description: 'Держит файлы компактными (до 250 строк) с единым глобальным контрактом и защитой от XSS.',
        scope: 'code',
        instructions: 'Пиши чистый модульный JS/ESM без внешних пакетов и сборщиков. Каждый файл — не более 250 строк с одной зоной ответственности. Весь динамический текст перед вставкой в innerHTML экранируй функцией esc(). Все общие функции перечисляй в docs/PLAN.md.',
      },
      {
        name: 'Технический писатель документации',
        description: 'Составляет ясные README и инструкции для пользователя без воды и рекламных штампов.',
        scope: 'both',
        instructions: 'Пиши документацию простым русским языком: сначала в одном абзаце что делает проект, затем требования, пошаговый запуск, примеры использования и реальные ограничения. Не используй рекламные прилагательные, выдуманные метрики и длинные тире.',
      },
      {
        name: 'Охотник за краевыми случаями',
        description: 'Проверяет устойчивость форм, API и логики к действиям обычного пользователя.',
        scope: 'both',
        instructions: 'Проверь код на реальные бытовые сценарии поломки: двойной клик по кнопке отправки (блокировка повторного запроса), пустой ввод и пробелы, спецсимволы и кавычки в полях, заглавные буквы в email, обрыв сети или пустой ответ сервера.',
      },
    ],
  };
}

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
        const [info, caps] = await Promise.all([hw.modelInfo(m.name, m.size), modelCaps(m.name)]), ctx = +s.num_ctx;
        return { name: m.name, size: m.size, params: m.details?.parameter_size, quant: m.details?.quantization_level, maxCtx: info.maxCtx,
          vision: caps.vision, tools: caps.tools,
          now: hw.fit(m.size, info.kvPerTok, ctx, h), rec: hw.recommend(m.size, info, h) };
      }));
    } catch (e) {
      ok = false;
      error = 'Ollama недоступна: ' + e.message;
      const disk = listLocalOllamaManifests();
      models = disk.map((m) => {
        const ctx = +s.num_ctx;
        const sizeGb = m.size / 2 ** 30;
        const kvPerTok = Math.max(1024, sizeGb * 28 * 1024);
        const isVis = /vl|vision|llava|minicpm-v|moondream|gemma3|gemma4/i.test(m.name);
        return {
          name: m.name, size: m.size, params: '', quant: 'на диске (Ollama выкл.)', maxCtx: 32768,
          vision: isVis, tools: !/vl|llava|minicpm-v|moondream/i.test(m.name), offline: true,
          now: hw.fit(m.size, kvPerTok, ctx, h), rec: hw.recommend(m.size, { kvPerTok, maxCtx: 32768 }, h),
        };
      });
    }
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
  R('GET', '/api/chats', () => all('SELECT id,title,model,skill_id,kb_ids,ephemeral,updated_at FROM chats ORDER BY updated_at DESC LIMIT 200'));
  R('POST', '/api/chats', async (req) => {
    const b = await body(req), now = Date.now(), eph = b.ephemeral ? 1 : 0;
    const title = b.title ? String(b.title).slice(0, 120) : (eph ? 'Временный чат' : 'Новый чат');
    const id = Number(run('INSERT INTO chats(title,model,skill_id,kb_ids,ephemeral,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', title, b.model || '', b.skill_id || null, b.kb_ids || '', eph, now, now).lastInsertRowid);
    emit('change', { what: 'chats' });
    return { id, ephemeral: eph };
  });
  R('DELETE', '/api/chats-ephemeral', () => ({ removed: cleanupEphemeralChats() }));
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
  R('GET', '/api/vision', async (req) => {
    const m = new URL(req.url, 'http://x').searchParams.get('model') || getSettings().model;
    const caps = await modelCaps(m);
    return { model: m, vision: caps.vision, tools: caps.tools, helper: getSettings().vision_model || '' };
  });
  R('GET', '/api/projects/:id/screenshots', (_q, _r, { id }) => {
    row('projects', id, 'Проект не найден');
    const dir = path.join(DATA, 'screenshots', String(id));
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.png')).map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { name: f, size: st.size, ts: st.mtimeMs, url: `/api/screenshots/${id}/${encodeURIComponent(f)}` };
    }).sort((a, b) => b.ts - a.ts);
  });
  R('POST', '/api/projects/:id/screenshot', async (req, _r, { id }) => {
    const p = row('projects', id, 'Проект не найден'), b = await body(req);
    const shot = await captureProjectScreenshots(p.path, { projectId: id, page: b.page || 'index.html', viewport: b.viewport || 'desktop', theme: b.theme || 'dark' });
    return { name: shot.fileName, url: `/api/screenshots/${id}/${encodeURIComponent(shot.fileName)}`, width: shot.width, height: shot.height, errors: shot.errors };
  });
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
  R('GET', '/api/skills/guide', () => buildSkillsGuide(getSettings()));
  const skillArgs = (b) => { need(b.name && String(b.name).trim() && b.instructions && String(b.instructions).trim(), 'Нужны название и инструкции'); return [String(b.name).trim().slice(0, 80), b.description || '', String(b.instructions), ['chat', 'code', 'both'].includes(b.scope) ? b.scope : 'both', b.kb_ids || '', b.enabled ? 1 : 0]; };
  // ---- статус модели ----
  R('GET', '/api/status', async () => {
    const s = getSettings(); let up = false, loaded = [], installed = [];
    try { const t = await oget('/api/tags'); up = true; installed = (t.models || []).map((m) => m.name); loaded = ((await oget('/api/ps')).models || []).map((m) => m.name); } catch {}
    return { up, loaded, installed, active: s.model, has: installed.includes(s.model) };
  });
  R('POST', '/api/ollama/start', async () => { const r = await startOllamaDaemon(); emit('change', { what: 'models' }); return r; });
  R('POST', '/api/models/unload-others', async () => { const keep = getSettings().model, ps = await oget('/api/ps'); let n = 0; for (const m of ps.models || []) if (m.name !== keep) { await opost('/api/generate', { model: m.name, keep_alive: 0 }); n++; } emit('change', { what: 'models' }); return { unloaded: n }; });
  // ---- экспорт и импорт чатов ----
  const dumpChat = (c) => ({ title: c.title, model: c.model, created_at: c.created_at, updated_at: c.updated_at, messages: all('SELECT role,content,ts FROM chat_messages WHERE chat_id=? ORDER BY id', c.id) });
  R('GET', '/api/chats-export', () => ({ format: 'local-ai-dev-chats', version: 1, exported_at: Date.now(), chats: all('SELECT * FROM chats ORDER BY id').map(dumpChat) }));
  R('GET', '/api/chats/:id/export', (_q, _r, { id }) => ({ format: 'local-ai-dev-chats', version: 1, exported_at: Date.now(), chats: [dumpChat(row('chats', id, 'Чат не найден'))] }));
  R('POST', '/api/chats-import', async (req) => {
    const j = await body(req), now = Date.now(), list = [];
    const arr = Array.isArray(j) ? j : (j.chats || []);
    for (const c of arr) {
      if (c.mapping) { // OpenAI: conversations.json
        const ms = Object.values(c.mapping).map((n) => n.message).filter((m) => m && m.author && ['user', 'assistant'].includes(m.author.role) && m.content && Array.isArray(m.content.parts)).map((m) => ({ role: m.author.role, content: m.content.parts.filter((p) => typeof p === 'string').join('\n'), ts: Math.round((m.create_time || 0) * 1000) || now })).filter((m) => m.content.trim()).sort((x, y) => x.ts - y.ts);
        list.push({ title: c.title || 'Импорт из ChatGPT', messages: ms });
      } else if (Array.isArray(c.chat_messages)) { // Anthropic: conversations.json
        list.push({ title: c.name || 'Импорт из Claude', messages: c.chat_messages.map((m) => ({ role: m.sender === 'human' ? 'user' : 'assistant', content: m.text || (m.content || []).map((p) => p.text || '').join('\n'), ts: Date.parse(m.created_at) || now })).filter((m) => m.content.trim()) });
      } else if (Array.isArray(c.messages)) list.push({ title: c.title || 'Импорт', model: c.model, messages: c.messages.filter((m) => ['user', 'assistant'].includes(m.role) && m.content) });
    }
    need(list.length, 'В файле не найдено чатов. Поддерживаются экспорт этого приложения, ChatGPT и Claude (conversations.json).');
    let n = 0;
    for (const c of list.slice(0, 2000)) {
      const cid = Number(run('INSERT INTO chats(title,model,created_at,updated_at) VALUES(?,?,?,?)', String(c.title).slice(0, 120), String(c.model || ''), now, now).lastInsertRowid);
      for (const m of c.messages) run('INSERT INTO chat_messages(chat_id,ts,role,content) VALUES(?,?,?,?)', cid, +m.ts || now, m.role, String(m.content).slice(0, 200000)); n++;
    }
    emit('change', { what: 'chats' }); return { chats: n };
  });
  // ---- замеры качества из нескольких источников, среднее ----
  let benchCache = null;
  const normN = (x) => String(x).toLowerCase().replace(/[^a-z0-9.]/g, '');
  R('GET', '/api/bench', async () => {
    if (benchCache && Date.now() - benchCache.t < 6 * 3600e3) return benchCache.d;
    const srcs = [];
    try {
      const t = await (await fetch('https://raw.githubusercontent.com/Aider-AI/aider/main/aider/website/_data/polyglot_leaderboard.yml', { signal: AbortSignal.timeout(20000) })).text();
      const rows = t.split('\n- ').slice(1).map((blk) => ({ name: (blk.match(/^\s*(?:dirname:.*\n\s*)?(?:test_cases:.*\n\s*)?model:\s*(.+)$/m) || blk.match(/model:\s*(.+)/) || [])[1], v: +(blk.match(/pass_rate_2:\s*([\d.]+)/) || [])[1] })).filter((r) => r.name && r.v);
      srcs.push({ id: 'Aider polyglot', url: 'https://aider.chat/docs/leaderboards/', rows });
    } catch {}
    try {
      const j = await (await fetch('https://bigcode-bench.github.io/results.json', { signal: AbortSignal.timeout(20000) })).json();
      srcs.push({ id: 'BigCodeBench', url: 'https://bigcode-bench.github.io/', rows: Object.entries(j).map(([name, x]) => ({ name, v: +((x['pass@1'] || {}).instruct ?? (x['pass@1'] || {}).complete) })).filter((r) => r.v) });
    } catch {}
    const out = {};
    for (const c of hw.CATALOG) {
      const toks = c.name.split(/[:\-]/).map(normN).filter(Boolean), found = [];
      for (const s of srcs) {
        const hits = s.rows.filter((r) => { const n = normN(r.name); return !/\+|base|editor|reasoner/.test(n) && toks.every((k) => n.includes(k)); });
        if (hits.length) found.push({ source: s.id, url: s.url, value: Math.max(...hits.map((h) => h.v)) });
      }
      if (found.length) out[c.name] = { avg: +(found.reduce((p, f) => p + f.value, 0) / found.length).toFixed(1), sources: found };
    }
    benchCache = { t: Date.now(), d: { models: out, sources: srcs.map((s) => ({ id: s.id, url: s.url, rows: s.rows.length })) } }; return benchCache.d;
  });
  // ---- поиск навыков на GitHub, сортировка по звёздам ----
  const skSearch = new Map();
  R('GET', '/api/skills/search', async (req) => {
    const q = (new URL(req.url, 'http://x').searchParams.get('q') || '').trim().slice(0, 80), key = q.toLowerCase();
    const s0 = getSettings(), maxChars = Math.round((+s0.num_ctx || 8192) * 4 * 0.15), hit = skSearch.get(key); if (hit && Date.now() - hit.t < 600e3) return { model: s0.model, maxChars, items: hit.d };
    const query = encodeURIComponent((q ? q + ' ' : '') + 'claude skills in:name,description,topics');
    const r = await fetch(`https://api.github.com/search/repositories?q=${query}&sort=stars&order=desc&per_page=30`, { headers: { 'user-agent': 'local-ai-dev', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) });
    need(r.ok, r.status === 403 ? 'Лимит запросов GitHub, подождите минуту' : 'GitHub ответил ' + r.status);
    const j = await r.json(), d = (j.items || []).map((x) => ({ repo: x.full_name, description: x.description || '', stars: x.stargazers_count, branch: x.default_branch, url: x.html_url, updated: x.pushed_at }));
    await Promise.all(d.map(async (x) => { try { const rr = await fetch(`https://raw.githubusercontent.com/${x.repo}/${x.branch}/SKILL.md`, { signal: AbortSignal.timeout(6000) }); if (rr.ok) { const t = await rr.text(); x.skill = true; x.size = t.length; x.heavy = /mcp__|bash tool|computer[ -]use|str_replace_based/i.test(t); } } catch {} }));
    skSearch.set(key, { t: Date.now(), d }); return { model: s0.model, maxChars, items: d };
  });
  R('POST', '/api/skills/install-repo', async (req) => {
    const b = await body(req); need(/^\w[\w.-]*\/\w[\w.-]*$/.test(b.repo || ''), 'Некорректный репозиторий');
    const br = String(b.branch || 'main').replace(/[^\w./-]/g, '');
    for (const p of ['SKILL.md', 'skills/SKILL.md']) {
      const url = `https://raw.githubusercontent.com/${b.repo}/${br}/${p}`;
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) }).catch(() => null);
      if (r && r.ok) { const t = (await r.text()).slice(0, 200000), m = t.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/), fm = (k) => (m && (m[1].match(new RegExp('^' + k + ':\\s*(.+)$', 'm')) || [])[1]) || ''; run('INSERT INTO skills(name,description,instructions,scope,enabled,builtin) VALUES(?,?,?,?,0,0)', (fm('name') || b.repo.split('/')[1]).slice(0, 120), fm('description').slice(0, 400), (m ? m[2] : t).slice(0, 20000), 'both'); emit('change', { what: 'skills' }); return { ok: true }; }
    }
    throw new Error('В корне репозитория нет файла SKILL.md. Откройте репозиторий и скопируйте навык вручную.');
  });
  // ---- браузер навыков ----
  let skCache = null;
  R('GET', '/api/skills/browse', async () => {
    if (skCache && Date.now() - skCache.t < 3600e3) return skCache.d;
    const H = { 'user-agent': 'local-ai-dev', accept: 'application/vnd.github+json' };
    const list = await (await fetch('https://api.github.com/repos/anthropics/skills/contents/skills', { headers: H, signal: AbortSignal.timeout(15000) })).json();
    need(Array.isArray(list), 'Каталог навыков недоступен (лимит GitHub или нет сети). Попробуйте позже.');
    const d = await Promise.all(list.filter((x) => x.type === 'dir').map(async (x) => {
      const url = `https://raw.githubusercontent.com/anthropics/skills/main/skills/${x.name}/SKILL.md`; let desc = '';
      try { const t = (await (await fetch(url, { signal: AbortSignal.timeout(10000) })).text()).slice(0, 1500); desc = ((t.match(/^description:\s*(.+)$/m) || [])[1] || '').replace(/^["']|["']$/g, '').slice(0, 220); } catch {}
      return { name: x.name, description: desc, url, source: 'github.com/anthropics/skills' };
    }));
    skCache = { t: Date.now(), d }; return d;
  });
  R('POST', '/api/skills/import', async (req) => {
    const b = await body(req); need(b.url, 'Нужна ссылка'); let u;
    try { u = new URL(String(b.url).trim()); } catch { throw new Error('Некорректная ссылка'); }
    need(u.protocol === 'https:', 'Только https-ссылки');
    if (u.hostname === 'github.com') { const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/); if (m) u = new URL(`https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`); }
    const addrs = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true });
    const bad = (ip) => /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) || ip === '::1' || /^f[cd]/i.test(ip) || /^fe80/i.test(ip);
    need(addrs.length && !addrs.some((x) => bad(x.address)), 'Адрес недоступен: локальные и внутренние адреса запрещены');
    const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'local-ai-dev' } });
    need(r.ok, 'Сервер ответил ' + r.status); const text = (await r.text()).slice(0, 200000);
    let items = [];
    try { const j = JSON.parse(text); items = (Array.isArray(j) ? j : j.skills || [j]).map((x) => ({ name: x.name, description: x.description || '', instructions: x.instructions || x.prompt || x.content || '', scope: x.scope })); }
    catch { const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/); const fm = (k) => (m && (m[1].match(new RegExp('^' + k + ':\\s*(.+)$', 'm')) || [])[1]) || ''; items = [{ name: fm('name') || decodeURIComponent(u.pathname.split('/').filter(Boolean).slice(-2, -1)[0] || u.pathname.split('/').pop() || 'Навык'), description: fm('description'), instructions: m ? m[2] : text }]; }
    items = items.filter((x) => x.name && String(x.instructions).trim()); need(items.length, 'В файле не найден навык (нужны название и инструкция)');
    for (const x of items) run('INSERT INTO skills(name,description,instructions,scope,enabled,builtin) VALUES(?,?,?,?,0,0)', String(x.name).slice(0, 120), String(x.description).slice(0, 400), String(x.instructions).slice(0, 20000), ['chat', 'code', 'both'].includes(x.scope) ? x.scope : 'both');
    emit('change', { what: 'skills' }); return { added: items.length };
  });
  R('POST', '/api/skills', async (req) => { const b = await body(req); return { id: Number(run('INSERT INTO skills(name,description,instructions,scope,kb_ids,enabled) VALUES(?,?,?,?,?,?)', ...skillArgs(b)).lastInsertRowid) }; });
  R('PUT', '/api/skills/:id', async (req, _r, { id }) => { row('skills', id, 'Навык не найден'); const b = await body(req); run('UPDATE skills SET name=?,description=?,instructions=?,scope=?,kb_ids=?,enabled=? WHERE id=?', ...skillArgs(b), id); emit('change', { what: 'skills' }); return { ok: true }; });
  R('POST', '/api/skills/:id/toggle', (_q, _r, { id }) => { run('UPDATE skills SET enabled=1-enabled WHERE id=?', id); return { ok: true }; });
  R('DELETE', '/api/skills/:id', (_q, _r, { id }) => { run('DELETE FROM skills WHERE id=?', id); return { ok: true }; });
}
