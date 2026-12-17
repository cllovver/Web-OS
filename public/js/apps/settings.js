// Settings: every pane changes something real. Where a browser cannot reach the hardware, the pane says so
// and offers the closest real alternative.
import { sys } from '../core/sys.js';
import { h, svgSym, sym, fmtDate, fill, rect } from '../ui/dom.js';
import { row, group, bind, setSetting, limitNote, tipNote, switchEl, sliderEl, segEl, selectEl, searchField, dialog, formDialog, confirmBox, prompt, menu, progressBar } from '../ui/components.js';
import { appIcon, hydrateIcons, LOGO } from '../ui/icons.js';
import { SETTINGS_PANES } from '../core/registry.js';
import { ACCENTS, WALLPAPERS } from '../core/theme.js';
import { POWER_MODES } from '../core/power.js';
import { SOUND_NAMES } from '../core/sound.js';
import { PERMS } from '../core/perms.js';
import { ACTIONS, comboOf, pretty } from '../core/shortcuts.js';
import { ROLES, passwordStrength, eraseAllData } from '../core/users.js';
import { kv } from '../core/kv.js';
import { humanSize, countWord, debounce, join, basename, duration } from '../core/util.js';
import { kindOf } from '../filetypes.js';
import { avatarEl } from '../shell/menubar.js';

const S = () => sys.settings;
// A row bound to a setting, built from its schema type.
function srow(key, label, { desc, labels, format, control, live } = {}) {
  const d = S().def(key);
  let c = control;
  if (!c) {
    if (d.type === 'bool') c = bind.switch(key, { 'aria-label': label });
    else if (d.type === 'enum') c = d.options.length <= 3 && labels ? bind.seg(key, d.options.map((o) => [o, labels[o] ?? o])) : bind.select(key, d.options.map((o) => [o, labels?.[o] ?? o]));
    else if (d.type === 'int' || d.type === 'number') c = bind.slider(key, { format: format || ((v) => String(v)), live, label });
    else c = bind.text(key, { 'aria-label': label });
  }
  const r = row(label, c, { desc });
  if (d.admin && !sys.users.isElevated()) r.querySelector('.lbl').append(h('span', { class: 'desc row-flex', style: { color: 'var(--warn)', gap: '4px' } }, sym('lock', 'sm'), 'requires an administrator password'));
  return r;
}
const btn = (label, fn, cls = '') => h('button', { class: 'btn ' + cls, onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { await fn(b); } catch (x) { sys.shell.toastError(x); } finally { b.disabled = false; } } }, label);
const kvRow = (k, v) => row(k, h('span', { class: 'val selectable' }, v ?? '—'));
const yes = (v) => (v ? 'Yes' : 'No');
const minutes = (v) => (v ? `${v} min` : 'Never');
const CORNERS = { none: '—', mission: 'Mission Control', desktop: 'Desktop', launchpad: 'All Apps', notifications: 'Notification Center', lock: 'Lock Screen', screensaver: 'Screensaver', spotlight: 'Spotlight' };
const download = (blob, name) => { const u = URL.createObjectURL(blob); const a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 20000); };

