/**
 * 子命令实现。所有写平台动作默认 dry-run，必须显式 --confirm。
 */
import fs from 'node:fs';
import path from 'node:path';
import { bool, CliError, str, usageError } from './args.mjs';
import { loadConfig, requireAuth, sleep } from './config.mjs';
import { allChannels, allJobs, api, getToken, jobsByCodes, resolveJob } from './api.mjs';
import { dedupCheck, isFailedRecord, readHistory, sha256File } from './history.mjs';
import { pushOne } from './push.mjs';
import { dateKey, isoDateKey } from './time.mjs';

export function printTable(rows, cols) {
  if (!rows.length) {
    console.log('（无数据）');
    return;
  }
  const widths = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
  console.log(cols.map((c, i) => c.padEnd(widths[i])).join('  '));
  console.log(cols.map((c, i) => '-'.repeat(widths[i])).join('  '));
  for (const r of rows) console.log(cols.map((c, i) => String(r[c] ?? '').padEnd(widths[i])).join('  '));
}

const jsonOut = (data) => console.log(JSON.stringify(data, null, 2));
const MAX_BATCH_LIMIT = 20;

function confirmOrDryRun(ctx) {
  const explicitDry = bool(ctx.flags, 'dry-run');
  const confirm = bool(ctx.flags, 'confirm');
  if (!confirm && !explicitDry) {
    console.error('ℹ 写动作默认 dry-run；加 --confirm 才会真正推送到北森。');
  }
  return explicitDry || !confirm;
}

export async function cmdStatus(ctx) {
  const cfg = loadConfig(ctx.flags);
  const out = {
    envName: cfg.envName || '(未标注)',
    config: cfg.configPath,
    host: cfg.host,
    hasAppKey: !!cfg.appKey,
    hasAppSecret: !!cfg.appSecret,
    jobs: Object.keys(cfg.jobs).length,
    jobCodes: Object.keys(cfg.jobCodes).length,
    channels: Object.keys(cfg.channels).length,
    defaultChannelId: cfg.defaultChannelId || null,
    history: cfg.history,
    outbox: cfg.outbox,
  };
  if (bool(ctx.flags, 'online')) {
    try {
      await getToken(cfg, true);
      out.token = 'ok';
    } catch (e) {
      out.token = 'failed';
      out.error = e.message;
      process.exitCode = e.code || 3;
    }
  }
  jsonOut(out);
}

export async function cmdJobs(ctx) {
  const cfg = loadConfig(ctx.flags);
  requireAuth(cfg);
  let list;
  const codes = str(ctx.flags, 'codes');
  if (codes) {
    list = await jobsByCodes(cfg, codes.split(',').map((s) => s.trim()).filter(Boolean));
  } else if (Object.keys(cfg.jobCodes || {}).length) {
    list = await jobsByCodes(cfg, Object.values(cfg.jobCodes).map(String));
  } else {
    list = await allJobs(cfg);
  }
  const kw = str(ctx.flags, 'keyword');
  if (kw) list = list.filter((j) => (j.jobTitle || '').includes(kw));
  const rows = list.map((j) => ({
    jobCode: j.jobCode,
    title: j.jobTitle,
    jobId: j.jobId,
    status: j.status,
    orgId: j.orgId,
  }));
  if (bool(ctx.flags, 'json')) return jsonOut(rows);
  printTable(rows, ['jobCode', 'title', 'jobId', 'status', 'orgId']);
  console.log(`\n共 ${rows.length} 个职位`);
}

export async function cmdChannels(ctx) {
  const cfg = loadConfig(ctx.flags);
  requireAuth(cfg);
  let list = await allChannels(cfg);
  const name = str(ctx.flags, 'name');
  if (name) list = list.filter((c) => (c.channelName || '').includes(name));
  const rows = list.map((c) => ({
    name: c.channelName,
    guid: c.channelGuid,
    intId: c.channelId,
    state: c.channelSourceState,
    isSystem: c.isSystem,
  }));
  if (bool(ctx.flags, 'json')) return jsonOut(rows);
  printTable(rows, ['name', 'guid', 'intId', 'state', 'isSystem']);
  console.log(`\n共 ${rows.length} 个渠道`);
}

