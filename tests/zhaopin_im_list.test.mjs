import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  createImListAccumulator,
  imRowKey,
  selectImListRows,
  summarizeImItems,
  validateImListOptions,
} from '../zhaopin/lib/im-list.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZHAOPIN = path.join(ROOT, 'zhaopin', 'bin', 'zhaopin.mjs');
const CHANNEL = path.join(ROOT, 'channel', 'bin', 'channel.mjs');

function runNode(args, env = {}) {
  return spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env, ...env },
  });
}

test('im list accumulator dedupes virtual rows across scroll and stops at limit', () => {
  const acc = createImListAccumulator({ limit: 3 });
  assert.equal(acc.addRows([
    { index: 0, candidateId: 'a', name: 'A', job: '岗位A', unread: 1 },
    { index: 1, candidateId: 'b', name: 'B', job: '岗位B', unread: 2 },
  ]), 2);
  assert.equal(acc.reachedLimit(), false);
  // 滚动后虚拟列表重复渲染 a，不应重复计入
  assert.equal(acc.addRows([
    { index: 0, candidateId: 'b', name: 'B', job: '岗位B', unread: 2 },
    { index: 1, candidateId: 'c', name: 'C', job: '岗位C', unread: 1 },
    { index: 2, candidateId: 'd', name: 'D', job: '岗位D', unread: 1 },
  ]), 1);
  assert.equal(acc.reachedLimit(), true);
  const items = acc.items();
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((it) => it.candidateId), ['a', 'b', 'c']);
  assert.deepEqual(items.map((it) => it.index), [0, 1, 2]);
  assert.equal(items[0].domIndex, 0);
});

test('im row key uses stable candidateId before weak candidateKey', () => {
  assert.equal(imRowKey({ candidateId: 'z1', candidateKey: 'zhaopin:weak:x' }), 'id:z1');
  assert.equal(imRowKey({ candidateId: null, candidateKey: 'zhaopin:weak:x' }), 'key:zhaopin:weak:x');
  assert.match(imRowKey({ name: ' 张 三 ', job: '岗位', time: '10:00', msg: 'hi' }), /^weak:/);
});

test('im list summary computes unread rows and unread message total', () => {
  const s = summarizeImItems([
    { index: 0, candidateId: 'a', unread: 2 },
    { index: 1, candidateId: 'b', unread: 0 },
    { index: 2, candidateId: 'c', unread: 3 },
  ]);
  assert.equal(s.rows, 3);
  assert.equal(s.unreadRows, 2);
  assert.equal(s.unreadTotal, 5);
  assert.equal(s.firstUnread.candidateId, 'a');
});

test('im list can exclude weakening historical unread and stop at first boundary', () => {
  const items = [
    { index: 0, candidateId: 'a', unread: 2, unreadState: 'active' },
    { index: 1, candidateId: 'b', unread: 0, unreadState: 'none' },
    { index: 2, candidateId: 'c', unread: 1, unreadState: 'active' },
    { index: 3, candidateId: 'old', unread: 9, unreadState: 'weakening', isWeakening: true },
    { index: 4, candidateId: 'later', unread: 3, unreadState: 'active' },
  ];
  const picked = selectImListRows(items, { unread: true, excludeWeakening: true });
  assert.deepEqual(picked.rows.map((it) => it.candidateId), ['a', 'c']);
  assert.equal(picked.boundary, true);

  const all = selectImListRows(items, { unread: true, excludeWeakening: false });
  assert.deepEqual(all.rows.map((it) => it.candidateId), ['a', 'c', 'old', 'later']);
  assert.equal(all.boundary, false);

  const summary = summarizeImItems(items);
  assert.equal(summary.unreadRows, 4);
  assert.equal(summary.activeUnreadRows, 3);
  assert.equal(summary.weakeningRows, 1);
  assert.equal(summary.weakeningUnreadTotal, 9);
});

test('im list option validation rejects non-positive limits', () => {
  assert.deepEqual(validateImListOptions({}), {
    limit: 50,
    maxScrolls: 120,
    unread: false,
    excludeWeakening: false,
  });
  assert.deepEqual(validateImListOptions({ limit: 10, maxScrolls: 20, unread: true, excludeWeakening: true }), {
    limit: 10,
    maxScrolls: 20,
    unread: true,
    excludeWeakening: true,
  });
  assert.throws(() => validateImListOptions({ limit: 0 }), /--limit/);
  assert.throws(() => validateImListOptions({ limit: 1.5 }), /--limit/);
  assert.throws(() => validateImListOptions({ maxScrolls: 0 }), /--max-scrolls/);
});

test('zhaopin capabilities and help expose read-only im list', () => {
  const cap = runNode([ZHAOPIN, 'capabilities']);
  assert.equal(cap.status, 0, cap.stderr);
  const parsed = JSON.parse(cap.stdout);
  assert.equal(parsed.commands['im list'].write, false);
  assert.match(parsed.commands['im list'].note, /--unread/);

  const help = runNode([ZHAOPIN, '--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /im list \[--unread\] \[--exclude-weakening\] \[--limit N\]/);
});

test('zhaopin im list invalid limit fails as argument error without browser', () => {
  const r = runNode([ZHAOPIN, 'im', 'list', '--limit', '0', '--envelope']);
  assert.equal(r.status, 2, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, false);
  assert.equal(env.channel, 'zhaopin');
  assert.equal(env.action, 'im list');
  assert.equal(env.error.code, 2);
});

test('channel zhaopin inbox with limit routes to im list and keeps stopReason', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhaopin-list-test-'));
  const fake = path.join(dir, 'zhaopin-fake.mjs');
  fs.writeFileSync(
    fake,
    `const args = process.argv.slice(2);
if (args[0] !== 'im' || args[1] !== 'list') process.exit(9);
if (!args.includes('--unread') || !args.includes('--limit') || !args.includes('5')) process.exit(8);
console.log(JSON.stringify({
  schemaVersion: 1, ok: true, channel: 'zhaopin', action: 'im list',
  data: {
    rows: 2, unreadRows: 2, unreadTotal: 3,
    items: [
      { index: 0, candidateId: 'z1', candidateKey: 'zhaopin:z1', idQuality: 'strong', name: '张三', job: '岗位A', unread: 2 },
      { index: 1, candidateId: 'z2', candidateKey: 'zhaopin:z2', idQuality: 'strong', name: '李四', job: '岗位B', unread: 1 }
    ],
    firstUnread: { index: 0, candidateId: 'z1', name: '张三', unread: 2 }
  },
  meta: { total: 2, hasMore: true, stopReason: 'limit', unreadOnly: true },
  error: null
}));`,
    'utf8',
  );
  const r = runNode([CHANNEL, 'zhaopin', 'inbox', '--unread', '--limit', '5'], {
    CHANNEL_ZHAOPIN_BIN: fake,
  });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, true);
  assert.equal(env.action, 'inbox');
  assert.equal(env.data.items.length, 2);
  assert.equal(env.meta.stopReason, 'limit');
  assert.equal(env.meta.hasMore, true);
});


