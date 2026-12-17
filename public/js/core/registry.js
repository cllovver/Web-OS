// Built-in applications. Modules load lazily on first launch. "removable" apps can be uninstalled and
// reinstalled from the App Store; the rest are part of the system.
const A = (id, name, o) => ({ id, name, builtin: true, version: '2.0.0', developer: 'Nimbus', icon: id, singleInstance: false, removable: false, permissions: [], handles: [], ...o, module: `../apps/${o.module || id}.js` });

export const BUILTIN = [
  A('finder', 'Finder', { category: 'system', singleInstance: false, desc: 'Файлы, папки, вкладки, поиск, корзина и история операций', handles: ['dir'] }),
  A('settings', 'Настройки', { category: 'system', singleInstance: true, desc: 'Все параметры системы' }),
  A('terminal', 'Терминал', { category: 'developer', desc: 'Командная строка Nimbus: сотни команд, скрипты, конвейеры', handles: ['nsh', 'sh'] }),
  A('browser', 'Браузер', { category: 'internet', desc: 'Вкладки, закладки, история; на сервере — полноценный Chromium', permissions: ['network'], handles: ['html', 'htm', 'url'] }),
  A('textedit', 'Текст', { category: 'productivity', desc: 'Редактор текста и кода: вкладки, подсветка, поиск и замена', handles: ['text', 'code', 'svg', 'csv', 'json', 'md'] }),
  A('notes', 'Заметки', { category: 'productivity', singleInstance: true, removable: true, desc: 'Заметки с папками, закреплением и поиском' }),
  A('calculator', 'Калькулятор', { category: 'utilities', singleInstance: true, removable: true, desc: 'Обычный, инженерный и программистский режимы' }),
  A('calendar', 'Календарь', { category: 'productivity', singleInstance: true, removable: true, desc: 'События, напоминания, импорт и экспорт .ics', handles: ['ics'], permissions: ['notifications'] }),
  A('clock', 'Часы', { category: 'utilities', singleInstance: true, removable: true, desc: 'Мировое время, будильники, секундомер, таймер', permissions: ['notifications'] }),
  A('photos', 'Просмотр', { category: 'media', desc: 'Изображения и PDF: масштаб, поворот, обрезка, коррекция, слайд-шоу', handles: ['image', 'pdf'] }),
  A('player', 'Плеер', { category: 'media', singleInstance: true, desc: 'Музыка и видео: плейлист, повтор, скорость', handles: ['audio', 'video'] }),
  A('archiver', 'Архиватор', { category: 'utilities', desc: 'ZIP, TAR и GZip: просмотр, распаковка, создание', handles: ['archive'] }),
  A('screenshot', 'Снимок экрана', { category: 'utilities', singleInstance: true, removable: true, desc: 'Снимки экрана, окна или области с задержкой и разметкой', permissions: ['camera'] }),
  A('taskmgr', 'Диспетчер задач', { category: 'system', singleInstance: true, desc: 'Процессы, службы, автозагрузка, производительность' }),
  A('monitor', 'Мониторинг', { category: 'system', singleInstance: true, desc: 'Графики нагрузки, памяти, сети и хранилища в реальном времени' }),
  A('sysinfo', 'Сведения о системе', { category: 'system', singleInstance: true, desc: 'Оборудование, программы, возможности браузера, отчёт' }),
  A('appstore', 'App Store', { category: 'system', singleInstance: true, desc: 'Установка, обновление и удаление приложений', permissions: ['network'] }),
  A('shield', 'Shield', { category: 'system', singleInstance: true, desc: 'Антивирус: проверка, карантин, защита в реальном времени' }),
  A('runner', 'Запуск программ', { category: 'developer', desc: 'Веб-приложения, JavaScript, Python и DOS-программы в песочнице', handles: ['dos', 'js', 'py'] }),
  A('controlcenter', 'Пункт управления', { category: 'system', singleInstance: true, desc: 'Быстрые переключатели, яркость, звук' }),
  A('help', 'Справка', { category: 'system', singleInstance: true, desc: 'Руководство по Nimbus и всем командам' }),
];

// Settings panes: shared by the Settings app, Spotlight and the "settings" terminal command.
const P = (id, name, icon, color, keywords) => ({ id, name, icon, color, keywords });
export const SETTINGS_PANES = [
  P('accounts', 'Учётные записи', 'user', '#8e8e93', 'пользователь пароль аватар вход гость администратор роль'),
  P('network', 'Сеть и интернет', 'wifi', '#0a84ff', 'wi-fi авиарежим прокси dns брандмауэр hosts скорость'),
  P('bluetooth', 'Bluetooth и устройства', 'bluetooth', '#0a84ff', 'устройства геймпад принтер мышь клавиатура usb midi'),
  P('notifications', 'Уведомления', 'bell', '#ff453a', 'не беспокоить фокус баннеры'),
  P('sound', 'Звук', 'volume-2', '#ff375f', 'громкость баланс сигналы вывод микрофон'),
  P('focus', 'Фокусирование', 'moon', '#5e5ce6', 'не беспокоить расписание'),
  P('personalization', 'Оформление', 'palette', '#bf5af2', 'тема тёмная светлая акцент обои прозрачность значки'),
  P('desktop', 'Рабочий стол и Dock', 'layout-panel-top', '#30b0c7', 'dock строка меню значки углы'),
  P('multitasking', 'Окна и многозадачность', 'app-window', '#30b0c7', 'snap прилипание рабочие столы mission control сеанс'),
  P('display', 'Дисплей', 'monitor', '#0a84ff', 'масштаб яркость night shift ночной режим разрешение fps'),
  P('accessibility', 'Универсальный доступ', 'accessibility', '#0a84ff', 'контраст текст курсор движение озвучивание фильтры дальтонизм'),
  P('privacy', 'Конфиденциальность и безопасность', 'hand', '#0a84ff', 'разрешения камера микрофон блокировка shield антивирус история'),
  P('power', 'Питание и аккумулятор', 'battery-full', '#30d158', 'энергосбережение сон блокировка экран аккумулятор'),
  P('apps', 'Приложения', 'layout-grid', '#ff9f0a', 'по умолчанию автозагрузка удалить ассоциации типы файлов'),
  P('datetime', 'Дата и время', 'clock', '#8e8e93', 'часовой пояс формат 24 часа секунды мировое время'),
  P('keyboard', 'Клавиатура и мышь', 'keyboard', '#8e8e93', 'сочетания клавиш горячие двойной щелчок прокрутка левша'),
  P('storage', 'Хранилище', 'hard-drive', '#8e8e93', 'место диск квота очистка'),
  P('system', 'Система', 'cpu', '#8e8e93', 'имя компьютера о системе журнал экспорт сброс резервная копия'),
  P('updates', 'Обновления', 'refresh-cw', '#8e8e93', 'версия автоматически проверить'),
  P('advanced', 'Дополнительно', 'wrench', '#8e8e93', 'разработчик журнал отладка флаги сброс'),
];
