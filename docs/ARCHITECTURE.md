# Nimbus 2 architecture

## 1. Review of version 1

Version 1 (≈4,200 lines) was a neat but small "desktop in a browser":

| Part | What it was | Problem | Solution in v2 |
|---|---|---|---|
| `main.js` | boot, settings, desktop, Dock, Spotlight, menus, all in one file | a monolith with no boundaries between subsystems | split into `core/` (services) and `shell/` (the shell) |
| `wm.js` | windows: drag, minimize, maximize | no snapping, desktops, Mission Control, switcher or processes | a new window manager + processes + spaces |
| `api.js` | IndexedDB storage where any listing read **every file with its contents** | slow, no permissions, no Trash with "Put Back", no operation history | a VFS with mount points, a per-folder index, permissions, Trash, a log and undo |
| Settings | 7 fields, no schema | no value checks, no scopes (system/user) | a settings engine with a schema, validation, subscriptions, export and Terminal access |
| Users | a single password | no accounts or roles | an account manager: roles, permissions, privilege elevation (sudo) |
| Terminal | ~15 commands, no pipes | a toy | an interpreter: pipes, redirections, variables, `if/for/while`, functions, scripts, hundreds of commands with `man` |
| Apps | 9, hard-coded | no install, permissions, updates or third-party programs | an app manager, App Store, an SDK for sandboxed third-party apps |
| Kept | the Shield antivirus (`scanner.js`), the program sandbox, the server (cloud, remote browser), sign-in protection | — | reused as they are |

## 2. Layers

```
┌──────────────────────── Apps (apps/*) ──────────────────────────────┐
│ Finder · Settings · Terminal · Browser · Text · Calculator · ...     │
│ third-party apps (App Store) run in an isolated iframe via the SDK   │
├──────────────────────── Shell (shell/*) ────────────────────────────┤
│ window manager · snapping · desktops · Mission Control ·             │
│ desktop · Dock · menu bar · Spotlight · Control Center ·             │
│ Notification Center · window switcher · sign-in screen               │
├──────────────────────── Kernel (core/*) ────────────────────────────┤
│ bus (events) · settings (settings engine) · theme · vfs (FS) ·       │
│ users · perms · proc (processes and services) · apps (app manager) · │
│ notify · clipboard · sound · power · net · devices · update ·        │
│ shortcuts · log (journal) · archive · sh (command interpreter)       │
├──────────────────────── Storage ────────────────────────────────────┤
│ IndexedDB (local) │ Nimbus server (cloud) │ memory (/tmp)            │
└──────────────────────────────────────────────────────────────────────┘
```

Rules:

* Subsystems talk through the `sys` object (`core/sys.js`) and the `sys.bus` event bus; apps don't touch each other's DOM.
* Any state that must survive a reload is stored through `kv` (IndexedDB) or the VFS.
* An app is a module with a manifest and a `main(ctx)` function. Modules load lazily on first launch.
* Every running app is a **process** (`pid`). A process's timers, subscriptions and windows are cleaned up on exit or `kill`.
* Permissions are checked in one place (`perms`), not in every app.

## 3. Subsystems

| Subsystem | File | Responsibility |
|---|---|---|
| Event bus | `core/bus.js` | `on/once/emit`, unsubscribe via the returned function |
| Key-value store | `core/kv.js` | IndexedDB `nimbus-sys`; in server mode settings sync through `/api/settings` |
| Log | `core/log.js` | system log (levels, sources), the `journal` command, a pane in Settings |
| Settings engine | `core/settings.js`, `core/schema.js` | key schema (type, range, options, `user`/`system` scope, "needs admin"), validation, subscriptions, export/import, reset |
| Theme engine | `core/theme.js` | applies appearance, accent, wallpaper, fonts and accessibility to CSS variables |
| File system | `core/vfs.js`, `core/fs/*` | mounts (`/` IndexedDB, `/tmp` memory, `/Applications` virtual, home on the server), `rwx` permissions, owner, tags, Trash with "Put Back", operation log and undo, change watching, search by name and content |
| Users | `core/users.js` | accounts, PBKDF2 hashes, admin/standard/guest roles, lockout after failed attempts, privilege elevation |
| Permissions | `core/perms.js` | app permissions (network, files, notifications, camera, microphone, location, clipboard), prompts, policy |
| Processes | `core/proc.js` | `spawn/kill`, tracking of timers and handler run time, services (daemons) with start/stop |
| Apps | `core/apps.js` | registry of built-in and installed apps, install/remove/update, file associations, login items, hiding built-ins |
| Notifications | `core/notify.js` | banners, history, Do Not Disturb/Focus, per-app settings, scheduled notifications |
| Clipboard | `core/clipboard.js` | text and files, clipboard history |
| Sound | `core/sound.js` | master volume, system sounds (WebAudio synthesis) |
| Power | `core/power.js` | power modes, idle, sleep, Wake Lock, battery |
| Network | `core/net.js` | status, proxy, hosts, per-app firewall, speed test |
| Devices | `core/devices.js` | cameras/microphones, gamepads, Bluetooth/HID/USB/Serial (where the browser allows) |
| Updates | `core/update.js` | checks `version.json`, changelog, installs through the Service Worker |
| Keyboard shortcuts | `core/shortcuts.js` | global table, remapping |
| Archives | `core/archive.js` | ZIP (read/write, deflate), gzip, tar |
| Interpreter | `core/sh/*` | parsing, execution, commands |

