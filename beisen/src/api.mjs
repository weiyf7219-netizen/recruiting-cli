/**
 * 北森开放平台 API 封装（RecruitV6）。
 * 只做 token、请求、职位/渠道解析；不含任何业务名单。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { authError, blockedError, CliError, usageError } from './args.mjs';
import { requireAuth, sleep } from './config.mjs';

export { sleep };

let tokenMemo = null;

async function fetchJson(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (e) {
    throw new CliError(`无法连接 ${url}：${e.message}`, 2);
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 响应 */
  }
  return { res, text, json };
}

export async function getToken(cfg, force = false) {
  requireAuth(cfg);
  const now = Math.floor(Date.now() / 1000);
  if (!force) {
    if (tokenMemo && tokenMemo.host === cfg.host && tokenMemo.appKey === cfg.appKey && tokenMemo.expiresAt - 60 > now) {
      return tokenMemo.accessToken;
    }
    try {
      const c = JSON.parse(fs.readFileSync(cfg.tokenCache, 'utf8'));
      if (c.host === cfg.host && c.appKey === cfg.appKey && c.expiresAt - 60 > now) {
        tokenMemo = c;
        return c.accessToken;
      }
    } catch {
      /* 缓存不存在或损坏则重新获取 */
    }
  }
  const { res, text, json } = await fetchJson(`${cfg.host}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', app_key: cfg.appKey, app_secret: cfg.appSecret }),
  });
  if (res.status === 403) throw blockedError(`获取 token 失败 HTTP 403（出口 IP 可能未加入开放平台白名单）：${text.slice(0, 300)}`);
  if (!res.ok || !json?.access_token) throw authError(`获取 token 失败 HTTP ${res.status}：${text.slice(0, 500)}`);
  const expiresIn = Number(json.expires_in || 7200);
  tokenMemo = { host: cfg.host, appKey: cfg.appKey, accessToken: json.access_token, expiresAt: now + expiresIn };
  try {
    await fsp.mkdir(path.dirname(cfg.tokenCache), { recursive: true });
    await fsp.writeFile(cfg.tokenCache, JSON.stringify(tokenMemo), { encoding: 'utf8', mode: 0o600 });
  } catch {
    /* 缓存写失败不影响本次请求 */
  }
  return tokenMemo.accessToken;
}

export async function api(cfg, apiPath, body, { retry401 = true } = {}) {
  const token = await getToken(cfg);
  const { res, text, json } = await fetchJson(`${cfg.host}${apiPath}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (res.status === 401 && retry401) {
    await getToken(cfg, true);
    return api(cfg, apiPath, body, { retry401: false });
  }
  if (res.status === 401) throw authError(`HTTP 401 ${apiPath}：${text.slice(0, 300)}`);
  if (res.status === 403) throw blockedError(`HTTP 403 ${apiPath}：${text.slice(0, 300)}（出口 IP 可能未加入白名单）`);
  if (!res.ok) throw new CliError(`HTTP ${res.status} ${apiPath}：${text.slice(0, 500)}`, 1);
  if (json && json.code && json.code !== 200) {
    throw new CliError(`业务错误 code=${json.code} ${apiPath}：${json.message || text.slice(0, 300)}`, 1);
  }
  return json ?? text;
}

export async function allJobs(cfg) {
  const now = new Date();
  const start = '2015-01-01T00:00:00';
  const end = `${now.getFullYear() + 1}-12-31T23:59:59`;
  const out = [];
  let batchId = '';
  for (let i = 0; i < 50; i++) {
    const r = await api(cfg, '/RecruitV6/api/v1/Job/GetJobList', { startTime: start, endTime: end, pageSize: 100, batchId });
    const d = r?.data;
    const items = Array.isArray(d) ? d : d?.items || [];
    out.push(...items);
    batchId = d?.nextBatchId || '';
    if (d?.isLastBatch || !batchId || !items.length) break;
  }
  return out;
}

export async function jobsByCodes(cfg, codes) {
  const unique = [...new Set(codes.map(String).filter(Boolean))];
  const out = [];
  // 批量按编码查询单次上限 100，超过会被服务端静默返回空数组。
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const r = await api(cfg, '/RecruitV6/api/v1/Job/GetJobListByCodes', { jobCodes: chunk });
    out.push(...(r?.data || []));
  }
  return out;
}

