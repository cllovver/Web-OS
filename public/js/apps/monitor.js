// System Monitor: a small always-current window with the load graphs and the busiest processes.
import { sys } from '../core/sys.js';
import { h, fill } from '../ui/dom.js';
import { appIcon } from '../ui/icons.js';
import { perfView } from './taskmgr.js';

export default {
  window: {},
  async main(ctx) {
    const win = ctx.openWindow({ title: 'Монитор системы', width: 420, height: 560, minWidth: 300, minHeight: 320 });
    const perf = perfView({ compact: true });
    const top = h('div', { class: 'tm-top' });
    win.toolbar.append(h('span', { class: 'grow' }), h('button', { class: 'btn sm', onclick: () => sys.apps.launch('taskmgr') }, 'Диспетчер задач'));
    win.body.append(h('div', { class: 'tm-scroll' }, perf, h('div', { class: 'side-sec' }, 'Самые активные'), top));
    const draw = () => {
      perf.draw();
      const list = sys.proc.list().filter((p) => p.state !== 'zombie').sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0) || b.cpu - a.cpu).slice(0, 6);
      fill(top, list.map((p) => h('div', { class: 'tm-li sm' }, h('span', { class: 'tm-ico', html: appIcon(p.appId || 'monitor') }), h('span', { class: 'grow ellipsis' }, p.name), h('span', { class: 'small muted num' }, `${(p.cpuPct || 0).toFixed(1).replace('.', ',')} %`))));
    };
    const off = sys.bus.on('load', draw);
    win.onClose.push(off);
    requestAnimationFrame(draw);
  },
};
