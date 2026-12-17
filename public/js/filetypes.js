// File kinds, MIME types and human names. Shared by the VFS, Finder, Terminal and the server.
const KINDS = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg', 'heic'],
  video: ['mp4', 'm4v', 'mov', 'webm', 'ogv'],
  audio: ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'flac', 'opus'],
  pdf: ['pdf'],
  code: ['js', 'mjs', 'ts', 'css', 'py', 'sh', 'nsh', 'c', 'h', 'cpp', 'rs', 'go', 'java', 'sql', 'bat', 'json', 'xml', 'yml', 'yaml', 'toml', 'ini', 'conf'],
  text: ['txt', 'md', 'markdown', 'log', 'csv', 'tsv', 'rtf', 'ics', 'nfo'],
  web: ['html', 'htm'],
  dos: ['exe', 'com', 'jsdos'],
  archive: ['zip', 'tar', 'gz', 'tgz', 'rar', '7z'],
  font: ['ttf', 'otf', 'woff', 'woff2'],
  app: ['app'],
};
const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml', heic: 'image/heic',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  flac: 'audio/flac', opus: 'audio/opus', pdf: 'application/pdf', json: 'application/json', csv: 'text/csv',
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', zip: 'application/zip',
  gz: 'application/gzip', tgz: 'application/gzip', tar: 'application/x-tar', md: 'text/markdown', ics: 'text/calendar', xml: 'application/xml',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};
const KIND_NAMES = {
  image: 'Изображение', video: 'Видео', audio: 'Аудио', pdf: 'Документ PDF', code: 'Исходный код', text: 'Текстовый документ',
  web: 'Веб-страница', dos: 'Программа DOS', archive: 'Архив', font: 'Шрифт', app: 'Приложение', other: 'Документ', dir: 'Папка',
};

export const ext = (name) => {
  const m = /\.([^./]+)$/.exec(name || '');
  return m && m.index > 0 ? m[1].toLowerCase() : '';
};
export function kindOf(name) {
  const e = ext(name);
  for (const [k, list] of Object.entries(KINDS)) if (list.includes(e)) return k;
  return 'other';
}
export const isTextual = (name) => ['text', 'code', 'web'].includes(kindOf(name)) || ['svg'].includes(ext(name));
export const kindName = (entry) => entry.type === 'dir' ? KIND_NAMES.dir : (ext(entry.name) && kindOf(entry.name) === 'other' ? `Документ ${ext(entry.name).toUpperCase()}` : KIND_NAMES[kindOf(entry.name)]);
export const mimeOf = (name) => MIME[ext(name)] || (['text', 'code'].includes(kindOf(name)) ? 'text/plain' : 'application/octet-stream');
export const isRunnable = (name) => ['html', 'htm', 'js', 'py', 'exe', 'com', 'jsdos'].includes(ext(name));
export const KIND_LIST = Object.keys(KINDS);

export function humanSize(n) {
  if (n == null) return '—';
  const u = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i];
}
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
