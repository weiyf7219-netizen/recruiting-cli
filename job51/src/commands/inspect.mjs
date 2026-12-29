/**
 * inspect：只读打开 51job 搜索详情页并回读在线简历文本（不打招呼、不导出 PDF）。
 *
 * 单人：`job51 inspect --resume-id <ID> [--job-id <ID>] [--json]`
 * 批量：`job51 inspect --resume-ids-file <file> [--out-dir <dir>] [--json]`
 *   - 每份简历打开前过本地节流（20–35s/次，不设小时/日上限）；
 *   - 单条失败继续；登录态失效 / 风控提示立即中止；
 *   - --out-dir 时把每份结果写成 <resumeId>.json，已存在非空文件自动跳过（断点续跑）。
 *
 * 不调用 openChat、不切聊天页；临时详情页用完即关。
 */
import fs from 'node:fs';
import path from 'node:path';
import { browserSend } from '../core/cdp.mjs';
import {
  openDetailTarget,
  waitDetailReady,
  resumeIdFromUrl,
  jobIdFromUrl,
} from '../core/detail.mjs';
import { paceAcquire } from '../core/pacing.mjs';
import { readResumeIdsFile, runDetailBatch, safeResumeId } from '../core/detail-batch.mjs';
import { fail } from '../cli/output.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FATAL_RE = /登录态已失效|安全验证|验证码|操作过于频繁|访问异常|存在风险|风控/;

async function expandSections(ctx) {
  for (let i = 0; i < 8; i += 1) {
    const clicked = await ctx.ev(`(() => {
      const root = document.querySelector('.talent_resume_detail_wrap') || document.body;
      if (!root) return false;
      const el = [...root.querySelectorAll('*')]
        .filter((e) => e.offsetParent !== null && ['展开', '展开更多', '全部展开', '查看更多'].includes((e.innerText || '').trim()))
        .pop();
      if (!el) return false;
      el.click();
      return true;
    })()`).catch(() => false);
    if (!clicked) break;
    await sleep(300);
  }
}

async function extractDetailText(ctx) {
  return ctx.ev(`(() => {
    const clean = (s) => String(s || '')
      .replace(/\\r/g, '')
      .split('\\n')
      .map((x) => x.trim())
      .filter((x) => x && !['展开', '收起', '展开更多', '全部展开', '查看更多'].includes(x))
      .join('\\n')
      .trim();
    const root = document.querySelector('.talent_resume_detail_wrap')
      || document.querySelector('.talent_resume_detail')
      || document.body;
    const text = clean(root ? (root.innerText || '') : '');
    return { text, chars: text.length, title: (document.title || '').trim() };
  })()`).catch(() => null);
}

async function inspectOne(args, resumeId) {
  const port = args.port;
  const jobId = String(args.jobId || '').trim();
  const { ctx, target, createdTargetId } = await openDetailTarget(port, {
    resumeId,
    jobId,
    reuse: true,
  });
  try {
    const info = await waitDetailReady(ctx, {
      resumeId,
      jobId: jobId || jobIdFromUrl(target.url || ''),
    });
    const finalUrl = info.href || target.url || '';
    await expandSections(ctx);
    const data = await extractDetailText(ctx);
    if (!data || !data.text) fail('详情页内容为空（可能未公开或平台改版）', 3);

    const maxChars = Number(args.maxChars) > 0 ? Number(args.maxChars) : null;
    const text = maxChars && data.text.length > maxChars ? data.text.slice(0, maxChars) : data.text;
    return {
      ok: true,
      kind: 'detail-inspect',
      resumeId: resumeId || resumeIdFromUrl(finalUrl),
      jobId: jobId || jobIdFromUrl(finalUrl),
      name: data.title || info.title || '',
      sourceUrl: finalUrl,
      chars: data.chars,
      text,
      truncated: !!maxChars && data.text.length > maxChars,
      reusedDetailTab: !createdTargetId,
    };
  } finally {
    try { ctx.ws.close(); } catch {}
    if (createdTargetId) {
      try { await browserSend(port, 'Target.closeTarget', { targetId: createdTargetId }); } catch {}
    }
  }
}

