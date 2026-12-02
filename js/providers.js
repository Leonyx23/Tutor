// KI-Anbieter: Google Gemini (kostenlose Stufe) und Groq als Reserve.
// Wählt das beste verfügbare Modell, merkt sich erschöpfte Modelle und wechselt automatisch.

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
const UPLOAD = 'https://generativelanguage.googleapis.com/upload/v1beta';
const GROQ = 'https://api.groq.com/openai/v1';
const DAY = 24 * 3600 * 1000;

export class TutorError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

// ---------- Modellwahl ----------
export function rankGeminiModels(list) {
  const re = /^gemini-(\d+(?:\.\d+)?)-flash(-lite)?(-preview(?:-[\w-]+)?)?$/;
  const out = [];
  for (const m of list || []) {
    const id = String(m.name || m.id || '').replace(/^models\//, '');
    if (m.supportedGenerationMethods && !m.supportedGenerationMethods.includes('generateContent')) continue;
    const r = re.exec(id);
    if (!r) continue;
    out.push({ id, v: parseFloat(r[1]), lite: r[2] ? 1 : 0, prev: r[3] ? 1 : 0 });
  }
  out.sort((a, b) => a.lite - b.lite || a.prev - b.prev || b.v - a.v);
  return out.map((m) => m.id);
}

const GROQ_SKIP = /whisper|guard|tts|orpheus|playai|compound|safeguard|prompt|distil|allam/i;
const GROQ_PREF = [/gpt-oss-120b/i, /llama-4-maverick/i, /kimi-k2/i, /qwen3[\w.]*-(235|32|27)b/i, /llama-3\.3-70b/i, /qwen/i, /gpt-oss-20b/i, /llama-4/i, /llama/i];
export function rankGroqModels(list) {
  const ids = (list || []).map((m) => String(m.id || m)).filter((id) => id && !GROQ_SKIP.test(id));
  const score = (id) => { const i = GROQ_PREF.findIndex((re) => re.test(id)); return i < 0 ? 99 : i; };
  return ids.map((id, i) => ({ id, s: score(id), i })).sort((a, b) => a.s - b.s || a.i - b.i).map((m) => m.id);
}

// Nächste Mitternacht in Pacific-Zeit (dann setzt Google die Tageskontingente zurück).
function laOffsetMin(date) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'shortOffset' })
    .formatToParts(date).find((p) => p.type === 'timeZoneName')?.value || 'GMT-8';
  const m = /GMT([+-]\d+)(?::(\d+))?/.exec(part);
  if (!m) return -480;
  const h = parseInt(m[1], 10);
  return h * 60 + Math.sign(h) * (m[2] ? parseInt(m[2], 10) : 0);
}
export function nextReset(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(now).filter((x) => x.type !== 'literal').map((x) => [x.type, parseInt(x.value, 10)]));
  const guess = Date.UTC(p.year, p.month - 1, p.day + 1, 8);
  const off = laOffsetMin(new Date(guess));
  return new Date(Date.UTC(p.year, p.month - 1, p.day + 1) - off * 60000);
}

// ---------- Fehler einordnen ----------
async function readError(res) {
  let body = {};
  try { body = await res.json(); } catch { /* leer */ }
  const e = body.error || body;
  const msg = String(e.message || e.status || res.statusText || '');
  return { status: res.status, apiStatus: String(e.status || e.code || ''), msg, details: JSON.stringify(e.details || '') };
}

// Welche Grenze bei 429 gemeint ist: pro Tag, pro Minute oder Tokens pro Minute (große Dateien)
function quotaInfo({ msg = '', details = '' }) {
  const all = msg + ' ' + details;
  const kind = /InputTokens|TokensPer|token_count/i.test(all) ? 'tokens' : /PerDay|per day/i.test(all) ? 'day' : /PerMinute|per minute/i.test(all) ? 'minute' : 'unknown';
  const m = /retryDelay"?\s*:\s*"(\d+(?:\.\d+)?)s|retry in (\d+(?:\.\d+)?)\s*s/i.exec(all);
  const retryAfter = m ? Math.ceil(parseFloat(m[1] || m[2])) : undefined;
  return { kind, retryAfter };
}
function quotaError(info, extra = {}) {
  const q = quotaInfo(info);
  return new TutorError('quota', info.msg, { quotaKind: q.kind, retryAfter: extra.retryAfter ?? q.retryAfter });
}
function classify({ status, apiStatus, msg }) {
  if (/files\/[\w-]+|\bFile\b/.test(msg) && /not exist|permission|expired|not found|no longer|access/i.test(msg)) return 'file_gone';
  if (status === 429 || /RESOURCE_EXHAUSTED|rate.?limit|quota/i.test(apiStatus + ' ' + msg)) return 'quota';
  if (status === 401 || /api.?key|invalid.?key|unauthor/i.test(msg) || (status === 403 && /PERMISSION_DENIED/.test(apiStatus) && /key/i.test(msg))) return 'bad_key';
  if (status === 404 || /not found|not supported|is not available|does not exist|decommissioned|no longer/i.test(msg)) return 'unavailable';
  if (status >= 500) return 'overloaded';
  if (status === 403) return 'unavailable';
  return 'api_error';
}

