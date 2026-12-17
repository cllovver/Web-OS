// System errors carry a POSIX-like code so the Terminal, Finder and dialogs can explain them the same way.
const TEXT = {
  ENOENT: 'Нет такого файла или папки', EEXIST: 'Объект с таким именем уже существует', EISDIR: 'Это папка',
  ENOTDIR: 'Это не папка', ENOTEMPTY: 'Папка не пуста', EACCES: 'Отказано в доступе', EPERM: 'Операция не разрешена',
  EROFS: 'Только для чтения', EINVAL: 'Недопустимое значение', EBUSY: 'Ресурс занят', ENOSPC: 'Недостаточно места',
  ENOSYS: 'Не поддерживается', ENETDOWN: 'Сеть отключена', EUNREACH: 'Нет связи с сервером', EAUTH: 'Неверный пароль', ELOCKED: 'Вход временно заблокирован',
  EVIRUS: 'Обнаружена угроза', ESRCH: 'Нет такого процесса', ENOAPP: 'Нет такого приложения', ECANCELED: 'Отменено',
};
export class SysError extends Error {
  constructor(code, detail, extra) {
    super(detail ? `${TEXT[code] || code}: ${detail}` : TEXT[code] || code);
    this.code = code; this.detail = detail;
    Object.assign(this, extra);
  }
}
export const err = (code, detail, extra) => new SysError(code, detail, extra);
export const errText = (code) => TEXT[code] || code;
