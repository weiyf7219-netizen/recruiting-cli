/**
 * inbox：人才沟通
 *   count   轻量：新招呼 / 已读未回 / 行数
 *   status  角标行 + 未读消息数 + 已读未回 + 平台推荐行数
 *   list    全量会话行（含 cid）；只读，不打开、不标已读
 *   next    取第一条带未读角标的会话 → 打开 → 返回正文
 *
 * 口径：队列只认「角标 > 0 的会话」。平台推荐（cid 以 talent 结尾）没有角标，不归本命令。
 */
import { openChat } from '../core/cdp.mjs';
import { readState, collectRows, findVueRowByCid } from '../lib/chat-dom.mjs';
import { openRow, waitPanelForTarget } from '../lib/conversation.mjs';
import { fail } from '../cli/output.mjs';

const MAX_CHARS = 1500;

export async function count(args, { port }) {
  const ctx = await openChat(port);
  try {
    return await readState(ctx);
  } finally {
    try { ctx.ws.close(); } catch {}
  }
}

export const humanCount = (st) => {
  const greet = st.newGreet
    ? `${st.newGreet.count == null ? '-' : st.newGreet.count}${st.newGreet.capped ? '+' : ''}`
    : '-';
  return [
    `职位：${st.position == null ? '-' : st.position}`,
    `新招呼：${greet}   已读未回：${st.noReplyCount == null ? '-' : st.noReplyCount}   会话行：${st.rows}`,
  ];
};

export async function status(args, { port }) {
  const ctx = await openChat(port);
  try {
    const st = await readState(ctx);
    const rows = await collectRows(ctx, { maxRounds: args.maxRounds, maxRows: args.maxRows });
    const withBadge = rows.filter((r) => r.badge > 0 && r.kind === 'chat');
    return {
      ok: true,
      position: st.position,
      unreadRows: withBadge.length,
      unreadMessages: withBadge.reduce((s, r) => s + r.badge, 0),
      noReplyCount: st.noReplyCount,
      newGreet: st.newGreet,
      rowsScanned: rows.length,
      talentRows: rows.filter((r) => r.kind === 'talent').length,
      sample: rows.slice(0, 5).map((r) => ({ name: r.name, job: r.job, time: r.time, badge: r.badge, kind: r.kind })),
    };
  } finally {
    try { ctx.ws.close(); } catch {}
  }
}

export const humanStatus = (d) => [
  `职位：${d.position == null ? '-' : d.position}`,
  `未读角标：${d.unreadRows} 行 / ${d.unreadMessages} 条   已读未回：${d.noReplyCount == null ? '-' : d.noReplyCount}`,
  `已扫：${d.rowsScanned} 行（其中平台推荐 ${d.talentRows} 行，不计入未读）`,
];

export function selectListRows(rows, { unread = false } = {}) {
  return (rows || [])
    .filter((r) => !unread || (r.kind === 'chat' && r.badge > 0))
    .map((r) => ({
      cid: r.cid,
      kind: r.kind,
      name: r.name,
      ...(r.alias ? { alias: r.alias } : {}),
      job: r.job,
      badge: r.badge,
      time: r.time,
      snippet: r.snippet,
    }));
}

export async function list(args, { port }) {
  const ctx = await openChat(port);
  try {
    const rows = await collectRows(ctx, { maxRounds: args.maxRounds, maxRows: args.maxRows });
    return selectListRows(rows, { unread: args.unread === true });
  } finally {
    try { ctx.ws.close(); } catch {}
  }
}

export const humanList = (items) => {
  if (!items.length) return ['没有会话行'];
  return [
    `会话 ${items.length} 行`,
    ...items.map((r) => `[${r.kind}] ${r.cid}  ${r.name} / ${r.job}  未读=${r.badge}  ${r.time}  ${r.snippet}`),
  ];
};

export function resolveOpenTarget(rows, { name = null, cid = null } = {}) {
  const all = Array.isArray(rows) ? rows : [];
  const chats = all.filter((r) => r.kind === 'chat');
  if (cid) {
    const found = all.find((r) => r.cid === cid);
    if (!found) return { ok: false, error: 'row_not_found', target: { cid, name: '-', job: '-', badge: null } };
    return { ok: true, target: found };
  }
  if (!name) return { ok: false, error: 'args_invalid' };
  const namesOf = (r) => [r.name, r.alias].filter(Boolean).map(String);
  const exact = chats.filter((r) => namesOf(r).includes(name));
  const loose = exact.length ? exact : chats.filter((r) => namesOf(r).some((n) => n.includes(name) || name.includes(n)));
  if (!loose.length) {
    const names = [...new Set(chats.map((r) => r.name))].slice(0, 12);
    return { ok: false, error: 'name_not_found', message: `没找到「${name}」。当前会话里有：${names.join('、') || '(空)'}` };
  }
  if (loose.length > 1) {
    return {
      ok: false,
      error: 'name_ambiguous',
      message: `「${name}」匹配到 ${loose.length} 个会话，请用 --cid 指定：\n` + loose.map((r) => `  ${r.cid}  ${r.name}  ${r.job}`).join('\n'),
    };
  }
  return { ok: true, target: loose[0] };
}

