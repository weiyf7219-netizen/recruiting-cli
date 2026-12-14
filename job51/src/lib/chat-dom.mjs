/**
 * 人才沟通页的 DOM 读取与最小点击动作
 * 选择器来自实机校准；平台改版时用 --dump 存快照再改这里
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function clickAt(ctx, x, y) {
  await ctx.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await ctx.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

export async function rawState(ctx) {
  const st = await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    const num = s => { const m = String(s || '').match(/(\\d+)/); return m ? Number(m[1]) : 0; };
    const active = document.querySelector('.position-menu .menu-item_active');
    const cb = document.querySelector('.unread-checkbox');
    const sub = [...document.querySelectorAll('.el-tabs__item')].filter(e => e.offsetParent !== null)
      .map(e => ({ text: norm(e.innerText), active: e.classList.contains('is-active') }));
    const tabs = [...document.querySelectorAll('.tab-item')].filter(e => e.offsetParent !== null)
      .map(e => ({ text: norm(e.innerText), active: e.classList.contains('active') }));
    const readTab = sub.find(t => /^未读/.test(t.text));
    const noreplyTab = sub.find(t => /^已读未回/.test(t.text));
    const greetTab = tabs.find(t => /^新招呼/.test(t.text));
    return {
      position: active ? norm(active.innerText) : null,
      unreadFilterOn: cb ? cb.classList.contains('is-checked') : null,
      unreadCount: readTab ? num(readTab.text) : null,
      noReplyCount: noreplyTab ? num(noreplyTab.text) : null,
      newGreetText: greetTab ? greetTab.text : null,
      activeTab: (tabs.find(t => t.active) || {}).text || null,
      tabs,
      rows: document.querySelectorAll('.list-item').length,
    };
  })()`);
  if (st) {
    const t = st.newGreetText;
    st.newGreet = t ? { text: t, count: (t.match(/(\d+)/) || [])[1] ? Number((t.match(/(\d+)/) || [])[1]) : null, capped: t.includes('+') } : null;
    delete st.newGreetText;
  }
  return st;
}

export async function selectTab(ctx, tab) {
  if (!tab) return { ok: true, skipped: true };
  const info = await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    const els = [...document.querySelectorAll('.tab-item')].filter(e => e.offsetParent !== null);
    const key = ${JSON.stringify(tab)};
    const el = els.find(e => norm(e.innerText) === key) || els.find(e => norm(e.innerText).startsWith(key));
    if (!el) return { ok: false, reason: 'not_found', tabs: els.map(e => norm(e.innerText)) };
    if (el.classList.contains('active')) return { ok: true, already: true };
    const r = el.getBoundingClientRect();
    return { ok: true, already: false, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  if (!info.ok) return info;
  if (info.already) return { ok: true, already: true };
  // Vue 不响应 JS click，必须真实鼠标事件
  await clickAt(ctx, info.x, info.y);
  await sleep(1600);
  const active = await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    const els = [...document.querySelectorAll('.tab-item')].filter(e => e.offsetParent !== null);
    const a = els.find(e => e.classList.contains('active'));
    return a ? norm(a.innerText) : null;
  })()`);
  return { ok: !!(active && active.startsWith(tab)), active };
}

/**
 * 「未读·N / 已读未回·M」子 tab 只在 全部 / 新招呼 分类下渲染
 * 换分类可强制重渲染，所以读不到时借一次切 tab
 */
export async function readState(ctx) {
  let st = await rawState(ctx);
  for (let i = 0; i < 3 && st.unreadCount == null; i++) {
    await selectTab(ctx, '新招呼');
    await sleep(1800);
    await selectTab(ctx, '全部');
    await sleep(2200);
    st = await rawState(ctx);
  }
  return st;
}

// ---------- 会话行采集 ----------
const TIME_RE = /(刚刚|\d+\s*分钟前|\d+\s*小时前|昨天|前天|\d{1,2}:\d{2}|\d{1,2}\/\d{1,2}|\d{4}-\d{1,2}-\d{1,2})/;

