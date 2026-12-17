// System errors carry a POSIX-like code so the Terminal, Finder and dialogs can explain them the same way.
const TEXT = {
  ENOENT: 'No such file or folder', EEXIST: 'An item with this name already exists', EISDIR: 'This is a folder',
  ENOTDIR: 'This is not a folder', ENOTEMPTY: 'The folder is not empty', EACCES: 'Permission denied', EPERM: 'Operation not permitted',
  EROFS: 'Read-only', EINVAL: 'Invalid value', EBUSY: 'Resource busy', ENOSPC: 'Not enough space',
  ENOSYS: 'Not supported', ENETDOWN: 'Network is off', EUNREACH: 'No connection to the server', EAUTH: 'Wrong password', ELOCKED: 'Sign-in is temporarily locked',
  EVIRUS: 'Threat detected', ESRCH: 'No such process', ENOAPP: 'No such app', ECANCELED: 'Cancelled',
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
