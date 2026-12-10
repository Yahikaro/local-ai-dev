// Агент: инструменты с проверкой прав, цикл задачи, единая очередь (одна задача и одна модель за раз).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { all, get, run, getSettings, emit, log, addMemory, searchMemory } from './db.mjs';
import { chatStream, ensureSingleModel, checkpoint, resourceProblem, walk } from './sys.mjs';
import { checkProject } from './check.mjs';
import { streamChat, fitContext, budgetFor, modelOptions } from './llm.mjs';
import { kbContext } from './kb.mjs';
import { build as buildFiles } from './attach.mjs';

const clip = (s, n = 8000) => (s.length > n ? s.slice(0, n) + `\n…[обрезано, всего ${s.length} симв.]` : s);
const evt = (task_id, type, text) => {
  run('INSERT INTO task_events(task_id,ts,type,text) VALUES(?,?,?,?)', task_id, Date.now(), type, String(text));
  emit('task_event', { task_id, type });
};
const setStatus = (id, status, extra = {}) => {
  const keys = Object.keys(extra);
  run(`UPDATE tasks SET status=?${keys.map((k) => `,${k}=?`).join('')} WHERE id=?`, status, ...keys.map((k) => extra[k]), id);
  emit('change', { what: 'tasks' });
};

// ---------- одобрения ----------
const pending = new Map();
export function askApproval(ctl, kind, detail) {
  const id = run('INSERT INTO approvals(task_id,ts,kind,detail) VALUES(?,?,?,?)', ctl.task.id, Date.now(), kind, detail).lastInsertRowid;
  setStatus(ctl.task.id, 'waiting');
  emit('approval', { id });
  return new Promise((resolve, reject) => {
    pending.set(Number(id), { resolve, task: ctl.task.id });
    ctl.ac.signal.addEventListener('abort', () => { pending.delete(Number(id)); reject(new Error('aborted')); }, { once: true });
  }).finally(() => { if (!ctl.ac.signal.aborted) setStatus(ctl.task.id, 'running'); });
}
export function answerApproval(id, decision, answer = '') {
  const p = pending.get(Number(id));
  const status = decision === 'yes' ? 'approved' : 'denied';
  run(`UPDATE approvals SET status=?, answer=? WHERE id=? AND status='pending'`, status, answer, id);
  emit('change', { what: 'approvals' });
  if (p) { pending.delete(Number(id)); p.resolve({ ok: decision === 'yes', answer }); }
}

// ---------- права ----------
const SENSITIVE = /(^|[\\/])(\.env(\..*)?|id_rsa|id_ed25519|.*\.pem|.*\.pfx|credentials(\.json)?|\.npmrc|\.git-credentials)$/i;
const DANGEROUS = /\b(rm|del|erase|rmdir|rd|remove-item|format|diskpart|shutdown|restart-computer|stop-computer|reg|git\s+push|git\s+reset|git\s+clean|git\s+checkout\s+--|invoke-webrequest|iwr|invoke-restmethod|irm|curl|wget|start-process|netsh|sc|taskkill|stop-process|cipher|bcdedit|set-executionpolicy|npm\s+(i|install|publish|exec)|npx|pip\s+install|winget|choco)\b/i;

async function policy(ctl, pol, what) {
  if (pol === 'deny') throw new Error(`Запрещено настройками: ${what}`);
  if (pol === 'ask') {
    const r = await askApproval(ctl, 'permission', what);
    if (!r.ok) throw new Error('Пользователь отклонил: ' + what);
  }
}
function inside(project, p) {
  const root = path.resolve(project.path);
  const full = path.resolve(root, p || '.');
  const rel = path.relative(root, full);
  return { full, rel, inside: rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) };
}
async function fsAccess(ctl, p, write) {
  const s = getSettings();
  const a = inside(ctl.project, p);
  if (write && /^\.git([\\/]|$)/.test(a.rel)) throw new Error('Запись в .git запрещена');
  if (!a.inside) await policy(ctl, s.perm_fs_outside, `${write ? 'Запись' : 'Чтение'} вне проекта: ${a.full}`);
  else if (write) await policy(ctl, s.perm_fs_write, `Запись файла: ${a.rel}`);
  if (SENSITIVE.test(a.full)) await policy(ctl, 'ask', `Доступ к секретному файлу: ${a.full}`);
  return a.full;
}

