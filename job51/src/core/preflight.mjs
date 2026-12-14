/**
 * preflight：只查环境，不查业务（业务数据归工作区脚本，不归本包）
 */
import { readStateFile, resolvePort } from './state.mjs';
import { listTargets } from './cdp.mjs';

export async function preflight(explicitPort) {
  const port = resolvePort(explicitPort);
  const state = readStateFile();
  const targets = await listTargets(port);
  const pages = targets.filter((t) => t.type === 'page');
  return {
    ok: true,
    port,
    startedAt: (state && state.startedAt) || null,
    pages: pages.map((t) => ({ title: t.title || '', url: t.url || '' })),
    hasChatPage: pages.some((t) => (t.url || '').includes('/Revision/chat')),
  };
}
