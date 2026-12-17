// Quick Look: a fast preview of files (images, video, audio, PDF, text and code, folders) without opening an app.
// Space or Esc closes it; ← → move through the list it was opened with.
import { sys } from '../core/sys.js';
import { h, svgSym } from '../ui/dom.js';
import { fileIcon } from '../ui/icons.js';
import { humanSize, countWord } from '../core/util.js';
import { kindOf, isTextual } from '../filetypes.js';

let open = null;
export function quickLook(entries, index = 0, { onIndex } = {}) {
  if (open) { open.close(); return; }
  let i = index, url = null;
  const body = h('div', { class: 'ql-body' });
  const title = h('div', { class: 'ql-title ellipsis' });
  const el = h('div', { class: 'ql', role: 'dialog', 'aria-label': 'Быстрый просмотр' },
    h('div', { class: 'ql-bar drag-region' },
      h('button', { class: 'tb', 'aria-label': 'Закрыть', html: svgSym('x'), onclick: () => close() }),
      title,
      entries.length > 1 ? h('span', { class: 'xs muted num' }) : null,
      h('button', { class: 'btn sm', onclick: () => { const e = entries[i]; close(); sys.apps.open(e.path).catch((x) => sys.shell.toastError(x)); } }, 'Открыть')),
    body);
  const counter = el.querySelector('.ql-bar .num');
  const show = async () => {
    const e = entries[i];
    if (url) { URL.revokeObjectURL(url); url = null; }
    title.textContent = e.name;
    if (counter) counter.textContent = `${i + 1} из ${entries.length}`;
    onIndex?.(i);
    body.replaceChildren(h('div', { class: 'spinner' }));
    const k = e.type === 'dir' ? 'dir' : kindOf(e.name);
    try {
      if (k === 'dir') {
        const n = await sys.fs.list(e.path).then((l) => l.length).catch(() => null);
        body.replaceChildren(h('div', { class: 'ql-file' }, h('div', { class: 'ql-icon', html: fileIcon(e) }), h('b', {}, e.name), h('span', { class: 'muted' }, n == null ? 'Папка' : 'Папка · ' + countWord(n, 'объект', 'объекта', 'объектов'))));
        return;
      }
      if (e.size > 60e6 && k !== 'video' && k !== 'audio') throw new Error('Файл слишком большой для быстрого просмотра');
      const blob = await sys.fs.read(e.path);
      if (k === 'image') { url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: e.mime })); body.replaceChildren(h('img', { src: url, alt: e.name })); }
      else if (k === 'video' || k === 'audio') {
        url = URL.createObjectURL(blob);
        const m = h(k, { src: url, controls: true, autoplay: true, playsinline: true });
        sys.sound.attach(m, false);
        body.replaceChildren(k === 'audio' ? h('div', { class: 'ql-file' }, h('div', { class: 'ql-icon', html: fileIcon(e) }), h('b', {}, e.name), m) : m);
      } else if (k === 'pdf') { url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })); body.replaceChildren(h('iframe', { src: url, title: e.name })); }
      else if (isTextual(e.name) || blob.size < 200000 && !/[\0-\x08\x0e-\x1f]/.test(await blob.slice(0, 2000).text())) {
        const text = await blob.slice(0, 300000).text();
        body.replaceChildren(h('pre', { class: 'ql-text' }, text + (blob.size > 300000 ? '\n…' : '')));
      } else body.replaceChildren(h('div', { class: 'ql-file' }, h('div', { class: 'ql-icon', html: fileIcon(e) }), h('b', {}, e.name), h('span', { class: 'muted' }, `${e.kindName} · ${humanSize(e.size)}`)));
    } catch (x) {
      body.replaceChildren(h('div', { class: 'ql-file' }, h('div', { class: 'ql-icon', html: fileIcon(e) }), h('b', {}, e.name), h('span', { class: 'muted' }, x.message)));
    }
  };
  const key = (ev) => {
    if (ev.target.closest?.('input, textarea')) return;
    if (ev.key === ' ' || ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); }
    else if ((ev.key === 'ArrowRight' || ev.key === 'ArrowDown') && i < entries.length - 1) { ev.preventDefault(); ev.stopPropagation(); i++; show(); }
    else if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') && i > 0) { ev.preventDefault(); ev.stopPropagation(); i--; show(); }
  };
  const close = () => { el.remove(); if (url) URL.revokeObjectURL(url); removeEventListener('keydown', key, true); open = null; };
  addEventListener('keydown', key, true);
  el.addEventListener('pointerdown', (ev) => { if (ev.target === el) close(); });
  document.getElementById('os').append(el);
  open = { close };
  show();
  return open;
}
export const quickLookOpen = () => !!open;
