'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ms) => (ms ? new Date(ms).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const gb = (b) => (b / 2 ** 30).toFixed(1) + ' ГБ';
const main = $('#main');
const STATUS = { draft: 'Черновик', queued: 'В очереди', running: 'Выполняется', waiting: 'Ждёт вас', paused: 'Пауза', done: 'Готово', failed: 'Ошибка', cancelled: 'Отменена' };
const tag = (s) => `<span class="tag ${s}">${STATUS[s] || s}</span>`;
const skel = (n = 4) => '<div aria-hidden="true">' + '<div class="skel"></div>'.repeat(n) + '</div>';

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Ошибка ' + r.status);
  return j;
}
const GET = (u) => api('GET', u), POST = (u, b = {}) => api('POST', u, b), PUT = (u, b) => api('PUT', u, b), DEL = (u) => api('DELETE', u);
function toast(msg, err) {
  const d = document.createElement('div');
  d.textContent = msg; if (err) d.className = 'err';
  $('#toast').append(d); setTimeout(() => d.remove(), err ? 7000 : 3500);
}
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

let S = null; // состояние сервера
let cur = {}; // текущий экран: { update, live }
const val = (id) => $('#' + id).value;

// ---------- общие куски ----------
function meter(label, text, pct) {
  const c = pct > 90 ? 'hi' : pct > 75 ? 'mid' : '';
  return `<div class="meter"><div class="top"><span>${label}</span><span class="muted">${text}</span></div><div class="bar"><i class="${c}" style="width:${Math.min(100, Math.max(0, pct))}%"></i></div></div>`;
}
function resourcesHtml(r) {
  if (!r || !r.ts) return skel(4);
  let h = meter('Процессор', r.cpu + '%', r.cpu) + meter('Оперативная память', `занято ${(r.ramTotalGb - r.ramFreeGb).toFixed(1)} из ${r.ramTotalGb} ГБ`, 100 * (1 - r.ramFreeGb / r.ramTotalGb));
  if (r.gpu) h += meter('Видеопамять', `${(r.gpu.usedMb / 1024).toFixed(1)} из ${(r.gpu.totalMb / 1024).toFixed(1)} ГБ`, 100 * r.gpu.usedMb / r.gpu.totalMb) + meter('Видеокарта ' + esc(r.gpu.name), `загрузка ${r.gpu.util}%, ${r.gpu.temp}°C`, r.gpu.util);
  else h += '<p class="muted">NVIDIA GPU не найдена (nvidia-smi недоступен)</p>';
  for (const d of r.disks) h += `<div class="muted">Диск ${esc(d.root)}: свободно ${d.freeGb} ГБ</div>`;
  return h;
}
function taskButtons(t) {
  const b = (a, l, c = '') => `<button class="small ${c}" data-act="task" data-do="${a}" data-id="${t.id}">${l}</button>`;
  switch (t.status) {
    case 'queued': case 'running': case 'waiting': return b('pause', 'Пауза') + ' ' + b('cancel', 'Отмена', 'danger');
    case 'paused': return b('resume', 'Продолжить') + ' ' + b('cancel', 'Отмена', 'danger');
    case 'draft': return b('queue', 'В очередь') + ' ' + b('delete', 'Удалить', 'danger');
    case 'failed': case 'cancelled': return b('retry', 'Повторить') + ' ' + b('delete', 'Удалить', 'danger');
    default: return b('delete', 'Удалить', 'danger');
  }
}
function taskTable(ts, withProject) {
  if (!ts.length) return '<div class="empty">Задач нет.</div>';
  return `<table><thead><tr><th>№</th><th>Задача</th>${withProject ? '<th>Проект</th>' : ''}<th>Статус</th><th>Создана</th><th></th></tr></thead><tbody>` +
    ts.map((t) => `<tr class="click" data-href="#/task/${t.id}"><td class="num">${t.id}</td><td>${esc(t.title)}${t.error && t.status !== 'done' ? `<div class="muted">${esc(t.error).slice(0, 140)}</div>` : ''}${t.run_after && t.status === 'queued' && t.run_after > Date.now() ? `<div class="muted">запуск не раньше ${fmt(t.run_after)}</div>` : ''}</td>${withProject ? `<td>${esc(t.project || '')}</td>` : ''}<td>${tag(t.status)}</td><td class="muted">${fmt(t.created_at)}</td><td class="num">${taskButtons(t)}</td></tr>`).join('') + '</tbody></table>';
}

// ---------- экраны ----------
const views = {};
const EXTRA = {}; // экраны из app2.js (чат, знания, навыки)