// ---------- инструменты ----------
const fn = (name, description, properties, required = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const str = (d) => ({ type: 'string', description: d });
export const TOOLS = [
  fn('list_dir', 'Список файлов и папок. path относительно корня проекта.', { path: str('папка, по умолчанию .') }),
  fn('read_file', 'Прочитать текстовый файл целиком или построчно.', { path: str('файл'), start_line: { type: 'integer' }, end_line: { type: 'integer' } }, ['path']),
  fn('write_file', 'Создать или полностью перезаписать файл.', { path: str('файл'), content: str('содержимое') }, ['path', 'content']),
  fn('edit_file', 'Заменить точный фрагмент old на new в файле. old должен встречаться ровно один раз.', { path: str('файл'), old: str('что заменить'), new: str('на что') }, ['path', 'old', 'new']),
  fn('search', 'Поиск по тексту файлов проекта (регулярное выражение).', { pattern: str('regex'), path: str('папка, по умолчанию .') }, ['pattern']),
  fn('run_command', 'Выполнить команду PowerShell в папке проекта (Windows). Для сборки, тестов, git.', { command: str('команда') }, ['command']),
  fn('check_project', 'Автоматическая проверка проекта: синтаксис JS, ссылки между файлами, ошибки консоли в реальном браузере, клики по всем кнопкам, мобильная ширина. Запускай после создания файлов и после каждого исправления. Это единственный надёжный способ узнать, что сайт работает.', {}),
  fn('ask_user', 'Задать пользователю вопрос, если не хватает информации. Ждёт ответа.', { question: str('вопрос') }, ['question']),
];

async function exec(ctl, name, a) {
  switch (name) {
    case 'list_dir': {
      const full = await fsAccess(ctl, a.path, false);
      return fs.readdirSync(full, { withFileTypes: true }).map((e) => (e.isDirectory() ? e.name + '/' : e.name)).join('\n') || '(пусто)';
    }
    case 'read_file': {
      const full = await fsAccess(ctl, a.path, false);
      const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
      const s = Math.max(1, a.start_line || 1), e = Math.min(lines.length, a.end_line || lines.length);
      return clip(lines.slice(s - 1, e).map((l, i) => `${s + i}: ${l}`).join('\n'), 14000);
    }
    case 'write_file': {
      const full = await fsAccess(ctl, a.path, true);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, a.content ?? '');
      ctl.files.add(path.relative(ctl.project.path, full).replace(/\\/g, '/'));
      return `Записано ${a.content?.length ?? 0} симв. в ${a.path}`;
    }
    case 'edit_file': {
      const full = await fsAccess(ctl, a.path, true);
      const t = fs.readFileSync(full, 'utf8');
      const n = t.split(a.old).length - 1;
      if (n !== 1) throw new Error(`Фрагмент old найден ${n} раз(а), нужно ровно 1. Уточни old или прочитай файл заново.`);
      fs.writeFileSync(full, t.replace(a.old, () => a.new));
      ctl.files.add(path.relative(ctl.project.path, full).replace(/\\/g, '/'));
      return 'Заменено.';
    }
    case 'search': {
      const full = await fsAccess(ctl, a.path, false);
      const re = new RegExp(a.pattern, 'i');
      const out = [];
      for (const f of walk(full, 2000)) {
        if (out.length >= 60) break;
        try {
          fs.readFileSync(path.join(full, f), 'utf8').split(/\r?\n/).forEach((l, i) => { if (out.length < 60 && re.test(l)) out.push(`${f}:${i + 1}: ${l.slice(0, 200)}`); });
        } catch {}
      }
      return out.join('\n') || 'Совпадений нет.';
    }
    case 'run_command': {
      const s = getSettings();
      const cmd = String(a.command || '');
      if (s.perm_run === 'deny') throw new Error('Запуск команд запрещён настройками');
      if (s.perm_run === 'ask' || DANGEROUS.test(cmd)) {
        const r = await askApproval(ctl, 'command', cmd);
        if (!r.ok) throw new Error('Пользователь отклонил команду');
      }
      return runShell(ctl, cmd);
    }
    case 'check_project': return clip(await checkProject(ctl.project.path), 6000);
    case 'ask_user': {
      const r = await askApproval(ctl, 'question', String(a.question || ''));
      return r.ok ? `Ответ пользователя: ${r.answer || '(пусто)'}` : 'Пользователь отказался отвечать.';
    }
    default: throw new Error('Неизвестный инструмент: ' + name);
  }
}
function runShell(ctl, cmd) {
  return new Promise((resolve) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { cwd: ctl.project.path, windowsHide: true });
    let out = '';
    const add = (d) => { out += d; if (out.length > 60000) out = out.slice(-60000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const kill = () => spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true });
    const timer = setTimeout(() => { out += '\n[таймаут 120 с, процесс остановлен]'; kill(); }, 120000);
    ctl.ac.signal.addEventListener('abort', kill, { once: true });
    p.on('close', (code) => { clearTimeout(timer); resolve(clip(`${out}\n[код выхода ${code}]`, 8000)); });
    p.on('error', (e) => { clearTimeout(timer); resolve('Ошибка запуска: ' + e.message); });
  });
}