/** 行文本 → 结构化；返回 null 表示分隔行（如“两周前的消息”） */
export function parseRow(raw) {
  const cid = raw.cid || '';
  if (!cid || cid.startsWith('line-')) return null;
  const lines = (raw.text || '').split('\n').map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return null;

  const badge = /^\d+$/.test(raw.badge || '') ? Number(raw.badge) : 0;
  let name = raw.username || '';
  let job = raw.jobname || '';
  if (!name) {
    if (lines.length >= 3 && /^\d+$/.test(lines[0])) {
      // 平台推荐：序号 / 姓名 / 岗位 / 时间 / 摘要
      name = lines[1];
      job = lines[2];
    } else {
      const m = lines[0].match(/^(\S+)\s+(.+)$/);
      if (m) { name = m[1]; job = m[2]; } else { name = lines[0]; }
    }
  }

  const tm = (raw.text || '').match(TIME_RE);
  const time = tm ? tm[1] : '';
  const kind = cid.endsWith('talent') ? 'talent' : 'chat';

  let snippet = '';
  const idx = time ? lines.findIndex((l) => l === time) : -1;
  if (idx >= 0 && lines[idx + 1]) snippet = lines[idx + 1];
  else if (kind === 'talent' && lines.length >= 5) snippet = lines[4];

  return { cid, kind, name, job, time, badge, snippet: snippet.slice(0, 80) };
}

/** 滚动采集：按 cid 去重，滚到底即停；末尾把滚动条还原到顶部 */
export async function collectRows(ctx, { maxRounds = 10, step = 0.9 } = {}) {
  const seen = new Map();
  for (let i = 0; i < maxRounds; i++) {
    const snap = await ctx.ev(`(() => {
      const c = document.querySelector('.content');
      const rows = [...document.querySelectorAll('.list-item')].filter(e => e.offsetParent !== null).map(el => ({
        cid: el.getAttribute('data-conversation-id') || '',
        badge: el.querySelector('.el-badge__content') ? el.querySelector('.el-badge__content').innerText.trim() : '',
        username: el.querySelector('.username') ? el.querySelector('.username').innerText.trim() : '',
        jobname: el.querySelector('.jobname') ? el.querySelector('.jobname').innerText.trim() : '',
        text: el.innerText || ''
      }));
      return { rows, scrollTop: c ? Math.round(c.scrollTop) : 0, scrollH: c ? c.scrollHeight : 0, clientH: c ? c.clientHeight : 0 };
    })()`);

    if (!snap.rows.length) { await sleep(700); continue; }
    for (const raw of snap.rows) {
      const r = parseRow(raw);
      if (r && !seen.has(r.cid)) seen.set(r.cid, r);
    }

    const atBottom = snap.scrollTop + snap.clientH >= snap.scrollH - 8;
    if (atBottom) {
      await sleep(1200);
      const h = await ctx.ev(`(() => { const c = document.querySelector('.content'); return c ? c.scrollHeight : 0; })()`);
      if (h <= snap.scrollH + 8) break;
    }
    await ctx.ev(`(() => { const c = document.querySelector('.content'); if (!c) return 0; c.scrollTop = Math.min(c.scrollHeight, c.scrollTop + c.clientHeight * ${step}); return c.scrollTop; })()`);
    await sleep(600);
  }
  await ctx.ev(`(() => { const c = document.querySelector('.content'); if (c) c.scrollTop = 0; return 0; })()`);
  await sleep(500);
  // 末尾回顶部再补一帧：滚动过程中新到达的消息会插到最上面，不补会漏
  const last = await ctx.ev(`(() => [...document.querySelectorAll('.list-item')].filter(e => e.offsetParent !== null).map(el => ({
    cid: el.getAttribute('data-conversation-id') || '',
    badge: el.querySelector('.el-badge__content') ? el.querySelector('.el-badge__content').innerText.trim() : '',
    username: el.querySelector('.username') ? el.querySelector('.username').innerText.trim() : '',
    jobname: el.querySelector('.jobname') ? el.querySelector('.jobname').innerText.trim() : '',
    text: el.innerText || ''
  })))()`);
  for (const raw of last || []) {
    const r = parseRow(raw);
    if (r && !seen.has(r.cid)) seen.set(r.cid, r);
  }
  await sleep(200);
  return [...seen.values()];
}
