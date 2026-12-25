/**
 * invite：当前会话「邀投递」（默认 dry-run）
 *
 * 只点底部操作条的「邀投递」，不点消息卡片里的 reply-positive。
 * 成功标志：聊天里新增系统消息「已邀请对方投递<岗位>」；按钮不会消失，不能用按钮状态判断。
 */
import { clickAt } from '../lib/chat-dom.mjs';
import { headerMatchesName } from '../lib/conversation.mjs';
import { fail } from '../cli/output.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADER = '.chat-new-header .im_userName, .chat-new-header .username-text';

export async function invite(args, { ctx }) {
  const header = await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    return [...document.querySelectorAll('${HEADER}')].filter(e => e.offsetParent !== null).map(e => norm(e.innerText)).join('|');
  })()`);
  if (!header) fail('当前没有打开的会话。先跑 job51 inbox next', 2);
  if (args.name && !headerMatchesName(header, args.name)) fail(`当前会话是「${header}」，不是 ${args.name}`, 1);

  const countInvites = () => ctx.ev(`(() => {
    const t = document.body.innerText || '';
    return (t.match(/已邀请对方投递/g) || []).length;
  })()`);

  const before = await countInvites();
  if (before > 0 && !args.force) {
    return { ok: true, name: header, invited: false, alreadyInvited: true, note: '已有「已邀请对方投递」系统消息，未重复点击' };
  }

  const pos = await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    const els = [...document.querySelectorAll('.chat-send-box .custom-operate .operate-item, .custom-operate .operate-item')]
      .filter(e => e.offsetParent !== null && norm(e.innerText) === '邀投递');
    const el = els[0];
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  })()`);
  if (!pos) fail('当前会话没有「邀投递」按钮（对方可能已投递或该岗位不支持）', 1);

  if (!args.confirm) {
    return { ok: true, name: header, invited: false, dryRun: true, button: pos, note: 'dry-run：未点击，加 --confirm 才执行' };
  }

  await clickAt(ctx, pos.x, pos.y);
  await sleep(1800);

  const after = await countInvites();
  const ok = after > before;
  return { ok, name: header, invited: ok, before, after };
}

export const humanInvite = (d) => {
  if (d.alreadyInvited) return [`未重复邀请：${d.note}`];
  if (d.dryRun) return [`dry-run：将对 ${d.name} 点「邀投递」（加 --confirm 执行）`];
  if (d.invited) return [`已邀请对方投递：${d.name}（系统消息数 ${d.before} → ${d.after}）`];
  return [`邀投递未确认成功：${d.name}（系统消息数 ${d.before} → ${d.after}）`];
};
