// Prüfungsplan: Themen auf die Tage bis zur Prüfung verteilen.
// Erst jedes Thema lernen (wichtigste zuerst), wichtige Themen etwas später dem Prüfer erklären (Feynman),
// am letzten Tag vor der Prüfung eine Generalprobe. Ein Lerntag beginnt um 4 Uhr (wie bei den Karteikarten).

const DAY_START = 4;
const pad = (n) => String(n).padStart(2, '0');

export function planDay(now = new Date()) {
  const d = new Date(now.getTime() - DAY_START * 3600e3);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const utc = (ymd) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10));
export const addDays = (ymd, n) => new Date(utc(ymd) + n * 86400e3).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400e3);
export const daysLeft = (exam, now = new Date()) => daysBetween(planDay(now), exam);

export const KIND = { learn: 'lernen', explain: 'dem Prüfer erklären', exam: 'alles noch einmal' };

// Tage für eine Folge von Sitzungen: mit Abstand, wenn Zeit ist; sonst gleichmäßig voll
function assign(seq, start, avail) {
  const n = seq.length;
  const per = Math.ceil(n / avail);
  const map = new Map();
  seq.forEach((it, k) => {
    const idx = n <= avail ? Math.floor((k * avail) / n) : Math.floor(k / per);
    const date = addDays(start, idx);
    if (!map.has(date)) map.set(date, []);
    map.get(date).push(it);
  });
  return map;
}

export function buildPlan(topics, { today, exam, perDay = 2 }) {
  const nDays = daysBetween(today, exam);
  if (nDays <= 0) return [];
  const sorted = [...topics].sort((a, b) => b.prio - a.prio);
  let n = 0;
  const mk = (kind, topic) => ({ id: 'p' + (++n), kind, topic, done: false });
  if (nDays === 1) {
    return [{ date: today, items: [...sorted.slice(0, Math.max(2, perDay)).map((t) => mk('learn', t.name)), mk('exam', '')] }];
  }
  const avail = nDays - 1; // der letzte Tag ist für die Generalprobe
  let explain = sorted.filter((t) => t.prio >= 2);
  while (sorted.length + explain.length > avail * perDay && explain.length) explain = explain.slice(0, -1);
  const want = new Set(explain.map((t) => t.name));
  // Erklären kommt zwei Themen nach dem Lernen dran, damit etwas Zeit dazwischen liegt
  const seq = []; const pending = [];
  sorted.forEach((t, i) => {
    seq.push(mk('learn', t.name));
    if (want.has(t.name)) pending.push({ item: mk('explain', t.name), after: i + 2 });
    while (pending.length && pending[0].after <= i) seq.push(pending.shift().item);
  });
  for (const p of pending) seq.push(p.item);
  const map = assign(seq, today, avail);
  const days = [...map.entries()].map(([date, items]) => ({ date, items }));
  days.push({ date: addDays(today, nDays - 1), items: [mk('exam', '')] });
  return days;
}

// Verpasstes und Offenes ab heute neu verteilen; Erledigtes bleibt, wo es war
export function replan(plan, now = new Date()) {
  const today = planDay(now);
  const nDays = daysBetween(today, plan.exam);
  const done = []; const open = []; let exam = null;
  for (const d of plan.days) for (const it of d.items) {
    if (it.done) done.push({ date: d.date, it });
    else if (it.kind === 'exam') exam = it;
    else open.push(it);
  }
  const map = new Map();
  const put = (date, it) => { if (!map.has(date)) map.set(date, []); map.get(date).push(it); };
  for (const x of done) put(x.date, x.it);
  if (nDays <= 1) { for (const it of open) put(today, it); if (exam) put(today, exam); }
  else {
    if (open.length) for (const [date, items] of assign(open, today, nDays - 1)) for (const it of items) put(date, it);
    if (exam) put(addDays(today, nDays - 1), exam);
  }
  const days = [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, items]) => ({ date, items }));
  return { ...plan, days };
}

// Was heute dran ist, mit verpassten Sitzungen von vorher (late)
export function todayItems(plan, now = new Date()) {
  const today = planDay(now);
  const out = [];
  for (const d of plan.days) {
    if (d.date > today) break;
    for (const it of d.items) if (!it.done) out.push({ ...it, date: d.date, late: d.date < today });
  }
  return out;
}

export function progress(plan) {
  const all = plan.days.flatMap((d) => d.items);
  return { done: all.filter((i) => i.done).length, total: all.length };
}

export function parseTopic(obj) {
  if (!obj || obj.t !== 'topic') return null;
  const name = String(obj.name ?? obj.s ?? '').trim().slice(0, 60);
  if (!name) return null;
  const p = Number(obj.prio);
  const prio = Number.isFinite(p) ? Math.max(1, Math.min(3, Math.round(p))) : 2;
  return { name, prio, why: String(obj.why ?? '').trim().slice(0, 140) };
}

// Wenn Gemini nicht kann: Themen aus den eigenen Stichworten (je Zeile oder Komma eines)
export function topicsFromNotes(notes) {
  const out = [];
  for (const raw of String(notes || '').split(/[\n,;]+/)) {
    const name = raw.trim().slice(0, 60);
    if (name && !out.some((t) => t.name.toLowerCase() === name.toLowerCase())) out.push({ name, prio: 2, why: 'aus deinen Stichworten' });
  }
  return out.slice(0, 14);
}
