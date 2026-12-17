import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHANNEL = path.join(ROOT, 'channel', 'bin', 'channel.mjs');

function fakeScript(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body, 'utf8');
  return file;
}

function runChannel(args, env = {}) {
  return spawnSync(process.execPath, [CHANNEL, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env, ...env },
  });
}

test('channel capabilities lists read-only actions', () => {
  const r = runChannel(['capabilities']);
  assert.equal(r.status, 0);
  const data = JSON.parse(r.stdout);
  assert.equal(data.name, 'channel');
  assert.equal(data.actions['51job'].inbox.write, false);
  assert.equal(data.actions.zhaopin.inbox.write, false);
  assert.match(data.actions['51job'].inbox.note, /人才沟通/);
});

test('channel 51job inbox wraps job51 list and filters unread', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-test-'));
  const fake = fakeScript(
    dir,
    'job51.mjs',
    `const args = process.argv.slice(2);
if (!args.includes('inbox') || !args.includes('list')) process.exit(9);
console.log(JSON.stringify([
  { cid: 'c1', kind: 'chat', name: '张三', job: '岗位A', badge: 2, time: '10:00', snippet: '你好' },
  { cid: 'c2', kind: 'chat', name: '李四', job: '岗位B', badge: 0, time: '09:00', snippet: '已读' }
]));`,
  );
  const r = runChannel(['51job', 'inbox', '--unread'], { CHANNEL_JOB51_BIN: fake });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, true);
  assert.equal(env.channel, '51job');
  assert.equal(env.action, 'inbox');
  assert.equal(env.data.length, 1);
  assert.equal(env.data[0].cid, 'c1');
  assert.equal(env.meta.total, 1);
});

test('channel zhaopin inbox passes envelope through and filters unread', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-test-'));
  const fake = fakeScript(
    dir,
    'zhaopin.mjs',
    `const args = process.argv.slice(2);
if (args[0] !== 'im' || args[1] !== 'status') process.exit(9);
console.log(JSON.stringify({
  schemaVersion: 1, ok: true, channel: 'zhaopin', action: 'im status',
  data: { rows: 2, items: [
    { index: 0, name: '张三', unread: 2, candidateId: 'z1', idQuality: 'strong' },
    { index: 1, name: '李四', unread: 0, candidateId: null, idQuality: 'weak' }
  ] },
  meta: { total: 2, hasMore: null, stopReason: 'current-page' }, error: null
}));`,
  );
  const r = runChannel(['zhaopin', 'inbox', '--unread'], { CHANNEL_ZHAOPIN_BIN: fake });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, true);
  assert.equal(env.channel, 'zhaopin');
  assert.equal(env.data.items.length, 1);
  assert.equal(env.data.items[0].candidateId, 'z1');
  assert.equal(env.meta.stopReason, 'filtered-unread');
  assert.equal(env.meta.unreadTotal, 2);
});

test('zhaopin --envelope returns error envelope without opening browser', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'zhaopin', 'bin', 'zhaopin.mjs'), 'search', '--envelope'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(r.status, 2);
  const env = JSON.parse(r.stdout);
  assert.equal(env.schemaVersion, 1);
  assert.equal(env.ok, false);
  assert.equal(env.channel, 'zhaopin');
  assert.equal(env.action, 'search');
  assert.equal(env.error.code, 2);
});

test('channel maps job51 selector exit 3 to unified exit 6', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-test-'));
  const fake = fakeScript(dir, 'job51-fail.mjs', `console.error('选择器失效'); process.exit(3);`);
  const r = runChannel(['51job', 'inbox'], { CHANNEL_JOB51_BIN: fake });
  assert.equal(r.status, 6);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, false);
  assert.equal(env.error.code, 6);
  assert.equal(env.error.kind, 'selector_or_page');
  assert.equal(env.meta.sourceExit, 3);
});


test('channel zhaopin inbox routes --exclude-weakening to bounded im list and preserves child meta', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'channel-test-'));
  const fake = fakeScript(
    dir,
    'zhaopin-weakening.mjs',
    `const args = process.argv.slice(2);
if (args[0] !== 'im' || args[1] !== 'list') process.exit(9);
if (!args.includes('--exclude-weakening')) process.exit(8);
console.log(JSON.stringify({
  schemaVersion: 1, ok: true, channel: 'zhaopin', action: 'im list',
  data: { rows: 1, unreadRows: 1, unreadTotal: 1, items: [{ index: 0, candidateId: 'z1', name: '张三', unread: 1, time: '09:30' }] },
  meta: { total: 1, hasMore: false, stopReason: 'weakening-boundary', excludeWeakening: true },
  error: null
}));`,
  );
  const r = runChannel(['zhaopin', 'inbox', '--exclude-weakening'], { CHANNEL_ZHAOPIN_BIN: fake });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, true);
  assert.equal(env.meta.stopReason, 'weakening-boundary');
});
