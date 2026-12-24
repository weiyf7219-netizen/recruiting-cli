# CLI —— 智联 / 前程 / 北森 三个独立 CLI + channel 只读适配层

把原先散在招聘工作区里的平台脚本，分别收成可独立调用的命令行工具；再用一个薄的 `channel` 做只读统一入口。

| CLI | 目录 | 入口 | 依赖 |
|---|---|---|---|
| `zhaopin` | `zhaopin/` | `node zhaopin/bin/zhaopin.mjs` | 零依赖 + Node ≥ 22 + 本机 Chrome/Edge |
| `job51` | `job51/` | `node job51/bin/job51.mjs` | `51job-cli@0.1.2` + 它的登录态 |
| `beisen` | `beisen/` | `node beisen/bin/beisen.mjs` | 零依赖 + Node ≥ 22 + 北森开放平台凭据 |
| `channel` | `channel/` | `node channel/bin/channel.mjs` | 只调用 `zhaopin` / `job51` + 官方 `51job`（不调用 `beisen`），不新增依赖 |

四个入口都支持 `capabilities`（静态 JSON，不连浏览器）；`capabilities` 是 agent 判断读写边界和退出码的契约。

---

## 一、独立使用（可以分享给同事）

### 前置条件

1. **Node.js ≥ 22**（`node -v` 确认）
2. **zhaopin**：本机有 Chrome 或 Edge；第一次用 `zhaopin login` 扫码登录智联招聘**企业端**账号
3. **job51**：
   ```bash
   npm i -g 51job-cli
   51job login          # 扫码登录前程无忧企业端
   ```
4. **beisen**：
   ```bash
   mkdir -p ~/.beisen-cli
   cp CLI/beisen/config.example.json ~/.beisen-cli/config.json
   # 填入自己的北森开放平台 appKey / appSecret；确认出口 IP 已加入开放平台白名单
   ```

### 跑起来

```bash
node CLI/zhaopin/bin/zhaopin.mjs --help
node CLI/job51/bin/job51.mjs --help
node CLI/beisen/bin/beisen.mjs --help
node CLI/channel/bin/channel.mjs --help
node CLI/zhaopin/bin/zhaopin.mjs capabilities
node CLI/job51/bin/job51.mjs capabilities
node CLI/beisen/bin/beisen.mjs capabilities
node CLI/channel/bin/channel.mjs capabilities
```

想直接敲 `zhaopin` / `job51` / `beisen`：

```bash
npm link ./CLI/zhaopin
npm link ./CLI/job51
npm link ./CLI/beisen
```

（`npm link` 会在全局建软链 + shim；不想动全局环境就用 `node .../bin/...` 调用。）

### 先自检

```bash
node CLI/zhaopin/bin/zhaopin.mjs doctor    # 浏览器 / 页面 / 选择器
node CLI/job51/bin/job51.mjs preflight     # 端口 / 标签页
node CLI/beisen/bin/beisen.mjs doctor      # 只读：配置 / token / 接口权限 / 出口 IP
```

`job51 preflight` 只查环境不查业务：端口对了、聊天页在，就可以跑。

### 不带工作区也能用的命令

全部。`job51` 的队列与取件只需登录态和 `--out`，岗位靠 `--job` 传参；`beisen` 只需自己的开放平台凭据和配置，岗位/渠道按配置或接口解析。

---

## 二、不依赖工作区数据

三个 CLI 都只做“平台动作 + 文件落盘”，不读台账、不读邀请历史、不读岗位名单。它们作为可选渠道接入 `recruiting-copilot` 的 `recruit-daily`；是否启用、何时跑由工作区流程决定，不在 CLI 里写业务规则。

| CLI | 需要 | 不需要 |
|---|---|---|
| `zhaopin` | 登录态（`~/.zhaopin-cli/`） | 台账 / 岗位内档 / `CONTEXT.md` |
| `job51` | 登录态（`~/.51job-cli/`）+ 官方 `51job-cli` | 同上 |
| `beisen` | 开放平台凭据（`~/.beisen-cli/config.json`）+ 出口 IP 白名单 | 同上 |

岗位通过 `--job` / `--position` 传参；51job 的岗位范围也可以运行时取：

```bash
51job positions --json
```

`npm run lint:policy` 会扫 `job51/bin/` + `job51/src/` 与 `beisen/bin/` + `beisen/src/`，出现岗位名、台账字段、历史编号、`CONTEXT`、工作区路径立即失败——所以“不依赖工作区”是机械保证，不是口头约定。

---

## 三、分享给别人时，包里有什么 / 没有什么

**有**：脚本、入口、README、`examples/` 空台账、`beisen/config.example.json`（仅占位符）。

**没有**（也不该有）：

- 登录态（`~/.51job-cli/`、`~/.zhaopin-cli/`）
- 北森凭据（`~/.beisen-cli/config.json`）、token 缓存、本地推送记录、outbox
- 台账真实数据、简历、候选人姓名
- 招聘工作区的 `CONTEXT.md`、`AGENTS.md`、岗位内档

所以打包时直接压 `CLI/` 目录即可，不会带出个人数据。

```bash
# 例：打包
tar -czf cli-2026-12-12.tar.gz CLI/
```

同事解压后：`npm i -g 51job-cli && 51job login` → `node CLI/job51/bin/job51.mjs preflight`；北森则填好 `~/.beisen-cli/config.json` 并加白出口 IP → `node CLI/beisen/bin/beisen.mjs doctor`。

---

## 四、命令速查

