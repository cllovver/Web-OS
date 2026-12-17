// Help: the Nimbus user guide, every keyboard shortcut (live, with the user's own overrides) and the manual
// page of every Terminal command, generated from the same registry `man` uses, so it never goes stale.
// args.topic: a guide id, 'shortcuts', 'terminal', a command name ('cmd:grep') or an app id (opens Apps).
import { sys } from '../core/sys.js';
import { h, fill, sym } from '../ui/dom.js';
import { searchField } from '../ui/components.js';
import { markdown } from '../ui/markdown.js';
import { appIcon } from '../ui/icons.js';
import { ACTIONS, pretty } from '../core/shortcuts.js';

const GUIDE = [
  { id: 'start', title: 'Getting Started', icon: 'sparkles', md: `
Nimbus is an operating environment that runs in your browser: windows, files, apps, Terminal, an antivirus and settings, like a desktop system. Everything you see really works, and whatever the browser doesn't allow is marked with a yellow note that explains it and offers the closest alternative.

## The basics
- **The menu bar** at the top: the active app's menus, and on the right network, sound, [Control Center](#app:controlcenter), search and the clock. Tap the clock to open notifications.
- **The Dock** at the bottom: running and pinned apps, Downloads and Trash. Drag an icon to reorder it, or drag it out of the Dock to unpin it.
- **Spotlight** (⌘ Space): search for apps, files, settings and commands, and calculations like \`2^10*3\`.
- **All Apps** (F4): a list of every installed app.

## Where files are stored
Files and settings are saved in this browser's storage (IndexedDB) and survive a reload. If Nimbus runs with its own server, files are stored on the server and available from any device. Clearing the site's data in the browser deletes local files, so keep important things in a backup: **Settings → System → Backup**.` },
  { id: 'windows', title: 'Windows and Desktops', icon: 'app-window', md: `
## Windows
- Drag a window by its title bar; resize it by any edge or corner.
- Double-clicking the title bar zooms the window (you can change this in Settings).
- **The green button**: hover over it, right-click it or hold it with a finger to see **snap layouts**: halves, thirds and quarters of the screen.
- Drag a window to a screen edge to snap it to a half, or to the top edge to maximize it.
- ⌘\` switches between windows of one app, Alt+Tab between all windows.

## Desktops and Mission Control
- **Mission Control** (F3 or Ctrl+↑) shows all windows and desktops. Here you can also add a new desktop and drag a window to another one.
- Ctrl+← and Ctrl+→ switch desktops.
- **Hot corners** are set in **Settings → Desktop & Dock**.

## Session
Open windows and their positions are saved when you sign out and restored the next time you sign in. You can turn this off in **Settings → Windows & Multitasking**.` },
  { id: 'files', title: 'Files and Finder', icon: 'folder', md: `
- [Finder](#app:finder) has tabs, icon, list and column views, Quick Look (Space), search, tags and an undo history (⌘Z undoes moving, renaming and deleting).
- Drag files between Finder windows, to the desktop and to the Dock. Files from your device can be dragged right into a window or uploaded with a button.
- Deleted files go to the **Trash**. You can empty it by hand; to delete old files automatically, run \`settings set finder.trashDays 30\` in Terminal.
- The [Shield](#app:shield) antivirus scans every file that is saved.
- To save a file to your device, right-click it (or hold it with a finger) and choose **Download to Device**.` },
  { id: 'apps', title: 'Apps', icon: 'layout-grid', apps: true, md: `
Tap an app to open it. More apps are installed from the [App Store](#app:appstore), and your own web apps, JavaScript, Python and DOS programs run in [Runner](#app:runner).

A browser can't run programs for Windows (.exe) or macOS (.app): a web page has no access to the processor or the system kernel. The closest alternative is a web version of the program, or a DOS program in the emulator.` },
  { id: 'touch', title: 'iPad and Touch Screen', icon: 'tablet', md: `
- **Tap** to click, **double-tap** to double-click.
- **Touch and hold** opens a context menu everywhere a computer uses the right button: on the desktop, in Finder, in the Dock and on a window's green button.
- Tap the bottom edge of the screen to show a hidden Dock.
- Swipe a notification to the right to dismiss it.
- In Terminal, a bar above the keyboard has esc, tab, ctrl and arrow keys.
- With an external keyboard, all shortcuts work; ⌘ on iPad works just like on a Mac.
- To open Nimbus full screen without Safari's bars, tap **Share → Add to Home Screen**.` },
  { id: 'security', title: 'Security and Sign-In', icon: 'shield', md: `
- Sign-in is by password only. After several wrong attempts, sign-in is locked for a while, and the delay grows with each mistake.
- The screen locks automatically after inactivity (**Settings → Power**) and with Ctrl+Alt+L.
- Only an administrator can change system settings (Shield protection, users, services), after entering a password.
- Apps from the App Store ask for permission to use notifications, the camera, the microphone, location and the network; you can revoke it in **Settings → Privacy**.
- [Shield](#app:shield) scans every file that is saved, uploaded or extracted and quarantines dangerous ones.` },
  { id: 'limits', title: 'Features and Limitations', icon: 'info', md: `
Nimbus doesn't pretend: if the browser doesn't allow something, the app says so and offers an alternative.

| What | How it works in Nimbus |
|---|---|
| Wi‑Fi and Bluetooth | Network status is shown; Bluetooth devices connect through Web Bluetooth where it exists (not in Safari) |
| Screen brightness | Dims the Nimbus picture, not the display backlight |
| Volume | The volume of Nimbus sounds; on iPad, the device volume is set only with its buttons |
| Screenshots | Screen capture through the browser; not available in Safari on iPad, so take a screenshot with the iPad buttons and import it |
| Websites in Browser | Shown inside Nimbus when the site allows it. Sites that refuse (YouTube, search engines, social networks, banks) open inside Nimbus through the browser server: enter its key once (Browser → File → “Browser Server…”), and Chromium on the server opens the page while Nimbus shows it |
| .exe and .app programs | Don't run; web apps, JavaScript, Python and DOS do |
| Alarms and reminders | Go off while Nimbus is open |
| Processes and memory | Task Manager shows Nimbus processes and the load on the page, not on the whole computer |

A detailed list of what your browser can do is in [System Information](#app:sysinfo).` },
  { id: 'dev', title: 'For Developers', icon: 'code', md: `
- A third-party app is a folder with \`manifest.json\` and \`index.html\` (plus any scripts, styles and images). It runs in an isolated frame and talks to the system through the \`nimbus.*\` SDK: storage, files, notifications, clipboard, window. Anything that touches your data needs the user's permission.
- To create a template: \`sdk new MyApp\` in Terminal (it creates the folder ~/Developer/MyApp). To install: \`sdk install ~/Developer/MyApp\` or App Store → Installed → From a Folder. SDK help: \`man sdk\`.
- Installing apps from outside the App Store must be allowed first: \`sudo settings set apps.allowUnsigned true\` or Settings → Apps → Installation.
- Terminal: \`man nsh\` for the shell syntax, \`help\` for the list of commands; \`.nsh\` scripts run like programs.` },
];

