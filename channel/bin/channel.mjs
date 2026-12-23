#!/usr/bin/env node
/**
 * channel —— 招聘 CLI 只读适配层。
 *
 * 只做路由、统一 envelope、退出码映射；不重写平台动作、不读台账、不存未读状态。
 * 写动作（打开会话/打招呼/邀投递）不在此阶段暴露。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  defaultMeta,
  exitKind,
  extractSourceOption,
  isEnvelope,
  makeEnvelope,
  mapExitCode,
  parseJsonOutput,
  stripEnvelopeFlags,
  translateNameFlag,
} from '../lib/core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const VERSION = '0.1.0';

const PATHS = {
  job51: process.env.CHANNEL_JOB51_BIN || path.join(ROOT, 'job51', 'bin', 'job51.mjs'),
  zhaopin: process.env.CHANNEL_ZHAOPIN_BIN || path.join(ROOT, 'zhaopin', 'bin', 'zhaopin.mjs'),
  official51: process.env.CHANNEL_51JOB_BIN || '51job',
};

const HELP = `channel ${VERSION} —— 招聘 CLI 只读适配层

用法:
  node channel/bin/channel.mjs capabilities
  node channel/bin/channel.mjs 51job inbox [--unread] [--max-rows N]
  node channel/bin/channel.mjs 51job search <关键词|--position 岗位> [筛选参数]
  node channel/bin/channel.mjs 51job recommend [岗位]
  node channel/bin/channel.mjs 51job profile [--source chat|search] --name <姓名> | --resume-id <id>
  node channel/bin/channel.mjs zhaopin scan [--limit N]
  node channel/bin/channel.mjs zhaopin search --keyword <词> --job <岗位> [筛选参数]
  node channel/bin/channel.mjs zhaopin next
  node channel/bin/channel.mjs zhaopin inbox [--unread] [--exclude-weakening] [--limit N] [--offset N] [--max-scrolls N]

约定:
  - 所有平台动作默认输出统一 envelope JSON
  - 只读：不打开会话、不标已读、不打招呼、不邀投递
  - 不包含 51job 官方投递箱 list；51job inbox 走 job51 人才沟通
  - 不新增本地未读状态库；未读以平台返回为准

退出码:
  0 成功 / 1 业务失败 / 2 参数或环境 / 3 登录或验证 / 4 风控或受限
  5 额度或付费 / 6 选择器或页面 / 7 结果未确认
`;

function capabilities() {
  return {
    schemaVersion: 1,
    name: 'channel',
    version: VERSION,
    actions: {
      '51job': {
        inbox: {
          source: 'job51',
          command: 'job51 inbox list --json',
          write: false,
          note: '前程无忧人才沟通全量会话行；不打开、不标已读；--unread 只看未读聊天行',
        },
        search: {
          source: '51job',
          command: '51job search --json',
          write: false,
          note: '寻源搜索；退出码 0/1/2',
        },
        recommend: {
          source: '51job',
          command: '51job recommend --json',
          write: false,
          note: '人才望远镜推荐；退出码 0/1/2',
        },
        profile: {
          source: '51job',
          command: '51job talent-detail --json | 51job inspect --json',
          write: false,
          note: '--source chat（默认）走 talent-detail；--source search 走 inspect；--name 会转成官方位置参数',
        },
      },
      zhaopin: {
        scan: {
          source: 'zhaopin',
          command: 'zhaopin scan --envelope',
          write: false,
        },
        search: {
          source: 'zhaopin',
          command: 'zhaopin search --envelope',
          write: false,
        },
        next: {
          source: 'zhaopin',
          command: 'zhaopin next --envelope',
          write: false,
        },
        inbox: {
          source: 'zhaopin',
          command: 'zhaopin im status --envelope | zhaopin im list --envelope',
          write: false,
          note: '聊天列表只读；不打开会话。传 --limit/--offset/--max-scrolls/--exclude-weakening 时走 zhaopin im list 采集（优先 dataSources，DOM 兜底）；--unread 启用平台未读筛选',
        },
      },
    },
    conventions: {
      envelope: '{schemaVersion,ok,channel,action,data,meta,error}',
      stableIds: '智联优先使用 candidateId（Vue resumeNumber/resumeId/userId/sessionId）；取不到时 idQuality=weak，candidateKey 仅作弱去重',
      writes: '本层只暴露只读动作；打开会话/清未读/打招呼由各平台 CLI 显式执行',
    },
    exitCodes: {
      0: '成功',
      1: '业务失败',
      2: '参数或环境',
      3: '登录或验证',
      4: '风控或受限',
      5: '额度或付费',
      6: '选择器或页面',
      7: '结果未确认',
    },
  };
}

function runNode(script, args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 180_000,
    maxBuffer: 20 * 1024 * 1024,
  });
}

function runOfficial51(args) {
  const bin = PATHS.official51;
  if (/\.(mjs|js)$/i.test(bin)) return runNode(bin, args);
  const useShell = process.platform === 'win32' && (/\.(cmd|bat)$/i.test(bin) || bin === '51job');
  return spawnSync(bin, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 180_000,
    maxBuffer: 20 * 1024 * 1024,
    shell: useShell,
  });
}

function buildRoute(platform, action, rawArgs) {
  if (platform === '51job') {
    const actionArgs = stripEnvelopeFlags(rawArgs);
    if (action === 'inbox') {
      return {
        source: 'job51',
        command: `job51 inbox list`,
        run: () => runNode(PATHS.job51, ['inbox', 'list', ...actionArgs, '--json']),
        unreadFilter: actionArgs.includes('--unread'),
      };
    }
    if (action === 'search') {
      return {
        source: '51job',
        command: `51job search`,
        run: () => runOfficial51(['search', ...actionArgs, '--json']),
        unreadFilter: false,
      };
    }
    if (action === 'recommend') {
      return {
        source: '51job',
        command: `51job recommend`,
        run: () => runOfficial51(['recommend', ...actionArgs, '--json']),
        unreadFilter: false,
      };
    }
    if (action === 'profile') {
      const { source, args } = extractSourceOption(actionArgs);
      if (source !== 'chat' && source !== 'search') {
        throw Object.assign(new Error('--source 只支持 chat 或 search'), { code: 2 });
      }
      const sub = source === 'search' ? 'inspect' : 'talent-detail';
      const officialArgs = translateNameFlag(args);
      return {
        source: '51job',
        command: `51job ${sub}`,
        run: () => runOfficial51([sub, ...officialArgs, '--json']),
        unreadFilter: false,
      };
    }
    throw Object.assign(new Error(`未知 51job 动作: ${action}。可用: inbox|search|recommend|profile`), { code: 2 });
  }

  if (platform === 'zhaopin') {
    const actionArgs = stripEnvelopeFlags(rawArgs);
    if (action === 'inbox') {
      const unread = actionArgs.includes('--unread');
      const hasPaging = actionArgs.some((a) => a === '--limit' || a === '--offset' || a === '--max-scrolls' || a === '--exclude-weakening');
      if (hasPaging) {
        return {
          source: 'zhaopin',
          command: 'zhaopin im list',
          run: () => runNode(PATHS.zhaopin, ['im', 'list', ...actionArgs, '--envelope']),
          // zhaopin im list 已在子命令内按 --unread 过滤；保留子命令的 stopReason/hasMore
          unreadFilter: false,
        };
      }
      const forwarded = actionArgs.filter((a) => a !== '--unread');
      return {
        source: 'zhaopin',
        command: 'zhaopin im status',
        run: () => runNode(PATHS.zhaopin, ['im', 'status', ...forwarded, '--envelope']),
        unreadFilter: unread,
      };
    }
    if (action === 'scan') {
      return {
        source: 'zhaopin',
        command: 'zhaopin scan',
        run: () => runNode(PATHS.zhaopin, ['scan', ...actionArgs, '--envelope']),
        unreadFilter: false,
      };
    }
    if (action === 'search') {
      return {
        source: 'zhaopin',
        command: 'zhaopin search',
        run: () => runNode(PATHS.zhaopin, ['search', ...actionArgs, '--envelope']),
        unreadFilter: false,
      };
    }
    if (action === 'next') {
      return {
        source: 'zhaopin',
        command: 'zhaopin next',
        run: () => runNode(PATHS.zhaopin, ['next', ...actionArgs, '--envelope']),
        unreadFilter: false,
      };
    }
    throw Object.assign(new Error(`未知 zhaopin 动作: ${action}。可用: scan|search|next|inbox`), { code: 2 });
  }

  throw Object.assign(new Error(`未知平台: ${platform}。可用: 51job|zhaopin`), { code: 2 });
}

function childMessage(parsed, child) {
  if (isEnvelope(parsed) && parsed.error) {
    return parsed.error.message || parsed.error.code || '子进程失败';
  }
  const err = String(child.stderr || '').trim();
  const out = String(child.stdout || '').trim();
  return err || out || `子进程退出 ${child.status}`;
}

function normalizeSuccess(route, parsed, metaExtra = {}) {
  if (isEnvelope(parsed)) {
    return {
      data: parsed.data,
      meta: {
        ...parsed.meta,
        source: route.source,
        command: route.command,
        ...metaExtra,
      },
    };
  }
  return {
    data: parsed,
    meta: defaultMeta(parsed, {
      source: route.source,
      command: route.command,
      ...metaExtra,
    }),
  };
}

function emit(envelope, code = 0) {
  process.stdout.write(JSON.stringify(envelope, null, 2) + '\n');
  process.exit(code);
}

function failEnvelope(platform, action, error, { code = 1, meta = {}, source = null, command = null } = {}) {
  const env = makeEnvelope({
    channel: platform || 'channel',
    action: action || '',
    data: null,
    meta,
    error: {
      code,
      kind: exitKind(code),
      message: error && error.message ? error.message : String(error),
      ...(source ? { source } : {}),
      ...(command ? { command } : {}),
    },
  });
  emit(env, code);
}

function main() {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === 'help' || argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  if (argv[0] === 'version' || argv[0] === '--version' || argv[0] === '-v') {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (argv[0] === 'capabilities') {
    process.stdout.write(JSON.stringify(capabilities(), null, 2) + '\n');
    return 0;
  }

  const platform = argv[0];
  const action = argv[1];
  const rawArgs = argv.slice(2);
  if (!action) failEnvelope(platform, '', new Error('缺少动作。运行 channel --help'), { code: 2 });

  let route;
  try {
    route = buildRoute(platform, action, rawArgs);
  } catch (e) {
    const code = e && e.code === 2 ? 2 : 1;
    failEnvelope(platform, action, e, { code });
  }

  const child = route.run();
  const parsed = parseJsonOutput(child.stdout);
  const childCode = Number(child.status) || 0;

  if (child.error) {
    const code = mapExitCode(route.source, 1);
    failEnvelope(platform, action, child.error, {
      code,
      source: route.source,
      command: route.command,
      meta: { childExit: childCode },
    });
  }

  if (childCode !== 0) {
    const code = mapExitCode(route.source, childCode);
    const message = childMessage(parsed, child);
    failEnvelope(platform, action, new Error(message), {
      code,
      source: route.source,
      command: route.command,
      meta: { childExit: childCode, sourceExit: childCode },
    });
  }

  if (parsed === undefined) {
    failEnvelope(platform, action, new Error('子进程未返回 JSON，无法归一化'), {
      code: 1,
      source: route.source,
      command: route.command,
      meta: { childExit: childCode },
    });
  }

  let normalized = normalizeSuccess(route, parsed);
  if (route.unreadFilter && Array.isArray(normalized.data)) {
    const data = normalized.data.filter((r) => r.kind === 'chat' && Number(r.badge) > 0);
    normalized = {
      data,
      meta: {
        ...normalized.meta,
        total: data.length,
        stopReason: 'filtered-unread',
      },
    };
  } else if (route.unreadFilter && normalized.data && Array.isArray(normalized.data.items)) {
    const items = normalized.data.items.filter((r) => Number(r.unread) > 0);
    normalized = {
      data: { ...normalized.data, items, rows: items.length },
      meta: {
        ...normalized.meta,
        total: items.length,
        unreadRows: items.length,
        unreadTotal: items.reduce((s, r) => s + (Number(r.unread) || 0), 0),
        stopReason: 'filtered-unread',
      },
    };
  }

  emit(makeEnvelope({
    channel: platform,
    action,
    data: normalized.data,
    meta: normalized.meta,
    error: null,
  }), 0);
  return 0;
}

try {
  const code = main();
  if (typeof code === 'number') process.exit(code);
} catch (e) {
  const argv = process.argv.slice(2);
  failEnvelope(argv[0] || 'channel', argv[1] || '', e, { code: 1 });
}
