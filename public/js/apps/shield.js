// Nimbus Shield: antivirus dashboard, quarantine and security log.
import { api } from '../api.js';
import { h, notify, confirmBox, emit, fmtDate } from '../ui.js';
import { APP_ICONS } from '../icons.js';
import { ENGINE_VERSION } from '../scanner.js';
import { basename } from '../filetypes.js';

const EVENTS = {
  'login-ok': 'Успешный вход', 'login-failed': 'Неверный пароль', 'global-lock': 'Глобальная блокировка входа (атака?)',
  'password-changed': 'Пароль изменён', 'password-change-denied': 'Попытка смены пароля отклонена', 'logout-all': 'Выход на всех устройствах',
  'virus-blocked': 'Заблокирован вирус при загрузке', 'virus-quarantined': 'Вирус отправлен в карантин', 'quarantine-restore': 'Файл восстановлен из карантина',
};

export default {
  id: 'shield', name: 'Shield', icon: APP_ICONS.shield, width: 640, height: 600, single: true,
  async launch(win, args) {
    const pane = h('div', { class: 'pane' });
    win.body.append(pane);
    let last = JSON.parse(localStorage.getItem('nimbus.shield.last') || 'null');
    let busy = false;

    async function render(report) {
      const q = await api.fs.quarantine().catch(() => []);
      const log = await api.securityLog().catch(() => []);
      const fails24 = log.filter((l) => l.event === 'login-failed' && Date.now() - Date.parse(l.t) < 86400e3).length;
      const ok = !q.length && !(report?.suspicious?.length);
      pane.replaceChildren(
        h('div', { class: 'shield-hero' }, h('div', { class: 'big', html: APP_ICONS.shield }), h('div', {},
          h('h2', {}, busy ? 'Проверка…' : ok ? 'Устройство защищено' : 'Требуется внимание'),
          h('p', {}, `Движок ${ENGINE_VERSION} · проверка при каждой загрузке и запуске · ${last ? 'последняя полная проверка ' + fmtDate(last.date) : 'полная проверка ещё не выполнялась'}`))),
        busy ? h('div', { class: 'progress', style: { marginBottom: '18px' } }, h('i')) : null,
        h('div', { class: 'group' },
          h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Полная проверка'), h('small', {}, 'Все файлы в облаке. Опасные уходят в карантин.')),
            h('button', { class: 'btn primary', disabled: busy, onclick: fullScan }, 'Проверить')),
          h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Защита в реальном времени'), h('small', {}, 'Сигнатуры, маскировка программ, двойные расширения, макросы, zip-бомбы, фишинг, вредоносные скрипты, майнеры'))),
          api.mode === 'server' ? h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Защита входа'), h('small', {}, `Блокировка после 5 ошибок, глобальная блокировка при атаке. Неудачных входов за сутки: ${fails24}`))) : null),
        report ? h('div', { class: 'group' },
          h('div', { class: 'row' }, h('label', {}, `Проверено файлов: ${report.scanned}`), h('span', { class: 'tag ' + (report.malicious.length ? 'malicious' : report.suspicious.length ? 'suspicious' : 'clean') }, report.malicious.length ? `угроз: ${report.malicious.length}` : report.suspicious.length ? `подозрительных: ${report.suspicious.length}` : 'чисто')),
          ...report.suspicious.map((s) => h('div', { class: 'threat' }, h('b', {}, s.path), h('small', {}, s.threats.map((t) => `${t.name} — ${t.detail}`).join('; '))))) : null,
        h('h3', {}, `Карантин (${q.length})`),
        h('div', { class: 'group' }, q.length ? q.map((item) => h('div', { class: 'threat' },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('b', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' } }, item.name), h('span', { class: 'tag malicious' }, 'угроза')),
          h('small', {}, `${item.path} · ${fmtDate(item.date)}\n`), h('small', {}, item.threats.map((t) => t.name).join(', ')),
          h('div', { style: { display: 'flex', gap: '6px', marginTop: '6px' } },
            h('button', { class: 'btn', onclick: async () => { if (await confirmBox('Восстановить файл?', 'Shield считает его опасным. Восстанавливай, только если уверен.', 'Восстановить', true)) { await api.fs.restore(item.id); emit('fs-change', {}); render(report); } } }, 'Восстановить'),
            h('button', { class: 'btn danger', onclick: async () => { await api.fs.purge(item.id); render(report); } }, 'Удалить')))) : h('div', { class: 'row' }, h('small', {}, 'Пусто'))),
        api.mode === 'server' ? h('h3', {}, 'Журнал безопасности') : null,
        api.mode === 'server' ? h('div', { class: 'group' }, h('div', { class: 'log' }, log.length ? log.slice(0, 100).map((l) => h('div', {}, `${new Date(l.t).toLocaleString('ru-RU')}  ${EVENTS[l.event] || l.event}  ${l.ip !== '-' ? l.ip : ''} ${l.extra || ''}`)) : 'Пусто')) : null,
      );
    }
    async function fullScan() {
      busy = true; render();
      try {
        const report = await api.fs.scanAll();
        last = { date: Date.now(), scanned: report.scanned };
        localStorage.setItem('nimbus.shield.last', JSON.stringify(last));
        busy = false;
        if (report.malicious.length) { notify('Shield', `Найдено угроз: ${report.malicious.length}. Перемещены в карантин.`, { icon: APP_ICONS.shield }); emit('fs-change', {}); }
        render(report);
      } catch (e) { busy = false; notify('Shield', e.message); render(); }
    }
    async function scanOne(p) {
      const r = await api.fs.scanFile(p).catch((e) => ({ verdict: 'error', threats: [{ name: e.message, detail: '' }] }));
      notify(`Shield: ${basename(p)}`, r.verdict === 'clean' ? 'Угроз не найдено' : r.threats.map((t) => t.name).join(', '), { icon: APP_ICONS.shield, timeout: 7000 });
    }
    this.onArgs = (_w, a) => { if (a.scanPath) scanOne(a.scanPath); };
    await render();
    if (args.scanPath) scanOne(args.scanPath);
  },
};
