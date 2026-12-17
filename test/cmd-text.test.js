// Text commands through the real shell: pipes into grep/sed/awk/sort/cut/tr/jq/diff/printf.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Shell } from '../public/js/core/sh/shell.js';
import '../public/js/core/sh/cmd-text.js';
import { MemBackend } from '../public/js/core/fs/mem.js';
import { normPath } from '../public/js/core/util.js';

const mem = new MemBackend();
const fs = {
  stat: async (p) => ({ ...(await mem.stat(p)), path: normPath(p) }),
  list: async (p) => (await mem.list(p)).map((e) => ({ ...e, path: normPath(p + '/' + e.name) })),
  exists: async (p) => !!(await mem.stat(p).catch(() => null)),
  read: (p) => mem.read(p),
  readText: async (p) => (await mem.read(p)).text(),
  writeText: (p, t) => mem.write(p, new Blob([t])),
};
await mem.write('/data.csv', new Blob(['name,qty,price\napple,3,1.5\npear,10,0.5\nfig,1,4\n']));
await mem.write('/a.txt', new Blob(['one\ntwo\nthree\n']));
await mem.write('/b.txt', new Blob(['one\n2\nthree\nfour\n']));

async function run(src) {
  const sh = new Shell({ fs, env: { HOME: '/' }, cwd: '/' });
  let out = '', err = '';
  const st = await sh.run(src, { out: (s) => { out += s; }, err: (s) => { err += s; }, tty: false });
  if (err) console.log('stderr:', err);
  return { out, st, err };
}

test('grep / sort / uniq / cut / tr / wc', async () => {
  assert.equal((await run('grep -n e /a.txt')).out, '1:one\n3:three\n');
  assert.equal((await run('grep -c -v e /a.txt')).out, '1\n');
  assert.equal((await run('grep -q zzz /a.txt; echo $?')).out, '1\n');
  assert.equal((await run('printf "b\\na\\nb\\nc\\n" | sort | uniq -c | sort -rn | head -1')).out, '      2 b\n');
  assert.equal((await run('cut -d, -f1,3 /data.csv | tail -n +2 | head -1')).out, 'apple,1.5\n');
  assert.equal((await run('echo Hello | tr a-z A-Z')).out, 'HELLO\n');
  assert.equal((await run('echo "a  b   c" | tr -s " "')).out, 'a b c\n');
  assert.equal((await run('wc -l < /a.txt')).out, '3\n');
  assert.equal((await run('sort -t, -k2 -n /data.csv | head -2 | tail -1')).out, 'fig,1,4\n');
});

test('sed', async () => {
  assert.equal((await run("sed 's/o/0/g' /a.txt")).out, '0ne\ntw0\nthree\n');
  assert.equal((await run("sed -n '2,3p' /a.txt")).out, 'two\nthree\n');
  assert.equal((await run("sed '/two/d; s/^/> /' /a.txt")).out, '> one\n> three\n');
  assert.equal((await run("echo 'john smith' | sed -E 's/(\\w+) (\\w+)/\\2, \\1/'")).out, 'smith, john\n');
  assert.equal((await run("sed '$!d' /a.txt")).out, 'three\n');
});

test('awk', async () => {
  assert.equal((await run("awk -F, 'NR>1 { s += $2 * $3 } END { printf \"%.2f\\n\", s }' /data.csv")).out, '13.50\n');
  assert.equal((await run("awk -F, 'NR>1 && $2 > 2 { print $1 }' /data.csv")).out, 'apple\npear\n');
  assert.equal((await run("echo 'a b a c b a' | awk '{ for (i=1;i<=NF;i++) n[$i]++ } END { for (k in n) print k, n[k] }' | sort")).out, 'a 3\nb 2\nc 1\n');
  assert.equal((await run("awk 'BEGIN { x = \"hello world\"; gsub(/o/, \"0\", x); print toupper(substr(x, 1, 5)), length(x) }'")).out, 'HELL0 11\n');
  assert.equal((await run("awk 'function sq(n) { return n*n } BEGIN { print sq(7) }'")).out, '49\n');
  assert.equal((await run("awk '/two/,/three/' /a.txt")).out, 'two\nthree\n');
});

test('printf / seq / jq / diff / column / xargs', async () => {
  assert.equal((await run('printf "%-5s|%05.1f|%x\\n" ab 3.14159 255')).out, 'ab   |003.1|ff\n');
  assert.equal((await run('printf "%s\\n" a b')).out, 'a\nb\n');
  assert.equal((await run('seq -s, 1 3')).out, '1,2,3\n');
  assert.equal((await run(`echo '{"items":[{"t":"a","done":true},{"t":"b","done":false}]}' | jq -r '.items[] | select(.done == false) | .t'`)).out, 'b\n');
  assert.equal((await run(`echo '[3,1,2]' | jq -c 'sort'`)).out, '[1,2,3]\n');
  const d = await run('diff /a.txt /b.txt');
  assert.equal(d.st, 1);
  assert.equal(d.out, '2c2\n< two\n---\n> 2\n3a4\n> four\n');
  assert.equal((await run('diff /a.txt /a.txt; echo $?')).out, '0\n');
  assert.equal((await run('echo "a bb ccc" | xargs -n 1 echo x')).out, 'x a\nx bb\nx ccc\n');
});