// ---------------------------------------------------------------- panes
const PANES = {
  async accounts(ctx) {
    const me = sys.users.current, admin = sys.users.isAdmin();
    const raw = sys.users.raw(me.name);
    const head = h('div', { class: 'st-user' }, avatarEl(me, 'lg'), h('div', { class: 'col-flex', style: { gap: '2px' } }, h('b', { class: 'st-big' }, me.fullName), h('span', { class: 'muted' }, `${me.name} · ${ROLES[me.role]}${raw.server ? ' · server account' : ''}`)));
    const colors = ['#6366f1', '#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#40c8e0', '#8e8e93'];
    const avatar = h('div', { class: 'swatches' }, colors.map((c) => h('button', { class: ['swatch', me.avatar?.color === c && 'on'], style: { '--c': c }, 'aria-label': c, onclick: () => sys.users.update(me.name, { avatar: { ...me.avatar, color: c } }).then(ctx.rerender) })),
      h('button', { class: 'btn sm', onclick: async () => { const v = await prompt('Emoji for the avatar', { value: me.avatar?.emoji || '', placeholder: '🙂' }); if (v != null) { await sys.users.update(me.name, { avatar: { ...me.avatar, emoji: [...v.trim()].slice(0, 2).join('') || undefined } }); ctx.rerender(); } } }, 'Emoji…'),
      h('button', { class: 'btn sm', onclick: async () => { const p = await pickImage(); if (p) { await sys.users.update(me.name, { avatar: { ...me.avatar, image: p } }); ctx.rerender(); } } }, 'Photo…'),
      me.avatar?.image ? h('button', { class: 'btn sm plain', onclick: async () => { await sys.users.update(me.name, { avatar: { ...me.avatar, image: undefined } }); ctx.rerender(); } }, 'Remove Photo') : null);
    const users = sys.users.accounts;
    const history = (await kv.get('auth.history', [])).filter((x) => admin || x.user === me.name).slice(0, 12);
    return [
      head,
      group('Profile', [
        row('Full name', (() => { const i = h('input', { class: 'field', value: me.fullName }); i.addEventListener('change', () => sys.users.update(me.name, { fullName: i.value.trim() || me.name }).then(ctx.rerender).catch(sys.shell.toastError)); return i; })()),
        row('Avatar', avatar, { stack: true }),
        row('Password', btn('Change Password…', () => changePassword(me.name, true)), { desc: raw.server ? 'Nimbus server password: changing it ends all sessions.' : 'Only a PBKDF2-SHA256 hash is stored (310,000 iterations).' }),
        !raw.server ? row('Recovery key', btn(raw.rk ? 'Create New Key…' : 'Create Key…', () => sys.users.withAdmin(() => newKey(me.name), 'Creating a recovery key').then(ctx.rerender).catch(sys.shell.toastError)), { desc: raw.rk ? 'Set. It resets a forgotten password on the sign-in screen. A new key replaces the old one.' : 'Not set. Without it, a forgotten password can only be fixed by erasing Nimbus.' }) : null,
        !raw.server ? row('Password hint', (() => { const i = h('input', { class: 'field', value: raw.hint || '', placeholder: 'Optional' }); i.addEventListener('change', () => sys.users.update(me.name, { hint: i.value })); return i; })(), { desc: 'Shown after three failed attempts, if allowed.' }) : null,
      ]),
      group('Users of this computer', [
        ...users.map((a) => row(h('span', { class: 'row-flex' }, avatarEl(sys.users.public(a), 'sm'), h('span', {}, a.fullName || a.name), a.disabled ? h('span', { class: 'badge warn' }, 'disabled') : null, a.name === me.name ? h('span', { class: 'badge accent' }, 'you') : null),
          h('div', { class: 'btn-row' }, h('span', { class: 'small muted' }, ROLES[a.role]), admin || sys.users.isElevated() ? h('button', { class: 'tb', 'aria-label': 'Actions', html: svgSym('ellipsis'), onclick: (e) => menu(userMenu(a, ctx), below(e.currentTarget)) }) : null),
          { desc: `${a.name}${a.lastLogin ? ' · last sign-in ' + fmtDate(a.lastLogin) : ''}` })),
        row('', btn('Add User…', () => addUser(ctx), 'primary')),
      ], 'Administrators can install apps and change system settings. Standard users can change only their own. A guest signs in without a password, and their files are deleted on sign-out.'),
      history.length ? group('Sign-in history', history.map((x) => row(`${x.user}`, h('span', { class: ['badge', x.ok ? 'ok' : 'danger'] }, x.ok ? 'success' : 'wrong password'), { desc: fmtDate(x.t) }))) : null,
    ];
  },

  async network(ctx) {
    const st = sys.net.state();
    const hosts = await sys.fs.readText('/etc/hosts', { sys: true }).catch(() => '');
    const hostsEl = h('textarea', { class: 'field mono', rows: 6, spellcheck: 'false' }, hosts);
    const dnsOut = h('pre', { class: 'st-out' });
    const pingOut = h('pre', { class: 'st-out' });
    const dnsIn = h('input', { class: 'field', placeholder: 'example.com', value: 'example.com' });
    const pingIn = h('input', { class: 'field', placeholder: 'example.com', value: 'example.com' });
    const speed = h('div', { class: 'small muted' }, 'Measures latency and speed to the server Nimbus was loaded from.');
    return [
      group('Status', [
        row('Connection', h('span', { class: ['badge', st.online ? 'ok' : 'danger'] }, st.airplane ? 'Nimbus airplane mode' : st.online ? 'Connected' : 'No network'), { icon: 'wifi', color: '#0a84ff' }),
        kvRow('Connection type (browser estimate)', st.type || st.effectiveType?.toUpperCase()),
        kvRow('Bandwidth (estimate)', st.downlink != null ? st.downlink + ' Mbit/s' : null),
        kvRow('Latency (estimate)', st.rtt != null ? st.rtt + ' ms' : null),
        row('Speed test', btn('Run', async () => { speed.textContent = 'Measuring…'; const r = await sys.net.speedTest(); speed.textContent = `Latency ${r.latency.toFixed(0)} ms, jitter ${r.jitter.toFixed(0)} ms, download ${r.mbps.toFixed(1)} Mbit/s (${humanSize(r.bytes)} from ${r.server})`; }), { desc: speed }),
      ]),
      limitNote("A browser can't scan for Wi-Fi networks, join them or change the IP address: that's done in the device settings. Here are the network features of Nimbus itself: airplane mode, firewall, proxy, DNS and hosts."),
      group('Internet access', [
        srow('net.offline', 'Nimbus airplane mode', { desc: 'Blocks all network requests from Browser, App Store, Terminal and apps.' }),
        srow('net.firewall', 'Firewall', { desc: 'Third-party apps get network access only with your permission.' }),
        srow('net.proxyEnabled', 'Request proxy', { desc: 'A URL that the request URL is appended to (for example, your CORS proxy).' }),
        srow('net.proxy', 'Proxy URL'),
        srow('net.doh', 'DNS over HTTPS', { labels: { cloudflare: 'Cloudflare', google: 'Google' } }),
      ]),
      group('App network permissions', sys.perms.table('network').filter((x) => !x.app.builtin).map((x) => row(x.app.name, selectEl([['granted', 'Allowed'], ['denied', 'Blocked'], ['ask', 'Ask']], x.state, (v) => sys.perms.set(x.app.id, 'network', v)))).concat(sys.perms.table('network').some((x) => !x.app.builtin) ? [] : [row('No third-party apps with network access', null)])),
      group('Hosts file (/etc/hosts)', [row('', h('div', { class: 'col-flex', style: { width: '100%' } }, hostsEl, h('div', { class: 'btn-row' }, btn('Save', () => sys.users.withAdmin(() => sys.fs.writeText('/etc/hosts', hostsEl.value), 'Changing /etc/hosts').then(() => sys.notify.post({ app: 'settings', title: 'Hosts file saved', transient: true, sound: false }))), h('span', { class: 'xs muted' }, 'Short names for the Browser address bar and curl.'))), { stack: true })]),
      group('Diagnostics', [
        row('DNS lookup', h('div', { class: 'row-flex' }, dnsIn, btn('Look Up', async () => { dnsOut.textContent = '…'; const r = await sys.net.dns(dnsIn.value.trim()); dnsOut.textContent = (r.Answer || []).map((a) => `${a.name}  ${a.TTL}s  ${a.data}`).join('\n') || 'No records (code ' + r.Status + ')'; }))),
        row('', dnsOut, { stack: true }),
        row('Ping (HTTP)', h('div', { class: 'row-flex' }, pingIn, btn('Check', async () => { pingOut.textContent = ''; await sys.net.ping(pingIn.value.trim(), 4, (i, ms) => { pingOut.textContent += ms == null ? `#${i + 1}: no response\n` : `#${i + 1}: ${ms.toFixed(0)} ms\n`; }); })), { desc: "ICMP isn't available in a browser; this measures the time of an HTTP request." }),
        row('', pingOut, { stack: true }),
      ]),
      group('Recent requests', sys.net.log.slice(0, 10).map((x) => row(h('span', { class: 'ellipsis', style: { maxWidth: '360px', display: 'block' } }, x.url), h('span', { class: ['badge', x.status && x.status < 400 ? 'ok' : 'danger'] }, x.status || 'error'), { desc: `${x.app} · ${x.ms.toFixed(0)} ms` })).concat(sys.net.log.length ? [] : [row('No requests yet', null)])),
    ];
  },

  async bluetooth(ctx) {
    const sup = sys.devices.support();
    const media = await sys.devices.media().catch(() => []);
    const inp = sys.devices.input();
    const label = { audioinput: 'Microphone', audiooutput: 'Speakers', videoinput: 'Camera' };
    const pair = (kind, name) => row(name, sup[kind] ? btn('Connect…', async () => { const d = await sys.devices.pair(kind); if (d) sys.notify.post({ app: 'settings', title: 'Device connected', body: d.name, transient: true }); ctx.rerender(); }) : h('span', { class: 'badge' }, 'Unavailable'));
    return [
      group('Connect devices', [pair('bluetooth', 'Bluetooth'), pair('hid', 'Input devices (HID)'), pair('usb', 'USB'), pair('serial', 'Serial port')]),
      !sup.bluetooth ? limitNote("This browser doesn't give sites access to Bluetooth, USB and HID (Safari on iPad doesn't support them). Headphones, keyboards and mice are connected in the device settings; Nimbus then uses them right away.") : tipNote('Connecting through the browser gives only Nimbus access to the device, and only while the page is open.'),
      sys.devices.paired.length ? group('Connected in this session', sys.devices.paired.map((d) => row(d.name, h('span', { class: 'badge accent' }, d.kind)))) : null,
      group('Cameras, microphones and speakers', (media.length ? media.map((d) => row(d.label || `${label[d.kind] || d.kind} (name hidden)`, h('span', { class: 'small muted' }, label[d.kind] || d.kind))) : [row("No devices found, or the browser doesn't show them", null)])
        .concat([row('Device names', btn('Show', () => sys.devices.unlockLabels('audio').then(ctx.rerender)), { desc: 'The browser shows names only after you allow the microphone.' })])),
      group('Input', [kvRow('Touch screen', inp.touch ? `yes, up to ${inp.touch} touches` : 'no'), kvRow('Precise pointer (mouse/trackpad)', yes(inp.fine)), kvRow('Keyboard', inp.keyboardSeen ? 'in use' : 'not detected (press any key)'), kvRow('Pointer types in this session', inp.pointerTypes.join(', ') || '—')]),
      group('Game controllers', sys.devices.pads().length ? sys.devices.pads().map((p) => row(p.id, h('span', { class: 'small muted' }, `${p.buttons} buttons, ${p.axes} axes`))) : [row('Connect a controller and press a button on it', null)]),
    ];
  },

  async notifications(ctx) {
    const apps = sys.apps.all().filter((a) => a.id !== 'controlcenter');
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    return [
      group('', [
        srow('notify.dnd', 'Do Not Disturb', { desc: 'Banners and sounds are off; notifications collect in Notification Center. Alarms always ring.' }),
        srow('notify.previews', 'Show text', { labels: { always: 'Always', unlocked: 'When unlocked', never: 'Never' } }),
        srow('notify.bannerSeconds', 'Banner duration', { format: (v) => v + ' s' }),
        srow('notify.sound', 'Notification sound'),
        row('Device notifications', perm === 'granted' ? h('span', { class: 'badge ok' }, 'Allowed') : perm === 'unsupported' ? h('span', { class: 'badge' }, 'Not supported') : btn('Allow…', () => sys.notify.requestDevicePermission().then(ctx.rerender)), { desc: 'When the Nimbus tab is in the background, notifications arrive as system ones. On iPad, only for Nimbus added to the Home Screen.' }),
        row('Test', btn('Send a Test', () => sys.notify.post({ app: 'settings', title: 'Test notification', body: 'This is what Nimbus notifications look like.', icon: 'bell' }))),
      ]),
      group('App notifications', apps.map((a) => { const r = sys.notify.rules(a.id); return row(h('span', { class: 'row-flex' }, h('span', { class: 'st-appico', html: appIcon(a.icon) }), a.name), h('div', { class: 'row-flex' },
        h('label', { class: 'row-flex xs muted' }, 'banners', switchEl(r.banner, (v) => sys.notify.setRule(a.id, { banner: v }))), h('label', { class: 'row-flex xs muted' }, 'sound', switchEl(r.sound, (v) => sys.notify.setRule(a.id, { sound: v }))), switchEl(r.allow, (v) => sys.notify.setRule(a.id, { allow: v }), { 'aria-label': 'Allow notifications ' + a.name }))); })),
    ];
  },

  async sound(ctx) {
    const sup = sys.devices.support();
    const media = await sys.devices.media().catch(() => []);
    const outs = media.filter((d) => d.kind === 'audiooutput'), ins = media.filter((d) => d.kind === 'audioinput');
    const meter = progressBar(0);
    let stream = null, raf = 0;
    ctx.cleanup.push(() => { cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); });
    const test = async (b) => {
      if (stream) { cancelAnimationFrame(raf); stream.getTracks().forEach((t) => t.stop()); stream = null; meter.set(0); b.textContent = 'Test Microphone'; return; }
      if (!(await sys.perms.request('settings', 'microphone'))) return;
      const dev = S().get('sound.input');
      stream = await navigator.mediaDevices.getUserMedia({ audio: dev !== 'default' ? { deviceId: { exact: dev } } : true });
      const ac = sys.sound.audio(), an = ac.createAnalyser(); an.fftSize = 512;
      ac.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const loop = () => { an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128)); meter.set(Math.min(1, m / 90)); raf = requestAnimationFrame(loop); };
      loop(); b.textContent = 'Stop';
    };
    return [
      group('Output', [
        row('Volume', sliderEl({ min: 0, max: 100, value: S().get('sound.volume'), iconL: 'volume-1', iconR: 'volume-2', label: 'Volume', onInput: (v) => { S().set('sound.volume', v); sys.sound.apply(); }, onChange: () => S().get('sound.feedback') && sys.sound.play('volume') })),
        srow('sound.muted', 'Mute'),
        row('Balance', bind.slider('sound.balance', { live: true, format: (v) => (v === 0 ? 'center' : v < 0 ? 'L ' + Math.round(-v * 100) + '%' : 'R ' + Math.round(v * 100) + '%') })),
        row('Output device', sup.sinkId ? selectEl([['default', 'Default'], ...outs.filter((d) => d.id !== 'default').map((d) => [d.id, d.label || 'Device'])], S().get('sound.output'), (v) => sys.sound.setOutput(v)) : h('span', { class: 'small muted' }, 'System'), { desc: sup.sinkId ? null : "This browser can't choose the output device: sound goes where the system sends it." }),
      ]),
      limitNote("The browser can't access the device volume. The slider controls the overall Nimbus volume: system sounds, Player, Browser and apps."),
      group('Alerts', [
        row('Alert sound', h('div', { class: 'row-flex' }, bind.select('sound.alert', Object.entries(SOUND_NAMES)), h('button', { class: 'tb', 'aria-label': 'Play', html: svgSym('play'), onclick: () => sys.sound.preview(S().get('sound.alert')) }))),
        srow('sound.alertVolume', 'Alert volume', { format: (v) => v + ' %' }),
        srow('sound.systemSounds', 'Interface sounds', { desc: 'Trash, screenshot, lock.' }),
        srow('sound.startup', 'Sound at sign-in'),
        srow('sound.feedback', 'Click when the volume changes'),
      ]),
      group('Input', [
        row('Microphone', selectEl([['default', 'Default'], ...ins.filter((d) => d.id !== 'default').map((d) => [d.id, d.label || 'Microphone'])], S().get('sound.input'), (v) => setSetting('sound.input', v))),
        row('Input level', h('div', { class: 'row-flex', style: { minWidth: '260px' } }, meter, btn('Test Microphone', test))),
      ]),
    ];
  },

  async focus(ctx) {
    const f = sys.notify.focus;
    return [
      group('Focus', [
        row('Now', h('span', { class: ['badge', sys.notify.dndActive() ? 'accent' : ''] }, sys.notify.dndActive() ? (f?.until ? 'until ' + fmtDate(f.until, { timeOnly: true }) : 'on') : 'off')),
        row('Turn on for', h('div', { class: 'btn-row' }, [30, 60, 120].map((m) => h('button', { class: 'btn sm', onclick: () => { sys.notify.setFocus(m); ctx.rerender(); } }, m < 60 ? m + ' min' : m / 60 + ' h')), h('button', { class: 'btn sm plain', onclick: () => { sys.notify.setFocus(null); setSetting('notify.dnd', false).then(ctx.rerender); } }, 'Turn Off'))),
      ]),
      group('Scheduled', [
        srow('notify.dndSchedule', 'Turn on automatically'),
        row('From', bind.text('notify.dndFrom', { type: 'time' })), row('To', bind.text('notify.dndTo', { type: 'time' })),
      ], 'For example, from 22:00 to 07:00 notifications arrive silently.'),
    ];
  },

  async personalization(ctx) {
    const cur = S().get('appearance.wallpaper');
    const wps = Object.entries(WALLPAPERS).map(([id, w]) => h('button', { class: ['st-wp', cur === id && 'on'], 'aria-label': w.name, 'data-tip': w.name, onclick: () => setSetting('appearance.wallpaper', id).then(ctx.rerender) }, h('div', { class: 'st-wp-img', style: { background: id === 'dynamic' ? sys.theme.wallpaperCss('dynamic') : (sys.theme.dark ? w.dark : w.light) } }), h('span', { class: 'xs' }, w.name)));
    const custom = h('input', { type: 'color', value: S().get('appearance.accent').startsWith('#') ? S().get('appearance.accent') : sys.theme.accentColor(), 'aria-label': 'Custom color' });
    custom.addEventListener('change', () => setSetting('appearance.accent', custom.value).then(ctx.rerender));
    return [
      group('Theme', [
        row('Appearance', h('div', { class: 'st-themes' }, [['light', 'Light', 'linear-gradient(135deg,#f5f5f7,#dcdce2)'], ['dark', 'Dark', 'linear-gradient(135deg,#3a3a3c,#0b0b0f)'], ['auto', 'Auto', 'linear-gradient(135deg,#f5f5f7 50%,#1c1c1e 50%)']].map(([v, l, bg]) => h('button', { class: S().get('appearance.theme') === v && 'on', onclick: () => setSetting('appearance.theme', v).then(ctx.rerender) }, h('i', { style: { background: bg } }), l))), { stack: true }),
        row('Accent color', h('div', { class: 'swatches' }, Object.entries(ACCENTS).map(([k, [c, n]]) => h('button', { class: ['swatch', S().get('appearance.accent') === k && 'on'], style: { '--c': c }, 'aria-label': n, 'data-tip': n, onclick: () => setSetting('appearance.accent', k).then(ctx.rerender) })), h('label', { class: 'swatch custom', 'data-tip': 'Custom color' }, custom)), { stack: true }),
        srow('appearance.transparency', 'Transparency and blur', { desc: 'Turn off to reduce the graphics load.' }),
        srow('appearance.cornerRadius', 'Window corner radius', { format: (v) => v + ' pt', live: true }),
      ]),
      group('Wallpaper', [
        row('', h('div', { class: 'st-wps' }, wps, h('button', { class: ['st-wp', cur.startsWith('file:') && 'on'], onclick: async () => { const p = await pickImage(); if (p) setSetting('appearance.wallpaper', 'file:' + p).then(ctx.rerender); } }, h('div', { class: 'st-wp-img st-wp-add', html: svgSym('image-plus') }), h('span', { class: 'xs' }, cur.startsWith('file:') ? basename(cur) : 'Custom Image…'))), { stack: true }),
        srow('appearance.wallpaperFit', 'Placement', { labels: { cover: 'Fill', contain: 'Fit', center: 'Center', tile: 'Tile' } }),
      ]),
      group('Desktop icons', [
        srow('appearance.desktopIcons', 'Show icons'),
        srow('appearance.iconSize', 'Icon size', { format: (v) => v + ' pt' }),
        srow('appearance.iconLabels', 'Labels', { labels: { bottom: 'Bottom', right: 'Right' } }),
        srow('appearance.iconGrid', 'Snap to grid'),
      ]),
    ];
  },

  async desktop(ctx) {
    const hc = S().get('wm.hotCorners');
    const corner = (k, label) => row(label, selectEl(Object.entries(CORNERS), hc[k] || 'none', (v) => { const o = S().get('wm.hotCorners'); o[k] = v; setSetting('wm.hotCorners', o); }));
    return [
      group('Dock', [
        srow('dock.size', 'Size', { format: (v) => v + ' pt', live: true }),
        srow('dock.magnify', 'Magnification'),
        srow('dock.magnifySize', 'Magnified size', { format: (v) => v + ' pt' }),
        srow('dock.position', 'Position', { labels: { bottom: 'Bottom', left: 'Left', right: 'Right' } }),
        srow('dock.autohide', 'Automatically hide'),
        srow('dock.showRecents', 'Recent apps in the Dock'),
        srow('dock.indicators', 'Dots under open apps'),
        srow('dock.bounce', 'Animate opening apps'),
        srow('dock.minimizeEffect', 'Minimize effect', { labels: { genie: 'Genie', scale: 'Scale' } }),
      ]),
      group('Menu bar', [srow('appearance.menubarAutohide', 'Automatically hide the menu bar')]),
      group('Hot corners', [corner('tl', 'Top left'), corner('tr', 'Top right'), corner('bl', 'Bottom left'), corner('br', 'Bottom right')], 'Move the pointer into a screen corner to run an action. On a touch screen, use gestures and the Dock.'),
    ];
  },

  async multitasking(ctx) {
    return [
      group('Windows', [
        srow('wm.snap', 'Snap windows to edges', { desc: 'Drag a window to an edge or corner of the screen.' }),
        srow('wm.snapLayouts', 'Snap layouts', { desc: "Hover over a window's green button (or hold it on iPad)." }),
        srow('wm.doubleClickTitle', 'Double-click a title bar to', { labels: { zoom: 'Zoom', minimize: 'Minimize', none: 'Do nothing' } }),
        srow('wm.confirmQuit', 'Ask about unsaved changes'),
        srow('wm.restoreSession', 'Restore windows at sign-in'),
      ]),
      group('Desktops', [
        srow('wm.switchSpaceOnActivate', "Switch to an app's desktop when you select it"),
        row(`Desktops now: ${sys.wm.spaces.length}`, h('div', { class: 'btn-row' }, btn('Add', () => { sys.wm.addSpace(); ctx.rerender(); }), btn('Remove Last', () => { sys.wm.removeSpace(sys.wm.spaces.length - 1); ctx.rerender(); }))),
        row('Mission Control', btn('Open', () => sys.wm.mission()), { desc: 'F3 or Ctrl+↑. Drag a window onto a desktop thumbnail to move it there.' }),
      ]),
    ];
  },

  async display(ctx) {
    const d = sys.devices.display();
    const screens = h('div', { class: 'small muted' });
    return [
      group('Scale and brightness', [
        row('Interface scale', bind.slider('display.scale', { format: (v) => Math.round(v * 100) + ' %' }), { desc: `Logical resolution now: ${sys.theme.logicalSize().w} × ${sys.theme.logicalSize().h}` }),
        row('Brightness', bind.slider('display.brightness', { live: true, format: (v) => v + ' %', iconL: 'sun-dim', iconR: 'sun' })),
      ]),
      limitNote("A browser can't change the physical resolution, refresh rate or backlight. “Scale” changes the size of the Nimbus interface (like “Scaling” in macOS), and “Brightness” dims the picture on top of everything."),
      group('Night Shift', [
        srow('display.nightShift', 'Mode', { labels: { off: 'Off', on: 'On', schedule: 'Scheduled' } }),
        srow('display.nightWarmth', 'Color warmth', { format: (v) => v + ' %', live: true }),
        row('From', bind.text('display.nightFrom', { type: 'time' })), row('To', bind.text('display.nightTo', { type: 'time' })),
      ]),
      group('This display', [
        kvRow('Screen resolution', `${d.width} × ${d.height} (×${d.dpr} → ${Math.round(d.width * d.dpr)} × ${Math.round(d.height * d.dpr)} pixels)`),
        kvRow('Browser window', `${d.viewport.w} × ${d.viewport.h}`), kvRow('Color depth', d.depth + ' bit'), kvRow('Wide color gamut (P3)', yes(d.p3)), kvRow('HDR', yes(d.hdr)), kvRow('Orientation', d.orientation),
        row('Multiple monitors', 'getScreenDetails' in window ? btn('Find Monitors', async () => { const s = await sys.devices.screens(); screens.textContent = s.map((x) => `${x.label || 'Monitor'}: ${x.width}×${x.height}${x.primary ? ' (main)' : ''}`).join('; '); }) : h('span', { class: 'small muted' }, 'Not reported by the browser'), { desc: screens }),
        srow('display.showFps', 'Frame and memory counter'),
      ]),
    ];
  },

  async accessibility(ctx) {
    const voices = sys.speech.voices().filter((v) => /ru|en/i.test(v.lang));
    return [
      group('Vision', [
        srow('a11y.textScale', 'Text size', { format: (v) => Math.round(v * 100) + ' %' }),
        srow('a11y.bold', 'Bold text'),
        srow('a11y.contrast', 'Increase contrast'),
        srow('a11y.reduceTransparency', 'Reduce transparency'),
        srow('a11y.colorFilter', 'Color filter', { labels: { none: 'No', grayscale: 'Grayscale', invert: 'Invert', protanopia: 'Red/green (protanopia)', deuteranopia: 'Green/red (deuteranopia)', tritanopia: 'Blue/yellow (tritanopia)' } }),
        srow('a11y.cursorSize', 'Pointer size', { format: (v) => '×' + v }),
        srow('a11y.focusRing', 'Always show the focus ring'),
      ]),
      group('Motion', [srow('a11y.reduceMotion', 'Reduce motion', { labels: { auto: 'As in the system', on: 'Yes', off: 'No' } })]),
      group('Hearing', [srow('a11y.flashAlerts', 'Flash the screen on notifications')]),
      group('Speech', [
        srow('a11y.speakNotifications', 'Speak notifications'),
        row('Voice', selectEl([['', 'Default'], ...voices.map((v) => [v.name, `${v.name} (${v.lang})`])], S().get('a11y.voice'), (v) => setSetting('a11y.voice', v))),
        srow('a11y.speechRate', 'Speaking rate', { format: (v) => '×' + v }),
        row('Test', btn('Speak a Sample', () => sys.speech.say('Hi! This is the voice of Nimbus.')), { desc: 'Select text and press Alt+Esc to hear it.' }),
      ]),
    ];
  },

  async privacy(ctx) {
    const perms = Object.entries(PERMS).map(([k, p]) => {
      const t = sys.perms.table(k);
      return row(p.name, h('span', { class: 'small muted' }, t.length ? countWord(t.length, 'app', 'apps') : 'no requests'), { icon: p.icon, color: p.color, onclick: () => permDialog(k) });
    });
    const q = await sys.fs.quarantine();
    return [
      group('Permissions', perms, 'Built-in apps have access by default; you can revoke it here. Third-party apps ask for permission the first time they need it.'),
      group('Sign-in and lock', [
        srow('power.lockAfter', 'Lock after idle', { format: minutes }),
        srow('security.requirePasswordWake', 'Require password after screensaver'),
        srow('security.lockoutAttempts', 'Password attempts before lockout', { format: (v) => String(v) }),
        srow('security.lockoutSeconds', 'Initial lockout time', { format: (v) => duration(v * 1000), desc: 'Each further failure doubles the time (up to an hour).' }),
        srow('security.passwordHint', 'Show the password hint'),
        srow('security.sudoMinutes', 'Admin rights after entering the password', { format: (v) => (v ? v + ' min' : 'for one action') }),
      ]),
      group('Shield', [
        srow('security.shieldRealtime', 'Real-time protection', { desc: 'Every saved file is scanned; threats are quarantined.' }),
        srow('security.shieldStrict', 'Strict mode', { desc: 'Also block suspicious files (macros, scripts in archives).' }),
        row('Quarantine', h('span', { class: 'small muted' }, countWord(q.length, 'item', 'items')), { onclick: () => sys.apps.launch('shield') }),
      ]),
      group('History and data', [
        srow('privacy.recentItems', 'Remember recent items'),
        srow('privacy.clipboardHistory', 'Clipboard history'),
        srow('privacy.browserHistory', 'Browser history'),
        srow('privacy.terminalHistory', 'Terminal command history'),
        srow('privacy.location', 'Location services', { desc: 'When off, apps get no coordinates even with permission.' }),
        row('Clear', h('div', { class: 'btn-row' }, btn('Recent items', () => kv.set('recent.' + sys.users.current.name, [])), btn('Clipboard', () => sys.clipboard.clearHistory()), btn('Browser history', () => kv.set('browser.history.' + sys.users.current.name, [])), btn('Command history', () => kv.set('terminal.history.' + sys.users.current.name, [])))),
      ]),
    ];
  },

  async power(ctx) {
    const b = sys.power.batteryInfo();
    return [
      group('Power mode', [
        row('', h('div', { class: 'st-modes' }, Object.entries(POWER_MODES).map(([k, m]) => h('button', { class: S().get('power.mode') === k && 'on', onclick: () => setSetting('power.mode', k).then(ctx.rerender) }, h('b', {}, m.name), h('span', { class: 'xs muted' }, m.desc)))), { stack: true }),
        srow('power.autoSaver', 'Power saving below 20% battery'),
      ], sys.power.autoSaver ? 'Automatic power saving is on now.' : null),
      group('Screen', [
        srow('power.displayOff', 'Screensaver after idle', { format: minutes }),
        srow('power.lockAfter', 'Lock after idle', { format: minutes }),
        srow('power.keepAwake', 'Keep the screen on', { desc: sys.power.wakeSupported ? "Uses Screen Wake Lock: the device screen won't turn off while Nimbus is open." : "The browser doesn't support Screen Wake Lock." }),
      ]),
      group('Battery', b ? [kvRow('Charge', Math.round(b.level * 100) + ' %'), kvRow('Status', b.charging ? 'Charging' : 'On battery'), kvRow(b.charging ? 'Until full' : 'Remaining', (b.charging ? b.chargingTime : b.dischargingTime) === Infinity ? 'calculating' : duration((b.charging ? b.chargingTime : b.dischargingTime) * 1000))]
        : [row("The browser doesn't report battery data", null, { desc: 'Safari and Firefox hide the battery level from sites. Check the charge in the device status bar.' })]),
    ];
  },

  async apps(ctx) {
    const all = sys.apps.all({ hidden: true });
    const defaults = S().get('apps.defaults');
    const startup = S().get('apps.startup');
    const extIn = h('input', { class: 'field', placeholder: 'md', style: { width: '80px' } });
    const appSel = selectEl(sys.apps.all().map((a) => [a.id, a.name]), 'textedit', () => {});
    return [
      group('Installed apps', all.map((a) => row(h('span', { class: 'row-flex' }, h('span', { class: 'st-appico', html: appIcon(a.icon) }), h('span', {}, a.name), a.builtin ? null : h('span', { class: 'badge' }, 'third-party'), sys.apps.isHidden(a.id) ? h('span', { class: 'badge warn' }, 'removed') : null),
        h('div', { class: 'btn-row' }, h('span', { class: 'xs muted' }, 'v' + a.version), h('button', { class: 'tb', 'aria-label': 'Actions', html: svgSym('ellipsis'), onclick: (e) => menu([
          { label: 'Open', disabled: sys.apps.isHidden(a.id), action: () => sys.apps.launch(a.id) },
          { label: 'App Store Page', action: () => sys.apps.launch('appstore', { app: a.id }) },
          { label: 'Permissions…', action: () => appPerms(a) },
          { divider: true },
          { label: sys.apps.isHidden(a.id) ? 'Reinstall' : 'Uninstall…', danger: !sys.apps.isHidden(a.id), disabled: a.builtin && !a.removable, action: () => (sys.apps.isHidden(a.id) ? sys.apps.install(a) : sys.apps.uninstall(a.id)).then(ctx.rerender).catch(sys.shell.toastError) },
        ], below(e.currentTarget)) })), { desc: a.desc }))),
      group('Default apps', [
        ...Object.entries(defaults).map(([e, id]) => row('.' + e, h('div', { class: 'row-flex' }, h('span', { class: 'small' }, sys.apps.get(id)?.name || id), h('button', { class: 'tb', 'aria-label': 'Reset', html: svgSym('x'), onclick: () => sys.apps.setDefault(e, null).then(ctx.rerender) })))),
        row('Add', h('div', { class: 'row-flex' }, extIn, appSel, btn('Assign', () => { const e = extIn.value.trim().replace(/^\./, ''); if (e) return sys.apps.setDefault(e, appSel.value).then(ctx.rerender); })), { desc: 'Files with this extension will open in the chosen app.' }),
      ]),
      group('Open at login', sys.apps.all().filter((a) => a.id !== 'controlcenter').map((a) => row(a.name, switchEl(startup.includes(a.id), (v) => setSetting('apps.startup', v ? [...S().get('apps.startup'), a.id] : S().get('apps.startup').filter((x) => x !== a.id))))), 'These apps open right after you sign in.'),
      group('Installation', [srow('apps.autoUpdate', 'Update apps automatically'), srow('apps.allowUnsigned', 'Allow apps from outside the App Store', { desc: 'Install folders with manifest.json from Finder.' })]),
    ];
  },

  async datetime(ctx) {
    const zones = Intl.supportedValuesOf?.('timeZone') || [];
    const clocks = S().get('time.worldClocks');
    const add = selectEl(zones.map((z) => [z, z.replace(/_/g, ' ')]), 'Europe/Paris', () => {});
    const now = h('b', { class: 'num' });
    const tick = () => { now.textContent = fmtDate(Date.now()); };
    tick(); const t = setInterval(tick, 1000); ctx.cleanup.push(() => clearInterval(t));
    return [
      group('', [
        row('Now', now, { desc: `Device time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}` }),
        row('Time zone', selectEl([['auto', 'Automatic (same as the device)'], ...zones.map((z) => [z, z.replace(/_/g, ' ')])], S().get('time.zone'), (v) => setSetting('time.zone', v))),
        srow('time.hour24', '24-hour time'),
        srow('time.seconds', 'Seconds in the menu bar'),
        srow('time.showDate', 'Date in the menu bar'),
        srow('time.showWeekday', 'Day of the week in the menu bar'),
        srow('time.dateFormat', 'Date format', { labels: { short: '12/17/2026', medium: 'Dec 17, 2026', iso: '2026-12-17' } }),
        row('First day of the week', segEl([[1, 'Monday'], [0, 'Sunday']], S().get('time.firstDay'), (v) => setSetting('time.firstDay', Number(v)))),
      ]),
      limitNote("A browser can't change the device's system clock: Nimbus takes the time from the device and shows it in the chosen time zone."),
      group('World clocks', [...clocks.map((z) => row(z.replace(/_/g, ' '), h('div', { class: 'row-flex' }, h('span', { class: 'small muted num' }, new Date().toLocaleTimeString('en-US', { timeZone: z, hour: '2-digit', minute: '2-digit' })), h('button', { class: 'tb', 'aria-label': 'Remove', html: svgSym('x'), onclick: () => setSetting('time.worldClocks', clocks.filter((x) => x !== z)).then(ctx.rerender) })))),
        row('Add City', h('div', { class: 'row-flex' }, add, btn('Add', () => setSetting('time.worldClocks', [...new Set([...clocks, add.value])]).then(ctx.rerender))))], 'Shown in Notification Center and in the Clock app.'),
    ];
  },

  async keyboard(ctx) {
    let clicks = 0;
    const testArea = h('button', { class: 'btn', ondblclick: () => { clicks++; testArea.textContent = `Double-click detected (${clicks})`; } }, 'Double-click here');
    const ov = S().get('input.shortcuts');
    return [
      group('Mouse, trackpad and touch', [
        srow('input.doubleClick', 'Double-click speed', { format: (v) => v + ' ms' }),
        row('Test', testArea),
        srow('input.longPress', 'Long press (context menu)', { format: (v) => v + ' ms' }),
        srow('input.dragThreshold', 'Drag start threshold', { format: (v) => v + ' pt' }),
        srow('input.invertScroll', 'Reverse scrolling in Nimbus apps'),
        srow('input.leftHanded', 'Left-handed (swap mouse buttons)'),
      ]),
      limitNote('The system sets pointer and scrolling speed. Nimbus controls what depends on it: intervals, thresholds and buttons.'),
      group('Keyboard', [
        srow('input.ctrlAsCmd', 'Ctrl works as ⌘', { desc: '⌘ shortcuts on Mac and iPad also work with Ctrl on a regular keyboard.' }),
        srow('input.spellcheck', 'Spell checking'),
      ]),
      group('Keyboard shortcuts', Object.entries(ACTIONS).map(([id, a]) => {
        const keys = sys.shortcuts.keysFor(id);
        return row(a.name, h('div', { class: 'row-flex' }, h('span', { class: ['kbd-list', ov[id] && 'changed'] }, keys.map((k) => h('kbd', {}, pretty(k)))), h('button', { class: 'tb', 'aria-label': 'Change', html: svgSym('pencil'), onclick: () => recordShortcut(id).then(ctx.rerender) }), ov[id] ? h('button', { class: 'tb', 'aria-label': 'Reset', html: svgSym('undo-2'), onclick: () => sys.shortcuts.set(id, null).then(ctx.rerender) }) : null));
      })),
    ];
  },

  async storage(ctx) {
    const mounts = await sys.fs.usage();
    const persisted = await navigator.storage?.persisted?.().catch(() => false);
    const kinds = h('div', { class: 'st-bars' }, h('div', { class: 'spinner' }));
    (async () => {
      const all = await sys.fs.walk(sys.fs.home(), { hidden: true }).catch(() => []);
      const by = {};
      for (const e of all) if (e.type === 'file') { const k = kindOf(e.name); by[k] = (by[k] || 0) + (e.size || 0); }
      const total = Object.values(by).reduce((a, b) => a + b, 0) || 1;
      const names = { image: 'Images', video: 'Video', audio: 'Music', text: 'Documents', code: 'Code', archive: 'Archives', pdf: 'PDF', web: 'Web pages', other: 'Other', dos: 'DOS programs', font: 'Fonts', app: 'Apps' };
      const colors = ['#0a84ff', '#30d158', '#ff9f0a', '#ff375f', '#bf5af2', '#40c8e0', '#ffd60a', '#8e8e93', '#ac8e68'];
      const list = Object.entries(by).sort((a, b) => b[1] - a[1]);
      fill(kinds, h('div', { class: 'st-stack' }, list.map(([k, v], i) => h('i', { style: { width: (v / total * 100) + '%', background: colors[i % colors.length] }, 'data-tip': names[k] || k }))),
        h('div', { class: 'st-legend' }, list.map(([k, v], i) => h('span', {}, h('i', { style: { background: colors[i % colors.length] } }), `${names[k] || k}: ${humanSize(v)}`))), list.length ? null : h('span', { class: 'small muted' }, 'Folder is empty'));
    })();
    return [
      group('Volumes', mounts.map((m) => row(m.name, m.quota ? h('div', { class: 'col-flex', style: { minWidth: '240px', gap: '4px' } }, progressBar(m.used / m.quota), h('span', { class: 'xs muted' }, `${humanSize(m.used)} of ${humanSize(m.quota)} used`)) : h('span', { class: 'small muted' }, m.used != null ? humanSize(m.used) : '—'), { desc: m.point }))),
      group('Your folder by kind', [row('', kinds, { stack: true })]),
      group('Browser storage', [
        row('Persistent storage', persisted ? h('span', { class: 'badge ok' }, 'On') : btn('Request', async () => { const ok = await navigator.storage?.persist?.(); sys.notify.post({ app: 'settings', title: ok ? 'Storage is protected' : 'The browser refused', body: ok ? "The browser won't delete Nimbus data when space runs low." : 'Add Nimbus to the Home Screen or to bookmarks and try again.', transient: true }); ctx.rerender(); }), { desc: 'Without it, the browser may clear data when space runs low (especially Safari after 7 days without visits).' }),
      ]),
      group('Free up space', [
        row('Trash', btn('Empty…', () => import('../shell/fileops.js').then((m) => m.emptyTrash()).then(ctx.rerender))),
        row('Temporary files (/tmp)', btn('Remove', async () => { for (const e of await sys.fs.list('/tmp', { hidden: true })) await sys.fs.remove(e.path).catch(() => {}); ctx.rerender(); })),
        row('Shield quarantine', btn('Open Shield', () => sys.apps.launch('shield'))),
      ]),
    ];
  },

  async system(ctx) {
    const ua = navigator.userAgent;
    return [
      h('div', { class: 'st-about' }, h('div', { class: 'st-logo', html: LOGO }), h('div', {}, h('b', { class: 'st-big' }, 'Nimbus ' + sys.version), h('div', { class: 'muted small' }, `Build ${sys.build} · ${sys.mode === 'server' ? 'server mode' : 'local mode (data in the browser)'}`))),
      group('Computer', [srow('system.hostname', 'Computer name', { desc: 'Shown in Terminal and System Information.' }), kvRow('Browser', ua.match(/(Firefox|Edg|OPR|Chrome|Version)\/[\d.]+/g)?.join(' ') || ua), kvRow('Platform', navigator.userAgentData?.platform || navigator.platform), kvRow('CPU cores', navigator.hardwareConcurrency), kvRow('Memory (browser estimate)', navigator.deviceMemory ? navigator.deviceMemory + ' GB' : null), row('More Info', null, { onclick: () => sys.apps.launch('sysinfo') })]),
      group('Backup', [
        row('Export settings', btn('Download File', () => download(new Blob([JSON.stringify(S().export(), null, 2)], { type: 'application/json' }), `nimbus-settings-${new Date().toISOString().slice(0, 10)}.json`))),
        row('Import settings', btn('Choose File…', async () => { const [f] = await (await import('../shell/dnd.js')).pickFiles({ multiple: false, accept: '.json' }); if (!f) return; const r = await S().import(JSON.parse(await f.text())); sys.notify.post({ app: 'settings', title: 'Settings imported', body: `Applied: ${r.applied}, skipped: ${r.skipped}`, transient: true }); ctx.rerender(); })),
        row('Home folder archive', btn('Create ZIP…', async (b) => { b.textContent = 'Packing…'; const m = await import('../shell/fileops.js'); const zip = await m.compress([sys.fs.home()]); const blob = await sys.fs.read(zip); await sys.fs.remove(zip); download(blob, `nimbus-${sys.users.current.name}-${new Date().toISOString().slice(0, 10)}.zip`); b.textContent = 'Create ZIP…'; }), { desc: 'All your files in one archive: you can save it to Files on iPad or to the cloud.' }),
      ]),
      group('Reset', [
        row('Reset my settings', btn('Reset…', async () => { if (await confirmBox('Reset settings?', 'All your settings return to their defaults. Files are not changed.', { ok: 'Reset', danger: true })) { await S().reset(); ctx.rerender(); } })),
        row('Erase Nimbus', btn('Erase Everything…', () => eraseAll(), 'danger'), { desc: 'Deletes all accounts, files and settings in this browser. Requires an administrator password.' }),
      ]),
    ];
  },

  async updates(ctx) {
    const st = sys.update.status();
    return [
      group('', [
        row('Installed', h('b', {}, `Nimbus ${st.current} (${st.build})`)),
        row('Last check', h('span', { class: 'small muted' }, st.lastCheck ? fmtDate(st.lastCheck) : 'never')),
        row(st.available ? `Version ${st.available.version} is available` : st.latest ? 'You have the latest version' : 'Check for Updates', st.available ? btn('Install and Restart', () => sys.update.install(), 'primary') : btn(st.checking ? 'Checking…' : 'Check', () => sys.update.check({ quiet: true }).then(ctx.rerender)), { desc: st.available?.notes?.join(' · ') || null }),
      ]),
      group('Automatic', [srow('update.auto', 'Check for updates'), srow('update.everyHours', 'Check interval', { format: (v) => v + ' h' }), srow('update.autoInstall', 'Install automatically'), srow('apps.autoUpdate', 'Update App Store apps')]),
      group('Offline use', [row('Service Worker', h('span', { class: ['badge', st.sw ? 'ok' : ''] }, st.sw ? 'active' : 'unavailable'), { desc: 'Nimbus opens without internet in the last downloaded version.' })]),
      group('History', st.history.map((x) => kvRow('Nimbus ' + x.version, fmtDate(x.t)))),
    ];
  },

  async advanced(ctx) {
    const q = h('input', { class: 'field', type: 'search', placeholder: 'Filter settings', value: ctx.state.q || '' });
    const table = h('div', { class: 'group' });
    const render = () => {
      ctx.state.q = q.value;
      const list = S().list().filter((s) => !q.value || s.key.includes(q.value.toLowerCase()));
      fill(table, list.slice(0, 200).map((s) => {
        const val = typeof s.value === 'object' ? JSON.stringify(s.value) : String(s.value);
        const input = s.type === 'bool' ? switchEl(s.value, (v) => setSetting(s.key, v).catch(() => {})) : s.type === 'enum' ? selectEl(s.options.map((o) => [o, o]), s.value, (v) => setSetting(s.key, v).catch(() => {})) : (() => { const i = h('input', { class: 'field mono sm', value: val }); i.addEventListener('change', () => setSetting(s.key, s.type === 'int' || s.type === 'number' ? Number(i.value) : i.value).then(() => i.classList.remove('invalid')).catch(() => i.classList.add('invalid'))); return i; })();
        return row(h('span', { class: 'mono small' }, s.key, s.changed ? h('b', { style: { color: 'var(--accent)' } }, ' •') : null), h('div', { class: 'row-flex' }, input, s.changed ? h('button', { class: 'tb', 'aria-label': 'Default', html: svgSym('undo-2'), onclick: () => S().reset(s.key).then(render) }) : null), { desc: `${s.type}${s.scope === 'system' ? ' · system' : ''}${s.admin ? ' · admin' : ''}` });
      }));
    };
    q.addEventListener('input', debounce(render, 150));
    render();
    return [
      group('', [srow('system.developer', 'Developer mode', { desc: 'Shows debug menu items and detailed errors; turns on SDK help in Terminal.' }), srow('system.logLevel', 'Log level', { labels: { debug: 'Debug', info: 'Info', warn: 'Warnings', error: 'Errors' } }), srow('display.showFps', 'Frame counter'),
        row('System log', h('div', { class: 'btn-row' }, btn('Open in Terminal', () => sys.apps.launch('terminal', { run: 'journalctl -n 50' })), btn('Download', () => download(new Blob([sys.log.entries.map((e) => `${new Date(e.t).toISOString()} ${e.level.toUpperCase()} [${e.source}] ${e.message}`).join('\n')], { type: 'text/plain' }), 'nimbus-journal.log'))))]),
      h('div', { class: 'group-title' }, 'All settings (' + S().list().length + ')'), q, table,
    ];
  },
};

