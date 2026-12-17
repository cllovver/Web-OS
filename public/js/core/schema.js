// Settings schema. Every key the system understands, with its type, limits and scope.
// scope "user" = per account, "system" = shared by all accounts. admin = only administrators may change it.
const S = [];
const def = (key, type, dflt, extra = {}) => S.push({ key, type, default: dflt, scope: 'user', ...extra });

// Appearance
def('appearance.theme', 'enum', 'auto', { options: ['light', 'dark', 'auto'] });
def('appearance.accent', 'string', 'nimbus', { pattern: /^([a-z]+|#[0-9a-f]{6})$/i });
def('appearance.wallpaper', 'string', 'aurora');
def('appearance.wallpaperFit', 'enum', 'cover', { options: ['cover', 'contain', 'center', 'tile'] });
def('appearance.transparency', 'bool', true);
def('appearance.cornerRadius', 'int', 12, { min: 0, max: 20 });
def('appearance.iconSize', 'int', 64, { min: 40, max: 112 });
def('appearance.desktopIcons', 'bool', true);
def('appearance.iconGrid', 'bool', true);
def('appearance.menubarAutohide', 'bool', false);
def('appearance.iconLabels', 'enum', 'bottom', { options: ['bottom', 'right'] });

// Dock
def('dock.size', 'int', 52, { min: 32, max: 96 });
def('dock.magnify', 'bool', true);
def('dock.magnifySize', 'int', 84, { min: 56, max: 140 });
def('dock.position', 'enum', 'bottom', { options: ['bottom', 'left', 'right'] });
def('dock.autohide', 'bool', false);
def('dock.showRecents', 'bool', true);
def('dock.indicators', 'bool', true);
def('dock.bounce', 'bool', true);
def('dock.minimizeEffect', 'enum', 'genie', { options: ['genie', 'scale'] });
def('dock.minimizeToApp', 'bool', false);
def('dock.pinned', 'list', ['finder', 'browser', 'terminal', 'notes', 'calendar', 'appstore', 'taskmgr', 'settings']);

// Windows & multitasking
def('wm.snap', 'bool', true);
def('wm.snapLayouts', 'bool', true);
def('wm.doubleClickTitle', 'enum', 'zoom', { options: ['zoom', 'minimize', 'none'] });
def('wm.restoreSession', 'bool', true);
def('wm.switchSpaceOnActivate', 'bool', true);
def('wm.hotCorners', 'object', { tl: 'none', tr: 'none', bl: 'none', br: 'none' });
def('wm.confirmQuit', 'bool', true);

// Display
def('display.scale', 'number', 1, { min: 0.75, max: 1.5, step: 0.05 });
def('display.brightness', 'int', 100, { min: 30, max: 100 });
def('display.nightShift', 'enum', 'off', { options: ['off', 'on', 'schedule'] });
def('display.nightWarmth', 'int', 45, { min: 5, max: 100 });
def('display.nightFrom', 'string', '22:00', { pattern: /^\d\d:\d\d$/ });
def('display.nightTo', 'string', '07:00', { pattern: /^\d\d:\d\d$/ });
def('display.showFps', 'bool', false);

// Sound
def('sound.volume', 'int', 70, { min: 0, max: 100 });
def('sound.muted', 'bool', false);
def('sound.balance', 'number', 0, { min: -1, max: 1, step: 0.1 });
def('sound.systemSounds', 'bool', true);
def('sound.alert', 'enum', 'glass', { options: ['glass', 'pop', 'chime', 'bell', 'pulse', 'none'] });
def('sound.alertVolume', 'int', 70, { min: 0, max: 100 });
def('sound.startup', 'bool', true);
def('sound.feedback', 'bool', true);
def('sound.output', 'string', 'default');
def('sound.input', 'string', 'default');

// Network
def('net.offline', 'bool', false, { scope: 'system', admin: true });
def('net.firewall', 'bool', true, { scope: 'system', admin: true });
def('net.proxyEnabled', 'bool', false, { scope: 'system', admin: true });
def('net.proxy', 'string', '', { scope: 'system', admin: true, pattern: /^(|https?:\/\/.+)$/ });
def('net.doh', 'enum', 'cloudflare', { scope: 'system', options: ['cloudflare', 'google'] });

// Apps
def('apps.defaults', 'object', {});
def('apps.startup', 'list', []);
def('apps.hidden', 'list', []);
def('apps.autoUpdate', 'bool', true, { scope: 'system' });
def('apps.allowUnsigned', 'bool', false, { scope: 'system', admin: true });

// Notifications
def('notify.dnd', 'bool', false);
def('notify.dndSchedule', 'bool', false);
def('notify.dndFrom', 'string', '22:00', { pattern: /^\d\d:\d\d$/ });
def('notify.dndTo', 'string', '07:00', { pattern: /^\d\d:\d\d$/ });
def('notify.previews', 'enum', 'always', { options: ['always', 'unlocked', 'never'] });
def('notify.bannerSeconds', 'int', 5, { min: 2, max: 20 });
def('notify.sound', 'bool', true);
def('notify.apps', 'object', {});

// Privacy & security
def('security.lockoutAttempts', 'int', 5, { min: 3, max: 10, scope: 'system', admin: true });
def('security.lockoutSeconds', 'int', 30, { min: 5, max: 600, scope: 'system', admin: true });
def('security.passwordHint', 'bool', true, { scope: 'system', admin: true });
def('security.sudoMinutes', 'int', 5, { min: 0, max: 60, scope: 'system', admin: true });
def('security.requirePasswordWake', 'bool', true);
def('security.shieldRealtime', 'bool', true, { scope: 'system', admin: true });
def('security.shieldStrict', 'bool', false, { scope: 'system', admin: true });
def('privacy.location', 'bool', true);
def('privacy.recentItems', 'bool', true);
def('privacy.clipboardHistory', 'bool', true);
def('privacy.browserHistory', 'bool', true);
def('privacy.terminalHistory', 'bool', true);

// System
def('system.hostname', 'string', 'nimbus', { scope: 'system', admin: true, pattern: /^[a-z0-9][a-z0-9-]{0,30}$/i });
def('system.developer', 'bool', false);
def('system.logLevel', 'enum', 'info', { options: ['debug', 'info', 'warn', 'error'], scope: 'system' });

// Power
def('power.mode', 'enum', 'balanced', { options: ['saver', 'balanced', 'performance'] });
def('power.displayOff', 'int', 10, { min: 0, max: 120 });
def('power.lockAfter', 'int', 15, { min: 0, max: 240 });
def('power.keepAwake', 'bool', false);
def('power.autoSaver', 'bool', true);

// Accessibility
def('a11y.textScale', 'number', 1, { min: 0.85, max: 1.4, step: 0.05 });
def('a11y.bold', 'bool', false);
def('a11y.contrast', 'bool', false);
def('a11y.reduceMotion', 'enum', 'auto', { options: ['auto', 'on', 'off'] });
def('a11y.reduceTransparency', 'bool', false);
def('a11y.colorFilter', 'enum', 'none', { options: ['none', 'grayscale', 'invert', 'protanopia', 'deuteranopia', 'tritanopia'] });
def('a11y.cursorSize', 'number', 1, { min: 1, max: 3, step: 0.25 });
def('a11y.focusRing', 'bool', false);
def('a11y.flashAlerts', 'bool', false);
def('a11y.speakNotifications', 'bool', false);
def('a11y.voice', 'string', '');
def('a11y.speechRate', 'number', 1, { min: 0.5, max: 2, step: 0.1 });

// Date & time
def('time.zone', 'string', 'auto');
def('time.hour24', 'bool', true);
def('time.seconds', 'bool', false);
def('time.showDate', 'bool', true);
def('time.showWeekday', 'bool', true);
def('time.firstDay', 'int', 1, { min: 0, max: 1 });
def('time.dateFormat', 'enum', 'medium', { options: ['short', 'medium', 'iso'] });
def('time.worldClocks', 'list', ['Europe/London', 'America/New_York', 'Asia/Tokyo']);

// Keyboard & mouse
def('input.doubleClick', 'int', 450, { min: 200, max: 900 });
def('input.longPress', 'int', 520, { min: 300, max: 1200 });
def('input.invertScroll', 'bool', false);
def('input.leftHanded', 'bool', false);
def('input.dragThreshold', 'int', 5, { min: 2, max: 24 });
def('input.ctrlAsCmd', 'bool', true);
def('input.spellcheck', 'bool', true);
def('input.shortcuts', 'object', {});

// Updates
def('update.auto', 'bool', true, { scope: 'system' });
def('update.autoInstall', 'bool', false, { scope: 'system', admin: true });
def('update.everyHours', 'int', 24, { min: 1, max: 168, scope: 'system' });

// Finder
def('finder.view', 'enum', 'icons', { options: ['icons', 'list', 'columns', 'gallery'] });
def('finder.hidden', 'bool', false);
def('finder.extensions', 'bool', true);
def('finder.sort', 'enum', 'name', { options: ['name', 'size', 'mtime', 'kind'] });
def('finder.sortDesc', 'bool', false);
def('finder.foldersFirst', 'bool', true);
def('finder.confirmTrash', 'bool', false);
def('finder.confirmEmpty', 'bool', true);
def('finder.trashDays', 'int', 0, { min: 0, max: 365 });
def('finder.preview', 'bool', true);
def('finder.pathbar', 'bool', true);
def('finder.statusbar', 'bool', true);
def('finder.startPath', 'string', '~');
def('finder.favorites', 'list', []);

// Terminal
def('terminal.fontSize', 'int', 13, { min: 9, max: 24 });
def('terminal.theme', 'enum', 'nimbus', { options: ['nimbus', 'paper', 'ocean', 'phosphor'] });
def('terminal.cursor', 'enum', 'block', { options: ['block', 'bar', 'underline'] });
def('terminal.prompt', 'string', '\\u@\\h \\w $ ');
def('terminal.bell', 'bool', true);

// Browser & editor
def('browser.home', 'string', 'nimbus://start');
def('browser.bookmarksBar', 'bool', true);
def('browser.search', 'enum', 'duckduckgo', { options: ['duckduckgo', 'google', 'bing', 'yandex', 'wikipedia'] });
def('calc.mode', 'enum', 'basic', { options: ['basic', 'sci', 'prog'] });
def('editor.fontSize', 'int', 14, { min: 10, max: 28 });
def('editor.wrap', 'bool', true);
def('editor.lineNumbers', 'bool', true);
def('editor.tabSize', 'int', 2, { min: 2, max: 8 });

export const SCHEMA = new Map(S.map((s) => [s.key, s]));