export async function cmdDedup(ctx) {
  const cfg = loadConfig(ctx.flags);
  const name = str(ctx.flags, 'name');
  const jobRef = str(ctx.flags, 'job');
  const phone = str(ctx.flags, 'phone');
  const file = str(ctx.flags, 'file');
  const platformId = str(ctx.flags, 'platform-id');
  if (!name && !phone && !file && !platformId) {
    throw usageError('dedup 需要 --name / --phone / --file / --platform-id 至少一个');
  }
  let jobId = null;
  let jobTitle = '';
  if (jobRef) {
    const j = await resolveJob(cfg, jobRef);
    jobId = j.jobId;
    jobTitle = j.jobTitle || '';
  }
  const abs = file ? path.resolve(String(file)) : null;
  if (abs) {
    if (!fs.existsSync(abs)) throw usageError(`文件不存在：${abs}`);
    if (!fs.statSync(abs).isFile()) throw usageError(`不是文件：${abs}`);
  }
  const fileHash = abs ? sha256File(abs) : null;
  const allRows = readHistory(cfg);
  const rows = allRows.filter((r) => !isFailedRecord(r));
  const ignoredFailed = allRows.length - rows.length;
  const res = dedupCheck(rows, { name, jobId, phone, fileHash, platformId });

  const show = (h) => ({
    姓名: h.name || '',
    岗位: h.jobTitle || h.jobId || '',
    渠道: h.channel || '(未记)',
    环境: /prod|正式/.test(String(h.env || '')) ? '正式' : h.env ? String(h.env).slice(0, 6) : '未标',
    推送时间: String(h.pushedAt || '').slice(0, 16).replace('T', ' '),
    命中依据: h.reasons.join('、'),
    状态: h.importStatus == null ? '待核' : h.importStatus === 2 ? '成功' : h.importStatus === 3 ? '失败' : String(h.importStatus),
    applyId: String(h.applyId || '').slice(0, 8),
  });
  const sameJob = res.sameJob.map(show);
  const related = res.related.map(show);
  const weak = (res.weak || []).map(show);
  const verdict = res.duplicate ? 'duplicate' : weak.length ? 'weak-same-job' : related.length ? 'exists-other-job' : 'new';

  if (bool(ctx.flags, 'json')) {
    return jsonOut({
      query: {
        name: name || null,
        job: jobTitle || jobId,
        phone: !!phone,
        fileHash: fileHash ? fileHash.slice(0, 12) : null,
        platformId: platformId || null,
      },
      verdict,
      scanned: res.scanned,
      ignoredFailed,
      sameJob,
      weak,
      related,
    });
  }

  if (res.scanned === 0) {
    console.log(
      `⚠ 本地有效推送记录 0 条${ignoredFailed ? `（另有 ${ignoredFailed} 条失败记录不参与查重）` : ''} → 查重不可能生效。记录路径：${cfg.history}${fs.existsSync(cfg.history) ? '（存在）' : '（缺失）'}`,
    );
  }
  console.log(
    `查重：${name || '(未传姓名)'}${jobTitle ? ' → ' + jobTitle : ''}（本地有效记录 ${res.scanned} 条${ignoredFailed ? `，忽略失败记录 ${ignoredFailed} 条` : ''}）`,
  );
  const verdictText =
    verdict === 'duplicate'
      ? '❌ 重复 — 同岗位已推过'
      : verdict === 'weak-same-job'
        ? '⚠ 同姓氏+同岗位已有记录（打码名，无法精确判重 → 请人工确认）'
        : verdict === 'exists-other-job'
          ? '⚠ 该人已有记录（岗位不同）'
          : '✅ 未发现重复';
  console.log(`结论：${verdictText}`);
  if (sameJob.length) {
    console.log('\n同岗位记录：');
    printTable(sameJob, Object.keys(sameJob[0]));
  }
  if (related.length) {
    console.log('\n其他岗位记录：');
    printTable(related, Object.keys(related[0]));
  }
  if (verdict === 'new') {
    console.log('\n注意：本地记录只含「本机推过的」记录；在北森人工创建、其他电脑或其他工具录入的记录查不到。');
  }
}

