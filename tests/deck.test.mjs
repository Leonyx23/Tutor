import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newCard, grade, preview, dueToday, nextDue, fmtInterval, cardsFromLesson, dayEnd, RATING, queue, nextIndex, isNew } from '../js/deck.js';

const NOW = new Date('2026-12-02T10:00:00');

test('neue Karte ist erst morgen früh fällig, nicht sofort', () => {
  const c = newCard({ lesson: 'L1', title: 'Muskelpumpe', q: 'Was verhindern Venenklappen?', a: 'Den Rückfluss des Blutes' }, NOW);
  assert.equal(c.kind, 'qa');
  assert.ok(c.id && c.created === NOW.getTime());
  const due = new Date(c.fsrs.due);
  assert.equal(due.getDate(), 3); assert.equal(due.getHours(), 4);
  assert.equal(dueToday([c], NOW).length, 0);
  assert.equal(dueToday([c], new Date('2026-12-03T08:00:00')).length, 1);
});

test('„Gut“ schiebt die Karte nach hinten, „Nochmal“ holt sie in wenigen Minuten zurück', () => {
  const t = new Date('2026-12-03T08:00:00');
  const c = newCard({ lesson: 'L1', title: 'x', q: 'Frage', a: 'Antwort' }, NOW);
  const again = grade(c, RATING.again, t);
  assert.ok(new Date(again.fsrs.due) - t <= 10 * 60e3, 'Nochmal: binnen Minuten');
  let g = grade(c, RATING.good, t);
  g = grade(g, RATING.good, new Date(t.getTime() + 11 * 60e3)); // zweiter Lernschritt
  assert.ok(new Date(g.fsrs.due) - t >= 20 * 3600e3, 'nach zweimal Gut: frühestens morgen');
  assert.equal(g.fsrs.reps, 2);
  assert.equal(c.fsrs.reps, 0, 'Original bleibt unverändert');
});

test('Vorschau: Nochmal ≤ Schwer ≤ Gut ≤ Leicht, als kurze Zeitangabe', () => {
  const c = newCard({ lesson: 'L1', title: 'x', q: 'F', a: 'A' }, NOW);
  const t = new Date('2026-12-03T08:00:00');
  const p = preview(c, t);
  const ms = [p.again, p.hard, p.good, p.easy].map((x) => x.ms);
  for (let i = 1; i < 4; i++) assert.ok(ms[i] >= ms[i - 1], JSON.stringify(p));
  assert.match(p.again.text, /Min/);
  assert.match(p.easy.text, /Tag|Woche|Monat/);
});

test('fmtInterval spricht Deutsch', () => {
  assert.equal(fmtInterval(60e3), '1 Min');
  assert.equal(fmtInterval(10 * 60e3), '10 Min');
  assert.equal(fmtInterval(3 * 3600e3), '3 Std');
  assert.equal(fmtInterval(86400e3), '1 Tag');
  assert.equal(fmtInterval(4 * 86400e3), '4 Tage');
  assert.equal(fmtInterval(21 * 86400e3), '3 Wochen');
  assert.equal(fmtInterval(95 * 86400e3), '3 Monate');
});

test('fällig heißt: bis Tagesende (4 Uhr Grenze) – und nextDue findet die nächste', () => {
  const a = newCard({ lesson: 'L', title: 'x', q: 'a', a: 'a' }, NOW);
  const b = newCard({ lesson: 'L', title: 'x', q: 'b', a: 'b' }, NOW);
  b.fsrs.due = new Date('2026-12-05T09:00:00');
  assert.equal(dayEnd(NOW).getTime(), new Date('2026-12-03T04:00:00').getTime());
  assert.equal(dayEnd(new Date('2026-12-03T02:00:00')).getTime(), new Date('2026-12-03T04:00:00').getTime());
  assert.equal(nextDue([a, b], NOW).getTime(), new Date('2026-12-03T04:00:00').getTime());
});

