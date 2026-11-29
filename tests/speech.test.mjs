import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speakable, chunks } from '../js/speech.js';

test('speakable liest Pfeile und Zeichen als Wörter', () => {
  assert.equal(speakable('Muskel spannt an → Vene wird gedrückt'), 'Muskel spannt an – Vene wird gedrückt');
  assert.equal(speakable('HZV = 70 × 80 ml'), 'HZV = 70 mal 80 ml');
  assert.equal(speakable('Systole ↔ Diastole'), 'Systole und Diastole');
  assert.equal(speakable('≈ 5 l/min'), 'ungefähr 5 l/min');
});

test('chunks teilt lange Texte an Satzenden in Stücke bis 220 Zeichen', () => {
  const t = 'Erster Satz ist kurz. ' + 'Ein langer Satz mit vielen Wörtern über Venenklappen und Muskeln. '.repeat(6);
  const c = chunks(t);
  assert.ok(c.length > 1);
  for (const x of c) assert.ok(x.length <= 220 || !x.includes('. '), x);
  assert.equal(c.join(' ').replace(/\s+/g, ' '), t.trim().replace(/\s+/g, ' '));
});

test('sentences: Satz für Satz, kurze Ausrufe hängen am nächsten Satz', async () => {
  const { sentences } = await import('../js/speech.js');
  assert.deepEqual(sentences('Genau! Das Herz pumpt Blut durch den Körper. Die Venen bringen es zurück zum Herzen.'),
    ['Genau! Das Herz pumpt Blut durch den Körper.', 'Die Venen bringen es zurück zum Herzen.']);
  assert.deepEqual(sentences('Das Herz pumpt Blut durch den Körper. Super.'), ['Das Herz pumpt Blut durch den Körper. Super.']);
  assert.deepEqual(sentences('Ohne Punkt am Ende'), ['Ohne Punkt am Ende']);
});