export async function cmdPush(ctx) {
  const cfg = loadConfig(ctx.flags);
  const dryRun = confirmOrDryRun(ctx);
  const rec = await pushOne(cfg, {
    name: str(ctx.flags, 'name'),
    file: str(ctx.flags, 'file'),
    jobRef: str(ctx.flags, 'job'),
    channelRef: str(ctx.flags, 'channel'),
    platformId: str(ctx.flags, 'platform-id') || null,
    hasContact: bool(ctx.flags, 'has-contact'),
    dryRun,
    force: bool(ctx.flags, 'force'),
    noPoll: bool(ctx.flags, 'no-poll'),
    withPersonProfile: bool(ctx.flags, 'with-person-profile'),
    phone: str(ctx.flags, 'phone') || null,
    kind: str(ctx.flags, 'kind') || 'resume',
    allowUpgrade: !bool(ctx.flags, 'no-upgrade'),
    onDuplicate: str(ctx.flags, 'on-duplicate') || 'skip',
  });
  if (rec.skipped) {
    jsonOut({
      ok: false,
      command: 'push',
      dryRun,
      skipped: true,
      status: rec.status,
      reason: rec.reason,
      hit: rec.hit || null,
      idemKey: rec.idemKey,
    });
    return;
  }
  if (rec.dryRun) {
    jsonOut({
      ok: true,
      command: 'push',
      dryRun: true,
      name: rec.name,
      fileName: rec.fileName,
      job: rec.job,
      channel: rec.channel,
      idemKey: rec.idemKey,
      upgradeFrom: rec.upgradeFrom || null,
      audit: rec.auditPath,
    });
    return;
  }
  const ok = !!rec.syncId && rec.importStatus !== 3;
  jsonOut({ ok, command: 'push', ...rec });
  if (!ok) process.exitCode = 1;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n') {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}

function loadManifest(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (file.toLowerCase().endsWith('.jsonl')) {
    const lines = text.split('\n').filter((line) => line.trim());
    if (!lines.length) throw usageError('清单为空');
    return lines.map((line, i) => {
      try {
        return JSON.parse(line);
      } catch (e) {
        throw usageError(`清单第 ${i + 1} 行不是合法 JSON：${e.message}`);
      }
    });
  }
  const rows = parseCsv(text);
  if (!rows.length) throw usageError('清单为空');
  const head = rows.shift().map((h) => h.trim());
  const idx = (n) => head.indexOf(n);
  for (const col of ['name', 'file', 'job']) {
    if (idx(col) < 0) throw usageError(`CSV 清单缺少必需列：${col}（需要 name,file,job${col === 'job' ? '；可选 channel,platform_id,has_contact,kind' : ''}）`);
  }
  return rows.map((r) => ({
    name: r[idx('name')]?.trim(),
    file: r[idx('file')]?.trim(),
    job: r[idx('job')]?.trim(),
    channel: idx('channel') >= 0 ? r[idx('channel')]?.trim() : '',
    platform_id: idx('platform_id') >= 0 ? r[idx('platform_id')]?.trim() : '',
    has_contact: idx('has_contact') >= 0 ? /^(1|true|yes|y)$/i.test((r[idx('has_contact')] || '').trim()) : false,
    kind: idx('kind') >= 0 && /placeholder/i.test(r[idx('kind')] || '') ? 'placeholder' : 'resume',
  }));
}

export async function cmdBatch(ctx) {
  const cfg = loadConfig(ctx.flags);
  const manifest = str(ctx.flags, 'manifest');
  if (!manifest) throw usageError('batch 需要 --manifest <csv|jsonl>');
  const manifestPath = path.resolve(String(manifest));
  if (!fs.existsSync(manifestPath)) throw usageError(`清单不存在：${manifestPath}`);

  const limitRaw = str(ctx.flags, 'limit');
  let limit = null;
  if (limitRaw !== undefined) {
    if (!/^\d+$/.test(limitRaw)) throw usageError('--limit 必须是 1-20 的正整数');
    limit = Number(limitRaw);
    if (!Number.isSafeInteger(limit) || limit < 1) throw usageError('--limit 必须是 1-20 的正整数');
  }
  const intervalRaw = str(ctx.flags, 'interval', '1500');
  if (!/^\d+$/.test(intervalRaw)) throw usageError('--interval 必须是非负整数（毫秒）');
  const interval = Number(intervalRaw);

  const dryRun = confirmOrDryRun(ctx);
  if (!dryRun) {
    if (limit === null) {
      throw usageError(`batch --confirm 必须同时指定 --limit N（1-${MAX_BATCH_LIMIT}），禁止无限量真实推送`);
    }
    if (limit > MAX_BATCH_LIMIT) throw usageError(`batch --confirm 的 --limit 不能超过 ${MAX_BATCH_LIMIT}`);
  }

  let rows = loadManifest(manifestPath);
  if (limit !== null) rows = rows.slice(0, limit);

  const jsonMode = bool(ctx.flags, 'json');
  const emit = (...args) => {
    if (!jsonMode) console.log(...args);
  };
  const results = [];
  let stopped = false;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const tag = `[${i + 1}/${rows.length}] ${r.name || '(无名)'}`;
    try {
      const rec = await pushOne(cfg, {
        name: r.name,
        file: r.file,
        jobRef: r.job,
        channelRef: r.channel || str(ctx.flags, 'channel'),
        platformId: r.platform_id || null,
        hasContact: !!r.has_contact,
        dryRun,
        force: bool(ctx.flags, 'force'),
        noPoll: bool(ctx.flags, 'no-poll'),
        withPersonProfile: bool(ctx.flags, 'with-person-profile'),
        kind: r.kind || str(ctx.flags, 'kind') || 'resume',
        allowUpgrade: !bool(ctx.flags, 'no-upgrade'),
        onDuplicate: str(ctx.flags, 'on-duplicate') || 'skip',
      });
      if (rec.skipped) {
        const st = rec.status === 'blocked_upgrade' ? 'blocked' : rec.status || 'skip';
        emit(`${tag} ${st.toUpperCase()} ${rec.reason}`);
        results.push({ name: r.name, status: st, reason: rec.reason });
      } else if (rec.dryRun) {
        emit(`${tag} DRY ${rec.job.jobTitle} -> ${rec.job.jobId}`);
        results.push({ name: r.name, status: 'dry' });
      } else {
        const ok = !!rec.syncId && rec.importStatus !== 3;
        emit(`${tag} ${ok ? 'OK' : 'FAIL'} ${rec.jobTitle} syncId=${rec.syncId || ''}`);
        results.push({ name: r.name, status: ok ? 'ok' : 'fail', syncId: rec.syncId || null });
      }
    } catch (e) {
      console.error(`${tag} ERROR ${e.message}`);
      results.push({ name: r.name, status: 'error', error: e.message });
      if (e.code === 3 || e.code === 4) {
        stopped = true;
        console.error('⚠ 鉴权/白名单受限，已停止后续批量推送。');
        break;
      }
    }
    if (i < rows.length - 1 && interval > 0) await sleep(interval);
  }
  const by = results.reduce((acc, x) => {
    acc[x.status] = (acc[x.status] || 0) + 1;
    return acc;
  }, {});
  const failed = !!(by.fail || by.error || stopped);
  if (failed) process.exitCode = 1;
  const blocked = results.filter((r) => r.status === 'blocked');
  if (jsonMode) {
    jsonOut({ ok: !failed, command: 'batch', dryRun, stopped, summary: by, results });
    return;
  }
  console.log(`\n汇总：${JSON.stringify(by)}`);
  if (blocked.length) {
    console.log(`\n待人工补附件 ${blocked.length} 条（占位件挡住真简历，已写 pending-attach.jsonl）：`);
    for (const b of blocked) console.log(`  - ${b.name}：${String(b.reason || '').split('\n')[0]}`);
  }
}

