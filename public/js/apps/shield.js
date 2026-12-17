// Shield: Nimbus's own lightweight antivirus — status, quick / full / folder scans with progress, results with
// quarantine and delete, the quarantine itself, and real-time protection settings. The engine (scanner.js) checks
// SHA-256 signatures, disguised executables, macro documents, script tricks, phishing pages and zip bombs.
import { sys } from '../core/sys.js';
import { h, fill, sym } from '../ui/dom.js';
import { confirmBox, switchEl, progressBar, limitNote } from '../ui/components.js';
import { chooseFolder } from '../ui/filedialog.js';
import { setSetting } from '../ui/components.js';
import { scan, ENGINE_VERSION, KNOWN_BAD } from '../scanner.js';
import { basename, humanSize } from '../core/util.js';

const lastKey = () => `shield.last.${sys.users.current?.name}`;
const SCOPES = { quick: ['Quick Scan', 'Downloads, Desktop and Documents'], full: ['Full Scan', 'All your files'], folder: ['Scan a Folder…', 'Choose a folder'] };

class Shield {
  constructor(ctx) {
    this.ctx = ctx; this.tab = 'home';
    this.win = ctx.openWindow({ title: 'Shield', width: 720, height: 540, minWidth: 340, minHeight: 360, chrome: 'unified' });
    this.seg = h('div', { class: 'seg sm' }, [['home', 'Protection'], ['quarantine', 'Quarantine'], ['settings', 'Settings']].map(([v, l]) => h('button', { dataset: { v }, onclick: () => this.show(v) }, l)));
    this.win.toolbar.append(h('span', { class: 'grow' }), this.seg, h('span', { class: 'grow' }));
    this.body = h('div', { class: 'sh' });
    this.win.body.append(this.body);
    const off = sys.bus.on('shield', () => { if (!this.body.querySelector('.sh-run')) this.show(this.tab); }); // keep scan results on screen
    this.win.onClose.push(() => { off(); this.cancel = true; });
    this.win.onBeforeClose = async () => !this.scanning || confirmBox('Stop the scan?', 'The scan is still running.', { ok: 'Stop', danger: true });
    this.show('home');
    if (ctx.args?.scan) this.run(ctx.args.scan);
  }
  show(tab) { this.tab = tab; for (const b of this.seg.children) b.classList.toggle('on', b.dataset.v === tab); return this[tab](); }

  async home() {
    if (this.scanning) return;
    const last = await sys.kv.get(lastKey(), null);
    const q = await sys.fs.quarantine();
    const rt = sys.fs.realtime();
    if (this.scanning) return;
    const ok = rt && (!last || !last.bad);
    fill(this.body, h('div', { class: ['sh-hero', ok ? 'ok' : 'warn'] }, h('div', { class: 'sh-badge' }, sym(ok ? 'shield-check' : 'shield-alert')),
      h('div', {}, h('h2', {}, ok ? 'Your computer is protected' : !rt ? 'Real-time protection is off' : 'Threats found'),
        h('div', { class: 'small muted' }, last ? `Last scan: ${new Date(last.t).toLocaleString('en-US')}, ${last.files} files, ${last.bad} threats` : 'No scans yet'),
        !rt ? h('button', { class: 'btn sm primary', style: { marginTop: '8px' }, onclick: () => setSetting('security.shieldRealtime', true).then(() => this.show('home')) }, 'Turn On') : null)),
    h('div', { class: 'sh-scans' }, Object.entries(SCOPES).map(([k, [t, d]]) => h('button', { class: 'sh-scan', onclick: () => this.run(k) }, sym(k === 'quick' ? 'zap' : k === 'full' ? 'hard-drive' : 'folder-search'), h('b', {}, t), h('span', { class: 'xs muted' }, d)))),
    h('div', { class: 'sh-facts' }, this.fact('Engine', `Shield ${ENGINE_VERSION}`), this.fact('Signatures in the database', String(KNOWN_BAD.size)), this.fact('Protection on save', rt ? 'on' : 'off'), this.fact('In quarantine', String(q.length))),
    limitNote("Shield is a lightweight heuristic antivirus: it checks known signatures, files pretending to be something else, macros, hidden scripts, phishing pages and archive bombs. It is Nimbus's first line of defense, not a replacement for a commercial antivirus for Windows programs.", 'What Shield can do'));
  }
  fact(k, v) { return h('div', { class: 'tm-fact' }, h('span', { class: 'small muted' }, k), h('b', {}, v)); }

