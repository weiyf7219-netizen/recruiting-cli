import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dateKey, isoDateKey } from '../beisen/src/time.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'beisen/bin/beisen.mjs');
const JOB_ID = '00000000-0000-0000-0000-000000000001';
const CHANNEL_ID = '00000000-0000-0000-0000-000000000002';

function run(args, opts = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
    ...opts,
  });
  return r;
}

function runAsync(args, opts = {}) {
  const { timeout = 20_000, ...spawnOpts } = opts;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], { cwd: ROOT, ...spawnOpts });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`命令超时：${args.join(' ')}`));
    }, timeout);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ status: code, signal, stdout, stderr });
    });
  });
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

async function startServer(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    for await (const chunk of req) raw += chunk;
    let json = null;
    try {
      json = raw ? JSON.parse(raw) : null;
    } catch {
      /* 非 JSON 请求 */
    }
    const entry = { method: req.method, url: req.url, raw, json };
    requests.push(entry);
    try {
      await handler(req, res, entry, requests);
    } catch (e) {
      sendJson(res, 500, { code: 500, message: e.message });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function makeEnv({ host = 'https://example.invalid' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beisen-cli-test-'));
  const historyPath = path.join(dir, 'push-history.jsonl');
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      envName: 'test',
      host,
      appKey: 'fake-key',
      appSecret: 'fake-secret',
      jobs: { 示例岗位: JOB_ID },
      jobCodes: { 示例岗位: '10000' },
      channels: { 示例渠道: CHANNEL_ID },
      history: historyPath,
      outbox: path.join(dir, 'outbox'),
      tokenCache: path.join(dir, 'token-cache.json'),
      pollTries: 1,
      pollIntervalMs: 1,
    }),
  );
  const resume = path.join(dir, 'sample.pdf');
  fs.writeFileSync(resume, 'sample resume bytes');
  return { dir, configPath, resume, historyPath };
}

function basePushArgs(env, platformId = 'p-1') {
  return [
    'push',
    '--config', env.configPath,
    '--name', '测试',
    '--file', env.resume,
    '--job', '示例岗位',
    '--channel', '示例渠道',
    '--platform-id', platformId,
  ];
}

function writeHistory(file, rows) {
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

test('beisen --help / version / capabilities', () => {
  const h = run(['--help']);
  assert.equal(h.status, 0);
  assert.match(h.stdout, /beisen/);
  assert.match(h.stdout, /--confirm/);
  assert.match(h.stdout, /capabilities/);
  assert.doesNotMatch(h.stdout, /--write-probe/);

  const v = run(['version']);
  assert.equal(v.status, 0);
  assert.match(v.stdout, /^beisen \d+\.\d+\.\d+/);

  const c = run(['capabilities']);
  assert.equal(c.status, 0);
  const data = JSON.parse(c.stdout);
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.name, 'beisen');
  assert.equal(data.commands.push.write, true);
  assert.equal(data.commands.doctor.write, false);
  assert.match(data.conventions.dryRun, /--confirm/);
  assert.match(data.conventions.json, /push \/ status/);
});

test('未知命令退出码 2', () => {
  const r = run(['no-such-command']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /未知命令/);
});

test('push 默认 dry-run，不写平台也不写 history', () => {
  const env = makeEnv();
  const r = run(basePushArgs(env));
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.dryRun, true);
  assert.equal(out.job.jobId, JOB_ID);
  assert.match(r.stderr, /默认 dry-run/);
  assert.equal(fs.existsSync(env.historyPath), false);
});