export async function cmdPoll(ctx) {
  const cfg = loadConfig(ctx.flags);
  const syncId = str(ctx.flags, 'sync-id');
  if (!syncId) throw usageError('poll 需要 --sync-id');
  requireAuth(cfg);
  for (let i = 1; i <= cfg.pollTries; i++) {
    await sleep(cfg.pollIntervalMs);
    const r = await api(cfg, `/RecruitV6/api/v1/Apply/GetApplyIdBySyncId?syncId=${encodeURIComponent(syncId)}`, {});
    const d = r?.data;
    console.log(
      `POLL ${i}: status=${d?.importStatus} applicantId=${d?.applicantId || ''} applyId=${d?.applyId || ''} reason=${d?.failedReason || ''}`,
    );
    if (d?.importStatus === 2 || d?.importStatus === 3) return;
  }
  console.log('轮询超时');
}

export async function cmdVerify(ctx) {
  const cfg = loadConfig(ctx.flags);
  requireAuth(cfg);
  let ids = (ctx.multi['apply-id'] || []).filter((v) => v !== true).map(String);
  if (bool(ctx.flags, 'today')) {
    const today = dateKey();
    ids = readHistory(cfg)
      .filter((r) => isoDateKey(r.pushedAt) === today && r.applyId)
      .map((r) => r.applyId);
  }
  ids = [...new Set(ids)];
  if (!ids.length) {
    console.log('没有可核对的 applyId');
    return;
  }
  const rows = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const r = await api(cfg, '/RecruitV6/api/v1/Apply/GetApplyListByApplyId', { applyIds: chunk });
    for (const it of r?.data || []) {
      rows.push({
        name: it.applicantLite?.name || '',
        job: it.jobLite?.jobTitle || '',
        jobId: it.jobId || '',
        applyId: it.applyId || '',
        phase: it.phaseLite?.name || '',
        status: it.statusLite?.name || '',
      });
    }
  }
  if (bool(ctx.flags, 'json')) return jsonOut(rows);
  printTable(rows, ['name', 'job', 'jobId', 'applyId', 'phase', 'status']);
  console.log(`\n共 ${rows.length} 条`);
}

