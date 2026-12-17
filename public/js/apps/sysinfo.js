// System Information: what this device and browser report about themselves, what Nimbus has installed and running,
// and which platform features are available here — with a plain-text report to save or share.
import { sys } from '../core/sys.js';
import { h, fill, sym } from '../ui/dom.js';
import { appIcon, LOGO } from '../ui/icons.js';
import { humanSize, duration } from '../core/util.js';
import { saveFile } from '../ui/filedialog.js';

const SECTIONS = [['overview', 'Overview', 'info'], ['hardware', 'Hardware', 'cpu'], ['display', 'Display and input', 'monitor'], ['storage', 'Storage', 'hard-drive'], ['network', 'Network', 'wifi'], ['software', 'Software', 'app-window'], ['features', 'Browser features', 'puzzle']];

export function detect() {
  const ua = navigator.userAgent;
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const os = /iPad/.test(ua) || touchMac ? 'iPadOS' : /iPhone/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'unknown';
  const osVer = (/(?:OS|Mac OS X) (\d+[_.]\d+(?:[_.]\d+)?)/.exec(ua)?.[1] || /Android (\d+(?:\.\d+)?)/.exec(ua)?.[1] || /Windows NT (\d+\.\d+)/.exec(ua)?.[1] || '').replace(/_/g, '.');
  const browser = /Edg\//.test(ua) ? ['Edge', /Edg\/([\d.]+)/] : /OPR\//.test(ua) ? ['Opera', /OPR\/([\d.]+)/] : /YaBrowser/.test(ua) ? ['Yandex Browser', /YaBrowser\/([\d.]+)/] : /Firefox|FxiOS/.test(ua) ? ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/] : /Chrome|CriOS/.test(ua) ? ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/] : /Safari/.test(ua) ? ['Safari', /Version\/([\d.]+)/] : ['unknown', /$^/];
  const device = os === 'iPadOS' ? 'iPad' : os === 'iOS' ? 'iPhone' : os === 'macOS' ? 'Mac' : os === 'Android' ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : 'Computer';
  // macOS-style user agents hide the real iPadOS version; Safari's own version tracks it closely
  return { os, osVer: touchMac ? '' : osVer, browser: browser[0], browserVer: browser[1].exec(ua)?.[1] || '', device, ua, standalone: matchMedia('(display-mode: standalone)').matches || navigator.standalone === true };
}
function gpu() {
  try {
    const c = document.createElement('canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
    if (!g) return { name: 'WebGL unavailable' };
    const ext = g.getExtension('WEBGL_debug_renderer_info');
    return { name: ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER), vendor: ext ? g.getParameter(ext.UNMASKED_VENDOR_WEBGL) : g.getParameter(g.VENDOR), webgl: g instanceof WebGL2RenderingContext ? 'WebGL 2' : 'WebGL 1', maxTex: g.getParameter(g.MAX_TEXTURE_SIZE) };
  } catch { return { name: "couldn't determine" }; }
}
const FEATURES = [
  ['serviceWorker', 'Offline use (Service Worker)', () => 'serviceWorker' in navigator],
  ['storage', 'Persistent storage', () => !!navigator.storage?.persist],
  ['opfs', 'Origin private file system (OPFS)', () => !!navigator.storage?.getDirectory],
  ['fsa', 'Access to device folders', () => 'showDirectoryPicker' in window, 'Not in Safari: files from iPad are uploaded via Files → Import'],
  ['notifications', 'System notifications', () => 'Notification' in window, 'On iPad, only for the web app on the Home Screen'],
  ['wakeLock', 'Keep screen on (Wake Lock)', () => 'wakeLock' in navigator],
  ['clipboard', 'Clipboard', () => !!navigator.clipboard?.writeText],
  ['share', 'Share menu', () => 'share' in navigator],
  ['webgl', 'WebGL', () => { try { return !!document.createElement('canvas').getContext('webgl'); } catch { return false; } }],
  ['webgpu', 'WebGPU', () => 'gpu' in navigator],
  ['wasm', 'WebAssembly (Python, DOS)', () => typeof WebAssembly === 'object'],
  ['workers', 'Background threads (Web Workers)', () => typeof Worker === 'function'],
  ['media', 'Camera and microphone', () => !!navigator.mediaDevices?.getUserMedia],
  ['speech', 'Speech synthesis', () => 'speechSynthesis' in window],
  ['recognition', 'Speech recognition', () => 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window],
  ['gamepad', 'Game controllers', () => 'getGamepads' in navigator],
  ['battery', 'Battery status', () => 'getBattery' in navigator, "Safari doesn't report the charge"],
  ['bluetooth', 'Bluetooth', () => 'bluetooth' in navigator, "Safari doesn't give sites access to Bluetooth"],
  ['usb', 'USB devices', () => 'usb' in navigator, 'Only in Chromium-based browsers'],
  ['serial', 'Serial port', () => 'serial' in navigator, 'Only in Chromium-based browsers'],
  ['hid', 'HID devices', () => 'hid' in navigator, 'Only in Chromium-based browsers'],
  ['midi', 'MIDI', () => 'requestMIDIAccess' in navigator],
  ['screens', 'Multiple displays', () => 'getScreenDetails' in window],
  ['vibrate', 'Vibration', () => 'vibrate' in navigator, 'iPad has no vibration motor'],
  ['geolocation', 'Location', () => 'geolocation' in navigator],
  ['fullscreen', 'Full-screen mode', () => !!document.documentElement.requestFullscreen || !!document.documentElement.webkitRequestFullscreen],
];