// ---------- контекст ----------
function compact(msgs) {
  const keep = 8;
  return msgs.map((m, i) => {
    if (i >= msgs.length - keep) return m;
    if (m.role === 'tool' && m.content.length > 700) return { ...m, content: m.content.slice(0, 500) + '\n…[старый вывод сокращён]' };
    if (m.role === 'assistant' && m.tool_calls) {
      return { ...m, tool_calls: m.tool_calls.map((c) => {
        const a = { ...(c.function?.arguments || {}) };
        for (const k of ['content', 'old', 'new']) if (typeof a[k] === 'string' && a[k].length > 300) a[k] = a[k].slice(0, 200) + `…[${a[k].length} симв., сокращено в контексте]`;
        return { ...c, function: { ...c.function, arguments: a } };
      }) };
    }
    return m;
  });
}
function systemPrompt(project, task, kbText = '') {
  const skills = all(`SELECT name,instructions FROM skills WHERE enabled=1 AND scope IN ('code','both')`)
    .map((k) => `- ${k.name}: ${clip(k.instructions, 1200)}`).join('\n');
  const hits = searchMemory({ q: task.title + ' ' + task.prompt, project: project.id, limit: 5 });
  const recent = all('SELECT * FROM memory WHERE project_id=? AND archived=0 ORDER BY ts DESC LIMIT 4', project.id);
  const mem = [...new Map([...hits, ...recent].map((m) => [m.id, m])).values()].slice(0, 8)
    .map((m) => `- [${new Date(m.ts).toISOString().slice(0, 10)}] ${m.title}: ${m.body.slice(0, 300).replace(/\s+/g, ' ')}`).join('\n');
  let an = {};
  try { an = JSON.parse(project.analysis || '{}'); } catch {}
  let plan = '';
  try { plan = fs.readFileSync(path.join(project.path, 'docs', 'PLAN.md'), 'utf8'); } catch {}
  const tree = walk(project.path, 120).filter((f) => !f.startsWith('.git/')).slice(0, 80).join('\n');
  return `You are a careful senior web engineer working on the user's local Windows machine through tools. Reply to the user in Russian; code, file names and identifiers stay in English (ASCII only: never use Cyrillic letters or look-alike characters inside identifiers).
Project: ${project.name}
Root folder: ${project.path}
Stack: ${project.stack || 'unknown'}
${project.spec ? 'Specification:\n' + clip(project.spec, 3000) + '\n' : ''}${plan ? 'PROJECT PLAN AND CONTRACT (docs/PLAN.md, binding for all files):\n' + clip(plan, 5000) + '\n' : ''}${tree ? 'Files now in the project:\n' + tree + '\n' : ''}${mem ? 'Project memory (earlier decisions):\n' + mem + '\n' : ''}${skills ? 'Extra rules chosen by the user (skills, follow them):\n' + skills + '\n' : ''}${kbText ? 'Knowledge base excerpts (reference material, may be relevant):\n' + clip(kbText, 4000) + '\n' : ''}
Working method (follow strictly):
1. Do exactly the current task, nothing else. If docs/PLAN.md exists, follow its file names, exported function names, CSS variable names and data shapes exactly. Never invent a name that the plan does not define: read the file that defines it first.
2. Write one file per write_file call. Keep every file under 250 lines; split larger ones into modules. Plain HTML/CSS/JS without build tools unless the plan says otherwise.
3. Shared JS API between files must be explicit: put it on one global object (for example window.App = { addToCart, ... }) and list every member in docs/PLAN.md. A function that is not attached to that object is invisible to other files.
4. After creating or changing files, call check_project. Fix every reported problem, then call it again. Do not report the task done while it reports problems that belong to your files.
5. Fix by reading the exact failing line, then edit_file. If the same fix fails twice, change the approach instead of repeating the same tool call. Never repeat an identical tool call more than twice.
6. Interface quality: flat modern design, real hover and pressed states with short transitions (150-250 ms, transform and opacity only), visible keyboard focus, light and dark themes through CSS variables (switch stored in localStorage, respect prefers-color-scheme), respect prefers-reduced-motion. No gradients, glass effects, emoji, stock icon packs, fake reviews or invented numbers. Every page has exactly one h1, labels for fields, alt text for images.
7. If a requirement is unclear and cannot be decided from the plan, call ask_user.
8. Do not touch secrets or anything outside the project. Shell is PowerShell on Windows.
9. Finish with a short final report in Russian: what was done, which files, the result of check_project, what remains.`;
}