export async function cmdHistory(ctx) {
  const cfg = loadConfig(ctx.flags);
  let recs = readHistory(cfg);
  if (bool(ctx.flags, 'today')) {
    const today = dateKey();
    recs = recs.filter((r) => isoDateKey(r.pushedAt) === today);
  }
  if (bool(ctx.flags, 'json')) return jsonOut(recs);
  const byJob = recs.reduce((acc, r) => {
    const k = r.jobTitle || r.jobId;
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  const byStatus = recs.reduce((acc, r) => {
    const k = String(r.importStatus);
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  console.log(`记录数：${recs.length}`);
  console.log(`按岗位：${JSON.stringify(byJob, null, 2)}`);
  console.log(`按状态（1/2/3，null=待核）：${JSON.stringify(byStatus)}`);
  const rows = recs.slice(-20).map((r) => ({
    time: String(r.pushedAt || '').slice(0, 19).replace('T', ' '),
    name: r.name,
    job: r.jobTitle || r.jobId,
    status: r.importStatus,
    applicantId: r.applicantId || '',
  }));
  printTable(rows, ['time', 'name', 'job', 'status', 'applicantId']);
}

export async function cmdDoctor(ctx) {
  if (bool(ctx.flags, 'write-probe')) {
    throw usageError('doctor 已改为只读；写链路请用测试岗位/测试简历执行 push --dry-run，确认真实写入时再用小范围 --confirm 验证。');
  }
  const cfg = loadConfig(ctx.flags);
  console.log(`环境：${cfg.envName || '⚠ 未标注（确认是测试还是正式租户）'}`);
  console.log(`配置：${cfg.configPath || '(未找到)'}`);
  console.log(`host：${cfg.host}`);
  console.log(`jobs：${Object.keys(cfg.jobs || {}).length} 个 | jobCodes：${Object.keys(cfg.jobCodes || {}).length} 个 | channels：${Object.keys(cfg.channels || {}).length} 个`);
  console.log(`登记出口 IP：${cfg.egressIp || '(未登记)'}${cfg.egressIpAlt ? ' / 备用 ' + cfg.egressIpAlt : ''}`);

  let token = null;
  try {
    token = await getToken(cfg, true);
    console.log(`token：✅ 获取成功（长度 ${token.length}）`);
  } catch (e) {
    console.log(`token：❌ ${e.message.slice(0, 200)}`);
    process.exitCode = e.code || 1;
    return;
  }

  const probe = async (name, method, apiPath, body) => {
    let res;
    let text = '';
    try {
      res = await fetch(`${cfg.host}${apiPath}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
      });
      text = await res.text();
    } catch (e) {
      return { name, state: `⚠ 网络失败 ${e.message}`, status: 0, ip: null, msg: '' };
    }
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* 非 JSON */
    }
    const ip = (text.match(/当前请求IP：([0-9.]+)/) || [])[1] || null;
    const businessCode = json && json.code;
    let state = '❓';
    if (res.status === 200 && (!businessCode || businessCode === 200)) state = '✅ 可用';
    else if (res.status === 200 && businessCode === 400) state = '⚠ 参数校验失败（权限未确认）';
    else if (res.status === 401) state = '⛔ 无权限';
    else if (res.status === 403) state = '⛔ IP 未放行';
    else if (res.status === 200 && businessCode) state = `⚠ 业务码 ${businessCode}`;
    else state = `⚠ ${res.status}`;
    const msg0 = (json && (json.message || json.Error)) || text.slice(0, 80);
    let summary = String(msg0);
    if (res.status === 200 && json && json.data !== undefined && (!businessCode || businessCode === 200)) {
      const d = json.data;
      if (Array.isArray(d)) summary = `返回 ${d.length} 条`;
      else if (d && typeof d === 'object' && d.total !== undefined) summary = `total=${d.total}`;
      else if (d && typeof d === 'object') summary = `keys: ${Object.keys(d).slice(0, 4).join(',')}`;
      else summary = String(d).slice(0, 40);
    }
    return { name, state, status: res.status, ip, msg: String(summary).replace(/\s+/g, ' ').slice(0, 60) };
  };

  const firstCode = Object.values(cfg.jobCodes || {})[0] || '10000';
  const rows = [];
  rows.push(await probe('渠道列表', 'POST', '/RecruitV6/api/v1/Channel/GetChannelList', { batchId: '' }));
  rows.push(await probe('职位(按编码)', 'POST', '/RecruitV6/api/v1/Job/GetJobListByCodes', { jobCodes: [String(firstCode)] }));
  rows.push(await probe('投递结果(轮询)', 'POST', '/RecruitV6/api/v1/Apply/GetApplyIdBySyncId?syncId=00000000-0000-0000-0000-000000000000', {}));
  rows.push(await probe('申请详情', 'POST', '/RecruitV6/api/v1/Apply/GetApplyListByApplyId', { applyIds: [] }));
  rows.push(await probe('流程列表', 'GET', '/RecruitV6/api/v1/Setting/GetProcessList'));
  rows.push(await probe('职位(全量列表)', 'POST', '/RecruitV6/api/v1/Job/GetJobList', {
    startTime: '2015-01-01T00:00:00',
    endTime: `${new Date().getFullYear() + 1}-12-31T23:59:59`,
    pageSize: 100,
    batchId: '',
  }));
  console.log('\n接口权限：');
  printTable(rows, ['name', 'state', 'status', 'msg']);

  const seenIp = rows.map((r) => r.ip).find(Boolean);
  if (seenIp) {
    const known = [cfg.egressIp, cfg.egressIpAlt].filter(Boolean);
    const ok = known.length === 0 || known.includes(seenIp);
    console.log(`\n出口 IP（服务端看到的）：${seenIp} ${ok ? '✅ 与登记一致' : '⚠ 与登记不一致，请更新白名单'}`);
  } else {
    console.log('\n出口 IP：未获取到（无 403 报错时服务端不返回 IP）');
  }

  const readCore = ['渠道列表', '职位(按编码)'];
  const coreOk = rows.filter((r) => readCore.includes(r.name)).every((r) => r.state.startsWith('✅'));
  const pollOk = rows.find((r) => r.name === '投递结果(轮询)')?.state.startsWith('✅');
  console.log(
    `\n结论：${coreOk ? '✅ 读取与鉴权可用' : '❌ 主链路不可用'}` +
      `${pollOk ? '；可自动确认入库结果' : '；轮询接口未确认/不可用 → 推送时加 --no-poll，推完到北森界面人工确认'}`,
  );
  if (!coreOk) process.exitCode = 1;
}
