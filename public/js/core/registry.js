// Built-in applications. Modules load lazily on first launch. "removable" apps can be uninstalled and
// reinstalled from the App Store; the rest are part of the system.
const A = (id, name, o) => ({ id, name, builtin: true, version: '2.0.0', developer: 'Nimbus', icon: id, singleInstance: false, removable: false, permissions: [], handles: [], ...o, module: `../apps/${o.module || id}.js` });

export const BUILTIN = [
  A('finder', 'Finder', { category: 'system', singleInstance: false, desc: 'Files, folders, tabs, search, Trash and undo history', handles: ['dir'] }),
  A('settings', 'Settings', { category: 'system', singleInstance: true, desc: 'All system settings' }),
  A('terminal', 'Terminal', { category: 'developer', desc: 'The Nimbus command line: hundreds of commands, scripts, pipelines', handles: ['nsh', 'sh'] }),
  A('browser', 'Browser', { category: 'internet', desc: 'Tabs, bookmarks, history; full Chromium with a browser server', permissions: ['network'], handles: ['html', 'htm', 'url'] }),
  A('textedit', 'Text', { category: 'productivity', desc: 'Text and code editor: tabs, highlighting, find and replace', handles: ['text', 'code', 'svg', 'csv', 'json', 'md'] }),
  A('notes', 'Notes', { category: 'productivity', singleInstance: true, removable: true, desc: 'Notes with folders, pinning and search' }),
  A('calculator', 'Calculator', { category: 'utilities', singleInstance: true, removable: true, desc: 'Basic, scientific and programmer modes' }),
  A('calendar', 'Calendar', { category: 'productivity', singleInstance: true, removable: true, desc: 'Events, reminders, .ics import and export', handles: ['ics'], permissions: ['notifications'] }),
  A('clock', 'Clock', { category: 'utilities', singleInstance: true, removable: true, desc: 'World clock, alarms, stopwatch, timer', permissions: ['notifications'] }),
  A('photos', 'Preview', { category: 'media', desc: 'Images and PDF: zoom, rotate, crop, adjust, slideshow', handles: ['image', 'pdf'] }),
  A('player', 'Player', { category: 'media', singleInstance: true, desc: 'Music and video: playlist, repeat, speed', handles: ['audio', 'video'] }),
  A('archiver', 'Archiver', { category: 'utilities', desc: 'ZIP, TAR and GZip: browse, extract, create', handles: ['archive'] }),
  A('screenshot', 'Screenshot', { category: 'utilities', singleInstance: true, removable: true, desc: 'Capture the screen, a window or an area, with a timer and markup', permissions: ['camera'] }),
  A('taskmgr', 'Task Manager', { category: 'system', singleInstance: true, desc: 'Processes, services, startup items, performance' }),
  A('monitor', 'Monitor', { category: 'system', singleInstance: true, desc: 'Live charts of CPU, memory, network and storage' }),
  A('sysinfo', 'System Information', { category: 'system', singleInstance: true, desc: 'Hardware, software, browser features, report' }),
  A('appstore', 'App Store', { category: 'system', singleInstance: true, desc: 'Install, update and remove apps', permissions: ['network'] }),
  A('shield', 'Shield', { category: 'system', singleInstance: true, desc: 'Antivirus: scans, quarantine, real-time protection' }),
  A('runner', 'Runner', { category: 'developer', desc: 'Web apps, JavaScript, Python and DOS programs in a sandbox', handles: ['dos', 'js', 'py'] }),
  A('controlcenter', 'Control Center', { category: 'system', singleInstance: true, desc: 'Quick toggles, brightness, sound' }),
  A('help', 'Help', { category: 'system', singleInstance: true, desc: 'Guide to Nimbus and every command' }),
];

// Settings panes: shared by the Settings app, Spotlight and the "settings" terminal command.
const P = (id, name, icon, color, keywords) => ({ id, name, icon, color, keywords });
export const SETTINGS_PANES = [
  P('accounts', 'Accounts', 'user', '#8e8e93', 'user password avatar login guest administrator role'),
  P('network', 'Network & Internet', 'wifi', '#0a84ff', 'wi-fi airplane mode proxy dns firewall hosts speed'),
  P('bluetooth', 'Bluetooth & Devices', 'bluetooth', '#0a84ff', 'devices gamepad printer mouse keyboard usb midi'),
  P('notifications', 'Notifications', 'bell', '#ff453a', 'do not disturb focus banners'),
  P('sound', 'Sound', 'volume-2', '#ff375f', 'volume balance alerts output microphone'),
  P('focus', 'Focus', 'moon', '#5e5ce6', 'do not disturb schedule'),
  P('personalization', 'Appearance', 'palette', '#bf5af2', 'theme dark light accent wallpaper transparency icons'),
  P('desktop', 'Desktop & Dock', 'layout-panel-top', '#30b0c7', 'dock menu bar icons hot corners'),
  P('multitasking', 'Windows & Multitasking', 'app-window', '#30b0c7', 'snap tiling desktops mission control session'),
  P('display', 'Display', 'monitor', '#0a84ff', 'scale brightness night shift night mode resolution fps'),
  P('accessibility', 'Accessibility', 'accessibility', '#0a84ff', 'contrast text cursor motion speech filters color blindness'),
  P('privacy', 'Privacy & Security', 'hand', '#0a84ff', 'permissions camera microphone lock shield antivirus history'),
  P('power', 'Power & Battery', 'battery-full', '#30d158', 'power saving sleep lock screen battery'),
  P('apps', 'Apps', 'layout-grid', '#ff9f0a', 'default startup remove associations file types'),
  P('datetime', 'Date & Time', 'clock', '#8e8e93', 'time zone format 24-hour seconds world clock'),
  P('keyboard', 'Keyboard & Mouse', 'keyboard', '#8e8e93', 'keyboard shortcuts hotkeys double-click scrolling left-handed'),
  P('storage', 'Storage', 'hard-drive', '#8e8e93', 'space disk quota cleanup'),
  P('system', 'System', 'cpu', '#8e8e93', 'computer name about log export reset backup'),
  P('updates', 'Updates', 'refresh-cw', '#8e8e93', 'version automatic check'),
  P('advanced', 'Advanced', 'wrench', '#8e8e93', 'developer log debug flags reset'),
];
