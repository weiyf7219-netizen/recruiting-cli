/**
 * detail-action：在 51job 搜索详情页内完成「打招呼 + 导出 PDF」闭环。
 *
 * 全程只操作搜索详情页：
 *   - 复用当前匹配的详情页，或按 resumeId + jobId 打开临时详情页（结束后关闭）；
 *   - 不调用 openChat，不切聊天页，不调用官方 51job greet 的姓名定位流程；
 *   - --greet 为平台写动作，默认 dry-run；必须显式 --confirm 才点击；
 *   - 打招呼成功前不导出 PDF；打招呼未确认/风控时停止，不自动重试。
 */
import path from 'node:path';
import { browserSend } from '../core/cdp.mjs';
import {
  openDetailTarget,
  printDetailPdf,
  resumeIdFromUrl,
  jobIdFromUrl,
  waitDetailReady,
  UNAVAILABLE_RE,
} from '../core/detail.mjs';
import { fail } from '../cli/output.mjs';
import { paceAcquire } from '../core/pacing.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readActionState(ctx) {
  return ctx.ev(`(() => {
    const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const body = document.body ? (document.body.innerText || '') : '';
    const wrap = document.querySelector('.main_action_wrap');
    const vm = wrap && wrap.__vue__;
    const props = vm && vm.$props ? vm.$props : {};
    const btn = document.querySelector('.main_action_wrap .btn_item_chat .chat_btn')
      || document.querySelector('.main_action_wrap .btn_item_chat')
      || document.querySelector('.main_action_wrap .chat_btn');
    const r = btn ? btn.getBoundingClientRect() : null;
    const dialogs = [...document.querySelectorAll('.el-dialog__wrapper, .el-message-box__wrapper, .el-message, .el-notification')]
      .filter((e) => {
        const b = e.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && getComputedStyle(e).display !== 'none';
      })
      .map((e) => n(e.innerText).slice(0, 240))
      .filter(Boolean);
    return {
      href: location.href || '',
      title: (document.title || '').trim(),
      bodyHead: n(body).slice(0, 500),
      header: n(wrap ? wrap.innerText : '').slice(0, 160),
      buttonText: btn ? n(btn.innerText) : '',
      buttonVisible: !!r && r.width > 0 && r.height > 0,
      ischat: String(props.ischat == null ? '' : props.ischat),
      chatButtonText: String(props.chatButtonText == null ? '' : props.chatButtonText),
      chatButtonCode: String(props.chatButtonCode == null ? '' : props.chatButtonCode),
      dialogs,
    };
  })()`).catch(() => null);
}

function buttonLabel(state) {
  return (state && (state.buttonText || state.chatButtonText) || '').replace(/\s+/g, ' ').trim();
}

function isAlreadyChat(state) {
  if (!state) return false;
  return state.ischat === '1' || /继续聊/.test(buttonLabel(state));
}

function isGreetReady(state) {
  if (!state) return false;
  return state.ischat === '0' || /立即\s*Hi\s*聊/i.test(buttonLabel(state));
}

function riskDetected(state) {
  return !!state && UNAVAILABLE_RE.test(`${state.title || ''} ${state.bodyHead || ''}`);
}

async function clickGreetButton(ctx) {
  return ctx.ev(`(() => {
    const btn = document.querySelector('.main_action_wrap .btn_item_chat .chat_btn')
      || document.querySelector('.main_action_wrap .btn_item_chat')
      || document.querySelector('.main_action_wrap .chat_btn');
    if (!btn) return { ok: false, reason: '未找到详情页打招呼按钮' };
    const r = btn.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return { ok: false, reason: '详情页打招呼按钮不可见' };
    btn.click();
    return { ok: true, text: (btn.innerText || '').replace(/\\s+/g, ' ').trim() };
  })()`).catch((e) => ({ ok: false, reason: e && e.message ? e.message : String(e) }));
}

