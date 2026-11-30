// Gezeichnete Avatare der natürlichen Stimmen (avatars/*.svg). Beim Sprechen bewegt sich der Mund
// (im Takt der Lautstärke, bei der Gerätestimme gleichmäßig), ab und zu blinzeln sie.
const FILES = {
  'de_DE-kerstin-medium': 'avatars/kerstin.svg',
  'de_DE-thorsten-medium': 'avatars/thorsten.svg',
};
const texts = new Map();
const live = new Set();     // eingehängte Avatare: { svg, open, blinkAt, blinkUntil }
let speaker = null, raf = 0;
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const hasAvatar = (voice) => Object.hasOwn(FILES, voice);

function text(voice) {
  if (!texts.has(voice)) texts.set(voice, fetch(FILES[voice]).then((r) => (r.ok ? r.text() : '')).catch(() => ''));
  return texts.get(voice);
}

export function useSpeaker(s) { speaker = s; }

// Avatar der Stimme in el zeigen (oder el leeren, wenn es keinen gibt). Liefert true, wenn einer da ist.
// face: nur den Kopf zeigen (für kleine Plätze)
export async function mount(el, voice, { face = false } = {}) {
  for (const a of live) if (el.contains(a.svg)) live.delete(a);
  if (!hasAvatar(voice)) { el.replaceChildren(); return false; }
  const src = await text(voice);
  if (!src) { el.replaceChildren(); return false; }
  const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
  if (doc.querySelector('parsererror')) { el.replaceChildren(); return false; }
  const svg = document.importNode(doc.documentElement, true);
  svg.setAttribute('aria-hidden', 'true');
  if (face) svg.setAttribute('viewBox', '100 40 200 200');
  el.replaceChildren(svg);
  live.add({ svg, open: false, blinkAt: performance.now() + 1500 + Math.random() * 3000, blinkUntil: 0 });
  if (!raf) raf = requestAnimationFrame(frame);
  return true;
}

function show(svg, sel, on) { const g = svg.querySelector(sel); if (g) g.setAttribute('opacity', on ? '1' : '0'); }

function frame(now) {
  raf = 0;
  let seen = false;
  for (const a of [...live]) {
    if (!a.svg.isConnected) { live.delete(a); continue; }
    if (still() || !a.svg.getClientRects().length) continue; // ausgeblendet: nichts zu tun
    seen = true;
    // Mund: offen, solange es laut genug ist (natürliche Stimme) bzw. im Wechsel (Gerätestimme)
    let open = false;
    if (speaker && speaker.speaking) open = speaker.webTalking ? Math.floor(now / 150) % 2 === 0 : speaker.level() > 0.035;
    if (open !== a.open) { a.open = open; show(a.svg, '.mouth-open', open); show(a.svg, '.mouth-closed', !open); }
    // Blinzeln alle paar Sekunden
    if (now >= a.blinkAt) { a.blinkUntil = now + 130; a.blinkAt = now + 2500 + Math.random() * 3500; }
    const shut = now < a.blinkUntil;
    if (shut !== !!a.shut) { a.shut = shut; show(a.svg, '.eyes', !shut); show(a.svg, '.eye-closed', shut); }
  }
  // Sichtbar: jedes Bild; sonst nur ab und zu nachsehen (spart Akku)
  if (live.size) { if (seen) raf = requestAnimationFrame(frame); else raf = setTimeout(() => frame(performance.now()), 400); }
}
