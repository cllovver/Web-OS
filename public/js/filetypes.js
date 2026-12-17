// File kinds, MIME types and which app opens what. Shared by Finder, Desktop, Terminal and Spotlight.
const KINDS = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg', 'heic'],
  video: ['mp4', 'm4v', 'mov', 'webm', 'ogv'],
  audio: ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'flac', 'opus'],
  pdf: ['pdf'],
  text: ['txt', 'md', 'markdown', 'log', 'csv', 'json', 'xml', 'yml', 'yaml', 'ini', 'conf', 'toml',
    'js', 'mjs', 'ts', 'css', 'py', 'sh', 'c', 'h', 'cpp', 'rs', 'go', 'java', 'sql', 'bat', 'rtf'],
  web: ['html', 'htm'],
  dos: ['exe', 'com', 'jsdos'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz'],
};
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml', heic: 'image/heic',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  flac: 'audio/flac', opus: 'audio/opus', pdf: 'application/pdf', json: 'application/json',
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', zip: 'application/zip',
};

export const ext = (name) => {
  const m = /\.([^./]+)$/.exec(name || '');
  return m ? m[1].toLowerCase() : '';
};

export function kindOf(name) {
  const e = ext(name);
  for (const [k, list] of Object.entries(KINDS)) if (list.includes(e)) return k;
  return 'other';
}

export const mimeOf = (name) => MIME[ext(name)] || (kindOf(name) === 'text' ? 'text/plain' : 'application/octet-stream');

// Default app for a file. Runnable code goes to the sandboxed Runner.
export function appFor(name) {
  const e = ext(name);
  if (e === 'py' || e === 'js') return 'runner';
  if (e === 'zip') return 'runner'; // zip with a DOS program inside
  const k = kindOf(name);
  return { image: 'preview', pdf: 'preview', video: 'player', audio: 'player', text: 'textedit', web: 'runner', dos: 'runner' }[k] || null;
}

export const isRunnable = (name) => ['html', 'htm', 'js', 'py', 'exe', 'com', 'jsdos', 'zip'].includes(ext(name));

export function humanSize(n) {
  if (n == null) return '—';
  const u = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i];
}

// Normalise a virtual path: always absolute, no '.', '..', or duplicate slashes.
export function normPath(p) {
  const out = [];
  for (const part of String(p || '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return '/' + out.join('/');
}
export const dirname = (p) => normPath(normPath(p) + '/..');
export const basename = (p) => normPath(p).split('/').pop();
export const join = (...a) => normPath(a.join('/'));
