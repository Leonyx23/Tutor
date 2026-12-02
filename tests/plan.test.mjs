import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, replan, todayItems, planDay, daysLeft, parseTopic, progress } from '../js/plan.js';

const T = (name, prio) => ({ name, prio, why: '' });
const TOPICS = [T('Plexus brachialis', 3), T('Rotatorenmanschette', 2), T('Schultergelenk', 3), T('Ellenbogen', 1), T('Handwurzel', 2), T('Unterarmmuskeln', 1)];
const items = (days) => days.flatMap((d) => d.items.map((it) => ({ ...it, date: d.date })));

test('Lerntag beginnt um 4 Uhr', () => {
  assert.equal(planDay(new Date('2026-12-03T03:30:00')), '2026-12-02');
  assert.equal(planDay(new Date('2026-12-03T04:30:00')), '2026-12-03');
  assert.equal(daysLeft('2026-12-18', new Date('2026-12-03T10:00:00')), 15);
});

test('Plan: jedes Thema wird gelernt, wichtige danach erklärt, letzter Tag Generalprobe', () => {
  const days = buildPlan(TOPICS, { today: '2026-12-03', exam: '2026-12-18', perDay: 2 });
  const all = items(days);
  assert.equal(days[days.length - 1].date, '2026-12-17', 'Generalprobe am Tag vor der Prüfung');
  assert.deepEqual(days[days.length - 1].items.map((i) => i.kind), ['exam']);
  for (const t of TOPICS) assert.equal(all.filter((i) => i.kind === 'learn' && i.topic === t.name).length, 1, t.name);
  const explains = all.filter((i) => i.kind === 'explain').map((i) => i.topic);
  assert.deepEqual(explains.sort(), ['Handwurzel', 'Plexus brachialis', 'Rotatorenmanschette', 'Schultergelenk'], 'Prio 2 und 3 werden erklärt');
  for (const e of all.filter((i) => i.kind === 'explain')) {
    const learn = all.find((i) => i.kind === 'learn' && i.topic === e.topic);
    assert.ok(learn.date < e.date || (learn.date === e.date && all.indexOf(learn) < all.indexOf(e)), 'erst lernen, dann erklären');
  }
  assert.ok(days.every((d) => d.items.length <= 2), 'höchstens 2 Sitzungen am Tag');
  assert.ok(days.every((d) => d.date >= '2026-12-03' && d.date < '2026-12-18'));
  // wichtigste Themen zuerst
  assert.equal(all.find((i) => i.kind === 'learn').topic, 'Plexus brachialis');
  assert.ok(new Set(all.map((i) => i.id)).size === all.length, 'eindeutige ids');
});

test('Plan: wenig Zeit → Erklären fällt zuerst weg, gelernt wird alles', () => {
  const days = buildPlan(TOPICS, { today: '2026-12-03', exam: '2026-12-06', perDay: 2 });
  const all = items(days);
  assert.equal(all.filter((i) => i.kind === 'learn').length, 6);
  assert.equal(all.filter((i) => i.kind === 'exam').length, 1);
  assert.deepEqual(days.map((d) => d.date), ['2026-12-03', '2026-12-04', '2026-12-05']);
  assert.ok(days.slice(0, -1).every((d) => d.items.length <= 3), 'Rest verteilt');
});

test('Plan: viel Zeit → Sitzungen verteilt statt alles am Anfang', () => {
  const days = buildPlan(TOPICS.slice(0, 2), { today: '2026-12-01', exam: '2026-12-31', perDay: 2 });
  const all = items(days);
  assert.equal(all.length, 5); // 2 lernen, 2 erklären, Generalprobe
  assert.ok(days.every((d) => d.items.length === 1), 'eine Sitzung pro Tag');
  assert.ok(all[1].date >= '2026-12-05', 'mit Abstand verteilt');
});

test('Plan: Prüfung morgen → heute die wichtigsten Themen und Generalprobe', () => {
  const days = buildPlan(TOPICS, { today: '2026-12-03', exam: '2026-12-04', perDay: 2 });
  assert.equal(days.length, 1);
  const kinds = days[0].items.map((i) => i.kind);
  assert.equal(kinds[kinds.length - 1], 'exam');
  assert.ok(kinds.filter((k) => k === 'learn').length >= 2);
});

test('Heute: fällige und verpasste Sitzungen; neu verteilen behält Erledigtes', () => {
  const days = buildPlan(TOPICS, { today: '2026-12-03', exam: '2026-12-18', perDay: 2 });
  days[0].items[0].done = true;
  const plan = { exam: '2026-12-18', perDay: 2, topics: TOPICS, days };
  const now = new Date('2026-12-06T09:00:00');
  const t = todayItems(plan, now);
  assert.equal(t.length, 2, 'verpasste Tage (4. und 5.) kommen dazu');
  assert.ok(t.every((x) => !x.done && x.date <= '2026-12-06'));
  assert.ok(t.some((x) => x.late));
  const p2 = replan(plan, now);
  const all2 = items(p2.days);
  assert.ok(all2.some((i) => i.done && i.date === '2026-12-03'), 'Erledigtes bleibt stehen');
  assert.ok(all2.filter((i) => !i.done).every((i) => i.date >= '2026-12-06'), 'Offenes ab heute');
  assert.equal(all2.length, items(days).length, 'nichts geht verloren');
  assert.deepEqual(progress(p2), { done: 1, total: all2.length });
});

test('Themen vom Modell: Name, Priorität 1–3, Grund', () => {
  assert.deepEqual(parseTopic({ t: 'topic', name: 'Plexus brachialis', prio: 3, why: 'in 3 von 4 Altklausuren' }), { name: 'Plexus brachialis', prio: 3, why: 'in 3 von 4 Altklausuren' });
  assert.equal(parseTopic({ t: 'topic', name: 'X', prio: 9 }).prio, 3);
  assert.equal(parseTopic({ t: 'topic', name: 'X', prio: 'hoch' }).prio, 2);
  assert.equal(parseTopic({ t: 'topic', name: '' }), null);
  assert.equal(parseTopic({ t: 'step' }), null);
});

import { topicsFromNotes } from '../js/plan.js';
test('Ohne Gemini: Themen aus den eigenen Stichworten', () => {
  assert.deepEqual(topicsFromNotes('Schulter, Plexus brachialis\nEllenbogen;  \nschulter').map((t) => t.name), ['Schulter', 'Plexus brachialis', 'Ellenbogen']);
  assert.ok(topicsFromNotes('a\nb').every((t) => t.prio === 2 && t.why));
  assert.deepEqual(topicsFromNotes(''), []);
});