## 4. Browser platform limits (honestly)

| Wanted | What stands in the way | What was done instead |
|---|---|---|
| Screen resolution, multiple displays | a browser can't change the display mode | interface scale, density, display info; a list of displays through the Window Management API where it exists (Chrome) |
| Brightness | no access to the backlight | software dimming and Night Shift over the whole system |
| Wi-Fi, Ethernet, VPN | no access to network adapters | real network status, connection type (Chrome), latency and speed tests, proxy and hosts for Nimbus apps, a firewall for apps |
| Bluetooth | no Web Bluetooth in Safari/iPad | list and connect where the API exists; gamepads work everywhere |
| Device volume, output choice | no access to the OS mixer | a master Nimbus volume for all sounds and players, output choice through `setSinkId` (Chrome) |
| Running Windows `.exe` | needs Windows emulation | DOS programs (js-dos), web apps, JavaScript, Python (Pyodide) in a sandbox |
| Screenshots | Safari doesn't let a page capture itself | capture through `getDisplayMedia` (Chrome/Edge/Firefox on a computer); on iPad, the system screenshot + the editor |
| Battery | no Battery API in Safari | shown where it exists |
| System clock | the device time can't be changed | its own time zone and format for the whole system |
| Pointer speed and key repeat | not controlled from a browser | its own double-click, right/left hand, scroll inversion, cursor size, long-press duration |

When a pane or a button runs into such a limit, the interface shows a "Browser limitation" note with an explanation rather than a switch that does nothing.

## 5. Design system

`public/css/tokens.css` is the single source of values:

* **Typography:** the system font (`-apple-system`, SF Pro on iPad/Mac, Segoe UI/Inter elsewhere), scale 11/12/13/15/17/20/26/34, density through `--ui-scale`.
* **Spacing:** 4 px steps (`--s1`…`--s8`).
* **Radii:** 6 (fields), 8 (buttons), 12 (windows, cards), 18 (panels), 22 (Dock).
* **Materials:** `--mat-bar`, `--mat-menu`, `--mat-sidebar`, `--mat-hud`: translucency + `backdrop-filter`; with "Reduce transparency" they become solid.
* **Color:** a neutral scale for light and dark themes, 10 accents (the default is the "Nimbus" brand accent).
* **Motion:** `--ease-out`, `--ease-spring`, durations 120/200/320 ms; all of it turns off with "Reduce motion" and in Low Power mode.
* **Icons:** Lucide symbols (ISC) in `ui/symbols.js`, app icons are custom SVGs in one style.

## 6. Roadmap

1. Kernel: bus, kv, log, settings, theme, vfs, users, perms, proc, apps, notify. ✔
2. UI kit and shell: windows, snapping, desktops, Mission Control, Dock, menu bar, Spotlight, Control Center, Notification Center, sign-in. ✔
3. Finder and Terminal with the interpreter. ✔
4. Settings, every pane. ✔
5. Built-in apps. ✔
6. App Store, SDK, third-party apps, updates. ✔
7. Automated tests (modules in Node, the whole system in Chromium, iPad mode). ✔
8. English as the main interface language (v2.1). ✔

Next steps after v2: syncing users between devices through the server, sharing files by link, a bigger App Store catalog.
