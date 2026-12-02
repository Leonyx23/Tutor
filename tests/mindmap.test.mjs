import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mindmapEls } from '../js/mindmap.js';
import { normalizeElement, bboxOf, W } from '../js/layout.js';
import { toEvent } from '../js/prompt.js';

const H = 600;
let n = 0;
const norm = (els) => els.map((e) => normalizeElement(e, () => 'm' + (++n)));
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
// schneidet die Strecke das Rechteck?
function segHits(p, r) {
  const [x1, y1, x2, y2] = p;
  for (let t = 0; t <= 1; t += 0.01) {
    const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
    if (x > r.x + 2 && x < r.x + r.w - 2 && y > r.y + 2 && y < r.y + r.h - 2) return true;
  }
  return false;
}

const MAP = (k) => ({
  center: 'Herzzyklus',
  branches: Array.from({ length: k }, (_, i) => ({ s: ['Systole', 'Diastole', 'Herzklappen', 'Herztöne', 'Druckverläufe im linken Ventrikel', 'Steuerung'][i], items: ['Anspannungsphase', 'Austreibungsphase mit Taschenklappen offen', 'Füllung'].slice(0, (i % 3) + 1) })),
});

test('Mindmap: 1 bis 6 Äste passen auf die Tafel, nichts überlappt, Linien kreuzen keine Schrift', () => {
  for (let k = 1; k <= 6; k++) {
    const els = norm(mindmapEls(MAP(k)));
    assert.ok(els.every(Boolean), `alle Elemente gültig (k=${k})`);
    const boxes = els.filter((e) => e.k !== 'line').map(bboxOf);
    for (const b of boxes) assert.ok(b.x >= 10 && b.y >= 10 && b.x + b.w <= W - 10 && b.y + b.h <= H - 10, `innerhalb der Tafel (k=${k}) ${JSON.stringify(b)}`);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i], boxes[j]), `kein Überlappen (k=${k}, ${i}/${j})`);
    const lines = els.filter((e) => e.k === 'line');
    assert.equal(lines.length, k, 'eine Linie je Ast');
    const texts = els.filter((e) => e.k === 'text').map(bboxOf);
    for (const l of lines) for (const t of texts) assert.ok(!segHits(l.p, t), `Linie kreuzt keine Schrift (k=${k})`);
    assert.ok(els.filter((e) => e.k === 'text').every((e) => e.size >= 16), 'Schrift nicht winzig');
  }
});

test('Mindmap: Mitte, Äste in Farben, Stichworte darunter', () => {
  const els = mindmapEls(MAP(3));
  assert.equal(els[0].k, 'box'); assert.equal(els[0].s, 'Herzzyklus');
  const branchBoxes = els.filter((e) => e.k === 'box').slice(1);
  assert.deepEqual(branchBoxes.map((b) => b.s), ['Systole', 'Diastole', 'Herzklappen']);
  assert.equal(new Set(branchBoxes.map((b) => b.c)).size, 3);
  assert.ok(els.some((e) => e.k === 'text' && /Füllung/.test(e.s)));
});

test('toEvent map: Mitte und Äste, gekürzt und begrenzt', () => {
  const e = toEvent({ t: 'map', center: 'Herz', b: [{ s: 'A', i: ['1', '2', '3', '4'] }, { s: '' }, ...Array(8).fill({ s: 'X', i: [] })] });
  assert.equal(e.type, 'map');
  assert.equal(e.center, 'Herz');
  assert.equal(e.branches.length, 6);
  assert.deepEqual(e.branches[0], { s: 'A', items: ['1', '2', '3'] });
  assert.equal(toEvent({ t: 'map', center: 'Herz', branches: [] }), null, 'ohne Äste keine Mindmap');
});

import { wrapText } from '../js/layout.js';
test('Mindmap: lange Wörter werden kleiner statt getrennt', () => {
  const els = mindmapEls({ center: 'Schultergelenkkapsel', branches: [{ s: 'Glenohumeralgelenk', items: ['Lig. glenohumeralia'] }] });
  for (const b of els.filter((e) => e.k === 'box')) {
    const lines = wrapText(b.s, b.size, b.w - 14);
    assert.ok(!lines.some((l) => l.endsWith('-')), `ohne Trennstrich: ${lines.join(' | ')} (${b.size})`);
    assert.ok(b.size >= 16);
  }
});
