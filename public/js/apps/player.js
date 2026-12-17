// Media Player: music and video from your folders with a queue, shuffle and repeat, playback speed,
// cover art and tags read from MP3 files, subtitles (.vtt next to the video), picture-in-picture and the
// system media controls (lock screen and Control Centre on iPad) through the Media Session API.
import { sys } from '../core/sys.js';
import { h, svgSym, fill, sym } from '../ui/dom.js';
import { contextMenu, sliderEl, searchField } from '../ui/components.js';
import { openFile } from '../ui/filedialog.js';
import { kindOf } from '../filetypes.js';
import { basename, dirname, ext, stem } from '../core/util.js';
import { IS_MAC } from '../core/shortcuts.js';
import { DISPLAY } from '../core/vfs.js';

const folderOf = (p) => { const n = basename(dirname(p)); return DISPLAY[n] || n; };

const isMedia = (n) => ['audio', 'video'].includes(kindOf(n));
const fmt = (s) => (!Number.isFinite(s) ? '--:--' : `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(Math.floor(s / 3600) ? 2 : 1, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
// iOS ignores element.volume: the hardware buttons are the only volume control there.
const canSetVolume = (() => { try { const a = document.createElement('audio'); a.volume = 0.5; return a.volume === 0.5; } catch { return false; } })();

// Minimal ID3v2 reader: title, artist, album and cover picture.
export function readID3(buf) {
  const b = new Uint8Array(buf);
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return {};
  const ver = b[3], size = ((b[6] & 127) << 21) | ((b[7] & 127) << 14) | ((b[8] & 127) << 7) | (b[9] & 127);
  const out = {};
  let p = 10;
  const dec = (bytes, enc) => { try { return new TextDecoder(enc === 1 ? 'utf-16' : enc === 2 ? 'utf-16be' : enc === 3 ? 'utf-8' : 'windows-1251').decode(bytes).replace(/\0+$/, '').replace(/^\uFEFF/, ''); } catch { return ''; } };
  while (p + 10 < Math.min(b.length, size + 10)) {
    const id = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const len = ver === 4 ? ((b[p + 4] & 127) << 21) | ((b[p + 5] & 127) << 14) | ((b[p + 6] & 127) << 7) | (b[p + 7] & 127) : (b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7];
    const data = b.subarray(p + 10, p + 10 + len);
    if (id === 'TIT2') out.title = dec(data.subarray(1), data[0]);
    else if (id === 'TPE1') out.artist = dec(data.subarray(1), data[0]);
    else if (id === 'TALB') out.album = dec(data.subarray(1), data[0]);
    else if (id === 'APIC' && !out.cover) {
      let q = 1; while (q < data.length && data[q]) q++; const mime = dec(data.subarray(1, q), 0) || 'image/jpeg'; q += 2;
      const enc = data[0];
      if (enc === 1 || enc === 2) { while (q + 1 < data.length && (data[q] || data[q + 1])) q += 2; q += 2; } else { while (q < data.length && data[q]) q++; q++; }
      out.cover = new Blob([data.subarray(q)], { type: mime.includes('/') ? mime : 'image/' + mime.toLowerCase() });
    }
    p += 10 + len;
  }
  return out;
}

class Player {
  constructor(ctx) {
    this.ctx = ctx;
    this.queue = []; this.i = -1; this.shuffle = false; this.repeat = 'off'; this.urls = [];
    this.win = ctx.openWindow({ title: 'Плеер', width: 860, height: 560, minWidth: 340, minHeight: 300, chrome: 'unified' });
    this.win.menus = () => this.menus();
    this.media = h('video', { class: 'pl-video', playsinline: true, preload: 'metadata' });
    this.build();
    this.bindMedia();
    this.win.onClose.push(() => { this.media.pause(); this.media.removeAttribute('src'); this.media.load(); this.urls.forEach((u) => URL.revokeObjectURL(u)); if ('mediaSession' in navigator) navigator.mediaSession.metadata = null; });
    this.load().then(() => ctx.args?.path && this.openPath(ctx.args.path));
  }
  build() {
    const tb = (icon, label, fn, cls) => h('button', { class: ['tb', cls], 'aria-label': label, 'data-tip': label, html: svgSym(icon), onclick: fn });
    this.search = searchField('Поиск', (q) => { this.q = q.trim().toLowerCase(); this.renderLib(); });
    this.tabSeg = h('div', { class: 'seg sm' }, [['audio', 'Музыка'], ['video', 'Видео'], ['queue', 'Очередь']].map(([v, l]) => h('button', { dataset: { v }, onclick: () => { this.tab = v; this.renderLib(); } }, l)));
    this.win.toolbar.append(this.tabSeg, h('span', { class: 'grow' }), this.search, tb('folder-open', 'Открыть файл', () => this.pick()));
    this.lib = h('div', { class: 'pl-lib' });
    this.stage = h('div', { class: 'pl-stage' }, this.media, h('div', { class: 'pl-cover' }));
    this.title = h('div', { class: 'pl-title ellipsis' }, 'Ничего не играет');
    this.sub = h('div', { class: 'pl-sub small muted ellipsis' });
    this.cur = h('span', { class: 'xs muted num' }, '0:00'); this.dur = h('span', { class: 'xs muted num' }, '--:--');
    this.seek = h('input', { type: 'range', class: 'slider pl-seek', min: 0, max: 1000, value: 0, 'aria-label': 'Позиция' });
    this.playBtn = h('button', { class: 'pl-play', 'aria-label': 'Воспроизвести', html: svgSym('play'), onclick: () => this.toggle() });
    this.shBtn = tb('shuffle', 'Перемешать', () => { this.shuffle = !this.shuffle; this.paintModes(); });
    this.rpBtn = tb('repeat', 'Повтор', () => { this.repeat = { off: 'all', all: 'one', one: 'off' }[this.repeat]; this.media.loop = this.repeat === 'one'; this.paintModes(); });
    this.speed = h('button', { class: 'tb pl-speed num', 'data-tip': 'Скорость', onclick: (e) => contextMenu(e, [0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => ({ label: `${r}×`, checked: this.media.playbackRate === r, action: () => { this.media.playbackRate = r; this.speed.textContent = r + '×'; } }))) }, '1×');
    this.vol = canSetVolume ? sliderEl({ min: 0, max: 100, value: 100, iconL: 'volume-1', onInput: (v) => { this.media.volume = v / 100; this.media.muted = false; } }) : null;
    this.pipBtn = document.pictureInPictureEnabled || this.media.webkitSupportsPresentationMode ? tb('picture-in-picture-2', 'Картинка в картинке', () => this.pip()) : null;
    this.fsBtn = tb('maximize', 'Во весь экран', () => this.fullscreen());
    const bar = h('div', { class: 'pl-bar' },
      h('div', { class: 'pl-now' }, h('div', { class: 'pl-art' }), h('div', { class: 'pl-meta' }, this.title, this.sub)),
      h('div', { class: 'pl-center' }, h('div', { class: 'row-flex pl-ctl' }, this.shBtn, tb('skip-back', 'Предыдущий', () => this.prev()), this.playBtn, tb('skip-forward', 'Следующий', () => this.next()), this.rpBtn),
        h('div', { class: 'row-flex pl-time' }, this.cur, this.seek, this.dur)),
      h('div', { class: 'pl-right' }, this.speed, this.vol, this.pipBtn, this.fsBtn));
    this.root = h('div', { class: 'pl', tabindex: -1 }, h('div', { class: 'pl-main' }, this.lib, this.stage), bar);
    this.win.body.append(this.root);
    this.root.addEventListener('keydown', (e) => this.key(e));
    this.seek.addEventListener('input', () => { if (Number.isFinite(this.media.duration)) this.media.currentTime = this.seek.value / 1000 * this.media.duration; });
    this.win.onResize.push(() => this.root.classList.toggle('narrow', this.win.w < 640));
    this.root.classList.toggle('narrow', this.win.w < 640);
  }
  bindMedia() {
    const m = this.media;
    m.addEventListener('timeupdate', () => { this.cur.textContent = fmt(m.currentTime); if (Number.isFinite(m.duration)) { this.seek.value = String(m.currentTime / m.duration * 1000); this.seek.style.setProperty('--p', (m.currentTime / m.duration * 100) + '%'); } this.positionState(); });
    m.addEventListener('loadedmetadata', () => { this.dur.textContent = fmt(m.duration); this.root.classList.toggle('has-video', !!m.videoWidth); });
    m.addEventListener('play', () => { this.playBtn.innerHTML = svgSym('pause'); this.playBtn.setAttribute('aria-label', 'Пауза'); this.renderLib(); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'; });
    m.addEventListener('pause', () => { this.playBtn.innerHTML = svgSym('play'); this.playBtn.setAttribute('aria-label', 'Воспроизвести'); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'; });
    m.addEventListener('ended', () => { if (this.repeat !== 'one') this.next(true); });
    m.addEventListener('error', () => { if (!m.getAttribute('src')) return; this.sub.textContent = 'Этот формат не воспроизводится в браузере'; sys.shell?.toastError?.(new Error(`«${this.queue[this.i]?.name}»: формат не поддерживается этим браузером. Safari играет MP3, AAC/M4A, WAV, FLAC, MP4 (H.264/HEVC) и MOV; не играет OGG/WebM-видео и AVI/MKV.`)); });
    if ('mediaSession' in navigator) {
      const ms = navigator.mediaSession, set = (a, f) => { try { ms.setActionHandler(a, f); } catch {} };
      set('play', () => m.play()); set('pause', () => m.pause()); set('previoustrack', () => this.prev()); set('nexttrack', () => this.next());
      set('seekto', (d) => { m.currentTime = d.seekTime; }); set('seekbackward', () => { m.currentTime -= 10; }); set('seekforward', () => { m.currentTime += 10; });
    }
  }
  positionState() { try { if (Number.isFinite(this.media.duration)) navigator.mediaSession?.setPositionState?.({ duration: this.media.duration, position: Math.min(this.media.currentTime, this.media.duration), playbackRate: this.media.playbackRate }); } catch {} }
  async load() {
    const home = sys.fs.home();
    const list = [];
    for (const d of ['Music', 'Movies', 'Downloads', 'Desktop', 'Documents']) for (const e of await sys.fs.walk(`${home}/${d}`).catch(() => [])) if (e.type === 'file' && isMedia(e.name)) list.push(e);
    this.all = list.map((e) => ({ path: e.path, name: e.name, kind: kindOf(e.name), title: stem(e.name), folder: folderOf(e.path), mtime: e.mtime }));
    this.tab = this.tab || (this.all.some((x) => x.kind === 'audio') || !this.all.length ? 'audio' : 'video');
    this.renderLib();
  }
  renderLib() {
    for (const b of this.tabSeg.children) b.classList.toggle('on', b.dataset.v === this.tab);
    const q = this.q || '';
    const items = (this.tab === 'queue' ? this.queue : this.all.filter((x) => x.kind === this.tab)).filter((x) => !q || (x.title + ' ' + (x.artist || '') + ' ' + x.name).toLowerCase().includes(q));
    const playing = this.queue[this.i]?.path;
    fill(this.lib, items.length ? h('div', { class: 'pl-list' }, items.map((x, k) => h('button', { class: ['pl-row', x.path === playing && 'on'], ondblclick: () => this.playList(items, k), onclick: (e) => { if (e.pointerType !== 'mouse' || this.root.classList.contains('narrow')) this.playList(items, k); },
      oncontextmenu: (e) => contextMenu(e, [{ label: 'Воспроизвести', action: () => this.playList(items, k) }, { label: 'Играть следующим', action: () => { this.queue.splice(this.i + 1, 0, x); if (this.i < 0) this.playList([x], 0); } }, { label: 'В конец очереди', action: () => { this.queue.push(x); if (this.i < 0) this.playAt(0); } }, { divider: true }, { label: 'Показать в Finder', action: () => sys.apps.open(dirname(x.path)) }]) },
      h('span', { class: 'pl-ri' }, x.path === playing && !this.media.paused ? sym('audio-lines') : sym(x.kind === 'video' ? 'film' : 'music')),
      h('span', { class: 'grow ellipsis' }, x.title), h('span', { class: 'small muted ellipsis pl-rs' }, x.artist || x.folder)))) :
      h('div', { class: 'empty' }, sym(this.tab === 'video' ? 'film' : 'music'), this.tab === 'queue' ? 'Очередь пуста' : this.all.length ? 'Ничего не найдено' : h('span', {}, 'Положите музыку в «Музыку», а видео — в «Видео».'), this.tab !== 'queue' ? h('button', { class: 'btn', onclick: () => this.pick() }, 'Открыть файл…') : null));
  }
  async pick() { const ps = await openFile({ title: 'Открыть', accept: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'mp4', 'm4v', 'mov', 'webm'], multiple: true }); if (ps?.length) this.playList(ps.map((p) => ({ path: p, name: basename(p), kind: kindOf(p), title: stem(basename(p)), folder: folderOf(p) })), 0); }
  async openPath(path) {
    // a file opened from Finder plays with the rest of its folder queued after it
    const sib = (await sys.fs.list(dirname(path)).catch(() => [])).filter((e) => e.type === 'file' && isMedia(e.name) && kindOf(e.name) === kindOf(path)).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
    const items = sib.map((e) => ({ path: e.path, name: e.name, kind: kindOf(e.name), title: stem(e.name), folder: folderOf(e.path) }));
    const k = items.findIndex((x) => x.path === path);
    this.playList(k >= 0 ? items : [{ path, name: basename(path), kind: kindOf(path), title: stem(basename(path)), folder: folderOf(path) }], Math.max(0, k));
  }
  playList(items, k) { this.queue = [...items]; this.order = null; this.playAt(k); }
  async playAt(k) {
    const x = this.queue[k]; if (!x) return;
    this.i = k;
    const blob = await sys.fs.read(x.path).catch((e) => { sys.shell?.toastError?.(e); return null; });
    if (!blob) return;
    this.urls.forEach((u) => URL.revokeObjectURL(u)); this.urls = [];
    const url = URL.createObjectURL(blob); this.urls.push(url);
    const m = this.media;
    [...m.querySelectorAll('track')].forEach((t) => t.remove());
    m.src = url; m.loop = this.repeat === 'one';
    if (x.kind === 'video') {
      const vtt = `${dirname(x.path)}/${stem(x.name)}.vtt`;
      if (await sys.fs.exists(vtt)) { const u = URL.createObjectURL(await sys.fs.read(vtt)); this.urls.push(u); m.append(h('track', { kind: 'subtitles', src: u, srclang: 'ru', label: 'Субтитры', default: true })); }
    }
    let tags = {};
    if (ext(x.name) === 'mp3') tags = readID3(await blob.slice(0, 2 * 1048576).arrayBuffer());
    Object.assign(x, { title: tags.title || x.title, artist: tags.artist || x.artist, album: tags.album || x.album });
    const art = tags.cover ? URL.createObjectURL(tags.cover) : null; if (art) this.urls.push(art);
    this.title.textContent = x.title; this.sub.textContent = [x.artist, x.album].filter(Boolean).join(' — ') || x.folder;
    this.root.querySelector('.pl-art').style.backgroundImage = art ? `url("${art}")` : '';
    this.root.querySelector('.pl-cover').style.backgroundImage = art ? `url("${art}")` : '';
    this.root.classList.toggle('has-art', !!art);
    this.root.classList.toggle('is-video', x.kind === 'video');
    this.win.setTitle(x.title);
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: x.title, artist: x.artist || '', album: x.album || x.folder || '', artwork: art ? [{ src: art, sizes: '512x512', type: tags.cover.type }] : [] });
    m.play().catch(() => {});
    this.renderLib();
  }
  toggle() { if (!this.media.getAttribute('src')) { const list = this.all.filter((x) => x.kind === (this.tab === 'video' ? 'video' : 'audio')); if (list.length) this.playList(list, 0); return; } this.media.paused ? this.media.play().catch(() => {}) : this.media.pause(); }
  nextIndex(dir) {
    if (this.shuffle && this.queue.length > 1) { let k; do k = Math.floor(Math.random() * this.queue.length); while (k === this.i); return k; }
    const k = this.i + dir;
    if (k >= this.queue.length) return this.repeat === 'all' ? 0 : -1;
    if (k < 0) return this.repeat === 'all' ? this.queue.length - 1 : 0;
    return k;
  }
  next(auto = false) { const k = this.nextIndex(1); if (k < 0) { if (auto) { this.media.currentTime = 0; this.media.pause(); } return; } this.playAt(k); }
  prev() { if (this.media.currentTime > 3) { this.media.currentTime = 0; return; } const k = this.nextIndex(-1); if (k >= 0) this.playAt(k); }
  paintModes() { this.shBtn.classList.toggle('on', this.shuffle); this.rpBtn.classList.toggle('on', this.repeat !== 'off'); this.rpBtn.innerHTML = svgSym(this.repeat === 'one' ? 'repeat-1' : 'repeat'); }
  async pip() { try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else if (this.media.requestPictureInPicture) await this.media.requestPictureInPicture(); else this.media.webkitSetPresentationMode?.('picture-in-picture'); } catch (e) { sys.shell?.toastError?.(new Error('Картинка в картинке доступна только для видео во время воспроизведения')); } }
  fullscreen() { const m = this.media; if (m.webkitEnterFullscreen && !m.requestFullscreen) return m.webkitEnterFullscreen(); (this.stage.requestFullscreen || this.stage.webkitRequestFullscreen)?.call(this.stage)?.catch?.(() => m.webkitEnterFullscreen?.()); }
  key(e) {
    if (e.target.closest('input:not([type=range])')) return;
    const mod = IS_MAC ? e.metaKey : e.ctrlKey, m = this.media;
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); this.toggle(); }
    else if (e.key === 'ArrowRight' && mod) { e.preventDefault(); this.next(); }
    else if (e.key === 'ArrowLeft' && mod) { e.preventDefault(); this.prev(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); m.currentTime = Math.min(m.duration || 0, m.currentTime + 5); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); m.currentTime = Math.max(0, m.currentTime - 5); }
    else if (e.key === 'f' || e.key === 'а') this.fullscreen();
    else if (e.key === 'm' || e.key === 'ь') m.muted = !m.muted;
  }
  menus() {
    return [{ label: 'Управление', items: [
      { label: this.media.paused ? 'Воспроизвести' : 'Пауза', shortcut: 'Space', action: () => this.toggle() },
      { label: 'Следующий', shortcut: 'Mod+→', action: () => this.next() }, { label: 'Предыдущий', shortcut: 'Mod+←', action: () => this.prev() },
      { divider: true }, { label: 'Перемешать', checked: this.shuffle, action: () => { this.shuffle = !this.shuffle; this.paintModes(); } },
      { label: 'Повтор', items: [['off', 'Выкл.'], ['all', 'Всю очередь'], ['one', 'Один трек']].map(([v, l]) => ({ label: l, checked: this.repeat === v, action: () => { this.repeat = v; this.media.loop = v === 'one'; this.paintModes(); } })) },
      { divider: true }, { label: 'Открыть файл…', action: () => this.pick() }] }];
  }
}

export default {
  window: {},
  async main(ctx) { ctx.player = new Player(ctx); },
  onArgs(ctx, args) { if (args?.path) ctx.player?.openPath(args.path); },
};