// ---------- Server-Sent Events lesen ----------
async function readSSE(res, onData, signal) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  // Abbruch muss auch ein hängendes read() beenden
  const stop = signal && new Promise((_, rej) => {
    const fire = () => { try { reader.cancel(); } catch { /* egal */ } rej(new TutorError('aborted', 'Abgebrochen')); };
    if (signal.aborted) fire(); else signal.addEventListener('abort', fire, { once: true });
  });
  if (stop) stop.catch(() => {});
  for (;;) {
    const { value, done } = await (stop ? Promise.race([reader.read(), stop]) : reader.read());
    if (signal?.aborted) throw new TutorError('aborted', 'Abgebrochen');
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let obj; try { obj = JSON.parse(data); } catch { continue; }
      onData(obj);
    }
  }
}

// Anhang, der mitgeschickt wird (verworfene YouTube-Links nicht)
const usable = (f) => !f.gone && !!(f.uri || f.data);

function keyTag(k) { let h = 0; for (const c of String(k)) h = (h * 31 + c.charCodeAt(0)) | 0; return String(h); }

// ---------- Große Dateien: Gemini-Files-API (bis 2 GB, 48 Stunden gespeichert) ----------
export function needsUpload(f, key, now = new Date()) {
  if (f.link || f.data || f.text != null) return false; // YouTube-Links liest Google selbst
  if (!f.uri) return true;
  if (f.keyTag !== keyTag(key)) return true;
  if (f.expires && new Date(f.expires) - now < 15 * 60000) return true;
  return false;
}
needsUpload.tag = keyTag;

// Hochladen mit Fortschritt (XMLHttpRequest, weil fetch keinen Upload-Fortschritt meldet)
function xhrPut(url, blob, headers, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    x.onload = () => resolve({ status: x.status, text: x.responseText });
    x.onerror = () => reject(new TypeError('Netzwerkfehler beim Hochladen'));
    x.onabort = () => reject(new TutorError('aborted', 'Abgebrochen'));
    if (signal) signal.addEventListener('abort', () => x.abort(), { once: true });
    x.send(blob);
  });
}

export async function geminiUpload({ key, blob, mime, name, fetch = (...a) => globalThis.fetch(...a), put = xhrPut, onProgress, wait = 2000, signal }) {
  const res = await fetch(`${UPLOAD}/files`, {
    method: 'POST', signal,
    headers: {
      'x-goog-api-key': key, 'content-type': 'application/json',
      'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(blob.size), 'X-Goog-Upload-Header-Content-Type': mime,
    },
    body: JSON.stringify({ file: { display_name: String(name).slice(0, 120) } }),
  });
  if (!res.ok) { const info = await readError(res); throw new TutorError(classify(info), info.msg, { provider: 'gemini' }); }
  const url = res.headers.get('x-goog-upload-url');
  if (!url) throw new TutorError('upload_blocked', 'Upload-Adresse nicht lesbar');
  const out = await put(url, blob, { 'X-Goog-Upload-Command': 'upload, finalize', 'X-Goog-Upload-Offset': '0' }, onProgress, signal);
  if (!out || out.status < 200 || out.status >= 300) throw new TutorError(out && out.status === 413 ? 'too_big' : 'upload_failed', 'Hochladen fehlgeschlagen' + (out ? ` (${out.status})` : ''));
  let file;
  try { file = JSON.parse(out.text).file; } catch { file = null; }
  if (!file || !file.uri) throw new TutorError('upload_failed', 'Unerwartete Antwort beim Hochladen');
  for (let i = 0; file.state === 'PROCESSING' && i < 90; i++) {
    await new Promise((r) => setTimeout(r, wait));
    const r = await fetch(`${GEMINI}/${file.name}`, { headers: { 'x-goog-api-key': key }, signal });
    if (r.ok) file = await r.json();
  }
  if (file.state === 'FAILED') throw new TutorError('upload_failed', 'Google konnte die Datei nicht verarbeiten');
  return { uri: file.uri, fileName: file.name, mime: file.mimeType || mime, expires: file.expirationTime || null, keyTag: keyTag(key) };
}

