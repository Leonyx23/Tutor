// Hörfassung einer Lektion: was gesprochen wird (mit Pausen) und das Zusammensetzen zu einer WAV-Datei.
// Eine echte Audiodatei läuft im <audio>-Element auch bei gesperrtem Bildschirm weiter.

export function listenScript(l) {
  const segs = [];
  const add = (text, pause = 0.6) => { const t = String(text || '').trim(); if (t) segs.push({ text: t, pause }); };
  add(`${l.title || 'Lektion'}. Eine Hörstunde mit deinem Tutor.`, 0.9);
  for (const it of l.script || []) if (it.src !== 'ins') add(it.say, 0.6);
  const n = l.notes;
  if (n?.points?.length) { add('Zum Merken.', 0.4); for (const p of n.points) add(p, 0.7); }
  if (n?.terms?.length) { add('Wichtige Begriffe.', 0.4); for (const t of n.terms) add(`${t.term}: ${t.def}`, 0.7); }
  const qs = (l.quiz?.q || []).slice(0, 4);
  if (qs.length) {
    add('Zum Schluss ein paar Fragen zum Mitdenken. Nach jeder Frage hast du kurz Zeit.', 0.8);
    qs.forEach((q, i) => {
      add(`Frage ${i + 1}: ${q.q}`, 4);
      add(`Die Antwort: ${q.o[q.a]}. ${q.why || ''}`, 1);
    });
  }
  add('Das war die Hörstunde. Bis zum nächsten Mal!', 0);
  return segs;
}

// parts: [{ pcm: Float32Array, pause: Sekunden Stille danach }] → WAV (16 Bit, mono)
export function encodeWav(parts, rate) {
  const total = parts.reduce((a, p) => a + p.pcm.length + Math.round((p.pause || 0) * rate), 0);
  const out = new Uint8Array(44 + total * 2);
  const v = new DataView(out.buffer);
  const tag = (o, s) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + total * 2, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, total * 2, true);
  let o = 44;
  for (const p of parts) {
    for (let i = 0; i < p.pcm.length; i++, o += 2) {
      const x = Math.max(-1, Math.min(1, p.pcm[i] || 0));
      v.setInt16(o, Math.round(x * 32767), true);
    }
    o += Math.round((p.pause || 0) * rate) * 2; // Stille (Nullen)
  }
  return out;
}

export function durationText(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m} Min` : `${Math.floor(m / 60)} Std${m % 60 ? ` ${m % 60} Min` : ''}`;
}
