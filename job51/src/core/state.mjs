/**
 * 端口解析：只认三个来源，不做兜底猜测
 *   1) 显式传入（--port）
 *   2) 环境变量 JOB51_PORT / P
 *   3) ~/.51job-cli/state.json 里的 port（官方 51job CLI 启动浏览器时写入）
 * 都没有 → exit 2，提示先跑 51job login
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fail } from '../cli/output.mjs';

export const STATE_PATH = path.join(os.homedir(), '.51job-cli', 'state.json');

export function readStateFile() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return null;
  }
}

export function resolvePort(explicit) {
  const env = explicit || process.env.JOB51_PORT || process.env.P;
  if (env) return String(env);
  const s = readStateFile();
  if (s && s.port) return String(s.port);
  fail(`找不到 51job 浏览器端口（${STATE_PATH} 不存在或无 port）。先跑：51job login`, 2);
}
