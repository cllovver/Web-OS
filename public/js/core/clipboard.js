// Clipboard service: text goes to the device clipboard as well; files are an internal copy/cut clipboard.
// Keeps a history (Settings → Privacy can turn it off).
import { sys } from './sys.js';

export class Clipboard {
  constructor(bus) { this.bus = bus; this.files = null; this.history = []; }
  async copyText(text, source) {
    text = String(text);
    try { await navigator.clipboard?.writeText(text); } catch {}
    this.text = text;
    if (sys.settings.get('privacy.clipboardHistory') && text.trim()) {
      this.history = [{ type: 'text', text, t: Date.now(), source }, ...this.history.filter((h) => h.text !== text)].slice(0, 40);
    }
    this.bus.emit('clipboard', { type: 'text' });
  }
  async readText() {
    try { const t = await navigator.clipboard?.readText(); if (t != null) return t; } catch {}
    return this.text ?? '';
  }
  setFiles(paths, op = 'copy') {
    this.files = { paths: [...paths], op, t: Date.now() };
    if (sys.settings.get('privacy.clipboardHistory')) this.history = [{ type: 'files', paths: [...paths], op, t: Date.now() }, ...this.history].slice(0, 40);
    this.bus.emit('clipboard', { type: 'files' });
  }
  // Paste copied/cut files into dir. Returns created paths.
  async pasteFiles(dir) {
    if (!this.files) return [];
    const out = [];
    for (const p of this.files.paths) {
      const name = p.split('/').pop();
      if (this.files.op === 'cut') {
        const to = await sys.fs.freeName(dir, name);
        if (p !== to) out.push((await sys.fs.move(p, to)).path);
      } else {
        const to = await sys.fs.freeName(dir, name);
        out.push((await sys.fs.copy(p, to)).path);
      }
    }
    if (this.files.op === 'cut') this.files = null;
    this.bus.emit('clipboard', { type: 'files' });
    return out;
  }
  clearHistory() { this.history = []; this.bus.emit('clipboard', {}); }
}
