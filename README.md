# Nimbus

A personal web OS in the style of macOS. Open the site, enter your password and you land on your own desktop: windows, Dock, Finder, Spotlight, cloud files, a built-in browser, running programs and its own antivirus. Made first of all for iPad (touch, Safari, "Add to Home Screen"), but it works with a mouse and keyboard too.

## What's inside (Nimbus 2)

| | |
|---|---|
| **Workspace** | Desktop with icons and drag and drop, Dock, menu bar with clock and status, Control Center, Notification Center, Spotlight (⌘ Space), all apps (F4), multiple desktops and Mission Control, window switcher, hot corners, clipboard history, session restore. |
| **Windows** | Move, resize from any edge, minimize/maximize/full screen, edge snapping, Snap layouts (halves, thirds, quarters), 30 system keyboard shortcuts (all can be remapped). |
| **Kernel** | Processes and services (Task Manager, `ps`, `kill`, `systemctl`), users and roles, admin rights (`sudo`), app permissions, a virtual file system with mount points, system log, scheduled notifications. |
| **Apps** | Finder (tabs, 4 views, tags, operation history), Settings (20 panes, every option works), Terminal (234 commands, pipes, `.nsh` scripts), Browser, Text (code highlighting), Notes, Calculator (3 modes), Calendar (repeats, .ics), Clock (alarms, timer), Task Manager, Monitor, System Information, App Store, Archiver (ZIP/TAR/GZip), Preview (photos and PDF), Player, Screenshot with markup, Shield, Help. |
| **Ecosystem** | App Store with a catalog (`public/store`), install/update/remove, auto-update, permissions, file associations, login items. Third-party apps run in an isolated frame and talk to the system through the `nimbus.*` SDK (`man sdk`, template: `sdk new Name`). |
| **Shield** | Its own light antivirus (`public/js/scanner.js`): SHA-256 signatures, EICAR, disguised programs, double extensions and RTLO, macros, zip bombs, phishing forms, scripts in SVG, heuristics for malicious scripts. Checks every file that is saved, quick/full scan, quarantine. |
| **Sign-in and security** | Password only, lockout after several failures with a growing delay, automatic screen lock. On the server: scrypt, HttpOnly + SameSite=Strict cookie, CSRF, strict CSP, no framing, SSRF protection. |
| **Running files** | A sandbox with no access to system data: `.html`, `.js`, `.py` (Pyodide), DOS programs (js-dos). A browser can't run Windows or macOS programs, and the system says so. |

Browser limits (Wi‑Fi, Bluetooth, backlight brightness, volume on iPad, screenshots in Safari, native programs) are marked honestly in the apps themselves and in Help → "Features and Limitations", with the nearest alternative.

## Two modes

* **Server** (full version): cloud, browser, security log.
* **On device** (GitHub Pages, no server): files and settings are stored in this device's browser (IndexedDB). Turns on by itself when there is no server. On its own, the Browser app shows only sites that allow framing; to open any site inside Nimbus, connect a **browser server** (below).

## Browser server on Vercel (for Nimbus on GitHub Pages)

The browser server is a separate small server with only Chromium (`server/relay.js`, on Vercel the function `api/browser.js`). The site opens in Chromium on the server, and Nimbus shows the page as an image and passes on taps and keyboard input. So a "don't show inside other pages" rule doesn't get in the way: YouTube, search engines and social networks open. Files stay on the device: downloads come into Nimbus, Shield checks them and puts them in Downloads.

1. **Key.** In Nimbus: Browser → File → "Browser Server…", leave the Access key field empty and press Save. Nimbus creates a key and copies it.
2. **Vercel project.** In your Vercel account: Add New → Project → Import Git Repository → this repository. Keep the settings as they are: Framework Preset Other, Root Directory `./`, Build Command empty. Everything needed is in `vercel.json` (the `api/browser.js` function, up to 300 seconds per connection, Frankfurt region `fra1`).
3. **Variable.** Before pressing Deploy, open Environment Variables: name `NIMBUS_BROWSER_KEY`, value the key from step 1. Press Deploy. If the project already exists: Settings → Environment Variables, then Deployments → ⋯ → Redeploy.
4. **Check.** Open `https://<project>.vercel.app/api/browser`; it should show `{"nimbus":"browser-relay","ok":true}`.
5. **Connect.** In Nimbus: Browser → File → "Browser Server…" → address `https://<project>.vercel.app` → Save.

How it works: one Nimbus tab is one WebSocket connection, and the key is sent in the connection header (not in the address). On Vercel a connection lives no longer than 300 seconds (Hobby plan); Nimbus reconnects by itself, and the server keeps the tab for 2 more minutes after a drop, so the page usually carries on from the same place. If the reconnect lands on a new function instance, the page simply opens again. Without the key, or with a wrong one, the server lets nobody in; Chromium doesn't go to local network addresses or to the server itself.

The same browser server can run anywhere: `NIMBUS_BROWSER_KEY=... node server/relay.js` (port `PORT`, 8080 by default).

## Running the server

```bash
npm install
npm run set-password      # or the NIMBUS_PASSWORD variable on first start
npm start                 # http://localhost:8080
```

Docker (with Chromium for the browser):

```bash
docker build -t nimbus .
docker run -p 8080:8080 -v nimbus-data:/data -e NIMBUS_PASSWORD='a long passphrase' nimbus
```

Variables: `PORT`, `NIMBUS_DATA` (data folder), `NIMBUS_PASSWORD`, `NIMBUS_MAX_UPLOAD_MB` (4096 by default), `NIMBUS_IDLE_HOURS`, `NIMBUS_SESSION_DAYS`, `TRUST_PROXY=1` (if the server is behind an HTTPS proxy: needed for the Secure cookie and the right IP for lockouts), `CHROMIUM_PATH`.

Always open the system over **HTTPS** (for example through Caddy or Cloudflare), otherwise the password crosses the network in plain text.

The full server (cloud files, sign-in, browser) needs an always-running process and a disk, so it is best put on a VPS or Docker hosting (Render, Fly.io, Railway). For Nimbus on GitHub Pages, the browser server on Vercel is enough (see above).

## Tests

```bash
npm test                                   # server, antivirus, expressions, calendar
CHROMIUM_PATH=... npm run test:e2e         # the whole system in a headless browser: server, on-device mode, iPad
```
