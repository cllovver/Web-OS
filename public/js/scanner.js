// Nimbus Shield — a small heuristic + signature antivirus engine.
// Runs unchanged in the browser and in Node (server). It is a first line of defence,
// not a replacement for a commercial engine: it catches known test signatures, disguised
// executables, macro documents, zip bombs, phishing pages and common malicious script tricks.

export const ENGINE_VERSION = '1.0.0';

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

// Known-bad SHA-256 hashes (lower-case hex). Extend via the server's signatures file.
export const KNOWN_BAD = new Map([
  ['275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f', 'EICAR-Test-File'],
  ['2546dcffc5ad854d4ddc64fbf056871cd5a00f2471cb7a5bfd4ac23b6e9eedad', 'EICAR-Test-File (zip)'],
]);

const EXEC_EXT = ['exe', 'scr', 'bat', 'cmd', 'com', 'pif', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'ps1',
  'hta', 'lnk', 'jar', 'msi', 'dll', 'cpl', 'reg', 'apk', 'app', 'dmg', 'pkg', 'sh'];
const WIN_SCRIPT_EXT = ['vbs', 'vbe', 'jse', 'wsf', 'wsh', 'hta', 'scr', 'pif', 'cpl', 'reg', 'lnk'];
const DOC_EXT = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'jpg', 'jpeg', 'png', 'gif',
  'mp3', 'mp4', 'mov', 'zip', 'csv', 'html', 'htm'];

