import { Board, handReady } from './board.js';
import { Router, TutorError, geminiUpload, needsUpload } from './providers.js';
import { ObjectStream } from './stream.js';
import { systemPrompt, toEvent, firstMessage, followUp, compose, LANGS, TEXT_MAX, AUDIENCE, planPrompt, planMessage } from './prompt.js';
import { settings, routerStore, lessons, blobs, cards, plans } from './store.js';
import { classifyFile, youtubeLinks, linkFile } from './media.js';
import { mindmapEls } from './mindmap.js';
import { listenScript, encodeWav, durationText } from './listen.js';
import { buildPlan, replan, todayItems, planDay, daysLeft, addDays, parseTopic, progress, topicsFromNotes, KIND } from './plan.js';
import { cardsFromLesson, grade, preview, queue, nextIndex, nextDue, dayEnd, RATING } from './deck.js';
import { Speaker, Listener, voicesFor, sentences, speakable } from './speech.js';
import { Piper, VOICES, isCached, anyCached, FIRST_MB, MORE_MB } from './voice.js';
import { mount as mountAvatar, useSpeaker } from './avatar.js';

const $ = (id) => document.getElementById(id);
function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtX = (v) => Number(v).toFixed(2).replace(/0$/, '').replace('.', ',') + ' ×';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

const MODE_NAME = { topic: 'Thema', exam: 'Prüfung', homework: 'Hausaufgabe', feynman: 'Erklären' };
const PLACEHOLDER = {
  topic: 'Was möchtest du verstehen?',
  exam: 'Welches Thema kommt dran? Häng Skript, Fotos, Aufnahmen oder Videos an, oder füg einen YouTube-Link ein.',
  homework: 'Schreib die Aufgabe ab oder fotografiere sie.',
  feynman: 'Welches Thema erklärst du? Häng gern dein Skript an, dann prüfe ich damit.',
};
const EXAMPLES = {
  topic: ['Wie funktioniert die Muskelpumpe?', 'Was macht die Rotatorenmanschette?', 'Wie läuft die Blutgerinnung ab?', 'Wie entsteht ein Aktionspotenzial?'],
  exam: ['Herzzyklus: Systole und Diastole', 'Plexus brachialis und seine Nerven', 'Niere: Filtration und Rückresorption', 'Kniegelenk: Bänder und Menisken'],
  homework: ['Berechne das Herzzeitvolumen bei einer Herzfrequenz von 70 pro Minute und 80 ml Schlagvolumen.', 'Welche Muskeln arbeiten bei der Kniebeuge exzentrisch?', 'Ordne die Hirnnerven I bis XII ihren Aufgaben zu.'],
  feynman: ['Der Herzzyklus', 'Die Muskelpumpe', 'Aufbau des Kniegelenks', 'Wie ein Reflex abläuft'],
};
// Schnellknöpfe in der Lektion, je nach Art
const QUICK = {
  feynman: [['done', 'Ich bin fertig'], ['stuck', 'Ich komme nicht weiter'], ['slower', 'Langsamer']],
  other: [['retry', 'Anders erklären'], ['example', 'Beispiel aus der Praxis'], ['slower', 'Langsamer']],
};
const QUICK_SAY = { retry: 'Erklär das bitte anders.', example: 'Gib mir ein Beispiel aus der Praxis.', done: 'Ich bin fertig mit meiner Erklärung.', stuck: 'Ich komme gerade nicht weiter.' };

const piper = new Piper();
const speaker = new Speaker(piper);
useSpeaker(speaker);
const listener = new Listener();
const S = { mode: 'topic', subjects: [], listFilter: '', audience: settings.get().audience, files: [], session: null, pendingStart: false, starting: false };

// ---------------- Einstellungen anwenden ----------------
function applySettings() {
  const s = settings.get();
  speaker.enabled = s.voice; speaker.rate = s.rate; speaker.voiceURI = s.voiceURI;
  speaker.lang = (LANGS[s.lang] || LANGS.de).tts;
  board.speed = s.speed;
  document.documentElement.dataset.theme = s.theme === 'auto' ? '' : s.theme;
  // Statusleiste passend zur gewählten Darstellung (nicht nur zur Systemeinstellung)
  const tc = { light: '#EDF0F3', dark: '#151A1B' };
  $('tcLight').content = tc[s.theme] || tc.light; $('tcDark').content = tc[s.theme] || tc.dark;
  $('vRate').textContent = fmtX(s.rate); $('vSpeed').textContent = fmtX(s.speed);
  document.documentElement.lang = s.lang || 'de';
  updateTutorHead();
}

// Kopf der Lektion: Avatar der gewählten natürlichen Stimme (nur wenn vorgelesen wird)
let headVoice = null;
function updateTutorHead() {
  const s = settings.get();
  const id = s.voice && s.voiceURI.startsWith('piper:') ? s.voiceURI.slice(6) : '';
  if (id === headVoice) return;
  headVoice = id;
  $('avaName').textContent = id && VOICES[id] ? VOICES[id].name : '';
  mountAvatar($('ava'), id, { face: true }).then((ok) => { if (headVoice === id) $('tutorHead').hidden = !ok; });
}
function tutorState(t) { $('avaState').textContent = t; }

// ---------------- Tafel ----------------
const board = new Board($('board'), { onChange: updatePager });
function updatePager(cur, n) {
  $('pgInfo').textContent = n > 1 ? `Seite ${cur + 1} von ${n}` : 'Seite 1';
  $('pgPrev').disabled = cur <= 0;
  $('pgNext').disabled = cur >= n - 1;
}
$('pgPrev').onclick = () => board.showPage(board.cur - 1);
$('pgNext').onclick = () => board.showPage(board.cur + 1);
let zoom = 1;
function setZoom(z) {
  zoom = Math.max(1, Math.min(3, z));
  $('board').style.width = zoom === 1 ? '' : zoom * 100 + '%';
}
$('fullscreen').onclick = () => {
  const on = !$('boardWrap').classList.contains('fs');
  $('boardWrap').classList.toggle('fs', on);
  document.body.classList.toggle('noscroll', on);
  $('fullscreen').querySelector('use').setAttribute('href', on ? '#i-shrink' : '#i-expand');
  $('fullscreen').setAttribute('aria-label', on ? 'Tafel verkleinern' : 'Tafel groß anzeigen');
  if (!on) setZoom(1);
};
$('zoomIn').onclick = () => setZoom(zoom + 0.5);
$('zoomOut').onclick = () => setZoom(zoom - 0.5);

// ---------------- Kleinkram ----------------
let toastT;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), Math.max(2800, msg.length * 60)); // lange Hinweise länger zeigen
}
function shortTitle(text) {
  const w = String(text).replace(/\s+/g, ' ').trim().split(' ');
  return w.slice(0, 7).join(' ') + (w.length > 7 ? ' …' : '');
}
function fmtDate(ts) {
  const d = new Date(ts), now = new Date();
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return 'heute, ' + time;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'gestern, ' + time;
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
}

// ---------------- Verlauf (Transkript) ----------------
const T = $('transcript');
function atBottom() { return T.scrollHeight - T.scrollTop - T.clientHeight < 80; }
function addItem(li) {
  const stick = atBottom();
  T.appendChild(li);
  if (stick || li.classList.contains('me')) li.scrollIntoView({ block: 'end', behavior: reduced ? 'auto' : 'smooth' });
  return li;
}
function addMe(text, files = []) {
  const li = h('li', 'msg me');
  if (text) li.appendChild(h('p', '', text));
  if (files.length) {
    const u = h('ul', 'fchips');
    for (const f of files) u.appendChild(h('li', '', f));
    li.appendChild(u);
  }
  return addItem(li);
}
function addTutor(text, page) {
  const li = h('li', 'msg tutor');
  li.dataset.page = page;
  const b = h('button', '', text);
  b.type = 'button';
  b.title = 'Zu dieser Tafelseite';
  b.onclick = () => board.showPage(Number(li.dataset.page));
  li.appendChild(b);
  return addItem(li);
}
function addDivider(text) { return addItem(h('li', 'divider', text)); }
function addSys(text, actions = []) {
  const li = h('li', 'msg sys');
  li.appendChild(h('p', '', text));
  if (actions.length) {
    const row = h('div', 'actions');
    for (const [label, fn] of actions) {
      const b = h('button', 'secondary', label); b.type = 'button';
      b.onclick = () => { li.remove(); fn(); };
      row.appendChild(b);
    }
    li.appendChild(row);
  }
  return addItem(li);
}

// Denkanzeige auf der Tafel
let thinkT = [];
function showThinking(on) {
  thinkT.forEach(clearTimeout); thinkT = [];
  $('thinking').hidden = !on;
  tutorState(on ? 'überlegt …' : '');
  if (on) {
    $('thinkText').textContent = 'Ich überlege …';
    thinkT.push(setTimeout(() => { $('thinkText').textContent = 'Ich plane das Tafelbild …'; }, 6000));
    thinkT.push(setTimeout(() => { $('thinkText').textContent = 'Dauert etwas länger, gleich geht es los …'; }, 18000));
  }
}

function setPlayBtn(paused, label) {
  const b = $('playPause');
  b.querySelector('use').setAttribute('href', paused ? '#i-play' : '#i-pause');
  b.setAttribute('aria-label', label || (paused ? 'Weiter' : 'Anhalten'));
  b.title = b.getAttribute('aria-label');
}
function setWaitingUI(on) {
  const fey = S.session?.l.mode === 'feynman';
  $('r').placeholder = on ? (fey ? 'Deine Erklärung …' : 'Deine Antwort …') : 'Dazwischenfragen …';
  tutorState(on ? (fey ? 'hört zu' : 'wartet auf deine Antwort') : '');
  $('reply').classList.toggle('waiting', on);
}

// ---------------- Lektion (Ablauf) ----------------
// Eine Datei zur Gemini-Files-API hochladen (Lektionen und Prüfungspläne); klappt das nicht, Plan B: direkt mitschicken
async function uploadFile(f, key, { blob, signal, onProgress }) {
  try {
    const up = await geminiUpload({ key, blob, mime: f.mime, name: f.name, signal, onProgress });
    delete f.data;
    Object.assign(f, up);
  } catch (e) {
    const inlineMax = (f.mime === 'application/pdf' ? 50 : 100) * 1024 * 1024 * 0.74;
    if ((e.code === 'upload_blocked' || e.code === 'upload_failed') && blob.size <= inlineMax) f.data = await blobToB64(blob);
    else throw e;
  }
}

class Session {
  constructor(lesson) {
    this.l = lesson;
    this.main = [...(lesson.pending || [])];
    this.ins = [];
    this.mainStreaming = false; this.insStreaming = false;
    this.paused = false; this.hiddenPause = false;
    this.waiting = !!lesson.waiting;
    this.running = false;
    this.mainPage = lesson.mainPage || 0;
    this.insPage = 0;
    this.lastSrc = 'main';
    this.lastSay = '';
    this.ctrls = new Set();
    this.wakeFn = null;
    this.afterShown = false;
    this.blobCache = new Map();
    this.uploads = new Map(); // laufende Uploads je Datei, damit nichts doppelt hochgeladen wird
    this.dead = false;        // gelöscht: nie wieder speichern
    this.mainFailed = false;
  }

  // Große Dateien zu Google hochladen (beim ersten Mal und wenn sie nach 48 Stunden abgelaufen sind)
  async prepareFiles(signal) {
    const s = settings.get();
    const files = this.l.first.files || [];
    const todo = files.filter((f) => !f.gone && needsUpload(f, s.geminiKey));
    if (!todo.length) return;
    if (!s.geminiKey) throw new TutorError('needs_gemini', 'Für Fotos, PDFs, Aufnahmen und Videos braucht es Gemini');
    for (const f of todo) {
      let job = this.uploads.get(f.id);
      if (!job) {
        job = this.uploadOne(f, s.geminiKey, signal).finally(() => this.uploads.delete(f.id));
        this.uploads.set(f.id, job);
      }
      await job;
    }
    this.saveSoon();
  }

