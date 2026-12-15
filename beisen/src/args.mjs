/**
 * 参数解析与错误类型。
 * 退出码：0 成功 / 1 业务失败 / 2 环境或参数 / 3 鉴权 / 4 受限（如 IP 未放行）
 */
export class CliError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.name = 'CliError';
    this.code = code;
  }
}

export const usageError = (msg) => new CliError(msg, 2);
export const authError = (msg) => new CliError(msg, 3);
export const blockedError = (msg) => new CliError(msg, 4);

export function parseArgs(argv) {
  const flags = {};
  const multi = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (a === '-h') {
      flags.help = true;
      continue;
    }
    if (a === '-v') {
      flags.version = true;
      continue;
    }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      const value = next === undefined || next.startsWith('--') ? true : next;
      if (value !== true && next !== undefined && !next.startsWith('--')) i++;
      flags[key] = value;
      if (!multi[key]) multi[key] = [];
      multi[key].push(value);
      continue;
    }
    pos.push(a);
  }
  return { command: pos[0] || null, args: pos.slice(1), flags, multi };
}

export const str = (flags, key, fallback = undefined) => {
  const v = flags[key];
  if (v === undefined) return fallback;
  if (v === true) return fallback;
  return String(v);
};

export const bool = (flags, key) => flags[key] === true || flags[key] === 'true' || flags[key] === '1';
