/**
 * 批量读取搜索详情（`zhaopin detail --indices 0,2,5 --confirm`）的纯逻辑部分。
 *
 * 背景：Agent / 脚本为了批量看详情，会写 shell 循环逐条调 `zhaopin detail --index N --confirm`。
 * 这里把「批量」收进 CLI：逐个序号过本地节流，单条失败继续，风控/登录失效立即中止。
 */

/** 解析 --indices：逗号/空白分隔的非负整数，按出现顺序去重 */
export function parseDetailIndices(raw) {
  const text = String(raw ?? '').trim();
  if (!text) {
    throw new Error('参数 --indices 需要逗号分隔的序号，如 --indices 0,2,5');
  }
  const out = [];
  for (const part of text.split(/[,，\s]+/).filter(Boolean)) {
    if (!/^\d+$/.test(part)) {
      throw new Error(`参数 --indices 序号必须是从 0 开始的整数，当前值: ${part}`);
    }
    const value = Number(part);
    if (!Number.isSafeInteger(value)) {
      throw new Error(`参数 --indices 序号超出安全整数范围，当前值: ${part}`);
    }
    if (!out.includes(value)) out.push(value);
  }
  if (out.length === 0) {
    throw new Error('参数 --indices 需要逗号分隔的序号，如 --indices 0,2,5');
  }
  return out;
}

/**
 * 逐个调用 openOne(index)，每次调用前先 pace()。
 * @param {object} opts
 * @param {number[]} opts.indices
 * @param {(index: number) => Promise<object>} opts.openOne
 * @param {() => Promise<void>} opts.pace
 * @param {(message: string) => boolean} [opts.isFatal]
 */
export async function runDetailBatch({ indices, openOne, pace, isFatal }) {
  const results = [];
  let paceStopped = null;
  for (const index of indices) {
    try {
      await pace();
    } catch (error) {
      if (error && error.name === 'PaceLimitError') {
        paceStopped = error.message || String(error);
        break;
      }
      throw error;
    }
    try {
      const summary = await openOne(index);
      results.push({ ok: true, ...summary });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      if (typeof isFatal === 'function' && isFatal(message)) throw error;
      results.push({
        index,
        ok: false,
        error: message,
        ...(error && error.summary ? { summary: error.summary } : {}),
      });
    }
  }
  return { results, paceStopped };
}
