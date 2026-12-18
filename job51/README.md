# job51 —— 前程无忧「人才沟通」执行器

官方 `51job-cli` 的扩展。**官方负责浏览器、登录态、寻源与打招呼；本包只做官方没有的原子动作。**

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

## 命令

| 命令 | 作用 | 读写 | 状态 |
|---|---|---|---|
| `search [关键词] [官方筛选参数，含 --active 活跃度] [--page N]` | 转发官方 `51job search`；`--page 1` 完全保持官方行为；`--page N` 通过官方登录页翻到第 N 页（每页约 50 人；页面状态不可用时回退官方 `--all` 切片）。`--edu/--exp/--age/--active` 自动识别计划写法并转平台枚举（`30天内活跃`→`近1个月`）；平台无精确档位的经验/年龄区间自动跳过并在 stderr 提示本地硬筛 | 只读 | 已实现 |
| `inbox count` | 新招呼 / 已读未回 / 会话行数 | 只读 | 已实现 |
| `inbox next` | 打开第一条未读角标会话，返回正文（`--dry-run` 只看不点） | **打开即已读** | 已实现 |
| `inbox status` | 未读角标行/条数 + 已读未回 + 平台推荐行数 | 只读 | 已实现 |
| `inbox list [--unread]` | 全量会话行（含 `cid/name/job/badge/time/snippet`）；`--unread` 只看未读聊天行 | 只读 | 已实现 |
| `inbox open --name X` | 指定姓名打开（同名用 `--cid` 消歧） | **打开即已读** | 已实现 |
| `attach-chat` | 下载会话里的附件简历（点预览组件「下载」） | 落盘 | 已实现 |
| `attach-detail` | 从候选人详情面板取附件 | 落盘 | 已实现 |
| `resume` | 在线简历导出 PDF（平台「保存到本地」） | 落盘 | 已实现 |
| `invite` | 单人邀投递，默认 dry-run | **写** | 已实现 |
| `preflight` | 查端口与标签页，不查业务 | 只读 | 已实现 |
| `capabilities` | 输出静态能力清单（JSON，不连浏览器） | 只读 | 已实现 |

官方命令不重复实现，直接用：

```bash
51job search --position 电装工程师 --json
51job greet --name 张三 --job 电装工程师
51job positions --json
51job talent-detail --name 李四 --job 电装工程师
```

分页搜索用 `job51 search`：

```bash
job51 search "硬件工程师" --city 深圳 --page 2 --json
```

计划筛选原值可直接传，包装层会先归一化：

```bash
job51 search "硬件工程师" --city 深圳 \
  --edu "本科及以上" --exp "3-8年" --age "25-30岁" --active "30天内活跃" --page 1 --json
```

- `--edu`：`大专/本科/硕士` → `大专及以上/本科及以上/硕士及以上`，平台枚举原样透传。
- `--exp`：`1-3年/3-5年/5-10年/10年以上` → 平台枚举；`3年及以上`、`3-8年` 等平台无法精确表达的区间不传给官方，stderr 提示后由本地硬筛。
- `--age`：`22岁及以下/22-25岁/25-30岁/30-35岁/35-45岁/45岁及以上` 透传并兼容常见别名；`40岁及以下` 等无精确档位时不传并提示本地硬筛。
- `--active`：`30天内活跃/近30日活跃/本月活跃` → `近1个月`，`今日活跃` → `1天内`，`3天内活跃` → `3天内`，`7天内活跃` → `1周内`；未知活跃度报错并列出官方可选值。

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
src/lib/               chat-dom（选择器）/ checkpoint
src/commands/          inbox / attach / resume / invite
scripts/lint-policy.mjs
```

## 已知平台事实

- 打开会话 = 标已读，**不可逆**（2026-11-24 实测：打开 3 个，未读 219→216）
- 当前 UI **没有独立「未读」子 tab**，未读以「新招呼 · 99+」表示，数字封顶 99
- 「已读未回」子 tab 存在，可直接读数