export async function detailAction(args, { port }) {
  const resumeIdArg = String(args.resumeId || '').trim();
  const jobIdArg = String(args.jobId || '').trim();
  const nameArg = String(args.name || '').trim();
  const wantGreet = args.greet === true;
  const wantOut = !!args.out;
  const confirmed = args.confirm === true;
  const closeReused = args.close === true;

  if (!wantGreet && !wantOut) fail('至少需要 --greet 或 --out', 2);
  const out = wantOut ? path.resolve(args.out) : null;

  await paceAcquire('detail-action');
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
    const finalResumeId = resumeIdArg || resumeIdFromUrl(finalUrl);
    const finalJobId = jobIdArg || jobIdFromUrl(finalUrl);

    const base = {
      ok: true,
      kind: 'detail-action',
      dryRun: false,
      resumeId: finalResumeId,
      jobId: finalJobId,
      name: info.title || nameArg,
      sourceUrl: finalUrl,
      reusedDetailTab: !createdTargetId,
    };

    // --greet 未带 --confirm：只读检查，不点击、不导出
    if (wantGreet && !confirmed) {
      const state = await readActionState(ctx);
      if (!state) fail('无法读取详情页打招呼按钮状态', 3);
      return {
        ...base,
        dryRun: true,
        greet: {
          requested: true,
          performed: false,
          verified: false,
          alreadyChat: isAlreadyChat(state),
          ready: isGreetReady(state),
          buttonBefore: buttonLabel(state),
          buttonAfter: buttonLabel(state),
        },
        print: null,
      };
    }

    let greetInfo = { requested: false, performed: false, verified: false };
    if (wantGreet) {
      if (!finalJobId) fail('详情页缺少 jobId，打招呼需要 --job-id 或当前详情 URL 带 jobId', 2);
      if (riskDetected(await readActionState(ctx))) fail('详情页命中风控/验证提示，已停止', 1);

      const before = await readActionState(ctx);
      if (!before) fail('无法读取详情页打招呼按钮状态', 3);
      if (isAlreadyChat(before)) {
        fail(`详情页已处于继续聊状态，未重复点击打招呼（按钮：${buttonLabel(before) || '-'}）`, 1);
      }
      if (!isGreetReady(before)) {
        fail(`详情页没有可用的「立即Hi聊」按钮（按钮：${buttonLabel(before) || '-'}）`, 1);
      }

      const clicked = await clickGreetButton(ctx);
      if (!clicked || !clicked.ok) fail(`点击详情页打招呼按钮失败：${clicked && clicked.reason ? clicked.reason : '未知原因'}`, 3);

      const started = Date.now();
      let after = null;
      let verified = false;
      while (Date.now() - started < 25000) {
        after = await readActionState(ctx);
        if (after && riskDetected(after)) fail('打招呼后出现风控/验证提示，未确认成功，已停止', 1);
        if (after && isAlreadyChat(after)) { verified = true; break; }
        await sleep(400);
      }

      if (!verified) {
        const hint = after ? [
          `按钮=${buttonLabel(after) || '-'}`,
          after.dialogs && after.dialogs.length ? `弹窗=${after.dialogs[0]}` : '',
        ].filter(Boolean).join('；') : '页面无响应';
        fail(`打招呼未确认成功（${hint}）；已停止，不自动重试`, 1);
      }

      greetInfo = {
        requested: true,
        performed: true,
        verified: true,
        alreadyChat: false,
        buttonBefore: buttonLabel(before),
        buttonAfter: buttonLabel(after),
        statusText: after && after.header ? after.header : '',
      };
    }

    let printInfo = null;
    if (wantOut) {
      try {
        const printed = await printDetailPdf(ctx, out, {
          resumeId: finalResumeId,
          name: info.title || nameArg,
          finalUrl,
        });
        printInfo = {
          ok: true,
          file: printed.file,
          bytes: printed.bytes,
        };
      } catch (e) {
        if (greetInfo.verified) {
          return {
            ...base,
            ok: false,
            partial: true,
            greet: greetInfo,
            print: {
              ok: false,
              file: out,
              error: e && e.message ? e.message : String(e),
            },
          };
        }
        throw e;
      }
    }

    return {
      ...base,
      greet: greetInfo,
      print: printInfo,
    };
  } finally {
    try { ctx.ws.close(); } catch {}
    if (createdTargetId || closeReused) {
      const targetId = createdTargetId || (target && target.id);
      if (targetId) {
        try { await browserSend(port, 'Target.closeTarget', { targetId }); } catch {}
      }
    }
  }
}

export const humanDetailAction = (d) => {
  const lines = [];
  if (d.dryRun) {
    lines.push(`dry-run：${d.name || '-'}（简历ID：${d.resumeId || '-'}）`);
    lines.push(`打招呼按钮：${d.greet && d.greet.buttonBefore ? d.greet.buttonBefore : '-'}；${d.greet && d.greet.alreadyChat ? '已是继续聊，不重复招呼' : d.greet && d.greet.ready ? '可打招呼（需 --confirm）' : '不可用'}`);
    return lines;
  }
  lines.push(`详情页动作完成：${d.name || '-'}（简历ID：${d.resumeId || '-'}，岗位ID：${d.jobId || '-'}）`);
  if (d.greet && d.greet.requested) {
    lines.push(`打招呼：${d.greet.verified ? '已确认（按钮已变为继续聊）' : '未确认'}`);
  }
  if (d.print && d.print.ok) {
    lines.push(`简历 PDF：${d.print.file}（${Math.round(d.print.bytes / 1024)} KB）`);
  } else if (d.print && d.print.ok === false) {
    lines.push(`简历导出失败（打招呼已确认，不要重复招呼）：${d.print.error}`);
  }
  lines.push(d.reusedDetailTab ? '复用当前详情页' : '临时详情页已关闭');
  return lines;
};