async function readMatchedPanel(ctx, target) {
  let res = await waitPanelForTarget(ctx, { cid: target.cid, name: target.name });
  if (res.matched) return res;
  // 兜底：慢加载/虚拟列表重渲染时再点一次，再等面板切过来
  const again = await openRow(ctx, target.cid);
  if (!again.ok) return res;
  res = await waitPanelForTarget(ctx, { cid: target.cid, name: target.name, tries: 8, stepMs: 400 });
  return res;
}

export async function next(args, { port }) {
  const ctx = await openChat(port);
  try {
    const rows = await collectRows(ctx, { maxRounds: args.maxRounds, maxRows: args.maxRows });
    const target = rows.find((r) => r.badge > 0 && r.kind === 'chat');
    if (!target) return { ok: true, opened: 0, note: '没有带未读角标的会话' };
    if (args.dryRun) return { ok: true, opened: 0, dryRun: true, target };

    const hit = await openRow(ctx, target.cid);
    if (!hit.ok) return { ok: false, opened: 0, error: hit.reason, target };

    const { matched, panel } = await readMatchedPanel(ctx, target);
    const maxChars = Number(args.maxChars) > 0 ? Number(args.maxChars) : MAX_CHARS;
    const text = (panel.text || '').slice(0, maxChars);
    const body = {
      target,
      header: panel.header,
      selectedCid: panel.selectedCid || '',
      headerMatched: matched,
      tabs: panel.tabs,
      text,
      truncated: (panel.text || '').length > maxChars,
    };
    if (!matched) return { ok: false, opened: 0, error: 'header_mismatch', ...body };
    return { ok: true, opened: 1, ...body };
  } finally {
    try { ctx.ws.close(); } catch {}
  }
}

export const humanNext = (d) => {
  if (!d.ok && d.error) {
    return [`未打开：${d.error}${d.header ? `（当前标题：${d.header}）` : ''}${d.target ? ` 目标：${d.target.name || '-'}` : ''}`];
  }
  if (!d.opened) return [d.note || (d.dryRun ? `将打开：${d.target.name}（${d.target.job}）` : '未打开')];
  const alias = d.target.alias && d.target.alias !== d.target.name ? `（${d.target.alias}）` : '';
  return [
    `已打开：${d.target.name}${alias}（${d.target.job}）  角标 ${d.target.badge}`,
    `标题匹配：${d.headerMatched ? '是' : '否（' + d.header + '）'}`,
    `面板 tab：${(d.tabs || []).join(' / ') || '-'}`,
    '---',
    d.text || '(未读到正文)',
  ];
};

/**
 * inbox open --name X | --cid X
 * 例外补偿：按人点名打开。注意「打开即已读」，会消耗未读角标。
 */
export async function open(args, { port }) {
  if (!args.name && !args.cid) fail('需要 --name <姓名> 或 --cid <会话ID>', 2);
  const ctx = await openChat(port);
  try {
    let target = null;
    // 快速路径：带 --cid 时直接读当前 Vue 会话列表（不切 tab、不滚动、不全量采集）
    if (args.cid) {
      const quick = await findVueRowByCid(ctx, String(args.cid)).catch(() => null);
      if (quick) target = quick;
    }
    if (!target) {
      const rows = await collectRows(ctx, { maxRounds: args.maxRounds, maxRows: args.maxRows });
      const resolved = resolveOpenTarget(rows, { name: args.name, cid: args.cid });
      if (!resolved.ok) {
        if (resolved.error === 'name_not_found') fail(resolved.message, 1);
        if (resolved.error === 'name_ambiguous') fail(resolved.message, 2);
        return { ok: false, opened: 0, error: resolved.error, target: resolved.target };
      }
      target = resolved.target;
    }

    if (args.dryRun) return { ok: true, opened: 0, dryRun: true, target };

    const hit = await openRow(ctx, target.cid);
    if (!hit.ok) return { ok: false, opened: 0, error: hit.reason, target };

    const { matched, panel } = await readMatchedPanel(ctx, target);
    const maxChars = Number(args.maxChars) > 0 ? Number(args.maxChars) : MAX_CHARS;
    const text = (panel.text || '').slice(0, maxChars);
    const body = {
      target,
      header: panel.header,
      selectedCid: panel.selectedCid || '',
      headerMatched: matched,
      tabs: panel.tabs,
      text,
      truncated: (panel.text || '').length > maxChars,
    };
    if (!matched) return { ok: false, opened: 0, error: 'header_mismatch', ...body };
    return { ok: true, opened: 1, ...body };
  } finally {
    try { ctx.ws.close(); } catch {}
  }
}

export const humanOpen = humanNext;