  async uploadOne(f, key, signal) {
    const blob = this.blobCache.get(f.id) || await blobs.get(f.id).catch(() => null);
    if (!blob) { f.gone = true; addSys(`${f.name} ist auf diesem Gerät nicht mehr gespeichert. Ich antworte ohne die Datei.`); return; }
    const li = h('li', 'msg sys progress');
    const p = h('p', '', `Lade ${f.name} hoch …`);
    const bar = h('div', 'bar'); const fill = h('span'); bar.appendChild(fill);
    li.append(p, bar); addItem(li);
    try {
      await uploadFile(f, key, { blob, signal, onProgress: (q) => { p.textContent = `Lade ${f.name} hoch … ${Math.round(q * 100)} %`; fill.style.width = (q * 100).toFixed(1) + '%'; } });
    } finally { li.remove(); }
  }

  wake() { const f = this.wakeFn; this.wakeFn = null; if (f) f(); }
  sleep() { return new Promise((r) => { this.wakeFn = r; }); }
  get streaming() { return this.mainStreaming || this.insStreaming; }

  saveSoon() {
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => this.saveNow(), 500);
  }
  saveNow() {
    clearTimeout(this.saveT);
    if (this.dead) return Promise.resolve();
    const l = this.l;
    l.pending = this.main.filter((e) => !e.replay);
    l.waiting = this.waiting;
    l.mainPage = this.mainPage;
    // Die Tafel gehört nur der Lektion, die gerade angezeigt wird
    if (!this.replaying && S.session === this) l.pages = board.snapshot();
    return lessons.save(l).catch(() => toast('Speichern hat nicht geklappt'));
  }

  async request(follow, target) {
    const s = settings.get();
    if (target === 'main') this.mainFailed = false;
    const router = new Router({ keys: { gemini: s.geminiKey, groq: s.groqKey }, store: routerStore });
    const ctrl = new AbortController();
    this.ctrls.add(ctrl);
    const flag = target === 'main' ? 'mainStreaming' : 'insStreaming';
    this[flag] = true;
    try { await this.prepareFiles(ctrl.signal); } catch (e) {
      this[flag] = false; this.ctrls.delete(ctrl);
      if (e.code !== 'aborted') this.fail(e, follow, target);
      this.wake(); this.run();
      return;
    }
    const messages = compose(this.l.first, this.l.turns, follow);
    showThinking(true);
    const parser = new ObjectStream();
    let count = 0, raw = '';
    try {
      const onSwitch = () => {
        if ($('thinking').hidden) return;
        showThinking(true);
        $('thinkText').textContent = 'Dieses Modell ist gerade ausgelastet, ich nehme ein anderes …';
      };
      const info = await router.stream({ system: systemPrompt({ mode: this.l.mode, lang: s.lang, about: s.about, audience: this.l.audience, subjects: S.subjects, listen: !!this.l.listen }), messages, onSwitch }, (txt) => {
        raw += txt;
        for (const obj of parser.push(txt)) {
          const ev = toEvent(obj);
          if (!ev) continue;
          count++;
          this.accept(ev, target);
        }
      }, ctrl.signal);
      this.l.model = (info.provider === 'gemini' ? 'Gemini' : 'Groq') + ` (${info.model})`;
      if (!count) {
        // Antwort ohne Tafel-Format: wenigstens als gesprochenen Text zeigen
        const plain = raw.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```\w*/g, '').trim();
        if (plain.length > 15) this.accept({ type: 'step', say: plain.slice(0, 1500), draw: [] }, target);
        else this.fail({ code: 'format' }, follow, target);
      }
    } catch (e) {
      if (e.code !== 'aborted' && e.name !== 'AbortError') this.fail(e, follow, target, count);
    } finally {
      this[flag] = false;
      this.ctrls.delete(ctrl);
      if (!this.streaming && !this.main.length && !this.ins.length) showThinking(false);
      this.wake();
      this.run();
      this.saveSoon();
    }
  }

  accept(ev, target) {
    if (ev.type === 'meta') {
      if (ev.title && !this.l.titled) { this.l.title = ev.title; this.l.titled = true; $('lTitle').textContent = ev.title; }
      if (ev.subject && !this.l.subject) this.l.subject = ev.subject;
      return;
    }
    if (ev.type === 'notes') { if (target === 'main') this.l.notes = ev; return; }
    if (ev.type === 'quiz') { if (target === 'main' && ev.q.length) this.l.quiz = ev; return; }
    if (ev.type === 'cards') { if (target === 'main' && ev.c.length) this.l.cards = ev.c; return; }
    if (ev.type === 'map') {
      if (target !== 'main' || this.l.map) return;
      this.l.map = ev;
      // als eigene letzte Tafelseite, fertig angeordnet (nicht noch einmal umplanen)
      ev = { type: 'step', newPage: true, say: 'Hier ist alles noch einmal auf einen Blick.', draw: mindmapEls(ev), noPlan: true, mindmap: true };
    }
    if (ev.type === 'end') return;
    ev.src = target;
    (target === 'main' ? this.main : this.ins).push(ev);
    this.wake();
    this.run();
  }

  async run() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        if (this.paused || this.waiting || S.session !== this) break;
        let ev = this.ins.shift();
        if (!ev && this.insStreaming) { await this.sleep(); continue; }
        if (!ev) ev = this.main.shift();
        if (!ev) {
          if (this.mainStreaming) { await this.sleep(); continue; }
          this.finish();
          break;
        }
        await this.play(ev);
        if (ev.type === 'ask' && !ev.replay) { this.waiting = true; setWaitingUI(true); setPlayBtn(true, 'Antworte unten im Feld'); this.saveSoon(); break; }
        if (!settings.get().auto && !this.l.listen && !this.paused && (this.main.length || this.ins.length || this.streaming)) {
          this.paused = true; setPlayBtn(true, 'Nächster Schritt');
        }
      }
    } finally {
      this.running = false;
    }
  }

  async play(ev) {
    showThinking(false);
    // Nach einer Zwischenfrage zurück zur Lektion
    if (ev.src === 'main' && this.lastSrc === 'ins') addDivider('Weiter mit der Lektion');
    let target = ev.replay ? board.cur : ev.src === 'main' ? this.mainPage : this.insPage;
    if (target >= board.pages.length) target = board.pages.length - 1;
    if (ev.newPage && !board.isEmpty(target)) { board.newPage(); target = board.cur; }
    else if (board.cur !== target) board.showPage(target);
    if (ev.src === 'main') this.mainPage = board.cur; else this.insPage = board.cur;
    this.lastSrc = ev.src;
    this.lastSay = ev.say || this.lastSay;
    const li = ev.say ? addTutor(ev.say, board.cur) : null;
    if (li) li.classList.add('now');
    if (ev.say) tutorState('erklärt …');
    const spoken = speaker.speak(ev.say);
    // erst die Sätze dieses Schritts, dann schon den nächsten Schritt vorrechnen (natürliche Stimme)
    const ahead = this.ins[0] || this.main[0];
    if (ahead) speaker.prefetch(ahead.say);
    const [, els] = await Promise.all([spoken, board.draw(ev.draw, { animate: !reduced, plan: !ev.replay && !ev.noPlan })]);
    if (ev.mindmap) this.l.mapPage = board.cur;
    if (li) { li.classList.remove('now'); li.dataset.page = board.cur; }
    if (ev.say) tutorState('');
    if (ev.src === 'main') this.mainPage = board.cur; else this.insPage = board.cur;
    if (!ev.replay) {
      this.l.script.push({ type: ev.type, say: ev.say, page: board.cur, els, src: ev.src });
      if (ev.say) this.l.turns.push({ who: 'tutor', text: ev.say, page: board.cur });
      this.saveSoon();
    }
    if (!this.paused) await delay(320);
  }

  pause(auto = false) {
    if (this.paused) return;
    this.paused = true; this.autoPaused = auto;
    speaker.stop(); board.skip();
    setPlayBtn(true);
  }
  resume() {
    this.autoPaused = false;
    if (!this.paused) { this.run(); return; }
    this.paused = false;
    setPlayBtn(false);
    speaker.unlock();
    this.run();
  }

  ask(kind, text, shown) {
    const turn = kind === 'done' || kind === 'stuck'; // nur wenn die Lernende gerade dran ist
    if (turn && !this.waiting) { toast('Warte kurz, bis du wieder dran bist.'); return; }
    addMe(shown ?? text);
    this.l.turns.push({ who: 'me', text: shown ?? text });
    if (this.waiting) {
      this.waiting = false; setWaitingUI(false);
      this.paused = false; setPlayBtn(false);
      this.request(followUp({ kind: turn ? kind : 'answer', text, board: board.describe() }), 'main');
      this.run();
      return;
    }
    speaker.stop(); board.skip();
    this.insPage = board.cur;
    this.request(followUp({ kind, text, last: this.lastSay, board: board.describe() }), 'ins');
    this.paused = false; this.autoPaused = false; setPlayBtn(false);
    this.run();
  }

  askQuiz(i) {
    const q = this.l.quiz.q[i];
    const chosen = this.l.quizState[i];
    const shown = `Erklär mir bitte Frage ${i + 1} nochmal.`;
    addMe(shown);
    this.l.turns.push({ who: 'me', text: shown });
    speaker.stop(); board.skip();
    this.insPage = board.cur;
    this.ended = false;
    this.request(followUp({ kind: 'quiz', text: q.q, chosen: q.o[chosen], right: q.o[q.a] }), 'ins');
    this.paused = false; setPlayBtn(false);
    this.run();
  }

  finish() {
    showThinking(false);
    this.replaying = false;
    const played = this.l.script.length > 0;
    setPlayBtn(true, played ? 'Von vorn abspielen' : 'Nichts zum Abspielen');
    this.ended = true;
    // fertig nur, wenn wirklich etwas erklärt wurde und keine Antwort abgebrochen ist
    this.l.done = played && !this.mainFailed;
    if (!this.afterShown && (this.l.notes || this.l.quiz)) { this.afterShown = true; renderAfter(this); }
    if (this.l.done && !this.l.cardsSaved && !this.dead) this.saveCards();
    if (this.l.plan && this.l.done && !this.l.planDone && !this.dead) { this.l.planDone = true; this.saveSoon(); markPlanDone(this); }
    if (this.l.mode === 'feynman' && S.session === this) renderQuick(this.l);
    if (this.l.listen && this.l.done && !this.listenOffered && S.session === this) {
      this.listenOffered = true;
      addSys('Die Hörstunde ist fertig. Als Audiodatei läuft sie auch mit gesperrtem Bildschirm weiter.', [['Als Audio anhören', () => openListen(this)]]);
    }
    this.saveSoon();
  }

  // Karteikarten der fertigen Lektion in die tägliche Wiederholung (einmal pro Lektion)
  async saveCards() {
    const l = this.l;
    const list = cardsFromLesson(l, new Date(), l.mode === 'feynman' ? 'feynman' : 'lesson');
    l.cardsSaved = true;
    if (!list.length) return;
    try { await cards.add(list); } catch { l.cardsSaved = false; toast('Die Karteikarten ließen sich nicht speichern.'); return; }
    this.saveSoon();
    if (S.session !== this) return;
    const n = list.length === 1 ? 'Eine Karteikarte' : `${list.length} Karteikarten`;
    addSys(`${n} gespeichert${l.mode === 'feynman' ? ', vor allem zu deinen Lücken' : ''}. Ab morgen kommen sie in deine tägliche Wiederholung.`,
      [['Jetzt schon üben', () => { location.hash = '#/wiederholen/' + l.id; }]]);
  }

  fail(e, follow, target, count = 0) {
    showThinking(false);
    if (target === 'main') this.mainFailed = true;
    const retry = () => this.request(follow, target);
    const s = settings.get();
    if (e.partial || (count > 0 && e.code !== 'quota')) {
      addSys('Die Antwort ist mittendrin abgebrochen.', [['Weitermachen', () => this.request(followUp({ kind: 'continue', board: board.describe() }), target)]]);
      return;
    }
    switch (e.code) {
      case 'file_gone':
        for (const f of this.l.first.files || []) if (f.uri && !f.link) { delete f.uri; delete f.expires; }
        if (!this.fileRetry) { this.fileRetry = true; this.request(follow, target).finally(() => { this.fileRetry = false; }); return; }
        addSys('Google findet die hochgeladene Datei nicht mehr.', [['Nochmal hochladen', retry]]);
        break;
      case 'too_big': addSys('Die Datei ist für Google zu groß.'); break;
      case 'upload_failed': case 'upload_blocked': addSys(`Das Hochladen hat nicht geklappt${e.message ? ': ' + e.message : '.'}`, [['Nochmal versuchen', retry]]); break;
      case 'no_key': addSys('Es ist noch kein Schlüssel eingetragen.', [['Einrichten', () => openSetup()]]); break;
      case 'bad_key': addSys(`Der ${e.provider === 'groq' ? 'Groq' : 'Gemini'}-Schlüssel wird abgelehnt. Prüf ihn in den Einstellungen.`, [['Einstellungen', () => openSettings()], ['Nochmal versuchen', retry]]); break;
      case 'needs_gemini': addSys('Fotos, PDFs, Aufnahmen und Videos kann nur Gemini lesen, und Gemini antwortet gerade nicht. Versuch es später nochmal oder schreib die Aufgabe ab.', [['Nochmal versuchen', retry]]); break;
      case 'link_bad':
        addSys('Gemini konnte das YouTube-Video nicht öffnen. Es geht nur mit öffentlichen Videos (nicht privat, nicht „nicht gelistet“).', [['Ohne das Video weiter', () => {
          for (const f of this.l.first.files || []) if (f.link) f.gone = true;
          this.saveSoon(); retry();
        }]]);
        break;
      case 'quota': {
        const at = e.resetAt ? new Date(e.resetAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : null;
        addSys(`Die kostenlosen Anfragen sind für heute aufgebraucht.${at ? ` Ab ${at} Uhr geht es wieder.` : ''}${s.groqKey ? '' : ' Mit einem Groq-Schlüssel als Reserve geht es meist weiter.'}`,
          s.groqKey ? [['Nochmal versuchen', retry]] : [['Groq eintragen', () => openSettings()], ['Nochmal versuchen', retry]]);
        break;
      }
      case 'busy':
        addSys(`Gemini ist gerade überlastet (bei Google ist viel los). Meist geht es nach ein paar Minuten wieder.${s.groqKey ? '' : ' Mit einem Groq-Schlüssel als Reserve geht es oft sofort weiter.'}`,
          s.groqKey ? [['Nochmal versuchen', retry]] : [['Groq eintragen', () => openSettings()], ['Nochmal versuchen', retry]]);
        break;
      case 'rate': {
        const sec = Math.max(5, Math.min(120, e.retryAfter || 60));
        addSys(`Gerade zu viele Anfragen auf einmal. In etwa ${sec} Sekunden geht es wieder.`, [['Nochmal versuchen', retry]]);
        break;
      }
      case 'tokens':
        addSys('Das ist zu viel auf einmal für die kostenlose Stufe von Gemini (Grenze pro Minute). Häng am besten nur das passende Kapitel oder ein kürzeres Stück der Aufnahme an, oder versuch es in einer Minute nochmal.', [['Nochmal versuchen', retry]]);
        break;
      case 'format': addSys('Die Antwort kam in einem Format, das ich nicht zeichnen kann.', [['Nochmal versuchen', retry]]); break;
      default: {
        const offline = e instanceof TypeError || !navigator.onLine;
        addSys(offline ? 'Keine Verbindung zum Internet.' : `Das hat nicht geklappt${e.message ? ': ' + e.message : '.'}`, [['Nochmal versuchen', retry]]);
      }
    }
  }

  replay() {
    this.pause();
    for (const c of this.ctrls) c.abort();
    board.reset();
    T.replaceChildren();
    renderPrompt(this.l);
    const evs = this.l.script.map((it, i, arr) => ({ type: 'step', say: it.say, draw: it.els, newPage: i > 0 && it.page !== arr[i - 1].page, src: 'main', replay: true }));
    this.mainPage = 0; this.lastSrc = 'main';
    this.replaying = true;
    this.main = [...evs, ...this.main.filter((e) => !e.replay)];
    this.afterShown = false;
    this.paused = false; setPlayBtn(false);
    speaker.unlock();
    this.run();
  }

  // save=false beim Löschen: danach wird nie wieder gespeichert
  stop(save = true) {
    if (save) this.saveNow(); else { this.dead = true; clearTimeout(this.saveT); }
    for (const c of this.ctrls) c.abort();
    speaker.stop(); board.skip();
  }
}

// ---------------- Notizen und Quiz ----------------
function renderAfter(sess) {
  const l = sess.l;
  if (l.notes && (l.notes.points.length || l.notes.terms.length)) {
    const li = h('li', 'card notes');
    li.appendChild(h('h3', '', 'Notizen'));
    if (l.notes.points.length) {
      const ul = h('ul', 'points');
      for (const p of l.notes.points) ul.appendChild(h('li', '', p));
      li.appendChild(ul);
    }
    if (l.notes.terms.length) {
      const dl = h('dl', 'terms');
      for (const t of l.notes.terms) { dl.appendChild(h('dt', '', t.term)); dl.appendChild(h('dd', '', t.def)); }
      li.appendChild(dl);
    }
    const row = h('div', 'actions');
    const b = h('button', 'secondary', 'Notizen kopieren'); b.type = 'button';
    b.onclick = () => copyNotes(l);
    row.appendChild(b);
    const au = h('button', 'secondary', 'Als Audio anhören'); au.type = 'button';
    au.onclick = () => openListen(sess);
    row.appendChild(au);
    if (l.mapPage != null) {
      const m = h('button', 'secondary', 'Mindmap ansehen'); m.type = 'button';
      m.onclick = () => { board.showPage(Math.min(l.mapPage, board.pages.length - 1)); $('board').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' }); };
      row.appendChild(m);
    }
    li.appendChild(row);
    addItem(li);
  }
  if (l.quiz && l.quiz.q.length) {
    l.quizState = l.quizState || {};
    const li = h('li', 'card quiz');
    li.appendChild(h('h3', '', 'Kurzes Quiz'));
    const score = h('p', 'score muted');
    const upd = () => {
      const answered = Object.keys(l.quizState).length;
      const right = l.quiz.q.filter((q, i) => l.quizState[i] === q.a).length;
      score.textContent = answered < l.quiz.q.length ? `${answered} von ${l.quiz.q.length} beantwortet` : `${right} von ${l.quiz.q.length} richtig`;
    };
    l.quiz.q.forEach((q, qi) => {
      const box = h('div', 'qitem');
      box.appendChild(h('p', 'qq', `${qi + 1}. ${q.q}`));
      const opts = h('div', 'opts');
      const why = h('div', 'why');
      const show = (chosen) => {
        opts.querySelectorAll('button').forEach((b, bi) => {
          b.disabled = true;
          b.classList.toggle('right', bi === q.a);
          b.classList.toggle('wrong', bi === chosen && chosen !== q.a);
        });
        why.replaceChildren();
        why.appendChild(h('p', chosen === q.a ? 'ok' : 'no', chosen === q.a ? 'Richtig.' : `Nicht ganz. Richtig ist: ${q.o[q.a]}`));
        if (q.why) why.appendChild(h('p', '', q.why));
        if (chosen !== q.a) {
          const b = h('button', 'secondary', 'An der Tafel erklären'); b.type = 'button';
          b.onclick = () => { b.disabled = true; sess.askQuiz(qi); };
          why.appendChild(b);
        }
      };
      q.o.forEach((o, oi) => {
        const b = h('button', 'opt', o); b.type = 'button';
        b.onclick = () => { l.quizState[qi] = oi; show(oi); upd(); sess.saveSoon(); };
        opts.appendChild(b);
      });
      box.appendChild(opts); box.appendChild(why);
      if (l.quizState[qi] != null) show(l.quizState[qi]);
      li.appendChild(box);
    });
    li.appendChild(score); upd();
    const reset = h('button', 'link', 'Quiz nochmal machen'); reset.type = 'button';
    reset.onclick = () => { l.quizState = {}; li.remove(); sess.afterShown = false; renderQuizOnly(sess); sess.saveSoon(); };
    li.appendChild(reset);
    addItem(li);
  }
}
function renderQuizOnly(sess) { const n = sess.l.notes; sess.l.notes = null; renderAfter(sess); sess.l.notes = n; sess.afterShown = true; }

function notesText(l) {
  const lines = [l.title || 'Lektion', ''];
  for (const p of l.notes?.points || []) lines.push('• ' + p);
  if (l.notes?.terms?.length) { lines.push(''); for (const t of l.notes.terms) lines.push(`${t.term}: ${t.def}`); }
  return lines.join('\n');
}
async function copyNotes(l) {
  if (!l.notes) { toast('Notizen gibt es am Ende der Lektion.'); return; }
  try { await navigator.clipboard.writeText(notesText(l)); toast('Notizen kopiert'); }
  catch { toast('Kopieren geht hier nicht'); }
}

// ---------------- Ansichten ----------------
function show(view) {
  if (document.body.dataset.view === 'review' && view !== 'review') speaker.stop();
  for (const v of ['home', 'lesson', 'list', 'review', 'plan']) $(v).hidden = v !== view;
  document.body.dataset.view = view;
  if (view !== 'lesson' && S.session) {
    if (!S.session.paused) { S.session.pause(true); S.session.hiddenPause = true; }
    speaker.stop();
    if ($('boardWrap').classList.contains('fs')) $('fullscreen').click();
  }
  window.scrollTo(0, 0);
}

function renderPrompt(l) {
  const files = l.fileNames || [];
  addMe(l.prompt || (files.length ? '' : '…'), files);
}

function openLesson(sess, { fresh = false } = {}) {
  const l = sess.l;
  $('lTitle').textContent = l.title || 'Lektion';
  renderQuick(l);
  show('lesson');
  if (fresh || S.session !== sess || !sess.rendered) {
    T.replaceChildren();
    if (fresh) board.reset();
    else board.load(l.pages);
    renderPrompt(l);
    for (const t of l.turns) {
      if (t.who === 'me') addMe(t.text);
      else addTutor(t.text, t.page ?? 0);
    }
    S.session = sess;
    sess.rendered = true;
    setWaitingUI(sess.waiting);
    if (!fresh) {
      if (sess.main.length) { setPlayBtn(true, 'Weiter abspielen'); sess.paused = true; addSys('Die Lektion war unterbrochen.', [['Weiter abspielen', () => sess.resume()]]); }
      else if (sess.waiting) setPlayBtn(true);
      else { sess.ended = true; setPlayBtn(true, 'Von vorn abspielen'); if (l.notes || l.quiz) { sess.afterShown = true; renderAfter(sess); } }
    } else setPlayBtn(false);
    T.scrollTop = T.scrollHeight;
  } else if (sess.hiddenPause) {
    sess.hiddenPause = false;
    sess.resume();
  }
}

// Im Erklär-Modus eigene Knöpfe, solange die Runde läuft; danach die üblichen (Rückmeldung anders erklären usw.)
function renderQuick(l) {
  const q = $('quick'); q.replaceChildren();
  for (const [k, label] of QUICK[l.mode === 'feynman' && !l.done ? 'feynman' : 'other']) {
    const b = h('button', 'chip', label); b.type = 'button'; b.dataset.quick = k;
    q.appendChild(b);
  }
}

async function route() {
  const hash = location.hash;
  const rv = /^#\/wiederholen(?:\/([\w-]+))?$/.exec(hash);
  if (rv) { openReview(rv[1] || null); return; }
  const m = /^#\/l\/([\w-]+)/.exec(hash);
  if (m) {
    if (S.session && S.session.l.id === m[1]) { openLesson(S.session); return; }
    const l = await lessons.get(m[1]).catch(() => null);
    if (!l) { location.hash = '#/'; return; }
    if (S.session) S.session.stop();
    const sess = new Session(l);
    S.session = sess;
    openLesson(sess);
    return;
  }
  if (hash === '#/lektionen') { show('list'); renderList(); return; }
  if (hash === '#/plan') { show('plan'); renderPlans(); return; }
  show('home');
  renderRecent();
  renderDue();
  renderPlanStrip();
}
addEventListener('hashchange', route);

// ---------------- Start ----------------
function setMode(mode) {
  S.mode = mode;
  document.querySelectorAll('.mode').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
  $('q').placeholder = PLACEHOLDER[mode];
  $('audience').hidden = mode !== 'feynman';
  $('listenRow').hidden = mode === 'feynman' || mode === 'homework';
  $('start').textContent = mode === 'feynman' ? 'Los, ich erkläre' : 'Lektion starten';
  const ex = $('examples'); ex.replaceChildren();
  for (const t of EXAMPLES[mode]) {
    const b = h('button', 'chip', t); b.type = 'button';
    b.onclick = () => { $('q').value = t; fitQ(); $('q').focus(); };
    ex.appendChild(b);
  }
}
document.querySelectorAll('.mode').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
function setAudience(a) {
  S.audience = AUDIENCE[a] ? a : 'mitschueler';
  settings.set({ audience: S.audience });
  document.querySelectorAll('[data-aud]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.aud === S.audience)));
}
document.querySelectorAll('[data-aud]').forEach((b) => { b.onclick = () => setAudience(b.dataset.aud); });

function renderFileList(u, list) {
  u.replaceChildren();
  list.forEach((f, i) => {
    const li = h('li', '', f.size ? `${f.name}, ${fmtSize(f.size)}` : f.name);
    const x = h('button', 'x'); x.type = 'button'; x.setAttribute('aria-label', f.name + ' entfernen');
    x.innerHTML = '<svg class="ic"><use href="#i-x"/></svg>';
    x.onclick = () => { list.splice(i, 1); renderFileList(u, list); };
    li.appendChild(x); u.appendChild(li);
  });
}
function renderFiles() { renderFileList($('files'), S.files); }
const blobToB64 = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
async function imageToB64(file) {
  try {
    const bmp = await createImageBitmap(file);
    const sc = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // JPEG kennt kein Durchsichtig
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return { mime: 'image/jpeg', data: await blobToB64(blob) };
  } catch {
    return { mime: file.type || 'image/jpeg', data: await blobToB64(file) };
  }
}
const MAX_FILE = 2 * 1024 * 1024 * 1024; // Grenze der Gemini-Files-API
const fmtSize = (n) => (n >= 1024 * 1024 * 1024 ? (n / 1024 / 1024 / 1024).toFixed(1).replace('.', ',') + ' GB' : n >= 1024 * 1024 ? Math.round(n / 1024 / 1024) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
// Ausgewählte Dateien in eine Anhangliste übernehmen (Eingabefeld der Startseite und Prüfungsplan)
async function pickFiles(fileList, into) {
  for (const file of [...fileList]) {
    const name = file.name || 'Foto';
    try {
      if (file.size > MAX_FILE) { toast(`${name} ist zu groß (höchstens 2 GB)`); continue; }
      const { kind, mime } = classifyFile({ name, type: file.type });
      if (kind === 'image' && file.size <= 25 * 1024 * 1024) into.push({ name, ...(await imageToB64(file)) });
      // PDFs, große Fotos, Aufnahmen und Videos gehen über die Gemini-Files-API
      else if (kind === 'image' || kind === 'pdf' || kind === 'audio' || kind === 'video') into.push({ name, mime, kind, blob: file, size: file.size, id: uid() });
      else if (kind === 'text') {
        const text = await file.text();
        // Der Tutor liest pro Textdatei nur den Anfang (siehe TEXT_MAX in prompt.js); lieber sagen als still kürzen
        if (text.length > TEXT_MAX) toast(`${name} ist sehr lang. Ich lese nur den Anfang (etwa ${Math.round(TEXT_MAX / 3000)} Seiten). Als PDF geht mehr.`);
        into.push({ name, text });
      }
      else if (kind === 'office') toast(`${name}: bitte vorher als PDF speichern`);
      else toast(`${name}: bitte als PDF, Foto, Aufnahme, Video oder Textdatei anhängen`);
    } catch { toast(`${name} ließ sich nicht lesen`); }
  }
}
$('file').onchange = async (e) => { await pickFiles(e.target.files, S.files); e.target.value = ''; renderFiles(); };

// Anhänge in die Form bringen, in der sie in der Lektion (bzw. im Plan) gespeichert werden; große Originale in IndexedDB
async function fileRefs(files) {
  for (const f of files.filter((x) => x.blob)) {
    try { await blobs.put(f.id, f.blob); }
    catch { toast(`${f.name} passt nicht in den Gerätespeicher. Nach 2 Tagen müsstest du sie neu anhängen.`); }
  }
  return files.filter((f) => f.data || f.blob || f.link)
    .map(({ name, mime, data, id, size, kind, link, uri }) => (link ? { name, kind, link, uri } : data ? { name, mime, data } : { name, mime, id, size, kind }));
}

// YouTube-Links im Eingabefeld werden zu Anhängen (Gemini sieht sich öffentliche Videos selbst an)
function takeLinks() {
  const { urls, text } = youtubeLinks($('q').value);
  if (!urls.length) return 0;
  let added = 0;
  for (const u of urls) {
    if (S.files.some((f) => f.uri === u)) continue;
    if (S.files.filter((f) => f.link).length >= 3) { toast('Höchstens 3 YouTube-Videos pro Lektion'); break; }
    S.files.push(linkFile(u)); added++;
  }
  $('q').value = text; fitQ(); renderFiles();
  if (added) toast(added === 1 ? 'YouTube-Video angehängt' : `${added} YouTube-Videos angehängt`);
  return added;
}
$('q').addEventListener('input', (e) => { if (/^insertFrom(Paste|Drop)|insertReplacementText/.test(e.inputType || '')) takeLinks(); });

$('ask').onsubmit = (e) => { e.preventDefault(); startLesson(); };
// Eingabefeld wächst mit dem Text (statt Zieh-Griff, den es auf dem iPad nicht gibt)
function fitQ() { const q = $('q'); q.style.height = 'auto'; q.style.height = q.scrollHeight + 'px'; }
$('q').addEventListener('input', fitQ);
$('q').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); startLesson(); } });

async function startLesson() {
  if (S.starting) return;
  takeLinks();
  const text = $('q').value.trim();
  if (!text && !S.files.length) { toast('Schreib eine Frage oder häng eine Datei an.'); $('q').focus(); return; }
  const st = settings.get();
  if (!st.geminiKey && !st.groqKey) { S.pendingStart = true; openSetup(); return; }
  if (!st.geminiKey && S.files.some((f) => f.data || f.blob || f.link)) { toast('Für Fotos, PDFs, Aufnahmen, Videos und YouTube-Links brauchst du einen Gemini-Schlüssel.'); openSettings(); return; }
  speaker.unlock();
  S.starting = true;
  const btn = $('start'); const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Wird vorbereitet …';
  const files = S.files;
  try {
    const cache = new Map(files.filter((f) => f.blob).map((f) => [f.id, f.blob]));
    const refs = await fileRefs(files);
    await beginLesson({
      mode: S.mode, text, refs, texts: files.filter((f) => f.text != null), cache,
      title: text ? shortTitle(text) : 'Lektion zu ' + files[0].name, fileNames: files.map((f) => f.name),
      audience: S.mode === 'feynman' ? S.audience : undefined,
      listen: S.mode !== 'feynman' && S.mode !== 'homework' && $('listenNew').checked,
    });
    $('q').value = ''; fitQ(); S.files = []; renderFiles();
  } finally {
    S.starting = false; btn.disabled = false; btn.textContent = label;
  }
}

// Neue Lektion anlegen und starten (vom Eingabefeld oder aus dem Prüfungsplan)
async function beginLesson({ mode, text, refs = [], texts = [], cache = new Map(), title, fileNames = [], audience, listen, plan, subject }) {
  const first = firstMessage({ mode, text, texts, files: refs });
  const lesson = {
    id: uid(), created: Date.now(), mode, title, prompt: text, fileNames, first,
    turns: [], script: [], pages: [], notes: null, quiz: null, quizState: {}, done: false, model: '',
  };
  if (audience) lesson.audience = audience;
  if (listen) lesson.listen = true;
  if (plan) lesson.plan = plan;
  if (subject) lesson.subject = subject;
  await lessons.save(lesson).catch(() => toast('Die Lektion lässt sich auf diesem Gerät nicht speichern (Speicher voll?).'));
  if (S.session) S.session.stop();
  const sess = new Session(lesson);
  sess.blobCache = cache;
  S.session = sess;
  openLesson(sess, { fresh: true });
  history.pushState(null, '', '#/l/' + lesson.id);
  sess.request(null, 'main');
  sess.run();
  return sess;
}

// ---------------- Lektion: Bedienung ----------------
$('back').onclick = () => { if (history.length > 1 && /^#\/l\//.test(location.hash)) history.back(); else location.hash = '#/'; };
$('playPause').onclick = () => {
  const s = S.session; if (!s) return;
  if (s.ended && !s.main.length && !s.ins.length && !s.streaming) { s.ended = false; s.replay(); return; }
  if (s.waiting) { $('r').focus(); return; }
  if (s.paused) s.resume(); else s.pause();
};
$('reply').onsubmit = (e) => {
  e.preventDefault();
  const v = $('r').value.trim();
  if (!v || !S.session) return;
  $('r').value = '';
  S.session.ended = false;
  S.session.ask('question', v);
};
$('r').addEventListener('input', () => {
  const s = S.session;
  if (s && $('r').value && !s.paused && !s.waiting) s.pause(true);
});
$('r').addEventListener('blur', () => {
  const s = S.session;
  if (s && s.autoPaused && !$('r').value.trim() && !listener.active) setTimeout(() => { if (s.autoPaused && document.activeElement !== $('r')) s.resume(); }, 250);
});
$('quick').onclick = (e) => {
  const b = e.target.closest('[data-quick]'); const s = S.session;
  if (!b || !s) return;
  const k = b.dataset.quick;
  if (k === 'slower') {
    const st = settings.get();
    const rate = Math.max(0.7, +(st.rate - 0.1).toFixed(2)), speed = Math.max(0.6, +(st.speed - 0.2).toFixed(1));
    settings.set({ rate, speed }); applySettings();
    toast('Etwas langsamer');
    return;
  }
  if (!s.lastSay) { toast('Warte kurz, bis der erste Schritt da ist.'); return; }
  if (k === 'done' || k === 'stuck') { if (s.ended) { toast('Die Runde ist schon fertig.'); return; } s.ask(k, '', QUICK_SAY[k]); return; }
  s.ended = false;
  s.ask(k, s.lastSay, QUICK_SAY[k]);
};

// Mikrofon
function dictate(btn, onText, onEnd, continuous = false) {
  if (!listener.available) { toast('Diktieren geht in diesem Browser nicht. Nutze die Diktierfunktion der Tastatur.'); return; }
  if (listener.active) { listener.stop(); return; }
  const ok = listener.start((LANGS[settings.get().lang] || LANGS.de).tts, {
    continuous,
    onText,
    onEnd: (t) => { btn.classList.remove('rec'); onEnd && onEnd(t); },
    onError: (err) => { btn.classList.remove('rec'); if (err === 'not-allowed') toast('Bitte erlaube den Zugriff aufs Mikrofon.'); },
  });
  if (ok) btn.classList.add('rec');
}
$('micHome').onclick = () => {
  const base = $('q').value ? $('q').value.replace(/\s*$/, ' ') : '';
  dictate($('micHome'), (t) => { $('q').value = base + t; fitQ(); });
};
$('micLesson').onclick = () => {
  const s = S.session;
  if (s && s.waiting && s.l.mode === 'feynman') {
    // Längere Erklärung: weiter zuhören, Text landet im Feld, Senden tippt sie selbst
    if (listener.active) { listener.stop(); return; }
    speaker.stop();
    const base = $('r').value ? $('r').value.replace(/\s*$/, ' ') : '';
    dictate($('micLesson'), (t) => { $('r').value = base + t; }, () => { if ($('r').value.trim()) toast('Fertig? Dann tipp auf Senden.'); }, true);
    return;
  }
  if (s && !s.paused && !s.waiting) s.pause(true);
  speaker.stop();
  dictate($('micLesson'), (t) => { $('r').value = t; }, (t) => {
    if (t && S.session) { $('r').value = ''; S.session.ended = false; S.session.ask('question', t); }
    else if (s && s.autoPaused) s.resume();
  });
};

// Lektionsmenü
$('lMenuBtn').onclick = () => {
  const l = S.session?.l;
  const who = l?.mode === 'feynman' && AUDIENCE[l.audience] ? ` (${AUDIENCE[l.audience].name})` : '';
  $('lInfo').textContent = l ? `${MODE_NAME[l.mode]}${who}, begonnen ${fmtDate(l.created)}${l.model ? `. Erklärt mit ${l.model}.` : '.'}` : '';
  $('lMenu').showModal();
};
$('lMenu').addEventListener('close', async () => {
  const v = $('lMenu').returnValue; const s = S.session;
  $('lMenu').returnValue = '';
  if (!s) return;
  if (v === 'replay') { s.ended = false; s.replay(); }
  else if (v === 'notes') copyNotes(s.l);
  else if (v === 'cards') {
    if (!s.l.done) { toast('Karteikarten gibt es, wenn die Lektion fertig ist.'); return; }
    if (!s.l.cardsSaved) await s.saveCards();
    location.hash = '#/wiederholen/' + s.l.id;
  }
  else if (v === 'settings') openSettings();
  else if (v === 'listen') {
    if (!s.l.script.length) { toast('Es gibt noch nichts zum Anhören.'); return; }
    openListen(s);
  }
  else if (v === 'subject') {
    $('subjInput').value = s.l.subject || '';
    const dl = $('subjList'); dl.replaceChildren(...S.subjects.map((x) => { const o = document.createElement('option'); o.value = x; return o; }));
    $('subjDlg').showModal();
  }
  else if (v === 'delete') {
    if (!confirm('Diese Lektion und ihre Karteikarten löschen?')) return;
    s.stop(false); await removeLesson(s.l); S.session = null; location.hash = '#/'; toast('Lektion gelöscht');
  }
});

$('subjDlg').addEventListener('close', () => {
  const s = S.session;
  if ($('subjDlg').returnValue !== 'ok' || !s) return;
  const v = $('subjInput').value.trim().slice(0, 30);
  s.l.subject = v;
  s.saveNow().then(() => toast(v ? `Fach: ${v}` : 'Ohne Fach'));
  if (v && !S.subjects.includes(v)) S.subjects.push(v);
});

async function removeLesson(l) {
  const ids = [...(l.first?.files || []).filter((f) => !f.planFile).map((f) => f.id).filter(Boolean), 'audio-' + l.id]; // Unterlagen eines Plans bleiben
  if (ids.length) await blobs.remove(ids).catch(() => {});
  await cards.removeLesson(l.id).catch(() => {});
  await lessons.remove(l.id);
}

// ---------------- Hörfassung: ganze Lektion als Audiodatei ----------------
const LS = { job: 0, url: '', live: false };
function lsState(which) { for (const id of ['lsMake', 'lsPlay', 'lsNoVoice']) $(id).hidden = id !== which; }
const hashText = (t) => { let x = 5381; for (let i = 0; i < t.length; i++) x = (x * 33 + t.charCodeAt(i)) | 0; return (x >>> 0).toString(36); };

async function openListen(sess) {
  const l = sess.l;
  if (!sess.paused) sess.pause();
  speaker.stop();
  const job = ++LS.job;
  $('lsTitle').textContent = l.title || 'Lektion';
  $('listenDlg').showModal();
  const segs = listenScript(l);
  const voice = speaker.piperVoice;
  if (!voice || !piper.available || !(await isCached(voice))) {
    lsState('lsNoVoice'); $('lsLiveNow').hidden = true; $('lsLive').textContent = 'Live vorlesen';
    $('lsNoVoiceText').textContent = 'Für eine Audiodatei, die auch bei gesperrtem Bildschirm weiterläuft, brauchst du die natürliche Stimme Kerstin oder Thorsten (Einstellungen, Stimme). Mit der Gerätestimme kann ich die Lektion nur live vorlesen, solange der Bildschirm an ist.';
    LS.segs = segs;
    return;
  }
  const sig = `${voice}|${speaker.rate}|${hashText(segs.map((x) => x.text).join('|'))}`;
  let blob = null;
  if (l.audio?.sig === sig) blob = await blobs.get('audio-' + l.id).catch(() => null);
  if (!blob) {
    lsState('lsMake');
    $('lsBar').style.width = '0';
    $('lsMakeText').textContent = `${VOICES[voice]?.name || 'Die Stimme'} spricht die Lektion ein, mit Merksätzen und Fragen zum Mitdenken …`;
    try {
      if (piper.voice !== voice) await piper.load(voice);
      blob = await renderAudio(segs, job);
    } catch (e) {
      if (job !== LS.job) return;
      lsState('lsNoVoice'); $('lsNoVoiceText').textContent = 'Die Audiodatei ließ sich nicht erstellen. Ich kann die Lektion aber live vorlesen.'; LS.segs = segs;
      return;
    }
    if (!blob || job !== LS.job) return;
    l.audio = { sig, dur: blob.dur };
    blobs.put('audio-' + l.id, blob).then(() => sess.saveSoon()).catch(() => {}); // fürs nächste Mal, auch offline
  }
  if (job !== LS.job) return;
  const dur = blob.dur || l.audio?.dur || 0;
  if (LS.url) URL.revokeObjectURL(LS.url);
  LS.url = URL.createObjectURL(blob);
  const a = $('lsAudio');
  a.src = LS.url;
  $('lsSave').href = LS.url;
  $('lsSave').download = `${(l.title || 'Lektion').replace(/[^\w äöüÄÖÜß-]+/g, '').trim() || 'Lektion'}.wav`;
  $('lsInfo').textContent = `${dur ? durationText(dur) + ', ' : ''}gesprochen von ${VOICES[voice]?.name || 'Tutor'}. Läuft auch weiter, wenn der Bildschirm aus ist.`;
  lsState('lsPlay');
  if ('mediaSession' in navigator && window.MediaMetadata) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: l.title || 'Lektion', artist: `Tutor · ${VOICES[voice]?.name || ''}`, album: l.subject || 'Hörstunde', artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] });
  }
  a.play().catch(() => {}); // ohne frisches Antippen blockiert Safari das Abspielen: dann tippt sie auf Play
}

// Alle Sätze nacheinander von Piper rechnen lassen und zu einer WAV-Datei zusammensetzen
async function renderAudio(segs, job) {
  const items = [];
  segs.forEach((seg) => { const ss = sentences(speakable(seg.text)); ss.forEach((t, i) => items.push({ t, pause: i === ss.length - 1 ? seg.pause : 0.25 })); });
  const parts = []; let rate = 22050; let done = 0;
  const say = async (t) => (await piper.say(t, speaker.rate)) || (await piper.say(t, speaker.rate)); // einmal nachfassen
  for (let i = 0; i < items.length; i += 6) {
    const batch = items.slice(i, i + 6);
    const res = await Promise.all(batch.map((it) => say(it.t)));
    if (job !== LS.job) return null;
    res.forEach((a, k) => { if (a) { rate = a.sampleRate; parts.push({ pcm: a.pcm, pause: batch[k].pause }); } });
    done += batch.length;
    $('lsBar').style.width = `${(done / items.length) * 100}%`;
  }
  if (!parts.length) throw new Error('keine Sätze');
  const bytes = encodeWav(parts, rate);
  const blob = new Blob([bytes], { type: 'audio/wav' });
  blob.dur = (bytes.length - 44) / 2 / rate;
  return blob;
}

// Ohne natürliche Stimme: live vorlesen (nur solange der Bildschirm an ist)
$('lsLive').onclick = async () => {
  if (LS.live) { LS.live = false; speaker.stop(); return; }
  const job = LS.job; LS.live = true;
  $('lsLive').textContent = 'Anhalten'; $('lsLiveNow').hidden = false;
  const was = speaker.enabled; speaker.enabled = true; speaker.unlock();
  try {
    for (const seg of LS.segs || []) {
      if (!LS.live || job !== LS.job) break;
      $('lsLiveNow').textContent = seg.text;
      await speaker.speak(seg.text);
      if (LS.live) await delay(seg.pause * 1000);
    }
  } finally {
    speaker.enabled = was; LS.live = false;
    $('lsLive').textContent = 'Live vorlesen'; $('lsLiveNow').hidden = true;
  }
};
$('lsSettings').onclick = () => { $('listenDlg').close(); openSettings(); };
$('listenDlg').addEventListener('close', () => {
  LS.job++; LS.live = false; speaker.stop();
  $('lsAudio').pause();
});

// ---------------- Prüfungsplan ----------------
const PD = { files: [], per: 2 };
const PLAN_BUSY = new Map(); // Plan-id → was gerade passiert
const LONG_DAY = { weekday: 'long', day: 'numeric', month: 'long' };
const fmtDay = (ymd, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(ymd + 'T12:00:00').toLocaleDateString('de-DE', opts);
function whenExam(ymd) { const n = daysLeft(ymd); return n < 0 ? 'vorbei' : n === 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`; }
const itemTitle = (it) => (it.kind === 'exam' ? 'Generalprobe' : it.topic);
const PRIO = { 3: 'sehr wahrscheinlich', 2: 'wahrscheinlich', 1: 'eher am Rand' };

function setPer(n) { PD.per = n; document.querySelectorAll('[data-per]').forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.per === n))); }
document.querySelectorAll('[data-per]').forEach((b) => { b.onclick = () => setPer(+b.dataset.per); });
function openPlanDlg() {
  $('planForm').reset(); PD.files = []; renderFileList($('pdFiles'), PD.files); setPer(2);
  $('pdDate').min = addDays(planDay(), 1);
  const dl = $('subjList'); dl.replaceChildren(...S.subjects.map((x) => { const o = document.createElement('option'); o.value = x; return o; }));
  $('planDlg').showModal();
  $('pdName').focus();
}
$('pdFile').onchange = async (e) => { await pickFiles(e.target.files, PD.files); e.target.value = ''; renderFileList($('pdFiles'), PD.files); };
$('pdClose').onclick = () => $('planDlg').close();
$('planForm').onsubmit = (e) => { e.preventDefault(); createPlan(); };
for (const id of ['planAdd', 'planNew']) $(id).onclick = openPlanDlg;
$('toPlan').onclick = () => { location.hash = '#/plan'; };
$('psOpen').onclick = () => { location.hash = '#/plan'; };
$('planBack').onclick = () => { location.hash = '#/'; };

