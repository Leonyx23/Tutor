import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// sw.js in einer nachgebauten Service-Worker-Umgebung laden
function loadSW({ fetchImpl, cached = {} }) {
  const handlers = {};
  const store = new Map(Object.entries(cached));
  const cache = { put: async (req, res) => { store.set(typeof req === 'string' ? req : req.url, res); }, addAll: async () => {} };
  const ctx = {
    self: { addEventListener: (t, fn) => { handlers[t] = fn; }, skipWaiting: () => {}, clients: { claim: () => {} } },
    location: new URL('https://leonyx23.github.io/Tutor/sw.js'),
    caches: {
      open: async () => cache,
      keys: async () => [],
      delete: async () => true,
      match: async (req) => store.get(typeof req === 'string' ? new URL(req, 'https://leonyx23.github.io/Tutor/').href : req.url) || undefined,
    },
    fetch: fetchImpl, URL, Promise, setTimeout, clearTimeout, console,
  };
  vm.runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), ctx);
  return { handlers, store };
}
function fire(handlers, url, mode = 'navigate') {
  let resp; const waits = [];
  handlers.fetch({ request: { url, method: 'GET', mode }, respondWith: (p) => { resp = p; }, waitUntil: (p) => waits.push(p) });
  return { resp, waits };
}
const res = (body) => ({ ok: true, body, clone() { return res(body); } });

test('Service Worker: hängt das Netz, kommt die App nach höchstens 3,5 s aus dem Speicher', async () => {
  const url = 'https://leonyx23.github.io/Tutor/index.html';
  const { handlers } = loadSW({ fetchImpl: () => new Promise(() => {}), cached: { [url]: res('alt') } });
  const { resp } = fire(handlers, url);
  const t0 = Date.now();
  const out = await Promise.race([resp, new Promise((r) => setTimeout(() => r('hängt'), 3500))]);
  assert.notEqual(out, 'hängt');
  assert.equal(out.body, 'alt');
  assert.ok(Date.now() - t0 >= 2500, 'erst nach kurzer Wartezeit auf das Netz');
});

test('Service Worker: mit Netz kommt die neue Fassung und landet im Speicher', async () => {
  const url = 'https://leonyx23.github.io/Tutor/js/app.js';
  const { handlers, store } = loadSW({ fetchImpl: async () => res('neu'), cached: { [url]: res('alt') } });
  const { resp } = fire(handlers, url, 'no-cors');
  assert.equal((await resp).body, 'neu');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(store.get(url).body, 'neu');
});

test('Service Worker: ohne Netz und ohne Speicher-Treffer gibt es für Seiten die Startseite', async () => {
  const url = 'https://leonyx23.github.io/Tutor/?x=1';
  const { handlers } = loadSW({ fetchImpl: async () => { throw new TypeError('offline'); }, cached: { 'https://leonyx23.github.io/Tutor/index.html': res('start') } });
  const { resp } = fire(handlers, url);
  assert.equal((await resp).body, 'start');
});

test('Service Worker: KI-Anfragen und fremde Seiten fasst er nicht an', () => {
  const { handlers } = loadSW({ fetchImpl: async () => res('x') });
  assert.equal(fire(handlers, 'https://generativelanguage.googleapis.com/v1beta/models').resp, undefined);
  assert.equal(fire(handlers, 'https://leonyx23.github.io/muskelatlas/index.html').resp, undefined);
});

test('Service Worker: Stimmdateien der Sprach-KI fasst er nicht an (die speichert der Sprach-Worker selbst)', () => {
  const { handlers } = loadSW({ fetchImpl: async () => res('x') });
  assert.equal(fire(handlers, 'https://leonyx23.github.io/Tutor/voices/de_DE-kerstin-medium.onnx', 'cors').resp, undefined);
  assert.equal(fire(handlers, 'https://leonyx23.github.io/Tutor/tts/piper_phonemize.data', 'cors').resp, undefined);
  assert.notEqual(fire(handlers, 'https://leonyx23.github.io/Tutor/tts/piper_phonemize.js', 'no-cors').resp, undefined);
});