test('push 显式 --confirm --dry-run 仍为 dry-run', () => {
  const env = makeEnv();
  const r = run([...basePushArgs(env), '--confirm', '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.dryRun, true);
});

test('placeholder 必须带 platform-id', () => {
  const env = makeEnv();
  const r = run([
    'push',
    '--config', env.configPath,
    '--name', '测试',
    '--file', env.resume,
    '--job', '示例岗位',
    '--channel', '示例渠道',
    '--kind', 'placeholder',
  ]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /platform-id/);
});

test('dedup 空记录返回 new', () => {
  const env = makeEnv();
  const r = run([
    'dedup',
    '--config', env.configPath,
    '--name', '测试',
    '--job', '示例岗位',
    '--json',
  ]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.verdict, 'new');
  assert.equal(out.scanned, 0);
});

test('配置兼容旧 ledger 字段作为 history', () => {
  const env = makeEnv();
  const legacyConfig = path.join(env.dir, 'legacy-config.json');
  const cfg = JSON.parse(fs.readFileSync(env.configPath, 'utf8'));
  delete cfg.history;
  cfg.ledger = env.historyPath;
  fs.writeFileSync(legacyConfig, JSON.stringify(cfg));
  const r = run(['status', '--config', legacyConfig]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.history, env.historyPath);
});

test('dedup --file 不存在时报错，且失败记录不参与查重', () => {
  const env = makeEnv();
  const missing = run([
    'dedup',
    '--config', env.configPath,
    '--name', '测试',
    '--job', '示例岗位',
    '--file', path.join(env.dir, 'missing.pdf'),
    '--json',
  ]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /文件不存在/);

  const fileHash = crypto.createHash('sha256').update(fs.readFileSync(env.resume)).digest('hex');
  writeHistory(env.historyPath, [
    {
      idempotencyKey: `${CHANNEL_ID}|p-9|${JOB_ID}`,
      kind: 'resume',
      name: '测试',
      jobId: JOB_ID,
      jobTitle: '示例岗位',
      platformCandidateId: 'p-9',
      fileHash,
      syncId: 'old-fail',
      importStatus: 3,
      pushedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  const r = run([
    'dedup',
    '--config', env.configPath,
    '--name', '测试',
    '--job', '示例岗位',
    '--json',
  ]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.verdict, 'new');
  assert.equal(out.scanned, 0);
  assert.equal(out.ignoredFailed, 1);
});

test('doctor 只读，不调用 CreateApply；--write-probe 被拒绝', async () => {
  const server = await startServer((req, res) => {
    if (req.url === '/token') return sendJson(res, 200, { access_token: 'tok', expires_in: 7200 });
    if (req.url?.includes('/Apply/GetApplyIdBySyncId') || req.url?.includes('/Apply/GetApplyListByApplyId')) {
      return sendJson(res, 200, { code: 400, message: '参数校验失败' });
    }
    if (req.url?.includes('/Job/GetJobListByCodes')) return sendJson(res, 200, { code: 200, data: [] });
    if (req.url?.includes('/Channel/GetChannelList')) {
      return sendJson(res, 200, { code: 200, data: { items: [], isLastBatch: true } });
    }
    return sendJson(res, 200, { code: 200, data: { total: 0 } });
  });
  try {
    const env = makeEnv({ host: server.url });
    const r = await runAsync(['doctor', '--config', env.configPath]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /读取与鉴权可用/);
    assert.match(r.stdout, /参数校验失败/);
    assert.equal(server.requests.some((x) => x.url?.includes('CreateApply')), false);

    const before = server.requests.length;
    const w = await runAsync(['doctor', '--config', env.configPath, '--write-probe']);
    assert.equal(w.status, 2);
    assert.match(w.stderr, /只读/);
    assert.equal(server.requests.length, before);
  } finally {
    await server.close();
  }
});

test('status --online 鉴权失败退出码非零', async () => {
  const server = await startServer((req, res) => {
    if (req.url === '/token') return sendJson(res, 401, { error: 'invalid_client' });
    return sendJson(res, 404, { code: 404 });
  });
  try {
    const env = makeEnv({ host: server.url });
    const r = await runAsync(['status', '--config', env.configPath, '--online']);
    assert.equal(r.status, 3);
    const out = JSON.parse(r.stdout);
    assert.equal(out.token, 'failed');
    assert.match(out.error, /获取 token 失败/);
  } finally {
    await server.close();
  }
});

test('push --confirm 写平台、输出纯 JSON，重复推送默认 JSON skip', async () => {
  let createPayload = null;
  let createCount = 0;
  const server = await startServer((req, res, entry) => {
    if (req.url === '/token') return sendJson(res, 200, { access_token: 'tok', expires_in: 7200 });
    if (req.url === '/RecruitV6/api/v1/Apply/CreateApply') {
      createCount++;
      createPayload = entry.json;
      return sendJson(res, 200, { code: 200, data: 'sync-1' });
    }
    if (req.url?.startsWith('/RecruitV6/api/v1/Apply/GetApplyIdBySyncId')) {
      return sendJson(res, 200, {
        code: 200,
        data: { importStatus: 2, applicantId: 'app-1', applyId: 'apply-1' },
      });
    }
    return sendJson(res, 404, { code: 404, message: 'not found' });
  });
  try {
    const env = makeEnv({ host: server.url });
    const args = [...basePushArgs(env), '--has-contact'];
    const r = await runAsync([...args, '--confirm']);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true);
    assert.equal(out.applyId, 'apply-1');
    assert.equal(out.importStatus, 2);
    assert.equal(createCount, 1);
    assert.equal(createPayload.jobId, JOB_ID);
    assert.equal(createPayload.channelId, CHANNEL_ID);
    assert.equal('hasContact' in createPayload, false);
    assert.equal('platformId' in createPayload, false);
    assert.deepEqual(Object.keys(createPayload).sort(), ['channelId', 'file', 'jobId']);

    const history = fs.readFileSync(env.historyPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(history.length, 1);
    assert.equal(history[0].applyId, 'apply-1');

    // 重复推送：dry-run 也走同一套幂等判断，输出只能是单个 JSON
    const skip = await runAsync(args);
    assert.equal(skip.status, 0, skip.stderr);
    assert.match(skip.stdout.trim(), /^\{/);
    const skipOut = JSON.parse(skip.stdout);
    assert.equal(skipOut.skipped, true);
    assert.equal(skipOut.status, 'duplicate');
    assert.equal(createCount, 1);

    const err = await runAsync([...args, '--on-duplicate', 'error']);
    assert.equal(err.status, 1);
    assert.match(err.stderr, /已推过/);
    assert.equal(createCount, 1);
  } finally {
    await server.close();
  }
});

test('失败记录不阻止重推', async () => {
  let createCount = 0;
  const server = await startServer((req, res) => {
    if (req.url === '/token') return sendJson(res, 200, { access_token: 'tok', expires_in: 7200 });
    if (req.url === '/RecruitV6/api/v1/Apply/CreateApply') {
      createCount++;
      return sendJson(res, 200, { code: 200, data: 'sync-new' });
    }
    return sendJson(res, 404, { code: 404 });
  });
  try {
    const env = makeEnv({ host: server.url });
    const fileHash = crypto.createHash('sha256').update(fs.readFileSync(env.resume)).digest('hex');
    writeHistory(env.historyPath, [
      {
        idempotencyKey: `${CHANNEL_ID}|p-2|${JOB_ID}`,
        kind: 'resume',
        channel: '示例渠道',
        channelGuid: CHANNEL_ID,
        platformCandidateId: 'p-2',
        name: '测试',
        jobId: JOB_ID,
        jobTitle: '示例岗位',
        fileHash,
        syncId: 'sync-old',
        importStatus: 3,
        pushedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    const r = await runAsync([...basePushArgs(env, 'p-2'), '--confirm', '--no-poll']);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true);
    assert.equal(out.syncId, 'sync-new');
    assert.equal(createCount, 1);
    const history = fs.readFileSync(env.historyPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(history.length, 2);
    assert.equal(history[1].syncId, 'sync-new');
  } finally {
    await server.close();
  }
});

test('batch --confirm 必须指定 --limit 且不超过 20；dry-run 支持 --json', () => {
  const env = makeEnv();
  const manifest = path.join(env.dir, 'manifest.csv');
  fs.writeFileSync(
    manifest,
    `name,file,job,channel,platform_id,has_contact,kind\n测试,${env.resume},示例岗位,示例渠道,p-1,true,resume\n`,
  );
  const noLimit = run(['batch', '--config', env.configPath, '--manifest', manifest, '--confirm']);
  assert.equal(noLimit.status, 2);
  assert.match(noLimit.stderr, /--limit/);

  const tooMany = run(['batch', '--config', env.configPath, '--manifest', manifest, '--confirm', '--limit', '21']);
  assert.equal(tooMany.status, 2);
  assert.match(tooMany.stderr, /不能超过 20/);

  const dry = run(['batch', '--config', env.configPath, '--manifest', manifest, '--dry-run', '--limit', '1', '--json']);
  assert.equal(dry.status, 0, dry.stderr);
  const out = JSON.parse(dry.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.command, 'batch');
  assert.equal(out.dryRun, true);
  assert.equal(out.summary.dry, 1);
});

test('--today 按北京时间（Asia/Shanghai）计算日期', () => {
  assert.equal(dateKey(new Date('2026-01-01T16:30:00.000Z'), 'Asia/Shanghai'), '2026-01-02');
  assert.equal(isoDateKey('2026-01-01T16:30:00.000Z', 'Asia/Shanghai'), '2026-01-02');
  assert.equal(isoDateKey('2026-01-01T15:59:59.000Z', 'Asia/Shanghai'), '2026-01-01');
});