async function createPlan() {
  const name = $('pdName').value.trim().slice(0, 60);
  const exam = $('pdDate').value;
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(exam)) return;
  if (daysLeft(exam) < 1) { toast('Das Datum muss nach heute liegen.'); return; }
  const st = settings.get();
  if (!st.geminiKey && !st.groqKey) { $('planDlg').close(); openSetup(); return; }
  const yt = youtubeLinks($('pdNotes').value);
  for (const u of yt.urls.slice(0, 3)) PD.files.push(linkFile(u));
  const extra = PD.files.filter((f) => f.text != null).map((f) => `\n\n--- Inhalt von ${f.name} ---\n${f.text.slice(0, TEXT_MAX)}`).join('');
  const btn = $('pdGo'); btn.disabled = true;
  try {
    const cache = new Map(PD.files.filter((f) => f.blob).map((f) => [f.id, f.blob]));
    const refs = (await fileRefs(PD.files)).map((f) => ({ ...f, planFile: true })); // gehört dem Plan, nicht einer Lektion
    const plan = { id: uid(), created: Date.now(), name, exam, subject: $('pdSubject').value.trim().slice(0, 30), notes: yt.text, extra, perDay: PD.per, files: refs, topics: [], days: [], status: 'new' };
    await plans.put(plan);
    $('planDlg').close();
    location.hash = '#/plan';
    analyzePlan(plan.id, cache);
  } catch { toast('Der Plan ließ sich auf diesem Gerät nicht speichern.'); }
  finally { btn.disabled = false; }
}