// ---------- Router ----------
export class Router {
  constructor({ keys = {}, fetch, store, now, firstTokenMs = 25000 } = {}) {
    this.keys = keys;
    this.firstTokenMs = firstTokenMs; // so lange darf ein Modell bis zur ersten Antwort brauchen
    this.fetch = fetch || ((...a) => globalThis.fetch(...a));
    this.store = store || { get() {}, set() {} };
    this.now = now || (() => new Date());
  }

  // Gesperrte Modelle: { modell: { u: bis, w: Grund (day|minute|tokens|busy|gone) } }
  blockInfo(model) {
    const v = (this.store.get('block') || {})[model];
    if (!v) return null;
    const info = typeof v === 'string' ? { u: v, w: 'day' } : v;
    return new Date(info.u) > this.now() ? info : null;
  }
  blocked(model) { return !!this.blockInfo(model); }
  block(model, until, why) {
    const b = { ...(this.store.get('block') || {}) };
    b[model] = { u: until.toISOString(), w: why };
    this.store.set('block', b);
  }

  // Zeitgrenze bis zur ersten Antwort; Abbruch von außen wird durchgereicht
  watch(outer, ms) {
    const ctrl = new AbortController();
    const w = { signal: ctrl.signal, timedOut: false };
    const onOuter = () => ctrl.abort();
    if (outer) { if (outer.aborted) ctrl.abort(); else outer.addEventListener('abort', onOuter, { once: true }); }
    let timer = setTimeout(() => { w.timedOut = true; ctrl.abort(); }, ms);
    w.alive = () => { clearTimeout(timer); timer = null; };
    w.done = () => { clearTimeout(timer); if (outer) outer.removeEventListener('abort', onOuter); };
    return w;
  }

  async models(provider) {
    const key = this.keys[provider];
    const cacheKey = provider + '.models';
    const c = this.store.get(cacheKey);
    if (c && c.tag === keyTag(key) && this.now() - new Date(c.at) < DAY && c.list.length) return c.list;
    const res = provider === 'gemini'
      ? await this.fetch(`${GEMINI}/models?pageSize=1000`, { headers: { 'x-goog-api-key': key } })
      : await this.fetch(`${GROQ}/models`, { headers: { Authorization: 'Bearer ' + key } });
    if (!res.ok) {
      const info = await readError(res);
      const code = classify(info);
      throw new TutorError(code === 'unavailable' && res.status === 400 ? 'bad_key' : code, info.msg, { provider });
    }
    const body = await res.json();
    const list = provider === 'gemini' ? rankGeminiModels(body.models) : rankGroqModels(body.data);
    this.store.set(cacheKey, { at: this.now().toISOString(), tag: keyTag(key), list });
    return list;
  }

