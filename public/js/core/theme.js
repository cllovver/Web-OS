// Theme Engine: turns appearance, display and accessibility settings into CSS variables and attributes.
import { sys } from './sys.js';

export const ACCENTS = {
  nimbus: ['#6366f1', 'Nimbus'], blue: ['#0a84ff', 'Синий'], purple: ['#a855f7', 'Фиолетовый'], pink: ['#ec4899', 'Розовый'],
  red: ['#ef4444', 'Красный'], orange: ['#f97316', 'Оранжевый'], yellow: ['#eab308', 'Жёлтый'], green: ['#22c55e', 'Зелёный'],
  teal: ['#14b8a6', 'Бирюзовый'], graphite: ['#8e8e93', 'Графит'],
};
const W = (name, light, dark = light, thumb) => ({ name, light, dark, thumb });
export const WALLPAPERS = {
  aurora: W('Сияние', 'radial-gradient(120% 90% at 15% 10%, #5eead4 0%, transparent 45%), radial-gradient(90% 80% at 85% 20%, #a78bfa 0%, transparent 50%), radial-gradient(120% 120% at 50% 110%, #1e3a8a 0%, transparent 60%), linear-gradient(160deg, #0f766e, #312e81 55%, #0b1026)',
    'radial-gradient(120% 90% at 15% 10%, #115e59 0%, transparent 45%), radial-gradient(90% 80% at 85% 20%, #5b21b6 0%, transparent 50%), radial-gradient(120% 120% at 50% 110%, #172554 0%, transparent 60%), linear-gradient(160deg, #042f2e, #1e1b4b 55%, #030712)'),
  dusk: W('Сумерки', 'radial-gradient(100% 80% at 80% 100%, #fb923c 0%, transparent 55%), radial-gradient(90% 70% at 10% 90%, #f472b6 0%, transparent 55%), linear-gradient(180deg, #312e81 0%, #7c3aed 45%, #f0abfc 100%)',
    'radial-gradient(100% 80% at 80% 100%, #c2410c 0%, transparent 55%), radial-gradient(90% 70% at 10% 90%, #9d174d 0%, transparent 55%), linear-gradient(180deg, #0f0a2e 0%, #3b0764 50%, #701a75 100%)'),
  ocean: W('Океан', 'radial-gradient(110% 80% at 0% 0%, #67e8f9 0%, transparent 50%), radial-gradient(90% 90% at 100% 100%, #1d4ed8 0%, transparent 55%), linear-gradient(135deg, #22d3ee, #2563eb 60%, #1e3a8a)',
    'radial-gradient(110% 80% at 0% 0%, #155e75 0%, transparent 50%), radial-gradient(90% 90% at 100% 100%, #1e3a8a 0%, transparent 55%), linear-gradient(135deg, #083344, #0c1a4b 60%, #020617)'),
  dune: W('Дюны', 'radial-gradient(140% 70% at 30% 110%, #b45309 0%, transparent 55%), radial-gradient(120% 60% at 90% 80%, #f59e0b 0%, transparent 60%), linear-gradient(180deg, #fde68a 0%, #fdba74 55%, #ea580c 100%)',
    'radial-gradient(140% 70% at 30% 110%, #451a03 0%, transparent 55%), radial-gradient(120% 60% at 90% 80%, #92400e 0%, transparent 60%), linear-gradient(180deg, #1c1917 0%, #44260b 55%, #7c2d12 100%)'),
  nebula: W('Туманность', 'radial-gradient(60% 50% at 70% 30%, #f0abfc 0%, transparent 60%), radial-gradient(70% 60% at 25% 70%, #60a5fa 0%, transparent 60%), linear-gradient(135deg, #1e1b4b, #4c1d95 50%, #0f172a)',
    'radial-gradient(60% 50% at 70% 30%, #a21caf 0%, transparent 60%), radial-gradient(70% 60% at 25% 70%, #1d4ed8 0%, transparent 60%), linear-gradient(135deg, #020617, #2e1065 50%, #020617)'),
  meadow: W('Луг', 'radial-gradient(120% 80% at 10% 0%, #bef264 0%, transparent 50%), radial-gradient(100% 90% at 100% 100%, #059669 0%, transparent 60%), linear-gradient(160deg, #a3e635, #10b981 55%, #065f46)',
    'radial-gradient(120% 80% at 10% 0%, #365314 0%, transparent 50%), radial-gradient(100% 90% at 100% 100%, #064e3b 0%, transparent 60%), linear-gradient(160deg, #1a2e05, #022c22 55%, #011410)'),
  pearl: W('Жемчуг', 'radial-gradient(80% 70% at 20% 20%, #fbcfe8 0%, transparent 60%), radial-gradient(80% 70% at 80% 30%, #bfdbfe 0%, transparent 60%), radial-gradient(90% 80% at 50% 100%, #ddd6fe 0%, transparent 60%), #f8fafc',
    'radial-gradient(80% 70% at 20% 20%, #4a1d3a 0%, transparent 60%), radial-gradient(80% 70% at 80% 30%, #1e3a5f 0%, transparent 60%), radial-gradient(90% 80% at 50% 100%, #2e1f5e 0%, transparent 60%), #0b0d14'),
  graphite: W('Графит', 'radial-gradient(100% 80% at 50% 0%, #e5e7eb 0%, transparent 60%), linear-gradient(180deg, #d1d5db, #6b7280)',
    'radial-gradient(100% 80% at 50% 0%, #3f3f46 0%, transparent 60%), linear-gradient(180deg, #27272a, #09090b)'),
  dynamic: W('Динамические (по времени суток)', null, null),
};
const DYN = {
  dawn: 'radial-gradient(120% 80% at 80% 100%, #fda4af 0%, transparent 55%), linear-gradient(180deg, #1e3a8a 0%, #a78bfa 55%, #fecaca 100%)',
  day: 'radial-gradient(120% 80% at 20% 0%, #e0f2fe 0%, transparent 55%), linear-gradient(180deg, #38bdf8 0%, #60a5fa 50%, #a5b4fc 100%)',
  dusk: WALLPAPERS.dusk.light,
  night: 'radial-gradient(60% 40% at 75% 20%, #312e81 0%, transparent 60%), linear-gradient(180deg, #020617 0%, #0f172a 60%, #1e1b4b 100%)',
};
const COLOR_FILTERS = {
  none: '', grayscale: 'grayscale(1)', invert: 'invert(1) hue-rotate(180deg)',
  protanopia: 'url(#cf-protanopia)', deuteranopia: 'url(#cf-deuteranopia)', tritanopia: 'url(#cf-tritanopia)',
};

