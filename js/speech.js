// Vorlesen (Sprachausgabe des Browsers) und Diktieren (Spracherkennung des Browsers).

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

export function voicesFor(lang) {
  if (!synth) return [];
  const base = lang.split('-')[0];
  return synth.getVoices().filter((v) => v.lang && v.lang.replace('_', '-').toLowerCase().startsWith(base));
}

function bestVoice(lang, uri) {
  const vs = voicesFor(lang);
  if (uri) { const v = vs.find((x) => x.voiceURI === uri); if (v) return v; }
  const score = (v) => (/(premium|enhanced|neural|natural)/i.test(v.name) ? 4 : 0) + (/google/i.test(v.name) ? 3 : 0)
    + (/(anna|petra|helena|katja|marlene|vicki)/i.test(v.name) ? 2 : 0) + (v.lang.replace('_', '-') === lang ? 1 : 0) + (v.localService ? 0.5 : 0);
  return vs.sort((a, b) => score(b) - score(a))[0] || null;
}

// Zeichen, die vorgelesen komisch klingen, in Wörter übersetzen (für beide Stimmen)
export function speakable(text) {
  return String(text)
    .replace(/\s*(→|⇒|->|=>)\s*/g, ' – ').replace(/\s*(↔|<->)\s*/g, ' und ').replace(/\s*←\s*/g, ' – ')
    .replace(/(\d)\s*×\s*(\d)/g, '$1 mal $2').replace(/\s*×\s*/g, ' mal ')
    .replace(/≈\s*/g, 'ungefähr ').replace(/\s*±\s*/g, ' plus minus ')
    .replace(/\s+/g, ' ').trim();
}

// Einzelne Sätze (für die natürliche Stimme); ganz kurze Stücke wie „Genau!“ hängen am nächsten Satz
export function sentences(text) {
  const parts = String(text).replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]*\s*/g) || [String(text)];
  const out = [];
  let cur = '';
  for (const p of parts) {
    cur += p;
    if (cur.trim().length >= 25) { out.push(...chunks(cur)); cur = ''; }
  }
  if (cur.trim()) { if (out.length && cur.trim().length < 25) out[out.length - 1] += ' ' + cur.trim(); else out.push(cur.trim()); }
  return out.map((x) => x.trim()).filter(Boolean);
}