export async function inspect(args, { port }) {
  const runArgs = {
    port,
    jobId: typeof args.jobId === 'string' ? args.jobId : null,
    maxChars: args.maxChars,
  };
  const resumeId = typeof args.resumeId === 'string' ? args.resumeId.trim() : '';
  const idsFile = typeof args.idsFile === 'string' ? args.idsFile.trim() : '';
  const outDir = typeof args.outDir === 'string' && args.outDir.trim() ? path.resolve(args.outDir.trim()) : null;

  if (resumeId && idsFile) fail('用法: --resume-id 与 --resume-ids-file 只能二选一', 2);
  if (!resumeId && !idsFile) fail('用法: 需要 --resume-id <ID> 或 --resume-ids-file <file>', 2);

  if (resumeId) {
    await paceAcquire('inspect');
    const data = await inspectOne(runArgs, resumeId);
    if (outDir) {
      const file = path.join(outDir, `${safeResumeId(data.resumeId)}.json`);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
      data.out = file;
    }
    return data;
  }

  let ids;
  try {
    ids = readResumeIdsFile(idsFile);
  } catch (error) {
    fail(error && error.message ? error.message : String(error), 2);
  }
  const skipped = [];
  let pending = ids;
  if (outDir) {
    const existing = new Set();
    for (const id of ids) {
      const file = path.join(outDir, `${safeResumeId(id)}.json`);
      try {
        if (fs.statSync(file).size > 0) existing.add(id);
      } catch {}
    }
    if (existing.size > 0) {
      pending = ids.filter((id) => !existing.has(id));
      for (const id of ids.filter((id) => existing.has(id))) {
        skipped.push({ resumeId: id, ok: true, skipped: true, out: path.join(outDir, `${safeResumeId(id)}.json`) });
      }
    }
  }

  if (pending.length === 0) {
    return { ok: true, kind: 'detail-inspect-batch', results: skipped, stopped: undefined };
  }


  const written = new Map();
  const { results, paceStopped } = await runDetailBatch({
    ids: pending,
    pace: () => paceAcquire('inspect'),
    openOne: async (id) => {
      const data = await inspectOne(runArgs, id);
      if (outDir) {
        const file = path.join(outDir, `${safeResumeId(id)}.json`);
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(data, null, 2));
        written.set(id, file);
        data.out = file;
      }
      return data;
    },
    isFatal: (message) => FATAL_RE.test(message),
  });

  // 按原始顺序合并跳过项与已处理项
  const byId = new Map();
  for (const item of skipped) byId.set(item.resumeId, item);
  for (const item of results) byId.set(item.resumeId, item);
  const merged = ids.map((id) => byId.get(id)).filter(Boolean);

  return {
    ok: true,
    kind: 'detail-inspect-batch',
    results: merged,
    ...(paceStopped ? { stopped: paceStopped, partial: true, stoppedAfter: merged.length } : {}),
  };
}

export const humanInspect = (d) => {
  if (d.kind === 'detail-inspect-batch') {
    const lines = [`批量读取简历详情：共 ${d.results.length} 份`];
    for (const r of d.results) {
      const tag = r.skipped ? '跳过（已有文件）' : r.ok ? '完成' : `失败（${r.error || ''}）`;
      lines.push(`- ${r.resumeId} ${tag}${r.ok && r.chars ? ` ${r.chars} 字` : ''}${r.out ? ` → ${r.out}` : ''}`);
    }
    if (d.stopped) lines.push(`已停止：${d.stopped}`);
    return lines;
  }
  return [
    `已读取简历详情：${d.name || '-'}（简历ID：${d.resumeId || '-'}，${d.chars} 字${d.truncated ? '，已截断' : ''}）`,
    '---',
    d.text || '(空)',
  ];
};