function planError(e) {
  switch (e.code) {
    case 'quota': return 'Die kostenlosen Anfragen sind für heute aufgebraucht. Morgen geht es wieder, oder trag einen Groq-Schlüssel als Reserve ein.';
    case 'busy': return 'Gemini ist gerade überlastet. Meist geht es nach ein paar Minuten wieder.';
    case 'rate': return 'Gerade zu viele Anfragen auf einmal. In einer Minute geht es wieder.';
    case 'tokens': return 'Das sind zu viele Unterlagen auf einmal für die kostenlose Stufe (Grenze pro Minute). Versuch es mit weniger Dateien oder in einer Minute nochmal.';
    case 'needs_gemini': return 'Unterlagen kann nur Gemini lesen. Trag einen Gemini-Schlüssel ein oder plane nur mit deinen Stichworten.';
    case 'bad_key': return 'Der Schlüssel wird abgelehnt. Prüf ihn in den Einstellungen.';
    case 'link_bad': return 'Gemini konnte das YouTube-Video nicht öffnen. Es geht nur mit öffentlichen Videos.';
    case 'format': return 'Ich konnte aus der Antwort keine Themen lesen.';
    default: return e instanceof TypeError || !navigator.onLine ? 'Keine Verbindung zum Internet.' : `Das hat nicht geklappt${e.message ? ': ' + e.message : '.'}`;
  }
}

