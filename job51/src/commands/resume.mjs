/**
 * resume：把当前会话的「在线简历」导出为 PDF
 *
 * 实测路径：点标题栏「在线简历」→ 右侧出现简历面板 → 悬停正文出现图标条
 *   → 点「保存」→ 弹窗「保存到本地」→ 选「Pdf 文件」→ 点「确定」
 *   → 平台异步导出到浏览器下载目录（51job_<姓名>_...pdf）→ 移动到 --out
 *
 * 安全边界：只点「Pdf 文件」与「确定」；不动「同时保存标签」，不点「进入合适阶段」
 * 前提：会话已由 `job51 inbox next` 打开
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clickAt, ensureVisible } from '../lib/chat-dom.mjs';
import { openRow, readPanel, closeResumePanel, headerMatchesName } from '../lib/conversation.mjs';
import { fail } from '../cli/output.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DOWNLOADS = path.join(os.homedir(), 'Downloads');

const headerText = async (ctx) => (await readPanel(ctx)).header;

export async function resumePdf(args, { ctx }) {
  if (!args.out) fail('需要 --out <path.pdf>', 2);

  if (args.cid) {
    const hit = await openRow(ctx, String(args.cid));
    if (!hit.ok) fail(`打不开会话 ${args.cid}（${hit.reason}）`, 3);
  }

  const panel = await readPanel(ctx);
  const header = panel.header;
  if (!header) fail('当前没有打开的会话。先跑 job51 inbox next', 2);
  const cidMatched = !!(args.cid && panel.selectedCid && panel.selectedCid === String(args.cid));
  if (args.name && !headerMatchesName(header, args.name) && !cidMatched) fail(`当前会话是「${header}」，不是 ${args.name}`, 1);

  const hasPanel = () => ctx.ev(`(() => !!document.querySelector('.con-ehire .resume, .con-ehire .baseinfo-container'))()`);

  if (!(await hasPanel())) {
    const pos = await ctx.ev(`(() => {
      const el = [...document.querySelectorAll('.chat-user-operate .file-style.online, .file-style.online')].filter(e => e.offsetParent !== null)[0];
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
    })()`);
    if (!pos) fail('当前会话没有「在线简历」入口', 1);
    await clickAt(ctx, pos.x, pos.y);
    for (let i = 0; i < 15 && !(await hasPanel()); i++) await sleep(600);
    if (!(await hasPanel())) fail('在线简历面板没打开', 3);
  }

  let saveRect = null;
  await ensureVisible(ctx);
  for (let attempt = 0; attempt < 3 && !saveRect; attempt++) {
    const box = await ctx.ev(`(() => {
      const c = document.querySelector('.con-ehire');
      if (!c) return null;
      const b = c.getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + 120) };
    })()`);
    if (!box) break;
    await ctx.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, buttons: 0 });
    await sleep(700);
    await ctx.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + 4, y: box.y + 4, buttons: 0 });
    await sleep(700);
    saveRect = await ctx.ev(`(() => {
      const e = document.getElementById('sensor_imresume_download');
      if (!e || !e.offsetParent) return null;
      const b = e.getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
    })()`);
  }
  if (!saveRect) fail('没有出现「保存」图标（右侧可能不是在线简历）', 3);

  const before = new Set(fs.existsSync(DOWNLOADS) ? fs.readdirSync(DOWNLOADS) : []);
  await clickAt(ctx, saveRect.x, saveRect.y);
  await sleep(1500);

  const dlgOpen = await ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    return [...document.querySelectorAll('.el-dialog')].filter(e => e.offsetParent).some(e => norm(e.innerText).includes('保存到本地'));
  })()`);
  if (!dlgOpen) fail('「保存到本地」弹窗没出现', 3);

  const findInDialog = (txt) => ctx.ev(`(() => {
    const norm = s => (s || '').replace(/\\s+/g, ' ').trim();
    const dlg = [...document.querySelectorAll('.el-dialog')].filter(e => e.offsetParent).find(e => norm(e.innerText).includes('保存到本地'));
    if (!dlg) return null;
    const el = [...dlg.querySelectorAll('*')].find(e => e.children.length === 0 && norm(e.innerText) === ${JSON.stringify(txt)});
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
  })()`);

  const pdfPos = await findInDialog('Pdf 文件');
  if (!pdfPos) fail('弹窗里没有「Pdf 文件」选项', 3);
  await clickAt(ctx, pdfPos.x, pdfPos.y);
  await sleep(600);

  const tagChecked = await ctx.ev(`(() => {
    const dlg = [...document.querySelectorAll('.el-dialog')].filter(e => e.offsetParent).find(e => (e.innerText || '').includes('保存到本地'));
    const tag = dlg ? dlg.querySelector('.el-checkbox input') : null;
    return tag ? tag.checked : null;
  })()`);
  if (tagChecked === true) fail('「同时保存标签」默认勾选，已中止（避免改候选人状态）', 1);

  const okPos = await findInDialog('确定');
  if (!okPos) fail('弹窗里没有「确定」', 3);
  await clickAt(ctx, okPos.x, okPos.y);

  const safe = (f) => /^51job[_ ].*\.pdf$/i.test(f);
  const startAt = Date.now();
  let picked = null;
  while (Date.now() - startAt < (Number(args.waitMs) || 90000)) {
    await sleep(2000);
    const now = fs.existsSync(DOWNLOADS) ? fs.readdirSync(DOWNLOADS) : [];
    const fresh = now.filter((f) => !before.has(f) && safe(f) && !f.endsWith('.crdownload'))
      .map((f) => ({ f, t: fs.statSync(path.join(DOWNLOADS, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    if (!fresh.length) continue;
    const names = [args.name, ...String(header || '').split('|')].filter(Boolean);
    const cand = fresh.find((x) => names.some((n) => x.f.includes(n))) || fresh[0];
    const p = path.join(DOWNLOADS, cand.f);
    const s1 = fs.statSync(p).size;
    await sleep(1500);
    const s2 = fs.statSync(p).size;
    if (s1 === s2 && s1 > 20000) { picked = { file: p, name: cand.f, bytes: s2 }; break; }
  }
  if (!picked) fail('等待导出超时（平台异步生成，可加大 --wait-ms）', 1);

  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.copyFileSync(picked.file, args.out);
  try { await closeResumePanel(ctx); } catch {}

  return { ok: true, kind: 'online-resume', name: header, file: args.out, bytes: picked.bytes, sourceName: picked.name, source: picked.file };
}

export const humanResume = (d) => [
  `已导出在线简历：${d.file}（${Math.round(d.bytes / 1024)} KB）`,
  `源文件：${d.source}（可自行清理）`,
];
