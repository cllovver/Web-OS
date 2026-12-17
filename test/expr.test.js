import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, format, looksMath } from '../public/js/core/expr.js';

test('expr: arithmetic and precedence', () => {
  assert.equal(evaluate('2+3*4'), 14);
  assert.equal(evaluate('(2+3)*4'), 20);
  assert.equal(evaluate('2^3^2'), 512);
  assert.equal(evaluate('-2^2'), -4);
  assert.equal(evaluate('10 % 3'), 1);
  assert.equal(evaluate('50%'), 0.5);
  assert.equal(evaluate('200*15%'), 30);
  assert.equal(evaluate('5!'), 120);
  assert.equal(evaluate('2pi'), 2 * Math.PI);
  assert.equal(evaluate('3(4+1)'), 15);
  assert.equal(evaluate('1,5*2'), 3);
  assert.equal(evaluate('6÷2×3'), 9);
});
test('expr: functions, degrees, bitwise', () => {
  assert.equal(evaluate('sqrt(16)+abs(-2)'), 6);
  assert.equal(evaluate('sin(30)', { deg: true }), 0.49999999999999994);
  assert.equal(format(evaluate('sin(30)', { deg: true })), '0.5');
  assert.equal(evaluate('max(1, 7, 3)'), 7);
  assert.equal(evaluate('0xff & 0b1010'), 10);
  assert.equal(evaluate('1 << 4 | 1'), 17);
  assert.equal(evaluate('x*2', { vars: { x: 21 } }), 42);
});
test('expr: errors and helpers', () => {
  assert.throws(() => evaluate('1/0'), /деление на ноль/);
  assert.throws(() => evaluate('2+'), /оборвано/);
  assert.throws(() => evaluate('foo(1)'), /неизвестное имя/);
  assert.throws(() => evaluate('alert(1);'), /непонятный символ|неизвестное/);
  assert.equal(format(0.1 + 0.2), '0.3');
  assert.equal(format(1 / 3), '0.333333333333');
  assert.ok(looksMath('2+2'));
  assert.ok(!looksMath('привет'));
  assert.ok(!looksMath('notes'));
});
