// Archiver: browse ZIP, TAR, TGZ and GZ archives like folders, open or extract single files or everything,
// check integrity, add or remove files (ZIP and TAR are rebuilt), and create new archives from files and folders.
import { sys } from '../core/sys.js';
import { h, svgSym, fill, sym } from '../ui/dom.js';
import { fileIcon, folderIcon } from '../ui/icons.js';
import { sortableTable, confirmBox, dialog } from '../ui/components.js';
import { openFile, chooseFolder, saveFile } from '../ui/filedialog.js';
import { openArchive, zipCreate, tarCreate, gzip } from '../core/archive.js';
import { scan } from '../scanner.js';
import { basename, dirname, join, humanSize, stem } from '../core/util.js';

const FORMATS = [['zip', 'ZIP — for every system'], ['tgz', 'TAR.GZ — for Linux and macOS'], ['tar', 'TAR — no compression']];

class Archiver {
  constructor(ctx) {
    this.ctx = ctx;
    this.win = ctx.openWindow({ title: 'Archiver', width: 760, height: 520, minWidth: 340, minHeight: 300, chrome: 'unified' });
    this.win.menus = () => this.menus();
    if (ctx.args?.path) this.open(ctx.args.path); else this.home();
  }
  home() {
    this.path = null; this.a = null;
    this.win.setTitle('Archiver');
    fill(this.win.toolbar, h('span', { class: 'grow' }));
    fill(this.win.body, h('div', { class: 'empty ar-home' }, sym('archive'), h('b', {}, 'Archiver'),
      h('span', { class: 'small' }, 'Open a ZIP, TAR, TGZ or GZ archive to browse and extract it, or create a new one from files and folders.'),
      h('div', { class: 'row-flex', style: { gap: '8px' } }, h('button', { class: 'btn', onclick: () => this.pick() }, 'Open Archive…'), h('button', { class: 'btn primary', onclick: () => this.create() }, 'Create Archive…'))));
  }
  async pick() { const [p] = (await openFile({ title: 'Open an archive', accept: ['zip', 'tar', 'tgz', 'gz', 'jar', 'epub', 'docx', 'xlsx', 'pptx', 'odt'] })) || []; if (p) this.open(p); }
  async open(path) {
    this.path = path; this.cwd = ''; this.sel = new Set();
    this.win.setTitle(basename(path));
    fill(this.win.body, h('div', { class: 'empty small' }, 'Reading the archive…'));
    try {
      this.a = await openArchive(basename(path), await sys.fs.read(path));
    } catch (e) { return fill(this.win.body, h('div', { class: 'empty' }, sym('file-x'), h('b', {}, "Couldn't open the archive"), h('span', { class: 'small' }, e.message), h('button', { class: 'btn', onclick: () => this.home() }, 'Back'))); }
    // directories that exist only implicitly (zip entries "a/b/c.txt" without "a/")
    const names = new Set(this.a.entries.map((e) => e.name.replace(/\/$/, '')));
    for (const e of [...this.a.entries]) { const parts = e.name.replace(/\/$/, '').split('/'); for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); if (!names.has(d)) { names.add(d); this.a.entries.push({ name: d + '/', dir: true, size: 0, csize: 0, mtime: e.mtime, implicit: true }); } } }
    const tb = (icon, label, fn) => h('button', { class: 'tb', 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    this.crumbs = h('div', { class: 'ar-crumbs' });
    fill(this.win.toolbar, tb('chevron-left', 'Up', () => this.up()), this.crumbs, h('span', { class: 'grow' }),
      this.a.type !== 'gz' ? tb('plus', 'Add Files', () => this.add()) : null,
      tb('shield-check', 'Verify', () => this.test()),
      h('button', { class: 'btn sm primary', onclick: () => this.extractAll() }, 'Extract All'));
    this.status = h('div', { class: 'ar-status small muted' });
    this.list = h('div', { class: 'ar-list' });
    fill(this.win.body, h('div', { class: 'ar' }, this.list, this.status));
    this.render();
  }
  children() {
    const pre = this.cwd ? this.cwd + '/' : '';
    return this.a.entries.filter((e) => { const n = e.name.replace(/\/$/, ''); return n.startsWith(pre) && n.length > pre.length && !n.slice(pre.length).includes('/'); });
  }
  sizeOf(e) { if (!e.dir) return e.size; const pre = e.name.replace(/\/$/, '') + '/'; return this.a.entries.filter((x) => !x.dir && x.name.startsWith(pre)).reduce((s, x) => s + x.size, 0); }
  render() {
    fill(this.crumbs, [h('button', { class: 'ar-crumb', onclick: () => { this.cwd = ''; this.render(); } }, basename(this.path)), ...this.cwd.split('/').filter(Boolean).map((p, i, all) => [h('span', { class: 'muted' }, '›'), h('button', { class: 'ar-crumb', onclick: () => { this.cwd = all.slice(0, i + 1).join('/'); this.render(); } }, p)])]);
    const rows = this.children().map((e) => ({ e, name: basename(e.name.replace(/\/$/, '')), size: this.sizeOf(e), csize: e.dir ? null : e.csize, mtime: e.mtime, dir: e.dir }));
    const t = sortableTable([
      { key: 'name', label: 'Name', w: '50%', sortValue: (r) => (r.dir ? '0' : '1') + r.name.toLowerCase(), render: (r) => h('span', { class: 'row-flex', style: { gap: '8px' } }, h('span', { class: 'ar-ico', html: r.dir ? folderIcon(r.name) : fileIcon({ name: r.name, type: 'file' }) }), h('span', { class: 'ellipsis' }, r.name)) },
      { key: 'size', label: 'Size', r: true, render: (r) => humanSize(r.size) },
      { key: 'csize', label: 'Compressed', r: true, render: (r) => (r.csize == null || this.a.type === 'tar' ? '—' : `${humanSize(r.csize)}${r.size ? ` (${Math.round(100 - (r.csize / r.size) * 100)} %)` : ''}`) },
      { key: 'mtime', label: 'Modified', r: true, render: (r) => (r.mtime ? new Date(r.mtime).toLocaleDateString('en-US') : '—') },
    ], rows, {
      selected: (r) => this.sel.has(r.e.name),
      onRow: (r, ev) => { if (!(ev.metaKey || ev.ctrlKey || ev.shiftKey)) this.sel.clear(); this.sel.has(r.e.name) ? this.sel.delete(r.e.name) : this.sel.add(r.e.name); t.update(rows); this.paintStatus(); },
      onDbl: (r) => (r.dir ? (this.cwd = r.e.name.replace(/\/$/, ''), this.sel.clear(), this.render()) : this.openEntry(r.e)),
      onContext: (r) => [{ label: r.dir ? 'Open Folder' : 'Open', action: () => (r.dir ? (this.cwd = r.e.name.replace(/\/$/, ''), this.render()) : this.openEntry(r.e)) }, { label: 'Extract Selected…', action: () => this.extractSel() },
        this.a.type === 'zip' || this.a.type === 'tar' ? { label: 'Remove from Archive', danger: true, action: () => this.removeSel() } : null].filter(Boolean),
    });
    fill(this.list, rows.length ? t : h('div', { class: 'empty small' }, 'Empty folder'));
    this.paintStatus();
  }
  paintStatus() {
    const files = this.a.entries.filter((e) => !e.dir), total = files.reduce((s, e) => s + e.size, 0);
    fill(this.status, `${this.a.type.toUpperCase()} · files: ${files.length} · ${humanSize(total)} extracted`, this.sel.size ? ` · selected: ${this.sel.size}` : '');
  }
  up() { if (!this.cwd) return; this.cwd = this.cwd.includes('/') ? this.cwd.slice(0, this.cwd.lastIndexOf('/')) : ''; this.sel.clear(); this.render(); }
  selected() {
    // selected files plus everything inside selected folders
    const out = [];
    for (const n of this.sel) { const e = this.a.entries.find((x) => x.name === n); if (!e) continue; if (!e.dir) out.push(e); else { const pre = n.replace(/\/$/, '') + '/'; out.push(...this.a.entries.filter((x) => x.name.startsWith(pre))); } }
    return out;
  }
  async write(entries, dest, strip = '') {
    let n = 0, blocked = 0;
    for (const e of entries) {
      const rel = e.name.slice(strip.length).replace(/\/$/, '');
      if (!rel) continue;
      const target = join(dest, rel);
      if (!target.startsWith(dest + '/')) continue; // zip-slip guard
      if (e.dir) { await sys.fs.mkdirp(target); continue; }
      try { await sys.fs.write(target, new Blob([await this.a.extract(e)]), { parents: true }); n++; } catch (x) { if (x.code === 'EVIRUS') blocked++; else throw x; }
    }
    return { n, blocked };
  }
  async extractAll() {
    const dest0 = await chooseFolder({ title: 'Where to extract?', start: dirname(this.path) });
    if (!dest0) return;
    // one top-level folder inside: extract it as is (like Finder), otherwise into a folder named after the archive
    const tops = new Set(this.a.entries.map((e) => e.name.split('/')[0]));
    const single = tops.size === 1 && this.a.entries.some((e) => e.name.includes('/')) ? [...tops][0] : null;
    const dest = await sys.fs.freeName(dest0, single || stem(basename(this.path)).replace(/\.tar$/, ''));
    await this.run(async () => { await sys.fs.mkdirp(dest); const r = await this.write(this.a.entries, dest, single ? single + '/' : ''); this.done(r, dest); });
  }
  async extractSel() {
    const list = this.selected(); if (!list.length) return;
    const dest = await chooseFolder({ title: 'Where to extract?', start: dirname(this.path) });
    if (!dest) return;
    await this.run(async () => this.done(await this.write(list, dest, this.cwd ? this.cwd + '/' : ''), dest));
  }
  done({ n, blocked }, dest) {
    sys.notify.post({ app: 'archiver', title: 'Extracted', body: `${n} files → ${basename(dest)}${blocked ? `, blocked by Shield: ${blocked}` : ''}`, icon: 'archive', transient: true, sound: false, onClick: () => sys.apps.open(dest) });
  }
  async run(fn) { this.status.textContent = 'Working…'; try { await fn(); } catch (e) { sys.shell?.toastError?.(e); } this.paintStatus(); }
  async openEntry(e) {
    // extract to a temporary folder and open with the default app
    const tmp = `/tmp/archiver-${Date.now().toString(36)}`;
    try { await sys.fs.mkdirp(tmp); const p = join(tmp, basename(e.name)); await sys.fs.write(p, new Blob([await this.a.extract(e)])); await sys.apps.open(p); } catch (x) { sys.shell?.toastError?.(x); }
  }
  async test() {
    await this.run(async () => {
      let ok = 0, bad = [], threats = [];
      for (const e of this.a.entries) {
        if (e.dir) continue;
        try { const data = await this.a.extract(e); ok++; const v = await scan(data, basename(e.name), { size: data.length }); if (v.verdict !== 'clean') threats.push(`${e.name}: ${v.threats.map((t) => t.name).join(', ')}`); } catch (x) { bad.push(`${e.name}: ${x.message}`); }
      }
      await dialog({ title: bad.length ? 'The archive has errors' : threats.length ? 'Shield found threats' : 'The archive is OK', icon: bad.length || threats.length ? 'shield-alert' : 'shield-check',
        message: [`Files checked: ${ok + bad.length}. Checksums ${bad.length ? 'failed for ' + bad.length : 'match'}.`, ...bad.slice(0, 8), threats.length ? `\nThreats:\n${threats.slice(0, 8).join('\n')}` : 'No threats found.'].join('\n') });
    });
  }
  async rebuild(entries) {
    const files = [];
    for (const e of entries) files.push(e.dir ? { name: e.name, dir: true, mtime: e.mtime } : { name: e.name, data: e.data || await this.a.extract(e), mtime: e.mtime });
    const blob = this.a.type === 'zip' ? await zipCreate(files) : await tarCreate(files);
    const final = /\.(tgz|tar\.gz)$/i.test(this.path) ? new Blob([await gzip(new Uint8Array(await blob.arrayBuffer()))]) : blob;
    await sys.fs.write(this.path, final);
    const cwd = this.cwd; await this.open(this.path); this.cwd = cwd; this.render();
  }
  async removeSel() {
    const list = new Set(this.selected().map((e) => e.name));
    if (!list.size || !(await confirmBox(`Remove from the archive: ${list.size}?`, "The archive will be rebuilt. This can't be undone.", { ok: 'Remove', danger: true }))) return;
    await this.run(() => this.rebuild(this.a.entries.filter((e) => !e.implicit && !list.has(e.name))));
  }
  async add() {
    const ps = await openFile({ title: 'Add to archive', multiple: true });
    if (!ps?.length) return;
    const pre = this.cwd ? this.cwd + '/' : '';
    const extra = [];
    for (const p of ps) { const st = await sys.fs.stat(p); if (st.type === 'file') extra.push({ name: pre + basename(p), data: await sys.fs.read(p), mtime: st.mtime }); }
    const names = new Set(extra.map((x) => x.name));
    await this.run(() => this.rebuild([...this.a.entries.filter((e) => !e.implicit && !names.has(e.name)), ...extra]));
  }
  async create() {
    const ps = await openFile({ title: 'What should go into the archive?', multiple: true, folders: true });
    if (!ps?.length) return;
    const fmt = await dialog({ title: 'Archive format', icon: 'archive', buttons: [...FORMATS.map(([v, l], i) => ({ label: l, value: v, primary: i === 0 })), { label: 'Cancel', value: null }] });
    if (!fmt) return;
    const def = ps.length === 1 ? stem(basename(ps[0])) : 'Archive';
    const out = await saveFile({ title: 'Save the archive', name: `${def}.${fmt === 'tgz' ? 'tar.gz' : fmt}`, dir: dirname(ps[0]) });
    if (!out) return;
    try {
      const files = [];
      for (const p of ps) {
        const st = await sys.fs.stat(p), base = dirname(p);
        if (st.type === 'file') files.push({ name: basename(p), data: await sys.fs.read(p), mtime: st.mtime });
        else { files.push({ name: basename(p), dir: true, mtime: st.mtime }); for (const e of await sys.fs.walk(p, { hidden: true })) files.push(e.type === 'dir' ? { name: e.path.slice(base.length + 1), dir: true, mtime: e.mtime } : { name: e.path.slice(base.length + 1), data: await sys.fs.read(e.path), mtime: e.mtime }); }
      }
      let blob = fmt === 'zip' ? await zipCreate(files) : await tarCreate(files);
      if (fmt === 'tgz') blob = new Blob([await gzip(new Uint8Array(await blob.arrayBuffer()))], { type: 'application/gzip' });
      await sys.fs.write(out, blob);
      sys.shell?.toast?.(`${basename(out)}, ${humanSize(blob.size)}`, { title: 'Archive created', icon: 'archive' });
      this.open(out);
    } catch (e) { sys.shell?.toastError?.(e); }
  }
  menus() {
    const o = !!this.a;
    return [{ label: 'Archive', items: [{ label: 'Open…', action: () => this.pick() }, { label: 'Create…', action: () => this.create() }, { divider: true },
      { label: 'Extract All…', disabled: !o, action: () => this.extractAll() }, { label: 'Extract Selected…', disabled: !o || !this.sel?.size, action: () => this.extractSel() },
      { label: 'Add Files…', disabled: !o || this.a?.type === 'gz', action: () => this.add() }, { label: 'Remove Selected', disabled: !o || !this.sel?.size || this.a?.type === 'gz', action: () => this.removeSel() },
      { divider: true }, { label: 'Verify Integrity', disabled: !o, action: () => this.test() }] }];
  }
}

export default { window: {}, async main(ctx) { new Archiver(ctx); } };