// Sätze in Stücke ≤ 220 Zeichen (Chrome bricht lange Äußerungen sonst ab)
export function chunks(text) {
  const parts = String(text).replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]*\s*/g) || [text];
  const out = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > 220 && cur) { out.push(cur.trim()); cur = ''; }
    cur += p;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export class Speaker {
  constructor(piper = null) { this.gen = 0; this.enabled = true; this.lang = 'de-DE'; this.rate = 1; this.voiceURI = ''; this.piper = piper; this.ctx = null; this.src = null; this.analyser = null; this.speaking = false; this.webTalking = false; }
  get available() { return !!synth && typeof SpeechSynthesisUtterance !== 'undefined'; }

  // Natürliche Stimme (Piper) nur, wenn sie gewählt und geladen ist und auf Deutsch gesprochen wird
  get piperVoice() { return this.voiceURI.startsWith('piper:') ? this.voiceURI.slice(6) : ''; }
  get usePiper() {
    const v = this.piperVoice;
    return !!(v && this.piper && this.piper.voice === v && /^de/i.test(this.lang) && this.audio());
  }

  audio() {
    if (this.ctx) return this.ctx;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    try { this.ctx = new AC(); } catch { return null; }
    // Lautstärke mitlesen, damit der Avatar den Mund im Takt bewegt
    try { this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 512; this.analyser.connect(this.ctx.destination); this.buf = new Float32Array(this.analyser.fftSize); } catch { this.analyser = null; }
    // iOS: wie Musik abspielen, damit der Ton nicht am Lautlos-Schalter hängt
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* egal */ }
    return this.ctx;
  }

  // Auf iOS muss das erste Sprechen aus einem Tippen heraus starten.
  unlock() {
    if (this.piperVoice) { const ctx = this.audio(); if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); }
    if (!this.available || this.unlocked) return;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth.speak(u); this.unlocked = true; } catch { /* egal */ }
  }

  // Die nächsten Schritte schon vorrechnen, damit zwischen den Schritten keine Pause entsteht
  prefetch(text) {
    if (!text || !this.enabled || !this.usePiper) return;
    for (const s of sentences(speakable(text))) this.piper.say(s, this.rate);
  }

  // Liefert ein Versprechen, das endet, wenn fertig gesprochen (oder gelesen) wurde.
  speak(text) {
    const my = ++this.gen;
    const readMs = Math.max(900, String(text).length * 55 / this.rate);
    if (!text) return Promise.resolve();
    if (this.enabled && this.usePiper) return this.speakPiper(speakable(text), my, readMs);
    if (!this.enabled || !this.available) return this.wait(readMs, my);
    return this.speakWeb(chunks(speakable(text)), my, readMs);
  }

  async speakPiper(text, my, readMs) {
    const list = sentences(text); // Satz für Satz: der erste Ton kommt schneller
    const jobs = list.map((s) => this.piper.say(s, this.rate)); // alle Sätze gleich in die Warteschlange
    for (let i = 0; i < jobs.length; i++) {
      const a = await jobs[i];
      if (my !== this.gen) return;
      // Sprach-KI streikt: den Rest mit der Gerätestimme (oder still mit Lesezeit)
      if (!a) return this.available ? this.speakWeb(list.slice(i), my, readMs) : this.wait(readMs, my);
      await this.play(a, my);
      if (my !== this.gen) return;
    }
  }

  play({ pcm, sampleRate }, my) {
    const ctx = this.audio();
    if (!ctx || my !== this.gen) return Promise.resolve();
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    const buf = ctx.createBuffer(1, pcm.length, sampleRate);
    buf.copyToChannel(pcm, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.analyser || ctx.destination);
    return new Promise((resolve) => {
      const done = () => { clearTimeout(guard); if (this.src === src) { this.src = null; this.srcDone = null; this.speaking = false; } resolve(); };
      // Sicherheitsnetz, falls "ended" nie kommt (z. B. Audio auf iOS noch gesperrt)
      const guard = setTimeout(done, (pcm.length / sampleRate) * 1000 + 1500);
      src.onended = done;
      this.src = src; this.srcDone = done; this.speaking = true;
      try { src.start(); } catch { done(); }
    });
  }

  speakWeb(list, my, readMs) {
    try { synth.cancel(); } catch { /* egal */ }
    const voice = bestVoice(this.lang, this.piperVoice ? '' : this.voiceURI);
    return new Promise((resolve) => {
      let i = 0, settled = false;
      const done = () => { if (!settled) { settled = true; clearTimeout(guard); this.speaking = false; this.webTalking = false; resolve(); } };
      // Sicherheitsnetz, falls onend nie kommt
      const guard = setTimeout(done, readMs * 2.2 + 4000);
      const next = () => {
        if (my !== this.gen) return done();
        if (i >= list.length) return done();
        const u = new SpeechSynthesisUtterance(list[i++]);
        u.lang = this.lang; u.rate = this.rate;
        if (voice) u.voice = voice;
        u.onstart = () => { if (my === this.gen) { this.speaking = true; this.webTalking = true; } };
        u.onend = next;
        u.onerror = (e) => { if (e.error === 'interrupted' || e.error === 'canceled') done(); else next(); };
        synth.speak(u);
      };
      next();
    });
  }

  // Wie laut gerade gesprochen wird (0 … ~0,3); nur bei der natürlichen Stimme messbar
  level() {
    if (!this.analyser || !this.src) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
    return Math.sqrt(sum / this.buf.length);
  }

  wait(ms, my) {
    return new Promise((res) => {
      const t0 = Date.now();
      const finish = () => { if (this.waitRes === finish) this.waitRes = null; clearTimeout(this.timer); res(); };
      this.waitRes = finish;
      const tick = () => { if (my !== this.gen || Date.now() - t0 >= ms) finish(); else this.timer = setTimeout(tick, 120); };
      tick();
    });
  }

  stop() {
    this.gen++;
    this.speaking = false; this.webTalking = false;
    if (this.waitRes) this.waitRes();
    if (this.src) { const s = this.src, d = this.srcDone; s.onended = null; try { s.stop(); } catch { /* schon aus */ } if (d) d(); }
    if (this.piper) this.piper.clear();
    try { synth && synth.cancel(); } catch { /* egal */ }
  }
}

export class Listener {
  constructor() {
    const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    this.SR = SR || null;
    this.rec = null;
  }
  get available() { return !!this.SR; }
  get active() { return !!this.rec; }

  start(lang, { onText, onEnd, onError, continuous = false }) {
    if (!this.SR) return false;
    this.stop();
    const rec = new this.SR();
    rec.lang = lang; rec.interimResults = true; rec.continuous = continuous; rec.maxAlternatives = 1;
    let finalText = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      onText && onText((finalText + interim).trim(), !interim);
    };
    rec.onerror = (e) => { onError && onError(e.error); };
    rec.onend = () => { this.rec = null; onEnd && onEnd(finalText.trim()); };
    try { rec.start(); this.rec = rec; return true; } catch (e) { onError && onError(String(e)); return false; }
  }
  stop() { if (this.rec) { try { this.rec.stop(); } catch { /* egal */ } } }
}
