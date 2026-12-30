/**
 * resume-text：直接读取会话右侧「在线简历」的 DOM 文本
 *
 * 不做 PDF 导出、不点「保存到本地」、不落盘；只读 .con-ehire .resume 中
 * baseinfo-container + otherinfo 的 innerText。读前关闭残留面板，读后关闭面板。
 */
import { clickAt } from '../lib/chat-dom.mjs';
import { openRow, readPanel, closeResumePanel, headerMatchesName, waitPanelForTarget } from '../lib/conversation.mjs';
import { fail } from '../cli/output.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ONLINE_BTN = '.chat-user-operate .file-style.online, .file-style.online';

async function waitPanel(ctx, tries = 16, stepMs = 500) {
  for (let i = 0; i < tries; i++) {
    const ok = await ctx.ev(`(() => !!document.querySelector('.con-ehire .resume, .con-ehire .baseinfo-container'))()`);
    if (ok) return true;
    await sleep(stepMs);
  }
  return false;
}

async function expandAll(ctx) {
  for (let i = 0; i < 8; i++) {
    const pos = await ctx.ev(`(() => {
      const c = document.querySelector('.con-ehire');
      if (!c) return null;
      const el = [...c.querySelectorAll('*')]
        .filter(e => e.offsetParent !== null && ['展开', '展开更多', '全部展开', '查看更多'].includes((e.innerText || '').trim()))
        .pop();
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
    })()`);
    if (!pos) break;
    await clickAt(ctx, pos.x, pos.y);
    await sleep(350);
  }
}

async function extractText(ctx) {
  return await ctx.ev(`(() => {
    const c = document.querySelector('.con-ehire');
    if (!c) return null;
    const clean = (s) => String(s || '')
      .split('\\n')
      .map(x => x.trim())
      .filter(x => x && !['展开', '收起', '展开更多', '全部展开', '查看更多'].includes(x))
      .join('\\n');
    const parts = [];
    const base = c.querySelector('.resume .baseinfo-container');
    const other = c.querySelector('.resume .otherinfo');
    if (base) parts.push(clean(base.innerText));
    if (other) parts.push(clean(other.innerText));
    let text = parts.join('\\n').trim();
    if (!text) text = clean((c.querySelector('.resume') || c).innerText);
    text = text.split('\\n')
      .filter(l => !/^声明：/.test(l) && !/^一经发现/.test(l) && !/^深圳市鼎阳科技股份有限公司/.test(l))
      .join('\\n')
      .trim();
    return { text, chars: text.length };
  })()`);
}

export async function resumeText(args, { ctx }) {
  let panel;
  if (args.cid) {
    const hit = await openRow(ctx, String(args.cid));
    if (!hit.ok) fail(`打不开会话 ${args.cid}（${hit.reason}）`, 3);
    // 等右侧面板真的切到目标会话，避免网络/虚拟列表慢时读到上一位的简历
    let res = await waitPanelForTarget(ctx, { cid: String(args.cid), name: args.name || null });
    if (!res.matched) {
      const again = await openRow(ctx, String(args.cid));
      if (again.ok) res = await waitPanelForTarget(ctx, { cid: String(args.cid), name: args.name || null, tries: 10, stepMs: 400 });
    }
    if (!res.matched) {
      fail(`打开会话 ${args.cid} 后面板未切到目标（当前：${(res.panel && res.panel.header) || '-'}）`, 3);
    }
    panel = res.panel;
  } else {
    panel = await readPanel(ctx);
  }
  if (!panel.header) fail('当前没有打开的会话。先跑 job51 inbox next / inbox open，或传 --cid', 2);
  const cidMatched = !!(args.cid && panel.selectedCid && panel.selectedCid === String(args.cid));
  if (args.name && !headerMatchesName(panel.header, args.name) && !cidMatched) {
    fail(`当前会话是「${panel.header}」，不是 ${args.name}`, 1);
  }

  // 现有面板可能来自上一位候选人，先关闭再重新打开
  await closeResumePanel(ctx);

  const btn = await ctx.ev(`(() => {
    const el = [...document.querySelectorAll('${ONLINE_BTN}')].filter(e => e.offsetParent !== null)[0];
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), text: (el.innerText || '').trim() };
  })()`);
  if (!btn) {
    return {
      ok: false,
      error: 'no_online_resume',
      name: panel.header,
      cid: panel.selectedCid || (args.cid ? String(args.cid) : ''),
      message: '当前会话没有「在线简历」入口（候选人可能未投递或未公开在线简历）',
    };
  }
  await clickAt(ctx, btn.x, btn.y);

  if (!(await waitPanel(ctx))) fail('在线简历面板没打开（可能未公开或平台改版）', 3);
  await expandAll(ctx);

  const data = await extractText(ctx);
  try { await closeResumePanel(ctx); } catch {}
  if (!data || !data.text) fail('在线简历内容为空（可能未公开）', 1);

  const maxChars = Number(args.maxChars) > 0 ? Number(args.maxChars) : null;
  const text = maxChars && data.text.length > maxChars ? data.text.slice(0, maxChars) : data.text;
  return {
    ok: true,
    kind: 'online-resume-text',
    name: panel.header,
    cid: panel.selectedCid || (args.cid ? String(args.cid) : ''),
    chars: data.chars,
    text,
    truncated: !!maxChars && data.text.length > maxChars,
  };
}

export const humanResumeText = (d) => {
  if (!d.ok) {
    return [`未读取在线简历：${d.error}${d.name ? `（${d.name}）` : ''}`, d.message || ''];
  }
  return [
    `已读取在线简历：${d.name}（${d.chars} 字${d.truncated ? '，已截断' : ''}）`,
    `会话：${d.cid || '-'}`,
    '---',
    d.text || '(空)',
  ];
};