function setTopics(plan, topics) {
  plan.topics = topics;
  plan.days = buildPlan(topics, { today: planDay(), exam: plan.exam, perDay: plan.perDay });
  plan.status = 'ready'; plan.error = ''; plan.errCode = '';
}

async function analyzePlan(id, cache = new Map()) {
  if (PLAN_BUSY.has(id)) return;
  const plan = await plans.get(id).catch(() => null);
  if (!plan) return;
  const st = settings.get();
  const busy = (t) => { PLAN_BUSY.set(id, t); renderPlans(); };
  busy('Ich schaue mir die Unterlagen an …');
  plan.status = 'new';
  try {
    for (const f of plan.files) {
      if (f.gone || !needsUpload(f, st.geminiKey)) continue;
      if (!st.geminiKey) throw new TutorError('needs_gemini', '');
      const blob = cache.get(f.id) || await blobs.get(f.id).catch(() => null);
      if (!blob) { f.gone = true; continue; }
      await uploadFile(f, st.geminiKey, { blob, onProgress: (q) => busy(`Lade ${f.name} hoch … ${Math.round(q * 100)} %`) });
      await plans.put(plan);
    }
    busy('Ich schätze, welche Themen wahrscheinlich drankommen …');
    const router = new Router({ keys: { gemini: st.geminiKey, groq: st.groqKey }, store: routerStore });
    const parser = new ObjectStream();
    const topics = [];
    const system = planPrompt({ name: plan.name, subject: plan.subject, date: fmtDay(plan.exam, LONG_DAY), days: daysLeft(plan.exam), about: st.about, lang: st.lang });
    await router.stream({ system, messages: [planMessage({ notes: plan.notes + (plan.extra || ''), files: plan.files.filter((f) => !f.gone) })], maxTokens: 4096 }, (txt) => {
      for (const obj of parser.push(txt)) {
        const t = parseTopic(obj);
        if (t && !topics.some((x) => x.name.toLowerCase() === t.name.toLowerCase())) topics.push(t);
      }
    });
    if (topics.length < 2) throw new TutorError('format', 'Keine Themen erkannt');
    setTopics(plan, topics.slice(0, 14));
  } catch (e) {
    plan.status = 'failed'; plan.error = planError(e); plan.errCode = e.code || '';
  } finally {
    await plans.put(plan).catch(() => {});
    PLAN_BUSY.delete(id);
    renderPlans(); renderPlanStrip();
  }
}

