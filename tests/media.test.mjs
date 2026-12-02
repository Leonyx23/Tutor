import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFile, youtubeLinks, linkFile } from '../js/media.js';

test('Dateiart: Fotos, PDF, Aufnahmen, Videos, Text, Office', () => {
  assert.deepEqual(classifyFile({ name: 'a.jpg', type: 'image/jpeg' }), { kind: 'image', mime: 'image/jpeg' });
  assert.equal(classifyFile({ name: 'scan.HEIC', type: '' }).kind, 'image');
  assert.deepEqual(classifyFile({ name: 'skript.pdf', type: '' }), { kind: 'pdf', mime: 'application/pdf' });
  // iPhone-Sprachmemo und Mitschnitte
  assert.deepEqual(classifyFile({ name: 'Vorlesung.m4a', type: 'audio/x-m4a' }), { kind: 'audio', mime: 'audio/aac' });
  assert.deepEqual(classifyFile({ name: 'mitschnitt.mp3', type: 'audio/mpeg' }), { kind: 'audio', mime: 'audio/mp3' });
  assert.deepEqual(classifyFile({ name: 'x.wav', type: '' }), { kind: 'audio', mime: 'audio/wav' });
  assert.deepEqual(classifyFile({ name: 'x.flac', type: 'audio/flac' }), { kind: 'audio', mime: 'audio/flac' });
  // iPad-Video ist .mov (quicktime)
  assert.deepEqual(classifyFile({ name: 'IMG_0001.MOV', type: 'video/quicktime' }), { kind: 'video', mime: 'video/mov' });
  assert.deepEqual(classifyFile({ name: 'clip.mp4', type: 'video/mp4' }), { kind: 'video', mime: 'video/mp4' });
  assert.deepEqual(classifyFile({ name: 'clip.webm', type: '' }), { kind: 'video', mime: 'video/webm' });
  assert.equal(classifyFile({ name: 'n.txt', type: 'text/plain' }).kind, 'text');
  assert.equal(classifyFile({ name: 'n.md', type: '' }).kind, 'text');
  assert.equal(classifyFile({ name: 'folien.pptx', type: '' }).kind, 'office');
  assert.equal(classifyFile({ name: 'x.zip', type: 'application/zip' }).kind, 'other');
});

test('YouTube-Links im Text finden, in einheitliche Form bringen, Text ohne Link zurück', () => {
  const r = youtubeLinks('Fass bitte das Video zusammen https://youtu.be/dQw4w9WgXcQ?t=42 und erklär es');
  assert.deepEqual(r.urls, ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
  assert.equal(r.text, 'Fass bitte das Video zusammen und erklär es');
  const many = youtubeLinks([
    'https://www.youtube.com/watch?v=aaaaaaaaaaa&list=PL1',
    'https://m.youtube.com/watch?feature=share&v=bbbbbbbbbbb',
    'youtube.com/shorts/ccccccccccc',
    'https://www.youtube.com/live/ddddddddddd?si=x',
    'https://www.youtube.com/embed/eeeeeeeeeee',
    'https://youtu.be/aaaaaaaaaaa',
  ].join(' '));
  assert.deepEqual(many.urls.map((u) => u.slice(-11)), ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd', 'eeeeeeeeeee'], 'doppelte nur einmal');
  assert.equal(many.text, '');
  assert.deepEqual(youtubeLinks('kein Link, nur youtube erwähnt').urls, []);
  assert.deepEqual(youtubeLinks('https://example.com/watch?v=aaaaaaaaaaa').urls, []);
});

test('YouTube-Link als Anhang: wird nicht hochgeladen, geht als Link an Gemini', () => {
  const f = linkFile('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(f.link, true);
  assert.equal(f.uri, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.match(f.name, /YouTube/);
  assert.equal(f.mime, undefined);
});
