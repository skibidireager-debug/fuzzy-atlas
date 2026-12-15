// Talks to the AI: Google Gemini (free key), Ollama (free, runs on your computer),
// ChatGPT (OpenAI API) or Claude (Anthropic API).
const { settings } = require('./store');

const NAMES = { gemini: 'Google Gemini', ollama: 'Ollama', openai: 'OpenAI (ChatGPT)', anthropic: 'Anthropic (Claude)' };

// Gemini, Ollama and OpenAI all speak the same "OpenAI-style" language, so they share code.
function endpoint(provider, s) {
  if (provider === 'gemini') return 'https://generativelanguage.googleapis.com/v1beta/openai';
  if (provider === 'ollama') return (s.ollamaUrl || 'http://localhost:11434').replace(/\/+$/, '') + '/v1';
  return 'https://api.openai.com/v1';
}

function config() {
  const s = settings.get();
  const provider = NAMES[s.provider] ? s.provider : 'gemini';
  const key = settings.key(provider);
  const model = s[provider + 'Model'];
  if (!key && provider !== 'ollama') {
    if (settings.keyLost(provider)) throw new Error(`Your saved ${NAMES[provider]} API key couldn't be unlocked on this computer (this can happen after reinstalling). Open Settings (gear icon), paste the key again and press Save.`);
    throw new Error(`No ${NAMES[provider]} API key yet. Open Settings (gear icon) and paste your key.`);
  }
  return { provider, key, model, base: endpoint(provider, s) };
}

function headers(provider, key) {
  if (provider === 'anthropic') return { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  const h = { 'Content-Type': 'application/json' };
  if (key) h.Authorization = `Bearer ${key}`;
  return h;
}

async function call(url, opts, provider) {
  try { return await fetch(url, opts); }
  catch (e) {
    if (opts.signal?.aborted) throw e;
    if (provider === 'ollama') throw new Error('Could not reach Ollama. Make sure the Ollama app is installed and running (see Settings › AI).');
    throw new Error('Could not connect to the AI. Check your internet connection. (' + e.message + ')');
  }
}

async function readError(res, provider) {
  let text = await res.text();
  try { const j = JSON.parse(text); text = (Array.isArray(j) ? j[0] : j).error?.message || text; } catch {}
  if (res.status === 429) text = 'You hit the usage limit for now. Free plans allow a limited number of messages; wait a minute (or until tomorrow) and try again. Details: ' + text;
  if (res.status === 404 && provider === 'ollama') text = 'Model not found in Ollama. Download it first (see Settings › AI). Details: ' + text;
  return new Error(`${res.status}: ${text}`);
}

// Reads a Server-Sent Events stream and calls onEvent(json) for each data line.
async function readSSE(res, onEvent, signal) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    if (signal?.aborted) { reader.cancel(); break; }
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      let j;
      try { j = JSON.parse(data); } catch { continue; }
      onEvent(j);
    }
  }
}

// ---------- retired models ----------
// AI companies retire model names (e.g. "gpt-5"). When that happens, pick the best model the key
// can still use, save it, and try again once, instead of showing an error.
const modelGone = (e) => /^(400|404): /.test(e.message) && /model/i.test(e.message)
  && /(deprecat|retired|not (be )?found|does not exist|not exist|invalid|unknown|not supported|no longer)/i.test(e.message);
const ver = (id) => (String(id).match(/(\d+)(?:[.-](\d+))?/) || []).slice(1).map((n) => Number(n) || 0);
const newer = (a, b) => { const x = ver(a), y = ver(b); return (y[0] - x[0]) || (y[1] - x[1]); };
const PREFER = {
  // a good everyday model first, the expensive or tiny ones last
  openai: [/^gpt-[\d.]+-sol$/, /^gpt-[\d.]+$/, /^gpt-[\d.]+-terra$/, /^gpt-[\d.]+-astra$/, /^gpt-[\d.]+-luna$/, /^gpt-[\d.]+-mini$/],
  anthropic: [/^claude-sonnet-[\d-]+$/, /^claude-opus-[\d-]+$/, /^claude-haiku-[\d-]+$/, /^claude-/],
  gemini: [/^gemini-[\d.]+-flash$/, /^gemini-[\d.]+-pro$/, /^gemini-[\d.]+-flash-lite$/, /^gemini-/],
};
function bestModel(provider, ids, old) {
  const usable = ids.filter((id) => id !== old && !/(preview|exp|tts|audio|image|embed|search|realtime|transcribe|codex|cyber|instruct|\d{4}-\d{2}-\d{2}|\d{8})/i.test(id));
  for (const re of PREFER[provider] || []) {
    const hits = usable.filter((id) => re.test(id)).sort(newer);
    if (hits.length) return hits[0];
  }
  return usable[0] || null;
}
let switched = null; // { provider, from, to }: the browser shows a note about it
async function withCurrentModel(run) {
  try { return await run(); } catch (e) {
    const { provider, model } = config();
    if (provider === 'ollama' || !modelGone(e)) throw e;
    let next = null;
    try { next = bestModel(provider, await listModels(provider), model); } catch {}
    if (!next) throw new Error(`${e.message} Open Settings › AI, press "Load models" and pick another one.`);
    settings.update({ [provider + 'Model']: next });
    switched = { provider, from: model, to: next };
    return run();
  }
}

