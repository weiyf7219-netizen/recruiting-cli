/**
 * 附件简历下载（两条入口）
 *   attach-chat    从会话消息卡里的「附件简历」进入预览
 *   attach-detail  从候选人详情面板的「附件简历」进入预览
 *
 * 两条路径共用同一段下载逻辑：
 *   预览组件底部「下载」按钮（.container-options-item.item-download，橙色，在灰色「打印」右侧）
 *   → 平台直接落到浏览器下载目录（51job_<姓名>_....pdf）→ 复制到 --out
 *
 * 注意：不是浏览器右上角下载图标，也不是 Chrome PDF 查看器；
 *      预览组件是页面内 DOM，按钮 class 固定为 container-options-item item-download。
 *
 * 前提：会话已由 `job51 inbox next` / `inbox open` 打开（本命令不负责选人）
 * 文件系统：只写 --out，不删任何文件。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clickAt } from '../lib/chat-dom.mjs';
import { headerMatchesName } from '../lib/conversation.mjs';
import { fail } from '../cli/output.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADER = '.chat-new-header .im_userName, .chat-new-header .username-text';
const DOWNLOADS = path.join(os.homedir(), 'Downloads');

async function readHeader(ctx) {
  return await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    return [...document.querySelectorAll('${HEADER}')].filter(e => e.offsetParent !== null).map(e => norm(e.innerText)).join('|');
  })()`);
}

async function waitFor(ctx, expr, tries = 16, stepMs = 500) {
  for (let i = 0; i < tries; i++) {
    if (await ctx.ev(expr)) return true;
    await sleep(stepMs);
  }
  return false;
}

async function coordsOf(ctx, selectorExpr) {
  return await ctx.ev(`(() => {
    const el = ${selectorExpr};
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  })()`);
}

/** 预览组件已打开 → 点「下载」→ 等落盘 → 复制到 --out */
async function downloadFromPreview(ctx, args, header) {
  if (!args.out) fail('需要 --out <path.pdf>', 2);

  const btn = await coordsOf(ctx, `[...document.querySelectorAll('.container-options-item.item-download')].filter(e => e.offsetParent !== null)[0]`);
  if (!btn) fail('预览组件里没有「下载」按钮', 3);

  const before = new Set(fs.existsSync(DOWNLOADS) ? fs.readdirSync(DOWNLOADS) : []);
  await clickAt(ctx, btn.x, btn.y);

  const safe = (f) => /^51job[_ ].*\.pdf$/i.test(f);
  const startAt = Date.now();
  let picked = null;
  while (Date.now() - startAt < (Number(args.waitMs) || 60000)) {
    await sleep(1500);
    const now = fs.existsSync(DOWNLOADS) ? fs.readdirSync(DOWNLOADS) : [];
    const fresh = now.filter((f) => !before.has(f) && safe(f) && !f.endsWith('.crdownload'))
      .map((f) => ({ f, t: fs.statSync(path.join(DOWNLOADS, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    if (!fresh.length) continue;
    const names = [args.name, ...String(header || '').split('|')].filter(Boolean);
    const cand = fresh.find((x) => names.some((n) => x.f.includes(n))) || fresh[0];
    const p = path.join(DOWNLOADS, cand.f);
    const s1 = fs.statSync(p).size;
    await sleep(1200);
    const s2 = fs.statSync(p).size;
    if (s1 === s2 && s1 > 20000) { picked = { file: p, name: cand.f, bytes: s2 }; break; }
  }
  if (!picked) fail('等待下载超时（平台异步生成，可加大 --wait-ms）', 1);

  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.copyFileSync(picked.file, args.out);

  // 不删源文件：CLI 对文件系统只做“写入 --out”，把删除权留给用户
  try {
    const close = await coordsOf(ctx, `[...document.querySelectorAll('.container-close')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().width > 0).pop()`);
    if (close) await clickAt(ctx, close.x, close.y);
  } catch {}

  return { ok: true, kind: 'attachment', file: args.out, bytes: picked.bytes, sourceName: picked.name, source: picked.file };
}

async function guard(args, ctx) {
  if (!args.out) fail('需要 --out <path.pdf>', 2);
  const header = await readHeader(ctx);
  if (!header) fail('当前没有打开的会话。先跑 job51 inbox next / inbox open', 2);
  if (args.name && !headerMatchesName(header, args.name)) fail(`当前会话是「${header}」，不是 ${args.name}`, 1);
  return header;
}

/** 会话消息卡里的「附件简历」 */
export async function attachChat(args, { ctx }) {
  const header = await guard(args, ctx);

  const hasPreview = `!!document.querySelector('.item-download')`;
  if (!(await ctx.ev(hasPreview))) {
    const entry = await coordsOf(ctx, `[...document.querySelectorAll('.resume-element-info .info-content-item.file-item, .file-style.annex, .chat-user-operate .file-style.annex')].filter(e => e.offsetParent !== null).pop()`);
    if (!entry) fail('这个会话没有「附件简历」入口（可试 attach-detail，或只有在线简历用 resume）', 1);
    await sleep(400);
    await clickAt(ctx, entry.x, entry.y);
    if (!(await waitFor(ctx, hasPreview))) fail('简历预览没打开（平台改版或附件未生成）', 3);
  }

  const d = await downloadFromPreview(ctx, args, header);
  return { ...d, name: header, via: 'chat-card' };
}

/** 候选人详情面板里的「附件简历」 */
export async function attachDetail(args, { ctx }) {
  const header = await guard(args, ctx);

  const hasPreview = `!!document.querySelector('.item-download')`;
  if (!(await ctx.ev(hasPreview))) {
    const namePos = await coordsOf(ctx, `[...document.querySelectorAll('${HEADER}')].filter(e => e.offsetParent !== null)[0]`);
    if (!namePos) fail('找不到会话标题里的候选人姓名', 3);
    await clickAt(ctx, namePos.x, namePos.y);

    const annexBtn = `[...document.querySelectorAll('.btn-text')].filter(e => e.offsetParent !== null && (e.innerText || '').trim() === '附件简历').pop()`;
    if (!(await waitFor(ctx, `!!(${annexBtn})`, 16, 500))) fail('详情面板没打开，或没有「附件简历」', 3);

    const btnPos = await coordsOf(ctx, annexBtn);
    await clickAt(ctx, btnPos.x, btnPos.y);
    if (!(await waitFor(ctx, hasPreview))) fail('附件预览没打开（该候选人可能只有在线简历）', 1);
  }

  const d = await downloadFromPreview(ctx, args, header);
  return { ...d, name: header, via: 'detail-panel' };
}

const human = (d) => [
  `已保存附件简历：${d.file}（${Math.round(d.bytes / 1024)} KB）`,
  `来源：${d.via === 'detail-panel' ? '候选人详情面板' : '会话卡片'}`,
  `源文件：${d.source}（可自行清理）`,
];

export const humanAttach = human;
export const humanAttachDetail = human;
