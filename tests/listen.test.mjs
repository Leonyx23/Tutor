import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenScript, encodeWav, durationText } from '../js/listen.js';

const L = {
  title: 'Die Muskelpumpe',
  script: [
    { say: 'Heute geht es um die Muskelpumpe.', src: 'main' },
    { say: 'Gute Frage, das erkläre ich kurz.', src: 'ins' },
    { say: '', src: 'main' },
    { say: 'Die Venenklappen verhindern den Rückfluss.', src: 'main' },
  ],
  notes: { points: ['Muskeln drücken die Venen zusammen.'], terms: [{ term: 'Venenklappe', def: 'Ventil in der Vene' }] },
  quiz: { q: [{ q: 'Was verhindert den Rückfluss?', o: ['Venenklappen', 'Arterien'], a: 0, why: 'Sie schließen bei Rückfluss.' }] },
};

test('Hörfassung: Einleitung, Lektion ohne Zwischenfragen, Merksätze, Begriffe, Fragen mit Denkpause, Abschluss', () => {
  const segs = listenScript(L);
  const texts = segs.map((s) => s.text);
  assert.match(texts[0], /Die Muskelpumpe/);
  assert.ok(texts.includes('Heute geht es um die Muskelpumpe.'));
  assert.ok(!texts.some((t) => /Gute Frage/.test(t)), 'Zwischenfragen bleiben draußen');
  assert.ok(!texts.includes(''), 'keine leeren Stücke');
  assert.ok(texts.indexOf('Zum Merken.') > texts.indexOf('Die Venenklappen verhindern den Rückfluss.'));
  assert.ok(texts.includes('Venenklappe: Ventil in der Vene'));
  const q = segs.findIndex((s) => /^Frage 1:/.test(s.text));
  assert.ok(q > 0 && segs[q].pause >= 3, 'nach der Frage Zeit zum Nachdenken');
  assert.match(segs[q + 1].text, /Venenklappen/);
  assert.match(texts[texts.length - 1], /Hörstunde/);
  // ohne Notizen und Quiz geht es auch
  assert.ok(listenScript({ title: 'x', script: [{ say: 'Hallo.' }] }).length >= 3);
});

test('WAV: Kopf stimmt, Stille zwischen den Stücken, Werte begrenzt', () => {
  const rate = 1000;
  const a = new Float32Array([0, 0.5, -0.5, 2]);
  const b = new Float32Array([1, -1]);
  const bytes = encodeWav([{ pcm: a, pause: 0.01 }, { pcm: b, pause: 0 }], rate);
  const v = new DataView(bytes.buffer);
  const tag = (o) => String.fromCharCode(...bytes.slice(o, o + 4));
  assert.equal(tag(0), 'RIFF'); assert.equal(tag(8), 'WAVE'); assert.equal(tag(12), 'fmt '); assert.equal(tag(36), 'data');
  assert.equal(v.getUint16(22, true), 1, 'mono');
  assert.equal(v.getUint32(24, true), rate);
  const samples = 4 + 10 + 2;
  assert.equal(v.getUint32(40, true), samples * 2);
  assert.equal(bytes.length, 44 + samples * 2);
  assert.equal(v.getInt16(44 + 2 * 1, true), Math.round(0.5 * 32767));
  assert.equal(v.getInt16(44 + 2 * 3, true), 32767, 'übersteuert wird begrenzt');
  assert.equal(v.getInt16(44 + 2 * 5, true), 0, 'Pause ist Stille');
  assert.equal(v.getInt16(44 + 2 * 15, true), -32767);
});

test('Dauer lesbar', () => {
  assert.equal(durationText(42), '1 Min');
  assert.equal(durationText(9 * 60 + 40), '10 Min');
  assert.equal(durationText(75 * 60), '1 Std 15 Min');
});
