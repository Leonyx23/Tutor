// Karteikarten mit Wiederholung nach FSRS (offener Algorithmus, Bibliothek ts-fsrs, MIT).
// Neue Karten kommen ab dem nächsten Morgen in die tägliche Wiederholung. Ein Lerntag endet um 4 Uhr.
import { fsrs, createEmptyCard, Rating, State } from './vendor/ts-fsrs.mjs';

const F = fsrs({ enable_fuzz: true });
export const RATING = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy };
const DAY_START = 4; // Uhr

const rid = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Ende des aktuellen Lerntags (nächster Morgen 4 Uhr)
export function dayEnd(now = new Date()) {
  const d = new Date(now);
  if (d.getHours() >= DAY_START) d.setDate(d.getDate() + 1);
  d.setHours(DAY_START, 0, 0, 0);
  return d;
}

export function newCard({ lesson, title, q, a, kind = 'qa', o, right, why, src = 'lesson' }, now = new Date()) {
  const c = { id: rid(), lesson, title: clean(title, 80), kind, q: clean(q, 300), a: clean(a, 400), src, created: now.getTime(), fsrs: createEmptyCard(dayEnd(now)) };
  if (kind === 'mc') { c.o = o.map((x) => clean(x, 200)); c.right = right; c.why = clean(why, 400); }
  return c;
}

export const isNew = (c) => c.fsrs.state === State.New;

export function grade(card, rating, now = new Date()) {
  const { card: next } = F.next(card.fsrs, now, rating);
  const out = { ...card, fsrs: next, last: now.getTime() };
  if (isNew(card)) out.first = now.getTime(); // zählt für die Grenze neuer Karten pro Tag
  return out;
}

export function fmtInterval(ms) {
  const min = Math.max(1, Math.round(ms / 60e3));
  if (min < 60) return `${min} Min`;
  const h = Math.round(ms / 3600e3);
  if (h < 24) return `${h} Std`;
  const d = Math.round(ms / 86400e3);
  if (d < 14) return d === 1 ? '1 Tag' : `${d} Tage`;
  if (d < 60) return `${Math.round(d / 7)} Wochen`;
  return `${Math.round(d / 30)} Monate`;
}

// Was jede Bewertung bewirken würde (für die Knöpfe)
export function preview(card, now = new Date()) {
  const r = F.repeat(card.fsrs, now);
  const out = {};
  for (const [k, v] of Object.entries(RATING)) {
    const ms = new Date(r[v].card.due) - now;
    out[k] = { ms, text: fmtInterval(ms) };
  }
  return out;
}

export const isDue = (c, now = new Date()) => new Date(c.fsrs.due) < dayEnd(now);
export function dueToday(cards, now = new Date()) {
  return cards.filter((c) => isDue(c, now)).sort((a, b) => new Date(a.fsrs.due) - new Date(b.fsrs.due));
}
// Heutige Wiederholung: alles Fällige, aber höchstens NEW_PER_DAY neue Karten pro Lerntag
export const NEW_PER_DAY = 20;
export function queue(cards, now = new Date(), newPerDay = NEW_PER_DAY) {
  const start = dayEnd(now).getTime() - 86400e3;
  const introduced = cards.filter((c) => c.first >= start).length;
  const due = dueToday(cards, now);
  const fresh = due.filter(isNew).sort((a, b) => a.created - b.created || (a.pos || 0) - (b.pos || 0)).slice(0, Math.max(0, newPerDay - introduced));
  return [...due.filter((c) => !isNew(c)), ...fresh];
}

// Welche Karte als Nächstes: die erste, die jetzt dran ist; sonst die mit der kürzesten Wartezeit
export function nextIndex(list, now = new Date()) {
  if (!list.length) return -1;
  const i = list.findIndex((c) => new Date(c.fsrs.due) <= now);
  if (i >= 0) return i;
  let best = 0;
  list.forEach((c, k) => { if (new Date(c.fsrs.due) < new Date(list[best].fsrs.due)) best = k; });
  return best;
}

export function nextDue(cards, now = new Date()) {
  const later = cards.map((c) => new Date(c.fsrs.due)).filter((d) => d >= dayEnd(now)).sort((a, b) => a - b);
  return later[0] || null;
}

// Karten aus einer fertigen Lektion: das cards-Objekt des Modells und die Quizfragen.
// Hat das Modell keine Karten geliefert, werden die Begriffe aus den Notizen zu Karten.
export function cardsFromLesson(l, now = new Date(), src = 'lesson') {
  const out = [];
  const seen = new Set();
  const add = (c) => { const k = c.q.toLowerCase(); if (!c.q || !(c.a || c.kind === 'mc') || seen.has(k)) return; seen.add(k); out.push(c); };
  const base = { lesson: l.id, title: l.title, src };
  let qa = (l.cards || []).map((c) => ({ q: c.q, a: c.a }));
  if (!qa.length && src === 'lesson') qa = (l.notes?.terms || []).map((t) => ({ q: `Was bedeutet „${t.term}“?`, a: t.def }));
  for (const c of qa) add(newCard({ ...base, q: c.q, a: c.a }, now));
  for (const q of l.quiz?.q || []) add(newCard({ ...base, kind: 'mc', q: q.q, a: q.o[q.a], o: q.o, right: q.a, why: q.why }, now));
  out.forEach((c, i) => { c.pos = i; }); // Reihenfolge in der Lektion (alle haben dieselbe Zeit)
  return out;
}
