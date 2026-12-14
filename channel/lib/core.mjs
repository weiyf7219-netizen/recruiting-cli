/**
 * channel 的统一外壳与子进程结果归一化。
 * 不读台账、不写平台状态、不新增未读库。
 */

export function makeEnvelope({ channel, action, data = null, meta = {}, error = null }) {
  return {
    schemaVersion: 1,
    ok: !error,
    channel,
    action,
    data,
    meta,
    error,
  };
}

export function parseJsonOutput(text) {
  const s = String(text || '').trim();
  if (!s) return undefined;
  try {
    return JSON.parse(s);
  } catch {}
  const start = s.search(/[[{]/);
  if (start < 0) return undefined;
  const end = Math.max(s.lastIndexOf(']'), s.lastIndexOf('}'));
  if (end <= start) return undefined;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {}
  return undefined;
}

export function isEnvelope(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      value.schemaVersion === 1 &&
      typeof value.channel === 'string' &&
      'data' in value &&
      'meta' in value,
  );
}

export function mapExitCode(source, code) {
  const n = Number(code) || 0;
  if (n === 0) return 0;
  if (source === 'job51') {
    if (n === 2) return 2;
    if (n === 3) return 6; // job51 选择器失效 -> 统一选择器/页面错误
    return 1;
  }
  if (source === '51job') {
    return n === 2 ? 2 : 1;
  }
  // zhaopin 已按 0-7 分类，原样透传
  return n >= 1 && n <= 7 ? n : 1;
}

export function exitKind(code) {
  return {
    0: 'ok',
    1: 'business',
    2: 'args_or_env',
    3: 'login_or_verify',
    4: 'risk_or_blocked',
    5: 'quota_or_payment',
    6: 'selector_or_page',
    7: 'unconfirmed',
  }[code] || 'business';
}

export function inferTotal(data) {
  if (Array.isArray(data)) return data.length;
  if (!data || typeof data !== 'object') return null;
  if (typeof data.count === 'number') return data.count;
  for (const key of ['items', 'hits', 'candidates', 'results', 'list', 'rows', 'resumes', 'positions']) {
    if (Array.isArray(data[key])) return data[key].length;
  }
  return null;
}

export function defaultMeta(data, extra = {}) {
  return {
    total: inferTotal(data),
    hasMore: null,
    stopReason: 'current-page',
    ...extra,
  };
}

export function stripEnvelopeFlags(args = []) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json' || a === '--envelope') continue;
    out.push(a);
  }
  return out;
}

export function translateNameFlag(args = []) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--name') {
      const v = args[i + 1];
      if (v && !v.startsWith('--')) {
        out.push(v);
        i++;
        continue;
      }
      continue;
    }
    if (a.startsWith('--name=')) {
      const v = a.slice('--name='.length);
      if (v) out.push(v);
      continue;
    }
    out.push(a);
  }
  return out;
}

export function extractSourceOption(args = []) {
  let source = 'chat';
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--source') {
      source = args[i + 1] || 'chat';
      i++;
      continue;
    }
    if (a.startsWith('--source=')) {
      source = a.slice('--source='.length) || 'chat';
      continue;
    }
    out.push(a);
  }
  return { source, args: out };
}
