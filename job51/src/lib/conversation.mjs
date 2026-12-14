/**
 * 打开一个会话并读右侧面板
 * 选择器来自实机校准；改版时先在页面里 dump 再改这里
 */
import { clickAt } from './chat-dom.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function findRowCoords(ctx, cid) {
  return await ctx.ev(`(() => {
    const rows = [...document.querySelectorAll('.list-item')].filter(e => e.offsetParent !== null);
    const el = rows.find(e => e.getAttribute('data-conversation-id') === ${JSON.stringify(cid)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + 80), y: Math.round(b.top + b.height / 2) };
  })()`);
}

export async function openRow(ctx, cid) {
  const c = await findRowCoords(ctx, cid);
  if (!c) return { ok: false, reason: 'row_not_found' };
  await clickAt(ctx, c.x, c.y);
  await sleep(1900);
  return { ok: true };
}

export async function readPanel(ctx) {
  return await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    const header = [...document.querySelectorAll('.chat-new-header .im_userName, .chat-new-header .username-text')]
      .filter(e => e.offsetParent !== null).map(e => norm(e.innerText)).join('|');
    const tabs = [...document.querySelectorAll('.el-tabs__item, [class*="resume-tab"]')]
      .filter(e => e.offsetParent !== null).map(e => norm(e.innerText));
    const body = document.querySelector('.chat-content, .im-chat-list, .message-list, .chat-new-content');
    return { header, tabs, text: body ? body.innerText : '' };
  })()`);
}
