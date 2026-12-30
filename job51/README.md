# job51 —— 前程无忧「人才沟通」执行器

官方 `51job-cli` 的扩展。**官方负责浏览器与登录态；本包负责官方没有的原子动作，以及基于同一登录态的稳定搜索页适配层。**

- 版本：0.1.0
- 依赖：`51job-cli@^0.1.2`（`peerDependencies`，全局只装一份），Node ≥ 22
- 端口：`--port` → `JOB51_PORT` / `P` → `~/.51job-cli/state.json`

## 安装

```bash
npm i -g 51job-cli
51job login                 # 扫码登录前程无忧企业端

cd CLI/job51
npm link                    # 之后可直接敲 job51
```

> 需要本机可运行官方 `51job` 完成 `51job login`（官方负责启动浏览器与登录态）。`job51` 的所有命令都通过 CDP 连接官方已启动的浏览器，不直接调用 `51job` 可执行文件，因此不读取旧版的 `JOB51_51JOB_BIN`；若 `51job` 不在 PATH，直接用完整路径运行官方 `login` 即可。

## 命令

| 命令 | 作用 | 读写 | 状态 |
|---|---|---|---|
| `search "<关键词>" [筛选参数] [--page N] [--pages N] [--position 岗位名|jobId]` | 通过官方登录态直接操作人才搜索页 Vue 状态：每次调用先重置页面筛选与职位范围，再写入本次筛选并触发搜索；从 Vue `itemsForShow` 读取完整一页（50 条）。page 1 与 page N 输出同一结构（含 `platform`/`platformCandidateId`/`resumeId`/`education`/`work` 等）。`--edu/--exp/--age/--active/--school/--gender/--status` 自动识别计划写法；无精确档位的经验/年龄区间跳过并提示本地硬筛；`--salary` 不传给平台并提示本地硬筛；`--position <岗位名|jobId>` 配合关键词使用，先按在招岗位设定职位范围（从页面在招岗位弹框列表按 jobId/岗位名匹配，找不到报错并列出可选）；输出含 `jobId`/`jobName`；`--pages N` 一次顺序读 N 页（每页受本地节流 20–35s/次） | 只读 | 已实现 |
| `inbox count` | 新招呼 / 已读未回 / 会话行数 | 只读 | 已实现 |
| `inbox next` | 打开第一条未读聊天会话，返回正文（跳过已读/平台推荐；`--dry-run` 只看不点） | **打开即已读** | 已实现 |
| `inbox status` | 全部会话里的未读角标行/条数 + 已读未回 + 平台推荐行数 | 只读 | 已实现 |
| `inbox list [--unread] [--max-rows N]` | 「全部职位 + 全部分类」下的全部会话行（含未读与已读，含 `cid/name/job/badge/time/snippet`）；优先读取聊天页 Vue 会话列表一次取全；`--unread` 只看未读聊天行；`--max-rows` 限制返回行数 | 只读 | 已实现 |
| `inbox open --name X` | 在全部会话里按姓名打开（含已读；同名用 `--cid` 消歧）；带 `--cid` 时直接读当前 Vue 会话列表定位（不切 tab/不扫全表），点击后用虚拟列表 `scrollToIndex` 直跳 | **打开即已读** | 已实现 |
| `attach-chat` | 下载会话里的附件简历（点预览组件「下载」） | 落盘 | 已实现 |
| `attach-detail` | 从候选人详情面板取附件 | 落盘 | 已实现 |
| `resume` | 在线简历导出 PDF（平台「保存到本地」，需先打开会话；可选 `--cid` 自动打开会话） | 落盘 | 已实现 |
| `resume-text [--cid X] [--name X] [--max-chars N]` | 直接读取会话右侧「在线简历」DOM 文本（不导出、不落盘、不消耗导出额度；`--cid` 可自动打开会话，打开后等右侧面板切到目标会话再读，避免串档）；支持匿名标题匹配） | 只读 | 已实现 |
| `inspect --resume-id <ID> [--job-id <ID>] [--max-chars N]` / `inspect --resume-ids-file <file> [--job-id <ID>] [--out-dir <dir>]` | 只读打开搜索详情页并回读在线简历文本（不打招呼、不导出 PDF）；批量逐份本地节流、单条失败继续、风控/登录失效立即停；`--out-dir` 写 `<resumeId>.json`，已有非空文件自动跳过（断点续跑） | 只读 | 已实现 |
| `detail-action --resume-id <id> --job-id <id> --name <片段> [--greet] [--out <pdf>] [--confirm] [--close]` | 在 51job 搜索详情页内完成打招呼 + PDF 导出：`--greet` 默认 dry-run，需 `--confirm` 才点击详情页「立即Hi聊」；以按钮变为「继续聊」/ ischat=1 为成功；成功后同一详情页用 CDP `Page.printToPDF` 导出；复用匹配详情页或开临时标签页，不调用 openChat、不跳聊天页 | 打招呼写 / 导出落盘 | 已实现 |
| `print-resume --out <pdf> [--resume-id <id>] [--name <片段>]` | 从 51job 搜索详情页用 CDP `Page.printToPDF` 导出 PDF（同详情页三点菜单「打印」→ 打印到本地）；复用匹配详情页或开临时标签页，不跳聊天页（寻源优先用 `detail-action`） | 落盘 | 已实现 |
| `invite` | 单人邀投递，默认 dry-run | **写** | 已实现 |
| `preflight` | 查端口与标签页，不查业务 | 只读 | 已实现 |
| `capabilities` | 输出静态能力清单（JSON，不连浏览器） | 只读 | 已实现 |

