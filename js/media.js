// Unterlagen erkennen: welche Art Datei, welcher MIME-Typ für Gemini, und YouTube-Links im Text.

const IMAGE = { heic: 'image/heic', heif: 'image/heif', png: 'image/png', webp: 'image/webp', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
// Gemini nennt diese Audio-Typen: wav, mp3, aiff, aac, ogg, flac. m4a (iPhone-Sprachmemo) ist AAC.
const AUDIO = { mp3: 'audio/mp3', wav: 'audio/wav', m4a: 'audio/aac', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff' };
// Videos vom iPad sind .mov (video/quicktime), Gemini schreibt dafür video/mov
const VIDEO = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mov', webm: 'video/webm', mpeg: 'video/mpeg', mpg: 'video/mpg', avi: 'video/avi', wmv: 'video/wmv', '3gp': 'video/3gpp', flv: 'video/x-flv' };
const TYPE = {
  'audio/mpeg': 'audio/mp3', 'audio/mp3': 'audio/mp3', 'audio/x-m4a': 'audio/aac', 'audio/m4a': 'audio/aac', 'audio/mp4': 'audio/aac',
  'audio/aac': 'audio/aac', 'audio/x-wav': 'audio/wav', 'audio/wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/ogg': 'audio/ogg',
  'audio/flac': 'audio/flac', 'audio/x-flac': 'audio/flac', 'audio/aiff': 'audio/aiff', 'audio/x-aiff': 'audio/aiff',
  'video/quicktime': 'video/mov', 'video/mp4': 'video/mp4', 'video/webm': 'video/webm', 'video/mpeg': 'video/mpeg',
  'video/x-msvideo': 'video/avi', 'video/3gpp': 'video/3gpp', 'video/x-flv': 'video/x-flv', 'video/x-ms-wmv': 'video/wmv',
};

export function classifyFile({ name = '', type = '' }) {
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] || '').toLowerCase();
  const t = String(type).toLowerCase();
  if (t.startsWith('image/') || IMAGE[ext]) return { kind: 'image', mime: t.startsWith('image/') ? t : IMAGE[ext] };
  if (t === 'application/pdf' || ext === 'pdf') return { kind: 'pdf', mime: 'application/pdf' };
  if (AUDIO[ext] && !t.startsWith('video/')) return { kind: 'audio', mime: AUDIO[ext] };
  if (VIDEO[ext] && !t.startsWith('audio/')) return { kind: 'video', mime: VIDEO[ext] };
  if (t.startsWith('audio/')) return { kind: 'audio', mime: TYPE[t] || t };
  if (t.startsWith('video/')) return { kind: 'video', mime: TYPE[t] || t };
  if (t.startsWith('text/') || /^(txt|md|csv)$/.test(ext)) return { kind: 'text', mime: 'text/plain' };
  if (/^(pptx?|key|docx?|xlsx?|odt|odp|pages)$/.test(ext)) return { kind: 'office', mime: '' };
  return { kind: 'other', mime: t };
}

// YouTube-Links (watch, youtu.be, shorts, live, embed) – Gemini kann öffentliche Videos direkt ansehen
const YT = /(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtube\.com\/(?:watch\?\S*?\bv=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})\S*/gi;
export function youtubeLinks(text) {
  const urls = [];
  const rest = String(text).replace(YT, (_, id) => {
    const u = 'https://www.youtube.com/watch?v=' + id;
    if (!urls.includes(u)) urls.push(u);
    return ' ';
  });
  return { urls, text: rest.replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').trim() };
}

export function linkFile(url) {
  const id = url.slice(-11);
  return { name: `YouTube-Video (${id})`, link: true, kind: 'youtube', uri: url };
}
