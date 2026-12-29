/**
 * 前程无忧批量读取简历详情（`job51 inspect --resume-ids-file <file>`）的纯逻辑部分。
 *
 * 背景：Agent / 脚本为了批量读详情，会写 shell 循环逐条调 `51job inspect`。
 * 这里把「批量」收进 CLI：逐份简历过本地节流，单条失败继续，风控/登录失效立即中止。
 */
import fs from 'node:fs';

/** 读取 --resume-ids-file：每行一个简历 ID，忽略空行与 # 注释，去重保序 */
export function readResumeIdsFile(file) {
  const target = String(file || '').trim();
  if (!target) throw new Error('参数 --resume-ids-file 不能为空');
  let text;
  try {
    text = fs.readFileSync(target, 'utf8');
  } catch (error) {
    throw new Error(`无法读取简历 ID 文件: ${target}（${error && error.code ? error.code : '读取失败'}）`);
  }
  const ids = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    if (!ids.includes(line)) ids.push(line);
  }
  if (ids.length === 0) throw new Error(`简历 ID 文件为空: ${target}`);
  return ids;
}

/** 把简历 ID 变成安全的文件名（去掉路径分隔符等） */
export function safeResumeId(id) {
  return String(id || '').replace(/[^A-Za-z0-9._-]/g, '_');
}

/**
 * 逐个调用 openOne(id)，每次调用前先 pace()。
 * @param {object} opts
 * @param {string[]} opts.ids
 * @param {(id: string) => Promise<object>} opts.openOne
 * @param {() => Promise<void>} opts.pace
 * @param {(message: string) => boolean} [opts.isFatal]
 */
export async function runDetailBatch({ ids, openOne, pace, isFatal }) {
  const results = [];
  let paceStopped = null;
  for (const id of ids) {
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
      const summary = await openOne(id);
      results.push({ resumeId: id, ok: true, ...summary });
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      if (typeof isFatal === 'function' && isFatal(message)) throw error;
      results.push({ resumeId: id, ok: false, error: message });
    }
  }
  return { results, paceStopped };
}