// ---------------------------------------------------------------- helpers & dialogs
const below = (el) => { const r = rect(el); return { x: r.left, y: r.bottom + 4 }; };
async function pickImage() {
  const pics = join(sys.fs.home(), 'Pictures');
  const imgs = (await sys.fs.search('', { root: sys.fs.home(), kind: 'image', limit: 60 }).catch(() => []));
  const list = h('div', { class: 'st-pick' }, imgs.map((e) => { const b = h('button', { class: 'st-pick-item', 'data-tip': e.name, onclick: () => { list.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); b.classList.add('on'); chosen = e.path; } }); import('../ui/icons.js').then((m) => m.thumbnail(e, 120)).then((u) => u && b.append(h('img', { src: u, alt: '' }))); return b; }));
  let chosen = null;
  const up = h('button', { class: 'btn', onclick: async () => { const { pickFiles, importFiles } = await import('../shell/dnd.js'); const fs = await pickFiles({ multiple: false, accept: 'image/*' }); if (!fs.length) return; await sys.fs.mkdirp(pics); const [p] = await importFiles(fs, pics); chosen = p; up.closest('.alert')?.querySelector('.btn.primary')?.click(); } }, 'Upload from Device…');
  return dialog({ title: 'Choose an image', wide: true, body: h('div', { class: 'col-flex' }, imgs.length ? list : h('div', { class: 'small muted' }, 'There are no images in your folder.'), up), buttons: [{ label: 'Cancel', value: null }, { label: 'Choose', value: () => chosen, primary: true }] });
}
async function changePassword(name, self) {
  const raw = sys.users.raw(name);
  const fields = [...(self && (raw.hash || raw.server) ? [{ name: 'cur', label: 'Current password', type: 'password', autocomplete: 'current-password' }] : []), { name: 'next', label: 'New password', type: 'password', autocomplete: 'new-password' }, { name: 'again', label: 'Repeat', type: 'password', autocomplete: 'new-password' }];
  const r = await formDialog('Change Password' + (self ? '' : ` for ${name}`), fields, { ok: 'Change', validate: async (v) => {
    if (v.next.length < (raw.server ? 10 : 4)) return `The password must be at least ${raw.server ? 10 : 4} characters`;
    if (v.next !== v.again) return "The passwords don't match";
    try { await sys.users.setPassword(name, v.next, v.cur); } catch (e) { return e.message; }
  } });
  if (r) sys.notify.post({ app: 'settings', title: 'Password changed', body: `The password of ${self ? 'your account' : name} was changed. Strength: ${passwordStrength(r.next).label}.`, transient: true });
}
async function newKey(name) {
  const key = await sys.users.newRecoveryKey(name);
  await sys.shell.showRecoveryKey(key);
}
async function addUser(ctx) {
  const r = await formDialog('New User', [
    { name: 'fullName', label: 'Full name' }, { name: 'name', label: 'Login name (Latin letters)', placeholder: 'anna' },
    { name: 'role', label: 'Type', type: 'select', value: 'standard', options: Object.entries(ROLES) },
    { name: 'password', label: 'Password (not needed for a guest)', type: 'password', autocomplete: 'new-password' },
  ], { ok: 'Create', validate: async (v) => { try { await sys.users.withAdmin(() => sys.users.create({ name: v.name.trim(), fullName: v.fullName.trim(), role: v.role, password: v.password }), 'Creating an account'); } catch (e) { return e.code === 'ECANCELED' ? 'Administrator rights required' : e.message; } } });
  if (r) ctx.rerender();
}
function userMenu(a, ctx) {
  const me = sys.users.current;
  const act = (fn, why) => () => sys.users.withAdmin(fn, why).then(ctx.rerender).catch(sys.shell.toastError);
  return [
    { head: `${a.fullName} (${a.name})` },
    { label: 'Account type', items: Object.entries(ROLES).map(([k, l]) => ({ label: l, checked: a.role === k, action: act(() => sys.users.update(a.name, { role: k }), 'Changing the account type') })) },
    { label: 'Change Password…', hidden: a.server, action: () => sys.users.withAdmin(() => changePassword(a.name, a.name === me.name), 'Changing a password').catch(sys.shell.toastError) },
    { label: 'Sign in automatically', checked: !!a.autoLogin, hidden: !(a.role === 'guest' || !a.hash) || a.server, action: act(() => sys.users.update(a.name, { autoLogin: !a.autoLogin }), 'Automatic sign-in') },
    { label: a.disabled ? 'Enable' : 'Disable', hidden: a.name === me.name, action: act(() => sys.users.update(a.name, { disabled: !a.disabled }), 'Disabling an account') },
    { label: 'Reset sign-in lockout', action: () => kv.set('auth.fails.' + a.name, { fails: 0, until: 0 }) },
    { divider: true },
    { label: 'Uninstall…', danger: true, hidden: a.name === me.name || a.server, action: async () => { if (await confirmBox(`Delete “${a.fullName}”?`, `The account and the folder /Users/${a.name} with all its files will be deleted.`, { ok: 'Remove', danger: true })) act(() => sys.users.remove(a.name), 'Deleting an account')(); } },
  ];
}
function permDialog(perm) {
  const p = PERMS[perm];
  const rows = sys.perms.table(perm);
  return dialog({ title: p.name, message: p.desc, icon: p.icon, wide: true, body: h('div', { class: 'group' }, rows.length ? rows.map((x) => row(h('span', { class: 'row-flex' }, h('span', { class: 'st-appico', html: appIcon(x.app.icon) }), x.app.name), selectEl([['granted', 'Allowed'], ['denied', 'Blocked'], ...(x.app.builtin ? [] : [['ask', 'Ask']])], x.state, (v) => sys.perms.set(x.app.id, perm, v)))) : [row('No app has asked for this permission', null)]) });
}
function appPerms(a) {
  return dialog({ title: `Permissions of “${a.name}”`, wide: true, body: h('div', { class: 'group' }, Object.entries(PERMS).map(([k, p]) => row(p.name, selectEl([['granted', 'Allowed'], ['denied', 'Blocked'], ['ask', 'Ask']], sys.perms.status(a.id, k), (v) => sys.perms.set(a.id, k, v)), { icon: p.icon, color: p.color }))) });
}
function recordShortcut(id) {
  return new Promise((resolve) => {
    let combo = null;
    const out = h('div', { class: 'st-rec' }, 'Press the new shortcut…');
    const warn = h('div', { class: 'small', style: { color: 'var(--warn)', minHeight: '18px' } });
    const key = (e) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) return;
      combo = comboOf(e).replace(/^Meta\+/, 'Mod+');
      out.textContent = pretty(combo);
      const c = sys.shortcuts.conflicts(combo, id);
      warn.textContent = c.length ? 'Already in use: ' + c.map((x) => ACTIONS[x].name).join(', ') : '';
    };
    addEventListener('keydown', key, true);
    dialog({ title: ACTIONS[id].name, body: h('div', { class: 'col-flex' }, out, warn), buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: () => combo, primary: true }] }).then(async (v) => {
      removeEventListener('keydown', key, true);
      if (v) await sys.shortcuts.set(id, [v]);
      resolve(v);
    });
  });
}
async function eraseAll() {
  if (!(await confirmBox('Erase Nimbus?', 'All accounts, files, settings and apps in this browser will be deleted permanently.', { ok: 'Erase', danger: true, icon: 'triangle-alert' }))) return;
  await sys.users.withAdmin(async () => {
    await eraseAllData();
    location.reload();
  }, 'Erasing all data');
}

