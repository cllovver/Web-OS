import test from 'node:test';
import assert from 'node:assert/strict';

const { expandHistory } = await import('../public/js/apps/terminal.js');

test('history expansion', () => {
  const h = ['ls -la', 'echo one two', 'grep x file.txt'];
  assert.equal(expandHistory('!!', h), 'grep x file.txt');
  assert.equal(expandHistory('sudo !!', h), 'sudo grep x file.txt');
  assert.equal(expandHistory('!1', h), 'ls -la');
  assert.equal(expandHistory('!-2', h), 'echo one two');
  assert.equal(expandHistory('!ec', h), 'echo one two');
  assert.equal(expandHistory('cat !$', h), 'cat file.txt');
  assert.equal(expandHistory('^x^y', h), 'grep y file.txt');
  assert.equal(expandHistory("echo '!!' [ a != b ]", h), "echo '!!' [ a != b ]");
  assert.equal(expandHistory('echo hi!', h), 'echo hi!');
  assert.throws(() => expandHistory('!zzz', h), /событие не найдено/);
});