// ---------- задача ----------
export const current = { ctl: null };
const planFormat = {
  type: 'object',
  properties: { tasks: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, prompt: { type: 'string' }, criteria: { type: 'string' } }, required: ['title', 'prompt'] } } },
  required: ['tasks'],
};

async function modelTurn(ctl, messages, useTools, format) {
  const s = getSettings();
  const t0 = Date.now();
  let lastEmit = 0;
  const body = { model: ctl.task.model || s.model, messages: fitContext(compact(messages), budgetFor(s, useTools ? JSON.stringify(TOOLS) : '')), stream: true, keep_alive: '10m', options: modelOptions(s) };
  body.think = s.think === 'off' ? false : s.think; // off | low | medium | high
  if (useTools) body.tools = TOOLS;
  if (format) body.format = format;
  const r = await streamChat(body, { signal: ctl.ac.signal, maxCont: +s.auto_continue || 0, onText: (t) => {
    if (Date.now() - lastEmit > 150) { lastEmit = Date.now(); emit('delta', { task_id: ctl.task.id, text: t }); }
  } });
  emit('delta', { task_id: ctl.task.id, text: '' });
  const st = r.stats;
  if (st.cont) evt(ctl.task.id, 'info', `Ответ оборвался по лимиту токенов, дописан автоматически (раз: ${st.cont})`);
  if (st.truncated) evt(ctl.task.id, 'info', 'Ответ всё ещё обрезан лимитом. Поднимите «Максимум токенов в ответе» или контекст в настройках.');
  if (r.final) {
    run('INSERT INTO usage(ts,task_id,model,in_tok,out_tok,tps,ttft_ms,prompt_tps) VALUES(?,?,?,?,?,?,?,?)', Date.now(), ctl.task.id, body.model,
      st.in, st.out, st.out / ((st.evalNs || 1) / 1e9), r.ttft, st.in / ((st.promptNs || 1) / 1e9));
  }
  return { content: r.content, calls: r.calls };
}

