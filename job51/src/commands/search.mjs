/**
 * 前程搜索：通过官方 51job-cli 已启动的浏览器登录态，直接操作人才搜索页 Vue 状态。
 *
 * 流程：重置筛选/职位范围 -> 写入本次筛选 -> 触发页面搜索 -> 从 Vue itemsForShow 读取整页。
 * page 1 与 page N 走同一条路径，输出统一卡片结构（含 platform / 候选人 ID）。
 * 筛选归一化在 lib/search-filters.mjs；页面交互在 adapters/search-page.mjs。
 */
import { fail, print } from '../cli/output.mjs';
import { resolvePort } from '../core/state.mjs';
import { parseSearchArgs, buildSearchRequest, mapVueItemToHit } from '../lib/search-filters.mjs';
import { runSearchPage } from '../adapters/search-page.mjs';

export function humanSearch(data) {
  const lines = [
    `前程搜索「${data.keyword}」第 ${data.page || 1} 页：${data.count} 条（每页 ${data.pageSize || '-'}，总计 ${data.total == null ? '-' : data.total}）`,
  ];
  for (const h of data.hits || []) {
    lines.push(`#${h.index} ${h.name || ''} ${h.job || ''} ${h.company || ''} ${h.meta || ''}`.trim());
  }
  if (Array.isArray(data.warnings)) {
    for (const w of data.warnings) lines.push(`提示：${w}`);
  }
  return lines;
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
  const result = await runSearchPage(port, built.spec);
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
  const page = parsed.page;
  const data = {
    platform: '51job',
    keyword: parsed.keyword || '',
    page,
    pageSize,
    count: hits.length,
    total,
    hasMore: total == null ? hits.length >= pageSize : page * pageSize < total,
    appliedFilters: built.appliedFilters,
    warnings: built.warnings,
    hits,
  };

  const jsonOut = json || rawArgs.some((a) => a === '--json' || a === '--json=true');
  print(data, { json: jsonOut }, humanSearch);
  return 0;
}
