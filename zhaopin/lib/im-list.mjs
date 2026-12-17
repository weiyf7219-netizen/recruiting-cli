/**
 * 智联聊天列表分页采集的纯函数与默认限制。
 * 不依赖浏览器；供 zhaopin.mjs 与测试共用。
 */

export const DEFAULT_IM_LIST_LIMIT = 50;
export const DEFAULT_IM_MAX_SCROLLS = 120;

export function validateImListOptions({ limit, maxScrolls, unread, excludeWeakening } = {}) {
  const out = {
    limit: DEFAULT_IM_LIST_LIMIT,
    maxScrolls: DEFAULT_IM_MAX_SCROLLS,
    unread: unread === true,
    excludeWeakening: excludeWeakening === true,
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

export function isWeakeningRow(row) {
  if (!row || typeof row !== 'object') return false;
  return row.unreadState === 'weakening' || row.isWeakening === true;
}

/**
 * 从当前页 DOM 行中选出本次要收集的会话。
 * 智联把较旧未读折叠成灰色 weakening 行；开启 excludeWeakening 时，
 * 遇到第一条 weakening 未读就停止，不再继续向历史滚动。
 */
export function selectImListRows(items = [], { unread = false, excludeWeakening = false } = {}) {
  if (!unread) return { rows: items.slice(), boundary: false };
  const rows = [];
  for (const item of items) {
    if (!item || Number(item.unread) <= 0) continue;
    if (excludeWeakening && isWeakeningRow(item)) {
      return { rows, boundary: true };
    }
    rows.push(item);
  }
  return { rows, boundary: false };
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
  const activeUnread = unread.filter((it) => !isWeakeningRow(it));
  const weakening = unread.filter((it) => isWeakeningRow(it));
  const sumUnread = (list) => list.reduce((sum, it) => sum + (Number(it.unread) || 0), 0);
  return {
    rows: items.length,
    unreadRows: unread.length,
    unreadTotal: sumUnread(unread),
    activeUnreadRows: activeUnread.length,
    activeUnreadTotal: sumUnread(activeUnread),
    weakeningRows: weakening.length,
    weakeningUnreadTotal: sumUnread(weakening),
    items,
    firstUnread: unread[0] || null,
    firstActiveUnread: activeUnread[0] || null,
  };
}
