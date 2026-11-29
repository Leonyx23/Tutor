// Natürliche Stimmen (Piper) auf dem Gerät. Die Rechenarbeit macht ein Web Worker (tts-worker.js).
export const VOICES = {
  'de_DE-kerstin-medium': { name: 'Kerstin', hint: 'weiblich' },
  'de_DE-thorsten-medium': { name: 'Thorsten', hint: 'männlich' },
};
export const FIRST_MB = 90;  // Engine + eine Stimme, ungefähr (zum Anzeigen)
export const MORE_MB = 63;   // jede weitere Stimme
const CACHE = 'tutor-voices';
const MAX_CACHE = 40;        // fertig gerechnete Sätze, die wir behalten

const abs = (path) => new URL(path, document.baseURI).href;

// Liegt die Stimme (und die Engine) schon auf dem Gerät?
export async function isCached(voice) {
  try {
    const c = await caches.open(CACHE);
    return !!(await c.match(abs(`voices/${voice}.onnx`))) && !!(await c.match(abs('tts/piper_phonemize.data')));
  } catch { return false; }
}
export async function anyCached() {
  for (const v of Object.keys(VOICES)) if (await isCached(v)) return true;
  return false;
}

export class Piper {
  constructor(url = 'js/tts-worker.js') {
    this.url = url;
    this.worker = null;
    this.voice = null;        // fertig geladene Stimme
    this.loadingVoice = null;
    this.waiters = [];        // Versprechen, die auf "ready"/"error" beim Laden warten
    this.onProgress = null;
    this.jobs = new Map();    // id → {resolve}
    this.cache = new Map();   // Schlüssel → Versprechen auf {pcm, sampleRate}
    this.n = 0;
    this.failed = false;
  }

  get available() { return typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && !this.failed; }

  ensure() {
    if (this.worker) return this.worker;
    const w = new Worker(this.url);
    w.onmessage = (e) => this.handle(e.data || {});
    w.onerror = (e) => { this.fail(new Error(e.message || 'Sprach-KI ließ sich nicht starten')); };
    this.worker = w;
    return w;
  }

  handle(m) {
    if (m.t === 'progress') { if (this.onProgress) this.onProgress(m.p); }
    else if (m.t === 'ready') { this.voice = m.voice; this.loadingVoice = null; this.settle(null); }
    else if (m.t === 'audio') { const j = this.jobs.get(m.id); this.jobs.delete(m.id); if (j) j.resolve({ pcm: m.pcm, sampleRate: m.sampleRate }); }
    else if (m.t === 'dropped') { for (const id of m.ids) { const j = this.jobs.get(id); this.jobs.delete(id); if (j) j.resolve(null); } }
    else if (m.t === 'error') {
      if (m.id != null) { const j = this.jobs.get(m.id); this.jobs.delete(m.id); if (j) j.resolve(null); }
      else { this.loadingVoice = null; this.settle(new Error(m.message)); }
    }
  }

  settle(err) { const ws = this.waiters.splice(0); for (const [res, rej] of ws) err ? rej(err) : res(this.voice); }

  fail(err) {
    this.failed = true; this.loadingVoice = null;
    for (const j of this.jobs.values()) j.resolve(null);
    this.jobs.clear();
    this.settle(err);
  }

  // Stimme laden (beim ersten Mal aus dem Netz, sonst aus dem Gerätespeicher)
  load(voice, onProgress) {
    if (onProgress) this.onProgress = onProgress;
    if (this.voice === voice && !this.loadingVoice) return Promise.resolve(voice);
    const p = new Promise((res, rej) => this.waiters.push([res, rej]));
    if (this.loadingVoice !== voice) {
      this.loadingVoice = voice;
      this.voice = null;
      this.cache.clear();
      this.ensure().postMessage({ t: 'load', voice });
    }
    return p;
  }

  // Einen Satz rechnen lassen. Gleiche Sätze werden nur einmal gerechnet (Vorrechnen).
  say(text, rate = 1) {
    if (!this.voice || this.failed) return Promise.resolve(null);
    const key = `${this.voice}|${rate}|${text}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const id = ++this.n;
    const p = new Promise((resolve) => this.jobs.set(id, { resolve }));
    this.cache.set(key, p);
    p.then((a) => { if (!a) this.cache.delete(key); });
    while (this.cache.size > MAX_CACHE) this.cache.delete(this.cache.keys().next().value);
    this.worker.postMessage({ t: 'say', id, text, rate });
    return p;
  }

  // Noch nicht begonnene Sätze verwerfen (z. B. bei einer Zwischenfrage)
  clear() { if (this.worker) this.worker.postMessage({ t: 'clear' }); }
}