// Script heuristics: [regexp, weight, label]. A total weight of 6+ is "malicious", 3+ "suspicious".
const SCRIPT_RULES = [
  [/powershell(\.exe)?\s+[^\n]{0,80}-(e|en|enc|encodedcommand)\s+[A-Za-z0-9+/=]{20,}/i, 6, 'Encoded PowerShell command'],
  [/\b(IEX|Invoke-Expression)\b[^\n]{0,80}(DownloadString|Net\.WebClient|Invoke-WebRequest)/i, 6, 'PowerShell downloads and runs code'],
  [/WScript\.Shell|Shell\.Application|ActiveXObject\s*\(\s*["']WScript/i, 4, 'Access to the Windows shell'],
  [/\bcmd(\.exe)?\s+\/c\b/i, 2, 'Runs cmd.exe'],
  [/vssadmin\s+delete\s+shadows|bcdedit\s+\/set\s+[^\n]*recoveryenabled\s+no/i, 8, 'Deletes backups (ransomware behavior)'],
  [/\b(coinhive|cryptonight|stratum\+tcp|xmrig|minero\.cc|coin-hive)\b/i, 6, 'Hidden cryptocurrency miner'],
  [/eval\s*\(\s*(atob|unescape|String\.fromCharCode|decodeURIComponent)\s*\(/i, 4, 'Runs hidden code (eval)'],
  [/(String\.fromCharCode\(\s*\d+\s*(,\s*\d+\s*){40,}\))/, 3, 'Obfuscated string'],
  [/document\.cookie[\s\S]{0,300}(fetch|XMLHttpRequest|sendBeacon|new\s+Image)/i, 5, 'Cookie theft'],
  [/addEventListener\(\s*["']key(down|press|up)["'][\s\S]{0,400}(fetch|XMLHttpRequest|sendBeacon)\s*\(/i, 4, 'Looks like a keylogger'],
  [/\brm\s+-rf\s+(--no-preserve-root\s+)?\/(\s|$|\*)/, 6, 'Deletes all files (rm -rf /)'],
  [/(curl|wget)\s+[^\n|]{1,200}\|\s*(sudo\s+)?(ba|z)?sh\b/i, 3, 'Downloads and runs a script from the network'],
  [/:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, 6, 'Fork bomb'],
  [/\/dev\/tcp\/\d{1,3}(\.\d{1,3}){3}\/\d+|nc\s+(-e|-c)\s+\/bin\/(ba)?sh/i, 6, 'Reverse shell'],
  [/base64\s+(-d|--decode)[^\n]{0,40}\|\s*(ba)?sh/i, 5, 'Runs an encoded script'],
  [/\bos\.system\s*\(|subprocess\.(Popen|call|run)\s*\(/, 1, 'Calls system commands (Python)'],
  [/exec\s*\(\s*(base64\.b64decode|zlib\.decompress|marshal\.loads)/, 5, 'Runs hidden code (Python)'],
  [/AutoOpen|Document_Open|Workbook_Open/i, 3, 'Auto-run macro'],
];

const td = new TextDecoder('latin1');

function startsWith(bytes, sig, offset = 0) {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (sig[i] !== null && bytes[offset + i] !== sig[i]) return false;
  return true;
}

export function sniff(bytes) {
  if (startsWith(bytes, [0x4d, 0x5a])) return 'pe';
  if (startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46])) return 'elf';
  if (startsWith(bytes, [0xcf, 0xfa, 0xed, 0xfe]) || startsWith(bytes, [0xca, 0xfe, 0xba, 0xbe])) return 'macho';
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return 'zip';
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return 'pdf';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'gif';
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return 'ole'; // old Office (doc/xls) container
  if (startsWith(bytes, [0x23, 0x21])) return 'shebang';
  return 'unknown';
}

// Reads a zip's central directory (no decompression) to list names and sizes.
export function zipEntries(bytes) {
  const out = [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  let p = dv.getUint32(eocd + 16, true);
  const count = dv.getUint16(eocd + 10, true);
  for (let n = 0; n < count && p + 46 <= bytes.length; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const name = td.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, csize, usize });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export async function sha256(bytes) {
  const h = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const extOf = (n) => (/\.([^./]+)$/.exec(n || '') || [])[1]?.toLowerCase() || '';

function checkName(name, threats) {
  const parts = (name || '').toLowerCase().split('/').pop().split('.');
  if (parts.length >= 3) {
    const last = parts[parts.length - 1], prev = parts[parts.length - 2];
    if (EXEC_EXT.includes(last) && DOC_EXT.includes(prev)) {
      threats.push({ id: 'double-ext', severity: 'malicious', name: 'Double extension', detail: `The file pretends to be .${prev} but is really .${last}` });
    }
  }
  if (/[\u202e\u202d\u200f]/.test(name || '')) {
    threats.push({ id: 'rtlo', severity: 'malicious', name: 'Hidden character in the name', detail: 'The name uses the RTLO trick to hide the real extension' });
  }
  const e = extOf(name);
  if (WIN_SCRIPT_EXT.includes(e)) {
    threats.push({ id: 'win-script', severity: 'suspicious', name: 'Windows script', detail: `.${e} is often used by viruses; it does not run here` });
  }
  if (['docm', 'xlsm', 'pptm', 'dotm', 'xlam'].includes(e)) {
    threats.push({ id: 'macro-ext', severity: 'suspicious', name: 'Document with macros', detail: 'Macros in Office files are a common way to get infected' });
  }
}

function checkContent(bytes, name, threats, fileSize) {
  const type = sniff(bytes);
  const e = extOf(name);
  const binaryExec = type === 'pe' || type === 'elf' || type === 'macho';
  if (binaryExec && !['exe', 'com', 'dll', 'scr', 'sys', 'msi', 'bin', 'so', 'dylib', 'app', 'jsdos', 'ovl', 'drv', ''].includes(e)) {
    threats.push({ id: 'masquerade', severity: 'malicious', name: 'Disguised program', detail: `The .${e || 'file'} contains executable code` });
  }
  if (e === 'scr' && type === 'pe') {
    threats.push({ id: 'scr', severity: 'malicious', name: '“Screensaver” program', detail: '.scr is a classic virus disguise' });
  }

  const text = td.decode(bytes.length > 4 * 1024 * 1024 ? bytes.subarray(0, 4 * 1024 * 1024) : bytes);

  if (text.includes(EICAR)) {
    threats.push({ id: 'eicar', severity: 'malicious', name: 'EICAR-Test-File', detail: 'Antivirus test signature' });
  }

  if (type === 'zip') {
    const entries = zipEntries(bytes);
    if (entries) {
      const total = entries.reduce((s, x) => s + x.usize, 0);
      const ratio = total / Math.max(1, fileSize);
      if ((ratio > 200 && total > 500 * 1024 * 1024) || entries.some((x) => x.usize === 0xffffffff)) {
        threats.push({ id: 'zip-bomb', severity: 'malicious', name: 'Zip bomb', detail: `Expands to ${Math.round(total / 1048576)} MB (ratio ×${Math.round(ratio)})` });
      }
      for (const en of entries) {
        if (/vbaProject\.bin$/i.test(en.name)) {
          threats.push({ id: 'office-macro', severity: 'suspicious', name: 'Macro in a document', detail: en.name });
          break;
        }
      }
      for (const en of entries) {
        const sub = [];
        checkName(en.name, sub);
        for (const t of sub) if (t.severity === 'malicious') threats.push({ ...t, detail: `In archive: ${en.name}` });
        if (/\.\./.test(en.name) && /(^|\/)\.\.\//.test(en.name)) {
          threats.push({ id: 'zip-slip', severity: 'malicious', name: 'Dangerous path in the archive', detail: en.name });
        }
      }
    }
  }

  if (type === 'pdf') {
    if (/\/Launch\b/.test(text)) threats.push({ id: 'pdf-launch', severity: 'malicious', name: 'PDF launches programs', detail: '/Launch action' });
    else if (/\/(JavaScript|JS)\b/.test(text) && /\/(OpenAction|AA)\b/.test(text)) {
      threats.push({ id: 'pdf-js', severity: 'suspicious', name: 'PDF with an auto-run script', detail: '/OpenAction + /JavaScript' });
    }
  }

  if (type === 'ole' && /_VBA_PROJECT|VBA[\s\S]{0,20}Project/i.test(text)) {
    threats.push({ id: 'ole-macro', severity: 'suspicious', name: 'Macro in a document', detail: 'Old Office format with VBA' });
  }

  if (e === 'svg' && /<script[\s>]|\son[a-z]+\s*=/i.test(text)) {
    threats.push({ id: 'svg-script', severity: 'suspicious', name: 'Script inside an SVG image', detail: 'Images should not contain code' });
  }

  if (['html', 'htm', 'svg', 'xhtml'].includes(e) || /<html[\s>]/i.test(text.slice(0, 2048))) {
    const forms = text.match(/<form[^>]*action\s*=\s*["']?https?:\/\/[^"'\s>]+[\s\S]{0,3000}?<\/form>/gi) || [];
    if (forms.some((f) => /type\s*=\s*["']?password/i.test(f))) {
      threats.push({ id: 'phishing', severity: 'suspicious', name: 'Looks like phishing', detail: 'The page sends a password to another site' });
    }
  }

  if (!binaryExec && type !== 'png' && type !== 'jpg' && type !== 'gif') {
    let score = 0;
    const hits = [];
    for (const [re, w, label] of SCRIPT_RULES) if (re.test(text)) { score += w; hits.push(label); }
    if (score >= 6) threats.push({ id: 'heur-script', severity: 'malicious', name: 'Malicious script (heuristic)', detail: hits.join('; ') });
    else if (score >= 3) threats.push({ id: 'heur-script', severity: 'suspicious', name: 'Suspicious script (heuristic)', detail: hits.join('; ') });
  }
  return type;
}

/**
 * Scan a file.
 * @param {Uint8Array} bytes  file contents (or a head+tail sample for huge files)
 * @param {string} name       file name (used for extension checks)
 * @param {{hash?: string, size?: number, extraSignatures?: Map<string,string>}} [opts]
 */
export async function scan(bytes, name, opts = {}) {
  const threats = [];
  const size = opts.size ?? bytes.length;
  const hash = opts.hash || (bytes.length === size ? await sha256(bytes) : null);
  const bad = hash && (KNOWN_BAD.get(hash) || opts.extraSignatures?.get(hash));
  if (bad) threats.push({ id: 'signature', severity: 'malicious', name: bad, detail: 'Matches the signature database' });
  checkName(name, threats);
  const type = checkContent(bytes, name, threats, size);
  // One entry per threat name (a file can trip the same rule twice, e.g. EICAR by hash and by content).
  const seen = new Set();
  const unique = threats.filter((t) => !seen.has(t.name) && seen.add(t.name));
  const verdict = unique.some((t) => t.severity === 'malicious') ? 'malicious' : unique.length ? 'suspicious' : 'clean';
  return { verdict, threats: unique, type, hash, size, engine: ENGINE_VERSION };
}
