import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPageArgs } from '../job51/src/commands/search.mjs';

test('job51 search: extracts --page and preserves official search arguments', () => {
  assert.deepEqual(extractPageArgs(['搜索词', '--city', '深圳', '--page', '3', '--json']), {
    page: 3,
    args: ['搜索词', '--city', '深圳', '--json'],
  });
  assert.deepEqual(extractPageArgs(['--page=2', '搜索词', '--city=深圳']), {
    page: 2,
    args: ['搜索词', '--city=深圳'],
  });
  assert.deepEqual(extractPageArgs(['搜索词']), { page: 1, args: ['搜索词'] });
});

test('job51 search: rejects invalid --page', () => {
  assert.throws(() => extractPageArgs(['搜索词', '--page', '0']), /正整数/);
  assert.throws(() => extractPageArgs(['搜索词', '--page', 'abc']), /正整数/);
  assert.throws(() => extractPageArgs(['搜索词', '--page']), /正整数/);
});
