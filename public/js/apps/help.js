// Help: the Nimbus user guide, every keyboard shortcut (live, with the user's own overrides) and the manual
// page of every Terminal command, generated from the same registry `man` uses, so it never goes stale.
// args.topic: a guide id, 'shortcuts', 'terminal', a command name ('cmd:grep') or an app id (opens Apps).
import { sys } from '../core/sys.js';
import { h, fill, sym } from '../ui/dom.js';
import { searchField } from '../ui/components.js';
import { markdown } from '../ui/markdown.js';
import { appIcon } from '../ui/icons.js';
import { ACTIONS, pretty } from '../core/shortcuts.js';

const GUIDE = [
  { id: 'start', title: 'Начало работы', icon: 'sparkles', md: `
Nimbus — операционная среда, которая работает в браузере: окна, файлы, приложения, Терминал, антивирус и настройки, как в настольной системе. Всё, что вы видите, работает по-настоящему, а то, что браузер сделать не позволяет, отмечено жёлтой плашкой с объяснением и ближайшей заменой.

## Основное
- **Строка меню** вверху: меню активного приложения, справа — сеть, звук, [Пункт управления](#app:controlcenter), поиск и часы. Нажмите на часы, чтобы открыть уведомления.
- **Dock** внизу: запущенные и закреплённые приложения, Загрузки и Корзина. Перетащите значок, чтобы поменять порядок, или вытащите его из Dock, чтобы открепить.
- **Spotlight** (⌘ Пробел): поиск приложений, файлов, настроек, команд и вычисления вроде \`2^10*3\`.
- **Все приложения** (F4): список всех установленных программ.

## Где хранятся файлы
Файлы и настройки сохраняются в хранилище этого браузера (IndexedDB) и остаются после перезагрузки. Если Nimbus запущен со своим сервером, файлы хранятся на сервере и доступны с любого устройства. Очистка данных сайта в браузере удаляет локальные файлы, поэтому важное держите в резервной копии: **Настройки → Система → Резервная копия**.` },
  { id: 'windows', title: 'Окна и рабочие столы', icon: 'app-window', md: `
## Окна
- Перетаскивайте окно за заголовок, меняйте размер за любой край или угол.
- Двойной щелчок по заголовку разворачивает окно (это можно изменить в настройках).
- **Зелёная кнопка**: наведите курсор, нажмите правой кнопкой или удерживайте пальцем — появятся **макеты прилипания**: половины, трети, четверти экрана.
- Перетащите окно к краю экрана — оно прилипнет к половине, к верхнему краю — развернётся.
- ⌘\` переключает окна одного приложения, Alt+Tab — все окна.

## Рабочие столы и Mission Control
- **Mission Control** (F3 или Ctrl+↑) показывает все окна и рабочие столы. Здесь же можно добавить новый стол и перетащить окно на другой.
- Ctrl+← и Ctrl+→ переключают рабочие столы.
- **Активные углы** настраиваются в **Настройки → Рабочий стол и Dock**.

## Сеанс
Открытые окна и их положение сохраняются при выходе и восстанавливаются при следующем входе. Отключить это можно в **Настройки → Окна и многозадачность**.` },
  { id: 'files', title: 'Файлы и Finder', icon: 'folder', md: `
- В [Finder](#app:finder) есть вкладки, вид значками, списком и колонками, быстрый просмотр (Пробел), поиск, теги, история операций (⌘Z отменяет перемещение, переименование и удаление).
- Файлы перетаскиваются между окнами Finder, на рабочий стол и в Dock. Файлы с устройства можно перетащить прямо в окно или загрузить кнопкой.
- Удалённые файлы попадают в **Корзину**. Очистить её можно вручную, а автоматическую очистку старых файлов включает команда Терминала \`settings set finder.trashDays 30\`.
- Каждый сохраняемый файл проверяет антивирус [Shield](#app:shield).
- Чтобы сохранить файл на устройство, нажмите на него правой кнопкой (или удерживайте пальцем) и выберите **Скачать на устройство**.` },
  { id: 'apps', title: 'Приложения', icon: 'layout-grid', apps: true, md: `
Нажмите на приложение, чтобы открыть его. Дополнительные приложения устанавливаются из [App Store](#app:appstore), а свои веб-приложения, JavaScript, Python и DOS-программы можно запускать через [Запуск программ](#app:runner).

Программы для Windows (.exe) и macOS (.app) браузер выполнить не может: у веб-страницы нет доступа к процессору и ядру системы. Ближайшая замена — веб-версия программы или DOS-программа в эмуляторе.` },
  { id: 'touch', title: 'iPad и сенсорный экран', icon: 'tablet', md: `
- **Касание** — щелчок, **двойное касание** — двойной щелчок.
- **Удержание пальцем** открывает контекстное меню везде, где на компьютере работает правая кнопка: на рабочем столе, в Finder, в Dock, у зелёной кнопки окна.
- Коснитесь нижнего края экрана, чтобы показать скрытый Dock.
- Уведомление убирается смахиванием вправо.
- В Терминале над клавиатурой есть панель с клавишами esc, tab, ctrl и стрелками.
- С внешней клавиатурой работают все сочетания клавиш; ⌘ на iPad работает так же, как на Mac.
- Чтобы Nimbus открывался на весь экран без панелей Safari, нажмите **Поделиться → На экран «Домой»**.` },
  { id: 'security', title: 'Безопасность и вход', icon: 'shield', md: `
- Вход только по паролю. После нескольких неверных попыток вход блокируется на время, и задержка растёт с каждой ошибкой.
- Экран блокируется автоматически после бездействия (**Настройки → Питание**) и по Ctrl+Alt+L.
- Системные параметры (защита Shield, пользователи, службы) меняет только администратор, после ввода пароля.
- Приложения из App Store спрашивают разрешения на уведомления, камеру, микрофон, геопозицию и сеть; их можно отозвать в **Настройки → Конфиденциальность**.
- [Shield](#app:shield) проверяет каждый сохраняемый, загружаемый и распаковываемый файл и отправляет опасные в карантин.` },
  { id: 'limits', title: 'Возможности и ограничения', icon: 'info', md: `
Nimbus не притворяется: если браузер чего-то не позволяет, приложение говорит об этом и предлагает замену.

| Что | Как в Nimbus |
|---|---|
| Wi‑Fi и Bluetooth | Показывается состояние сети; Bluetooth-устройства подключаются через Web Bluetooth там, где он есть (не в Safari) |
| Яркость экрана | Затемнение изображения Nimbus, а не подсветки дисплея |
| Громкость | Громкость звуков Nimbus; на iPad громкость задаётся только кнопками устройства |
| Снимок экрана | Захват экрана через браузер; в Safari на iPad недоступен — сделайте снимок кнопками iPad и импортируйте его |
| Сайты в Браузере без сервера | Показываются внутри Nimbus, если сайт это разрешает; YouTube, поисковики, соцсети и банки запрещают — они открываются в Safari. Чтобы все сайты открывались внутри Nimbus, подключите сервер браузера (Браузер → Файл → «Сервер браузера…»): страницу открывает Chromium на сервере, а Nimbus показывает её |
| Программы .exe и .app | Не запускаются; есть веб-приложения, JavaScript, Python и DOS |
| Будильники и напоминания | Срабатывают, пока Nimbus открыт |
| Процессы и память | Диспетчер задач показывает процессы Nimbus и нагрузку на страницу, а не на весь компьютер |

Подробный список возможностей вашего браузера — в [Сведениях о системе](#app:sysinfo).` },
  { id: 'dev', title: 'Для разработчиков', icon: 'code', md: `
- Стороннее приложение — это папка с файлами \`manifest.json\` и \`index.html\` (плюс любые скрипты, стили и картинки). Оно работает в изолированном фрейме и обращается к системе через SDK \`nimbus.*\`: хранилище, файлы, уведомления, буфер обмена, окно. Всё, что затрагивает ваши данные, — только с разрешения пользователя.
- Создать шаблон: \`sdk new МоёПриложение\` в Терминале (появится папка ~/Developer/МоёПриложение). Установить: \`sdk install ~/Developer/МоёПриложение\` или App Store → Установленные → Из папки. Справка по SDK: \`man sdk\`.
- Установку не из App Store сначала нужно разрешить: \`sudo settings set apps.allowUnsigned true\` или Настройки → Приложения → Установка.
- Терминал: \`man nsh\` — синтаксис оболочки, \`help\` — список команд, сценарии \`.nsh\` запускаются как программы.` },
];