async function gate(ctl) {
  let shown = false;
  for (;;) {
    if (ctl.ac.signal.aborted) throw new Error('aborted');
    const p = resourceProblem();
    if (!p) return;
    if (!shown) { evt(ctl.task.id, 'info', 'Пауза по ресурсам: ' + p); shown = true; }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function runTask(task) {
  const project = get('SELECT * FROM projects WHERE id=?', task.project_id);
  const ctl = { task, project, ac: new AbortController(), want: null, files: new Set() };
  current.ctl = ctl;
  const s = getSettings();
  if (!task.model) task.model = s.model;
  try {
    if (!project || !fs.existsSync(project.path)) throw new Error('Папка проекта не найдена');
    setStatus(task.id, 'running', { started_at: task.started_at || Date.now(), model: task.model, attempts: task.attempts + 1 });
    evt(task.id, 'info', `Старт (попытка ${task.attempts + 1}), модель ${task.model}`);
    const unloaded = await ensureSingleModel(task.model);
    if (unloaded.length) evt(task.id, 'info', 'Выгружены другие модели: ' + unloaded.join(', '));

    if (task.kind === 'plan') return await runPlan(ctl);

    let messages;
    if (task.state) messages = JSON.parse(task.state);
    else {
      const cp = await checkpoint(project.path, `lad: checkpoint перед задачей #${task.id}`);
      if (cp) { setStatus(task.id, 'running', { checkpoint: cp }); evt(task.id, 'info', 'Git-контрольная точка ' + cp); }
      else evt(task.id, 'info', 'Папка не под git: контрольная точка не создана (включите git на вкладке «Git»)');
      const kbText = project.kb_ids ? (await kbContext(task.title + ' ' + task.prompt, project.kb_ids, 4).catch(() => ({ text: '' }))).text : '';
      messages = [
        { role: 'system', content: systemPrompt(project, task, kbText) },
        { role: 'user', content: task.prompt + (task.criteria ? `\n\nКритерии готовности:\n${task.criteria}` : '') },
      ];
      const refs = [...task.prompt.matchAll(/^- references\/(.+)$/gm)].map((m) => m[1].trim());
      if (refs.length) {
        const b = await buildFiles(path.join(project.path, 'references'), refs, task.model);
        if (b.text) messages[1].content += '\n\nСодержимое текстовых референсов:\n' + b.text;
        if (b.images.length) messages[1].images = b.images;
        for (const n of b.notes) evt(task.id, 'info', n);
      }
    }
    const maxSteps = +s.max_steps;
    for (let step = 0; step < maxSteps; step++) {
      await gate(ctl);
      const { content, calls } = await modelTurn(ctl, messages, true);
      messages.push({ role: 'assistant', content, ...(calls.length ? { tool_calls: calls } : {}) });
      if (content.trim()) evt(task.id, 'text', content);
      if (!calls.length && !content.trim()) throw new Error('Модель вернула пустой ответ (возможно, контекст исчерпан размышлениями). Уменьшите «думание» или увеличьте контекст.');
      if (!calls.length) {
        const files = [...ctl.files];
        setStatus(task.id, 'done', { result: content, finished_at: Date.now(), state: '', error: '' });
        addMemory({ project_id: project.id, task_id: task.id, kind: 'task', title: task.title, body: clip(content, 3000), files: files.join(', '), model: task.model });
        evt(task.id, 'info', 'Готово');
        return;
      }
      for (const c of calls) {
        const name = c.function?.name, args = c.function?.arguments || {};
        evt(task.id, 'tool', `${name}(${clip(JSON.stringify(args), 300)})`);
        let res;
        const sig = name + JSON.stringify(args);
        ctl.sigs = [...(ctl.sigs || []), sig].slice(-8);
        if (name !== 'check_project' && ctl.sigs.filter((x) => x === sig).length >= 3) res = 'ОШИБКА: этот же вызов уже выполнен 3 раза подряд без результата. Смени подход: прочитай нужный файл или исправь причину, не повторяй вызов.';
        else try { res = await exec(ctl, name, args); } catch (e) { if (e.message === 'aborted') throw e; res = 'ОШИБКА: ' + e.message; }
        evt(task.id, 'result', clip(String(res), 1500));
        messages.push({ role: 'tool', tool_name: name, content: clip(String(res), 8000) });
      }
      if (step === maxSteps - 6) messages.push({ role: 'user', content: 'Осталось 5 шагов. Заверши текущую работу, запусти check_project и дай итоговый отчёт.' });
      run('UPDATE tasks SET state=? WHERE id=?', JSON.stringify(messages), task.id);
    }
    throw new Error(`Достигнут лимит шагов (${maxSteps}). Состояние сохранено: можно продолжить.`);
  } catch (e) {
    if (ctl.want === 'pause') { setStatus(task.id, 'paused'); evt(task.id, 'info', 'Приостановлено'); }
    else if (ctl.want === 'cancel') { setStatus(task.id, 'cancelled', { finished_at: Date.now(), state: '' }); evt(task.id, 'info', 'Отменено'); }
    else {
      const msg = e.message || String(e);
      evt(task.id, 'error', msg);
      log('error', `Задача #${task.id}: ${msg}`);
      const t = get('SELECT attempts, max_attempts FROM tasks WHERE id=?', task.id);
      if (t.attempts < t.max_attempts && !/лимит шагов|не найдена|does not support tools/.test(msg)) {
        setStatus(task.id, 'queued', { error: msg, run_after: Date.now() + 5000 });
      } else setStatus(task.id, 'failed', { error: msg, finished_at: Date.now() });
    }
  } finally { current.ctl = null; }
}

async function runPlan(ctl) {
  const { task, project } = ctl;
  const sys = `You are a software architect splitting a specification into an ordered list of development tasks for an AI coding agent with a small context window. Each task runs in a fresh context and sees only docs/PLAN.md, the file list and its own text.
Rules:
- Task 1 is always "Архитектура и контракт": create docs/PLAN.md containing the exact file list, the shared global API (object name and every member with signature), CSS variable names for colors/spacing in both light and dark themes, data shapes, page list, content of each page in a few lines, and animation/interaction rules.
- Then 6-12 tasks, each creating or changing at most 2 files of at most 250 lines, ordered by dependency (design tokens and base CSS first, shared JS next, then pages, then forms/interactions). Every prompt must name the exact files and say to read docs/PLAN.md first.
- No separate verification task: it is added automatically.
- Titles and prompts in Russian, concrete, self-contained. Criteria: one short testable sentence.
Respond with JSON only.`;
  const { content } = await modelTurn(ctl, [{ role: 'system', content: sys }, { role: 'user', content: `Проект: ${project.name} (${project.stack || 'стек не определён'})\n\n${task.prompt}` }], false, planFormat);
  const list = JSON.parse(content).tasks || [];
  if (!list.length) throw new Error('Модель не вернула задач');
  const auto = task.criteria === 'auto';
  const st = auto ? 'queued' : 'draft';
  for (const t of list.slice(0, 15))
    run('INSERT INTO tasks(project_id,parent_id,title,prompt,criteria,status,created_at) VALUES(?,?,?,?,?,?,?)', project.id, task.id, String(t.title).slice(0, 200), String(t.prompt), String(t.criteria || ''), st, Date.now());
  run('INSERT INTO tasks(project_id,parent_id,title,prompt,criteria,status,created_at) VALUES(?,?,?,?,?,?,?)', project.id, task.id, 'Финальная проверка и исправление',
    'Запусти check_project. Исправь найденные проблемы по одной, после каждой правки снова запускай check_project. Читай docs/PLAN.md и сверяй имена общего API. Остановись, когда проверка вернёт OK или после трёх безуспешных попыток исправить одну и ту же проблему (тогда опиши её в отчёте).', 'Остановись, когда check_project вернёт OK', st, Date.now());
  setStatus(task.id, 'done', { result: `Создано задач: ${list.length + 1} (${auto ? 'сразу в очереди' : 'черновики: проверьте и поставьте в очередь'})`, finished_at: Date.now() });
  addMemory({ project_id: project.id, task_id: task.id, kind: 'plan', title: 'План по ТЗ', body: list.map((t, i) => `${i + 1}. ${t.title}`).join('\n'), model: task.model });
}

// ---------- управление ----------
export function control(id, action) {
  const t = get('SELECT * FROM tasks WHERE id=?', id);
  if (!t) throw new Error('Нет такой задачи');
  const c = current.ctl && current.ctl.task.id === t.id ? current.ctl : null;
  if (action === 'pause') {
    if (c) { c.want = 'pause'; c.ac.abort(); } else if (t.status === 'queued') setStatus(id, 'paused');
  } else if (action === 'cancel') {
    if (c) { c.want = 'cancel'; c.ac.abort(); } else setStatus(id, 'cancelled', { finished_at: Date.now(), state: '' });
  } else if (action === 'resume' || action === 'queue') {
    if (!['paused', 'draft', 'cancelled', 'failed'].includes(t.status) && action === 'resume') return;
    setStatus(id, 'queued', { run_after: null });
  } else if (action === 'retry') {
    setStatus(id, 'queued', { attempts: 0, error: '', state: '', run_after: null, finished_at: null });
  } else if (action === 'skip') {
    if (c) { c.want = 'cancel'; c.ac.abort(); } else setStatus(id, 'cancelled', { finished_at: Date.now() });
  }
  tick();
}

// ---------- планировщик ----------
let busy = false;
export const queueState = { hold: null };
export async function tick() {
  if (busy) return;
  if (getSettings().queue_paused === '1') return;
  queueState.hold = resourceProblem();
  if (queueState.hold) return;
  const t = get(`SELECT * FROM tasks WHERE status='queued' AND (run_after IS NULL OR run_after<=?) ORDER BY priority DESC, id ASC LIMIT 1`, Date.now());
  if (!t) return;
  busy = true;
  try { await runTask(t); } finally { busy = false; setTimeout(tick, 200); }
}
export function startScheduler() {
  // восстановление после перезапуска: прерванные задачи возвращаются в очередь с сохранённым состоянием
  const r = run(`UPDATE tasks SET status='queued' WHERE status IN ('running','waiting')`);
  run(`UPDATE approvals SET status='denied' WHERE status='pending'`);
  if (r.changes) log('info', `Восстановлено задач из прерванного состояния: ${r.changes}`);
  setInterval(tick, 2000).unref();
  tick();
}