// Attach pictures (data: URLs) to the last user message, in each company's format.
function withImages(provider, messages, images) {
  if (!images?.length) return messages;
  const out = messages.slice();
  const last = out[out.length - 1];
  if (!last || last.role !== 'user') return messages;
  const text = { type: 'text', text: String(last.content) };
  const pics = images.map((url) => provider === 'anthropic'
    ? { type: 'image', source: { type: 'base64', media_type: url.slice(5, url.indexOf(';')), data: url.slice(url.indexOf(',') + 1) } }
    : { type: 'image_url', image_url: { url } });
  out[out.length - 1] = { role: 'user', content: provider === 'anthropic' ? [...pics, text] : [text, ...pics] };
  return out;
}
const cantSee = (e) => /^(400|404|415|422): /.test(e.message) && /(image|vision|multimodal|multi-modal|content.?type|does not support|not supported)/i.test(e.message);

/** Streams a chat reply. messages: [{role:'user'|'assistant', content:string}]; images: optional data: URLs */
async function chatStreamOnce({ system, messages, onDelta, signal, images, model: useModel }) {
  const { provider, key, model: defModel, base } = config();
  const model = useModel || defModel;
  messages = withImages(provider, messages, images);
  if (provider !== 'anthropic') {
    const res = await call(`${base}/chat/completions`, {
      method: 'POST', signal, headers: headers(provider, key),
      body: JSON.stringify({ model, stream: true, messages: [{ role: 'system', content: system }, ...messages] }),
    }, provider);
    if (!res.ok) throw await readError(res, provider);
    await readSSE(res, (j) => {
      if (j.error) throw new Error(j.error.message || 'AI error');
      const t = j.choices?.[0]?.delta?.content; if (t) onDelta(t);
    }, signal);
  } else {
    const res = await call('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal, headers: headers(provider, key),
      body: JSON.stringify({ model, max_tokens: 8000, stream: true, system, messages }),
    }, provider);
    if (!res.ok) throw await readError(res, provider);
    await readSSE(res, (j) => {
      if (j.type === 'content_block_delta' && j.delta?.type === 'text_delta') onDelta(j.delta.text);
      if (j.type === 'error') throw new Error(j.error?.message || 'Claude error');
    }, signal);
  }
}

/** One non-streamed reply, expected to be JSON. Used by agent mode. */
async function chatJSONOnce({ system, messages, signal }) {
  const { provider, key, model, base } = config();
  let text;
  if (provider !== 'anthropic') {
    const res = await call(`${base}/chat/completions`, {
      method: 'POST', signal, headers: headers(provider, key),
      body: JSON.stringify({ model, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, ...messages] }),
    }, provider);
    if (!res.ok) throw await readError(res, provider);
    text = (await res.json()).choices?.[0]?.message?.content || '';
  } else {
    const res = await call('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal, headers: headers(provider, key),
      body: JSON.stringify({ model, max_tokens: 2000, system, messages }),
    }, provider);
    if (!res.ok) throw await readError(res, provider);
    text = ((await res.json()).content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('The AI did not return an action. Reply was: ' + text.slice(0, 200));
  return JSON.parse(m[0]);
}

/** Lists the models available, so the user can pick one in Settings. */
async function listModels(provider) {
  const s = settings.get();
  const key = settings.key(provider);
  if (!key && provider !== 'ollama') throw new Error('Save an API key first.');
  if (provider === 'anthropic') {
    const res = await call('https://api.anthropic.com/v1/models?limit=100', { headers: headers(provider, key) }, provider);
    if (!res.ok) throw await readError(res, provider);
    return (await res.json()).data.map((m) => m.id);
  }
  const res = await call(`${endpoint(provider, s)}/models`, { headers: headers(provider, key) }, provider);
  if (!res.ok) throw await readError(res, provider);
  let ids = (await res.json()).data.map((m) => m.id.replace(/^models\//, ''));
  if (provider === 'openai') ids = ids.filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|tts|transcribe|image|embedding|search)/.test(id));
  if (provider === 'gemini') ids = ids.filter((id) => /gemini/.test(id) && !/(embedding|image|tts|audio|veo|imagen)/.test(id));
  if (provider === 'ollama' && !ids.length) throw new Error('Ollama is running but has no models yet. Download one first (see the steps above).');
  return ids.sort().reverse();
}

// If the model can't look at pictures, ask again with just the text.
const chatStream = (o) => withCurrentModel(async () => {
  if (o.model) {
    try { return await chatStreamOnce(o); } catch (e) { if (!modelGone(e)) throw e; o = { ...o, model: null }; }
  }
  try { return await chatStreamOnce(o); } catch (e) {
    if (!o.images?.length || !cantSee(e)) throw e;
    return chatStreamOnce({ ...o, images: null });
  }
});
const chatJSON = (o) => withCurrentModel(() => chatJSONOnce(o));
// Tells the caller once if the model was swapped for a newer one.
function takeSwitch() { const s = switched; switched = null; return s; }

module.exports = { chatStream, chatJSON, listModels, bestModel, takeSwitch };
