// Service Worker: App offline verfügbar, Updates kommen beim nächsten Öffnen mit Netz.
// Löscht nur eigene Caches (Präfix "tutor-"), weil andere Apps auf derselben Domain liegen.
const CACHE = 'tutor-v7';
const VOICES = 'tutor-voices'; // Sprach-KI und Stimmen, verwaltet vom Sprach-Worker (js/tts-worker.js)
const WAIT = 3000; // so lange aufs Netz warten, dann aus dem Speicher (z. B. schlechtes WLAN)
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/board.js', 'js/layout.js', 'js/place.js', 'js/prompt.js', 'js/providers.js', 'js/speech.js', 'js/store.js', 'js/stream.js',
  'js/voice.js', 'js/tts-worker.js', 'js/avatar.js', 'js/deck.js', 'js/vendor/ts-fsrs.mjs', 'js/media.js', 'js/mindmap.js', 'js/listen.js', 'js/plan.js', 'tts/ort.wasm.min.js', 'tts/piper_phonemize.js',
  'avatars/kerstin.svg', 'avatars/thorsten.svg',
  'fonts/shantell-sans-latin.woff2', 'fonts/shantell-sans-latin-ext.woff2', 'fonts/atkinson-next-latin.woff2', 'fonts/atkinson-next-latin-ext.woff2',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('tutor-') && k !== CACHE && k !== VOICES).map((k) => caches.delete(k)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Nur eigene Dateien; KI-Anfragen und die anderen Apps der Domain nie anfassen
  if (url.origin !== location.origin || !url.pathname.startsWith(new URL('./', location).pathname)) return;
  // Große Dateien der Sprach-KI (bis 63 MB) nicht doppelt speichern: die legt der Sprach-Worker selbst ab
  if (/\/voices\/|\/tts\/.*\.(wasm|data)$/.test(url.pathname)) return;
  // Netz zuerst, damit Updates sofort ankommen. Hängt das Netz, nach WAIT aus dem Speicher;
  // das Update läuft im Hintergrund weiter und ist beim nächsten Öffnen da.
  const net = fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  });
  e.waitUntil(net.catch(() => {}));
  const fromCache = () => caches.match(req, { ignoreSearch: true })
    .then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined));
  e.respondWith(new Promise((resolve, reject) => {
    let done = false;
    const use = (p) => p.then((r) => { if (r && !done) { done = true; resolve(r); } return r; });
    const t = setTimeout(() => use(fromCache()), WAIT);
    net.then((r) => { clearTimeout(t); if (!done) { done = true; resolve(r); } })
      .catch(() => { clearTimeout(t); use(fromCache()).then((r) => { if (!r && !done) reject(new TypeError('offline')); }); });
  }));
});
