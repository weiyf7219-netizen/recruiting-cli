import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  createImListAccumulator,
  dedupeImRows,
  imRowKey,
  mapImVirtualRows,
  matchImRows,
  matchImRowsByName,
  mergeImVirtualWithDom,
  selectImListRows,
  sliceImListWindow,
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

test('im match by name prefers exact match then substring', () => {
  const rows = [
    { index: 0, name: '张三丰', job: 'A' },
    { index: 1, name: '张三', job: 'B' },
    { index: 2, name: '李四', job: 'C' },
  ];
  assert.deepEqual(matchImRowsByName(rows, '张三').map((r) => r.index), [1]);
  assert.deepEqual(matchImRowsByName(rows, '张').map((r) => r.index), [0, 1]);
  assert.deepEqual(matchImRowsByName(rows, '不存在'), []);
});

test('im match by candidateId is exact and takes priority over name', () => {
  const rows = [
    { index: 0, candidateId: 'id-1', name: '张三', job: 'A' },
    { index: 1, candidateId: 'id-2', name: '张三', job: 'B' },
    { index: 2, candidateId: null, name: '李四', job: 'C' },
  ];
  assert.deepEqual(matchImRows(rows, { candidateId: 'id-2' }).map((r) => r.index), [1]);
  assert.deepEqual(matchImRows(rows, { candidateId: 'id-1', name: '李四' }).map((r) => r.index), [0]);
  assert.deepEqual(matchImRows(rows, { candidateId: 'missing' }), []);
  assert.deepEqual(matchImRows(rows, { name: '张三' }).map((r) => r.index), [0, 1]);
  assert.deepEqual(matchImRows(rows, {}), []);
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
    offset: 0,
    maxScrolls: 120,
    unread: false,
    excludeWeakening: false,
  });
  assert.deepEqual(validateImListOptions({ limit: 10, offset: 20, maxScrolls: 30, unread: true, excludeWeakening: true }), {
    limit: 10,
    offset: 20,
    maxScrolls: 30,
    unread: true,
    excludeWeakening: true,
  });
  assert.throws(() => validateImListOptions({ limit: 0 }), /--limit/);
  assert.throws(() => validateImListOptions({ limit: 1.5 }), /--limit/);
  assert.throws(() => validateImListOptions({ offset: -1 }), /--offset/);
  assert.throws(() => validateImListOptions({ offset: 1.5 }), /--offset/);
  assert.throws(() => validateImListOptions({ maxScrolls: 0 }), /--max-scrolls/);
});

test('im list maps virtual-list dataSources rows with unread and weakening state', () => {
  const rows = mapImVirtualRows([
    { sessionId: 'newGreeting', showNewMsg: true },
    {
      resumeNumber: 'r-001',
      name: '张三',
      jobTitle: '硬件工程师',
      lastSentence: '你好',
      lastTime: '10:00',
      unreadCount: 2,
    },
    {
      resumeNumber: 'r-002',
      candidate: { candidateName: '李四', desiredJob: '嵌入式工程师' },
      session: { lastMsg: '在吗', updateTime: '09:30', unreadNum: 3, unreadType: 'weakening' },
    },
    {
      resumeId: 'r-003',
      userName: '王五',
      unreadCount: 0,
    },
    { sessionId: 'loading', loading: false, hasMore: true },
  ]);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.candidateId), ['r-001', 'r-002', 'r-003']);
  assert.equal(rows[0].candidateKey, 'zhaopin:r-001');
  assert.equal(rows[0].idQuality, 'strong');
  assert.equal(rows[0].unread, 2);
  assert.equal(rows[0].unreadState, 'active');
  assert.equal(rows[0].isWeakening, false);
  assert.equal(rows[1].name, '李四');
  assert.equal(rows[1].job, '嵌入式工程师');
  assert.equal(rows[1].msg, '在吗');
  assert.equal(rows[1].time, '09:30');
  assert.equal(rows[1].unread, 3);
  assert.equal(rows[1].unreadState, 'weakening');
  assert.equal(rows[1].isWeakening, true);
  assert.equal(rows[2].unread, 0);
  assert.equal(rows[2].unreadState, 'none');
});

