/**
 * 聊天页 Vue 会话数据 → inbox 行结构（纯函数，便于单测）
 * 页面数据来源：conversation-list 组件的 conversationListForShow + conversationMap
 */
const pad2 = (n) => String(n).padStart(2, '0');

function parseDate(value, fallbackUnix) {
  if (value != null && String(value).trim()) {
    const s = String(value).trim();
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
      if (!Number.isNaN(d.getTime())) return d;
    }
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (fallbackUnix != null && fallbackUnix !== '') {
    const n = Number(fallbackUnix);
    if (Number.isFinite(n) && n > 0) return new Date(n > 1e12 ? n : n * 1000);
  }
  return null;
}

export function formatInboxTime(value, fallbackUnix = null, now = new Date()) {
  const d = parseDate(value, fallbackUnix);
  if (!d) return '';
  const ymd = (x) => `${x.getFullYear()}-${x.getMonth() + 1}-${x.getDate()}`;
  const today = ymd(now);
  if (ymd(d) === today) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (ymd(d) === ymd(y)) return '昨天';
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatInboxSnippet(lastMessage) {
  if (!lastMessage) return '';
  let text = String(lastMessage.messageForShow || lastMessage.text || '');
  if (!text) return '';
  if (lastMessage.cloudCustomData) {
    try {
      const data = JSON.parse(String(lastMessage.cloudCustomData));
      const deliver = data && (data.deliverSend || (data.extraInfo && data.extraInfo.deliverSend));
      const msgType = deliver && deliver.data && deliver.data.messageType;
      if (msgType === 'greet' && !text.startsWith('[新招呼]')) text = `[新招呼] ${text}`;
    } catch {}
  }
  return text.slice(0, 80);
}

/** 单条 Vue 会话 → 统一行；无效返回 null */
export function mapVueInboxItem(raw, now = new Date()) {
  if (!raw) return null;
  const cid = String(raw.cid || '').trim();
  if (!cid || cid.startsWith('line-')) return null;
  const kind = cid.endsWith('talent') ? 'talent' : 'chat';

  if (kind === 'talent') {
    const ex = raw.extraInfo || {};
    return {
      cid,
      kind,
      name: String(ex.cname || raw.cName || raw.nick || ''),
      job: String(ex.jobName || raw.jobName || ''),
      badge: 0,
      time: String(raw.showTimeList || raw.showTimeContent || ''),
      snippet: String(raw.greetTips || '').slice(0, 80),
    };
  }

  const unread = Number(raw.unreadCount);
  const lastMessage = raw.lastMessage || null;
  const name = String(raw.cName || raw.nick || '');
  const alias = String(raw.nick || '');
  const row = {
    cid,
    kind,
    name,
    job: String(raw.jobName || ''),
    badge: Number.isFinite(unread) && unread > 0 ? Math.trunc(unread) : 0,
    time: formatInboxTime(raw.msgTime, lastMessage && lastMessage.lastTime, now),
    snippet: formatInboxSnippet(lastMessage),
  };
  if (alias && alias !== name) row.alias = alias;
  return row;
}

/** 批量映射并按 cid 去重（保留页面顺序） */
export function mapVueInboxItems(items, now = new Date()) {
  const seen = new Set();
  const out = [];
  for (const item of (Array.isArray(items) ? items : [])) {
    const row = mapVueInboxItem(item, now);
    if (!row || seen.has(row.cid)) continue;
    seen.add(row.cid);
    out.push(row);
  }
  return out;
}