test('cardsFromLesson: Karteikarten und Quizfragen, ohne Doppelte; ohne cards-Objekt aus den Begriffen', () => {
  const lesson = {
    id: 'L1', title: 'Muskelpumpe',
    cards: [{ q: 'Was verhindern Venenklappen?', a: 'Den Rückfluss' }, { q: 'Was verhindern Venenklappen?', a: 'doppelt' }, { q: '', a: 'leer' }],
    quiz: { q: [{ q: 'Wo liegen tiefe Venen?', o: ['Zwischen Muskeln', 'In der Haut'], a: 0, why: 'Muskelloge' }] },
    notes: { points: [], terms: [{ term: 'Muskelpumpe', def: 'Muskeln drücken Venen aus' }] },
  };
  const cs = cardsFromLesson(lesson, NOW);
  assert.equal(cs.length, 2);
  assert.equal(cs[0].kind, 'qa'); assert.equal(cs[0].title, 'Muskelpumpe'); assert.equal(cs[0].lesson, 'L1');
  assert.equal(cs[1].kind, 'mc'); assert.deepEqual(cs[1].o, ['Zwischen Muskeln', 'In der Haut']); assert.equal(cs[1].right, 0);
  const ohne = cardsFromLesson({ ...lesson, cards: null, quiz: null }, NOW);
  assert.equal(ohne.length, 1);
  assert.equal(ohne[0].q, 'Was bedeutet „Muskelpumpe“?');
  assert.equal(ohne[0].a, 'Muskeln drücken Venen aus');
});

test('Wiederholung: höchstens 20 neue Karten pro Lerntag, fällige Wiederholungen immer', () => {
  const t = new Date('2026-12-03T08:00:00');
  const fresh = Array.from({ length: 30 }, (_, i) => newCard({ lesson: 'L', title: 'x', q: 'F' + i, a: 'A' }, new Date(NOW.getTime() + i)));
  assert.equal(queue(fresh, t).length, 20);
  // 15 davon heute schon das erste Mal gelernt: nur noch 5 neue dazu
  const learned = fresh.slice(0, 15).map((c) => grade(c, RATING.easy, t));
  assert.ok(learned.every((c) => !isNew(c) && c.first === t.getTime()));
  const later = new Date('2026-12-03T09:00:00');
  const q = queue([...learned, ...fresh.slice(15)], later);
  assert.equal(q.filter(isNew).length, 5);
  // am nächsten Lerntag wieder 20
  assert.equal(queue([...learned, ...fresh.slice(15)], new Date('2026-12-04T08:00:00')).filter(isNew).length, 15);
  // neue Karten in der Reihenfolge, in der sie angelegt wurden
  assert.deepEqual(queue(fresh, t).slice(0, 3).map((c) => c.q), ['F0', 'F1', 'F2']);
});

test('Wiederholung: zuerst was jetzt dran ist, Lernkarten mit Wartezeit danach', () => {
  const t = new Date('2026-12-03T08:00:00');
  const a = grade(newCard({ lesson: 'L', title: 'x', q: 'A', a: '1' }, NOW), RATING.again, t); // in 1 Minute wieder
  const b = newCard({ lesson: 'L', title: 'x', q: 'B', a: '2' }, NOW);
  const list = [a, b];
  assert.equal(nextIndex(list, t), 1, 'B ist sofort dran, A erst in einer Minute');
  assert.equal(nextIndex([a], t), 0, 'nur noch A übrig: dann eben etwas früher');
  assert.equal(nextIndex([], t), -1);
});

test('Karten einer Lektion kommen in ihrer Reihenfolge dran, egal wie sie gespeichert sind', () => {
  const l = { id: 'L1', title: 'Muskelpumpe', cards: [{ q: 'K1', a: 'a' }, { q: 'K2', a: 'b' }], quiz: { q: [{ q: 'Q1', o: ['x', 'y'], a: 0 }, { q: 'Q2', o: ['x', 'y'], a: 1 }] } };
  const cs = cardsFromLesson(l, NOW);
  const t = new Date('2026-12-03T08:00:00');
  for (const order of [[3, 1, 0, 2], [2, 3, 1, 0], [1, 0, 3, 2]]) {
    assert.deepEqual(queue(order.map((i) => cs[i]), t).map((c) => c.q), ['K1', 'K2', 'Q1', 'Q2']);
  }
});