  // opts: { system, messages:[{role:'user'|'assistant', text, files?}], maxTokens }
  async stream(opts, onText, signal) {
    const { messages } = opts;
    const binary = messages.some((m) => (m.files || []).some(usable));
    const order = ['gemini', 'groq'].filter((p) => this.keys[p]);
    if (!order.length) throw new TutorError('no_key', 'Kein Schlüssel eingetragen');
    const errors = [];
    let tried = 0;
    for (const provider of order) {
      if (provider === 'groq' && binary) { errors.push(new TutorError('needs_gemini', 'Fotos, PDFs, Aufnahmen und Videos kann nur Gemini lesen')); continue; }
      let list;
      try { list = await this.models(provider); } catch (e) {
        if (e.code === 'aborted' || e.name === 'AbortError') throw e;
        errors.push(e); continue;
      }
      // Das Modell, das zuletzt zuverlässig geantwortet hat, 3 Stunden lang zuerst nehmen
      const good = this.store.get(provider + '.good');
      if (good && this.now() - new Date(good.at) < 3 * 3600000 && list.includes(good.model)) list = [good.model, ...list.filter((m) => m !== good.model)];
      for (const model of list) {
        const bi = this.blockInfo(model);
        if (bi) {
          const wait = Math.ceil((new Date(bi.u) - this.now()) / 1000);
          errors.push(bi.w === 'busy' || bi.w === 'gone'
            ? new TutorError('overloaded', 'Übersprungen', { provider, model })
            : new TutorError('quota', 'Gesperrt', { provider, model, quotaKind: bi.w, retryAfter: wait }));
          continue;
        }
        if (tried++ > 0 && opts.onSwitch) opts.onSwitch(provider, model);
        try {
          await (provider === 'gemini' ? this.gemini(model, opts, onText, signal) : this.groq(model, opts, onText, signal));
          this.store.set(provider + '.good', { model, at: this.now().toISOString() });
          return { provider, model };
        } catch (e) {
          if (e.code === 'aborted' || e.name === 'AbortError' || e.partial || e.code === 'file_gone' || e.code === 'link_bad') throw e;
          e.provider = provider; e.model = model;
          errors.push(e);
          const later = (sec) => new Date(+this.now() + sec * 1000);
          if (e.code === 'quota') {
            if (e.quotaKind === 'day') this.block(model, nextReset(this.now()), 'day');
            else this.block(model, later(e.retryAfter || (e.quotaKind === 'unknown' ? 120 : 60)), e.quotaKind === 'tokens' ? 'tokens' : 'minute');
          }
          else if (e.code === 'overloaded') this.block(model, later(5 * 60), 'busy');
          else if (e.code === 'slow') this.block(model, later(15 * 60), 'busy');
          else if (e.code === 'unavailable') this.block(model, later(24 * 3600), 'gone');
          else if (e.code === 'bad_key') break;
        }
      }
    }
    const pick = (c) => errors.find((e) => e.code === c);
    const hard = pick('bad_key') || pick('needs_gemini');
    if (hard) throw hard;
    const BUSY = new Set(['overloaded', 'slow']);
    if (errors.length && errors.every((e) => e.code === 'quota' || BUSY.has(e.code)) && errors.some((e) => BUSY.has(e.code))) {
      throw new TutorError('busy', 'Gemini ist gerade überlastet');
    }
    if (errors.length && errors.every((e) => e.code === 'quota')) {
      if (errors.some((e) => e.quotaKind === 'tokens')) throw new TutorError('tokens', 'Zu viel Text pro Minute für die kostenlose Stufe', { retryAfter: 60 });
      if (errors.every((e) => e.quotaKind === 'day')) throw new TutorError('quota', 'Alle kostenlosen Kontingente sind für heute verbraucht', { resetAt: nextReset(this.now()) });
      const waits = errors.filter((e) => e.quotaKind !== 'day').map((e) => e.retryAfter || 60);
      throw new TutorError('rate', 'Gerade zu viele Anfragen', { retryAfter: Math.min(...waits) });
    }
    throw errors[errors.length - 1] || new TutorError('api_error', 'Kein Modell verfügbar');
  }