test('im list maps platform unreadReminderType WEAK/STRONG to weakening state', () => {
  const rows = mapImVirtualRows([
    { sessionId: 's1', resumeNumber: 'r1', name: 'A', unreadCount: 1, unreadReminderType: 'STRONG' },
    { sessionId: 's2', resumeNumber: 'r2', name: 'B', unreadCount: 2, unreadReminderType: 'WEAK' },
  ]);
  assert.equal(rows[0].isWeakening, false);
  assert.equal(rows[0].unreadState, 'active');
  assert.equal(rows[1].isWeakening, true);
  assert.equal(rows[1].unreadState, 'weakening');
});

test('im list merges virtual rows with visible DOM rows for accurate unread/weakening flags', () => {
  const virtualRows = mapImVirtualRows([
    { resumeNumber: 'r-1', name: '张三', jobTitle: '岗位A', unreadCount: 1 },
    { resumeNumber: 'r-2', name: '李四', jobTitle: '岗位B', unreadCount: 1 },
  ]);
  const merged = mergeImVirtualWithDom(virtualRows, [
    { candidateId: 'r-2', candidateKey: 'zhaopin:r-2', name: '李四', job: '岗位B', unread: 0, isWeakening: false, unreadState: 'none' },
  ]);
  assert.equal(merged[1].unread, 0);
  assert.equal(merged[1].unreadState, 'none');
  assert.equal(merged[0].unread, 1);
});

test('im list dedupes and slices window with offset/limit while reindexing', () => {
  const rows = [
    { index: 0, candidateId: 'a', name: 'A', job: 'J', unread: 1 },
    { index: 1, candidateId: 'b', name: 'B', job: 'J', unread: 1 },
    { index: 2, candidateId: 'a', name: 'A', job: 'J', unread: 1 },
    { index: 3, candidateId: 'c', name: 'C', job: 'J', unread: 1 },
    { index: 4, candidateId: 'd', name: 'D', job: 'J', unread: 1 },
  ];
  const full = dedupeImRows(rows);
  assert.deepEqual(full.map((r) => r.candidateId), ['a', 'b', 'c', 'd']);
  const page = sliceImListWindow(full, { offset: 1, limit: 2 });
  assert.deepEqual(page.map((r) => r.candidateId), ['b', 'c']);
  assert.deepEqual(page.map((r) => r.index), [0, 1]);
  assert.deepEqual(page.map((r) => r.domIndex), [1, 3]);
});

test('zhaopin capabilities and help expose read-only im list', () => {
  const cap = runNode([ZHAOPIN, 'capabilities']);
  assert.equal(cap.status, 0, cap.stderr);
  const parsed = JSON.parse(cap.stdout);
  assert.equal(parsed.commands['im list'].write, false);
  assert.match(parsed.commands['im list'].note, /--unread/);
  assert.match(parsed.commands['im list'].note, /--offset/);
  assert.match(parsed.commands['im list'].note, /complete=false/);

  assert.equal(parsed.commands['im detail'].write, true);
  assert.match(parsed.commands['im detail'].note, /查看详情/);

  const help = runNode([ZHAOPIN, '--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /im list \[--unread\] \[--exclude-weakening\] \[--limit N\]/);
  assert.match(help.stdout, /--offset N/);
  assert.match(help.stdout, /im detail --name <姓名>/);
  assert.match(help.stdout, /--candidate-id/);
  assert.match(help.stdout, /scrollToIndex|索引直跳/);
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

test('channel zhaopin inbox with offset routes to im list', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhaopin-offset-test-'));
  const fake = path.join(dir, 'zhaopin-fake.mjs');
  fs.writeFileSync(
    fake,
    `const args = process.argv.slice(2);
if (args[0] !== 'im' || args[1] !== 'list') process.exit(9);
const oi = args.indexOf('--offset');
if (oi < 0 || args[oi + 1] !== '12') process.exit(8);
console.log(JSON.stringify({
  schemaVersion: 1, ok: true, channel: 'zhaopin', action: 'im list',
  data: { rows: 1, unreadRows: 1, unreadTotal: 1, items: [{ index: 0, candidateId: 'z9', name: '赵六', unread: 1 }] },
  meta: { total: 1, hasMore: true, complete: false, stopReason: 'limit', offset: 12, nextOffset: 13 },
  error: null
}));`,
    'utf8',
  );
  const r = runNode([CHANNEL, 'zhaopin', 'inbox', '--offset', '12', '--limit', '1'], {
    CHANNEL_ZHAOPIN_BIN: fake,
  });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, true);
  assert.equal(env.action, 'inbox');
  assert.equal(env.meta.stopReason, 'limit');
  assert.equal(env.meta.nextOffset, 13);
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