// ---------------------------------------------------------------- app shell
class SettingsApp {
  constructor(ctx) {
    this.ctx = ctx;
    this.win = ctx.openWindow({ title: 'Settings', width: 860, height: 600, chrome: 'overlay', minWidth: 420, minHeight: 320 });
    this.win.sessionArgs = () => ({ pane: this.pane });
    this.pane = null; this.state = {}; this.cleanup = [];
    const q = searchField('Search', () => this.renderNav());
    this.q = q.input;
    this.nav = h('div', { class: 'st-nav' });
    this.me = h('button', { class: 'st-me', onclick: () => this.open('accounts') });
    this.side = h('nav', { class: 'sidebar st-side drag-region' }, h('div', { class: 'fd-side-pad' }), q, this.me, this.nav);
    this.title = h('div', { class: 'at-title grow' });
    this.backBtn = h('button', { class: 'tb st-back', 'aria-label': 'Back', html: svgSym('chevron-left'), onclick: () => this.main.classList.remove('show') });
    this.body = h('div', { class: 'st-pane' });
    this.main = h('div', { class: 'main' }, h('div', { class: 'app-toolbar drag-region' }, this.backBtn, this.title), h('div', { class: 'st-scroll' }, this.body));
    this.split = h('div', { class: 'split st' }, this.side, this.main);
    this.win.body.append(this.split);
    const narrow = () => this.split.classList.toggle('narrow', this.win.w < 620);
    this.win.onResize.push(narrow); narrow();
    const rr = debounce(() => { if (!this.body.contains(document.activeElement) || document.activeElement === document.body) this.render(); }, 250);
    for (const t of ['setting', 'accounts', 'perms', 'apps', 'update', 'elevation', 'devices', 'battery', 'power']) ctx.proc.on(sys.bus.on(t, rr));
    this.renderNav();
    this.open(ctx.args?.pane || 'personalization', !ctx.args?.pane && this.win.w < 620);
  }
  renderNav() {
    const u = sys.users.current;
    fill(this.me, avatarEl(u, 'md'), h('div', { class: 'col-flex', style: { gap: '0', minWidth: 0 } }, h('b', { class: 'ellipsis' }, u.fullName), h('span', { class: 'xs muted' }, 'Nimbus Account')));
    const q = this.q.value.trim().toLowerCase();
    const list = SETTINGS_PANES.filter((p) => !q || p.name.toLowerCase().includes(q) || p.keywords.includes(q));
    fill(this.nav, list.map((p) => h('button', { class: ['side-item', this.pane === p.id && 'on'], onclick: () => this.open(p.id) }, h('span', { class: 'ico', style: { '--c': p.color }, html: svgSym(p.icon) }), h('span', { class: 'ellipsis' }, p.name))), list.length ? null : h('div', { class: 'small muted', style: { padding: '8px' } }, 'Nothing found'));
  }
  open(id, keepNav) {
    if (!PANES[id]) id = 'personalization';
    if (this.pane !== id) this.body.parentElement.scrollTop = 0;
    this.pane = id; this.state = {};
    this.renderNav();
    if (!keepNav) this.main.classList.add('show');
    this.render();
  }
  async render() {
    const id = this.pane, p = SETTINGS_PANES.find((x) => x.id === id);
    this.title.textContent = p.name;
    this.win.setTitle('Settings — ' + p.name);
    for (const f of this.cleanup.splice(0)) try { f(); } catch {}
    const ctx = { rerender: () => this.render(), state: this.state, cleanup: this.cleanup };
    const scroll = this.body.parentElement.scrollTop;
    try {
      const nodes = await PANES[id](ctx);
      if (this.pane !== id) return;
      fill(this.body, nodes);
      hydrateIcons(this.body);
      this.body.parentElement.scrollTop = scroll;
    } catch (e) { console.error(e); fill(this.body, h('div', { class: 'empty' }, sym('circle-alert'), h('b', {}, "Couldn't open the section"), h('span', { class: 'small' }, e.message))); }
  }
}

export default {
  window: {},
  async main(ctx) { ctx.settings = new SettingsApp(ctx); ctx.proc.atExit(() => ctx.settings.cleanup.forEach((f) => f())); },
  onArgs(ctx, args) { if (args.pane) ctx.settings.open(args.pane); },
  reopen(ctx) { ctx.settings = new SettingsApp(ctx); },
};
