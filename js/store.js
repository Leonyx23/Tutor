// Einstellungen (localStorage) und Lektionen (IndexedDB) – alles bleibt auf diesem Gerät.

const P = 'tutor.';

export const DEFAULTS = {
  geminiKey: '', groqKey: '',
  voice: true, voiceURI: '', rate: 1, speed: 1, auto: true,
  lang: 'de', theme: 'auto', audience: 'mitschueler',
  about: 'Ich mache eine Ausbildung zur Physiotherapeutin, Schwerpunkt Anatomie und Physiologie.',
};

function read(k, d) { try { const v = localStorage.getItem(P + k); return v == null ? d : JSON.parse(v); } catch { return d; } }
function write(k, v) { try { localStorage.setItem(P + k, JSON.stringify(v)); } catch { /* voll oder gesperrt */ } }

export const settings = {
  get() { return { ...DEFAULTS, ...read('settings', {}) }; },
  set(patch) { const s = { ...this.get(), ...patch }; write('settings', s); return s; },
};

// Kleiner Speicher für den Router (Modelllisten, gesperrte Modelle)
export const routerStore = {
  get(k) { return read('router', {})[k]; },
  set(k, v) { const all = read('router', {}); all[k] = v; write('router', all); },
  clear() { write('router', {}); },
};

// ---------- IndexedDB ----------
// lessons: komplette Lektionen · meta: nur Titel/Art/Datum für Listen (schnell) · blobs: Originaldateien · cards: Karteikarten · plans: Prüfungspläne
let dbp = null;
const summary = (l) => ({ id: l.id, title: l.title, mode: l.mode, updated: l.updated, created: l.created, done: l.done, prompt: l.prompt, subject: l.subject || '', plan: l.plan || null });
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open('tutor', 5);
    r.onupgradeneeded = (ev) => {
      const d = r.result;
      if (!d.objectStoreNames.contains('lessons')) d.createObjectStore('lessons', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
      if (!d.objectStoreNames.contains('cards')) d.createObjectStore('cards', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('plans')) d.createObjectStore('plans', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('meta')) {
        const meta = d.createObjectStore('meta', { keyPath: 'id' });
        // vorhandene Lektionen einmalig in die Übersicht übernehmen
        if (ev.oldVersion > 0) {
          r.transaction.objectStore('lessons').openCursor().onsuccess = (e) => {
            const c = e.target.result;
            if (c) { meta.put(summary(c.value)); c.continue(); }
          };
        }
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(stores, mode, fn) {
  return db().then((d) => new Promise((res, rej) => {
    const t = d.transaction(stores, mode);
    let out;
    Promise.resolve(fn(t)).then((v) => { out = v; }, () => {});
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const lessons = {
  save(l) {
    l.updated = Date.now();
    const copy = structuredClone(l);
    return tx(['lessons', 'meta'], 'readwrite', (t) => { t.objectStore('lessons').put(copy); t.objectStore('meta').put(summary(copy)); });
  },
  get(id) { return tx('lessons', 'readonly', (t) => req(t.objectStore('lessons').get(id))); },
  async list() {
    const all = await tx('meta', 'readonly', (t) => req(t.objectStore('meta').getAll()));
    return (all || []).sort((a, b) => b.updated - a.updated);
  },
  remove(id) { return tx(['lessons', 'meta'], 'readwrite', (t) => { t.objectStore('lessons').delete(id); t.objectStore('meta').delete(id); }); },
  clear() { return tx(['lessons', 'meta'], 'readwrite', (t) => { t.objectStore('lessons').clear(); t.objectStore('meta').clear(); }); },
};

// Originaldateien (z. B. große PDFs), damit sie nach Ablauf bei Google neu hochgeladen werden können
export const blobs = {
  put(id, blob) { return tx('blobs', 'readwrite', (t) => req(t.objectStore('blobs').put(blob, id))); },
  get(id) { return tx('blobs', 'readonly', (t) => req(t.objectStore('blobs').get(id))); },
  remove(ids) { return tx('blobs', 'readwrite', (t) => { for (const id of [].concat(ids)) t.objectStore('blobs').delete(id); }); },
  clear() { return tx('blobs', 'readwrite', (t) => { t.objectStore('blobs').clear(); }); },
};

// Karteikarten (siehe deck.js)
export const cards = {
  all() { return tx('cards', 'readonly', (t) => req(t.objectStore('cards').getAll())).then((x) => x || []); },
  put(c) { return tx('cards', 'readwrite', (t) => { t.objectStore('cards').put(c); }); },
  add(list) { return tx('cards', 'readwrite', (t) => { const st = t.objectStore('cards'); for (const c of list) st.put(c); }); },
  remove(id) { return tx('cards', 'readwrite', (t) => { t.objectStore('cards').delete(id); }); },
  async removeLesson(lessonId) {
    const all = await this.all();
    return tx('cards', 'readwrite', (t) => { const st = t.objectStore('cards'); for (const c of all) if (c.lesson === lessonId) st.delete(c.id); });
  },
  clear() { return tx('cards', 'readwrite', (t) => { t.objectStore('cards').clear(); }); },
};

// Prüfungspläne (siehe plan.js)
export const plans = {
  all() { return tx('plans', 'readonly', (t) => req(t.objectStore('plans').getAll())).then((x) => (x || []).sort((a, b) => (a.exam < b.exam ? -1 : 1))); },
  get(id) { return tx('plans', 'readonly', (t) => req(t.objectStore('plans').get(id))); },
  put(p) { const copy = structuredClone(p); return tx('plans', 'readwrite', (t) => { t.objectStore('plans').put(copy); }); },
  remove(id) { return tx('plans', 'readwrite', (t) => { t.objectStore('plans').delete(id); }); },
  clear() { return tx('plans', 'readwrite', (t) => { t.objectStore('plans').clear(); }); },
};