export class Theme {
  constructor(bus) { this.bus = bus; this.zoom = 1; this.dark = false; this.wpUrl = null; }
  init() {
    const media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener?.('change', () => this.apply());
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => this.apply());
    sys.bus.on('setting', ({ key }) => { if (/^(appearance|display|a11y|dock)\./.test(key)) this.apply(key); });
    sys.bus.on('settings-loaded', () => this.apply());
    sys.bus.on('power', () => this.apply());
    setInterval(() => { this.applyNight(); if (sys.settings.get('appearance.wallpaper') === 'dynamic') this.applyWallpaper(); }, 60e3);
    this.apply();
  }
  accentColor() { const a = sys.settings.get('appearance.accent'); return ACCENTS[a]?.[0] || (a.startsWith('#') ? a : ACCENTS.nimbus[0]); }
  apply(changed) {
    const s = sys.settings, root = document.documentElement, st = root.style;
    const t = s.get('appearance.theme');
    this.dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = this.dark ? 'dark' : 'light';
    const acc = this.accentColor();
    st.setProperty('--accent', acc);
    st.setProperty('--accent-fg', luminance(acc) > 0.6 ? '#1d1d1f' : '#fff');
    const saver = sys.power?.mode === 'saver';
    root.dataset.transparency = !s.get('appearance.transparency') || s.get('a11y.reduceTransparency') || saver ? 'off' : 'on';
    const rm = s.get('a11y.reduceMotion');
    root.dataset.motion = rm === 'on' || saver || (rm === 'auto' && matchMedia('(prefers-reduced-motion: reduce)').matches) ? 'reduced' : 'full';
    root.dataset.contrast = s.get('a11y.contrast') ? 'more' : 'normal';
    root.dataset.bold = s.get('a11y.bold') ? 'on' : 'off';
    root.dataset.focusring = s.get('a11y.focusRing') ? 'always' : 'auto';
    st.setProperty('--win-radius', s.get('appearance.cornerRadius') + 'px');
    st.setProperty('--icon-size', s.get('appearance.iconSize') + 'px');
    st.setProperty('--dock-size', s.get('dock.size') + 'px');
    st.setProperty('--text-scale', s.get('a11y.textScale'));
    const cf = COLOR_FILTERS[s.get('a11y.colorFilter')] || '';
    st.setProperty('--os-filter', cf || 'none');
    this.applyCursor();
    this.applyScale();
    this.applyNight();
    if (!changed || /wallpaper|appearance\.theme/.test(changed)) this.applyWallpaper();
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', this.dark ? '#0b0d12' : '#e9e9ef');
    this.bus.emit('theme', { dark: this.dark, accent: acc });
  }
  applyScale() {
    const scale = sys.settings.get('display.scale');
    const touch = matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
    const vp = document.querySelector('meta[name=viewport]');
    if (touch) {
      // On iPad and phones, change the logical resolution itself.
      this.zoom = 1;
      document.documentElement.style.zoom = '';
      vp?.setAttribute('content', `width=${Math.round(screen.width / scale)}, initial-scale=${scale}, maximum-scale=${scale}, minimum-scale=${scale}, user-scalable=no, viewport-fit=cover`);
    } else {
      this.zoom = scale;
      document.documentElement.style.zoom = scale === 1 ? '' : String(scale);
    }
    this.bus.emit('resize');
  }
  logicalSize() { return { w: Math.round(innerWidth / this.zoom), h: Math.round(innerHeight / this.zoom) }; }
  applyCursor() {
    const k = sys.settings.get('a11y.cursorSize');
    if (k <= 1) { document.body.style.cursor = ''; document.documentElement.dataset.cursor = ''; return; }
    const sz = Math.round(18 * k);
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${sz}' height='${Math.round(sz * 1.45)}' viewBox='0 0 18 26'><path d='M1 1v20l5-5 3.5 8 3-1.3L9 15h7z' fill='black' stroke='white' stroke-width='1.4' stroke-linejoin='round'/></svg>`;
    document.documentElement.style.setProperty('--cursor', `url("data:image/svg+xml,${encodeURIComponent(svg)}") 1 1, default`);
    document.documentElement.dataset.cursor = 'big';
  }
  nightActive() {
    const m = sys.settings.get('display.nightShift');
    if (m === 'on') return true;
    if (m !== 'schedule') return false;
    const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
    const [a, b] = ['display.nightFrom', 'display.nightTo'].map((k) => { const [h, mm] = sys.settings.get(k).split(':').map(Number); return h * 60 + mm; });
    return a <= b ? mins >= a && mins < b : mins >= a || mins < b;
  }
  applyNight() {
    const night = document.getElementById('nightshift'), dim = document.getElementById('dim');
    if (night) night.style.opacity = this.nightActive() ? String(sys.settings.get('display.nightWarmth') / 100 * 0.55) : '0';
    if (dim) dim.style.opacity = String((100 - sys.settings.get('display.brightness')) / 100 * 0.85);
  }
  wallpaperCss(id = sys.settings.get('appearance.wallpaper'), dark = this.dark) {
    if (id === 'dynamic') { const h = new Date().getHours(); return DYN[h < 5 || h >= 21 ? 'night' : h < 9 ? 'dawn' : h < 17 ? 'day' : 'dusk']; }
    if (id.startsWith('color:')) return id.slice(6);
    const w = WALLPAPERS[id] || WALLPAPERS.aurora;
    return dark ? w.dark : w.light;
  }
  async applyWallpaper() {
    const id = sys.settings.get('appearance.wallpaper');
    const fit = sys.settings.get('appearance.wallpaperFit');
    for (const el of document.querySelectorAll('.wallpaper')) {
      el.style.backgroundSize = fit === 'tile' ? 'auto' : fit === 'center' ? 'auto' : fit;
      el.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
      el.style.backgroundPosition = 'center';
    }
    let css;
    if (id.startsWith('file:')) {
      try { const u = await sys.fs.url(id.slice(5)); css = `url("${u}") center / ${fit === 'tile' || fit === 'center' ? 'auto' : fit} ${fit === 'tile' ? 'repeat' : 'no-repeat'}, #111`; }
      catch { css = this.wallpaperCss('aurora'); }
    } else css = this.wallpaperCss(id);
    for (const el of document.querySelectorAll('.wallpaper')) el.style.background = css;
  }
}
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
