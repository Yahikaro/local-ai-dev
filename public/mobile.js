'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATUS = { draft: 'Черновик', queued: 'В очереди', running: 'Выполняется', waiting: 'Ждёт вас', paused: 'Пауза', done: 'Готово', failed: 'Ошибка', cancelled: 'Отменена' };
const THEMES = [
  ['dark', 'Графит (стандартная)'], ['light', 'Бумага'], ['cyber-dark', 'Cyber, тёмная'], ['cyber-light', 'Cyber, светлая'],
  ['plant', 'Plant'], ['helios', 'Helios'], ['retro-dark', 'Retro, тёмная'], ['retro-light', 'Retro, светлая'],
];

const mdInline = (x) => esc(x).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
const md = (t) => String(t || '').split('```').map((p, i) => i % 2 ? `<pre>${esc(p.replace(/^[\w+-]*\n/, ''))}</pre>` : p.split(/\n{2,}/).filter((b) => b.trim()).map((b) => `<p>${mdInline(b).replace(/\n/g, '<br>')}</p>`).join('')).join('');

function toast(msg, err) {
  const d = document.createElement('div');
  d.textContent = msg; if (err) d.className = 'err';
  $('#toast').appendChild(d);
  setTimeout(() => d.remove(), err ? 5500 : 3000);
}

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 401 && !url.startsWith('/api/lan/')) { showLock(); throw new Error('Требуется PIN-код'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Ошибка ' + r.status);
  return j;
}

const M = {
  tab: 'chat', state: null, chats: [], chatId: null, tempChatId: null, chat: null, msgs: [], busy: false,
  models: [], skills: [], projects: [], projectId: null, taskId: null, files: [], es: null, local: false,
};

function showLock() {
  $('#app').hidden = true; $('#lock').hidden = false;
  if (M.es) { M.es.close(); M.es = null; }
  $('#pinInput').focus();
}

async function boot() {
  try {
    const st = await api('GET', '/api/lan/status');
    M.local = !!st.local;
    if (!st.authed) return showLock();
    $('#lock').hidden = true; $('#app').hidden = false;
    await syncBase();
    connectEvents();
    render();
  } catch (e) { toast(e.message, true); }
}

$('#pinForm').onsubmit = async (e) => {
  e.preventDefault();
  $('#pinErr').hidden = true;
  try {
    await api('POST', '/api/lan/auth', { pin: $('#pinInput').value.trim() });
    $('#pinInput').value = '';
    await boot();
  } catch (er) {
    $('#pinErr').textContent = er.message;
    $('#pinErr').hidden = false;
  }
};

async function syncBase() {
  const [st, chats, models, skills, projects, status] = await Promise.all([
    api('GET', '/api/state'), api('GET', '/api/chats'), api('GET', '/api/models'),
    api('GET', '/api/skills'), api('GET', '/api/projects'), api('GET', '/api/status').catch(() => ({ up: false })),
  ]);
  M.state = st; M.chats = chats; M.models = (models.models || []).map((x) => x.name);
  M.skills = skills; M.projects = projects;
  if (!M.projectId && projects.length) M.projectId = projects[0].id;
  const reg = chats.filter((c) => !c.ephemeral);
  const eph = chats.find((c) => c.ephemeral);
  if (!M.chatId && reg.length) M.chatId = reg[0].id;
  if (!M.tempChatId && eph) M.tempChatId = eph.id;
  $('#dot').className = 'dot ' + (!status.up ? 'bad' : status.has ? 'ok' : 'warn');
  paintApprovals();
}

function paintApprovals() {
  const list = M.state?.approvals || [];
  $('#approvals').innerHTML = list.map((a) => `<div class="appr-card">
    <div class="muted">Задача «${esc(a.task_title)}» ${a.kind === 'question' ? 'задаёт вопрос' : 'просит разрешение'}</div>
    <pre>${esc(a.detail)}</pre>
    <div class="row">
      ${a.kind === 'question' ? `<input class="grow" id="ans_${a.id}" placeholder="Ваш ответ">` : ''}
      <button class="small primary" data-appr="${a.id}" data-d="yes">${a.kind === 'question' ? 'Ответить' : 'Разрешить'}</button>
      <button class="small danger" data-appr="${a.id}" data-d="no">Отклонить</button>
    </div>
  </div>`).join('');
}

$('#approvals').onclick = async (e) => {
  const b = e.target.closest('[data-appr]'); if (!b) return;
  const id = b.dataset.appr, inp = $('#ans_' + id);
  try {
    await api('POST', '/api/approvals/' + id, { decision: b.dataset.d, answer: inp ? inp.value : '' });
    await syncBase();
  } catch (er) { toast(er.message, true); }
};

function connectEvents() {
  if (M.es) M.es.close();
  const es = new EventSource('/api/events');
  M.es = es;
  es.onmessage = async (ev) => {
    const e = JSON.parse(ev.data);
    const activeCid = M.tab === 'temp' ? M.tempChatId : M.chatId;
    if (e.type === 'chat' && e.chat_id === activeCid && (M.tab === 'chat' || M.tab === 'temp')) {
      if (e.done) { await loadChat(activeCid); await syncBase(); }
      else {
        const last = $('#msgs')?.lastElementChild;
        if (last && M.busy) { last.innerHTML = `<div class="who">Модель</div>${md(e.text)}`; $('#msgs').scrollTop = $('#msgs').scrollHeight; }
      }
      return;
    }
    if (e.type === 'delta' && M.tab === 'code' && M.taskId == e.task_id && $('#liveBox')) {
      $('#liveBox').textContent = e.text; return;
    }
    if (e.type === 'task_event' && M.tab === 'code' && M.taskId == e.task_id) {
      renderTaskDetail(M.taskId); return;
    }
    await syncBase().catch(() => {});
    if ((M.tab === 'chat' || M.tab === 'temp') && activeCid && e.what === 'chats') loadChat(activeCid);
    if (M.tab === 'code' && !M.taskId && e.what === 'tasks') renderCodeList();
  };
}

async function ensureActiveChat(isTemp) {
  let id = isTemp ? M.tempChatId : M.chatId;
  if (id && M.chats.some((c) => c.id === id)) return id;
  if (!isTemp) {
    const first = M.chats.find((c) => !c.ephemeral);
    if (first) { M.chatId = first.id; return first.id; }
  }
  const r = await api('POST', '/api/chats', { ephemeral: isTemp });
  await syncBase();
  if (isTemp) M.tempChatId = r.id; else M.chatId = r.id;
  return r.id;
}

async function loadChat(id) {
  const r = await api('GET', '/api/chats/' + id);
  M.chat = r.chat; M.msgs = r.messages; M.busy = r.busy;
  $('#topTitle').textContent = r.chat.ephemeral ? 'Временный чат' : r.chat.title;
  paintMessages();
}

function paintMessages() {
  const box = $('#msgs'); if (!box) return;
  box.innerHTML = M.msgs.length ? M.msgs.map((m) => {
    let meta = {}; try { meta = JSON.parse(m.meta || '{}'); } catch {}
    const sub = m.role === 'assistant' && meta.model ? ` · ${meta.model}${meta.tps ? ' · ' + meta.tps + ' ток/с' : ''}` : '';
    const chips = meta.files?.length ? `<div class="chips" style="margin-top:6px">${meta.files.map((f) => `<span class="chip">${esc(f)}</span>`).join('')}</div>` : '';
    return `<div class="msg ${m.role}"><div class="who">${m.role === 'user' ? 'Вы' : 'Модель'}${esc(sub)}</div>${md(m.content)}${chips}</div>`;
  }).join('') : '<p class="muted" style="text-align:center;margin-top:40px">Напишите сообщение или прикрепите фото.</p>';
  box.scrollTop = box.scrollHeight;
  const sb = $('#sendBtn');
  if (sb) { sb.textContent = M.busy ? 'Стоп' : 'Отпр.'; sb.classList.toggle('danger', M.busy); sb.classList.toggle('primary', !M.busy); }
}

const toB64 = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(new Error('Ошибка чтения файла')); r.readAsDataURL(f); });