```bash
# 智联
zhaopin login | status | doctor | open <page> | scan | search --keyword [--job] [筛选...] | next [--page N] [--pages N] | text | shot
zhaopin scan --envelope | search ... --envelope | im status --envelope  # 统一外壳
# 智联筛选：--city --residence --hukou --edu/--edu-custom --exp --age --active --gender --status --salary
#   --school --job-type --current-job-type --industry --current-industry --language --resume-level --avatar
#   --resume-language --job-hopping --other-chatted --hide-communicated --hide-viewed --recent-work-related --no-phone
#   --job-kw --org-kw --school-kw --major-kw --sort --page --page-size --pages（详 zhaopin --help）
zhaopin im list [--unread] [--exclude-weakening] [--limit N] [--offset N] [--max-scrolls N] --envelope  # 聊天列表只读采集（优先 dataSources，DOM 兜底），可 --offset 续采
zhaopin greet --index N --name <片段> [--confirm]     # 写，默认 dry-run（旧单卡流程；寻源统一走 zhaopin detail）
zhaopin click --index N [--confirm]                   # 写，默认 dry-run
zhaopin detail --index N [--confirm] [--name <片段>] [--greet] [--save-resume] --out <path.pdf>  # 搜索详情内打招呼+存至本地（不跳聊天页）

# 前程（job51）
job51 preflight                                  # 端口 + 标签页
job51 inbox count | status | next                # next 只挑未读聊天会话（角标 > 0）
job51 inbox list [--unread] [--json]  # 全部会话行（全部职位+全部分类，含已读；--unread 只看未读），只读
job51 inbox open --name <姓名> | --cid <会话ID>   # 点名打开（含已读；打开即已读）
job51 detail-action --resume-id <ID> --job-id <岗位ID> --name <姓名片段> [--greet] [--out <path.pdf>] [--confirm]  # 搜索详情页内打招呼 + 导出 PDF（--greet 默认 dry-run，不跳聊天页）
job51 print-resume --resume-id <ID> --out <path.pdf> [--name <姓名>]  # 搜索详情页只导出 PDF（同「打印到本地」，不跳聊天页）
job51 attach-chat   --out <path.pdf>             # 会话卡片里的附件简历
job51 attach-detail --out <path.pdf>             # 候选人详情面板里的附件
job51 resume        --out <path.pdf> [--cid <会话ID>]  # 在线简历导出（收件用，需先打开会话）
job51 invite --name <姓名> [--confirm] [--force] # 邀投递，默认 dry-run

# 官方能力直接用 51job（本包不重复实现）
51job login | search | greet | recommend | chat | send
51job positions | talent-detail | preview | doctor | shutdown

# 北森（beisen）
beisen doctor                                     # 只读：配置 / token / 接口权限 / 出口 IP
beisen status [--online] [--json]                # 当前配置摘要
beisen jobs [--codes 10000] [--json]             # 查职位
beisen channels [--name 渠道名] [--json]         # 查渠道
beisen dedup --name <姓名> --job <岗位> [--json] # 查本地推送记录
beisen push --name <姓名> --file <path> --job <岗位> --channel <渠道> [--dry-run]
beisen batch --manifest <csv|jsonl> [--dry-run] [--limit 3]
# 以上写动作必须加 --confirm 才会真正写入北森（默认 dry-run）
# batch --confirm 必须同时指定 --limit N（1-20），禁止无限量真实推送
beisen poll --sync-id <id> | verify --today | history [--today]
```

写动作默认 dry-run，只有 `--confirm` 才真正写入；`--force` 只用于绕过本地查重/幂等。
取件命令只写 `--out`，**不删任何文件**；平台下载的源文件留在 `~/Downloads`，输出里会打印路径。

### 统一只读入口 channel

```bash
channel capabilities
channel 51job inbox [--unread]  # 走 job51 人才沟通，不走官方投递箱 list
channel 51job search <关键词|--position 岗位>
channel 51job recommend [岗位]
channel 51job profile --source chat|search --name <姓名> | --resume-id <id>
channel zhaopin scan|search|next
channel zhaopin inbox [--unread] [--exclude-weakening] [--limit N] [--offset N] [--max-scrolls N]  # 默认 im status；带分页/offset/weakening 参数走 im list，只读
```

`channel` 只暴露只读动作，默认输出统一 envelope：
`{schemaVersion, ok, channel, action, data, meta, error}`。
它不打开会话、不清未读、不打招呼、不新增本地未读状态库。

---

## 五、仅内部参考（同事可忽略）

### 源文件

| CLI | 来源 |
|---|---|
| `zhaopin` | `skills/recruit-zhaopin/scripts/zhaopin.mjs` |
| `zhaopin` 卡片解析 | `skills/recruit-zhaopin/scripts/card-parse.mjs` |
| `job51` | 新写（`job51/src/`），通过 CDP 调官方 51job-cli 的浏览器会话 |
| `beisen` | 洁净重写（`beisen/src/`），只保留开放平台 API 能力，无工作区内容 |
| `channel` | 新写（`channel/lib/core.mjs` + `channel/bin/channel.mjs`），只做路由和归一化 |

旧版 job51 lib（`chatlist` / `noreply-triage` / `invite-batch` 等）已退役：它们内嵌岗位名单、历史决策编号和台账路径，不适合外发，也不该再被调用。

### 与官方包的关系

- 官方 `51job-cli` 一行不改（GPL-3.0、无 repository、只发 dist），通过进程边界调用；
- `job51` 只补“队列 + 取件 + 邀投递”三块，其余命令直接用官方；
- 依赖声明为 `peerDependencies: 51job-cli ^0.1.2`，全局一份，避免两个 CLI 抢同一个 `~/.51job-cli/state.json`。
