/**
 * 配置加载：只看 --config / BEISEN_CONFIG / ~/.beisen-cli/config.json 及环境变量。
 * 不读取工作区目录。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { usageError } from './args.mjs';

const HOME = os.homedir();

function expandTilde(p) {
  const s = String(p);
  return s.replace(/^~(?=$|[\\/])/, HOME).replace(/%USERPROFILE%/gi, HOME);
}

export function configCandidates(flags = {}) {
  const out = [];
  if (flags.config && flags.config !== true) out.push(String(flags.config));
  if (process.env.BEISEN_CONFIG) out.push(process.env.BEISEN_CONFIG);
  out.push(path.join(HOME, '.beisen-cli/config.json'));
  return [...new Set(out.map((p) => path.resolve(expandTilde(p))))];
}

export function loadConfig(flags = {}) {
  const searched = configCandidates(flags);
  let raw = {};
  let used = null;
  for (const p of searched) {
    if (fs.existsSync(p)) {
      try {
        raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch (e) {
        throw usageError(`配置文件不是合法 JSON：${p}（${e.message}）`);
      }
      used = p;
      break;
    }
  }

  const baseDir = used ? path.dirname(used) : path.join(HOME, '.beisen-cli');
  const expandPath = (p0, fallback) => {
    const v = p0 || fallback;
    const x = expandTilde(v);
    return path.isAbsolute(x) ? x : path.resolve(baseDir, x);
  };

  const legacyHistoryKey = ['led', 'ger'].join('');
  const legacyHistory = raw[legacyHistoryKey];

  return {
    envName: raw.envName || '',
    host: (process.env.BEISEN_HOST || raw.host || 'https://openapi.italent.cn').replace(/\/+$/, ''),
    appKey: process.env.BEISEN_APP_KEY || raw.appKey || '',
    appSecret: process.env.BEISEN_APP_SECRET || raw.appSecret || '',
    jobs: raw.jobs || {},
    jobCodes: raw.jobCodes || {},
    channels: raw.channels || {},
    defaultChannelId: raw.defaultChannelId || '',
    egressIp: raw.egressIp || '',
    egressIpAlt: raw.egressIpAlt || '',
    history: expandPath(raw.history || legacyHistory, path.join(HOME, '.beisen-cli/push-history.jsonl')),
    outbox: expandPath(raw.outbox, path.join(HOME, '.beisen-cli/outbox')),
    tokenCache: expandPath(raw.tokenCache, path.join(HOME, '.beisen-cli/token-cache.json')),
    pollTries: Number(raw.pollTries || 36),
    pollIntervalMs: Number(raw.pollIntervalMs || 5000),
    configPath: used,
    searched,
  };
}

export function requireAuth(cfg) {
  const miss = [];
  if (!cfg.appKey) miss.push('appKey');
  if (!cfg.appSecret) miss.push('appSecret');
  if (!miss.length) return;
  throw usageError(
    `缺少凭据：${miss.join('、')}。\n已查找配置：\n` +
      cfg.searched.map((p) => `  - ${p}`).join('\n') +
      `\n请把 config.json 放到 ~/.beisen-cli/config.json，或用 --config 指定 / 设置 BEISEN_APP_KEY、BEISEN_APP_SECRET。`,
  );
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
