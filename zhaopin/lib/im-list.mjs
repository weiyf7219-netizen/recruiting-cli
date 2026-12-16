/**
 * 智联聊天列表分页采集的纯函数与默认限制。
 * 不依赖浏览器；供 zhaopin.mjs 与测试共用。
 */

export const DEFAULT_IM_LIST_LIMIT = 50;
export const DEFAULT_IM_MAX_SCROLLS = 120;

export function validateImListOptions({ limit, maxScrolls, unread } = {}) {
  const out = {
    limit: DEFAULT_IM_LIST_LIMIT,
    maxScrolls: DEFAULT_IM_MAX_SCROLLS,
    unread: unread === true,
  };
  if (limit !== undefined) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error('用法: im list 的 --limit 必须是大于等于 1 的整数');
    }
    out.limit = limit;
  }
  if (maxScrolls !== undefined) {
    if (!Number.isInteger(maxScrolls) || maxScrolls < 1) {
      throw new Error('用法: im list 的 --max-scrolls 必须是大于等于 1 的整数');
    }
    out.maxScrolls = maxScrolls;
  }
  return out;
}

export function imRowKey(row) {
  if (!row || typeof row !== 'object') return '';
  if (row.candidateId) return `id:${row.candidateId}`;
  if (row.candidateKey) return `key:${row.candidateKey}`;
  return `weak:${[row.name, row.job, row.time, row.msg]
    .map((x) => String(x || '').replace(/\s+/g, ' ').trim())
    .join('|')}`;
}

export function createImListAccumulator({ limit = DEFAULT_IM_LIST_LIMIT } = {}) {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error('用法: im list 的 --limit 必须是大于等于 1 的整数');
  }
  const seen = new Map();

  function addRows(rows = []) {
    let added = 0;
    for (const row of rows) {
      if (!row) continue;
      const key = imRowKey(row);
      if (!key || seen.has(key)) continue;
      seen.set(key, { ...row });
      added += 1;
      if (seen.size >= limit) break;
    }
    return added;
  }

  return {
    addRows,
    get size() {
      return seen.size;
    },
    reachedLimit() {
      return seen.size >= limit;
    },
    items() {
      return Array.from(seen.values())
        .slice(0, limit)
        .map((it, index) => ({ ...it, domIndex: it.index, index }));
    },
  };
}

export function summarizeImItems(items = []) {
  const unread = items.filter((it) => Number(it.unread) > 0);
  return {
    rows: items.length,
    unreadRows: unread.length,
    unreadTotal: unread.reduce((sum, it) => sum + (Number(it.unread) || 0), 0),
    items,
    firstUnread: unread[0] || null,
  };
}
