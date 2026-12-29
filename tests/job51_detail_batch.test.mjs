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
} from '../job51/src/core/pacing.mjs';
import { readResumeIdsFile, runDetailBatch } from '../job51/src/core/detail-batch.mjs';
import { parseSearchArgs } from '../job51/src/lib/search-filters.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const JOB51 = path.join(ROOT, 'job51', 'bin', 'job51.mjs');

function makeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'job51-pace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function localNoon() {
  return new Date(2026, 11, 28, 12, 0, 0).getTime();
}

function runJob51(args, env = {}) {
  return spawnSync(process.execPath, [JOB51, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env, JOB51_PORT: '9', ...env },
  });
}

test('job51 search: parseSearchArgs 支持 --pages，未传时输出结构不变', () => {
  assert.deepEqual(parseSearchArgs(['工程师', '--page', '2', '--pages', '3']), {
    page: 2,
    keyword: '工程师',
    filters: {},
    position: undefined,
    pages: 3,
  });
  assert.equal('pages' in parseSearchArgs(['工程师']), false);
  assert.throws(() => parseSearchArgs(['工程师', '--pages', '0']), /--pages 必须是正整数/);
  assert.throws(() => parseSearchArgs(['工程师', '--pages', 'x']), /--pages 必须是正整数/);
});

test('readResumeIdsFile: 忽略空行与注释、去重保序；缺失/空文件报错', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'job51-ids-'));
  try {
    const file = path.join(dir, 'ids.txt');
    fs.writeFileSync(file, '\uFEFF 111 \n# 注释\n\n222 # 行内注释\n111\n333\n');
    assert.deepEqual(readResumeIdsFile(file), ['111', '222', '333']);

    const empty = path.join(dir, 'empty.txt');
    fs.writeFileSync(empty, '# only comment\n\n');
    assert.throws(() => readResumeIdsFile(empty), /简历 ID 文件为空/);
    assert.throws(() => readResumeIdsFile(path.join(dir, 'nope.txt')), /无法读取简历 ID 文件/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runDetailBatch: 每份前先节流、单条失败继续、isFatal 立即抛、节流上限停止', async () => {
  const events = [];
  const { results, paceStopped } = await runDetailBatch({
    ids: ['a', 'b', 'c'],
    pace: async () => { events.push('pace'); },
    openOne: async (id) => {
      events.push(`open:${id}`);
      if (id === 'b') throw new Error('简历不存在');
      return { resumeId: id, chars: 100 };
    },
    isFatal: () => false,
  });
  assert.deepEqual(events, ['pace', 'open:a', 'pace', 'open:b', 'pace', 'open:c']);
  assert.equal(results.length, 3);
  assert.equal(results[0].ok, true);
  assert.equal(results[1].ok, false);
  assert.match(results[1].error, /简历不存在/);
  assert.equal(results[2].ok, true);
  assert.equal(paceStopped, null);

  await assert.rejects(
    () => runDetailBatch({
      ids: ['a', 'b'],
      pace: async () => {},
      openOne: async (id) => {
        if (id === 'b') throw new Error('安全验证');
        return { resumeId: id };
      },
      isFatal: (message) => /安全验证/.test(message),
    }),
    /安全验证/,
  );

  let paces = 0;
  const opened = [];
  const stopped = await runDetailBatch({
    ids: ['a', 'b'],
    pace: async () => {
      paces += 1;
      if (paces === 2) throw new PaceLimitError('本地节流：已到上限');
    },
    openOne: async (id) => { opened.push(id); return { resumeId: id }; },
  });
  assert.deepEqual(opened, ['a']);
  assert.match(stopped.paceStopped, /本地节流/);
});

test('pace: 首次不等待，二次按 20–35s 间隔等待；间隔足够不等待', async (t) => {
  const dir = makeDir(t);
  const base = localNoon();
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };

  await paceAcquire('inspect', { dir, now: base, sleep, random: () => 0.5 });
  assert.deepEqual(sleeps, []);
  await paceAcquire('inspect', { dir, now: base + 1000, sleep, random: () => 0.5 });
  assert.deepEqual(sleeps, [PACE_MIN_INTERVAL_MS + Math.floor(PACE_JITTER_MS * 0.5) - 1000]);
  assert.equal(readPaceState(dir).calls.length, 2);

  const sleeps2 = [];
  await paceAcquire('inspect', { dir, now: base + 120_000, sleep: async (ms) => { sleeps2.push(ms); }, random: () => 1 });
  assert.deepEqual(sleeps2, []);
});

test('pace: 不设小时/日上限——300 条历史记录仍可继续', async (t) => {
  const dir = makeDir(t);
  const base = localNoon();
  const calls = Array.from({ length: 300 }, (_, i) => new Date(base - (300 - i) * 1000).toISOString());
  fs.writeFileSync(path.join(dir, 'pace.json'), JSON.stringify({ version: 1, calls }));
  const sleeps = [];
  await paceAcquire('inspect', { dir, now: base, sleep: async (ms) => { sleeps.push(ms); }, random: () => 0 });
  assert.equal(sleeps.length, 1, '只按间隔等待，不因条数拦截');
  assert.equal(readPaceState(dir).calls.length, 301);
});

test('job51 inspect: 参数校验与文件错误在连接浏览器前退出 2', (t) => {
  const dir = makeDir(t);
  const idsFile = path.join(dir, 'ids.txt');
  fs.writeFileSync(idsFile, '111\n');

  let r = runJob51(['inspect', '--resume-id', '111', '--resume-ids-file', idsFile]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /只能二选一/);

  r = runJob51(['inspect']);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /需要 --resume-id/);

  r = runJob51(['inspect', '--resume-ids-file', path.join(dir, 'missing.txt')]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /无法读取简历 ID 文件/);

  r = runJob51(['search', '工程师', '--pages', '0']);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /--pages 必须是正整数/);
});
