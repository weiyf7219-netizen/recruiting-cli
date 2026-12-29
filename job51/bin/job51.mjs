#!/usr/bin/env node
/**
 * job51 —— 前程无忧「人才沟通」执行器
 *
 * 边界：只做官方 51job-cli 没有的原子动作。
 * 不含业务政策（名单 / 业务数据 / 历史编号）；寻源与打招呼直接用 51job。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse } from '../src/cli/args.mjs';
import { print, fail, ExitError } from '../src/cli/output.mjs';
import { HELP } from '../src/cli/help.mjs';
import { buildCapabilities } from '../src/cli/capabilities.mjs';
import { preflight } from '../src/core/preflight.mjs';
import { resolvePort } from '../src/core/state.mjs';
import * as inbox from '../src/commands/inbox.mjs';
import { attachChat, attachDetail, humanAttach, humanAttachDetail } from '../src/commands/attach.mjs';
import { resumePdf, humanResume } from '../src/commands/resume.mjs';
import { resumeText, humanResumeText } from '../src/commands/resume-text.mjs';
import { printResume, humanPrintResume } from '../src/commands/print-resume.mjs';
import { detailAction, humanDetailAction } from '../src/commands/detail-action.mjs';
import { inspect, humanInspect } from '../src/commands/inspect.mjs';
import { invite, humanInvite } from '../src/commands/invite.mjs';
import { search } from '../src/commands/search.mjs';
import { openChat } from '../src/core/cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

const NOT_READY = {};

async function main() {
  const { cmd, sub, flags } = parse(process.argv.slice(2));

  if (cmd === 'version' || flags.version) {
    process.stdout.write(`job51 ${VERSION}\n`);
    return 0;
  }
  if (!cmd || cmd === 'help' || flags.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (cmd === 'capabilities') {
    process.stdout.write(JSON.stringify(buildCapabilities(VERSION), null, 2) + '\n');
    return 0;
  }

  if (cmd === 'search') {
    const rawArgs = process.argv.slice(2);
    const at = rawArgs.indexOf('search');
    const result = await search(rawArgs.slice(at >= 0 ? at + 1 : 0), { json: flags.json === true });
    return result;
  }

  const key = sub ? `${cmd} ${sub}` : cmd;

  if (key === 'preflight') {
    print(await preflight(flags.port || null), flags, (d) => [
      `端口：${d.port}`,
      `聊天页：${d.hasChatPage ? '已打开' : '未打开（下次命令会自动导航）'}`,
      `标签页：${d.pages.length}`,
      ...d.pages.map((p) => `  - ${p.title || '(无标题)'}  ${p.url}`),
    ]);
    return 0;
  }

  if (key === 'inbox count') {
    print(await inbox.count({}, { port: resolvePort(flags.port) }), flags, inbox.humanCount);
    return 0;
  }

  const maxRows = Number(flags['max-rows']) > 0 ? Number(flags['max-rows']) : null;
  const defaultRounds = 200;
  const maxRounds = maxRows ? Math.ceil(maxRows / 30) : defaultRounds;
  const opts = { maxRounds, maxRows, dryRun: flags['dry-run'] === true, maxChars: flags['max-chars'], unread: flags.unread === true };

  if (key === 'inbox list') {
    print(await inbox.list(opts, { port: resolvePort(flags.port) }), flags, inbox.humanList);
    return 0;
  }

  if (key === 'inbox status') {
    print(await inbox.status(opts, { port: resolvePort(flags.port) }), flags, inbox.humanStatus);
    return 0;
  }

  if (key === 'inbox next') {
    const d = await inbox.next(opts, { port: resolvePort(flags.port) });
    print(d, flags, inbox.humanNext);
    return d.ok ? 0 : 3;
  }

  if (key === 'inbox open') {
    const d = await inbox.open({ ...opts, name: typeof flags.name === 'string' ? flags.name : null, cid: typeof flags.cid === 'string' ? flags.cid : null }, { port: resolvePort(flags.port) });
    print(d, flags, inbox.humanOpen);
    return d.ok ? 0 : 3;
  }

  if (key === 'print-resume') {
    const port = resolvePort(flags.port);
    const args = {
      out: typeof flags.out === 'string' ? flags.out : null,
      resumeId: typeof flags['resume-id'] === 'string' ? flags['resume-id'] : null,
      jobId: typeof flags['job-id'] === 'string' ? flags['job-id'] : null,
      name: typeof flags.name === 'string' ? flags.name : null,
      waitMs: flags['wait-ms'],
    };
    const d = await printResume(args, { port });
    print(d, flags, humanPrintResume);
    return 0;
  }

  if (key === 'resume-text') {
    const port = resolvePort(flags.port);
    const ctx = await openChat(port);
    try {
      const args = {
        cid: typeof flags.cid === 'string' ? flags.cid : null,
        name: typeof flags.name === 'string' ? flags.name : null,
        maxChars: flags['max-chars'],
        waitMs: flags['wait-ms'],
      };
      const d = await resumeText(args, { ctx });
      print(d, flags, humanResumeText);
      return d.ok ? 0 : 1;
    } finally {
      try { ctx.ws.close(); } catch {}
    }
  }

  if (key === 'inspect') {
    const port = resolvePort(flags.port);
    const args = {
      resumeId: typeof flags['resume-id'] === 'string' ? flags['resume-id'] : null,
      idsFile: typeof flags['resume-ids-file'] === 'string' ? flags['resume-ids-file'] : null,
      jobId: typeof flags['job-id'] === 'string' ? flags['job-id'] : null,
      outDir: typeof flags['out-dir'] === 'string' ? flags['out-dir'] : null,
      maxChars: flags['max-chars'],
    };
    const d = await inspect(args, { port });
    print(d, flags, humanInspect);
    return d && d.stopped ? 4 : 0;
  }

  if (key === 'detail-action') {
    const port = resolvePort(flags.port);
    const args = {
      out: typeof flags.out === 'string' ? flags.out : null,
      resumeId: typeof flags['resume-id'] === 'string' ? flags['resume-id'] : null,
      jobId: typeof flags['job-id'] === 'string' ? flags['job-id'] : null,
      name: typeof flags.name === 'string' ? flags.name : null,
      greet: flags.greet === true,
      confirm: flags.confirm === true,
      close: flags.close === true,
    };
    const d = await detailAction(args, { port });
    print(d, flags, humanDetailAction);
    return d.ok === false ? 1 : 0;
  }

  if (key === 'attach-chat' || key === 'attach-detail' || key === 'resume' || key === 'invite') {
    const port = resolvePort(flags.port);
    const ctx = await openChat(port);
    try {
      const args = {
        out: typeof flags.out === 'string' ? flags.out : null,
        name: typeof flags.name === 'string' ? flags.name : null,
        cid: typeof flags.cid === 'string' ? flags.cid : null,
        confirm: flags.confirm === true,
        force: flags.force === true,
        waitMs: flags['wait-ms'],
      };
      if (key === 'attach-chat') {
        const d = await attachChat(args, { port, ctx });
        print(d, flags, humanAttach);
        return 0;
      }
      if (key === 'attach-detail') {
        const d = await attachDetail(args, { port, ctx });
        print(d, flags, humanAttachDetail);
        return 0;
      }
      if (key === 'resume') {
        const d = await resumePdf(args, { port, ctx });
        print(d, flags, humanResume);
        return 0;
      }
      const d = await invite(args, { port, ctx });
      print(d, flags, humanInvite);
      return d.ok ? 0 : 1;
    } finally {
      try { ctx.ws.close(); } catch {}
    }
  }

  if (NOT_READY[key]) fail(`${key} 尚未实现（${NOT_READY[key]}）`, 2);

  fail(`未知命令：${key}\n可用：search / inspect / detail-action / print-resume / inbox count|next|status|list|open / attach-chat / attach-detail / resume / invite / capabilities`, 2);
}

main().then(
  (code) => process.exit(code || 0),
  (e) => {
    if (e instanceof ExitError) {
      process.stderr.write(`✖ ${e.message}\n`);
      process.exit(e.code);
    }
    if (e && e.name === 'PaceLimitError') {
      process.stderr.write(`✖ ${e.message}\n`);
      process.exit(4);
    }
    process.stderr.write(`✖ ${e && e.message ? e.message : e}\n`);
    process.exit(1);
  },
);
