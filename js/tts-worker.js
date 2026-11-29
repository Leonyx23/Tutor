// Sprach-KI (Piper) im Hintergrund, damit die Tafel beim Rechnen flüssig bleibt.
// Lädt Engine und Stimme einmal (danach aus dem Cache "tutor-voices", auch offline) und rechnet Satz für Satz.
// Nachrichten rein: {t:'load', voice} · {t:'say', id, text, rate} · {t:'clear'}
// Nachrichten raus: {t:'progress', p} · {t:'ready', voice} · {t:'audio', id, pcm, sampleRate} · {t:'dropped', ids} · {t:'error', id?, message}
/* global ort, createPiperPhonemize */
importScripts('../tts/ort.wasm.min.js', '../tts/piper_phonemize.js');

const ROOT = new URL('../', self.location.href).href;
const CACHE = 'tutor-voices';
const ENGINE = [['tts/ort-wasm-simd.wasm', 10595041], ['tts/piper_phonemize.wasm', 635212], ['tts/piper_phonemize.data', 18077249]];
const VOICE_BYTES = 63221984;
const netFetch = self.fetch.bind(self);

let engine = null;              // { ortWasm, phonWasm, phonData }
let voice = null, cfg = null, session = null, loading = null;
const queue = [];
let busy = false;

// Datei holen: erst aus dem Cache, sonst aus dem Netz (mit Fortschritt) und dann in den Cache legen
async function getBuf(path, progress) {
  const url = ROOT + path;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* kein Cache (z. B. privat): dann eben jedes Mal laden */ }
  const hit = cache && await cache.match(url);
  if (hit) { const b = await hit.arrayBuffer(); progress(b.byteLength); return b; }
  const res = await netFetch(url);
  if (!res.ok) throw new Error(`${path} ließ sich nicht laden (${res.status})`);
  const reader = res.body.getReader();
  const parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); progress(value.byteLength);
  }
  const blob = new Blob(parts);
  if (cache) await cache.put(url, new Response(blob)).catch(() => {});
  return blob.arrayBuffer();
}

// ONNX Runtime holt seine wasm-Datei per fetch: aus dem Speicher bedienen statt aus dem Netz
self.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url, self.location.href).href;
  if (engine && url === ROOT + 'tts/ort-wasm-simd.wasm') return Promise.resolve(new Response(engine.ortWasm, { headers: { 'content-type': 'application/wasm' } }));
  return netFetch(input, init);
};

async function load(id) {
  const files = [...(engine ? [] : ENGINE), [`voices/${id}.onnx.json`, 0], [`voices/${id}.onnx`, VOICE_BYTES]];
  const total = files.reduce((s, [, n]) => s + n, 0) || 1;
  let got = 0, last = -1;
  const progress = (n) => {
    got += n;
    const p = Math.min(1, got / total);
    if (p - last >= 0.01 || p === 1) { last = p; postMessage({ t: 'progress', p }); }
  };
  if (!engine) {
    const [ortWasm, phonWasm, phonData] = await Promise.all(ENGINE.map(([path]) => getBuf(path, progress)));
    engine = { ortWasm, phonWasm, phonData };
    ort.env.wasm.numThreads = 1; // ohne besondere Server-Header geht nur ein Thread
    ort.env.wasm.wasmPaths = ROOT + 'tts/';
  }
  const [conf, model] = await Promise.all([getBuf(`voices/${id}.onnx.json`, progress), getBuf(`voices/${id}.onnx`, progress)]);
  cfg = JSON.parse(new TextDecoder().decode(conf));
  session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] });
  // Einmal warmlaufen lassen: der erste echte Satz kommt dann ohne Extra-Wartezeit
  await synth('Hallo.', 1).catch(() => {});
  voice = id;
}

// Text → Lautschrift-Nummern (espeak-ng); das Modul läuft pro Satz einmal durch
function phonemize(text) {
  return new Promise((resolve, reject) => {
    let out = null;
    createPiperPhonemize({
      wasmBinary: engine.phonWasm,
      getPreloadedPackage: () => engine.phonData,
      print: (line) => { try { out = JSON.parse(line).phoneme_ids; } catch { /* andere Ausgabe */ } },
      printErr: () => {},
      locateFile: (f) => ROOT + 'tts/' + f,
    }).then((m) => {
      m.callMain(['-l', cfg.espeak.voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
      if (out && out.length) resolve(out); else reject(new Error('Lautschrift fehlt'));
    }, reject);
  });
}

async function synth(text, rate) {
  const ids = await phonemize(text);
  const inf = cfg.inference || {};
  const feeds = {
    input: new ort.Tensor('int64', ids, [1, ids.length]),
    input_lengths: new ort.Tensor('int64', [ids.length]),
    scales: new ort.Tensor('float32', [inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) / Math.max(0.5, Math.min(2, rate || 1)), inf.noise_w ?? 0.8]),
  };
  if (cfg.num_speakers > 1) feeds.sid = new ort.Tensor('int64', [0]);
  const { output } = await session.run(feeds);
  return new Float32Array(output.data);
}

async function speak({ id, text, rate }) {
  const pcm = await synth(text, rate);
  postMessage({ t: 'audio', id, pcm, sampleRate: cfg.audio.sample_rate }, [pcm.buffer]);
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    try {
      if (loading) await loading;
      if (!session) throw new Error('Stimme nicht geladen');
      await speak(job);
    } catch (e) { postMessage({ t: 'error', id: job.id, message: String(e && e.message || e) }); }
  }
  busy = false;
}

self.onmessage = (e) => {
  const m = e.data || {};
  if (m.t === 'load') {
    if (voice === m.voice && session) { postMessage({ t: 'ready', voice }); return; }
    // Ladevorgänge nacheinander, falls schnell zwischen Stimmen gewechselt wird
    loading = (loading || Promise.resolve()).catch(() => {}).then(() => load(m.voice)).then(
      () => { loading = null; postMessage({ t: 'ready', voice }); },
      (err) => { loading = null; postMessage({ t: 'error', message: String(err && err.message || err) }); },
    );
  } else if (m.t === 'say') {
    queue.push(m); pump();
  } else if (m.t === 'clear') {
    const ids = queue.splice(0).map((j) => j.id);
    if (ids.length) postMessage({ t: 'dropped', ids });
  }
};
