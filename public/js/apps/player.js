import { api } from '../api.js';
import { h } from '../ui.js';
import { APP_ICONS } from '../icons.js';
import { basename, dirname, kindOf } from '../filetypes.js';

const NOTE = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 18V5l12-2v13" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';

export default {
  id: 'player', name: 'Плеер', icon: APP_ICONS.player, width: 820, height: 520,
  async launch(win, args) {
    let path = args.path;
    if (!path) { win.body.append(h('div', { class: 'empty' }, 'Открой файл через Finder или рабочий стол')); return; }
    const stage = h('div', { class: 'stage' });
    const list = h('div', { class: 'playlist' });
    win.body.append(h('div', { class: 'split' }, stage, list));
    let tracks = [];
    try { tracks = (await api.fs.list(dirname(path))).filter((e) => kindOf(e.name) === kindOf(path)).map((e) => e.path).sort(); } catch {}
    if (tracks.length < 2) list.remove();

    async function play(p) {
      path = p;
      win.setTitle(basename(p));
      const url = await api.fs.url(p);
      let media;
      if (kindOf(p) === 'video') {
        media = h('video', { src: url, controls: true, autoplay: true, playsinline: true });
        stage.replaceChildren(media);
      } else {
        media = h('audio', { src: url, controls: true, autoplay: true });
        stage.replaceChildren(h('div', { class: 'audio-card' }, h('div', { class: 'art', html: NOTE }), h('b', {}, basename(p)), media));
      }
      media.addEventListener('ended', () => { const i = tracks.indexOf(path); if (i >= 0 && i < tracks.length - 1) play(tracks[i + 1]); });
      media.addEventListener('error', () => stage.append(h('div', { class: 'empty', style: { color: '#fff' } }, 'Этот формат не поддерживается браузером')));
      list.replaceChildren(...tracks.map((t) => h('button', { class: t === p ? 'on' : '', onclick: () => play(t) }, basename(t))));
      // Lock-screen / Control Center controls on iPad
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: basename(p), artist: 'Nimbus' });
        navigator.mediaSession.setActionHandler('nexttrack', () => { const i = tracks.indexOf(path); if (i < tracks.length - 1) play(tracks[i + 1]); });
        navigator.mediaSession.setActionHandler('previoustrack', () => { const i = tracks.indexOf(path); if (i > 0) play(tracks[i - 1]); });
      }
    }
    win.onClose.push(() => stage.querySelector('video,audio')?.pause());
    await play(path);
  },
};