async function renderChatScreen(isTemp) {
  $('#btnDrawer').hidden = isTemp;
  M.files = [];
  const id = await ensureActiveChat(isTemp);
  const c = (await api('GET', '/api/chats/' + id)).chat;
  $('#view').innerHTML = `
    ${isTemp ? `<div class="temp-banner"><span>Временный чат · удалится при очистке</span><button type="button" class="small danger" id="wipeTemp">Стереть</button></div>` : ''}
    <div class="chat-bar">
      <select id="selModel" aria-label="Модель"><option value="">По умолч. (${esc(M.state.settings.chat_model || M.state.settings.model)})</option>${M.models.map((m) => `<option ${m === c.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>
      <select id="selSkill" aria-label="Навык"><option value="">Без навыка</option>${M.skills.filter((s) => s.scope !== 'code').map((s) => `<option value="${s.id}" ${s.id == c.skill_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
    </div>
    <div id="msgs" class="msgs"></div>
    <form id="chatForm" class="composer">
      <div id="chips" class="chips"></div>
      <div class="comp-row">
        <label class="clip-btn" title="Фото или файл"><input id="fileInp" type="file" multiple hidden>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5 12.6 20a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6L15 7.4"/></svg>
        </label>
        <textarea id="msgInp" rows="1" placeholder="Сообщение…"></textarea>
        <button type="submit" id="sendBtn" class="primary">Отпр.</button>
      </div>
    </form>`;
  await loadChat(id);

  $('#selModel').onchange = async () => { await api('PUT', '/api/chats/' + id, { model: $('#selModel').value }); };
  $('#selSkill').onchange = async () => { await api('PUT', '/api/chats/' + id, { skill_id: $('#selSkill').value }); };
  if ($('#wipeTemp')) $('#wipeTemp').onclick = async () => {
    await api('DELETE', '/api/chats/' + id);
    M.tempChatId = null; await syncBase(); render();
    toast('Временный чат стёрт');
  };

  const paintChips = () => {
    $('#chips').innerHTML = M.files.map((n, i) => `<span class="chip">${esc(n)}<button type="button" data-rm="${i}">×</button></span>`).join('');
  };
  $('#chips').onclick = async (e) => {
    const b = e.target.closest('[data-rm]'); if (!b) return;
    const name = M.files.splice(+b.dataset.rm, 1)[0];
    await api('DELETE', `/api/chats/${id}/attach/${encodeURIComponent(name)}`).catch(() => {});
    paintChips();
  };
  $('#fileInp').onchange = async (e) => {
    for (const f of e.target.files) {
      if (f.size > 8 * 1048576) { toast('Файл больше 8 МБ', true); continue; }
      try {
        const r = await api('POST', `/api/chats/${id}/attach`, { name: f.name || 'photo.jpg', data: await toB64(f) });
        M.files.push(r.name); paintChips();
      } catch (er) { toast(er.message, true); }
    }
    e.target.value = '';
  };

  $('#chatForm').onsubmit = async (e) => {
    e.preventDefault();
    if (M.busy) { await api('POST', `/api/chats/${id}/stop`); return; }
    const text = $('#msgInp').value.trim(), files = [...M.files];
    if (!text && !files.length) return;
    $('#msgInp').value = ''; M.files = []; paintChips();
    M.msgs.push({ role: 'user', content: text || '(см. вложения)', meta: JSON.stringify({ files }) });
    M.msgs.push({ role: 'assistant', content: '…' });
    M.busy = true; paintMessages();
    try { await api('POST', `/api/chats/${id}/send`, { text, files }); }
    catch (er) { M.busy = false; toast(er.message, true); await loadChat(id); }
  };
}

async function renderCodeList() {
  $('#btnDrawer').hidden = true;
  $('#topTitle').textContent = 'Код и задачи';
  if (M.taskId) return renderTaskDetail(M.taskId);
  const tasks = await api('GET', '/api/tasks' + (M.projectId ? '?project=' + M.projectId : ''));
  const paused = M.state.settings.queue_paused === '1';
  $('#view').innerHTML = `<div class="scroll-pane">
    <div class="card">
      <div class="row" style="margin-bottom:8px">
        <select id="projSel" class="grow" aria-label="Проект">${M.projects.length ? M.projects.map((p) => `<option value="${p.id}" ${p.id == M.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('') : '<option value="">Проектов пока нет</option>'}</select>
        <button type="button" class="small" id="qToggle">${paused ? 'Запустить очередь' : 'Пауза очереди'}</button>
      </div>
      ${M.projects.length ? `<details><summary style="cursor:pointer;font-weight:600;color:var(--accent)">+ Новое задание модели</summary>
        <form id="taskForm" style="margin-top:8px">
          <textarea id="tPrompt" rows="4" placeholder="Что нужно сделать в проекте…" required></textarea>
          <input id="tCrit" style="margin-top:6px" placeholder="Критерий готовности (необязательно)">
          <div id="tChips" class="chips" style="margin-top:6px"></div>
          <div class="row" style="margin-top:8px">
            <label class="clip-btn" style="width:auto;padding:0 12px;font-size:13px"><input id="tFile" type="file" multiple hidden>+ Фото/референс</label>
            <button type="submit" class="primary grow">Поставить в очередь</button>
          </div>
        </form></details>` : '<p class="muted">Создайте проект в приложении на компьютере.</p>'}
    </div>
    <h2>Задания</h2>
    ${tasks.length ? tasks.slice(0, 30).map((t) => `<div class="list-item" data-tid="${t.id}">
      <div class="grow"><b>#${t.id} ${esc(t.title)}</b><div class="muted">${esc(t.project || '')}${t.error && t.status !== 'done' ? ' · ' + esc(t.error).slice(0, 80) : ''}</div></div>
      <span class="tag ${t.status}">${STATUS[t.status] || t.status}</span>
    </div>`).join('') : '<p class="muted">Заданий пока нет.</p>'}
  </div>`;

  $('#projSel').onchange = () => { M.projectId = +$('#projSel').value || null; renderCodeList(); };
  $('#qToggle').onclick = async () => { await api('POST', '/api/queue/' + (paused ? 'resume' : 'pause')); await syncBase(); renderCodeList(); };
  $('#view').querySelectorAll('[data-tid]').forEach((el) => { el.onclick = () => { M.taskId = +el.dataset.tid; renderTaskDetail(M.taskId); }; });

  if ($('#taskForm')) {
    const refs = [];
    $('#tFile').onchange = async (e) => {
      for (const f of e.target.files) {
        try {
          const r = await api('POST', `/api/projects/${M.projectId}/references`, { name: f.name || 'ref.jpg', data: await toB64(f) });
          refs.push(r.name);
          $('#tChips').innerHTML = refs.map((n) => `<span class="chip">${esc(n)}</span>`).join('');
        } catch (er) { toast(er.message, true); }
      }
      e.target.value = '';
    };
    $('#taskForm').onsubmit = async (e) => {
      e.preventDefault();
      const prompt = $('#tPrompt').value.trim(); if (!prompt) return;
      const r = await api('POST', '/api/tasks', { project_id: M.projectId, title: prompt.split('\n')[0].slice(0, 80), prompt, criteria: $('#tCrit').value.trim(), files: refs });
      toast('Задание добавлено');
      M.taskId = r.id; renderTaskDetail(r.id);
    };
  }
}

async function renderTaskDetail(id) {
  const d = await api('GET', '/api/tasks/' + id);
  const t = d.task;
  $('#topTitle').textContent = `Задача #${t.id}`;
  $('#view').innerHTML = `<div class="scroll-pane">
    <div class="row" style="margin-bottom:10px">
      <button type="button" class="small" id="backTasks">← К списку</button>
      <span class="tag ${t.status}">${STATUS[t.status] || t.status}</span>
      <span class="muted">${esc(t.model)}</span>
    </div>
    <div class="card">
      <b>${esc(t.title)}</b>
      <pre style="font:12.5px var(--mono);white-space:pre-wrap;color:var(--muted);margin:6px 0 8px">${esc(t.prompt)}</pre>
      <div class="row">
        ${['running', 'queued', 'waiting'].includes(t.status) ? `<button class="small" data-tact="pause">Пауза</button><button class="small danger" data-tact="cancel">Отмена</button>` : ''}
        ${t.status === 'paused' ? `<button class="small primary" data-tact="resume">Продолжить</button>` : ''}
        ${['failed', 'cancelled'].includes(t.status) ? `<button class="small primary" data-tact="retry">Повторить</button>` : ''}
      </div>
    </div>
    ${t.result ? `<div class="card"><h2>Итог</h2>${md(t.result)}</div>` : ''}
    ${['running', 'waiting'].includes(t.status) ? `<div class="card"><div class="muted">Модель пишет…</div><pre id="liveBox" style="font:12.5px var(--mono);white-space:pre-wrap;margin-top:4px"></pre></div>` : ''}
    <div class="card"><h2>Ход выполнения (${d.events.length})</h2>
      ${d.events.slice(-25).map((ev) => `<div style="border-top:1px solid var(--line);padding:6px 0"><span class="muted">${esc(ev.type)}</span><pre style="font:12px var(--mono);white-space:pre-wrap;margin:2px 0 0">${esc(String(ev.text).slice(0, 600))}</pre></div>`).join('')}
    </div>
    <form id="followForm" class="card">
      <label for="followInp" style="margin-top:0">Дописать уточнение (следующим шагом)</label>
      <div class="row"><input id="followInp" class="grow" placeholder="Что поправить или продолжить" required><button class="primary small" type="submit">Отправить</button></div>
    </form>
  </div>`;

  $('#backTasks').onclick = () => { M.taskId = null; renderCodeList(); };
  $('#view').querySelectorAll('[data-tact]').forEach((b) => {
    b.onclick = async () => { await api('POST', `/api/tasks/${t.id}/${b.dataset.tact}`); renderTaskDetail(t.id); };
  });
  $('#followForm').onsubmit = async (e) => {
    e.preventDefault();
    const txt = $('#followInp').value.trim(); if (!txt) return;
    const ctx = `\n\n(Продолжение задачи №${t.id} «${t.title}».${t.result ? ' Предыдущий итог: ' + String(t.result).slice(0, 1200) : ''})`;
    const r = await api('POST', '/api/tasks', { project_id: t.project_id, title: txt.slice(0, 80), prompt: txt + ctx });
    M.taskId = r.id; renderTaskDetail(r.id);
  };
}

function render() {
  document.querySelectorAll('.tabbar button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === M.tab)));
  if (M.tab === 'chat') renderChatScreen(false);
  else if (M.tab === 'temp') renderChatScreen(true);
  else renderCodeList();
}

document.querySelector('.tabbar').onclick = (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  M.tab = b.dataset.tab; M.taskId = null; render();
};

function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; }
function closeSheet() { $('#sheet').hidden = true; }
$('#sheet').onclick = (e) => { if (e.target === $('#sheet')) closeSheet(); };

$('#btnDrawer').onclick = () => {
  const reg = M.chats.filter((c) => !c.ephemeral);
  openSheet(`<h2>Чаты (синхронизированы с ПК)</h2>
    <button type="button" class="primary full" id="shNew" style="margin:0 0 12px">+ Новый чат</button>
    ${reg.map((c) => `<div class="list-item ${c.id === M.chatId ? 'on' : ''}" data-cid="${c.id}">
      <span class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.title)}</span>
      <button type="button" class="small danger" data-cdel="${c.id}">Удалить</button>
    </div>`).join('')}`);
  $('#shNew').onclick = async () => { const r = await api('POST', '/api/chats', {}); await syncBase(); M.chatId = r.id; closeSheet(); render(); };
  $('#sheetBody').querySelectorAll('[data-cid]').forEach((el) => {
    el.onclick = async (e) => {
      const del = e.target.closest('[data-cdel]');
      if (del) {
        e.stopPropagation();
        await api('DELETE', '/api/chats/' + del.dataset.cdel);
        if (M.chatId == del.dataset.cdel) M.chatId = null;
        await syncBase(); closeSheet(); render(); return;
      }
      M.chatId = +el.dataset.cid; closeSheet(); render();
    };
  });
};

$('#btnMenu').onclick = () => {
  const curTheme = document.documentElement.dataset.theme || 'dark';
  openSheet(`<h2>Оформление и сессия</h2>
    <label for="shTheme">Тема интерфейса</label>
    <select id="shTheme">${THEMES.map(([k, l]) => `<option value="${k}" ${k === curTheme ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <div class="row" style="margin-top:10px">
      <button type="button" class="small" id="shResetTheme">Сбросить тему (Графит)</button>
      ${M.local ? '' : '<button type="button" class="small danger" id="shLogout">Выйти с устройства</button>'}
    </div>`);
  const applyTheme = (t) => { document.documentElement.dataset.theme = t; localStorage.setItem('lad-theme', t); $('#shTheme').value = t; };
  $('#shTheme').onchange = () => applyTheme($('#shTheme').value);
  $('#shResetTheme').onclick = () => applyTheme('dark');
  if ($('#shLogout')) $('#shLogout').onclick = async () => { await api('POST', '/api/lan/logout'); closeSheet(); showLock(); };
};

boot();
