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

  if (info && info.idx >= 0 && info.count > 0) {
    // 虚拟列表自带按索引跳转：直接定位到目标行，避免逐屏滚动
    const jumped = await ctx.ev(`(() => {
      const el = document.querySelector('.conversation-list');
      const vm = el && el.__vue__;
      if (!vm || typeof vm.scrollToIndex !== 'function') return false;
      try { vm.scrollToIndex(${Number(info.idx) || 0}); return true; } catch (e) { return false; }
    })()`);
    if (jumped) {
      for (let i = 0; i < 6; i++) {
        await sleep(200);
        pos = await probe();
        if (pos) return pos;
      }
    }
  }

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

/** 关闭右侧在线简历面板，避免残留面板遮挡点击或显示上一位候选人的内容 */
export async function closeResumePanel(ctx) {
  const pos = await ctx.ev(`(() => {
    const el = [...document.querySelectorAll('.con-close')].filter(e => e.offsetParent !== null)[0];
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  })()`);
  if (!pos) return false;
  await clickAt(ctx, pos.x, pos.y);
  await sleep(400);
  return true;
}

/** 标题姓名匹配：支持平台匿名标题（如 柯先生 / 柯女士 对应 柯贤军） */
export function headerMatchesName(header, name) {
  if (!name) return true;
  const target = String(name).trim();
  if (!target) return true;
  const segs = String(header || '').split('|').map((s) => s.trim()).filter(Boolean);
  if (!segs.length) return false;
  if (segs.some((s) => s === target || s.includes(target))) return true;
  return segs.some((s) => {
    const m = s.match(/^([\u4e00-\u9fa5])(?:先生|女士|小姐)$/);
    return !!m && target.length >= 2 && target.startsWith(m[1]);
  });
}

export async function openRow(ctx, cid) {
  await closeResumePanel(ctx);
  const c = await findRowCoords(ctx, cid);
  if (!c) return { ok: false, reason: 'row_not_found' };
  await clickAt(ctx, c.x, c.y);
  await sleep(1900);
  return { ok: true };
}

/**
 * 点击后等右侧面板切到目标会话（虚拟列表/网络慢时内容可能仍是上一位），避免读到串档简历
 * 返回 { matched, panel }
 */
export async function waitPanelForTarget(ctx, { cid = null, name = null, tries = 10, stepMs = 400 } = {}) {
  const targetCid = cid ? String(cid) : null;
  const matches = (p) => {
    if (!p || !p.header) return false;
    if (targetCid && p.selectedCid && p.selectedCid === targetCid) return true;
    if (name && headerMatchesName(p.header, name)) return true;
    return false;
  };
  let panel = await readPanel(ctx);
  for (let i = 0; i < tries; i++) {
    if (matches(panel)) return { matched: true, panel };
    await sleep(stepMs);
    panel = await readPanel(ctx);
  }
  return { matched: matches(panel), panel };
}

export async function readPanel(ctx) {
  return await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    const headers = [...new Set([...document.querySelectorAll('.chat-new-header .im_userName, .chat-new-header .username-text')]
      .filter(e => e.offsetParent !== null).map(e => norm(e.innerText)).filter(Boolean))];
    const header = headers.join('|');
    const selected = document.querySelector('.list-item.selected[data-conversation-id]');
    const selectedCid = selected ? (selected.getAttribute('data-conversation-id') || '') : '';
    const tabs = [...document.querySelectorAll('.el-tabs__item, [class*="resume-tab"]')]
      .filter(e => e.offsetParent !== null).map(e => norm(e.innerText));
    const body = document.querySelector('.chat-content, .im-chat-list, .message-list, .chat-new-content');
    return { header, selectedCid, tabs, text: body ? body.innerText : '' };
  })()`);
}
