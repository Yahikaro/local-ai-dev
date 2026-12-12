// Общий вызов модели: стриминг, автодописывание оборванных ответов, подгонка контекста под лимит.
import { chatStream } from './sys.mjs';

export const estTokens = (msgs) => {
  let n = 0;
  for (const m of msgs) { n += (m.content || '').length; if (m.tool_calls) n += JSON.stringify(m.tool_calls).length; }
  return Math.ceil(n / 2.8) + msgs.length * 8;
};

// Сокращает старые сообщения, пока вся переписка не влезет в бюджет токенов.
export function fitContext(msgs, budget) {
  const out = msgs.map((m) => ({ ...m }));
  for (;;) {
    if (estTokens(out) <= budget) break;
    let idx = -1;
    for (let k = 1; k < out.length - 4; k++) if ((out[k].content || '').length > 240 && !out[k]._s) { idx = k; break; }
    if (idx < 0) break;
    out[idx].content = out[idx].content.slice(0, 200) + '…[сокращено: лимит контекста]';
    out[idx]._s = 1;
  }
  while (estTokens(out) > budget && out.length > 6) { out.splice(2, 1); while (out[2]?.role === 'tool') out.splice(2, 1); }
  return out.map(({ _s, ...m }) => m);
}

export function budgetFor(s, toolsJson = '') {
  const ctx = +s.num_ctx, pred = +s.num_predict > 0 ? +s.num_predict : ctx / 3;
  return Math.max(1024, ctx - Math.min(pred, Math.floor(ctx * 0.35)) - Math.ceil(toolsJson.length / 2.8) - 200);
}

// Дополнительные параметры Ollama: включаются по одному на странице «Параметры модели»
export const EXTRA_PARAMS = { top_p: 'f', top_k: 'i', min_p: 'f', typical_p: 'f', repeat_penalty: 'f', repeat_last_n: 'i', presence_penalty: 'f', frequency_penalty: 'f', seed: 'i', mirostat: 'i', mirostat_tau: 'f', mirostat_eta: 'f', num_batch: 'i', num_thread: 'i', num_gpu: 'i', stop: 's' };
export const extraOptions = (s) => {
  let p = {}; try { p = JSON.parse(s.model_params || '{}'); } catch { return {}; }
  const o = {};
  for (const [k, t] of Object.entries(EXTRA_PARAMS)) {
    const x = p[k]; if (!x || !x.on || x.value === '' || x.value == null) continue;
    if (t === 's') { const arr = String(x.value).split('|').map((v) => v.replace(/\\n/g, '\n')).filter(Boolean); if (arr.length) o[k] = arr.slice(0, 8); }
    else { const n = +x.value; if (Number.isFinite(n)) o[k] = t === 'i' ? Math.round(n) : n; }
  }
  return o;
};
export const modelOptions = (s) => ({ ...extraOptions(s), num_ctx: +s.num_ctx, temperature: +s.temperature, num_predict: +s.num_predict || -1 });

export async function streamChat(body, { signal, onText, maxCont = 0 } = {}) {
  let msgs = body.messages, content = '', calls = [], final = null, ttft = null;
  const t0 = Date.now(), st = { in: 0, out: 0, evalNs: 0, promptNs: 0, cont: 0, truncated: false };
  for (let round = 0; ; round++) {
    let part = '';
    for await (const j of chatStream({ ...body, messages: msgs }, signal)) {
      if (j.message?.content) { if (ttft == null) ttft = Date.now() - t0; part += j.message.content; content += j.message.content; onText && onText(content); }
      if (j.message?.tool_calls) calls.push(...j.message.tool_calls);
      if (j.done) { final = j; st.in += j.prompt_eval_count || 0; st.out += j.eval_count || 0; st.evalNs += j.eval_duration || 0; st.promptNs += j.prompt_eval_duration || 0; }
    }
    const cut = final?.done_reason === 'length';
    if (!cut || calls.length || !part || round >= maxCont) { st.truncated = cut && !calls.length; break; }
    st.cont++;
    msgs = [...msgs, { role: 'assistant', content: part }, { role: 'user', content: 'Ответ оборвался из-за лимита. Продолжи ровно с того места, где остановился, без повторов и без вступления.' }];
  }
  return { content, calls, final, stats: st, ttft };
}