> 收件列表默认定位到 51job 聊天页的「全部职位 + 全部」分类，返回全部会话（含已读）；`inbox next` 仍只挑未读聊天会话打开；读取不到聊天页会报错，不再把空页面当成功。

官方命令不重复实现，直接用（`51job greet` 保留原样；**寻源不用它**，寻源统一用 `job51 detail-action` 在详情页闭环）：

```bash
51job search --position 电装工程师 --json
51job greet 张三 --job 电装工程师 --json
51job positions --json
51job talent-detail --name 李四 --job 电装工程师
```

搜索用 `job51 search`（每页 50 条，`--page N` 逐页）：

```bash
job51 search "软件工程师" --city 深圳 --page 2 --json
```

计划筛选原值可直接传，包装层会先归一化：

```bash
job51 search "软件工程师" --city 深圳 \
  --edu "本科及以上" --exp "3-8年" --age "25-30岁" --active "30天内活跃" --page 1 --json
```

- `--edu`：`大专/本科/硕士/博士` → `大专及以上/本科及以上/硕士及以上/博士`；页面 `博士` 直接用学历区间 8-99。
- `--exp`：`无经验/1-3年/3-5年/5-10年/10年及以上` → 页面固定档；`3年及以上`、`3-8年` 等无法精确表达的区间不传给平台，stderr 提示后由本地硬筛。
- `--age`：`22岁及以下/22-25岁/25-30岁/30-35岁/35-45岁/45岁及以上` → 页面固定档并兼容常见别名；`40岁及以下` 等无精确档位时不传并提示本地硬筛。
- `--active`：平台真实可选值只有 `近1周/近2周/近1个月/近2个月/近6个月/近1年/1年及以上`；接受计划写法（`近一个月活跃`→`近1个月`、`一周内活跃`→`近1周`、`30天内活跃`→`近1个月` 等）；未知值报错并列出可选值；未传时页面默认按 `近1年` 筛选。
- `--school`：`全日制/985/211/双一流/留学经历/在校生`（逗号分隔）。
- `--gender`：`男/女`；`--status`：`离职-周内到岗/在职-月内到岗/在职-观望机会`。
- `--industry` / `--func` / `--work-industry` / `--work-func`：按页面行业/职能字典解析（支持一级大类、二级类目或具体职能名）。
- `--salary`：页面为固定档位，不传给平台，提示本地硬筛。
- 输出：`platform/keyword/page/pageSize/count/total/hasMore/appliedFilters/warnings/hits`；每张卡片含 `platform:"51job"`、`platformCandidateId`（即 `userid`/`resumeId`）、`name/job/company/city/active/salary/age/exp/edu/school/tags/education/work` 等。

### 详情读取与本地节流

- `search`（每页）与 `inspect` / `detail-action` / `print-resume`（真正打开简历详情页时）共用本地节流：每次打开之间随机间隔 20–35 秒（不够就等待）；不设小时/日上限。状态文件 `~/.51job-cli/pace.json`（可用 `JOB51_PACE_DIR` 覆盖目录）。
- `job51 inspect` 提供与官方 `51job inspect` 同类的只读详情读取（打开搜索详情页回读在线简历文本），额外带本地节流、批量与断点续跑；寻源批量读详情请用 `job51 inspect`。
- 批量只读详情：`job51 inspect --resume-ids-file <file> --json`（每行一个简历 ID，`#` 为注释，按序去重）；每份逐个节流，不能与写动作混用；输出 `{results:[{resumeId,ok,…}|{resumeId,ok:false,error}],stopped?}`。

## 自检

```bash
node bin/job51.mjs version
node bin/job51.mjs capabilities
node bin/job51.mjs --help
```

## 退出码

| 码 | 含义 |
|---|---|
| 0 | 成功 |
| 1 | 业务失败 |
| 2 | 环境或参数（端口不通、命令未实现） |
| 3 | 选择器失效（页面改版） |

## 边界

**本包不含**：岗位名单、业务数据、历史决策编号、配额概念、工作区路径。

- 岗位范围由调用方传参，或运行时 `51job positions --json` 获取
- 业务数据写入归工作区的 `workspace-write.mjs`
- 判定、分桶、话术全部留在 `skills/`

**文件系统只写不删**：取件命令只把文件复制到 `--out`，平台下载的那份留在 `~/Downloads`，输出里会打印源文件路径，由使用者自行清理。

由 `npm run lint:policy` 机械保证：`bin/` 与 `src/` 命中上述任一词即失败。

## 目录

```
bin/job51.mjs          分发器
src/cli/               args / output / help
src/core/              state（端口）/ cdp / preflight
src/adapters/          search-page（搜索页 Vue 适配层）
src/lib/               chat-dom（选择器）/ conversation / search-filters（筛选归一化与卡片映射）
src/commands/          search / inbox / attach / resume / invite
scripts/lint-policy.mjs
```

## 已知平台事实

- 打开会话 = 标已读，**不可逆**（2026-11-24 实测：打开 3 个，未读 219→216）
- 当前 UI **没有独立「未读」子 tab**，未读以「新招呼 · 99+」表示，数字封顶 99
- 「已读未回」子 tab 存在，可直接读数