  async gemini(model, { system, messages, maxTokens = 16384, temperature = 0.7 }, onText, signal) {
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.text || ' ' }, ...(m.files || []).filter(usable)
        .map((f) => (f.link ? { fileData: { fileUri: f.uri } }
          : f.uri ? { fileData: { mimeType: f.mime, fileUri: f.uri } } : { inlineData: { mimeType: f.mime, data: f.data } }))],
    }));
    const noThink = this.store.get('nothink.' + model);
    const gen = { temperature, maxOutputTokens: maxTokens };
    if (!noThink) gen.thinkingConfig = { thinkingLevel: 'low' };
    // Videos mit geringer Auflösung: etwa ein Drittel der Tokens, sonst reißt ein Vorlesungsvideo die Minutengrenze
    const video = messages.some((m) => (m.files || []).some((f) => usable(f) && (f.link || /^video\//.test(f.mime || ''))));
    if (video && !this.store.get('nomedia.' + model)) gen.mediaResolution = 'MEDIA_RESOLUTION_LOW';
    const body = { systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: gen };
    const files = messages.some((m) => (m.files || []).some(usable));
    const w = this.watch(signal, this.firstTokenMs * (files ? 2 : 1));
    try {
      return await this.geminiRun(model, body, { system, messages, maxTokens, temperature, noThink }, onText, w);
    } catch (e) {
      if (w.timedOut) throw new TutorError('slow', 'Keine Antwort in der Zeit');
      throw e;
    } finally { w.done(); }
  }

  async geminiRun(model, body, { system, messages, maxTokens, temperature, noThink }, onText, w) {
    const res = await this.fetch(`${GEMINI}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': this.keys.gemini }, body: JSON.stringify(body), signal: w.signal,
    });
    if (!res.ok) {
      const info = await readError(res);
      if (!noThink && res.status === 400 && /think/i.test(info.msg)) {
        this.store.set('nothink.' + model, true);
        delete body.generationConfig.thinkingConfig;
        return this.geminiRun(model, body, { system, messages, maxTokens, temperature, noThink: true }, onText, w);
      }
      if (body.generationConfig.mediaResolution && res.status === 400 && /media.?resolution/i.test(info.msg)) {
        this.store.set('nomedia.' + model, true);
        delete body.generationConfig.mediaResolution;
        return this.geminiRun(model, body, { system, messages, maxTokens, temperature, noThink }, onText, w);
      }
      const code = classify(info);
      // Mit YouTube-Link: abgelehnt heißt meist „privat oder nicht gelistet“, nicht „Modell kaputt“ → kein Sperren
      const links = messages.some((m) => (m.files || []).some((f) => f.link && !f.gone));
      if (links && (res.status === 400 || res.status === 403) && !['quota', 'bad_key', 'file_gone'].includes(code)) throw new TutorError('link_bad', info.msg);
      throw code === 'quota' ? quotaError(info) : new TutorError(code, info.msg);
    }
    let got = false;
    await readSSE(res, (obj) => {
      if (obj.error) throw new TutorError(classify({ status: obj.error.code, apiStatus: obj.error.status, msg: obj.error.message }), obj.error.message, { partial: got });
      const cand = obj.candidates && obj.candidates[0];
      if (obj.promptFeedback?.blockReason && !cand) throw new TutorError('blocked', 'Die Anfrage wurde abgelehnt', { partial: got });
      for (const p of cand?.content?.parts || []) {
        if (p.thought || typeof p.text !== 'string' || !p.text) continue;
        if (!got) w.alive();
        got = true; onText(p.text);
      }
    }, w.signal).catch((e) => { if (got && !e.partial && e.code !== 'aborted') e.partial = true; throw e; });
    if (!got) throw new TutorError('empty', 'Leere Antwort');
  }

  async groq(model, { system, messages, maxTokens = 8192, temperature = 0.7 }, onText, signal) {
    const noReason = this.store.get('noreason.' + model);
    const body = {
      model, stream: true, temperature, max_completion_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text || ' ' }))],
    };
    if (/gpt-oss/.test(model) && !noReason) body.reasoning_effort = 'low';
    const w = this.watch(signal, this.firstTokenMs);
    try {
      return await this.groqRun(model, body, { system, messages, maxTokens, temperature }, onText, w);
    } catch (e) {
      if (w.timedOut) throw new TutorError('slow', 'Keine Antwort in der Zeit');
      throw e;
    } finally { w.done(); }
  }

  async groqRun(model, body, { system, messages, maxTokens, temperature }, onText, w) {
    const res = await this.fetch(`${GROQ}/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + this.keys.groq }, body: JSON.stringify(body), signal: w.signal,
    });
    if (!res.ok) {
      const info = await readError(res);
      if (body.reasoning_effort && res.status === 400 && /reason/i.test(info.msg)) {
        this.store.set('noreason.' + model, true);
        delete body.reasoning_effort;
        return this.groqRun(model, body, { system, messages, maxTokens, temperature }, onText, w);
      }
      const ra = parseInt(res.headers.get('retry-after') || '', 10);
      const code = classify(info);
      const retryAfter = Number.isFinite(ra) ? ra : undefined;
      throw code === 'quota' ? quotaError(info, { retryAfter }) : new TutorError(code, info.msg, { retryAfter });
    }
    let got = false;
    await readSSE(res, (obj) => {
      if (obj.error) throw new TutorError(classify({ status: 0, apiStatus: obj.error.type, msg: obj.error.message }), obj.error.message, { partial: got });
      const t = obj.choices && obj.choices[0]?.delta?.content;
      if (t) { if (!got) w.alive(); got = true; onText(t); }
    }, w.signal).catch((e) => { if (got && !e.partial && e.code !== 'aborted') e.partial = true; throw e; });
    if (!got) throw new TutorError('empty', 'Leere Antwort');
  }
}