export async function allChannels(cfg) {
  const out = [];
  let batchId = '';
  for (let i = 0; i < 50; i++) {
    const r = await api(cfg, '/RecruitV6/api/v1/Channel/GetChannelList', { batchId });
    const d = r?.data || {};
    out.push(...(d.items || []));
    batchId = d.nextBatchId || '';
    if (d.isLastBatch || !batchId) break;
  }
  return out;
}

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isGuid(value) {
  return GUID_RE.test(String(value || ''));
}

export async function resolveJob(cfg, ref) {
  if (!ref) throw usageError('缺少 --job（岗位名 / jobId / jobCode）');
  if (GUID_RE.test(ref)) {
    const name = Object.keys(cfg.jobs || {}).find((k) => cfg.jobs[k] === ref) || '';
    return { jobId: ref, jobTitle: name };
  }
  if (cfg.jobs && cfg.jobs[ref]) return { jobId: cfg.jobs[ref], jobTitle: ref };

  if (/^\d+$/.test(String(ref))) {
    const codes = cfg.jobCodes || {};
    const name = Object.keys(codes).find((k) => String(codes[k]) === String(ref));
    if (name && cfg.jobs?.[name]) return { jobId: cfg.jobs[name], jobTitle: name };
    const found = await jobsByCodes(cfg, [String(ref)]);
    if (found.length === 1) return { jobId: found[0].jobId, jobTitle: found[0].jobTitle || '' };
    if (found.length > 1) {
      throw new CliError(`职位编码 ${ref} 返回多条记录：${found.map((j) => j.jobId).join(', ')}`, 1);
    }
    throw new CliError(`找不到职位编码：${ref}`, 1);
  }

  const configuredCodes = Object.values(cfg.jobCodes || {}).map(String);
  const pool = configuredCodes.length ? await jobsByCodes(cfg, configuredCodes) : await allJobs(cfg);
  const exact = pool.filter((j) => (j.jobTitle || '') === ref);
  if (exact.length === 1) return { jobId: exact[0].jobId, jobTitle: exact[0].jobTitle || '' };
  const kw = String(ref).toLowerCase();
  const hits = pool.filter((j) => (j.jobTitle || '').toLowerCase().includes(kw));
  if (hits.length === 1) return { jobId: hits[0].jobId, jobTitle: hits[0].jobTitle || '' };
  if (!hits.length) {
    throw new CliError(`找不到职位：${ref}。请检查配置里的 jobs / jobCodes，或用 jobs --codes <编码> 查询。`, 1);
  }
  const list = hits.map((j) => `${j.jobCode || ''} ${j.jobTitle || ''} ${j.jobId}`).join('\n  ');
  throw new CliError(`职位名不唯一，请改用 jobId 或 jobCode：\n  ${list}`, 1);
}

export async function resolveChannel(cfg, ref) {
  if (ref && GUID_RE.test(ref)) {
    const name = Object.keys(cfg.channels || {}).find((k) => cfg.channels[k] === ref) || '';
    return { channelId: ref, channelName: name };
  }
  if (ref && cfg.channels?.[ref]) return { channelId: cfg.channels[ref], channelName: ref };
  if (!ref && cfg.defaultChannelId) {
    const name = Object.keys(cfg.channels || {}).find((k) => cfg.channels[k] === cfg.defaultChannelId) || '';
    return { channelId: cfg.defaultChannelId, channelName: name };
  }
  const channels = await allChannels(cfg);
  if (ref) {
    const hits = channels.filter((c) => c.channelName === ref);
    if (hits.length === 1) return { channelId: hits[0].channelGuid, channelName: hits[0].channelName };
    if (!hits.length) throw new CliError(`找不到渠道：${ref}。先运行 beisen channels 查看。`, 1);
    throw new CliError(`渠道名不唯一：${ref}，请直接用 channelGuid。`, 1);
  }
  throw usageError('缺少 --channel，且配置里没有 defaultChannelId');
}
