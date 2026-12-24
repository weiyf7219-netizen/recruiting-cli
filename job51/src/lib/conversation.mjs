/**
 * 打开一个会话并读右侧面板
 * 选择器来自实机校准；改版时先在页面里 dump 再改这里
 */
import { clickAt } from './chat-dom.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function findRowCoords(ctx, cid) {
  const probe = () => ctx.ev(`(() => {
    const rows = [...document.querySelectorAll('.list-item')].filter(e => e.offsetParent !== null);
    const el = rows.find(e => e.getAttribute('data-conversation-id') === ${JSON.stringify(cid)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + 80), y: Math.round(b.top + b.height / 2) };
  })()`);

  let pos = await probe();
  if (pos) return pos;

  // 人才沟通列表是虚拟滚动：新招呼会话未必在当前 DOM 里。
  // 先按 Vue 列表中的索引估算 scrollTop，附近找不到再从头顺序滚动。
  const info = await ctx.ev(`(() => {
    const c = document.querySelector('.content');
    const list = document.querySelector('.conversation-list');
    const vm = list && list.__vue__;
    let idx = -1;
    let count = 0;
    if (vm && Array.isArray(vm.conversationListForShow)) {
      count = vm.conversationListForShow.length;
      idx = vm.conversationListForShow.findIndex((it) => String((it && it.conversationID) || '') === ${JSON.stringify(cid)});
    }
    return {
      idx,
      count,
      scrollTop: c ? Math.round(c.scrollTop) : 0,
      scrollH: c ? Math.round(c.scrollHeight) : 0,
      clientH: c ? Math.round(c.clientHeight) : 0,
    };
  })()`);

  const scrollTo = async (top) => {
    await ctx.ev(`(() => { const c = document.querySelector('.content'); if (c) c.scrollTop = ${Math.max(0, Math.round(top))}; return c ? c.scrollTop : 0; })()`);
    await sleep(350);
    return await probe();
  };

  if (info && info.scrollH > 0 && info.idx >= 0 && info.count > 0) {
    const base = (info.idx / info.count) * info.scrollH;
    const offsets = [0, -info.clientH * 0.5, info.clientH * 0.5, -info.clientH, info.clientH, -info.clientH * 2, info.clientH * 2];
    for (const off of offsets) {
      pos = await scrollTo(base + off);
      if (pos) return pos;
    }
  }

  if (info && info.scrollH > 0) {
    const step = Math.max(200, Math.round((info.clientH || 600) * 0.8));
    for (let top = 0; top <= info.scrollH + step; top += step) {
      pos = await scrollTo(top);
      if (pos) return pos;
    }
  }
  return null;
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