views.overview = () => {
  main.innerHTML = `<h1>Обзор</h1><p class="sub">Состояние компьютера, очереди и модели.</p><div id="ov">${skel(6)}</div>`;
  const update = guard(async () => {
    const [tasks, projects] = await Promise.all([GET('/api/tasks'), GET('/api/projects')]);
    const c = S.counts, run = S.running;
    const paused = S.settings.queue_paused === '1';
    $('#ov').innerHTML = `
      <div class="two"><div class="panel"><h2 style="margin-top:0">Очередь</h2>
        <p>${run ? `Выполняется: <a href="#/task/${run.id}">${esc(run.title)}</a>` : '<span class="muted">Сейчас ничего не выполняется</span>'}</p>
        ${S.hold ? `<p style="color:var(--warn)">Очередь удерживается: ${esc(S.hold)}</p>` : ''}${paused ? '<p style="color:var(--warn)">Очередь поставлена на паузу вручную</p>' : ''}
        <p class="muted">В очереди ${c.queued || 0}, ждут вас ${c.waiting || 0}, на паузе ${c.paused || 0}, черновиков ${c.draft || 0}, готово ${c.done || 0}, с ошибкой ${c.failed || 0}</p>
        <button data-act="queue" data-do="${paused ? 'resume' : 'pause'}">${paused ? 'Возобновить очередь' : 'Приостановить очередь'}</button>
        <p class="muted" style="margin-top:14px">Активная модель: <b style="color:var(--text)">${esc(S.settings.model)}</b>. В памяти одновременно держится только она.</p></div>
        <div class="panel"><h2 style="margin-top:0">Ресурсы</h2>${resourcesHtml(S.resources)}</div></div>
      <h2>Последние задачи</h2>${taskTable(tasks.slice(0, 8), true)}`;
  });
  update();
  return { update };
};

views.projects = () => {
  main.innerHTML = `<h1>Проекты</h1><p class="sub">Файлы проекта остаются на вашем диске, приложение хранит только записи о них.</p>
  <div class="two">
    <form class="panel" id="fnew"><h2 style="margin-top:0">Новый проект</h2>
      <label for="pn">Название</label><input id="pn" required maxlength="80">
      <label for="pd">Описание (необязательно)</label><input id="pd">
      <p class="muted">Папка создаётся в ${esc(S.settings.projects_dir)}, внутри включается git.</p>
      <button class="primary" type="submit">Создать</button></form>
    <form class="panel" id="fimp"><h2 style="margin-top:0">Импорт папки</h2>
      <label for="ip">Путь к папке</label><input id="ip" required placeholder="E:\\projects\\my-site">
      <label for="in">Название (по умолчанию имя папки)</label><input id="in">
      <p class="muted">Файлы не изменяются: приложение только изучает структуру и записывает заметку в память.</p>
      <button class="primary" type="submit">Импортировать</button></form>
  </div><div id="plist">${skel(3)}</div>`;
  $('#fnew').onsubmit = guard(async (e) => { e.preventDefault(); const r = await POST('/api/projects', { name: val('pn'), description: val('pd') }); location.hash = '#/project/' + r.id; });
  $('#fimp').onsubmit = guard(async (e) => { e.preventDefault(); const r = await POST('/api/projects', { import: true, path: val('ip'), name: val('in') }); location.hash = '#/project/' + r.id; });
  const update = guard(async () => {
    const ps = await GET('/api/projects');
    $('#plist').innerHTML = ps.length ? `<h2>Ваши проекты</h2><table><thead><tr><th>Проект</th><th>Стек</th><th>Задачи</th><th>Папка</th></tr></thead><tbody>` +
      ps.map((p) => `<tr class="click" data-href="#/project/${p.id}"><td>${esc(p.name)}</td><td class="muted">${esc(p.stack || '—')}</td><td class="num">${p.done}/${p.tasks}</td><td class="muted">${esc(p.path)}</td></tr>`).join('') + '</tbody></table>' : '<div class="empty">Проектов пока нет.</div>';
  });
  update();
  return { update };
};

