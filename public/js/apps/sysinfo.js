// System Information: what this device and browser report about themselves, what Nimbus has installed and running,
// and which platform features are available here — with a plain-text report to save or share.
import { sys } from '../core/sys.js';
import { h, fill, sym } from '../ui/dom.js';
import { appIcon, LOGO } from '../ui/icons.js';
import { humanSize, duration } from '../core/util.js';
import { saveFile } from '../ui/filedialog.js';

const SECTIONS = [['overview', 'Обзор', 'info'], ['hardware', 'Оборудование', 'cpu'], ['display', 'Дисплей и ввод', 'monitor'], ['storage', 'Хранилище', 'hard-drive'], ['network', 'Сеть', 'wifi'], ['software', 'Программы', 'app-window'], ['features', 'Возможности браузера', 'puzzle']];

export function detect() {
  const ua = navigator.userAgent;
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const os = /iPad/.test(ua) || touchMac ? 'iPadOS' : /iPhone/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'неизвестно';
  const osVer = (/(?:OS|Mac OS X) (\d+[_.]\d+(?:[_.]\d+)?)/.exec(ua)?.[1] || /Android (\d+(?:\.\d+)?)/.exec(ua)?.[1] || /Windows NT (\d+\.\d+)/.exec(ua)?.[1] || '').replace(/_/g, '.');
  const browser = /Edg\//.test(ua) ? ['Edge', /Edg\/([\d.]+)/] : /OPR\//.test(ua) ? ['Opera', /OPR\/([\d.]+)/] : /YaBrowser/.test(ua) ? ['Яндекс Браузер', /YaBrowser\/([\d.]+)/] : /Firefox|FxiOS/.test(ua) ? ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/] : /Chrome|CriOS/.test(ua) ? ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/] : /Safari/.test(ua) ? ['Safari', /Version\/([\d.]+)/] : ['неизвестный', /$^/];
  const device = os === 'iPadOS' ? 'iPad' : os === 'iOS' ? 'iPhone' : os === 'macOS' ? 'Mac' : os === 'Android' ? (/Mobile/.test(ua) ? 'Android-смартфон' : 'Android-планшет') : 'Компьютер';
  // macOS-style user agents hide the real iPadOS version; Safari's own version tracks it closely
  return { os, osVer: touchMac ? '' : osVer, browser: browser[0], browserVer: browser[1].exec(ua)?.[1] || '', device, ua, standalone: matchMedia('(display-mode: standalone)').matches || navigator.standalone === true };
}
function gpu() {
  try {
    const c = document.createElement('canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
    if (!g) return { name: 'WebGL недоступен' };
    const ext = g.getExtension('WEBGL_debug_renderer_info');
    return { name: ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER), vendor: ext ? g.getParameter(ext.UNMASKED_VENDOR_WEBGL) : g.getParameter(g.VENDOR), webgl: g instanceof WebGL2RenderingContext ? 'WebGL 2' : 'WebGL 1', maxTex: g.getParameter(g.MAX_TEXTURE_SIZE) };
  } catch { return { name: 'не удалось определить' }; }
}
const FEATURES = [
  ['serviceWorker', 'Работа без сети (Service Worker)', () => 'serviceWorker' in navigator],
  ['storage', 'Постоянное хранилище', () => !!navigator.storage?.persist],
  ['opfs', 'Файловая система источника (OPFS)', () => !!navigator.storage?.getDirectory],
  ['fsa', 'Доступ к папкам устройства', () => 'showDirectoryPicker' in window, 'В Safari нет: файлы с iPad загружаются через «Файлы» → Импорт'],
  ['notifications', 'Системные уведомления', () => 'Notification' in window, 'На iPad — только для веб-приложения на экране «Домой»'],
  ['wakeLock', 'Не гасить экран (Wake Lock)', () => 'wakeLock' in navigator],
  ['clipboard', 'Буфер обмена', () => !!navigator.clipboard?.writeText],
  ['share', 'Меню «Поделиться»', () => 'share' in navigator],
  ['webgl', 'WebGL', () => { try { return !!document.createElement('canvas').getContext('webgl'); } catch { return false; } }],
  ['webgpu', 'WebGPU', () => 'gpu' in navigator],
  ['wasm', 'WebAssembly (Python, DOS)', () => typeof WebAssembly === 'object'],
  ['workers', 'Фоновые потоки (Web Workers)', () => typeof Worker === 'function'],
  ['media', 'Камера и микрофон', () => !!navigator.mediaDevices?.getUserMedia],
  ['speech', 'Синтез речи', () => 'speechSynthesis' in window],
  ['recognition', 'Распознавание речи', () => 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window],
  ['gamepad', 'Игровые контроллеры', () => 'getGamepads' in navigator],
  ['battery', 'Состояние аккумулятора', () => 'getBattery' in navigator, 'Safari не сообщает заряд'],
  ['bluetooth', 'Bluetooth', () => 'bluetooth' in navigator, 'Safari не даёт сайтам доступ к Bluetooth'],
  ['usb', 'USB-устройства', () => 'usb' in navigator, 'Только в браузерах на Chromium'],
  ['serial', 'Последовательный порт', () => 'serial' in navigator, 'Только в браузерах на Chromium'],
  ['hid', 'HID-устройства', () => 'hid' in navigator, 'Только в браузерах на Chromium'],
  ['midi', 'MIDI', () => 'requestMIDIAccess' in navigator],
  ['screens', 'Несколько дисплеев', () => 'getScreenDetails' in window],
  ['vibrate', 'Вибрация', () => 'vibrate' in navigator, 'На iPad нет вибромотора'],
  ['geolocation', 'Геопозиция', () => 'geolocation' in navigator],
  ['fullscreen', 'Полноэкранный режим', () => !!document.documentElement.requestFullscreen || !!document.documentElement.webkitRequestFullscreen],
];

