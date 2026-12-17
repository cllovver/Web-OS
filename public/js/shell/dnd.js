// Pointer-based drag and drop for files (works with mouse, pen and touch): onto folders, the Dock, the Trash
// and between windows. Targets mark themselves with data-drop-dir, data-drop-app or data-drop="trash".
import { sys } from '../core/sys.js';
import { h, pt } from '../ui/dom.js';
import { fileIcon } from '../ui/icons.js';
import { dirname, basename, join, isInside } from '../core/util.js';

export function swallowClick() {
  const eat = (x) => { x.stopPropagation(); x.preventDefault(); };
  addEventListener('click', eat, { capture: true, once: true });
  setTimeout(() => removeEventListener('click', eat, true), 300);
}

export function dragFiles(e, entries, { onMove, onDrop, threshold } = {}) {
  const p0 = pt(e);
  const th = threshold ?? sys.settings.get('input.dragThreshold');
  let ghost = null, target = null, started = false;
  const paths = entries.map((x) => x.path);
  return new Promise((resolve) => {
    const move = (ev) => {
      const p = pt(ev);
      if (!started && Math.hypot(p.x - p0.x, p.y - p0.y) < th) return;
      if (!started) {
        started = true;
        ghost = h('div', { class: 'drag-ghost' }, h('div', { class: 'dg-ico', html: fileIcon(entries[0]) }), entries.length > 1 ? h('span', { class: 'dg-count' }, entries.length) : null);
        document.body.append(ghost);
        document.body.classList.add('file-dragging');
      }
      ghost.style.left = p.x + 'px'; ghost.style.top = p.y + 'px';
      const t = document.elementsFromPoint(ev.clientX, ev.clientY).find((x) => x !== ghost && !ghost.contains(x) && !x.closest?.('.dragging')
        && (x.dataset?.dropDir || x.dataset?.dropApp || x.dataset?.drop) && !(x.dataset.dropDir && paths.some((pp) => isInside(x.dataset.dropDir, pp)))) || null;
      if (t !== target) { target?.classList.remove('drop'); target = t; target?.classList.add('drop'); }
      ghost.classList.toggle('copy', ev.altKey || (t?.dataset.dropDir && paths.some((pp) => sys.fs.mountOf(pp) !== sys.fs.mountOf(t.dataset.dropDir))));
      onMove?.(ev, target);
    };
    const up = async (ev) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      document.body.classList.remove('file-dragging');
      ghost?.remove(); target?.classList.remove('drop');
      if (!started) return resolve(false);
      // swallow the click that follows a drag
      swallowClick();
      if (onDrop && (await onDrop(ev, target)) === true) return resolve(true);
      if (target) await dropOn(target, paths, ev.altKey).catch((err) => sys.shell.toastError(err));
      resolve(true);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  });
}

export async function dropOn(target, paths, copy) {
  if (target.dataset.drop === 'trash') { for (const p of paths) await sys.fs.trash(p); sys.sound.play('trash'); return; }
  if (target.dataset.dropApp) { for (const p of paths) await sys.apps.open(p, { with: target.dataset.dropApp }); return; }
  const dir = target.dataset.dropDir;
  if (!dir) return;
  for (const p of paths) {
    if (dirname(p) === dir) continue;
    const cross = sys.fs.mountOf(p) !== sys.fs.mountOf(dir);
    const to = await sys.fs.freeName(dir, basename(p));
    if (copy || cross) await sys.fs.copy(p, to); else await sys.fs.move(p, to);
  }
}

// Files dragged in from the device (Finder on Mac, Files on iPad, Explorer) → upload into dir.
export function acceptExternal(el, getDir) {
  el.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); el.classList.add('ext-drop'); } });
  el.addEventListener('dragleave', (e) => { if (e.target === el) el.classList.remove('ext-drop'); });
  el.addEventListener('drop', async (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault(); e.stopPropagation();
    el.classList.remove('ext-drop');
    await importFiles([...e.dataTransfer.files], getDir(e));
  });
}
export async function importFiles(files, dir) {
  let ok = 0;
  for (const f of files) {
    try { await sys.fs.write(await sys.fs.freeName(dir, f.name), f); ok++; }
    catch (err) { sys.shell.toastError(err, f.name); }
  }
  if (ok) sys.notify.post({ app: 'finder', title: 'Файлы добавлены', body: `${ok} → ${dir.replace(sys.fs.home(), '~')}`, icon: 'download', transient: true, sound: false });
  return ok;
}
export function pickFiles({ multiple = true, accept = '' } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', multiple, accept, style: { display: 'none' } });
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}
