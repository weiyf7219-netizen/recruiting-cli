/**
 * CDP：连到官方 51job-cli 已经开着的那个 Chrome，不再自己起浏览器
 */
import { fail } from '../cli/output.mjs';

export const CHAT_URL = 'https://ehire.51job.com/Revision/chat';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, label) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    fail(`CDP 连不上 ${label}（${e.message}）。浏览器没开或登录态失效，先跑：51job login`, 2);
  }
}

export async function listTargets(port) {
  const list = await getJson(`http://127.0.0.1:${port}/json/list`, `127.0.0.1:${port}`);
  return Array.isArray(list) ? list : [];
}

export async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', () => rej(new Error('CDP 连接失败，先确认 51job 的浏览器在跑（51job doctor）')), { once: true });
  });
  let seq = 0;
  const pending = new Map();
  const handlers = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else if (m.method) {
      const list = handlers.get(m.method);
      if (list) for (const fn of list) { try { fn(m.params); } catch {} }
    }
  });
  const on = (method, fn) => {
    if (!handlers.has(method)) handlers.set(method, []);
    handlers.get(method).push(fn);
    return () => {
      const list = handlers.get(method) || [];
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    };
  };
  const rawSend = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, (m) => (m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  const withTimeout = (p, ms, label) =>
    Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`CDP timeout ${label} ${ms}ms`)), ms))]);
  const recover = async () => {
    try { await withTimeout(rawSend('Page.bringToFront', {}), 4000, 'bringToFront'); } catch {}
    try { await withTimeout(rawSend('Page.stopLoading', {}), 4000, 'stopLoading'); } catch {}
    await sleep(700);
  };
  const send = async (method, params = {}, timeoutMs = 15000) => {
    try {
      return await withTimeout(rawSend(method, params), timeoutMs, method);
    } catch (e) {
      if (!/CDP timeout/.test(e.message)) throw e;
      await recover();
      return await withTimeout(rawSend(method, params), timeoutMs, method + ':retry');
    }
  };
  const ev = async (expr, timeoutMs = 15000) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, timeoutMs);
    if (r && r.exceptionDetails) throw new Error('JS 执行失败: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r && r.result ? r.result.value : undefined;
  };
  return { ws, send, ev, recover, on };
}

export async function browserSend(port, method, params = {}) {
  const ver = await getJson(`http://127.0.0.1:${port}/json/version`, `127.0.0.1:${port}`);
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  const result = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error('browserSend timeout')), 8000);
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) {
        clearTimeout(timer);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      }
    });
    ws.send(JSON.stringify({ id: 1, method, params }));
  });
  ws.close();
  return result;
}

export async function ensureChatPage(port) {
  const findChat = async () => (await listTargets(port))
    .find((t) => t.type === 'page' && (t.url || '').includes('/Revision/chat'));
  const existing = await findChat();
  if (existing) return existing;

  // 找不到聊天页时新建独立标签页，不挪用职位管理/搜索标签页。
  let createdTargetId = null;
  for (let i = 0; i < 50; i++) {
    if (!createdTargetId && i % 10 === 0) {
      try {
        const res = await browserSend(port, 'Target.createTarget', { url: CHAT_URL });
        createdTargetId = res && res.targetId ? res.targetId : null;
      } catch {}
    }
    const found = await findChat();
    if (found) return found;
    await sleep(600);
  }
  return null;
}

export async function openChat(port) {
  const target = await ensureChatPage(port);
  if (!target) fail('找不到/打不开 51job 人才沟通页（先跑：51job login）', 2);
  const ctx = await connect(target);
  await ctx.send('Runtime.enable');
  try { await ctx.send('Page.bringToFront'); } catch {}

  const probe = () => ctx.ev(`(() => {
    const href = location.href || '';
    const dom = !!document.querySelector('.tab-item, .position-menu, .list-item, .conversation-list');
    return { href, okHref: /\\/Revision\\/chat/i.test(href), dom };
  })()`);

  let info = await probe().catch(() => null);
  let navigated = false;
  const started = Date.now();
  while (Date.now() - started < 30000) {
    if (info && info.dom && info.okHref) return ctx;
    // target URL 仍显示聊天页但实际页面可能是 about:blank/被回收：主动导航恢复一次
    const needNav = !info || !info.okHref || /^about:blank$/i.test(String(info.href || '').trim());
    if (needNav && !navigated) {
      navigated = true;
      try { await ctx.send('Page.navigate', { url: CHAT_URL }, 15000); } catch {}
      await sleep(1200);
    }
    await sleep(500);
    info = await probe().catch(() => null);
  }

  try { ctx.ws.close(); } catch {}
  const href = info && info.href ? info.href : '未知';
  if (/\/login/i.test(href)) fail(`51job 登录态已失效（当前：${href}）。先跑：51job login`, 2);
  fail(`51job 人才沟通页未就绪（当前：${href}）；先跑：51job login 或重开浏览器`, 3);
}
