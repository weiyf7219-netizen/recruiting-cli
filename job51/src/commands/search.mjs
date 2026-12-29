/**
 * 前程搜索：通过官方 51job-cli 已启动的浏览器登录态，直接操作人才搜索页 Vue 状态。
 *
 * 流程：重置筛选/职位范围 -> 写入本次筛选 -> 触发页面搜索 -> 从 Vue itemsForShow 读取整页。
 * page 1 与 page N 走同一条路径，输出统一卡片结构（含 platform / 候选人 ID）。
 * --pages N：一次调用顺序读取 N 页（页间等待 3–4 秒），达到末页或空页自动停止。
 * 筛选归一化在 lib/search-filters.mjs；页面交互在 adapters/search-page.mjs。
 */
import { fail, print } from '../cli/output.mjs';
import { resolvePort } from '../core/state.mjs';
import { parseSearchArgs, buildSearchRequest, mapVueItemToHit } from '../lib/search-filters.mjs';
import { runSearchPage } from '../adapters/search-page.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGE_GAP_MIN_MS = 3000;
const PAGE_GAP_JITTER_MS = 1000;

export function humanSearch(data) {
  const range = Array.isArray(data.pages) && data.pages.length > 1
    ? `第 ${data.pages[0].page}–${data.pages[data.pages.length - 1].page} 页（共 ${data.pages.length} 页）`
    : `第 ${data.page || 1} 页`;
  const lines = [
    `前程搜索「${data.keyword}」${range}：${data.count} 条（每页 ${data.pageSize || '-'}，总计 ${data.total == null ? '-' : data.total}）`,
  ];
  for (const h of data.hits || []) {
    lines.push(`#${h.index} ${h.page && data.pages && data.pages.length > 1 ? `[p${h.page}] ` : ''}${h.name || ''} ${h.job || ''} ${h.company || ''} ${h.meta || ''}`.trim());
  }
  if (Array.isArray(data.warnings)) {
    for (const w of data.warnings) lines.push(`提示：${w}`);
  }
  return lines;
}

async function fetchPage(port, builtSpec, pageNo) {
  const result = await runSearchPage(port, { ...builtSpec, page: pageNo });
  if (!result.ok) {
    const code = result.code || 'SEARCH_ERROR';
    const exitCode = code === 'FILTER_VALUE_INVALID'
      ? 2
      : (code === 'SEARCH_VM_NOT_FOUND' || code === 'SEARCH_PAGE_NOT_FOUND' ? 3 : 1);
    fail(`51job 搜索失败（${code}）${result.message ? '：' + result.message : ''}`, exitCode);
  }
  const hits = result.empty ? [] : (result.items || []).map((item, i) => mapVueItemToHit(item, i + 1));
  const pageSize = Number(result.pageSize) || 50;
  const total = result.total == null ? null : Number(result.total);
  const hasMore = total == null ? hits.length >= pageSize : pageNo * pageSize < total;
  return { page: pageNo, hits, pageSize, total, hasMore };
}

export async function search(rawArgs, { json = false } = {}) {
  let parsed;
  try {
    parsed = parseSearchArgs(rawArgs);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e), 2);
  }
  if (parsed.position) {
    fail('job51 search 当前使用搜索页引擎，不支持 --position；请改用关键词搜索，或直接使用官方 51job search --position <职位名> --json', 2);
  }
  let built;
  try {
    built = buildSearchRequest(parsed);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e), 2);
  }
  for (const warning of built.warnings) process.stderr.write(`提示：${warning}\n`);

  const port = resolvePort(null);
  const jsonOut = json || rawArgs.some((a) => a === '--json' || a === '--json=true');
  const pagesCount = parsed.pages ?? 1;
  const startPage = parsed.page;

  if (pagesCount === 1) {
    const one = await fetchPage(port, built.spec, startPage);
    const data = {
      platform: '51job',
      keyword: parsed.keyword || '',
      page: startPage,
      pageSize: one.pageSize,
      count: one.hits.length,
      total: one.total,
      hasMore: one.hasMore,
      appliedFilters: built.appliedFilters,
      warnings: built.warnings,
      hits: one.hits,
    };
    print(data, { json: jsonOut }, humanSearch);
    return 0;
  }

  const pageMetas = [];
  const allHits = [];
  let pageSize = 50;
  let total = null;
  let hasMore = false;
  let pagesFetched = 0;
  for (let i = 0; i < pagesCount; i += 1) {
    const pageNo = startPage + i;
    if (i > 0) {
      const gap = PAGE_GAP_MIN_MS + Math.floor(Math.random() * PAGE_GAP_JITTER_MS);
      process.stderr.write(`[search] 页间等待 ${(gap / 1000).toFixed(1)}s 后读取第 ${pageNo} 页…\n`);
      await sleep(gap);
    }
    const one = await fetchPage(port, built.spec, pageNo);
    pagesFetched += 1;
    pageSize = one.pageSize;
    total = one.total;
    hasMore = one.hasMore;
    for (const h of one.hits) allHits.push({ ...h, page: one.page });
    pageMetas.push({ page: pageNo, count: one.hits.length, total: one.total, hasMore: one.hasMore });
    if (one.hits.length === 0 || !one.hasMore) break;
  }

  const data = {
    platform: '51job',
    keyword: parsed.keyword || '',
    page: startPage,
    pageCount: pagesFetched,
    pageSize,
    count: allHits.length,
    total,
    hasMore,
    appliedFilters: built.appliedFilters,
    warnings: built.warnings,
    pages: pageMetas,
    hits: allHits,
  };
  print(data, { json: jsonOut }, humanSearch);
  return 0;
}
