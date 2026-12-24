/**
 * 51job 搜索详情页公共操作：打开/复用详情页、等待渲染、导出 PDF。
 * 只操作人才搜索详情页，不调用 openChat，不切聊天页。
 */
import fs from 'node:fs';
import path from 'node:path';
import { listTargets, connect, browserSend } from './cdp.mjs';
import { fail } from '../cli/output.mjs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DETAIL_URL_RE = /\/Revision\/talent\/resume\/detail/i;
export const UNAVAILABLE_RE = /安全验证|验证码|操作过于频繁|访问异常|存在风险|简历不存在|无查看权限|没有权限/;

export function isDetailUrl(url) {
  return DETAIL_URL_RE.test(String(url || ''));
}

export function resumeIdFromUrl(url) {
  try {
    return new URL(String(url || '')).searchParams.get('resumeId') || '';
  } catch {
    return '';
  }
}

export function jobIdFromUrl(url) {
  try {
    const p = new URL(String(url || '')).searchParams;
    return p.get('jobId') || p.get('recommendJobId') || '';
  } catch {
    return '';
  }
}

export function detailUrlFor(resumeId, jobId = '') {
  let url = `https://ehire.51job.com/Revision/talent/resume/detail?resumeId=${encodeURIComponent(resumeId)}&fromModule=foundTalentSerachCommon`;
  if (jobId) {
    url += `&jobId=${encodeURIComponent(jobId)}&recommendJobId=${encodeURIComponent(jobId)}`;
  }
  return url;
}

export async function findDetailTarget(port, { targetId = null, resumeId = '', attempts = 60 } = {}) {
  for (let i = 0; i < attempts; i += 1) {
    const pages = (await listTargets(port)).filter((t) => t.type === 'page');
    const hit = targetId
      ? pages.find((t) => t.id === targetId)
      : pages.find((t) => isDetailUrl(t.url) && (!resumeId || resumeIdFromUrl(t.url) === resumeId));
    if (hit) return hit;
    if (i < attempts - 1) await sleep(400);
  }
  return null;
}

/**
 * 打开或复用详情页。返回的 createdTargetId 非空表示临时标签页，由调用方关闭。
 */
export async function openDetailTarget(port, { resumeId = '', jobId = '', reuse = true } = {}) {
  let target = reuse
    ? await findDetailTarget(port, { targetId: null, resumeId, attempts: 2 }).catch(() => null)
    : null;

  if (!target && !resumeId) {
    fail('当前没有匹配的 51job 简历详情页，且未提供 --resume-id', 2);
  }

  let createdTargetId = null;
  if (!target) {
    const res = await browserSend(port, 'Target.createTarget', { url: detailUrlFor(resumeId, jobId) });
    createdTargetId = res && res.targetId ? res.targetId : null;
    if (!createdTargetId) fail('无法创建 51job 简历详情标签页', 2);
    target = await findDetailTarget(port, { targetId: createdTargetId, resumeId });
    if (!target) fail('51job 简历详情标签页未在限定时间内打开', 2);
  }

  const ctx = await connect(target);
  await ctx.send('Runtime.enable');
  if (!createdTargetId) {
    try { await ctx.send('Page.bringToFront'); } catch {}
  }
  return { ctx, target, createdTargetId };
}

export async function waitDetailReady(ctx, { name = '', resumeId = '', jobId = '', navigateIfBlank = true } = {}) {
  const started = Date.now();
  let info = null;
  let lastLen = 0;
  let stable = 0;
  let navigated = false;

  while (Date.now() - started < 30000) {
    info = await ctx.ev(`(() => {
      const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
      const body = document.body ? (document.body.innerText || '') : '';
      return {
        href: location.href || '',
        title: (document.title || '').trim(),
        textLen: n(body).length,
        hasWrap: !!document.querySelector('.talent_resume_detail_wrap'),
        head: n(body).slice(0, 400),
      };
    })()`).catch(() => null);

    if (!info) { await sleep(500); continue; }
    if (/\/login|passport/i.test(info.href)) fail(`51job 登录态已失效（当前：${info.href}），先跑 51job login`, 2);
    if (UNAVAILABLE_RE.test(info.head)) fail(`简历详情页不可用：${info.head.slice(0, 120)}`, 1);

    // 复用的旧标签页可能已被浏览器回收成 about:blank，按同一 resumeId 恢复一次
    if (navigateIfBlank && !navigated && !info.hasWrap && resumeId && (!isDetailUrl(info.href) || /^about:blank$/i.test(info.href.trim()))) {
      navigated = true;
      try { await ctx.send('Page.navigate', { url: detailUrlFor(resumeId, jobId) }); } catch {}
      await sleep(1200);
      continue;
    }

    if (info.hasWrap && info.textLen >= 100) {
      if (info.textLen === lastLen) stable += 1; else stable = 0;
      lastLen = info.textLen;
      if (stable >= 1) break;
    }
    await sleep(600);
  }

  if (!info || !info.hasWrap || info.textLen < 100) {
    fail(`简历详情页未渲染完成（${info ? `当前 ${info.textLen} 字` : '页面无响应'}）`, 3);
  }
  if (name) {
    const fullText = await ctx.ev(`(() => (document.body ? (document.body.innerText || '') : ''))()`).catch(() => '');
    if (!info.head.includes(name) && !(info.title || '').includes(name) && !fullText.includes(name)) {
      fail(`身份不匹配：当前详情页不是「${name}」（标题：${info.title || '-'}）`, 1);
    }
  }
  return info;
}

export async function printDetailPdf(ctx, out, { resumeId = '', name = '', finalUrl = '' } = {}) {
  const pdf = await ctx.send('Page.printToPDF', {
    printBackground: true,
    preferCSSPageSize: true,
  }, 60000);
  const buffer = Buffer.from(pdf && pdf.data ? pdf.data : '', 'base64');
  if (buffer.length < 1000 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    fail('Page.printToPDF 未返回有效 PDF', 3);
  }
  const target = path.resolve(out);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  return {
    ok: true,
    kind: 'detail-print',
    resumeId: resumeId || resumeIdFromUrl(finalUrl),
    name: name || '',
    file: target,
    bytes: buffer.length,
    sourceUrl: finalUrl,
  };
}
