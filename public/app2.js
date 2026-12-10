'use strict';
// Экраны: чат, базы знаний, навыки, модели и железо, настройки. Общие помощники берутся из app.js.
const md = (t) => String(t).split('```').map((p, i) => (i % 2
  ? `<pre>${esc(p.replace(/^[\w+-]*\n/, ''))}</pre>`
  : p.split(/\n{2,}/).filter((x) => x.trim()).map((x) => `<p>${esc(x).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')}</p>`).join(''))).join('');
const on = (root, fn) => { // один обработчик на экран: прежний снимается, иначе клики дублировались бы
  if (root._h) root.removeEventListener('click', root._h);
  root._h = (e) => { const b = e.target.closest('[data-a]'); if (b) { e.preventDefault(); guard(fn)(b.dataset.a, b); } };
  root.addEventListener('click', root._h);
};
const idsOf = (s) => String(s || '').split(',').filter(Boolean);
const TEXT_EXT = /\.(txt|md|markdown|csv|json|html?|xml|ya?ml|toml|ini|log|js|mjs|cjs|ts|tsx|jsx|css|scss|py|java|cs|go|rs|c|h|cpp|sql|sh|ps1|bat|vue|svelte)$/i;

// ---------- навигация: Чат / Код / Настройки ----------
const SECTIONS = {
  code: [['projects', 'Проекты'], ['queue', 'История заданий'], ['overview', 'Состояние']],
  settings: [['settings', 'Общие и права'], ['models', 'Модели и железо'], ['kb', 'Базы знаний'], ['skills', 'Навыки'], ['memory', 'Память проектов'], ['usage', 'Статистика'], ['logs', 'Журнал']],
};
const SEC_OF = { chat: 'chat', projects: 'code', project: 'code', task: 'code', queue: 'code', overview: 'code' };
const TAB_OF = { project: 'projects', task: 'queue' };
window.paintNav = (name) => {
  const sec = SEC_OF[name] || 'settings', tab = TAB_OF[name] || name;
  document.querySelectorAll('.side a').forEach((a) => a.classList.toggle('on', a.dataset.sec === sec));
  $('#subnav').innerHTML = (SECTIONS[sec] || []).map(([k, l]) => `<a href="#/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('');
};
EXTRA.overview = () => views.overview();
const installed = () => GET('/api/models').then((m) => m.models.map((x) => x.name)).catch(() => []);

// ---------- вложения: чипы, вставка Ctrl+V, перетаскивание, выбор файлов ----------
const kb1 = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ');
window.attachBox = (host, { uploadUrl, removeUrl, pasteTarget, model }) => {
  const items = []; // { name, size, image, url }
  host.classList.add('attach');
  host.innerHTML = `<div class="chips" aria-live="polite"></div><div class="att-note hint" hidden></div><label class="att-add small-btn"><input type="file" multiple hidden>Прикрепить файлы</label><span class="hint"> или перетащите сюда, или вставьте из буфера (Ctrl+V). До 8 МБ на файл.</span>`;
  const chips = host.querySelector('.chips'), note = host.querySelector('.att-note'), inp = host.querySelector('input');
  const draw = () => {
    chips.innerHTML = items.map((f, i) => `<span class="chip">${f.url ? `<img src="${f.url}" alt="">` : ''}<span class="cn">${esc(f.name)}</span><span class="muted">${kb1(f.size)}</span><button type="button" class="x" data-i="${i}" aria-label="Убрать ${esc(f.name)}">×</button></span>`).join('');
  };
  const checkVision = guard(async () => {
    if (!items.some((f) => f.image)) { note.hidden = true; return; }
    const m = typeof model === 'function' ? model() : model, r = await GET('/api/vision' + (m ? '?model=' + encodeURIComponent(m) : ''));
    note.hidden = r.vision; note.textContent = r.vision ? '' : `Модель «${r.model}» не умеет смотреть изображения: картинка сохранится, но модель её не увидит. Выберите модель со зрением (qwen2.5vl, gemma3, llava).`;
  });
  const toB64 = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('Не удалось прочитать ' + f.name)); r.readAsDataURL(f); });
  const add = guard(async (files) => {
    for (const f of files) {
      if (f.size > 8 * 1048576) { toast(`«${f.name}» больше 8 МБ, пропущен`, true); continue; }
      if (items.length >= 10) { toast('Не больше 10 файлов за раз', true); break; }
      const r = await POST(uploadUrl, { name: f.name || 'вставка.png', data: await toB64(f) });
      items.push({ ...r, url: r.image ? URL.createObjectURL(f) : '' });
    }
    draw(); checkVision();
  });
  inp.onchange = () => { add([...inp.files]); inp.value = ''; };
  chips.onclick = guard(async (e) => { const b = e.target.closest('.x'); if (!b) return; const f = items.splice(+b.dataset.i, 1)[0]; if (f.url) URL.revokeObjectURL(f.url); await DEL(removeUrl + encodeURIComponent(f.name)); draw(); checkVision(); });
  ['dragenter', 'dragover'].forEach((ev) => host.addEventListener(ev, (e) => { e.preventDefault(); host.classList.add('drop'); }));
  ['dragleave', 'drop'].forEach((ev) => host.addEventListener(ev, () => host.classList.remove('drop')));
  host.addEventListener('drop', (e) => { e.preventDefault(); add([...e.dataTransfer.files]); });
  if (pasteTarget) pasteTarget.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); add(fs); } });
  return { names: () => items.map((f) => f.name), clear: () => { items.forEach((f) => f.url && URL.revokeObjectURL(f.url)); items.length = 0; draw(); note.hidden = true; }, count: () => items.length };
};

// ---------- тема ----------
$('#themebtn').onclick = () => { const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'; document.documentElement.dataset.theme = t; localStorage.setItem('lad-theme', t); };

// ---------- чат ----------
EXTRA.chat = (cid) => {
  let chats = [], chat = null, kbs = [], skills = [], msgs = [], busy = false, models = [], att = null;
  main.innerHTML = `<h1>Чат с моделью</h1><p class="sub">Обычный разговор: вопросы, тексты, разбор кода. Файлы проектов не трогаются. Для работы с кодом в папке проекта откройте раздел «Проекты».</p><div class="chatwrap"><div class="panel chatlist" id="cl">${skel(4)}</div><div class="chatmain" id="cm"></div></div>`;
  const loadList = guard(async () => {
    chats = await GET('/api/chats');
    $('#cl').innerHTML = `<button class="primary" style="width:100%;margin-bottom:8px" data-a="new">Новый чат</button>` + (chats.length ? chats.map((c) => `<a href="#/chat/${c.id}" class="${c.id == cid ? 'on' : ''}">${esc(c.title)}</a>`).join('') : '<p class="muted">Чатов пока нет</p>');
  });
  const bubble = (m) => {
    let meta = {}; try { meta = JSON.parse(m.meta || '{}'); } catch {}
    const info = m.role === 'assistant' ? [meta.model, meta.tps ? meta.tps + ' ток/с' : '', meta.cont ? `дописано автоматически: ${meta.cont}` : '', meta.truncated ? 'ответ обрезан лимитом' : ''].filter(Boolean).join(' · ') : '';
    return `<div class="msg ${m.role}"><div class="who">${m.role === 'user' ? 'Вы' : 'Модель'}${info ? ' · ' + esc(info) : ''}</div>${md(m.content)}${meta.files?.length ? `<div class="chips">${meta.files.map((n) => `<span class="chip"><span class="cn">${esc(n)}</span></span>`).join('')}</div>` : ''}${meta.notes?.length ? `<div class="hint" style="color:var(--warn)">${meta.notes.map(esc).join('<br>')}</div>` : ''}${meta.sources?.length ? `<div class="src">Источники: ${meta.sources.map(esc).join(', ')}</div>` : ''}</div>`;
  };
  const paintMsgs = () => { const el = $('#msgs'); if (!el) return; el.innerHTML = msgs.length ? msgs.map(bubble).join('') : '<div class="empty">Напишите первое сообщение внизу. Enter отправляет, Shift+Enter переносит строку.</div>'; el.scrollTop = el.scrollHeight; };
  const setBusy = (b) => { busy = b; const s = $('#cs'); if (s) { s.textContent = b ? 'Остановить' : 'Отправить'; s.dataset.a = b ? 'stop' : 'send'; } };
  const paintMain = () => {
    if (!chat) { $('#cm').innerHTML = '<div class="panel"><b>Выберите чат слева или создайте новый.</b></div>'; return; }
    const ks = new Set(idsOf(chat.kb_ids));
    $('#cm').innerHTML = `<div class="row" style="margin-bottom:8px">
      <div class="field"><label for="cmd" style="margin-top:0">Модель</label><select id="cmd"><option value="">По умолчанию (${esc(S.settings.chat_model || S.settings.model)})</option>${models.map((m) => `<option ${m === chat.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div>
      <div class="field"><label for="csk" style="margin-top:0">Навык</label><select id="csk"><option value="">Без навыка</option>${skills.filter((s) => s.scope !== 'code').map((s) => `<option value="${s.id}" ${s.id == chat.skill_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      <details class="field"><summary class="muted" style="cursor:pointer">Базы знаний (${ks.size})</summary><div class="checks panel" style="margin-top:4px">${kbs.length ? kbs.map((k) => `<label><input type="checkbox" data-kbc="${k.id}" ${ks.has(String(k.id)) ? 'checked' : ''}>${esc(k.name)}</label>`).join('') : '<span class="muted">Баз нет. Создайте в «Базы знаний».</span>'}</div></details>
      <button class="small danger" data-a="del">Удалить чат</button></div>
      <div class="msgs" id="msgs"></div>
      <div id="catt"></div><div class="compose"><textarea id="ci" placeholder="Ваше сообщение модели" aria-label="Сообщение"></textarea><button class="primary" id="cs" data-a="send">Отправить</button></div>`;
    att = attachBox($('#catt'), { uploadUrl: `/api/chats/${chat.id}/attach`, removeUrl: `/api/chats/${chat.id}/attach/`, pasteTarget: $('#ci'), model: () => chat.model || S.settings.chat_model || S.settings.model });
    paintMsgs(); setBusy(busy);
    $('#ci').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!busy) guard(send)(); } };
    $('#cmd').onchange = guard(async () => { await PUT('/api/chats/' + chat.id, { model: val('cmd') }); chat.model = val('cmd'); });
    $('#csk').onchange = guard(async () => { await PUT('/api/chats/' + chat.id, { skill_id: val('csk') }); chat.skill_id = val('csk'); });
    $('#cm').onchange = guard(async (e) => { if (!e.target.dataset.kbc) return; const v = [...$('#cm').querySelectorAll('[data-kbc]:checked')].map((c) => c.dataset.kbc).join(','); await PUT('/api/chats/' + chat.id, { kb_ids: v }); chat.kb_ids = v; });
  };
  const send = async () => {
    const t = val('ci').trim(), files = att ? att.names() : []; if (!t && !files.length) return;
    $('#ci').value = ''; if (att) att.clear(); msgs.push({ role: 'user', content: t || '(см. вложения)', meta: JSON.stringify({ files }) }); msgs.push({ role: 'assistant', content: '' }); paintMsgs();
    $('#msgs').lastElementChild.classList.add('typing'); setBusy(true);
    await POST(`/api/chats/${chat.id}/send`, { text: t, files });
  };
  window.onChatEvent = (e) => {
    if (!chat || e.chat_id !== chat.id) return;
    if (e.done) { GET('/api/chats/' + chat.id).then((r) => { msgs = r.messages; setBusy(false); paintMsgs(); loadList(); }); return; }
    const last = $('#msgs')?.lastElementChild; if (last && busy) { last.innerHTML = `<div class="who">Модель</div>${md(e.text)}`; $('#msgs').scrollTop = $('#msgs').scrollHeight; }
  };
  on(main, async (a) => {
    if (a === 'new') { const r = await POST('/api/chats', {}); location.hash = '#/chat/' + r.id; }
    else if (a === 'del') { if (confirm('Удалить этот чат?')) { await DEL('/api/chats/' + chat.id); location.hash = '#/chat'; } }
    else if (a === 'send') await send();
    else if (a === 'stop') await POST(`/api/chats/${chat.id}/stop`);
  });
  (async () => {
    [kbs, skills, models] = await Promise.all([GET('/api/kbs'), GET('/api/skills'), installed()]); await loadList();
    if (!cid && chats.length) { location.hash = '#/chat/' + chats[0].id; return; }
    if (cid) { const r = await GET('/api/chats/' + cid); chat = r.chat; msgs = r.messages; busy = r.busy; }
    paintMain(); $('#ci') && $('#ci').focus();
  })().catch((e) => toast(e.message, true));
  return { update: loadList };
};

// ---------- базы знаний ----------
EXTRA.kb = (kid) => {
  main.innerHTML = `<h1>Базы знаний</h1><p class="sub">Загрузите документы, и модель будет опираться на них в чате и в заданиях проекта. Поиск идёт по смыслу, если выбрана модель эмбеддингов, иначе по словам.</p><div class="two" style="grid-template-columns:280px 1fr"><div><form class="panel" id="kf"><label for="kn" style="margin-top:0">Новая база</label><input id="kn" required maxlength="80" placeholder="Например: Правила компании"><button class="primary" style="margin-top:10px" type="submit">Создать</button></form><div id="kl">${skel(3)}</div></div><div id="kd"></div></div>`;
  $('#kf').onsubmit = guard(async (e) => { e.preventDefault(); const r = await POST('/api/kbs', { name: val('kn') }); location.hash = '#/kb/' + r.id; });
  const list = guard(async () => { const ks = await GET('/api/kbs'); $('#kl').innerHTML = ks.length ? ks.map((k) => `<a class="panel hov" style="display:block;text-decoration:none;color:var(--text);${k.id == kid ? 'border-color:var(--accent)' : ''}" href="#/kb/${k.id}"><b>${esc(k.name)}</b><div class="muted">${k.docs} док., ${k.chunks} фрагм.${k.embedded ? `, с эмбеддингами ${k.embedded}` : ''}</div></a>`).join('') : '<p class="muted">Баз пока нет</p>'; });
  const detail = guard(async () => {
    if (!kid) { $('#kd').innerHTML = '<div class="panel muted">Создайте базу или выберите существующую слева.</div>'; return; }
    const r = await GET('/api/kbs/' + kid), emb = S.settings.embed_model;
    $('#kd').innerHTML = `<div class="row"><h2 class="grow" style="margin:0">${esc(r.kb.name)}</h2><button class="small danger" data-a="kdel">Удалить базу</button></div>
      <div class="two" style="margin-top:12px"><div class="panel"><h2 style="margin-top:0">Загрузить файлы</h2><input type="file" id="kfile" multiple aria-label="Файлы"><p class="hint">Текстовые форматы: txt, md, csv, json, html, код. PDF и Word сохраните как текст.</p>
        <label for="kpath">Или папка целиком</label><div class="row"><input id="kpath" class="grow" placeholder="E:\\docs\\manual"><button data-a="kfolder">Загрузить папку</button></div></div>
      <div class="panel"><h2 style="margin-top:0">Вставить текст</h2><label for="kt1" style="margin-top:0">Название</label><input id="kt1"><label for="kt2">Текст</label><textarea id="kt2" style="min-height:70px"></textarea><button style="margin-top:8px" data-a="ktext">Добавить</button></div></div>
      <div class="panel"><div class="row"><b class="grow">Проверка поиска</b><input id="kq" style="width:260px" placeholder="Задайте вопрос по документам"><button data-a="ksearch">Найти</button></div><div id="kres"></div></div>
      <div class="panel"><b>Эмбеддинги (поиск по смыслу)</b><p class="hint">${emb ? `Модель: ${esc(emb)}.` : 'Модель не выбрана: сейчас поиск по словам. Скачайте nomic-embed-text в «Модели и железо» и выберите её в «Настройки → База знаний».'}</p>${emb ? '<button data-a="kembed">Построить для всех фрагментов</button>' : ''}</div>
      <h2>Документы</h2>${r.docs.length ? '<table><thead><tr><th>Файл</th><th class="num">Символов</th><th class="num">Фрагментов</th><th></th></tr></thead><tbody>' + r.docs.map((d) => `<tr><td>${esc(d.name)}</td><td class="num">${d.size}</td><td class="num">${d.chunks}</td><td class="num"><button class="small danger" data-a="ddel" data-id="${d.id}">Удалить</button></td></tr>`).join('') + '</tbody></table>' : '<div class="empty">Документов нет.</div>'}`;
    $('#kfile').onchange = guard(async (e) => {
      let n = 0; for (const f of e.target.files) { if (!TEXT_EXT.test(f.name)) { toast('Пропущен (не текст): ' + f.name, true); continue; } await POST(`/api/kbs/${kid}/docs`, { name: f.name, text: await f.text() }); n++; }
      if (n) toast('Добавлено файлов: ' + n); detail(); list();
    });
  });
  on(main, async (a, b) => {
    if (a === 'kdel') { if (confirm('Удалить базу вместе с документами?')) { await DEL('/api/kbs/' + kid); location.hash = '#/kb'; } }
    else if (a === 'ddel') { await DEL('/api/kb-docs/' + b.dataset.id); detail(); list(); }
    else if (a === 'ktext') { await POST(`/api/kbs/${kid}/docs`, { name: val('kt1') || 'Заметка', text: val('kt2') }); toast('Добавлено'); detail(); list(); }
    else if (a === 'kfolder') { const r = await POST(`/api/kbs/${kid}/import-folder`, { path: val('kpath') }); toast(`Добавлено: ${r.added}, пропущено: ${r.skipped}`); detail(); list(); }
    else if (a === 'ksearch') { const r = await POST(`/api/kbs/${kid}/search`, { q: val('kq') }); $('#kres').innerHTML = r.length ? r.map((h) => `<div class="ev"><div class="k">${esc(h.doc)}${h.score != null ? ' · ' + h.score : ''}</div><pre>${esc(h.text.slice(0, 500))}</pre></div>`).join('') : '<div class="empty">Ничего не найдено.</div>'; }
    else if (a === 'kembed') { toast('Строю эмбеддинги, подождите…'); const r = await POST(`/api/kbs/${kid}/embed`); toast('Готово, фрагментов: ' + r.embedded); list(); }
  });
  list(); detail();
  return { update: list };
};

// ---------- навыки ----------
EXTRA.skills = () => {
  const SC = { chat: 'Только чат', code: 'Только код', both: 'Чат и код' };
  main.innerHTML = `<h1>Навыки</h1><p class="sub">Навык — готовая инструкция для модели. В чате его выбирают вручную. Включённые навыки для кода добавляются в каждое задание автоматически.</p><div id="sk">${skel(3)}</div><details class="panel" id="sform"><summary><b>Создать или изменить навык</b></summary><form id="sf"><input type="hidden" id="sid"><label for="sn">Название</label><input id="sn" required maxlength="80"><label for="sd">Описание (для себя)</label><input id="sd"><label for="si">Инструкции для модели</label><textarea id="si" required placeholder="Например: Отвечай как строгий редактор. Сначала замечания, потом исправленный текст."></textarea><div class="row"><div class="field"><label for="ss">Где работает</label><select id="ss">${Object.entries(SC).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div><div class="field"><label for="sx">Включён</label><select id="sx"><option value="1">Да</option><option value="0">Нет</option></select></div></div><div class="row" style="margin-top:10px"><button class="primary" type="submit">Сохранить</button><button type="button" data-a="sreset">Очистить форму</button></div></form></details>`;
  let skills = [];
  const load = guard(async () => {
    skills = await GET('/api/skills');
    $('#sk').innerHTML = skills.length ? skills.map((k) => `<div class="panel"><div class="row"><b class="grow">${esc(k.name)}</b><span class="tag">${SC[k.scope]}</span><label class="sw" title="Включён"><input type="checkbox" data-a="stoggle" data-id="${k.id}" ${k.enabled ? 'checked' : ''} aria-label="Включить навык ${esc(k.name)}"><i></i></label></div><div class="muted">${esc(k.description)}</div><details style="margin-top:6px"><summary class="muted" style="cursor:pointer">Инструкции</summary><pre style="margin-top:6px">${esc(k.instructions)}</pre></details><div style="margin-top:8px"><button class="small" data-a="sedit" data-id="${k.id}">Изменить</button> <button class="small danger" data-a="sdel" data-id="${k.id}">Удалить</button></div></div>`).join('') : '<div class="empty">Навыков нет.</div>';
  });
  $('#sf').onsubmit = guard(async (e) => {
    e.preventDefault(); const b = { name: val('sn'), description: val('sd'), instructions: val('si'), scope: val('ss'), enabled: val('sx') === '1' };
    if (val('sid')) await PUT('/api/skills/' + val('sid'), b); else await POST('/api/skills', b);
    $('#sf').reset(); $('#sid').value = ''; $('#sform').open = false; toast('Навык сохранён'); load();
  });
  on(main, async (a, b) => {
    if (a === 'stoggle') { await POST(`/api/skills/${b.dataset.id}/toggle`); }
    else if (a === 'sdel') { if (confirm('Удалить навык?')) { await DEL('/api/skills/' + b.dataset.id); load(); } }
    else if (a === 'sedit') { const k = skills.find((x) => x.id == b.dataset.id); $('#sid').value = k.id; $('#sn').value = k.name; $('#sd').value = k.description; $('#si').value = k.instructions; $('#ss').value = k.scope; $('#sx').value = k.enabled ? '1' : '0'; $('#sform').open = true; $('#sn').focus(); }
    else if (a === 'sreset') { $('#sf').reset(); $('#sid').value = ''; }
  });
  load();
  return { update: load };
};

// ---------- модели и железо ----------
views.models = () => {
  main.innerHTML = `<h1>Модели и железо</h1><p class="sub">Приложение определяет ваше железо и подгоняет под него контекст и лимиты. Ваши ручные настройки не пропадают: перед автоподбором они сохраняются в профиль.</p><div id="mm">${skel(6)}</div>`;
  let D = null;
  const fitTag = (f) => `<span class="fit ${f.level}" title="Нужно ≈ ${f.needGb} ГБ, доступно в видеопамяти ≈ ${f.gpuGb} ГБ">${f.text}</span>`;
  const load = guard(async () => {
    D = await GET('/api/hw'); const h = D.hw, s = S.settings, prof = D.profiles;
    $('#mm').innerHTML = `${D.ok ? '' : `<div class="panel" style="border-color:var(--bad)">${esc(D.error)}<p class="muted">Запустите Ollama и обновите страницу.</p></div>`}
      <div class="two"><div class="panel"><h2 style="margin-top:0">Ваше железо</h2><dl class="kv"><dt>Процессор</dt><dd>${esc(h.cpu)} (${h.cores} потоков)</dd><dt>Оперативная память</dt><dd>${h.ramGb} ГБ (свободно ${h.freeRamGb} ГБ)</dd><dt>Видеокарта</dt><dd>${h.gpu ? esc(h.gpu.name) + ', ' + h.gpu.vramGb + ' ГБ видеопамяти' : 'NVIDIA не найдена: модель будет работать на процессоре'}</dd></dl>
        <p class="hint">Если всё помещается в видеопамять, ответы быстрые. Если нет, часть уходит в оперативную память и скорость падает.</p></div>
      <div class="panel"><h2 style="margin-top:0">Профили настроек</h2><p class="hint" style="margin-top:0">Профиль хранит модель, контекст, лимит ответа, температуру и размышление. Сохраните свои настройки, чтобы вернуться к ним в один клик.</p>
        <div class="row"><input id="pn" class="grow" placeholder="Название, например: Мой для кода" aria-label="Название профиля"><button class="primary" data-a="psave">Сохранить текущие</button></div>
        ${prof.length ? '<table style="margin-top:8px"><tbody>' + prof.map((p) => `<tr><td>${esc(p.name)}<div class="muted">${esc(p.data.model)} · контекст ${esc(p.data.num_ctx)} · ответ ${esc(p.data.num_predict)}${p.auto ? ' · создан автоматически' : ''}</div></td><td class="num"><button class="small" data-a="papply" data-id="${p.id}">Применить</button> <button class="small danger" data-a="pdel" data-id="${p.id}">Удалить</button></td></tr>`).join('') + '</tbody></table>' : '<p class="muted">Профилей пока нет.</p>'}</div></div>
      ${D.models.length ? `<div class="panel"><h2 style="margin-top:0">Ручная подгонка</h2><div class="row"><div class="field"><label for="hm" style="margin-top:0">Модель</label><select id="hm">${D.models.map((m) => `<option value="${esc(m.name)}" ${m.name === D.active ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="hc" style="margin-top:0">Контекст, токенов</label><input id="hc" type="number" min="2048" step="1024" value="${esc(s.num_ctx)}"></div><div class="field"><label for="hp" style="margin-top:0">Максимум в ответе</label><input id="hp" type="number" min="256" step="256" value="${esc(s.num_predict)}"></div><div class="field"><label for="ht" style="margin-top:0">Температура</label><input id="ht" type="number" min="0" max="1.5" step="0.1" value="${esc(s.temperature)}"></div></div>
        <div class="row" style="margin-top:10px"><span id="hest" class="grow muted">Оценка памяти…</span><button data-a="pmanual">Применить вручную</button></div><p class="hint">Контекст — «память» одного разговора. Не хватает контекста: ответ обрывается. Не хватает видеопамяти: модель замедляется.</p></div>` : ''}
      <h2>Установленные модели</h2>${D.models.length ? `<table><thead><tr><th>Модель</th><th>Параметры</th><th class="num">Размер</th><th>При текущем контексте</th><th>Рекомендуемый контекст</th><th></th></tr></thead><tbody>` + D.models.map((m) => `<tr><td>${esc(m.name)}${m.name === D.active ? ' <span class="tag done">активная</span>' : ''}</td><td>${esc(m.params || '')} ${esc(m.quant || '')}</td><td class="num">${gb(m.size)}</td><td>${fitTag(m.now)}</td><td>${m.rec.num_ctx}${m.rec.warn ? `<div class="hint">${esc(m.rec.warn)}</div>` : ''}</td><td class="num"><button class="small" data-a="auto" data-n="${esc(m.name)}">Подобрать и выбрать</button> ${m.name === D.active ? '' : `<button class="small" data-a="msel2" data-n="${esc(m.name)}">Выбрать</button> <button class="small danger" data-a="mdel2" data-n="${esc(m.name)}">Удалить</button>`}</td></tr>`).join('') + '</tbody></table><div style="margin-top:10px"><button data-a="unload">Выгрузить модель из памяти</button></div>' : (D.ok ? '<div class="empty">Моделей нет. Скачайте подходящую ниже.</div>' : '')}
      <h2>Что подойдёт вашему железу</h2><table><thead><tr><th>Модель</th><th>Назначение</th><th class="num">Размер</th><th>Как пойдёт</th><th></th></tr></thead><tbody>${D.catalog.map((c) => `<tr><td>${esc(c.name)}<div class="muted">${esc(c.note)}</div></td><td>${{ chat: 'Чат', code: 'Код', embed: 'База знаний' }[c.kind]}</td><td class="num">≈ ${c.sizeGb} ГБ</td><td><span class="fit ${c.level}">${{ gpu: 'Быстро, на видеокарте', split: 'Медленнее, часть в RAM', no: 'Не потянет' }[c.level]}</span></td><td class="num">${c.level === 'no' ? '' : `<button class="small" data-a="pull" data-n="${esc(c.name)}">Скачать</button>`}</td></tr>`).join('')}</tbody></table>
      <p class="hint">Размеры ориентировочные, точный размер смотрите на ollama.com/library. Загрузка занимает место на диске.</p>
      <form class="panel" id="fpull"><label for="mn" style="margin-top:0">Другая модель из библиотеки Ollama</label><div class="row"><input id="mn" class="grow" required placeholder="например qwen3.5:9b"><button type="submit">Скачать</button></div><div id="pull" class="muted" style="margin-top:8px"></div></form>`;
    $('#fpull').onsubmit = guard(async (e) => { e.preventDefault(); await POST('/api/models/pull', { name: val('mn') }); $('#pull').textContent = 'Загрузка началась…'; });
    if ($('#hm')) { const est = guard(async () => { const f = await POST('/api/hw/estimate', { name: val('hm'), ctx: val('hc') }); $('#hest').innerHTML = `${fitTag(f)} <span class="muted">Нужно ≈ ${f.needGb} ГБ, в видеопамяти доступно ≈ ${f.gpuGb} ГБ</span>`; }); $('#hm').onchange = $('#hc').oninput = est; est(); }
  });
  on(main, async (a, b) => {
    const n = b.dataset.n;
    if (a === 'psave') { await POST('/api/profiles', { name: val('pn') }); toast('Профиль сохранён'); }
    else if (a === 'papply') { if (confirm('Применить профиль? Текущие настройки сохранятся отдельным профилем.')) { await POST(`/api/profiles/${b.dataset.id}/apply`); toast('Профиль применён'); await loadState(); } }
    else if (a === 'pdel') { await DEL('/api/profiles/' + b.dataset.id); }
    else if (a === 'auto') { const r = await POST('/api/hw/autotune', { name: n }); toast(`Выбрана ${n}, контекст ${r.num_ctx}. Прежние настройки сохранены в профиль.`); await loadState(); }
    else if (a === 'pmanual') { await PUT('/api/settings', { model: val('hm'), num_ctx: val('hc'), num_predict: val('hp'), temperature: val('ht') }); toast('Применено'); await loadState(); }
    else if (a === 'msel2') { await POST('/api/models/select', { name: n }); toast('Активная модель: ' + n); await loadState(); }
    else if (a === 'mdel2') { if (confirm(`Удалить модель ${n} с диска? Её придётся скачивать заново.`)) { await POST('/api/models/delete', { name: n, confirm: true }); toast('Удалено'); } }
    else if (a === 'unload') { await POST('/api/models/unload'); toast('Модель выгружена'); }
    else if (a === 'pull') { await POST('/api/models/pull', { name: n }); toast('Загрузка началась: ' + n); }
    load();
  });
  load();
  return { update: load };
};

// ---------- настройки ----------
views.settings = () => {
  main.innerHTML = skel(6);
  installed().then((m) => renderSettings(m)).catch(() => renderSettings([]));
  return {};
};
const renderSettings = (inst) => {
  const s = S.settings, d = S.defaults || {};
  const pol = [['allow', 'Разрешено'], ['ask', 'Спрашивать'], ['deny', 'Запрещено']].map(([k, v]) => k + ':' + v);
  const SEC = [
    ['Ответы модели', 'Общие параметры генерации для чата и кода.', [
      ['model', 'Активная модель', inst.length ? 'Список — модели, уже установленные в Ollama.' : 'Ollama не отвечает или моделей нет: скачайте модель на вкладке «Модели и железо».', 'models:'],
      ['num_ctx', 'Контекст, токенов', 'Сколько текста модель «держит в голове». Больше: длиннее разговор, но нужно больше памяти. Подбирается на странице «Модели и железо».', 'number'],
      ['num_predict', 'Максимум токенов в одном ответе', 'Если ответы обрываются, увеличьте. Должен быть заметно меньше контекста.', 'number'],
      ['auto_continue', 'Дописывать оборванный ответ, раз', 'Когда ответ упёрся в лимит, приложение просит модель продолжить само. 0 отключает.', 'number'],
      ['temperature', 'Температура', '0 — строго и предсказуемо, выше — свободнее. Для кода лучше 0.1–0.3.', 'number'],
      ['think', 'Размышление модели', 'Модель сначала думает, потом отвечает: качество выше, но медленнее и расходует контекст. На слабом железе держите выключенным.', ['off:Выключено', 'low:Коротко', 'medium:Средне', 'high:Долго']]]],
    ['Чат', 'Режим обычного разговора.', [
      ['chat_system', 'Общая инструкция чата', 'Задаёт тон и правила для всех чатов. Навык поверх неё выбирается в самом чате.', 'textarea'],
      ['chat_model', 'Модель для чата', 'Если не выбрана, берётся активная модель.', 'models:Как активная', true]]],
    ['База знаний', 'Поиск по загруженным документам.', [
      ['embed_model', 'Модель эмбеддингов', 'Включает поиск по смыслу. Скачайте nomic-embed-text на вкладке «Модели и железо» и выберите её здесь.', 'models:Не выбрана (поиск по словам)'],
      ['kb_topk', 'Фрагментов в контекст', 'Сколько найденных кусков документов подмешивать модели.', 'number', true],
      ['kb_chunk', 'Размер фрагмента, символов', 'Меньше: точнее поиск, больше: больше смысла в куске. Влияет на новые документы.', 'number', true]]],
    ['Права агента (режим «Код»)', 'Что модели можно делать в проектах. Секреты и опасные команды всегда спрашивают подтверждение, запись в .git запрещена.', [
      ['perm_fs_write', 'Запись файлов в папке проекта', '', pol], ['perm_fs_outside', 'Доступ к файлам вне проекта', '', pol], ['perm_run', 'Запуск команд PowerShell', '', pol]]],
    ['Ресурсы и лимиты', 'При нарушении порога новые задачи не стартуют, а идущая ждёт.', [
      ['min_free_ram_gb', 'Минимум свободной RAM, ГБ', '', 'number', true], ['max_gpu_temp', 'Максимум температуры GPU, °C', '', 'number', true],
      ['min_free_disk_gb', 'Минимум свободного места, ГБ', '', 'number', true], ['max_steps', 'Максимум шагов агента на задачу', 'Защита от бесконечного цикла.', 'number', true],
      ['projects_dir', 'Папка для новых проектов', '', 'text', true]]],
  ];
  const field = ([k, label, hint, type, adv]) => {
    const v = esc(s[k] ?? ''); let inp;
    if (typeof type === 'string' && type.startsWith('models:')) { const none = type.slice(7), list = [...new Set([...inst, ...(s[k] ? [s[k]] : [])])]; inp = `<select data-k="${k}" id="f_${k}">${none ? `<option value="">${none}</option>` : ''}${list.map((m) => `<option ${m === s[k] ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`; }
    else if (Array.isArray(type)) inp = `<select data-k="${k}" id="f_${k}">${type.map((o) => { const [ov, ol] = o.split(':'); return `<option value="${ov}" ${ov === s[k] ? 'selected' : ''}>${ol}</option>`; }).join('')}</select>`;
    else if (type === 'textarea') inp = `<textarea data-k="${k}" id="f_${k}">${v}</textarea>`;
    else inp = `<input data-k="${k}" id="f_${k}" type="${type}" value="${v}">`;
    return `<div class="${adv ? 'adv' : ''}"><label for="f_${k}">${label}</label>${inp}${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  };
  main.innerHTML = `<h1>Общие настройки и права</h1><p class="sub">Основное сверху в каждом разделе. Редкие параметры спрятаны под переключателем.</p>
    <div class="row" style="margin-bottom:12px"><label class="sw"><input type="checkbox" id="adv" ${localStorage.getItem('lad-adv') === '1' ? 'checked' : ''} aria-label="Показать расширенные"><i></i></label><span>Показать расширенные параметры</span></div>
    <form id="fs">${SEC.map(([t, desc, fs], i) => `<div class="panel"><div class="row"><h2 class="grow" style="margin:0">${t}</h2><button type="button" class="small" data-a="reset" data-i="${i}">Сбросить раздел</button></div><p class="hint" style="margin-top:2px">${desc}</p>${fs.map(field).join('')}</div>`).join('')}<button class="primary" type="submit">Сохранить всё</button></form>
    <h2>Данные</h2><div class="panel"><p class="muted">База и резервные копии: ${esc(S.dataDir)}</p><div class="row"><button data-act="backup">Сделать резервную копию базы</button><button class="danger" data-act="quit">Закрыть приложение полностью</button></div><p class="hint">Копия содержит записи приложения (проекты, задачи, память, чаты, базы знаний). Файлы проектов в неё не входят: для них есть git-контрольные точки.</p></div>`;
  const showAdv = () => main.querySelectorAll('.adv').forEach((e) => { e.hidden = !$('#adv').checked; });
  $('#adv').onchange = () => { localStorage.setItem('lad-adv', $('#adv').checked ? '1' : '0'); showAdv(); }; showAdv();
  $('#fs').onsubmit = guard(async (e) => { e.preventDefault(); const b = {}; main.querySelectorAll('[data-k]').forEach((x) => { b[x.dataset.k] = x.value; }); await PUT('/api/settings', b); toast('Сохранено'); await loadState(); });
  on(main, async (a, b) => { if (a === 'reset') { for (const f of SEC[+b.dataset.i][2]) { const el = $('#f_' + f[0]); if (el && f[0] in d) el.value = d[f[0]]; } toast('Значения сброшены в форме. Нажмите «Сохранить всё», чтобы применить.'); } });
  return {};
};