  async run(scope) {
    if (this.scanning) return;
    const home = sys.fs.home();
    let roots = scope === 'full' ? [home] : scope === 'quick' ? ['Downloads', 'Desktop', 'Documents'].map((d) => `${home}/${d}`) : [];
    if (scope === 'folder') { const d = await chooseFolder({ title: 'Which folder should be scanned?' }); if (!d) return; roots = [d]; }
    this.scanning = true; this.cancel = false; this.show('home');
    const bar = progressBar(0), cur = h('div', { class: 'small muted ellipsis sh-cur' }), stat = h('div', { class: 'small' }), found = h('div', { class: 'sh-found' });
    fill(this.body, h('div', { class: 'sh-run' }, h('h3', {}, SCOPES[scope][0]), bar, cur, stat, h('button', { class: 'btn sm', onclick: () => { this.cancel = true; } }, 'Stop')), found);
    cur.textContent = 'Listing files…';
    const files = [];
    for (const r of roots) for (const e of await sys.fs.walk(r, { hidden: true }).catch(() => [])) if (e.type === 'file') files.push(e);
    const hits = [];
    let n = 0, bytes = 0;
    const t0 = Date.now();
    for (const e of files) {
      if (this.cancel) break;
      cur.textContent = e.path.replace(home, '~');
      try {
        const blob = await sys.fs.read(e.path);
        const part = blob.size > 32 << 20 ? new Blob([blob.slice(0, 16 << 20), blob.slice(-16 << 20)]) : blob;
        const r = await scan(new Uint8Array(await part.arrayBuffer()), e.name, { size: blob.size });
        if (r.verdict !== 'clean') { hits.push({ e, r }); this.renderHits(found, hits); }
        bytes += blob.size;
      } catch { /* unreadable files are skipped */ }
      n++;
      if (n % 5 === 0 || n === files.length) { bar.set(n / Math.max(1, files.length)); stat.textContent = `Scanned ${n} of ${files.length} (${humanSize(bytes)}) · threats: ${hits.length}`; await new Promise((r) => setTimeout(r)); }
    }
    this.scanning = false;
    const res = { t: Date.now(), scope, files: n, bad: hits.filter((x) => x.r.verdict === 'malicious').length, suspicious: hits.filter((x) => x.r.verdict === 'suspicious').length, ms: Date.now() - t0, cancelled: this.cancel };
    await sys.kv.set(lastKey(), res);
    sys.log?.notice('shield', `${SCOPES[scope][0]}: ${n} files, ${res.bad} threats, ${res.suspicious} suspicious${this.cancel ? ' (stopped)' : ''}`);
    if (!this.win.el.isConnected) return;
    bar.set(1); cur.textContent = this.cancel ? 'Scan stopped' : `Done in ${Math.max(1, Math.round(res.ms / 1000))} s`;
    stat.textContent = `Files scanned: ${n} · threats: ${res.bad} · suspicious: ${res.suspicious}`;
    this.body.querySelector('.sh-run .btn').replaceWith(h('button', { class: 'btn sm', onclick: () => this.show('home') }, 'Done'));
    if (!hits.length) found.replaceChildren(h('div', { class: 'empty small' }, sym('shield-check'), 'No threats found'));
    sys.notify.post({ app: 'shield', title: hits.length ? `Shield: found ${hits.length}` : 'Shield: no threats found', body: `${SCOPES[scope][0]}, files: ${n}`, icon: hits.length ? 'shield-alert' : 'shield-check', transient: !hits.length });
  }
  renderHits(el, hits) {
    fill(el, hits.map((x) => h('div', { class: ['sh-hit', x.r.verdict], dataset: { p: x.e.path } },
      sym(x.r.verdict === 'malicious' ? 'shield-x' : 'shield-alert'),
      h('div', { class: 'grow' }, h('b', { class: 'ellipsis' }, x.e.name), h('div', { class: 'xs muted ellipsis' }, x.e.path), x.r.threats.map((t) => h('div', { class: 'small' }, `${t.name}: ${t.detail}`))),
      x.done ? h('span', { class: 'small muted' }, x.done) : h('div', { class: 'col-flex', style: { gap: '4px' } },
        h('button', { class: 'btn sm', onclick: async () => { try { await sys.fs.quarantineFile(x.e.path, x.r.threats); x.done = 'in quarantine'; this.renderHits(el, hits); } catch (e) { sys.shell?.toastError?.(e); } } }, 'Quarantine'),
        h('button', { class: 'btn sm danger', onclick: async () => { if (!(await confirmBox(`Delete “${x.e.name}” permanently?`, '', { ok: 'Delete', danger: true }))) return; try { await sys.fs.remove(x.e.path); x.done = 'deleted'; this.renderHits(el, hits); } catch (e) { sys.shell?.toastError?.(e); } } }, 'Delete')))));
  }

