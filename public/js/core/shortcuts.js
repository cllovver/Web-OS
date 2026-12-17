// Global keyboard shortcuts with user overrides (Settings → Keyboard). "Mod" is ⌘ on Apple keyboards;
// with "Ctrl works as ⌘" it is also Ctrl, so Windows/Linux keyboards behave the same way.
import { sys } from './sys.js';

export const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform) || (navigator.userAgent.includes('Mac') && 'ontouchend' in document);
export const ACTIONS = {
  'spotlight': { name: 'Поиск Spotlight', keys: ['Mod+Space', 'Alt+Space'] },
  'launchpad': { name: 'Все приложения', keys: ['F4', 'Ctrl+Alt+A'] },
  'mission': { name: 'Mission Control', keys: ['F3', 'Ctrl+ArrowUp'] },
  'desktop.prev': { name: 'Предыдущий рабочий стол', keys: ['Ctrl+ArrowLeft'] },
  'desktop.next': { name: 'Следующий рабочий стол', keys: ['Ctrl+ArrowRight'] },
  'desktop.new': { name: 'Новый рабочий стол', keys: ['Ctrl+Alt+Shift+D'] },
  'desktop.show': { name: 'Показать рабочий стол', keys: ['Ctrl+Alt+D', 'F11'] },
  'switcher': { name: 'Переключение окон', keys: ['Alt+Tab'] },
  'window.cycle': { name: 'Окна текущего приложения', keys: ['Mod+`'] },
  'window.close': { name: 'Закрыть окно', keys: ['Mod+W'] },
  'app.quit': { name: 'Завершить приложение', keys: ['Mod+Q', 'Alt+F4'] },
  'window.minimize': { name: 'Свернуть окно', keys: ['Mod+M'] },
  'window.zoom': { name: 'Развернуть окно', keys: ['Ctrl+Alt+Enter'] },
  'window.fullscreen': { name: 'Полный экран', keys: ['Ctrl+Mod+F'] },
  'snap.left': { name: 'Окно влево', keys: ['Ctrl+Alt+ArrowLeft'] },
  'snap.right': { name: 'Окно вправо', keys: ['Ctrl+Alt+ArrowRight'] },
  'snap.up': { name: 'Окно на весь экран', keys: ['Ctrl+Alt+ArrowUp'] },
  'snap.down': { name: 'Восстановить размер окна', keys: ['Ctrl+Alt+ArrowDown'] },
  'snap.center': { name: 'Окно по центру', keys: ['Ctrl+Alt+C'] },
  'terminal': { name: 'Открыть Терминал', keys: ['Ctrl+Alt+T'] },
  'finder': { name: 'Открыть Finder', keys: ['Ctrl+Alt+E'] },
  'taskmgr': { name: 'Диспетчер задач', keys: ['Ctrl+Shift+Escape', 'Ctrl+Alt+Escape'] },
  'settings': { name: 'Настройки', keys: ['Mod+,'] },
  'lock': { name: 'Заблокировать экран', keys: ['Ctrl+Alt+L'] },
  'screenshot': { name: 'Снимок экрана', keys: ['Ctrl+Shift+S'] },
  'clipboard': { name: 'История буфера обмена', keys: ['Mod+Shift+V'] },
  'notifications': { name: 'Центр уведомлений', keys: ['Ctrl+Alt+N'] },
  'controlcenter': { name: 'Пункт управления', keys: ['Ctrl+Alt+K'] },
  'speak': { name: 'Произнести выделенный текст', keys: ['Alt+Escape'] },
  'help': { name: 'Справка', keys: ['F1'] },
};

const MODS = ['Ctrl', 'Alt', 'Shift', 'Meta'];
export function comboOf(e) {
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');
  let k = e.code?.startsWith('Key') ? e.code.slice(3) : e.code?.startsWith('Digit') ? e.code.slice(5) : e.key;
  if (k === ' ' || e.code === 'Space') k = 'Space';
  if (e.code === 'Backquote') k = '`';
  if (e.code === 'Comma') k = ',';
  if (k?.length === 1) k = k.toUpperCase();
  if (!MODS.includes(k) && !['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) parts.push(k);
  return parts.join('+');
}
// Expand "Mod" into the real modifier(s) for this keyboard.
export function expand(combo) {
  if (!combo.includes('Mod')) return [combo];
  const out = [combo.replace('Mod', IS_MAC ? 'Meta' : 'Ctrl')];
  if (IS_MAC && sys.settings?.get('input.ctrlAsCmd')) out.push(combo.replace('Mod', 'Ctrl'));
  if (!IS_MAC) out.push(combo.replace('Mod', 'Meta'));
  return out.map(normalize);
}
const normalize = (c) => { const p = c.split('+'); const key = p.pop(); return [...MODS.filter((m) => p.includes(m)), key].join('+'); };
export const pretty = (combo) => combo.split('+').map((p) => ({ Mod: IS_MAC ? '⌘' : 'Ctrl', Meta: IS_MAC ? '⌘' : 'Win', Ctrl: IS_MAC ? '⌃' : 'Ctrl', Alt: IS_MAC ? '⌥' : 'Alt', Shift: IS_MAC ? '⇧' : 'Shift', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Enter: '↩', Escape: 'Esc', Space: 'Пробел', Backspace: '⌫', Delete: '⌦', Tab: '⇥' }[p] || p)).join(IS_MAC ? '' : '+');

export class Shortcuts {
  constructor(bus) { this.bus = bus; this.handlers = new Map(); this.map = new Map(); this.paused = false; }
  keysFor(id) { return sys.settings.get('input.shortcuts')[id] || ACTIONS[id]?.keys || []; }
  rebuild() {
    this.map.clear();
    for (const id of Object.keys(ACTIONS)) for (const k of this.keysFor(id)) for (const c of expand(k)) this.map.set(c, id);
  }
  init() {
    this.rebuild();
    sys.settings.on('input.shortcuts', () => this.rebuild());
    sys.settings.on('input.ctrlAsCmd', () => this.rebuild());
    addEventListener('keydown', (e) => {
      if (this.paused || e.defaultPrevented) return;
      const id = this.map.get(comboOf(e));
      if (!id || !this.handlers.has(id)) return;
      const r = this.handlers.get(id)(e);
      if (r !== false) { e.preventDefault(); e.stopPropagation(); }
    }, true);
  }
  handle(id, fn) { this.handlers.set(id, fn); }
  async set(id, keys) {
    const all = sys.settings.get('input.shortcuts');
    if (!keys) delete all[id]; else all[id] = keys;
    await sys.settings.set('input.shortcuts', all);
  }
  conflicts(combo, except) { const c = new Set(expand(combo)); return Object.keys(ACTIONS).filter((id) => id !== except && this.keysFor(id).some((k) => expand(k).some((x) => c.has(x)))); }
}

// Text to speech (Accessibility → Spoken content).
export const speech = {
  voices() { return speechSynthesis?.getVoices?.() || []; },
  say(text) {
    if (!('speechSynthesis' in window) || !text) return false;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text).slice(0, 2000));
    const v = this.voices().find((x) => x.voiceURI === sys.settings.get('a11y.voice'));
    if (v) u.voice = v; else u.lang = 'ru-RU';
    u.rate = sys.settings.get('a11y.speechRate');
    u.volume = sys.sound?.volume ?? 1;
    speechSynthesis.speak(u);
    return true;
  },
  stop() { speechSynthesis?.cancel(); },
};
