/**
 * print-resume：从 51job 搜索详情页导出「打印到本地」同款 PDF。
 *
 * 平台详情页三点菜单里的「打印」调用 window.print()（原生打印窗口 → 另存为 PDF）。
 * 这里不弹原生窗口，直接用 CDP Page.printToPDF 对同一详情页导出 PDF：
 *   - 当前已是匹配的 resume/detail 页 → 直接复用；
 *   - 否则按 --resume-id 打开一个临时标签页，导出完成后关闭；
 *   - 全程不调用 openChat，不切聊天页/职位管理页，不动人才搜索标签页。
 *
 * 只写 --out，不删除任何文件；不切换候选人状态、不发消息。
 */
import path from 'node:path';
import {
  detailUrlFor,
  isDetailUrl,
  jobIdFromUrl,
  openDetailTarget,
  printDetailPdf,
  resumeIdFromUrl,
  waitDetailReady,
} from '../core/detail.mjs';
import { browserSend } from '../core/cdp.mjs';
import { fail } from '../cli/output.mjs';
import { paceAcquire } from '../core/pacing.mjs';

export { isDetailUrl, resumeIdFromUrl, detailUrlFor };

export async function printResume(args, { port }) {
  if (!args.out) fail('需要 --out <path.pdf>', 2);
  const out = path.resolve(args.out);
  const resumeIdArg = String(args.resumeId || '').trim();
  const jobIdArg = String(args.jobId || '').trim();
  const nameArg = String(args.name || '').trim();

  await paceAcquire('print-resume');
  const { ctx, target, createdTargetId } = await openDetailTarget(port, {
    resumeId: resumeIdArg,
    jobId: jobIdArg,
    reuse: true,
  });

  try {
    const info = await waitDetailReady(ctx, {
      name: nameArg,
      resumeId: resumeIdArg,
      jobId: jobIdArg || jobIdFromUrl(target.url || ''),
    });
    const finalUrl = info.href || target.url || '';
    const finalJobId = jobIdArg || jobIdFromUrl(finalUrl);
    const printed = await printDetailPdf(ctx, out, {
      resumeId: resumeIdArg || resumeIdFromUrl(finalUrl),
      name: info.title || nameArg,
      finalUrl,
    });
    return {
      ...printed,
      kind: 'detail-print',
      jobId: finalJobId || '',
      reusedDetailTab: !createdTargetId,
    };
  } finally {
    try { ctx.ws.close(); } catch {}
    if (createdTargetId) {
      try { await browserSend(port, 'Target.closeTarget', { targetId: createdTargetId }); } catch {}
    }
  }
}

export const humanPrintResume = (d) => [
  `已从详情页导出简历 PDF：${d.file}（${Math.round(d.bytes / 1024)} KB）`,
  `候选人：${d.name || '-'}  简历ID：${d.resumeId || '-'}  ${d.reusedDetailTab ? '复用当前详情页' : '临时标签页已关闭'}`,
];