  async quarantine() {
    const q = await sys.fs.quarantine();
    fill(this.body, h('p', { class: 'small muted' }, "Quarantined files are removed from your folder and kept separately: they can't be opened or run until you restore them. Restore a file only if you are sure it is safe."),
      q.length ? h('div', { class: 'sh-found' }, q.map((x) => h('div', { class: 'sh-hit malicious' }, sym('shield-x'),
        h('div', { class: 'grow' }, h('b', {}, x.name || basename(x.path)), h('div', { class: 'xs muted ellipsis' }, `${x.path} · ${new Date(x.date).toLocaleString('en-US')} · ${humanSize(x.size || 0)}`), (x.threats || []).map((t) => h('div', { class: 'small' }, `${t.name}${t.detail ? ': ' + t.detail : ''}`))),
        h('div', { class: 'col-flex', style: { gap: '4px' } },
          h('button', { class: 'btn sm', onclick: async () => { if (!(await confirmBox('Restore the file?', `Shield considers it dangerous: ${(x.threats || []).map((t) => t.name).join(', ')}.`, { ok: 'Restore', danger: true }))) return; try { const p = await sys.fs.restoreQuarantined(x.id); sys.shell?.toast?.(p, { title: 'Restored', icon: 'shield' }); this.show('quarantine'); } catch (e) { sys.shell?.toastError?.(e); } } }, 'Restore'),
          h('button', { class: 'btn sm danger', onclick: async () => { await sys.fs.purgeQuarantined(x.id); this.show('quarantine'); } }, 'Delete'))))) : h('div', { class: 'empty' }, sym('shield-check'), 'Quarantine is empty'));
  }
  settings() {
    const row = (title, desc, key) => h('div', { class: 'tm-li' }, h('div', { class: 'grow' }, h('b', {}, title), h('div', { class: 'small muted' }, desc)),
      switchEl(sys.settings.get(key), (v) => setSetting(key, v).catch(() => this.show('settings')), { 'aria-label': title }));
    fill(this.body, h('div', { class: 'tm-list' },
      row('Real-time protection', 'Scan every file when it is saved, uploaded or extracted', 'security.shieldRealtime'),
      row('Strict mode', 'Quarantine suspicious files too, not only dangerous ones', 'security.shieldStrict')),
    h('p', { class: 'xs muted' }, 'These settings protect the whole system, so changing them needs an administrator password. From Terminal: shield status, shield scan ~/Downloads, shield quarantine.'));
  }
}

export default { window: {}, async main(ctx) { ctx.shield = new Shield(ctx); }, onArgs(ctx, a) { if (a?.scan) ctx.shield?.run(a.scan); } };
