/**
 * beisen CLI 主入口：参数分发、help/version/capabilities。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CliError, parseArgs, usageError } from './args.mjs';
import {
  cmdBatch,
  cmdChannels,
  cmdDedup,
  cmdDoctor,
  cmdHistory,
  cmdJobs,
  cmdPoll,
  cmdPush,
  cmdStatus,
  cmdVerify,
} from './commands.mjs';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8')).version;

const HELP = `beisen —— 北森招聘云 RecruitV6 简历回传 CLI（${VERSION}）

用法:
  beisen doctor [--config <path>]
  beisen status [--online] [--json]
  beisen jobs [--codes 10000,10001] [--keyword 词] [--json]
  beisen channels [--name 渠道名] [--json]
  beisen dedup --name 张三 [--job 岗位] [--phone 138xxxx] [--file <file>] [--platform-id <id>] [--json]
  beisen push --name 张三 --file <png|jpg|pdf|doc|docx> --job <岗位名|jobId|jobCode> --channel <渠道名|guid>
              [--platform-id <id>] [--phone <手机号>] [--has-contact] [--kind placeholder|resume]
              [--on-duplicate skip|error] [--no-upgrade] [--dry-run] [--confirm] [--force] [--no-poll]
  beisen batch --manifest <csv|jsonl> [--kind placeholder|resume] [--dry-run] [--confirm]
               [--limit N] [--interval 1500] [--no-poll] [--force] [--channel <渠道名|guid>] [--json]
  beisen poll --sync-id <id>
  beisen verify --today | --apply-id <id> [--apply-id <id>...] [--json]
  beisen history [--today] [--json]
  beisen version | capabilities | help

写动作默认 dry-run：
  push / batch 只有显式传 --confirm 才会真正调用 CreateApply 写入平台。
  batch --confirm 必须同时传 --limit N（1-20），禁止无限量真实推送。
  --dry-run 只生成 payload 与本地审计文件；同时传 --dry-run 与 --confirm 时仍按 dry-run。
  doctor 只读，不再发送 CreateApply 探测；写链路请用测试岗位/测试简历验证。
  --has-contact / --platform-id 仅用于本地标记、幂等与查重，不作为 API 字段发送。
  --today 按本地时区（默认 Asia/Shanghai，可用 BEISEN_TZ 覆盖）。

配置查找顺序:
  1. --config <path>
  2. 环境变量 BEISEN_CONFIG
  3. ~/.beisen-cli/config.json
  凭据也可用环境变量 BEISEN_APP_KEY / BEISEN_APP_SECRET / BEISEN_HOST。

批量清单字段（CSV 表头 / JSONL 字段）:
  name,file,job,channel,platform_id,has_contact,kind
  kind 可写 placeholder 或 resume（缺省 resume）；placeholder 必须带 platform_id。

退出码:
  0 成功 / 1 业务失败 / 2 环境或参数 / 3 鉴权失败 / 4 受限（如出口 IP 未放行）
`;

function capabilities() {
  return {
    schemaVersion: 1,
    name: 'beisen',
    version: VERSION,
    role: 'standalone',
    runtime: { node: '>=22', dependencies: [] },
    transport: {
      type: 'openapi',
      hostDefault: 'https://openapi.italent.cn',
      auth: 'client_credentials (appKey/appSecret)',
      note: '需要开放平台的 appKey/appSecret 与出口 IP 白名单；无浏览器/登录态',
    },
    commands: {
      doctor: { write: false, network: true, note: '只读探测；不发送 CreateApply；写链路用测试数据 push --confirm 验证' },
      status: { write: false, network: false, note: '--online 会请求 token；鉴权失败退出码非零' },
      jobs: { write: false, network: true, note: '按 jobCodes / --codes 查询；无配置时回退全量列表接口' },
      channels: { write: false, network: true },
      dedup: { write: false, network: false, note: '查本地推送记录；解析岗位名时可能需要网络' },
      push: { write: true, network: true, note: '默认 dry-run；--confirm 才调用 CreateApply；支持 --no-poll' },
      batch: { write: true, network: true, note: '默认 dry-run；--confirm 必须配合 --limit 1-20；支持 --json' },
      poll: { write: false, network: true, note: '部分租户未开放该接口' },
      verify: { write: false, network: true, note: '部分租户未开放该接口' },
      history: { write: false, network: false, note: '只读本地 push-history.jsonl' },
      version: { write: false, network: false },
      capabilities: { write: false, network: false },
    },
    conventions: {
      dryRun: '写动作默认 dry-run，必须显式 --confirm；batch --confirm 还必须指定 --limit 1-20',
      files: '配置、history、outbox、tokenCache 全部在 ~/.beisen-cli 或 --config 指定目录',
      json: 'push / status 始终输出单个 JSON；jobs / channels / dedup / verify / history / batch 支持 --json',
      localOnly: '--has-contact / --platform-id 仅用于本地标记、幂等与查重，不作为 API 字段发送',
      timezone: '--today 默认按 Asia/Shanghai，可用 BEISEN_TZ 覆盖',
    },
    exitCodes: {
      0: '成功',
      1: '业务失败',
      2: '环境或参数',
      3: '鉴权失败',
      4: '受限（如出口 IP 未放行）',
    },
    browser: { required: false },
  };
}

const COMMANDS = {
  status: cmdStatus,
  jobs: cmdJobs,
  channels: cmdChannels,
  dedup: cmdDedup,
  check: cmdDedup,
  push: cmdPush,
  batch: cmdBatch,
  poll: cmdPoll,
  verify: cmdVerify,
  history: cmdHistory,
  doctor: cmdDoctor,
};

export async function main(argv) {
  const ctx = parseArgs(argv);
  try {
    if (ctx.flags.help || ctx.command === 'help') {
      process.stdout.write(HELP);
      return;
    }
    if (ctx.flags.version || ctx.command === 'version') {
      console.log(`beisen ${VERSION}`);
      return;
    }
    if (!ctx.command) {
      process.stdout.write(HELP);
      return;
    }
    if (ctx.command === 'capabilities') {
      console.log(JSON.stringify(capabilities(), null, 2));
      return;
    }
    const fn = COMMANDS[ctx.command];
    if (!fn) throw usageError(`未知命令：${ctx.command}\n`);
    await fn(ctx);
  } catch (e) {
    const code = e instanceof CliError ? e.code : 1;
    console.error(`错误：${e.message}`);
    process.exitCode = code;
  }
}
