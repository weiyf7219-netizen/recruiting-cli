/**
 * 智联聊天列表分页采集的纯函数与默认限制。
 * 不依赖浏览器；供 zhaopin.mjs 与测试共用。
 */

export const DEFAULT_IM_LIST_LIMIT = 50;
export const DEFAULT_IM_MAX_SCROLLS = 120;

export function validateImListOptions({ limit, offset, maxScrolls, unread, excludeWeakening } = {}) {
  const out = {
    limit: DEFAULT_IM_LIST_LIMIT,
    offset: 0,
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
  if (offset !== undefined) {
    if (!Number.isInteger(offset) || offset < 0) {
      throw new Error('用法: im list 的 --offset 必须是大于等于 0 的整数');
    }
    out.offset = offset;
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

export function matchImRowsByName(rows = [], name = '') {
  const needle = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!needle) return [];
  const clean = (row) => String(row?.name ?? '').replace(/\s+/g, ' ').trim();
  const exact = (rows || []).filter((row) => clean(row) === needle);
  if (exact.length) return exact;
  return (rows || []).filter((row) => clean(row).includes(needle));
}

/** 按 candidateId 或姓名匹配聊天行；candidateId 优先且不做模糊匹配 */
export function matchImRows(rows = [], { candidateId = '', name = '' } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const id = String(candidateId ?? '').trim();
  if (id) return list.filter((row) => String(row?.candidateId ?? '').trim() === id);
  return matchImRowsByName(list, name);
}

export function dedupeImRows(rows = []) {
  const seen = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const key = imRowKey(row);
    if (!key || seen.has(key)) continue;
    seen.set(key, { ...row });
  }
  return Array.from(seen.values());
}

/**
 * 对已经按完整顺序排好的会话行做 offset/limit 窗口切片，并把 index 重排为窗口内序号。
 */
export function sliceImListWindow(rows = [], { offset = 0, limit = DEFAULT_IM_LIST_LIMIT } = {}) {
  const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
  const size = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_IM_LIST_LIMIT;
  return rows.slice(start, start + size).map((it, index) => ({
    ...it,
    domIndex: Number.isInteger(it.index) ? it.index : (it.domIndex ?? index),
    index,
  }));
}

/**
 * 把智联聊天页 virtual-list 的 dataSources 映射成与 DOM 采集一致的会话行。
 * 页面字段名不完全固定，这里按常见别名防御性读取；拿不到的字段留空。
 * 注意：本函数会被 toString() 注入页面执行，内部不能引用模块级变量/函数。
 */
export function mapImVirtualRows(rawItems = []) {
  const asPlainText = (value) => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object') return '';
    const s = String(value).replace(/\s+/g, ' ').trim();
    if (!s || s === 'null' || s === 'undefined') return '';
    return s;
  };
  const containersOf = (src) => {
    const out = [];
    const seen = new Set();
    const push = (v) => {
      if (!v || typeof v !== 'object' || seen.has(v)) return;
      seen.add(v);
      out.push(v);
    };
    push(src);
    const nestedKeys = [
      'item', 'session', 'candidate', 'resume', 'peer', 'user', 'contact',
      'latest', 'lastMessage', 'lastMsg', 'extra', 'data', 'record', 'detail',
      'candidateInfo', 'resumeInfo', 'basicInfo', 'baseInfo', 'peerInfo',
    ];
    for (const k of nestedKeys) {
      if (src && src[k] && typeof src[k] === 'object') push(src[k]);
    }
    const firstLevel = out.slice();
    for (const obj of firstLevel) {
      for (const k of nestedKeys) {
        if (obj && obj[k] && typeof obj[k] === 'object') push(obj[k]);
      }
    }
    return out;
  };

  const pickText = (containers, keys) => {
    for (const key of keys) {
      for (const c of containers) {
        const text = asPlainText(c[key]);
        if (text) return text;
      }
    }
    return '';
  };

  const pickNumber = (containers, keys) => {
    for (const key of keys) {
      for (const c of containers) {
        const v = c[key];
        if (v === null || v === undefined || typeof v === 'object') continue;
        if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, Math.trunc(v));
        const m = String(v).replace(/,/g, '').match(/-?\d+/);
        if (m) return Math.max(0, Number(m[0]) || 0);
      }
    }
    return 0;
  };

  const weakeningOf = (containers) => {
    const boolKeys = [
      'isWeakening', 'weakening', 'isGray', 'isGrey', 'gray', 'grey',
      'isHistoryUnread', 'historyUnread', 'isWeakUnread',
    ];
    const stateKeys = ['unreadState', 'unreadType', 'unreadReminderType', 'badgeType', 'unreadStyle', 'unreadLevel', 'tag', 'state'];
    for (const c of containers) {
      for (const k of boolKeys) {
        const v = c[k];
        if (v === true || v === 1 || v === '1' || v === 'true') return true;
      }
      for (const k of stateKeys) {
        const v = c[k];
        if (typeof v === 'string' && /weaken|weak|gray|grey|history/i.test(v)) return true;
      }
    }
    return false;
  };

  const rows = [];
  for (const raw of rawItems || []) {
    if (!raw || typeof raw !== 'object') continue;
    // dataSources 首尾会混入占位行：newGreeting（新招呼入口）与 loading（加载更多哨兵）。
    if (raw.sessionId === 'newGreeting' || raw.sessionId === 'loading') continue;
    if (raw.loading !== undefined && !raw.name && !raw.resumeNumber) continue;
    if (raw.showNewMsg === true && !raw.name && !raw.resumeNumber) continue;
    const c = containersOf(raw);
    const candidateId = pickText(c, [
      'resumeNumber', 'resumeNo', 'resumeId', 'candidateId', 'talentId', 'userId',
      'typeUserId', 'userMasterId', 'peerPartnerId', 'sessionId', 'peerId',
    ]) || null;
    const name = pickText(c, [
      'name', 'candidateName', 'resumeName', 'userName', 'realName', 'peerName', 'contactName', 'displayName',
    ]);
    const job = pickText(c, [
      'jobTitle', 'jobName', 'desiredJob', 'desiredJobType', 'positionName', 'expectJob', 'expectPosition', 'job', 'position',
    ]);
    const msg = pickText(c, [
      'lastSentence', 'lastMsg', 'lastMessage', 'msg', 'message', 'content', 'text', 'snippet', 'lastMessageContent', 'latestMessage',
    ]);
    const time = pickText(c, [
      'time', 'lastTime', 'lastMessageTime', 'updateTime', 'formatTime', 'sendTime', 'latestTime', 'createTime', 'updatedAt',
    ]);
    const unread = pickNumber(c, [
      'unreadCount', 'unreadNum', 'unread', 'unreadCnt', 'unreadMessageCount', 'msgUnreadCount', 'noReadCount', 'noReadNum',
    ]);
    const isWeakening = unread > 0 && weakeningOf(c);
    rows.push({
      index: rows.length,
      candidateId,
      candidateKey: candidateId ? `zhaopin:${candidateId}` : `zhaopin:weak:${name}|${job}`,
      idQuality: candidateId ? 'strong' : 'weak',
      idSource: candidateId ? 'vue:dataSources' : null,
      name,
      job,
      msg,
      time,
      unread,
      unreadState: unread > 0 ? (isWeakening ? 'weakening' : 'active') : 'none',
      isWeakening,
      source: 'vue',
    });
  }
  return rows;
}