class Help {
  constructor(ctx) {
    this.ctx = ctx; this.q = '';
    this.win = ctx.openWindow({ title: 'Help', width: 860, height: 600, minWidth: 340, minHeight: 360, chrome: 'unified' });
    this.side = h('nav', { class: 'sidebar hp-side' });
    this.main = h('article', { class: 'hp-main', tabindex: '-1' });
    this.root = h('div', { class: 'hp' }, this.side, this.main);
    this.back = h('button', { class: 'tb hp-back', 'aria-label': 'Back', onclick: () => this.root.classList.remove('reading') }, sym('chevron-left'));
    const search = searchField('Search Help', (v) => { this.q = v.trim().toLowerCase(); this.renderSide(); if (this.q) this.showSearch(); });
    this.win.toolbar.append(this.back, h('span', { class: 'grow' }), search);
    this.win.body.append(this.root);
    this.main.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#"]'); if (!a) return;
      e.preventDefault(); this.go(a.getAttribute('href').slice(1));
    });
    const fit = () => this.root.classList.toggle('narrow', this.win.w < 640);
    this.win.onResize.push(fit); fit();
    this.open(ctx.args?.topic || 'start');
  }
  items() {
    return [...GUIDE.map((g) => ({ id: g.id, title: g.title, icon: g.icon })), { id: 'shortcuts', title: 'Keyboard Shortcuts', icon: 'keyboard' }, { id: 'terminal', title: 'Terminal Commands', icon: 'square-terminal' }];
  }
  renderSide() {
    fill(this.side, this.items().map((it) => h('button', { class: ['side-item', this.cur === it.id && 'on'], onclick: () => this.open(it.id) }, sym(it.icon), it.title)));
  }
  go(link) {
    const [kind, id] = link.includes(':') ? link.split(/:(.*)/s) : ['topic', link];
    if (kind === 'app') return sys.apps.launch(id);
    if (kind === 'man') return this.open('cmd:' + id);
    this.open(id);
  }
  open(topic) {
    if (!this.items().some((i) => i.id === topic) && !topic.startsWith('cmd:') && sys.apps.get(topic)) { this.hl = topic; topic = 'apps'; }
    this.cur = topic.startsWith('cmd:') ? 'terminal' : topic;
    this.renderSide();
    this.root.classList.add('reading');
    if (topic === 'shortcuts') this.shortcuts();
    else if (topic === 'terminal') this.terminal();
    else if (topic.startsWith('cmd:')) this.command(topic.slice(4));
    else this.article(GUIDE.find((g) => g.id === topic) || GUIDE[0]);
    this.main.scrollTop = 0;
    this.win.setTitle(`Help — ${this.items().find((i) => i.id === this.cur)?.title || ''}`);
  }
  article(g) {
    const body = h('div', { class: 'md-body', html: markdown(g.md.trim()) });
    fill(this.main, h('h1', { class: 'hp-h' }, g.title), body, g.apps ? this.appList() : null);
    if (this.hl) { const el = this.main.querySelector(`[data-app="${this.hl}"]`); el?.classList.add('hl'); el?.scrollIntoView({ block: 'center' }); this.hl = null; }
  }
  appList() {
    const apps = sys.apps.all().sort((a, b) => a.name.localeCompare(b.name, 'en-US'));
    return h('div', { class: 'hp-apps' }, apps.map((a) => h('button', { class: 'hp-app', dataset: { app: a.id }, onclick: () => sys.apps.launch(a.id) },
      h('span', { class: 'hp-appico', html: appIcon(a.icon) }), h('span', { class: 'grow' }, h('b', {}, a.name), h('span', { class: 'small muted' }, a.desc || ''), a.builtin ? null : h('span', { class: 'xs muted' }, `${a.developer || 'Third-party developer'} · ${a.version || ''}`)))));
  }
  shortcuts() {
    const row = (name, keys) => h('div', { class: 'hp-key' }, h('span', { class: 'grow' }, name), h('span', { class: 'kbd-list' }, keys.map((k) => h('kbd', {}, pretty(k)))));
    const sys0 = Object.entries(ACTIONS).map(([id, a]) => row(a.name, sys.shortcuts.keysFor(id)));
    const common = [['New window or document', ['Mod+N']], ['Open', ['Mod+O']], ['Save', ['Mod+S']], ['Find', ['Mod+F']], ['Undo / redo', ['Mod+Z', 'Mod+Shift+Z']], ['Copy / paste', ['Mod+C', 'Mod+V']], ['New tab', ['Mod+T']], ['Quick Look in Finder', ['Space']], ['Rename in Finder', ['Enter']], ['Move to Trash', ['Mod+Backspace']]].map(([n, k]) => row(n, k));
    fill(this.main, h('h1', { class: 'hp-h' }, 'Keyboard Shortcuts'),
      h('p', { class: 'muted' }, '⌘ is the Command key on Mac and iPad. On a regular keyboard, Ctrl works instead. System shortcuts can be changed in ', h('a', { href: '#app:settings' }, 'Settings'), ' → Keyboard & Mouse.'),
      h('h3', {}, 'System and windows'), h('div', { class: 'hp-keys' }, sys0),
      h('h3', {}, 'In apps'), h('div', { class: 'hp-keys' }, common),
      h('p', { class: 'small muted' }, "An app's own shortcuts are shown next to the items in its menus."));
  }
  async terminal() {
    const { allDocs, TOPICS, GROUPS } = await import('../core/sh/index.js');
    const docs = [...allDocs().values()];
    const groups = Object.entries(GROUPS).map(([g, title]) => [title, docs.filter((d) => d.group === g).sort((a, b) => a.name.localeCompare(b.name))]).filter(([, l]) => l.length);
    fill(this.main, h('h1', { class: 'hp-h' }, 'Terminal Commands'),
      h('p', { class: 'muted' }, `Terminal has ${docs.length} commands. The same pages open with the command man <command>. `, h('a', { href: '#app:terminal' }, 'Open Terminal')),
      h('div', { class: 'hp-topics' }, Object.values(TOPICS).map((t) => h('a', { href: '#man:' + t.name, class: 'hp-topic' }, h('b', {}, t.name), h('span', { class: 'small muted' }, t.summary)))),
      groups.map(([title, list]) => [h('h3', {}, title), h('div', { class: 'hp-cmds' }, list.map((d) => h('a', { href: '#man:' + d.name, class: 'hp-cmd' }, h('code', {}, d.name), h('span', { class: 'small muted' }, d.summary))))]));
  }
  async command(name) {
    const { docOf, TOPICS, manPage } = await import('../core/sh/index.js');
    const d = TOPICS[name] || docOf(name);
    if (!d) return fill(this.main, h('div', { class: 'empty' }, sym('circle-help'), `No page for “${name}”`));
    fill(this.main, h('a', { href: '#terminal', class: 'small' }, '← All commands'), h('h1', { class: 'hp-h' }, h('code', {}, d.name)), h('pre', { class: 'hp-man' }, manPage(d, { color: false })));
  }
  async showSearch() {
    const q = this.q;
    const { allDocs } = await import('../core/sh/index.js');
    if (q !== this.q) return;
    const has = (...s) => s.some((x) => String(x || '').toLowerCase().includes(q));
    const guide = GUIDE.filter((g) => has(g.title, g.md)).map((g) => { const i = g.md.toLowerCase().indexOf(q); const snip = i < 0 ? '' : '…' + g.md.slice(Math.max(0, i - 50), i + 90).replace(/[#*`|[\]]|\(#[^)]*\)/g, '').replace(/\s+/g, ' ') + '…'; return h('a', { href: '#' + g.id, class: 'hp-res' }, h('b', {}, g.title), h('span', { class: 'small muted' }, snip)); });
    const keys = Object.entries(ACTIONS).filter(([, a]) => has(a.name)).map(([id, a]) => h('a', { href: '#shortcuts', class: 'hp-res' }, h('b', {}, a.name), h('span', { class: 'kbd-list' }, sys.shortcuts.keysFor(id).map((k) => h('kbd', {}, pretty(k))))));
    const cmds = [...allDocs().values()].filter((d) => has(d.name, d.summary, d.desc)).slice(0, 40).map((d) => h('a', { href: '#man:' + d.name, class: 'hp-res' }, h('code', {}, d.name), h('span', { class: 'small muted' }, d.summary)));
    const apps = sys.apps.all().filter((a) => has(a.name, a.desc)).map((a) => h('a', { href: '#app:' + a.id, class: 'hp-res' }, h('b', {}, a.name), h('span', { class: 'small muted' }, a.desc || '')));
    const sec = (t, l) => (l.length ? [h('h3', {}, t), h('div', { class: 'hp-results' }, l)] : null);
    this.root.classList.add('reading');
    fill(this.main, h('h1', { class: 'hp-h' }, `Search: “${this.q}”`),
      guide.length + keys.length + cmds.length + apps.length ? [sec('Guide', guide), sec('Apps', apps), sec('Keyboard Shortcuts', keys), sec('Terminal Commands', cmds)] : h('div', { class: 'empty' }, sym('search'), 'Nothing found'));
  }
}

export default { window: {}, async main(ctx) { ctx.help = new Help(ctx); }, onArgs(ctx, a) { if (a?.topic) ctx.help?.open(a.topic); } };
