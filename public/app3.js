/* Модальное окно постановки задачи и чат-панель задачи */
(() => {
  window.openTaskModal = (pid) => {
    const prev = document.activeElement;
    const ov = document.createElement('div'); ov.className = 'overlay';
    ov.innerHTML = `<form class="modal" role="dialog" aria-modal="true" aria-labelledby="mh"><h2 id="mh" style="margin-top:0">Новое задание для модели</h2>
      <label for="md">Что нужно сделать</label><textarea id="md" required rows="7" placeholder="Опишите задачу так, как поставили бы её разработчику. Референсы можно вставить из буфера (Ctrl+V), перетащить или прикрепить кнопкой."></textarea>
      <label for="mc">Критерии готовности (необязательно)</label><input id="mc" placeholder="Как понять, что задача выполнена">
      <div id="matt" style="margin-top:12px"></div>
      <div class="row" style="margin-top:14px"><button class="primary" type="submit">Отправить модели</button><button type="button" id="mx">Отмена</button><span class="muted">Ctrl+Enter — отправить, Esc — закрыть</span></div></form>`;
    document.body.appendChild(ov);
    const q = (s) => ov.querySelector(s);
    const att = attachBox(q('#matt'), { uploadUrl: `/api/projects/${pid}/references`, removeUrl: `/api/projects/${pid}/references/`, pasteTarget: q('#md'), model: () => S.settings.model });
    const close = () => { document.removeEventListener('keydown', onKey, true); ov.remove(); if (prev && prev.focus) prev.focus(); };
    const form = q('form');
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); return; }
      if (e.key === 'Tab') { const f = [...form.querySelectorAll('button,input:not([hidden]),textarea,select,a[href]')].filter((x) => !x.disabled && x.offsetParent); if (!f.length) return; const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
    };
    document.addEventListener('keydown', onKey, true);
    q('#mx').onclick = close;
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
    form.onsubmit = guard(async (e) => {
      e.preventDefault(); const text = q('#md').value.trim(); if (!text) return;
      const r = await POST('/api/tasks', { project_id: +pid, files: att.names(), title: text.split('\n')[0].slice(0, 80), prompt: text, criteria: q('#mc').value.trim() });
      close(); toast('Задача отправлена модели'); location.hash = '#/task/' + r.id;
    });
    q('#md').focus();
  };

  // Панель «дописать модели» внизу страницы задачи
  const bar = document.createElement('form'); bar.id = 'composer'; bar.hidden = true;
  bar.innerHTML = `<div class="composebox"><div id="catt2"></div><textarea id="cin" rows="1" aria-label="Сообщение модели" placeholder="Дописать модели: уточнение, правка или следующий шаг"></textarea><button class="primary send" type="submit">Отправить</button></div>`;
  document.querySelector('.col').appendChild(bar);
  let att2 = null, tk = null, tid = null;
  const sync = guard(async () => {
    const m = location.hash.match(/^#\/task\/(\d+)/);
    if (!m) { bar.hidden = true; tid = null; return; }
    if (tid === m[1]) { bar.hidden = false; return; }
    tid = m[1]; const d = await GET('/api/tasks/' + tid); tk = d.task;
    const pid = tk.project_id; document.querySelector('#catt2').innerHTML = '';
    att2 = attachBox(document.querySelector('#catt2'), { uploadUrl: `/api/projects/${pid}/references`, removeUrl: `/api/projects/${pid}/references/`, pasteTarget: document.querySelector('#cin'), model: () => S.settings.model });
    bar.hidden = false;
  });
  window.addEventListener('hashchange', sync); sync();
  const cin = bar.querySelector('#cin');
  cin.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); bar.requestSubmit(); } });
  bar.onsubmit = guard(async (e) => {
    e.preventDefault(); const text = cin.value.trim(); if (!text || !tk) return;
    const d = await GET('/api/tasks/' + tid); const t = d.task;
    const ctx = `\n\n(Продолжение задачи №${t.id} «${t.title}».${t.result ? ' Итог предыдущего шага: ' + String(t.result).slice(0, 1500) : ''})`;
    const r = await POST('/api/tasks', { project_id: t.project_id, files: att2.names(), title: text.split('\n')[0].slice(0, 80), prompt: text + ctx });
    cin.value = ''; att2.clear(); tid = null; toast('Сообщение отправлено модели'); location.hash = '#/task/' + r.id;
  });
})();