/**
 * 用当前可见 DOM 行补强 dataSources 映射结果：可见行的未读角标和 weakening class 更准确。
 */
export function mergeImVirtualWithDom(virtualRows = [], domRows = []) {
  const byId = new Map();
  const byWeak = new Map();
  for (const d of domRows || []) {
    if (!d) continue;
    if (d.candidateId && !byId.has(d.candidateId)) byId.set(d.candidateId, d);
    const weak = `${d.name || ''}|${d.job || ''}`;
    if (weak !== '|' && !byWeak.has(weak)) byWeak.set(weak, d);
  }
  return (virtualRows || []).map((v, index) => {
    const d = (v.candidateId && byId.get(v.candidateId))
      || byWeak.get(`${v.name || ''}|${v.job || ''}`)
      || null;
    if (!d) return { ...v, index };
    const unread = Number(d.unread) || 0;
    const isWeakening = unread > 0 && !!d.isWeakening;
    return {
      ...v,
      index,
      candidateId: v.candidateId || d.candidateId || null,
      candidateKey: v.candidateId ? v.candidateKey : (d.candidateKey || v.candidateKey),
      idQuality: v.candidateId ? 'strong' : d.idQuality,
      idSource: v.idSource || d.idSource,
      name: v.name || d.name || '',
      job: v.job || d.job || '',
      msg: v.msg || d.msg || '',
      time: v.time || d.time || '',
      unread,
      unreadState: unread > 0 ? (isWeakening ? 'weakening' : 'active') : 'none',
      isWeakening,
      source: 'vue',
    };
  });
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