function planItemButton(p, it) {
  const b = h('button', `plan-item k-${it.kind}`); b.type = 'button';
  b.appendChild(h('b', '', itemTitle(it)));
  b.appendChild(h('span', '', it.late ? `${KIND[it.kind]}, von ${fmtDay(it.date)}` : KIND[it.kind]));
  b.onclick = () => startPlanItem(p.id, it.id);
  return b;
}
function nextUp(p) {
  const today = planDay();
  for (const d of p.days) if (d.date > today) { const it = d.items.find((x) => !x.done); if (it) return { date: d.date, it }; }
  return null;
}

async function renderPlans() {
  if (document.body.dataset.view !== 'plan') return;
  const all = await plans.all().catch(() => []);
  const list = $('planList'); list.replaceChildren();
  $('planEmpty').hidden = all.length > 0;
  for (const p of all) list.appendChild(planCard(p));
}

function planCard(p) {
  const card = h('article', 'card plan-card');
  card.appendChild(h('h2', '', p.name));
  card.appendChild(h('p', 'muted pc-when', `${fmtDay(p.exam, LONG_DAY)} · ${whenExam(p.exam)}${p.subject ? ' · ' + p.subject : ''}`));
  const actions = h('div', 'actions');
  const act = (label, fn, cls = 'secondary') => { const b = h('button', cls, label); b.type = 'button'; b.onclick = fn; actions.appendChild(b); };
  const del = () => act('Löschen', () => deletePlan(p), 'danger');
  const busy = PLAN_BUSY.get(p.id);
  if (busy || p.status === 'new') {
    card.appendChild(h('p', 'pc-busy', busy || 'Der Plan ist noch nicht fertig.'));
    if (!busy) { act('Weiter', () => analyzePlan(p.id)); del(); card.appendChild(actions); }
    return card;
  }
  if (p.status === 'failed') {
    card.appendChild(h('p', 'pc-error', p.error || 'Das hat nicht geklappt.'));
    act('Nochmal versuchen', () => analyzePlan(p.id), 'primary');
    if (p.errCode === 'link_bad') act('Ohne YouTube-Video', async () => { for (const f of p.files) if (f.link) f.gone = true; await plans.put(p); analyzePlan(p.id); });
    const own = topicsFromNotes(p.notes);
    if (own.length) act('Nur mit meinen Stichworten planen', async () => { setTopics(p, own); await plans.put(p); renderPlans(); renderPlanStrip(); });
    del(); card.appendChild(actions);
    return card;
  }
  const pr = progress(p);
  const bar = h('div', 'rv-prog'); const fill = h('span'); fill.style.width = `${pr.total ? (pr.done / pr.total) * 100 : 0}%`; bar.appendChild(fill);
  card.appendChild(bar);
  card.appendChild(h('p', 'muted pc-prog', `${pr.done} von ${pr.total} Sitzungen erledigt`));
  const past = daysLeft(p.exam) < 0;
  const t = past ? [] : todayItems(p);
  if (!past) {
    card.appendChild(h('h3', '', 'Heute'));
    if (t.length) { const ul = h('ul', 'ps-today'); for (const it of t) { const li = h('li'); li.appendChild(planItemButton(p, it)); ul.appendChild(li); } card.appendChild(ul); }
    else { const n = nextUp(p); card.appendChild(h('p', 'muted', n ? `Heute ist nichts dran. Als Nächstes am ${fmtDay(n.date)}: ${itemTitle(n.it)}.` : 'Alles erledigt. Viel Erfolg!')); }
  }
  // ganzer Plan
  const det = h('details', 'pc-days'); det.appendChild(h('summary', '', 'Ganzer Plan'));
  const today = planDay();
  for (const d of p.days) {
    const day = h('div', 'pc-day' + (d.date === today ? ' today' : ''));
    day.appendChild(h('p', 'pc-date', d.date === today ? `Heute, ${fmtDay(d.date)}` : fmtDay(d.date)));
    const ul = h('ul');
    for (const it of d.items) {
      const li = h('li', it.done ? 'done' : '');
      if (it.done && it.lesson) { const a = h('button', 'link', `✓ ${itemTitle(it)}`); a.type = 'button'; a.onclick = () => { location.hash = '#/l/' + it.lesson; }; li.appendChild(a); }
      else li.appendChild(h('span', '', `${it.done ? '✓ ' : ''}${itemTitle(it)}`));
      li.appendChild(h('span', 'muted', ` · ${KIND[it.kind]}`));
      ul.appendChild(li);
    }
    day.appendChild(ul); det.appendChild(day);
  }
  card.appendChild(det);
  const td = h('details', 'pc-topics'); td.appendChild(h('summary', '', 'Wahrscheinliche Themen'));
  const tl = h('ul');
  for (const x of p.topics) { const li = h('li'); li.appendChild(h('b', '', x.name)); li.appendChild(h('span', `muted prio p${x.prio}`, ` · ${PRIO[x.prio]}${x.why ? ', ' + x.why : ''}`)); tl.appendChild(li); }
  td.appendChild(tl); card.appendChild(td);
  if (!past && t.some((x) => x.late)) act('Verpasstes neu verteilen', async () => { const np = replan(p); await plans.put(np); renderPlans(); renderPlanStrip(); toast('Neu verteilt bis zur Prüfung'); }, 'primary');
  del();
  card.appendChild(actions);
  return card;
}

async function deletePlan(p) {
  if (!confirm(`„${p.name}“ und den Plan löschen? Die Lektionen daraus bleiben.`)) return;
  const ids = (p.files || []).map((f) => f.id).filter(Boolean);
  if (ids.length) await blobs.remove(ids).catch(() => {});
  await plans.remove(p.id).catch(() => {});
  renderPlans(); renderPlanStrip();
}

async function startPlanItem(planId, itemId) {
  const p = await plans.get(planId).catch(() => null);
  const it = p?.days.flatMap((d) => d.items).find((x) => x.id === itemId);
  if (!it) return;
  const st = settings.get();
  if (!st.geminiKey && !st.groqKey) { openSetup(); return; }
  speaker.unlock();
  let refs = (p.files || []).filter((f) => !f.gone).map((f) => ({ ...f, planFile: true }));
  if (!st.geminiKey && refs.length) { refs = []; toast('Ohne Gemini-Schlüssel geht es ohne deine Unterlagen weiter.'); }
  const ctx = `Das gehört zu meinem Prüfungsplan für „${p.name}“ am ${fmtDay(p.exam, LONG_DAY)}.`;
  const topic = p.topics.find((x) => x.name === it.topic);
  const why = topic?.why ? ` Warum es wichtig ist: ${topic.why}.` : '';
  const base = { refs, fileNames: refs.map((f) => f.name), plan: { id: p.id, item: it.id }, subject: p.subject };
  if (it.kind === 'explain') await beginLesson({ ...base, mode: 'feynman', audience: 'pruefer', text: `${it.topic}\n\n${ctx}`, title: `${it.topic} erklären` });
  else if (it.kind === 'exam') {
    const top = p.topics.filter((x) => x.prio >= 2).map((x) => x.name);
    await beginLesson({ ...base, mode: 'exam', title: `Generalprobe: ${p.name}`, text: `Generalprobe vor der Prüfung: Geh mit mir die wichtigsten Themen noch einmal durch, vor allem ${top.join(', ') || 'alles aus den Unterlagen'}. Achte besonders auf typische Fallen.\n\n${ctx}` });
  } else await beginLesson({ ...base, mode: refs.length ? 'exam' : 'topic', text: `${it.topic}\n\n${ctx}${why}`, title: it.topic });
}

// Fertige Lektion aus dem Plan abhaken und sagen, was heute noch dran ist
async function markPlanDone(sess) {
  const l = sess.l;
  const p = await plans.get(l.plan.id).catch(() => null);
  const it = p?.days.flatMap((d) => d.items).find((x) => x.id === l.plan.item);
  if (!it || it.done) return;
  it.done = true; it.lesson = l.id;
  await plans.put(p).catch(() => {});
  if (S.session !== sess) return;
  const next = todayItems(p)[0];
  addSys(`Im Prüfungsplan „${p.name}“ abgehakt.${next ? ` Heute noch dran: ${itemTitle(next)}.` : ' Für heute ist alles erledigt.'}`,
    next ? [['Weiter im Plan', () => startPlanItem(p.id, next.id)]] : []);
}

async function renderPlanStrip() {
  const all = (await plans.all().catch(() => [])).filter((p) => p.status === 'ready' && daysLeft(p.exam) >= 0);
  const wrap = $('planWrap');
  wrap.hidden = !all.length;
  if (!all.length) return;
  const p = all[0]; // die nächste Prüfung
  $('psName').textContent = p.name;
  $('psWhen').textContent = whenExam(p.exam)[0].toUpperCase() + whenExam(p.exam).slice(1);
  const u = $('psToday'); u.replaceChildren();
  const t = todayItems(p);
  if (t.length) for (const it of t.slice(0, 4)) { const li = h('li'); li.appendChild(planItemButton(p, it)); u.appendChild(li); }
  else { const n = nextUp(p); u.appendChild(h('li', 'muted ps-none', n ? `Für heute erledigt. Am ${fmtDay(n.date)}: ${itemTitle(n.it)}` : 'Alles erledigt. Viel Erfolg!')); }
}

// ---------------- Karteikarten: tägliche Wiederholung ----------------
const plural = (n, one, many) => (n === 1 ? one : `${n} ${many}`);
function whenText(d, now = new Date()) {
  if (!d) return '';
  const end = dayEnd(now).getTime();
  if (d < end + 86400e3) return 'morgen';
  if (d < end + 2 * 86400e3) return 'übermorgen';
  return 'am ' + d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
}