class SysInfo {
  constructor(ctx) {
    this.sec = ctx.args?.section || 'overview';
    this.win = ctx.openWindow({ title: 'Сведения о системе', width: 820, height: 560, minWidth: 360, minHeight: 360, chrome: 'unified' });
    this.side = h('nav', { class: 'sidebar si-side' });
    this.main = h('div', { class: 'si-main' });
    this.win.toolbar.append(h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => this.export() }, 'Сохранить отчёт…'), h('button', { class: 'btn sm', onclick: () => this.copy() }, 'Скопировать'));
    this.win.body.append(h('div', { class: 'si' }, this.side, this.main));
    this.win.onResize.push(() => this.win.body.firstChild.classList.toggle('narrow', this.win.w < 640));
    this.win.menus = () => [{ label: 'Файл', items: [{ label: 'Сохранить отчёт…', action: () => this.export() }, { label: 'Скопировать отчёт', action: () => this.copy() }] }];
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
      overview: [['Система', `Nimbus ${sys.version}`], ['Режим', sys.mode === 'server' ? 'с сервером (облачное хранилище, удалённый браузер)' : 'автономный (всё хранится в этом браузере)'], ['Устройство', d.device], ['ОС устройства', `${d.os}${d.osVer ? ' ' + d.osVer : ''}`], ['Браузер', `${d.browser} ${d.browserVer}`.trim()], ['Как запущено', d.standalone ? 'веб-приложение на экране «Домой»' : 'вкладка браузера'],
        ['Пользователь', `${sys.users.current?.fullName || ''} (${sys.users.current?.name || '—'})`], ['Язык', navigator.language], ['Часовой пояс', Intl.DateTimeFormat().resolvedOptions().timeZone], ['Время работы сеанса', duration(performance.now())]],
      hardware: [['Логических ядер', navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : 'не сообщается'], ['Оперативная память', navigator.deviceMemory ? `≈ ${navigator.deviceMemory} ГБ (браузер округляет)` : 'не сообщается браузером'], ['Графика', g.name], ['Производитель графики', g.vendor || '—'], ['API графики', g.webgl ? `${g.webgl}, текстуры до ${g.maxTex} px` : '—'],
        ['Аккумулятор', b ? `${Math.round(b.level * 100)} %, ${b.charging ? 'заряжается' : 'от батареи'}` : 'не сообщается браузером'], ['Платформа', navigator.platform || '—']],
      display: [['Экран', `${disp.width} × ${disp.height} точек`], ['Плотность', `${disp.dpr}× (${Math.round(disp.width * disp.dpr)} × ${Math.round(disp.height * disp.dpr)} пикселей)`], ['Окно браузера', `${disp.viewport.w} × ${disp.viewport.h}`], ['Цвет', `${disp.depth} бит${disp.p3 ? ', широкий охват P3' : ''}${disp.hdr ? ', HDR' : ''}`], ['Ориентация', disp.orientation || '—'],
        ['Сенсорный ввод', inp.touch ? `да, до ${inp.touch} касаний` : 'нет'], ['Точный указатель (мышь, трекпад)', inp.fine ? 'есть' : 'нет'], ['Клавиатура', inp.keyboardSeen ? 'использовалась' : 'пока не нажималась'], ['Тёмное оформление устройства', matchMedia('(prefers-color-scheme: dark)').matches ? 'да' : 'нет'], ['Уменьшение движения', matchMedia('(prefers-reduced-motion: reduce)').matches ? 'включено' : 'выключено']],
      storage: [['Занято сайтом', est?.usage != null ? humanSize(est.usage) : 'не сообщается'], ['Доступно сайту', est?.quota != null ? humanSize(est.quota) : 'не сообщается'], ['Защита от очистки', persisted == null ? '—' : persisted ? 'включена' : 'нет — браузер может удалить данные при нехватке места'],
        ...mounts.map((m) => [`Том «${m.name}» (${m.point})`, m.used != null ? `${humanSize(m.used)}${m.quota ? ' из ' + humanSize(m.quota) : ''}${m.files != null ? `, файлов: ${m.files}` : ''}` : '—'])],
      network: [['Подключение', navigator.onLine ? 'в сети' : 'нет сети'], ['Тип', c?.effectiveType || 'не сообщается'], ['Скорость', c?.downlink ? `≈ ${c.downlink} Мбит/с` : 'не сообщается'], ['Задержка', c?.rtt ? `≈ ${c.rtt} мс` : 'не сообщается'], ['Экономия трафика', c?.saveData ? 'включена' : '—'],
        ['Режим полёта Nimbus', sys.settings.get('net.offline') ? 'включён' : 'выключен'], ['Брандмауэр Nimbus', sys.settings.get('net.firewall') ? 'включён' : 'выключен'], ['Запросов за сеанс', String(sys.net.stats.requests)], ['Получено', humanSize(sys.net.stats.bytes)], ['Ошибок', String(sys.net.stats.failed)]],
      software: [...apps.map((a) => [a.name, `${a.builtin ? 'встроенное' : 'установлено'}${a.version ? ', версия ' + a.version : ''}`, a.id])],
      features: FEATURES.map(([, label, test, note]) => { let ok = false; try { ok = !!test(); } catch {} return [label, ok ? 'есть' : 'нет', null, ok ? '' : note || '']; }),
    };
  }
  async render() {
    const data = await this.data();
    const rows = data[this.sec];
    const head = this.sec === 'overview' ? h('div', { class: 'si-hero' }, h('div', { class: 'si-logo', html: LOGO }), h('div', {}, h('h2', {}, 'Nimbus'), h('div', { class: 'muted' }, `Версия ${sys.version}`), h('div', { class: 'small muted' }, `${detect().device} · ${detect().browser}`))) : h('h3', { class: 'si-h' }, SECTIONS.find((s) => s[0] === this.sec)[1]);
    fill(this.main, head, h('div', { class: 'si-table' }, rows.map(([k, v, appId, note]) => h('div', { class: 'si-row' },
      h('span', { class: 'si-k' }, appId ? h('span', { class: 'si-ico', html: appIcon(appId) }) : null, k),
      h('span', { class: ['si-v', this.sec === 'features' && (v === 'есть' ? 'ok' : 'no')] }, v, note ? h('div', { class: 'xs muted' }, note) : null)))),
      this.sec === 'features' ? h('p', { class: 'small muted si-note' }, 'Это возможности браузера, а не Nimbus. Там, где возможности нет, Nimbus показывает ближайшую замену и объясняет ограничение.') : null);
  }
  async text() {
    const data = await this.data();
    return [`Отчёт о системе Nimbus — ${new Date().toLocaleString('ru-RU')}`, ...SECTIONS.map(([id, l]) => `\n== ${l} ==\n` + data[id].map(([k, v, , note]) => `${k}: ${v}${note ? ` (${note})` : ''}`).join('\n')), `\nUser-Agent: ${navigator.userAgent}`].join('\n') + '\n';
  }
  async export() {
    const path = await saveFile({ title: 'Сохранить отчёт', name: `Отчёт о системе ${new Date().toISOString().slice(0, 10)}.txt` });
    if (!path) return;
    try { await sys.fs.write(path, await this.text()); sys.shell?.toast?.(path.split('/').pop(), { title: 'Отчёт сохранён', icon: 'file-text' }); } catch (e) { sys.shell?.toastError?.(e); }
  }
  async copy() { sys.clipboard.copyText(await this.text(), 'Сведения о системе'); sys.shell?.toast?.('Отчёт скопирован в буфер обмена', { title: 'Скопировано', icon: 'copy' }); }
}

export default { window: {}, async main(ctx) { new SysInfo(ctx); } };
