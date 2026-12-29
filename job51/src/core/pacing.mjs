/**
 * 前程无忧搜索/详情（search / inspect / detail-action / print-resume）的本地节流。
 *
 * 背景：猎聘账号因 3 分钟内连开 90+ 份在线简历被判「账号行为异常」；前程无忧打开
 * 简历详情页同样会消耗平台查看次数，脚本循环调用有同样的风险。节流放在 CLI 这一层，
 * 脚本循环也绕不过去：
 *   - 相邻两次操作之间随机间隔 20–35 秒（不满足就等待）；
 *   - 不设小时/日上限。
 *
 * 状态文件：`~/.51job-cli/pace.json`（可用 JOB51_PACE_DIR 覆盖目录）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 两次打开详情之间的最小间隔 */
export const PACE_MIN_INTERVAL_MS = 20_000;
/** 最小间隔之上再叠加的随机抖动（0–15s，即 20–35s） */
export const PACE_JITTER_MS = 15_000;

const KEEP_MS = 24 * 3600_000;
const DEFAULT_DIR = process.env.JOB51_PACE_DIR || path.join(os.homedir(), '.51job-cli');

/** 本地节流错误（退出码 4）；批量入口可把它当作停止信号。当前只按间隔等待，不设上限。 */
export class PaceLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PaceLimitError';
  }
}

function statePath(dir) {
  return path.join(dir, 'pace.json');
}

export function readPaceState(dir = DEFAULT_DIR) {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath(dir), 'utf8'));
    if (raw && typeof raw === 'object' && raw.version === 1 && Array.isArray(raw.calls)) {
      return { version: 1, calls: raw.calls.filter((x) => typeof x === 'string') };
    }
    console.error('[pace] 本地节流状态格式不符，已重置。');
  } catch (error) {
    const code = error && error.code;
    if (code !== 'ENOENT') {
      console.error(`[pace] 本地节流状态读取失败（${code ?? '未知'}），已重置。`);
    }
  }
  return { version: 1, calls: [] };
}

function writePaceState(dir, state) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(statePath(dir), JSON.stringify(state), { mode: 0o600 });
}

function paceCounts(opts = {}) {
  const dir = opts.dir ?? DEFAULT_DIR;
  const now = opts.now ?? Date.now();
  const state = readPaceState(dir);
  const calls = state.calls
    .map((t) => Date.parse(t))
    .filter((t) => Number.isFinite(t) && t > now - KEEP_MS)
    .sort((a, b) => a - b);
  return { now, calls };
}

/**
 * 在重量级操作前调用：按上次调用时间等待 20–35s 随机间隔（不够就等待），并占位写入时间戳。
 */
export async function paceAcquire(command, opts = {}) {
  const dir = opts.dir ?? DEFAULT_DIR;
  const sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const random = opts.random ?? Math.random;

  const { now, calls } = paceCounts(opts);

  const last = calls.length ? calls[calls.length - 1] : 0;
  const wait = last ? last + PACE_MIN_INTERVAL_MS + Math.floor(random() * PACE_JITTER_MS) - now : 0;
  if (wait > 0) {
    console.error(`[pace] ${command}: 距上次打开详情不足间隔，等待 ${(wait / 1000).toFixed(1)}s 后继续…`);
    await sleep(wait);
  }

  // 先占位再发请求：即使这次请求失败或撞风控，也计入次数
  calls.push(now + Math.max(wait, 0));
  writePaceState(dir, { version: 1, calls: calls.map((t) => new Date(t).toISOString()) });
}