// ---------- боковая панель: чаты и проекты, сворачивание ----------
(() => {
  const shell = document.querySelector('.shell');
  if (localStorage.getItem('lad-collapsed') === '1') shell.classList.add('collapsed');
  document.getElementById('collapse').onclick = () => { shell.classList.toggle('collapsed'); localStorage.setItem('lad-collapsed', shell.classList.contains('collapsed') ? '1' : '0'); };
  const sc = document.querySelector('.side-scroll');
  const setMode = (m) => { sc.dataset.mode = m; document.getElementById('pane-chat').hidden = m !== 'chat'; document.getElementById('pane-code').hidden = m !== 'code'; sc.querySelectorAll('.switch button').forEach((b) => b.setAttribute('aria-selected', b.dataset.m === m)); localStorage.setItem('lad-mode', m); };
  const modeOf = (h) => /^#\/(projects|project|task|queue|overview)/.test(h) ? 'code' : /^#\/chat/.test(h) || h === '' || h === '#/' ? 'chat' : null;
  sc.querySelectorAll('.switch button').forEach((b) => { b.onclick = () => { setMode(b.dataset.m); const h = location.hash; if (modeOf(h) !== b.dataset.m) location.hash = b.dataset.m === 'code' ? '#/projects' : '#/chat'; }; });
  setMode(modeOf(location.hash) || localStorage.getItem('lad-mode') || 'chat');
  window.addEventListener('hashchange', () => { const m = modeOf(location.hash); if (m) setMode(m); });
  document.addEventListener('toggle', (e) => { const d = e.target; if (d.classList && d.classList.contains('steps')) { window.__stepOpen = window.__stepOpen || new Set(); d.open ? window.__stepOpen.add(d.dataset.i) : window.__stepOpen.delete(d.dataset.i); } }, true);
  document.getElementById('newchat').onclick = guard(async () => { const r = await POST('/api/chats', {}); location.hash = '#/chat/' + r.id; });
  const paint = () => {
    const h = location.hash;
    document.querySelectorAll('#sc-chats a, #sc-projects a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === h || (h.startsWith('#/task/') && false)));
  };
  const load = guard(async () => {
    const [chats, projects] = await Promise.all([GET('/api/chats'), GET('/api/projects')]);
    document.getElementById('sc-chats').innerHTML = chats.slice(0, 15).map((c) => `<a href="#/chat/${c.id}" title="${esc(c.title)}">${esc(c.title)}</a>`).join('') || '<span class="muted sl-empty">Чатов пока нет</span>';
    document.getElementById('sc-projects').innerHTML = projects.map((p) => `<a href="#/project/${p.id}" title="${esc(p.name)}">${esc(p.name)}</a>`).join('') || '<span class="muted sl-empty">Проектов пока нет</span>';
    paint();
  });
  let t; const later = () => { clearTimeout(t); t = setTimeout(load, 400); };
  window.addEventListener('hashchange', () => { paint(); later(); });
  if (typeof es !== 'undefined') es.addEventListener('message', later);
  load();
  // перетаскивание файлов на поле ввода
  document.addEventListener('dragover', (e) => { if (e.target.closest && e.target.closest('.composebox')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    const box = e.target.closest && e.target.closest('.composebox'); if (!box || !e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault(); const inp = box.querySelector('input[type=file]'); if (inp) { inp.files = e.dataTransfer.files; inp.dispatchEvent(new Event('change')); }
  });
})();

// ---------- темы (из Mini Studio) и перенос темы ----------
(() => {
  const VARS = ['--bg', '--panel', '--panel2', '--line', '--text', '--muted', '--accent', '--accent-ink', '--ok', '--bad', '--warn'];
  const root = document.documentElement, sel = document.getElementById('themesel');
  const applyCustom = () => { try { const c = JSON.parse(localStorage.getItem('lad-theme-custom') || 'null'); VARS.forEach((v) => root.style.removeProperty(v)); if (c && root.dataset.theme === 'custom') for (const [k, v] of Object.entries(c.vars)) if (VARS.includes(k) && /^#[0-9a-f]{3,8}$|^rgba?\([\d\s.,%]+\)$/i.test(v)) root.style.setProperty(k, v); } catch {} };
  const set = (t) => { root.dataset.theme = t; localStorage.setItem('lad-theme', t); sel.value = t; applyCustom(); };
  if (localStorage.getItem('lad-theme-custom')) sel.querySelector('[value=custom]').hidden = false;
  sel.value = root.dataset.theme; applyCustom();
  sel.onchange = () => set(sel.value);
  window.themeDataPanel = () => {
    const host = document.getElementById('chatdata'); if (!host || host.dataset.done) return; host.dataset.done = '1';
    host.innerHTML = `<h3 class="mdh" style="margin:0 0 4px">Чаты</h3><p class="hint" style="margin-top:0">Экспорт сохраняет все чаты этого приложения в один файл. Импорт понимает этот файл, а также архивы ChatGPT и Claude (файл conversations.json из их экспорта данных).</p><div class="row" style="margin-bottom:14px"><button type="button" id="chex">Экспорт всех чатов</button><label class="btn" style="margin:0;cursor:pointer">Импорт чатов<input type="file" id="chim" accept=".json" hidden></label></div>`;
    host.querySelector('#chex').onclick = guard(async () => { const j = await GET('/api/chats-export'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(j, null, 2)], { type: 'application/json' })); a.download = 'local-ai-dev-chats.json'; a.click(); URL.revokeObjectURL(a.href); });
    host.querySelector('#chim').onchange = guard(async (e) => { const f = e.target.files[0]; if (!f) return; const r = await POST('/api/chats-import', JSON.parse(await f.text())); toast('Импортировано чатов: ' + r.chats); e.target.value = ''; });
  };
  // выпадающие меню в настройках
  const closeAll = () => document.querySelectorAll('.ddm').forEach((m) => { m.hidden = true; m.previousElementSibling.setAttribute('aria-expanded', 'false'); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.ddb');
    if (b) { const m = b.nextElementSibling, open = m.hidden; closeAll(); m.hidden = !open; b.setAttribute('aria-expanded', String(open)); return; }
    closeAll();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });
})();

// ---------- статус модели ----------
(() => {
  const el = document.getElementById('modelstat');
  const paint = guard(async () => {
    const st = await GET('/api/status').catch(() => ({ up: false })); let cls, txt;
    const busy = typeof S !== 'undefined' && S.running;
    if (!st.up) { cls = 'bad'; txt = 'Ollama не запущена: модель недоступна'; }
    else if (!st.has) { cls = 'warn'; txt = `Модель «${st.active}» не установлена: нужен выбор`; }
    else if (busy) { cls = 'ok'; txt = `Работает: ${st.active}`; }
    else if (st.loaded.includes(st.active)) { cls = 'ok'; txt = `Модель включена: ${st.active}`; }
    else { cls = 'bad'; txt = `Выключена (не в памяти): ${st.active}`; }
    el.innerHTML = `<span class="dot ${cls}" aria-hidden="true"></span><span>${esc(txt)}</span>`;
  });
  paint(); setInterval(paint, 6000);
})();
