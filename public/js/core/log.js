// System journal: every subsystem writes here; Terminal `journal`, Settings → Advanced and Task Manager read it.
import { kv } from './kv.js';
const MAX = 800;
const entries = [];
let saveT = null;
export const LEVELS = ['debug', 'info', 'notice', 'warn', 'error'];
export const log = {
  entries,
  async load() { entries.push(...(await kv.get('journal', [])).slice(-MAX)); },
  write(level, source, message, data) {
    const e = { t: Date.now(), level, source, message: String(message) };
    if (data !== undefined) e.data = data;
    entries.push(e);
    if (entries.length > MAX) entries.splice(0, entries.length - MAX);
    log.onwrite?.(e);
    clearTimeout(saveT);
    saveT = setTimeout(() => kv.set('journal', entries.slice(-MAX)).catch(() => {}), 1500);
    if (level === 'error') console.error(`[${source}]`, message, data ?? '');
    return e;
  },
  debug: (s, m, d) => log.write('debug', s, m, d),
  info: (s, m, d) => log.write('info', s, m, d),
  notice: (s, m, d) => log.write('notice', s, m, d),
  warn: (s, m, d) => log.write('warn', s, m, d),
  error: (s, m, d) => log.write('error', s, m, d),
  query({ level, source, since, grep, limit = 200 } = {}) {
    const min = level ? LEVELS.indexOf(level) : 0;
    let r = entries.filter((e) => LEVELS.indexOf(e.level) >= min && (!source || e.source === source) && (!since || e.t >= since) && (!grep || e.message.toLowerCase().includes(grep.toLowerCase())));
    return r.slice(-limit);
  },
  clear() { entries.length = 0; kv.set('journal', []); },
};