class SysInfo {
  constructor(ctx) {
    this.sec = ctx.args?.section || 'overview';
    this.win = ctx.openWindow({ title: 'System Information', width: 820, height: 560, minWidth: 360, minHeight: 360, chrome: 'unified' });
    this.side = h('nav', { class: 'sidebar si-side' });
    this.main = h('div', { class: 'si-main' });
    this.win.toolbar.append(h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => this.export() }, 'Save Report…'), h('button', { class: 'btn sm', onclick: () => this.copy() }, 'Copy'));
    this.win.body.append(h('div', { class: 'si' }, this.side, this.main));
    this.win.onResize.push(() => this.win.body.firstChild.classList.toggle('narrow', this.win.w < 640));
    this.win.menus = () => [{ label: 'File', items: [{ label: 'Save Report…', action: () => this.export() }, { label: 'Copy Report', action: () => this.copy() }] }];
    this.show(this.sec);
  }
  show(sec) {
    this.sec = sec;
    fill(this.side, h('div', { class: 'fd-side-pad' }), SECTIONS.map(([id, l, icon]) => h('button', { class: ['side-item', id === sec && 'on'], onclick: () => this.show(id) }, sym(icon), l)));
    this.render();
  }
  async data() {
    const d = detect(), g = gpu(), disp = sys.devices.display(), inp = sys.devices.input(), b = sys.power.batteryInfo(), c = navigator.connection;
    let est = null, persisted = null; try { est = await navigator.storage?.estimate?.(); persisted = await navigator.storage?.persisted?.(); } catch {}
    const mounts = await sys.fs.usage().catch(() => []);
    const apps = sys.apps.all();
    return {
      overview: [['System', `Nimbus ${sys.version}`], ['Mode', sys.mode === 'server' ? 'with a server (cloud storage, remote browser)' : 'standalone (everything is stored in this browser)'], ['Device', d.device], ['Device OS', `${d.os}${d.osVer ? ' ' + d.osVer : ''}`], ['Browser', `${d.browser} ${d.browserVer}`.trim()], ['Running as', d.standalone ? 'web app on the Home Screen' : 'browser tab'],
        ['User', `${sys.users.current?.fullName || ''} (${sys.users.current?.name || '—'})`], ['Language', navigator.language], ['Time zone', Intl.DateTimeFormat().resolvedOptions().timeZone], ['Session uptime', duration(performance.now())]],
      hardware: [['Logical cores', navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : 'not reported'], ['Memory (RAM)', navigator.deviceMemory ? `≈ ${navigator.deviceMemory} GB (rounded by the browser)` : 'not reported by the browser'], ['Graphics', g.name], ['Graphics vendor', g.vendor || '—'], ['Graphics API', g.webgl ? `${g.webgl}, textures up to ${g.maxTex} px` : '—'],
        ['Battery', b ? `${Math.round(b.level * 100)}%, ${b.charging ? 'charging' : 'on battery'}` : 'not reported by the browser'], ['Platform', navigator.platform || '—']],
      display: [['Screen', `${disp.width} × ${disp.height} points`], ['Density', `${disp.dpr}× (${Math.round(disp.width * disp.dpr)} × ${Math.round(disp.height * disp.dpr)} pixels)`], ['Browser window', `${disp.viewport.w} × ${disp.viewport.h}`], ['Color', `${disp.depth}-bit${disp.p3 ? ', wide P3 gamut' : ''}${disp.hdr ? ', HDR' : ''}`], ['Orientation', disp.orientation || '—'],
        ['Touch input', inp.touch ? `yes, up to ${inp.touch} touches` : 'no'], ['Precise pointer (mouse, trackpad)', inp.fine ? 'yes' : 'no'], ['Keyboard', inp.keyboardSeen ? 'used' : 'not pressed yet'], ['Device dark appearance', matchMedia('(prefers-color-scheme: dark)').matches ? 'yes' : 'no'], ['Reduced motion', matchMedia('(prefers-reduced-motion: reduce)').matches ? 'on' : 'off']],
      storage: [['Used by the site', est?.usage != null ? humanSize(est.usage) : 'not reported'], ['Available to the site', est?.quota != null ? humanSize(est.quota) : 'not reported'], ['Protection from clearing', persisted == null ? '—' : persisted ? 'on' : 'no: the browser may delete data when space runs low'],
        ...mounts.map((m) => [`Volume “${m.name}” (${m.point})`, m.used != null ? `${humanSize(m.used)}${m.quota ? ' of ' + humanSize(m.quota) : ''}${m.files != null ? `, files: ${m.files}` : ''}` : '—'])],
      network: [['Connection', navigator.onLine ? 'online' : 'offline'], ['Kind', c?.effectiveType || 'not reported'], ['Speed', c?.downlink ? `≈ ${c.downlink} Mbit/s` : 'not reported'], ['Latency', c?.rtt ? `≈ ${c.rtt} ms` : 'not reported'], ['Data saver', c?.saveData ? 'on' : '—'],
        ['Nimbus airplane mode', sys.settings.get('net.offline') ? 'on' : 'off'], ['Nimbus firewall', sys.settings.get('net.firewall') ? 'on' : 'off'], ['Requests this session', String(sys.net.stats.requests)], ['Received', humanSize(sys.net.stats.bytes)], ['Errors', String(sys.net.stats.failed)]],
      software: [...apps.map((a) => [a.name, `${a.builtin ? 'built-in' : 'installed'}${a.version ? ', version ' + a.version : ''}`, a.id])],
      features: FEATURES.map(([, label, test, note]) => { let ok = false; try { ok = !!test(); } catch {} return [label, ok ? 'yes' : 'no', null, ok ? '' : note || '']; }),
    };
  }
  async render() {
    const data = await this.data();
    const rows = data[this.sec];
    const head = this.sec === 'overview' ? h('div', { class: 'si-hero' }, h('div', { class: 'si-logo', html: LOGO }), h('div', {}, h('h2', {}, 'Nimbus'), h('div', { class: 'muted' }, `Version ${sys.version}`), h('div', { class: 'small muted' }, `${detect().device} · ${detect().browser}`))) : h('h3', { class: 'si-h' }, SECTIONS.find((s) => s[0] === this.sec)[1]);
    fill(this.main, head, h('div', { class: 'si-table' }, rows.map(([k, v, appId, note]) => h('div', { class: 'si-row' },
      h('span', { class: 'si-k' }, appId ? h('span', { class: 'si-ico', html: appIcon(appId) }) : null, k),
      h('span', { class: ['si-v', this.sec === 'features' && (v === 'yes' ? 'ok' : 'no')] }, v, note ? h('div', { class: 'xs muted' }, note) : null)))),
      this.sec === 'features' ? h('p', { class: 'small muted si-note' }, 'These are browser features, not Nimbus ones. Where a feature is missing, Nimbus shows the closest alternative and explains the limitation.') : null);
  }
  async text() {
    const data = await this.data();
    return [`Nimbus system report — ${new Date().toLocaleString('en-US')}`, ...SECTIONS.map(([id, l]) => `\n== ${l} ==\n` + data[id].map(([k, v, , note]) => `${k}: ${v}${note ? ` (${note})` : ''}`).join('\n')), `\nUser-Agent: ${navigator.userAgent}`].join('\n') + '\n';
  }
  async export() {
    const path = await saveFile({ title: 'Save the report', name: `System report ${new Date().toISOString().slice(0, 10)}.txt` });
    if (!path) return;
    try { await sys.fs.write(path, await this.text()); sys.shell?.toast?.(path.split('/').pop(), { title: 'Report saved', icon: 'file-text' }); } catch (e) { sys.shell?.toastError?.(e); }
  }
  async copy() { sys.clipboard.copyText(await this.text(), 'System Information'); sys.shell?.toast?.('The report was copied to the clipboard', { title: 'Copied', icon: 'copy' }); }
}

export default { window: {}, async main(ctx) { new SysInfo(ctx); } };
