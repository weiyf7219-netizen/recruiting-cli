import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  paceAcquire,
  readPaceState,
  PaceLimitError,
  PACE_MIN_INTERVAL_MS,
  PACE_JITTER_MS,
} from '../zhaopin/lib/pacing.mjs';
import { parseDetailIndices, runDetailBatch } from '../zhaopin/lib/detail-batch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZHAOPIN = path.join(ROOT, 'zhaopin', 'bin', 'zhaopin.mjs');

function makeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhaopin-pace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 本地中午的时间戳，避开零点/日界 */
function localNoon() {
  return new Date(2026, 11, 28, 12, 0, 0).getTime();
}

function runNode(args, env = {}) {
  return spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env, ...env },
  });
}

test('parseDetailIndices: 逗号/空白分隔、去重保序；非法值报错', () => {
  assert.deepEqual(parseDetailIndices('0,2,5,2'), [0, 2, 5]);
  assert.deepEqual(parseDetailIndices(' 1，3  4 '), [1, 3, 4]);
  for (const bad of ['', 'a', '-1', '1.5', '1,a']) {
    assert.throws(() => parseDetailIndices(bad), /--indices/);
  }
});

test('runDetailBatch: 每个序号前先节流，单条失败继续，汇总结果', async () => {
  const events = [];
  const { results, paceStopped } = await runDetailBatch({
    indices: [0, 1, 2],
    pace: async () => { events.push('pace'); },
    openOne: async (index) => {
      events.push(`open:${index}`);
      if (index === 1) throw new Error('未找到第 1 张卡');
      return { index, name: `候选人${index}` };
    },
    isFatal: () => false,
  });
  assert.deepEqual(events, ['pace', 'open:0', 'pace', 'open:1', 'pace', 'open:2']);
  assert.equal(results.length, 3);
  assert.equal(results[0].ok, true);
  assert.equal(results[1].ok, false);
  assert.match(results[1].error, /未找到/);
  assert.equal(results[2].ok, true);
  assert.equal(paceStopped, null);
});

test('runDetailBatch: isFatal 命中时立即抛错', async () => {
  await assert.rejects(
    () => runDetailBatch({
      indices: [0, 1],
      pace: async () => {},
      openOne: async (index) => {
        if (index === 1) throw new Error('操作频繁，疑似风控');
        return { index };
      },
      isFatal: (message) => /风控/.test(message),
    }),
    /风控/,
  );
});

test('runDetailBatch: 节流上限触发时停止后续并带回 paceStopped', async () => {
  let paces = 0;
  const opened = [];
  const { results, paceStopped } = await runDetailBatch({
    indices: [0, 1, 2],
    pace: async () => {
      paces += 1;
      if (paces === 2) throw new PaceLimitError('本地节流：已到上限');
    },
    openOne: async (index) => { opened.push(index); return { index }; },
  });
  assert.deepEqual(opened, [0]);
  assert.equal(results.length, 1);
  assert.match(paceStopped, /本地节流/);
});

test('pace: 首次不等待，二次按 10–15s 间隔等待', async (t) => {
  const dir = makeDir(t);
  const base = localNoon();
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };

  await paceAcquire('detail', { dir, now: base, sleep, random: () => 0.5 });
  assert.deepEqual(sleeps, []);
  assert.deepEqual(readPaceState(dir).calls, [new Date(base).toISOString()]);

  await paceAcquire('detail', { dir, now: base + 1000, sleep, random: () => 0.5 });
  assert.deepEqual(sleeps, [PACE_MIN_INTERVAL_MS + Math.floor(PACE_JITTER_MS * 0.5) - 1000]);
  const calls = readPaceState(dir).calls;
  assert.equal(calls.length, 2);
  assert.equal(calls[1], new Date(base + 1000 + sleeps[0]).toISOString());
});

test('pace: 间隔足够时不等待', async (t) => {
  const dir = makeDir(t);
  const base = localNoon();
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };

  await paceAcquire('detail', { dir, now: base, sleep, random: () => 0 });
  await paceAcquire('detail', { dir, now: base + PACE_MIN_INTERVAL_MS + PACE_JITTER_MS, sleep, random: () => 1 });
  assert.deepEqual(sleeps, []);
  assert.equal(readPaceState(dir).calls.length, 2);
});

test('pace: 不设小时/日上限——300 条历史记录仍可继续', async (t) => {
  const dir = makeDir(t);
  const base = localNoon();
  const calls = Array.from({ length: 300 }, (_, i) => new Date(base - (300 - i) * 1000).toISOString());
  fs.writeFileSync(path.join(dir, 'pace.json'), JSON.stringify({ version: 1, calls }));
  const sleeps = [];
  await paceAcquire('detail', { dir, now: base, sleep: async (ms) => { sleeps.push(ms); }, random: () => 0 });
  assert.equal(sleeps.length, 1, '只按间隔等待，不因条数拦截');
  assert.equal(readPaceState(dir).calls.length, 301);
});

test('pace: 状态文件损坏时重置而不是阻塞', async (t) => {
  const dir = makeDir(t);
  const base = localNoon();
  fs.writeFileSync(path.join(dir, 'pace.json'), '{broken json');
  await paceAcquire('detail', { dir, now: base, sleep: async () => {}, random: () => 0 });
  assert.deepEqual(readPaceState(dir).calls, [new Date(base).toISOString()]);
});

test('detail --indices: 不带 --confirm 只输出 dry-run 计划，不连浏览器', () => {
  const r = runNode([ZHAOPIN, 'detail', '--indices', '0,2,2']);
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.dryRun, true);
  assert.deepEqual(data.indices, [0, 2]);
  assert.equal(data.count, 2);
});

test('detail --indices: 非法参数或与写动作混用在访问浏览器前拒绝', () => {
  for (const args of [
    ['detail', '--indices', 'a', '--confirm'],
    ['detail', '--indices', '0', '--index', '1', '--confirm'],
    ['detail', '--indices', '0', '--greet', '--name', '张三', '--confirm'],
    ['detail', '--indices', '0', '--close', '--confirm'],
  ]) {
    const r = runNode([ZHAOPIN, ...args]);
    assert.notEqual(r.status, 0, args.join(' '));
    assert.equal(r.stdout, '', args.join(' '));
  }
});