async function renderDue() {
  const all = await cards.all().catch(() => []);
  const wrap = $('dueWrap');
  wrap.hidden = !all.length;
  if (!all.length) return;
  const now = new Date();
  const n = queue(all, now).length;
  const next = nextDue(all, now);
  const nextN = next ? queue(all, next).length : 0;
  wrap.classList.toggle('idle', !n);
  $('dueGo').hidden = !n;
  if (n) {
    $('dueCount').textContent = plural(n, 'Eine Karteikarte', 'Karteikarten');
    $('dueSub').textContent = 'warten heute auf dich';
  } else {
    $('dueCount').textContent = 'Heute alles wiederholt';
    $('dueSub').textContent = next ? `${whenText(next, now)[0].toUpperCase()}${whenText(next, now).slice(1)} ${nextN === 1 ? 'ist eine Karte' : `sind ${nextN} Karten`} dran.` : '';
  }
}
$('dueGo').onclick = () => { location.hash = '#/wiederholen'; };

const R = { list: [], cur: null, scope: null, seen: new Map(), total: 0 };

async function openReview(lessonId) {
  show('review'); // hält eine laufende Lektion an
  const all = await cards.all().catch(() => []);
  R.scope = lessonId;
  R.list = lessonId
    ? all.filter((c) => c.lesson === lessonId).sort((a, b) => new Date(a.fsrs.due) - new Date(b.fsrs.due) || a.created - b.created || (a.pos || 0) - (b.pos || 0))
    : queue(all, new Date());
  R.seen = new Map(); R.total = R.list.length; R.all = all;
  $('rvTitle').textContent = lessonId ? (R.list[0]?.title || 'Karteikarten') : 'Wiederholen';
  nextCard();
}

function nextCard() {
  const i = nextIndex(R.list, new Date());
  if (i < 0) { R.cur = null; reviewEnd(); return; }
  R.cur = R.list.splice(i, 1)[0];
  renderCard();
}

function rvProgress() {
  const left = R.list.length + (R.cur ? 1 : 0);
  $('rvLeft').textContent = left ? `noch ${left}` : '';
  const done = Math.max(0, R.total - left);
  $('rvProg').style.width = R.total ? `${(done / R.total) * 100}%` : '0';
}

function say(text) {
  speaker.stop();
  const was = speaker.enabled;
  speaker.enabled = true; // ausdrücklich angetippt: auch vorlesen, wenn Vorlesen sonst aus ist
  speaker.unlock();
  Promise.resolve(speaker.speak(text)).finally(() => { speaker.enabled = was; });
}

function renderCard() {
  const c = R.cur; const body = $('rvBody');
  body.replaceChildren();
  rvProgress();
  const card = h('article', 'rv-card sheet');
  const top = h('div', 'rv-top');
  top.appendChild(h('span', 'rv-src', c.src === 'feynman' ? `${c.title} · aus deiner Erklärung` : c.title));
  const sp = h('button', 'icon-btn sm'); sp.type = 'button'; sp.setAttribute('aria-label', 'Vorlesen');
  sp.innerHTML = '<svg class="ic"><use href="#i-speak"/></svg>';
  top.appendChild(sp);
  card.appendChild(top);
  card.appendChild(h('p', 'rv-q', c.q));
  const ans = h('div', 'rv-a'); ans.hidden = true;
  card.appendChild(ans);
  body.appendChild(card);
  const act = h('div', 'rv-act');
  body.appendChild(act);
  const del = h('button', 'link rv-del', 'Karte löschen'); del.type = 'button';
  del.onclick = async () => {
    if (!confirm('Diese Karteikarte löschen?')) return;
    await cards.remove(c.id).catch(() => {});
    R.total = Math.max(0, R.total - 1);
    toast('Karte gelöscht');
    nextCard();
  };
  body.appendChild(del);
  sp.onclick = () => say(ans.hidden ? c.q : `${c.q} ${c.kind === 'mc' ? c.o[c.right] : c.a}`);

  if (c.kind === 'mc') {
    const opts = h('div', 'opts');
    c.o.forEach((o, oi) => {
      const b = h('button', 'opt', o); b.type = 'button';
      b.onclick = () => {
        opts.querySelectorAll('button').forEach((x, xi) => { x.disabled = true; x.classList.toggle('right', xi === c.right); x.classList.toggle('wrong', xi === oi && oi !== c.right); });
        ans.hidden = false;
        ans.appendChild(h('p', oi === c.right ? 'ok' : 'no', oi === c.right ? 'Richtig.' : `Nicht ganz. Richtig ist: ${c.o[c.right]}`));
        if (c.why) ans.appendChild(h('p', '', c.why));
        if (oi === c.right) showGrades(act, ['hard', 'good', 'easy']);
        else {
          act.replaceChildren();
          const go = h('button', 'primary wide', 'Weiter'); go.type = 'button';
          go.onclick = () => rate('again'); // falsch: kommt gleich nochmal
          act.appendChild(go); go.focus();
        }
      };
      opts.appendChild(b);
    });
    card.insertBefore(opts, ans);
    act.appendChild(h('p', 'hint', 'Tipp auf die richtige Antwort.'));
    return;
  }
  ans.appendChild(h('p', '', c.a));
  const flip = h('button', 'primary wide', 'Antwort zeigen'); flip.type = 'button';
  flip.onclick = () => { ans.hidden = false; card.classList.add('open'); showGrades(act, ['again', 'hard', 'good', 'easy']); };
  act.appendChild(flip);
  flip.focus({ preventScroll: true });
}

const GRADE = { again: 'Nochmal', hard: 'Schwer', good: 'Gut', easy: 'Leicht' };
function showGrades(act, keys) {
  act.replaceChildren();
  act.appendChild(h('p', 'hint', 'Wie gut wusstest du es?'));
  const row = h('div', 'grades'); row.style.setProperty('--n', keys.length);
  const pv = preview(R.cur, new Date());
  for (const k of keys) {
    const b = h('button', `grade g-${k}`); b.type = 'button'; b.dataset.grade = k;
    b.appendChild(h('b', '', GRADE[k]));
    b.appendChild(h('span', '', pv[k].text));
    b.onclick = () => rate(k);
    row.appendChild(b);
  }
  act.appendChild(row);
}

async function rate(k) {
  const c = R.cur; if (!c) return;
  R.cur = null;
  const now = new Date();
  const g = grade(c, RATING[k], now);
  if (!R.seen.has(c.id)) R.seen.set(c.id, k);
  try { await cards.put(g); } catch { toast('Speichern hat nicht geklappt'); }
  // Lernkarten, die in den nächsten Minuten wieder dran sind, kommen in dieser Runde nochmal
  const due = new Date(g.fsrs.due);
  if (due < dayEnd(now) && due - now <= 20 * 60e3) R.list.push(g);
  nextCard();
}

async function reviewEnd() {
  rvProgress();
  const body = $('rvBody'); body.replaceChildren();
  const all = await cards.all().catch(() => []);
  const now = new Date();
  const next = nextDue(all, now);
  const box = h('div', 'rv-end');
  const n = R.seen.size;
  if (n) {
    const knew = [...R.seen.values()].filter((v) => v !== 'again').length;
    box.appendChild(h('p', 'rv-big', 'Geschafft.'));
    box.appendChild(h('p', '', `${plural(n, 'Eine Karte', 'Karten')} wiederholt, ${knew === n ? 'alle' : knew} davon gleich gewusst.`));
  } else {
    box.appendChild(h('p', 'rv-big', R.scope ? 'Keine Karten' : 'Heute ist nichts fällig.'));
    if (R.scope) box.appendChild(h('p', '', 'Zu dieser Lektion gibt es keine Karteikarten.'));
  }
  const left = queue(all, now).length;
  if (left && !R.scope) box.appendChild(h('p', 'muted', `${plural(left, 'Eine Karte ist', 'Karten sind')} heute später noch dran.`));
  else if (next) box.appendChild(h('p', 'muted', `Die nächsten Karten kommen ${whenText(next, now)}.`));
  const home = h('button', 'primary', R.scope ? 'Zurück zur Lektion' : 'Zur Startseite'); home.type = 'button';
  home.onclick = () => { location.hash = R.scope ? '#/l/' + R.scope : '#/'; };
  box.appendChild(home);
  body.appendChild(box);
  home.focus({ preventScroll: true });
}

