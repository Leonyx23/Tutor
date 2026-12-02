// Mindmap als Zusammenfassungsseite: Thema in der Mitte, bis zu 6 Äste links und rechts.
// Das Layout rechnet die App selbst (feste Spalten), damit nichts überlappt; das Modell liefert nur die Wörter.
import { wrapText, textWidth, W } from './layout.js';

const H = 600;
const COLORS = ['blue', 'red', 'green', 'orange', 'purple', 'ink'];
const COL_W = 240;
const LEFT = 20, RIGHT = W - 20 - COL_W;           // äußere Spalten für Äste und Stichworte
const MID_X = 300, MID_W = W - 2 * MID_X;          // Mitte, mit 40 Luft zu beiden Spalten

// Schrift so wählen, dass der Text in höchstens maxLines Zeilen in die Breite passt
function fitBox(s, size, w, maxLines) {
  // erst so klein, dass das längste Wort in eine Zeile passt (keine Trennstriche wie „Schultergele-nk“)
  const longest = String(s).split(/\s+/).reduce((m, x) => (textWidth(x, size) > textWidth(m, size) ? x : m), '');
  while (size > 16 && textWidth(longest, size) > w - 14) size -= 1;
  let lines = wrapText(s, size, w - 14);
  while (lines.length > maxLines && size > 16) { size -= 1; lines = wrapText(s, size, w - 14); }
  return { size, lines: Math.min(lines.length, maxLines) };
}
function fitLine(s, size, w) {
  while (textWidth(s, size) > w && size > 16) size -= 1;
  let t = s;
  while (textWidth(t, size) > w && t.length > 4) t = t.slice(0, -2).trimEnd() + '…';
  return { s: t, size };
}

export function mindmapEls(map) {
  const branches = (map.branches || []).slice(0, 6);
  const els = [];
  const c = fitBox(map.center || '', 26, MID_W, 2);
  const ch = Math.round(c.lines * c.size * 1.2 + 22);
  const cy = H / 2;
  els.push({ k: 'box', id: 'mmc', x: MID_X, y: Math.round(cy - ch / 2), w: MID_W, h: ch, s: map.center, size: c.size, c: 'ink' });

  const rows = Math.max(1, Math.ceil(branches.length / 2));
  const rh = (H - 40) / rows;
  const lines = [];
  branches.forEach((b, i) => {
    const left = i % 2 === 0;
    const row = Math.floor(i / 2);
    const x = left ? LEFT : RIGHT;
    const col = COLORS[i % COLORS.length];
    const bf = fitBox(b.s, 22, COL_W, 2);
    const bh = Math.round(bf.lines * bf.size * 1.2 + 16);
    const items = (b.items || []).slice(0, 3).map((it) => fitLine('• ' + it, 21, COL_W - 14));
    const lh = (sz) => Math.round(sz * 1.35);
    const blockH = bh + (items.length ? 8 : 0) + items.reduce((a, it) => a + lh(it.size), 0);
    const top = Math.round(20 + row * rh + (rh - blockH) / 2);
    els.push({ k: 'box', id: 'mmb' + i, x, y: top, w: COL_W, h: bh, s: b.s, size: bf.size, c: col });
    let y = top + bh + 8;
    items.forEach((it, j) => {
      y += lh(it.size);
      els.push({ k: 'text', id: `mmi${i}_${j}`, x: x + 8, y: Math.round(y - it.size * 0.3), s: it.s, size: it.size, w: COL_W - 12, c: 'ink' });
    });
    // Linie vom Rand der Mitte zum Ast (verläuft nur im freien Streifen zwischen den Spalten)
    const sy = Math.round(cy + (row - (rows - 1) / 2) * 12);
    lines.push({ k: 'line', id: 'mml' + i, p: left ? [MID_X, sy, x + COL_W, top + bh / 2] : [MID_X + MID_W, sy, x, top + bh / 2], c: col, lw: 3 });
  });
  return [...els.slice(0, 1), ...lines, ...els.slice(1)];
}