views.project = (id) => {
  let tab = sessionStorage.getItem('tab' + id) || 'tasks', p = null, fpath = '';
  main.innerHTML = skel(5);
  const tabs = [['tasks', 'Задания'], ['spec', 'ТЗ и план'], ['kb', 'Знания'], ['files', 'Файлы'], ['git', 'Git'], ['memory', 'Память'], ['info', 'Разбор']];
  async function shell() {
    p = await GET('/api/projects/' + id);
    main.innerHTML = `<div class="row"><div class="grow"><h1>${esc(p.name)}</h1><p class="sub" style="margin:0">${esc(p.path)}${p.stack ? ' · ' + esc(p.stack) : ''}</p></div>
      <button class="danger small" data-act="delproj">Убрать из списка</button></div>
      <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-act="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div><div id="tab"></div>`;
    renderTab();
  }
  cur.tab = (k) => { tab = k; sessionStorage.setItem('tab' + id, k); document.querySelectorAll('[data-act=tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === k)); renderTab(); };
  cur.delproj = guard(async () => { if (confirm('Убрать проект из списка? Файлы на диске останутся.')) { await DEL('/api/projects/' + id); location.hash = '#/projects'; } });
  async function renderTab() {
    const el = $('#tab'); cur.update = null;
    if (tab === 'tasks') {
      el.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="primary" id="newtask" type="button">Новое задание</button><span class="muted">Режим «Код»: модель работает с файлами проекта. Для разговора есть раздел «Чат».</span></div><div id="tl">${skel(3)}</div>`;
      $('#newtask').onclick = () => openTaskModal(id);
      cur.update = guard(async () => { $('#tl').innerHTML = taskTable((await GET('/api/tasks?project=' + id)).filter((t) => t.kind !== 'plan' || true), false); });
      cur.update();
    } else if (tab === 'spec') {
      el.innerHTML = `<div class="panel"><label for="sp" style="margin-top:0">Техническое задание</label><textarea id="sp" style="min-height:220px" placeholder="Опишите, что нужно построить. Модель разобьёт это на задачи.">${esc(p.spec)}</textarea>
        <div class="row" style="margin-top:12px"><button data-act="savespec">Сохранить</button><button class="primary" data-act="plan">Разбить на задачи</button><span class="muted">Разбор тоже идёт через очередь. Результат появится черновиками.</span></div></div>
        <h2>Черновики задач</h2><div id="tl">${skel(2)}</div>`;
      cur.update = guard(async () => {
        const ds = (await GET('/api/tasks?project=' + id + '&status=draft'));
        $('#tl').innerHTML = ds.length ? `<div class="row" style="margin-bottom:8px"><button data-act="queueall">Все черновики в очередь</button></div>` + taskTable(ds, false) : '<div class="empty">Черновиков нет.</div>';
      });
      cur.update();
    } else if (tab === 'kb') {
      el.innerHTML = skel(3);
      const kbs = await GET('/api/kbs'), on = new Set(String(p.kb_ids || '').split(',').filter(Boolean));
      el.innerHTML = `<div class="panel"><h2 style="margin-top:0">Базы знаний проекта</h2><p class="muted">Выбранные базы ищутся по тексту задания, подходящие фрагменты попадают модели в контекст. Навыки включаются глобально в разделе «Навыки».</p>
        ${kbs.length ? '<div class="checks">' + kbs.map((k) => `<label><input type="checkbox" data-kbp="${k.id}" ${on.has(String(k.id)) ? 'checked' : ''}>${esc(k.name)} <span class="muted">(${k.docs} док.)</span></label>`).join('') + '</div>' : '<p class="muted">Баз пока нет. <a href="#/kb">Создать базу знаний</a></p>'}</div>`;
      el.onchange = guard(async (e) => { if (!e.target.dataset.kbp) return; const ids = [...el.querySelectorAll('[data-kbp]:checked')].map((c) => c.dataset.kbp).join(','); await PUT('/api/projects/' + id, { kb_ids: ids }); p.kb_ids = ids; toast('Сохранено'); });
    } else if (tab === 'files') {
      el.innerHTML = `<div class="two" style="grid-template-columns:260px 1fr"><div class="panel"><div class="crumbs" id="cr"></div><div class="tree" id="tree">${skel(5)}</div></div><div class="panel" id="ed"><span class="muted">Выберите файл слева</span></div></div>`;
      cur.dir = guard(async (rel) => {
        fpath = rel; const items = await GET(`/api/projects/${id}/files?path=${encodeURIComponent(rel)}`);
        $('#cr').innerHTML = `<a href="#" data-act="dir" data-p="">корень</a>` + rel.split('/').filter(Boolean).map((s, i, a) => ' / <a href="#" data-act="dir" data-p="' + esc(a.slice(0, i + 1).join('/')) + '">' + esc(s) + '</a>').join('');
        $('#tree').innerHTML = (rel ? `<a data-act="dir" data-p="${esc(rel.split('/').slice(0, -1).join('/'))}">..</a>` : '') + items.map((f) => `<a data-act="${f.dir ? 'dir' : 'file'}" data-p="${esc((rel ? rel + '/' : '') + f.name)}">${esc(f.name)}${f.dir ? '/' : ''}</a>`).join('');
      });
      cur.file = guard(async (rel) => {
        const r = await GET(`/api/projects/${id}/file?path=${encodeURIComponent(rel)}`);
        $('#ed').innerHTML = `<div class="row"><b class="grow">${esc(rel)}</b><button class="primary small" data-act="savefile" data-p="${esc(rel)}">Сохранить</button></div><textarea id="ft2" class="code" spellcheck="false" style="margin-top:10px">${esc(r.text)}</textarea>`;
      });
      cur.dir('');
    } else if (tab === 'git') {
      el.innerHTML = skel(4);
      cur.update = guard(async () => {
        const g = await GET(`/api/projects/${id}/git`);
        if (!g.repo) { el.innerHTML = `<div class="panel"><p>Папка не под git. Без git не получится делать контрольные точки перед задачами и откатывать изменения.</p><button class="primary" data-act="gitinit">Включить git</button></div>`; return; }
        el.innerHTML = `<div class="row" style="margin-bottom:10px"><button data-act="gitcp">Создать контрольную точку</button><button data-act="diff">Показать полный diff</button></div>
          <div class="two"><div class="panel"><h2 style="margin-top:0">Изменения</h2><pre>${esc(g.status || 'Чисто')}</pre>${g.diff ? `<pre class="muted" style="margin-top:8px">${esc(g.diff)}</pre>` : ''}</div>
          <div class="panel"><h2 style="margin-top:0">История</h2>${g.log.length ? '<table><tbody>' + g.log.map(([h, w, m]) => `<tr><td><code>${h}</code></td><td>${esc(m)}<div class="muted">${esc(w)}</div></td><td class="num"><button class="small danger" data-act="rollback" data-h="${h}">Откатить</button></td></tr>`).join('') + '</tbody></table>' : '<span class="muted">Коммитов нет</span>'}</div></div><div id="df"></div>`;
      });
      cur.update();
    } else if (tab === 'memory') {
      el.innerHTML = `<div class="panel"><div class="row"><input id="pmq" class="grow" placeholder="Поиск по памяти проекта" aria-label="Поиск по памяти"><button id="pmgo" type="button">Найти</button></div><details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Добавить заметку</summary><form id="pmf"><label for="pmt">Заголовок</label><input id="pmt" required><label for="pmb">Текст (решение, причина, договорённость)</label><textarea id="pmb"></textarea><div style="margin-top:10px"><button class="primary" type="submit">Сохранить</button></div></form></details></div><div id="pml">${skel(3)}</div><p class="hint">Итоги задач записываются сюда сами. Подходящие записи подставляются модели в контекст.</p>`;
      const load = guard(async () => {
        const q = new URLSearchParams({ project: id }); if (val('pmq')) q.set('q', val('pmq'));
        const r = await GET('/api/memory?' + q);
        $('#pml').innerHTML = r.length ? r.map((m) => `<div class="panel"><div class="row"><b class="grow">${esc(m.title)}</b><span class="muted">${fmt(m.ts)} · ${esc(m.kind)}</span><button class="small danger" data-mdel="${m.id}">В архив</button></div>${md(m.body)}</div>`).join('') : '<div class="empty">Записей пока нет.</div>';
      });
      $('#pmgo').onclick = load; $('#pmq').onkeydown = (e) => { if (e.key === 'Enter') load(); };
      $('#pmf').onsubmit = guard(async (e) => { e.preventDefault(); await POST('/api/memory', { title: val('pmt'), body: val('pmb'), project_id: +id }); $('#pmf').reset(); toast('Заметка сохранена'); load(); });
      $('#pml').onclick = guard(async (e) => { const b = e.target.closest('[data-mdel]'); if (!b) return; await DEL('/api/memory/' + b.dataset.mdel); load(); });
      cur.update = load; load();
    } else if (tab === 'info') {
      let a = {}; try { a = JSON.parse(p.analysis || '{}'); } catch {}
      el.innerHTML = `<div class="panel"><dl class="kv"><dt>Стек</dt><dd>${esc((a.stack || []).join(', ') || 'не определён')}</dd><dt>Файлов</dt><dd>${a.files ?? '—'}</dd><dt>Типы файлов</dt><dd>${esc((a.topExt || []).map((e) => e.join(' × ')).join(', '))}</dd><dt>Точки входа</dt><dd>${esc((a.entries || []).join(', ') || '—')}</dd><dt>Документация</dt><dd>${esc((a.docs || []).join(', ') || '—')}</dd><dt>Тестовых файлов</dt><dd>${a.tests ?? '—'}${a.tests === 0 ? ' (тестов нет)' : ''}</dd><dt>TODO / FIXME</dt><dd>${a.todo ?? '—'}</dd><dt>Git</dt><dd>${a.git ? esc(`ветка ${a.git.branch}, коммитов ${a.git.commits}, несохранённых изменений ${a.git.dirty}`) : 'нет'}</dd></dl>
        ${a.readme ? `<h2>README</h2><pre>${esc(a.readme)}</pre>` : ''}<div style="margin-top:14px"><button data-act="reanalyze">Проанализировать заново</button></div></div>`;
    }
  }
  const act = guard(async (a, b) => {
    if (a === 'savespec') { await PUT('/api/projects/' + id, { spec: val('sp') }); toast('ТЗ сохранено'); }
    else if (a === 'plan') { await POST(`/api/projects/${id}/plan`, { spec: val('sp') }); toast('Разбор поставлен в очередь. Черновики появятся ниже.'); }
    else if (a === 'queueall') { for (const t of await GET('/api/tasks?project=' + id + '&status=draft')) await POST(`/api/tasks/${t.id}/queue`); cur.update(); }
    else if (a === 'dir') cur.dir(b.dataset.p);
    else if (a === 'file') cur.file(b.dataset.p);
    else if (a === 'savefile') { await PUT(`/api/projects/${id}/file`, { path: b.dataset.p, text: val('ft2') }); toast('Файл сохранён'); }
    else if (a === 'gitinit') { await POST(`/api/projects/${id}/git/init`); cur.update(); }
    else if (a === 'gitcp') { const r = await POST(`/api/projects/${id}/git/checkpoint`, {}); toast(r.ok ? 'Контрольная точка создана' : r.out || 'Нечего сохранять'); cur.update(); }
    else if (a === 'diff') { $('#df').innerHTML = `<div class="panel"><pre>${esc((await GET(`/api/projects/${id}/diff`)).diff || 'Различий нет')}</pre></div>`; }
    else if (a === 'rollback') { if (confirm(`Вернуть проект к состоянию ${b.dataset.h}? Текущее состояние сохранится отдельным коммитом.`)) { const r = await POST(`/api/projects/${id}/git/rollback`, { hash: b.dataset.h, confirm: true }); toast(r.ok ? 'Откат выполнен' : r.out, !r.ok); cur.update(); } }
    else if (a === 'reanalyze') { await POST(`/api/projects/${id}/analyze`); await shell(); }
  });
  cur.act = act;
  shell().catch((e) => { toast(e.message, true); location.hash = '#/projects'; });
  return { update: () => cur.update && cur.update() };
};

const evHtml = (events) => {
  if (!events.length) return '<div class="empty">Событий пока нет.</div>';
  const out = [], names = { tool: 'вызов', result: 'результат', error: 'ошибка', info: 'система' }; let steps = [], n = 0;
  const flush = () => { if (steps.length) { const i = n++; out.push(`<details class="steps" data-i="${i}" ${window.__stepOpen && window.__stepOpen.has(String(i)) ? 'open' : ''}><summary>Работа модели · шагов: ${steps.length}</summary>${steps.join('')}</details>`); steps = []; } };
  for (const e of events) {
    if (e.type === 'text') { flush(); out.push(`<div class="msg"><div class="who">Модель · ${new Date(e.ts).toLocaleTimeString('ru-RU')}</div>${md(e.text)}</div>`); }
    else steps.push(`<div class="step ${e.type}"><span class="k">${names[e.type] || e.type}</span><pre>${esc(String(e.text).slice(0, 3000))}</pre></div>`);
  }
  flush(); return out.join('');
};
views.task = (id) => {
  main.innerHTML = skel(6);
  let data = null;
  const draw = guard(async () => {
    data = await GET('/api/tasks/' + id);
    const { task: t, events, approvals } = data;
    const live = $('#live') ? $('#live').textContent : '';
    main.innerHTML = `<p class="muted"><a href="#/queue">Очередь</a> / <a href="#/project/${t.project_id}">проект</a></p><div class="row"><div class="grow"><h1>${esc(t.title)}</h1></div>${tag(t.status)}</div>
      <div class="row" style="margin:8px 0 14px" id="tb">${taskButtons(t)}${t.checkpoint ? `<button class="small danger" data-act="rbtask" data-h="${esc(t.checkpoint)}">Откатить проект к точке ${esc(t.checkpoint)}</button>` : ''}</div>
      <div class="two"><div class="panel"><dl class="kv"><dt>Модель</dt><dd>${esc(t.model || '—')}</dd><dt>Попытки</dt><dd>${t.attempts} из ${t.max_attempts}</dd><dt>Контрольная точка</dt><dd>${esc(t.checkpoint || 'нет')}</dd><dt>Создана</dt><dd>${fmt(t.created_at)}</dd><dt>Старт</dt><dd>${fmt(t.started_at)}</dd><dt>Завершена</dt><dd>${fmt(t.finished_at)}</dd></dl></div>
      <div class="panel"><b>Постановка</b><pre style="margin-top:6px">${esc(t.prompt)}</pre>${t.criteria ? `<div class="muted" style="margin-top:8px">Критерии: ${esc(t.criteria)}</div>` : ''}</div></div>
      ${t.error && t.status !== 'done' ? `<div class="panel" style="border-color:var(--bad)"><b style="color:var(--bad)">Ошибка</b><pre>${esc(t.error)}</pre></div>` : ''}
      ${t.status === 'done' && t.result ? `<h2>Итог</h2><div class="panel">${md(t.result)}</div>` : ''}
      <h2>Ход работы</h2><div id="evs">${evHtml(events)}</div>
      <div class="live" id="livebox" ${['running', 'waiting'].includes(t.status) ? '' : 'hidden'}><div class="k muted">Модель пишет…</div><pre id="live">${esc(live)}</pre></div>`;
    window.scrollTo(0, 0);
  });
  draw();
  cur.live = (e) => { if (e.task_id != id) return; if (e.type === 'delta' && $('#live')) $('#live').textContent = e.text; else if (e.type === 'task_event') { clearTimeout(cur.t); cur.t = setTimeout(draw, 250); } };
  cur.rbtask = guard(async (h) => { if (confirm(`Вернуть проект к состоянию ${h}, до начала этой задачи?`)) { const r = await POST(`/api/projects/${data.task.project_id}/git/rollback`, { hash: h, confirm: true }); toast(r.ok ? 'Откат выполнен' : r.out, !r.ok); } });
  return { update: draw, live: cur.live };
};

views.queue = () => {
  main.innerHTML = `<h1>Очередь</h1><p class="sub">Одна задача за раз, между всеми проектами. Порядок: приоритет, затем номер.</p><div class="row" style="margin-bottom:12px"><select id="qf" style="width:auto"><option value="">Все статусы</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><button id="qp"></button></div><div id="ql">${skel(4)}</div>`;
  $('#qf').onchange = () => cur.update();
  cur.update = guard(async () => {
    const f = val('qf'); $('#ql').innerHTML = taskTable(await GET('/api/tasks' + (f ? '?status=' + f : '')), true);
    const paused = S.settings.queue_paused === '1'; $('#qp').textContent = paused ? 'Возобновить очередь' : 'Приостановить очередь'; $('#qp').dataset.act = 'queue'; $('#qp').dataset.do = paused ? 'resume' : 'pause';
  });
  cur.update();
  return { update: cur.update };
};

views.models = () => {
  main.innerHTML = `<h1>Модели</h1><p class="sub">Рантайм: Ollama. Для задач загружается выбранная модель, остальные выгружаются.</p><div id="mm">${skel(4)}</div>
  <div class="two"><form class="panel" id="fpull"><h2 style="margin-top:0">Загрузить модель</h2><label for="mn">Имя в библиотеке Ollama</label><input id="mn" required placeholder="например qwen2.5-coder:7b"><p class="muted">Загрузка идёт в Ollama и занимает место на диске. Перед скачиванием проверьте размер на ollama.com/library.</p><button class="primary" type="submit">Загрузить</button><div id="pull" class="muted" style="margin-top:8px"></div></form>
  <form class="panel" id="fset"><h2 style="margin-top:0">Параметры</h2><label for="nc">Контекст (токенов)</label><input id="nc" type="number" min="2048" step="1024" value="${esc(S.settings.num_ctx)}"><label for="te">Температура</label><input id="te" type="number" min="0" max="1.5" step="0.1" value="${esc(S.settings.temperature)}"><p class="muted">Больший контекст требует больше памяти. Для RTX 3060 12 ГБ начните с 16384.</p><button type="submit">Сохранить</button></form></div>`;
  $('#fpull').onsubmit = guard(async (e) => { e.preventDefault(); await POST('/api/models/pull', { name: val('mn') }); $('#pull').textContent = 'Загрузка началась…'; });
  $('#fset').onsubmit = guard(async (e) => { e.preventDefault(); await PUT('/api/settings', { num_ctx: val('nc'), temperature: val('te') }); toast('Сохранено'); });
  cur.update = guard(async () => {
    const m = await GET('/api/models');
    $('#mm').innerHTML = (m.ok ? '' : `<div class="panel" style="border-color:var(--bad)">${esc(m.error)}<p class="muted">Запустите Ollama и обновите страницу.</p></div>`) +
      (m.models.length ? `<table><thead><tr><th>Модель</th><th>Параметры</th><th>Квант.</th><th class="num">Размер</th><th>Статус</th><th></th></tr></thead><tbody>` + m.models.map((x) => {
        const ld = m.loaded.find((l) => l.name === x.name), act = x.name === m.active;
        return `<tr><td>${esc(x.name)}</td><td>${esc(x.params || '')}</td><td>${esc(x.quant || '')}</td><td class="num">${gb(x.size)}</td><td>${act ? '<span class="tag done">активная</span> ' : ''}${ld ? `<span class="tag running">в памяти</span>` : ''}</td><td class="num">${act ? '' : `<button class="small" data-act="msel" data-n="${esc(x.name)}">Выбрать</button> <button class="small danger" data-act="mdel" data-n="${esc(x.name)}">Удалить</button>`}</td></tr>`;
      }).join('') + '</tbody></table><div style="margin-top:10px"><button data-act="munload">Выгрузить модель из памяти</button></div>' : m.ok ? '<div class="empty">Моделей нет. Загрузите первую ниже.</div>' : '');
  });
  cur.update();
  return { update: cur.update };
};

views.memory = () => {
  main.innerHTML = `<h1>Память</h1><p class="sub">Решения и итоги задач хранятся в базе и не зависят от модели и чата. Подходящие записи подставляются в контекст задач.</p>
  <form class="panel" id="fm"><div class="row"><div class="field" style="flex:2"><label for="mq" style="margin-top:0">Слова или фраза</label><input id="mq" placeholder="например: авторизация"></div><div class="field"><label for="mp" style="margin-top:0">Проект</label><select id="mp"><option value="">Все</option></select></div><div class="field"><label for="mk" style="margin-top:0">Тип</label><select id="mk"><option value="">Любой</option><option value="task">Итог задачи</option><option value="note">Заметка</option><option value="plan">План</option><option value="import">Импорт</option></select></div></div>
  <div class="row"><div class="field"><label for="mf">С даты</label><input id="mf" type="date"></div><div class="field"><label for="mt">По дату</label><input id="mt" type="date"></div><div style="align-self:end"><button class="primary" type="submit">Найти</button> <a class="btn" href="/api/memory-export" target="_blank" style="text-decoration:none;padding:6px 12px">Экспорт JSON</a></div></div></form>
  <details class="panel"><summary>Добавить заметку вручную</summary><form id="fa"><label for="at">Заголовок</label><input id="at" required><label for="ab">Текст (решение, причина, альтернативы)</label><textarea id="ab"></textarea><div style="margin-top:10px"><button type="submit">Сохранить заметку</button></div></form></details><div id="mr">${skel(3)}</div>`;
  GET('/api/projects').then((ps) => { $('#mp').insertAdjacentHTML('beforeend', ps.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')); });
  const search = guard(async () => {
    const q = new URLSearchParams(); for (const [k, id] of [['q', 'mq'], ['project', 'mp'], ['kind', 'mk'], ['from', 'mf'], ['to', 'mt']]) if (val(id)) q.set(k, val(id));
    const r = await GET('/api/memory?' + q);
    $('#mr').innerHTML = r.length ? r.map((m) => `<div class="panel"><div class="row"><b class="grow">${esc(m.title)}</b><span class="muted">${fmt(m.ts)} · ${esc(m.kind)}${m.model ? ' · ' + esc(m.model) : ''}</span><button class="small danger" data-act="memdel" data-id="${m.id}">В архив</button></div><pre style="margin-top:6px">${esc(m.body)}</pre>${m.files ? `<div class="muted" style="margin-top:6px">Файлы: ${esc(m.files)}</div>` : ''}</div>`).join('') : '<div class="empty">Ничего не найдено.</div>';
  });
  $('#fm').onsubmit = (e) => { e.preventDefault(); search(); };
  $('#fa').onsubmit = guard(async (e) => { e.preventDefault(); await POST('/api/memory', { title: val('at'), body: val('ab'), project_id: val('mp') ? +val('mp') : null }); $('#fa').reset(); toast('Заметка сохранена'); search(); });
  cur.update = search; search();
  return { update: search };
};

views.usage = () => {
  main.innerHTML = `<h1>Статистика</h1><p class="sub">Данные, которые отдаёт Ollama. Облачных моделей пока нет, их статистики тоже нет.</p><div id="us">${skel(4)}</div>`;
  cur.update = guard(async () => {
    const u = await GET('/api/usage'), t = u.total, n = (v, d = 1) => (v == null ? '—' : (+v).toFixed(d));
    $('#us').innerHTML = `<div class="panel"><dl class="kv"><dt>Вызовов модели</dt><dd>${t.calls}</dd><dt>Токенов на входе</dt><dd>${t.in_tok}</dd><dt>Токенов на выходе</dt><dd>${t.out_tok}</dd><dt>Скорость генерации</dt><dd>${n(t.tps)} ток/с</dd><dt>Скорость обработки промпта</dt><dd>${n(t.ptps, 0)} ток/с</dd><dt>До первого токена</dt><dd>${n(t.ttft, 0)} мс</dd></dl></div>
    <h2>По моделям</h2>${u.byModel.length ? '<table><thead><tr><th>Модель</th><th class="num">Вызовов</th><th class="num">Вход</th><th class="num">Выход</th><th class="num">Ток/с</th><th class="num">TTFT, мс</th></tr></thead><tbody>' + u.byModel.map((m) => `<tr><td>${esc(m.model)}</td><td class="num">${m.calls}</td><td class="num">${m.in_tok}</td><td class="num">${m.out_tok}</td><td class="num">${n(m.tps)}</td><td class="num">${n(m.ttft, 0)}</td></tr>`).join('') + '</tbody></table>' : '<div class="empty">Данных пока нет.</div>'}`;
  });
  cur.update();
  return { update: cur.update };
};

views.settings = () => {
  const s = S.settings, sel = (id, v, opts) => `<select id="${id}">${opts.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const pol = [['allow', 'Разрешено'], ['ask', 'Спрашивать'], ['deny', 'Запрещено']];
  main.innerHTML = `<h1>Настройки и права</h1><p class="sub">Модель действует только через инструменты. Здесь вы решаете, что ей можно.</p>
  <form id="fs"><div class="two"><div class="panel"><h2 style="margin-top:0">Права</h2>
    <label for="p1">Запись файлов внутри папки проекта</label>${sel('p1', s.perm_fs_write, pol)}
    <label for="p2">Доступ к файлам вне папки проекта</label>${sel('p2', s.perm_fs_outside, pol)}
    <label for="p3">Запуск команд PowerShell</label>${sel('p3', s.perm_run, pol)}
    <p class="muted">Секретные файлы (.env, ключи, учётные данные) и опасные команды (удаление, git push и reset, установка пакетов, загрузка из сети) всегда требуют вашего подтверждения, даже при «Разрешено». Запись в .git запрещена.</p></div>
  <div class="panel"><h2 style="margin-top:0">Ресурсы и лимиты</h2>
    <label for="r1">Мин. свободной RAM, ГБ</label><input id="r1" type="number" min="0" step="0.5" value="${esc(s.min_free_ram_gb)}">
    <label for="r2">Макс. температура GPU, °C</label><input id="r2" type="number" min="50" max="100" value="${esc(s.max_gpu_temp)}">
    <label for="r3">Мин. свободного места, ГБ</label><input id="r3" type="number" min="0" value="${esc(s.min_free_disk_gb)}">
    <label for="r4">Макс. шагов агента на задачу</label><input id="r4" type="number" min="3" max="100" value="${esc(s.max_steps)}">
    <label for="r5">Папка для новых проектов</label><input id="r5" value="${esc(s.projects_dir)}">
    <p class="muted">При нарушении порога новые задачи не стартуют, а идущая ждёт, пока ресурсы освободятся.</p></div></div>
  <button class="primary" type="submit">Сохранить</button></form>
  <h2>Данные</h2><div class="panel"><p class="muted">База и резервные копии: ${esc(S.dataDir)}</p><div class="row"><button data-act="backup">Сделать резервную копию базы</button><button class="danger" data-act="quit">Закрыть приложение полностью</button></div><p class="muted">Резервная копия содержит записи приложения (проекты, задачи, память). Файлы ваших проектов она не включает: для них используйте git-контрольные точки.</p></div>`;
  $('#fs').onsubmit = guard(async (e) => { e.preventDefault(); await PUT('/api/settings', { perm_fs_write: val('p1'), perm_fs_outside: val('p2'), perm_run: val('p3'), min_free_ram_gb: val('r1'), max_gpu_temp: val('r2'), min_free_disk_gb: val('r3'), max_steps: val('r4'), projects_dir: val('r5') }); toast('Сохранено'); });
  return {};
};

views.logs = () => {
  main.innerHTML = `<h1>Журнал</h1><p class="sub">Ошибки и системные события приложения. Ход каждой задачи виден на её странице.</p><div id="lg">${skel(4)}</div>`;
  cur.update = guard(async () => { const l = await GET('/api/logs'); $('#lg').innerHTML = l.length ? '<table><tbody>' + l.map((x) => `<tr><td class="muted num">${fmt(x.ts)}</td><td><span class="tag ${x.level === 'error' ? 'failed' : ''}">${esc(x.level)}</span></td><td><pre>${esc(x.text)}</pre></td></tr>`).join('') + '</tbody></table>' : '<div class="empty">Записей нет.</div>'; });
  cur.update();
  return { update: cur.update };
};

// ---------- действия ----------
const actions = {
  task: guard(async (b) => { const id = b.dataset.id, d = b.dataset.do; if (d === 'delete') { if (!confirm('Удалить задачу?')) return; await DEL('/api/tasks/' + id); if (location.hash.startsWith('#/task/')) location.hash = '#/queue'; } else await POST(`/api/tasks/${id}/${d}`); await refresh(); }),
  queue: guard(async (b) => { await POST('/api/queue/' + b.dataset.do); await refresh(); }),
  msel: guard(async (b) => { await POST('/api/models/select', { name: b.dataset.n }); toast('Активная модель: ' + b.dataset.n); await refresh(); }),
  mdel: guard(async (b) => { if (confirm(`Удалить модель ${b.dataset.n} с диска? Её придётся скачивать заново.`)) { await POST('/api/models/delete', { name: b.dataset.n, confirm: true }); toast('Удалено'); await refresh(); } }),
  munload: guard(async () => { await POST('/api/models/unload'); toast('Модель выгружена'); }),
  memdel: guard(async (b) => { await DEL('/api/memory/' + b.dataset.id); cur.update(); }),
  backup: guard(async () => { const r = await POST('/api/backup'); toast('Копия: ' + r.file); }),
  quit: guard(async () => { if (confirm('Закрыть приложение? Выполняющаяся задача будет продолжена при следующем запуске.')) { await POST('/api/quit'); document.body.innerHTML = '<p style="padding:30px">Приложение закрыто. Это окно можно закрыть.</p>'; } }),
  approve: guard(async (b) => { const q = b.closest('.alert').querySelector('input'); await POST('/api/approvals/' + b.dataset.id, { decision: b.dataset.d, answer: q ? q.value : '' }); await refresh(); }),
  tab: (b) => cur.tab(b.dataset.tab),
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) {
    e.preventDefault(); const a = b.dataset.act;
    if (actions[a]) actions[a](b); else if (a === 'delproj') cur.delproj(); else if (a === 'rbtask') cur.rbtask(b.dataset.h); else if (cur.act) cur.act(a, b);
    return;
  }
  const r = e.target.closest('tr[data-href]'); if (r) location.hash = r.dataset.href;
});

// ---------- состояние, SSE, маршрутизация ----------
function paintShell() {
  const a = S.approvals;
  const sig = a.map((x) => x.id).join(',');
  if ($('#alerts').dataset.sig !== sig) {
    $('#alerts').dataset.sig = sig;
    $('#alerts').innerHTML = a.map((x) => `<div class="alert"><div class="what"><div class="muted">Задача «${esc(x.task_title)}» ${x.kind === 'question' ? 'спрашивает' : 'просит разрешение'}</div><pre>${esc(x.detail)}</pre></div>
      ${x.kind === 'question' ? '<input aria-label="Ответ" placeholder="Ваш ответ">' : ''}<button class="primary" data-act="approve" data-id="${x.id}" data-d="yes">${x.kind === 'question' ? 'Ответить' : 'Разрешить'}</button><button data-act="approve" data-id="${x.id}" data-d="no">${x.kind === 'question' ? 'Пропустить' : 'Отклонить'}</button></div>`).join('');
  }
  $('#sidefoot').innerHTML = `Модель: ${esc(S.settings.model)}<br>${S.running ? 'Идёт задача №' + S.running.id : S.settings.queue_paused === '1' ? 'Очередь на паузе' : 'Очередь свободна'}`;
}
async function loadState() { S = await GET('/api/state'); paintShell(); }
async function refresh() { await loadState(); cur.update && cur.update(); }
async function route() {
  const h = location.hash.replace(/^#\//, ''), [name, arg] = h.split('/');
  if (!name) { location.hash = '#/chat'; return; }
  paintNav(name);
  cur = {}; if (!S) await loadState();
  const v = { '': views.overview, projects: views.projects, project: () => views.project(arg), task: () => views.task(arg), queue: views.queue, models: views.models, memory: views.memory, usage: views.usage, settings: views.settings, logs: views.logs }[name] || (EXTRA[name] && (() => EXTRA[name](arg)));
  const r = (v || views.overview)(); if (name === 'settings' && window.themeDataPanel) { const add = () => window.themeDataPanel(); add(); setTimeout(add, 400); setTimeout(add, 1200); } Object.assign(cur, { update: cur.update || r.update, live: cur.live || r.live });
  main.focus({ preventScroll: true });
}
window.addEventListener('hashchange', route);
let deb; const es = new EventSource('/api/events');
es.onmessage = (m) => {
  const e = JSON.parse(m.data);
  if (e.type === 'delta' || e.type === 'task_event') { cur.live && cur.live(e); if (e.type === 'task_event') return; return; }
  if (e.type === 'chat') { window.onChatEvent && window.onChatEvent(e); return; }
  if (e.type === 'pull') { const el = $('#pull'); if (el) el.textContent = e.status === 'error' ? 'Ошибка: ' + e.error : e.status === 'done' ? 'Готово: ' + e.name : `${e.name}: ${e.status}${e.total ? ' ' + Math.round(100 * e.completed / e.total) + '%' : ''}`; if (e.status === 'done') toast('Модель загружена: ' + e.name); return; }
  clearTimeout(deb); deb = setTimeout(() => refresh().catch(() => {}), 250);
};
setInterval(() => loadState().then(() => { if (!location.hash || location.hash === '#/') cur.update && cur.update(); }).catch(() => {}), 3000);
document.addEventListener('DOMContentLoaded', route);