$('rvBack').onclick = () => { location.hash = R.scope ? '#/l/' + R.scope : '#/'; };
document.addEventListener('keydown', (e) => {
  if (document.body.dataset.view !== 'review' || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  const act = $('rvBody').querySelector('.rv-act');
  if (!act) return;
  if (e.key === ' ' && act.querySelector('.primary') && e.target.tagName !== 'BUTTON') { e.preventDefault(); act.querySelector('.primary').click(); return; }
  const k = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' }[e.key];
  const b = k && act.querySelector(`[data-grade="${k}"]`);
  if (b) { e.preventDefault(); b.click(); }
});

// ---------------- Listen ----------------
function lessonItem(l, { del = false } = {}) {
  const li = h('li');
  const b = h('button', 'lesson-item'); b.type = 'button';
  b.appendChild(h('span', 'lt', l.title || 'Lektion'));
  b.appendChild(h('span', 'lm', `${l.subject ? l.subject + ' · ' : ''}${MODE_NAME[l.mode] || ''}, ${fmtDate(l.updated)}${l.done ? '' : ', nicht fertig'}`));
  b.onclick = () => { location.hash = '#/l/' + l.id; };
  li.appendChild(b);
  if (del) {
    const x = h('button', 'icon-btn sm'); x.type = 'button'; x.setAttribute('aria-label', `„${l.title}“ löschen`);
    x.innerHTML = '<svg class="ic"><use href="#i-x"/></svg>';
    x.onclick = async () => {
      if (!confirm(`„${l.title}“ und ihre Karteikarten löschen?`)) return;
      if (S.session?.l.id === l.id) { S.session.stop(false); S.session = null; }
      await removeLesson(await lessons.get(l.id).catch(() => l) || l);
      renderList();
    };
    li.appendChild(x);
  }
  return li;
}
// Fächer der Lektionen, häufigste zuerst
function subjectsOf(all) {
  const n = new Map();
  for (const l of all) if (l.subject) n.set(l.subject, (n.get(l.subject) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de')).map(([x, c]) => ({ name: x, count: c }));
}
async function renderRecent() {
  const all = await lessons.list().catch(() => []);
  S.subjects = subjectsOf(all).map((x) => x.name);
  $('recentWrap').hidden = !all.length;
  const u = $('recent'); u.replaceChildren();
  all.slice(0, 3).forEach((l) => u.appendChild(lessonItem(l)));
}
async function renderList() {
  const all = await lessons.list().catch(() => []);
  const subs = subjectsOf(all);
  S.subjects = subs.map((x) => x.name);
  const none = all.filter((l) => !l.subject).length;
  if (S.listFilter && S.listFilter !== '-' && !S.subjects.includes(S.listFilter)) S.listFilter = '';
  // Filter nach Fach (nur wenn es mindestens ein Fach gibt)
  const bar = $('subjFilter'); bar.replaceChildren();
  bar.hidden = !subs.length;
  const opts = [['', `Alle (${all.length})`], ...subs.map((x) => [x.name, `${x.name} (${x.count})`]), ...(none && subs.length ? [['-', `Ohne Fach (${none})`]] : [])];
  for (const [val, label] of opts) {
    const c = h('button', 'chip', label); c.type = 'button'; c.setAttribute('role', 'radio');
    c.setAttribute('aria-checked', String(S.listFilter === val));
    c.onclick = () => { S.listFilter = val; renderList(); };
    bar.appendChild(c);
  }
  const shown = all.filter((l) => !S.listFilter || (S.listFilter === '-' ? !l.subject : l.subject === S.listFilter));
  const u = $('allList'); u.replaceChildren();
  shown.forEach((l) => u.appendChild(lessonItem(l, { del: true })));
  $('listEmpty').hidden = all.length > 0;
}
$('toLessons').onclick = () => { location.hash = '#/lektionen'; };
$('allLessons').onclick = () => { location.hash = '#/lektionen'; };
$('listBack').onclick = () => { location.hash = '#/'; };
$('listNew').onclick = () => { location.hash = '#/'; setTimeout(() => $('q').focus(), 50); };

// ---------------- Einstellungen ----------------
function fillVoices() {
  const s = settings.get();
  const sel = $('sVoiceURI');
  const vs = voicesFor((LANGS[s.lang] || LANGS.de).tts);
  sel.replaceChildren();
  // Natürliche Stimmen (laufen auf dem Gerät, nur Deutsch), danach die eingebauten Stimmen des Geräts
  const nat = document.createElement('optgroup'); nat.label = 'Natürlich (nur Deutsch)';
  for (const [id, v] of Object.entries(VOICES)) nat.appendChild(new Option(`${v.name}, ${v.hint}`, 'piper:' + id));
  const dev = document.createElement('optgroup'); dev.label = 'Stimmen des Geräts';
  dev.appendChild(new Option('Automatisch', ''));
  for (const v of vs) dev.appendChild(new Option(v.name, v.voiceURI));
  sel.append(nat, dev);
  const known = s.voiceURI.startsWith('piper:') ? s.voiceURI.slice(6) in VOICES : vs.some((v) => v.voiceURI === s.voiceURI);
  sel.value = known ? s.voiceURI : '';
  updateVoiceBox();
}

// Natürliche Stimme: Stand anzeigen, laden (mit Fortschritt) und im Hintergrund bereitmachen
const voiceUI = { loading: null, p: 0, error: '' };
async function updateVoiceBox() {
  const s = settings.get();
  const id = s.voiceURI.startsWith('piper:') ? s.voiceURI.slice(6) : '';
  $('voiceBox').hidden = !id;
  if (!id) return;
  const v = VOICES[id] || { name: 'Stimme' };
  const st = $('voiceState'), bar = $('voiceBar'), btn = $('voiceLoad');
  if ($('avaSettings').dataset.voice !== id) { $('avaSettings').dataset.voice = id; mountAvatar($('avaSettings'), id); }
  bar.hidden = true; btn.hidden = true;
  if (!piper.available) { st.textContent = 'Natürliche Stimmen gehen in diesem Browser nicht. Ich nehme die Gerätestimme.'; return; }
  if (voiceUI.loading === id) {
    st.textContent = `${v.name} wird geladen … ${Math.round(voiceUI.p * 100)} %`;
    bar.hidden = false; bar.firstElementChild.style.width = (voiceUI.p * 100).toFixed(1) + '%';
    return;
  }
  const other = s.lang !== 'de' ? ' Bei anderen Sprachen als Deutsch spricht die Gerätestimme.' : '';
  if (piper.voice === id) { st.textContent = `${v.name} ist bereit und läuft auf diesem Gerät, auch offline.${other}`; return; }
  if (await isCached(id)) { loadVoice(id); return; }
  const mb = (await anyCached()) ? MORE_MB : FIRST_MB;
  st.textContent = `${voiceUI.error ? voiceUI.error + ' ' : ''}${v.name} ist noch nicht auf dem Gerät. Einmalig etwa ${mb} MB laden, am besten im WLAN. Bis dahin spricht die Gerätestimme.`;
  btn.hidden = false; btn.textContent = `${v.name} laden (${mb} MB)`;
}
function loadVoice(id) {
  if (voiceUI.loading === id) return;
  voiceUI.loading = id; voiceUI.p = 0; voiceUI.error = '';
  updateVoiceBox();
  piper.load(id, (p) => { voiceUI.p = p; if ($('settings').open) updateVoiceBox(); })
    .then((v) => { voiceUI.loading = null; updateVoiceBox(); if ($('settings').open && VOICES[v]) toast(`${VOICES[v].name} ist bereit`); })
    .catch((e) => { console.warn('Stimme:', e); voiceUI.loading = null; voiceUI.error = navigator.onLine ? 'Das Laden hat nicht geklappt.' : 'Keine Verbindung zum Internet.'; updateVoiceBox(); });
}
$('voiceLoad').onclick = () => { const s = settings.get(); if (s.voiceURI.startsWith('piper:')) { speaker.unlock(); loadVoice(s.voiceURI.slice(6)); } };
$('voiceTry').onclick = () => {
  speaker.unlock(); speaker.stop();
  const s = settings.get();
  const name = s.voiceURI.startsWith('piper:') && piper.voice === s.voiceURI.slice(6) ? VOICES[piper.voice].name : '';
  speaker.speak(`Hallo${name ? ', ich bin ' + name : ''}! So klinge ich, wenn ich dir etwas an der Tafel erkläre.`);
};
// Beim Start: liegt die gewählte natürliche Stimme schon auf dem Gerät, gleich bereitmachen (aus dem Speicher, ohne Netz)
(async () => {
  const s = settings.get();
  const id = s.voiceURI.startsWith('piper:') ? s.voiceURI.slice(6) : '';
  if (id && piper.available && await isCached(id)) loadVoice(id);
})();
if (window.speechSynthesis) speechSynthesis.addEventListener?.('voiceschanged', fillVoices);
function openSettings() {
  const s = settings.get();
  $('sGemini').value = s.geminiKey; $('sGroq').value = s.groqKey;
  $('sVoice').checked = s.voice; $('sAuto').checked = s.auto;
  $('sRate').value = s.rate; $('sSpeed').value = s.speed;
  const lang = $('sLang'); lang.replaceChildren();
  for (const [k, v] of Object.entries(LANGS)) lang.appendChild(new Option(v.name, k));
  lang.value = s.lang;
  $('sAbout').value = s.about;
  document.querySelectorAll('input[name=theme]').forEach((r) => { r.checked = r.value === s.theme; });
  $('keyResult').textContent = '';
  fillVoices();
  $('settings').showModal();
}
$('toSettings').onclick = openSettings;
const bindSetting = (id, key, conv = (v) => v, prop = 'value') => {
  $(id).addEventListener('change', () => {
    settings.set({ [key]: conv($(id)[prop]) }); applySettings();
    if (key === 'lang') fillVoices();
    // Natürliche Stimme gewählt: gleich laden (das Wählen ist die Zustimmung zum einmaligen Download)
    if (key === 'voiceURI') { const v = $(id).value; if (v.startsWith('piper:')) { speaker.unlock(); loadVoice(v.slice(6)); } else updateVoiceBox(); }
  });
};
bindSetting('sGemini', 'geminiKey', (v) => v.trim());
bindSetting('sGroq', 'groqKey', (v) => v.trim());
bindSetting('sVoice', 'voice', Boolean, 'checked');
bindSetting('sAuto', 'auto', Boolean, 'checked');
bindSetting('sRate', 'rate', Number);
bindSetting('sSpeed', 'speed', Number);
$('sRate').addEventListener('input', () => { $('vRate').textContent = fmtX($('sRate').value); });
$('sSpeed').addEventListener('input', () => { $('vSpeed').textContent = fmtX($('sSpeed').value); });
bindSetting('sVoiceURI', 'voiceURI');
bindSetting('sLang', 'lang');
bindSetting('sAbout', 'about', (v) => v.trim());
document.querySelectorAll('input[name=theme]').forEach((r) => r.addEventListener('change', () => { settings.set({ theme: r.value }); applySettings(); }));
document.querySelectorAll('.eye').forEach((b) => {
  b.onclick = () => { const i = $(b.dataset.eye); const v = i.type === 'password'; i.type = v ? 'text' : 'password'; b.textContent = v ? 'Verbergen' : 'Zeigen'; };
});
$('testKeys').onclick = async () => {
  settings.set({ geminiKey: $('sGemini').value.trim(), groqKey: $('sGroq').value.trim() });
  const s = settings.get();
  const out = $('keyResult');
  out.textContent = 'Prüfe …';
  const r = new Router({ keys: { gemini: s.geminiKey, groq: s.groqKey }, store: routerStore });
  routerStore.clear();
  const lines = [];
  for (const [p, name] of [['gemini', 'Gemini'], ['groq', 'Groq']]) {
    if (!s[p + 'Key']) { lines.push(`${name}: kein Schlüssel`); continue; }
    try {
      const list = await r.models(p);
      lines.push(list.length ? `${name}: funktioniert, nutzt ${list[0]}` : `${name}: Schlüssel gültig, aber kein passendes Modell gefunden`);
    } catch (e) {
      lines.push(`${name}: ${e.code === 'bad_key' ? 'Schlüssel wird abgelehnt' : e instanceof TypeError ? 'keine Verbindung' : 'Fehler, ' + e.message}`);
    }
  }
  out.textContent = lines.join('. ') + '.';
};
$('wipe').onclick = async () => {
  if (!confirm('Wirklich alle Lektionen, Karteikarten und Prüfungspläne löschen? Das lässt sich nicht rückgängig machen.')) return;
  if (S.session) { S.session.stop(false); S.session = null; }
  try { await lessons.clear(); await blobs.clear().catch(() => {}); await cards.clear().catch(() => {}); await plans.clear().catch(() => {}); toast('Alles gelöscht'); }
  catch { toast('Löschen hat nicht geklappt. Lade die Seite neu und versuch es nochmal.'); }
  renderRecent(); renderDue(); renderPlanStrip();
};

// Ersteinrichtung
function openSetup() { $('setupErr').textContent = ''; $('setupKey').value = settings.get().geminiKey; $('setup').showModal(); }
$('setupClose').onclick = () => { S.pendingStart = false; $('setup').close(); };
$('setupForm').onsubmit = async (e) => {
  e.preventDefault();
  const key = $('setupKey').value.trim();
  if (!key) return;
  $('setupSave').disabled = true; $('setupErr').textContent = '';
  try {
    const r = new Router({ keys: { gemini: key }, store: routerStore });
    routerStore.clear();
    await r.models('gemini');
    settings.set({ geminiKey: key });
    $('setup').close();
    toast('Schlüssel gespeichert');
    if (S.pendingStart) { S.pendingStart = false; startLesson(); }
  } catch (err) {
    $('setupErr').textContent = err.code === 'bad_key' ? 'Google lehnt diesen Schlüssel ab. Prüf, ob er vollständig kopiert ist.' : err instanceof TypeError ? 'Keine Verbindung. Prüf dein Internet.' : 'Das hat nicht geklappt: ' + err.message;
  } finally { $('setupSave').disabled = false; }
};

// ---------------- Überschrift, die sich selbst schreibt ----------------
function heroInk() {
  const svg = $('heroInk'); const NS = 'http://www.w3.org/2000/svg';
  svg.replaceChildren();
  const t = document.createElementNS(NS, 'text');
  t.setAttribute('x', 2); t.setAttribute('y', 92); t.setAttribute('class', 'hero-t');
  t.textContent = 'Wo hängst du fest?';
  svg.appendChild(t);
  const u = document.createElementNS(NS, 'path');
  u.setAttribute('class', 'hero-u');
  svg.appendChild(u);
  const bb = t.getBBox();
  const x1 = bb.x + 4, x2 = bb.x + bb.width * 0.98, y = bb.y + bb.height + 6;
  u.setAttribute('d', `M${x1} ${y + 3} Q${(x1 + x2) / 2} ${y - 5} ${x2} ${y + 1}`);
  if (reduced) return;
  const cp = document.createElementNS(NS, 'clipPath'); cp.id = 'heroClip';
  const cr = document.createElementNS(NS, 'rect');
  cr.setAttribute('x', bb.x - 4); cr.setAttribute('y', bb.y - 10); cr.setAttribute('height', bb.height + 20); cr.setAttribute('width', 0);
  cp.appendChild(cr); svg.appendChild(cp);
  t.setAttribute('clip-path', 'url(#heroClip)');
  const len = u.getTotalLength();
  u.style.strokeDasharray = len; u.style.strokeDashoffset = len;
  const t0 = performance.now(), D1 = 1300, D2 = 450;
  const step = (now) => {
    const k = Math.max(0, Math.min(1, (now - t0) / D1));
    cr.setAttribute('width', (bb.width + 10) * k);
    const k2 = Math.max(0, Math.min(1, (now - t0 - D1) / D2));
    u.style.strokeDashoffset = len * (1 - k2);
    if (k2 < 1) requestAnimationFrame(step); else t.removeAttribute('clip-path');
  };
  requestAnimationFrame(step);
}

// ---------------- Los ----------------
applySettings();
setMode('topic');
setAudience(S.audience);
handReady.then(heroInk); // erst messen, wenn die Handschrift da ist
if ('serviceWorker' in navigator && location.protocol === 'https:') addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
if (!location.hash) history.replaceState(null, '', '#/');
route();
addEventListener('pagehide', () => { if (S.session) S.session.saveNow(); });
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { window.__tutorSession = () => S.session; window.__tutorSpeaker = speaker; } // nur für Tests
document.addEventListener('visibilitychange', () => { if (document.hidden && S.session) S.session.saveNow(); });