class Help {
  constructor(ctx) {
    this.ctx = ctx; this.q = '';
    this.win = ctx.openWindow({ title: 'Справка', width: 860, height: 600, minWidth: 340, minHeight: 360, chrome: 'unified' });
    this.side = h('nav', { class: 'sidebar hp-side' });
    this.main = h('article', { class: 'hp-main', tabindex: '-1' });
    this.root = h('div', { class: 'hp' }, this.side, this.main);
    this.back = h('button', { class: 'tb hp-back', 'aria-label': 'Назад', onclick: () => this.root.classList.remove('reading') }, sym('chevron-left'));
    const search = searchField('Поиск в справке', (v) => { this.q = v.trim().toLowerCase(); this.renderSide(); if (this.q) this.showSearch(); });
    this.win.toolbar.append(this.back, h('span', { class: 'grow' }), search);
    this.win.body.append(this.root);
    this.main.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#"]'); if (!a) return;
      e.preventDefault(); this.go(a.getAttribute('href').slice(1));
    });
    const fit = () => this.root.classList.toggle('narrow', this.win.w < 640);
    this.win.onResize.push(fit); fit();
    this.open(ctx.args?.topic || 'start');
  }
  items() {
    return [...GUIDE.map((g) => ({ id: g.id, title: g.title, icon: g.icon })), { id: 'shortcuts', title: 'Сочетания клавиш', icon: 'keyboard' }, { id: 'terminal', title: 'Команды Терминала', icon: 'square-terminal' }];
  }
  renderSide() {
    fill(this.side, this.items().map((it) => h('button', { class: ['side-item', this.cur === it.id && 'on'], onclick: () => this.open(it.id) }, sym(it.icon), it.title)));
  }
  go(link) {
    const [kind, id] = link.includes(':') ? link.split(/:(.*)/s) : ['topic', link];
    if (kind === 'app') return sys.apps.launch(id);
    if (kind === 'man') return this.open('cmd:' + id);
    this.open(id);
  }
  open(topic) {
    if (!this.items().some((i) => i.id === topic) && !topic.startsWith('cmd:') && sys.apps.get(topic)) { this.hl = topic; topic = 'apps'; }
    this.cur = topic.startsWith('cmd:') ? 'terminal' : topic;
    this.renderSide();
    this.root.classList.add('reading');
    if (topic === 'shortcuts') this.shortcuts();
    else if (topic === 'terminal') this.terminal();
    else if (topic.startsWith('cmd:')) this.command(topic.slice(4));
    else this.article(GUIDE.find((g) => g.id === topic) || GUIDE[0]);
    this.main.scrollTop = 0;
    this.win.setTitle(`Справка — ${this.items().find((i) => i.id === this.cur)?.title || ''}`);
  }
  article(g) {
    const body = h('div', { class: 'md-body', html: markdown(g.md.trim()) });
    fill(this.main, h('h1', { class: 'hp-h' }, g.title), body, g.apps ? this.appList() : null);
    if (this.hl) { const el = this.main.querySelector(`[data-app="${this.hl}"]`); el?.classList.add('hl'); el?.scrollIntoView({ block: 'center' }); this.hl = null; }
  }
  appList() {
    const apps = sys.apps.all().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    return h('div', { class: 'hp-apps' }, apps.map((a) => h('button', { class: 'hp-app', dataset: { app: a.id }, onclick: () => sys.apps.launch(a.id) },
      h('span', { class: 'hp-appico', html: appIcon(a.icon) }), h('span', { class: 'grow' }, h('b', {}, a.name), h('span', { class: 'small muted' }, a.desc || ''), a.builtin ? null : h('span', { class: 'xs muted' }, `${a.developer || 'Сторонний разработчик'} · ${a.version || ''}`)))));
  }
  shortcuts() {
    const row = (name, keys) => h('div', { class: 'hp-key' }, h('span', { class: 'grow' }, name), h('span', { class: 'kbd-list' }, keys.map((k) => h('kbd', {}, pretty(k)))));
    const sys0 = Object.entries(ACTIONS).map(([id, a]) => row(a.name, sys.shortcuts.keysFor(id)));
    const common = [['Новое окно или документ', ['Mod+N']], ['Открыть', ['Mod+O']], ['Сохранить', ['Mod+S']], ['Найти', ['Mod+F']], ['Отменить / повторить', ['Mod+Z', 'Mod+Shift+Z']], ['Копировать / вставить', ['Mod+C', 'Mod+V']], ['Новая вкладка', ['Mod+T']], ['Быстрый просмотр в Finder', ['Space']], ['Переименовать в Finder', ['Enter']], ['В Корзину', ['Mod+Backspace']]].map(([n, k]) => row(n, k));
    fill(this.main, h('h1', { class: 'hp-h' }, 'Сочетания клавиш'),
      h('p', { class: 'muted' }, '⌘ — клавиша Command на Mac и iPad. На обычной клавиатуре вместо неё работает Ctrl. Системные сочетания можно изменить в ', h('a', { href: '#app:settings' }, 'Настройках'), ' → Клавиатура и мышь.'),
      h('h3', {}, 'Система и окна'), h('div', { class: 'hp-keys' }, sys0),
      h('h3', {}, 'В приложениях'), h('div', { class: 'hp-keys' }, common),
      h('p', { class: 'small muted' }, 'Сочетания конкретного приложения показаны справа от пунктов в его меню.'));
  }
  async terminal() {
    const { allDocs, TOPICS, GROUPS } = await import('../core/sh/index.js');
    const docs = [...allDocs().values()];
    const groups = Object.entries(GROUPS).map(([g, title]) => [title, docs.filter((d) => d.group === g).sort((a, b) => a.name.localeCompare(b.name))]).filter(([, l]) => l.length);
    fill(this.main, h('h1', { class: 'hp-h' }, 'Команды Терминала'),
      h('p', { class: 'muted' }, `В Терминале ${docs.length} команд. Те же страницы открываются командой man <команда>. `, h('a', { href: '#app:terminal' }, 'Открыть Терминал')),
      h('div', { class: 'hp-topics' }, Object.values(TOPICS).map((t) => h('a', { href: '#man:' + t.name, class: 'hp-topic' }, h('b', {}, t.name), h('span', { class: 'small muted' }, t.summary)))),
      groups.map(([title, list]) => [h('h3', {}, title), h('div', { class: 'hp-cmds' }, list.map((d) => h('a', { href: '#man:' + d.name, class: 'hp-cmd' }, h('code', {}, d.name), h('span', { class: 'small muted' }, d.summary))))]));
  }
  async command(name) {
    const { docOf, TOPICS, manPage } = await import('../core/sh/index.js');
    const d = TOPICS[name] || docOf(name);
    if (!d) return fill(this.main, h('div', { class: 'empty' }, sym('circle-help'), `Нет страницы для «${name}»`));
    fill(this.main, h('a', { href: '#terminal', class: 'small' }, '← Все команды'), h('h1', { class: 'hp-h' }, h('code', {}, d.name)), h('pre', { class: 'hp-man' }, manPage(d, { color: false })));
  }
  async showSearch() {
    const q = this.q;
    const { allDocs } = await import('../core/sh/index.js');
    if (q !== this.q) return;
    const has = (...s) => s.some((x) => String(x || '').toLowerCase().includes(q));
    const guide = GUIDE.filter((g) => has(g.title, g.md)).map((g) => { const i = g.md.toLowerCase().indexOf(q); const snip = i < 0 ? '' : '…' + g.md.slice(Math.max(0, i - 50), i + 90).replace(/[#*`|[\]]|\(#[^)]*\)/g, '').replace(/\s+/g, ' ') + '…'; return h('a', { href: '#' + g.id, class: 'hp-res' }, h('b', {}, g.title), h('span', { class: 'small muted' }, snip)); });
    const keys = Object.entries(ACTIONS).filter(([, a]) => has(a.name)).map(([id, a]) => h('a', { href: '#shortcuts', class: 'hp-res' }, h('b', {}, a.name), h('span', { class: 'kbd-list' }, sys.shortcuts.keysFor(id).map((k) => h('kbd', {}, pretty(k))))));
    const cmds = [...allDocs().values()].filter((d) => has(d.name, d.summary, d.desc)).slice(0, 40).map((d) => h('a', { href: '#man:' + d.name, class: 'hp-res' }, h('code', {}, d.name), h('span', { class: 'small muted' }, d.summary)));
    const apps = sys.apps.all().filter((a) => has(a.name, a.desc)).map((a) => h('a', { href: '#app:' + a.id, class: 'hp-res' }, h('b', {}, a.name), h('span', { class: 'small muted' }, a.desc || '')));
    const sec = (t, l) => (l.length ? [h('h3', {}, t), h('div', { class: 'hp-results' }, l)] : null);
    this.root.classList.add('reading');
    fill(this.main, h('h1', { class: 'hp-h' }, `Поиск: «${this.q}»`),
      guide.length + keys.length + cmds.length + apps.length ? [sec('Руководство', guide), sec('Приложения', apps), sec('Сочетания клавиш', keys), sec('Команды Терминала', cmds)] : h('div', { class: 'empty' }, sym('search'), 'Ничего не найдено'));
  }
}

export default { window: {}, async main(ctx) { ctx.help = new Help(ctx); }, onArgs(ctx, a) { if (a?.topic) ctx.help?.open(a.topic); } };
