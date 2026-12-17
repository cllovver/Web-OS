// Small regex-based syntax highlighter for the editor and previews. Returns HTML with <span class="tk-…">.
import { esc } from './dom.js';

const KW = {
  js: 'await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async true false null undefined NaN Infinity',
  py: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None self print',
  sh: 'if then else elif fi for while until do done case esac in function return local export readonly declare unset shift break continue exit source alias echo cd',
  css: '',
  sql: 'select from where insert into values update set delete create table drop alter join left right inner outer on group by order having limit and or not null as distinct',
};
const RULES = {
  js: [['com', /\/\/[^\n]*|\/\*[\s\S]*?\*\//y], ['str', /`(?:\\[\s\S]|[^`\\])*`|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/y], ['num', /\b(?:0x[\da-f]+|\d+\.?\d*(?:e[+-]?\d+)?)n?\b/iy], ['word', /[A-Za-z_$][\w$]*/y]],
  py: [['com', /#[^\n]*/y], ['str', /[rbfu]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*")/iy], ['num', /\b\d+\.?\d*(?:e[+-]?\d+)?j?\b/iy], ['dec', /@[\w.]+/y], ['word', /[A-Za-z_]\w*/y]],
  sh: [['com', /#[^\n]*/y], ['str', /'[^']*'|"(?:\\.|[^"\\])*"/y], ['var', /\$(?:\{[^}\n]*\}|\w+|[?#@*$!0-9-])/y], ['num', /\b\d+\b/y], ['word', /[A-Za-z_][\w-]*/y]],
  css: [['com', /\/\*[\s\S]*?\*\//y], ['str', /'[^'\n]*'|"[^"\n]*"/y], ['kw', /@[\w-]+/y], ['num', /#[\da-f]{3,8}\b|-?\d*\.?\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b/iy], ['attr', /[\w-]+(?=\s*:)/y], ['fn', /[\w-]+(?=\()/y]],
  sql: [['com', /--[^\n]*|\/\*[\s\S]*?\*\//y], ['str', /'(?:''|[^'])*'/y], ['num', /\b\d+\.?\d*\b/y], ['word', /[A-Za-z_]\w*/y]],
  json: [['attr', /"(?:\\.|[^"\\\n])*"(?=\s*:)/y], ['str', /"(?:\\.|[^"\\\n])*"/y], ['num', /-?\b\d+\.?\d*(?:e[+-]?\d+)?\b/iy], ['kw', /\b(?:true|false|null)\b/y]],
  ini: [['com', /[#;][^\n]*/y], ['kw', /^\[[^\]\n]*\]/my], ['attr', /^[\w.-]+(?=\s*[=:])/my], ['str', /"[^"\n]*"/y]],
};
const LANG_BY_EXT = { js: 'js', mjs: 'js', cjs: 'js', ts: 'js', jsx: 'js', tsx: 'js', py: 'py', sh: 'sh', nsh: 'sh', bash: 'sh', zsh: 'sh', css: 'css', scss: 'css', json: 'json', html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html', md: 'md', markdown: 'md', sql: 'sql', ini: 'ini', conf: 'ini', toml: 'ini', env: 'ini', yml: 'ini', yaml: 'ini', nshrc: 'sh' };
export const LANGS = [['plain', 'Простой текст'], ['js', 'JavaScript'], ['py', 'Python'], ['sh', 'Shell (nsh)'], ['html', 'HTML / XML'], ['css', 'CSS'], ['json', 'JSON'], ['md', 'Markdown'], ['sql', 'SQL'], ['ini', 'INI / YAML']];
export const langOf = (name) => { const n = String(name || '').toLowerCase(); const e = n.includes('.') ? n.split('.').pop() : n.replace(/^\./, ''); return LANG_BY_EXT[e] || 'plain'; };
export const COMMENT = { js: '//', py: '#', sh: '#', css: ['/*', '*/'], sql: '--', ini: '#', html: ['<!--', '-->'], md: ['<!--', '-->'] };

const span = (cls, s) => `<span class="tk-${cls}">${esc(s)}</span>`;
function generic(src, lang) {
  const rules = RULES[lang], kw = new Set((KW[lang] || '').split(' ').filter(Boolean));
  let out = '', i = 0, plain = '';
  const flush = () => { if (plain) { out += esc(plain); plain = ''; } };
  outer: while (i < src.length) {
    for (const [cls, re] of rules) {
      re.lastIndex = i;
      const m = re.exec(src);
      if (m && m.index === i && m[0]) {
        flush();
        let c = cls;
        if (cls === 'word') c = kw.has(lang === 'sql' ? m[0].toLowerCase() : m[0]) ? 'kw' : /^\s*\(/.test(src.slice(i + m[0].length, i + m[0].length + 2)) ? 'fn' : /^[A-Z]/.test(m[0]) && lang !== 'sql' ? 'type' : null;
        out += c ? span(c, m[0]) : esc(m[0]);
        i += m[0].length;
        continue outer;
      }
    }
    plain += src[i++];
  }
  flush();
  return out;
}
function html(src) {
  return src.replace(/(<!--[\s\S]*?-->)|(<\/?)([\w:-]+)((?:\s+[\w:@.-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?>)|([^<]+|<)/g, (m, com, open, tag, attrs, close, text) => {
    if (com) return span('com', com);
    if (tag) return esc(open) + span('tag', tag) + attrs.replace(/([\w:@.-]+)(\s*=\s*)?("[^"]*"|'[^']*'|[^\s>]+)?/g, (a, n, eq, v) => span('attr', n) + (eq ? esc(eq) : '') + (v ? span('str', v) : '')).replace(/^(?=)/, '') + esc(close);
    return esc(text);
  });
}
function md(src) {
  return src.split('\n').map((l) => {
    if (/^#{1,6}\s/.test(l)) return span('kw', l);
    if (/^\s*(```|~~~)/.test(l)) return span('com', l);
    if (/^\s*>/.test(l)) return span('com', l);
    let s = esc(l);
    s = s.replace(/^(\s*)([-*+]|\d+\.)(\s)/, '$1<span class="tk-num">$2</span>$3');
    s = s.replace(/(`[^`]+`)/g, '<span class="tk-str">$1</span>').replace(/(\*\*[^*]+\*\*|__[^_]+__)/g, '<span class="tk-type">$1</span>').replace(/(\[[^\]]*\]\([^)]*\))/g, '<span class="tk-fn">$1</span>');
    return s;
  }).join('\n');
}
export function highlight(src, lang) {
  if (!lang || lang === 'plain' || src.length > 400000) return esc(src);
  if (lang === 'html') return html(src);
  if (lang === 'md') return md(src);
  if (RULES[lang]) return generic(src, lang);
  return esc(src);
}
