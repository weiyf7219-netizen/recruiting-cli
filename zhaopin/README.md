# zhaopin CLI

智联招聘招聘者端浏览器桥。**零外部文件依赖**，只需要 Node、浏览器和自己的登录态。

- 版本：0.1.0
- 依赖：Node ≥ 22，本机 Chrome / Edge
- 原理：CDP 驱动真实浏览器，**默认有头**，不无头、不伪装 UA
- 自建目录：`~/.zhaopin-cli/profile`（浏览器 profile）、`~/.zhaopin-cli/chrome.pid`

## 第一次使用

```bash
node CLI/zhaopin/bin/zhaopin.mjs login     # 打开登录页，扫码/验证码由人完成
node CLI/zhaopin/bin/zhaopin.mjs doctor    # 自检：Node / 浏览器 / 页面 / 选择器
```

## 命令

| 命令 | 作用 | 写动作 |
|---|---|---|
| `login` | 打开登录页 | 否 |
| `status` | 浏览器、页面、登录状态 | 否 |
| `doctor` | 环境 + 页面 + 选择器自检 | 否 |
| `open <recommend\|search\|im\|jobs\|home\|URL>` | 打开页面 | 否 |
| `scan [--json|--envelope]` | 扫当前页候选人卡片 | 否 |
| `search --keyword <词> --job <岗位> --city <期望城市> [--edu 本科及以上] [--active 近3天] [--hide-communicated] [筛选] [--json|--envelope]` | 选岗位 + 搜索 + 筛选后扫描（每次先清空该职位回放的旧筛选；`--city` 按期望城市做本地筛选；`--hide-communicated` 勾选页面「未聊过」过滤已聊） | 否 |
| `next [--city <期望城市>] [--hide-communicated] [--json|--envelope]` | 翻下一页并重扫（平台筛选沿用；传入 `--city` 时重新按期望城市本地筛选；带 `--hide-communicated` 校验「未聊过」仍勾选） | 否 |
| `im status [--json|--envelope]` | 聊天页当前 DOM：会话行 + 未读角标 + 当前会话 | 否 |
| `im list [--unread] [--exclude-weakening] [--limit N] [--max-scrolls N] [--json|--envelope]` | 聊天页受控滚动采集；默认 `limit=50`，可只读未读行；`--exclude-weakening` 排除灰色历史未读并在边界停止；不打开会话 | 否 |
| `im next [--dry-run] [--json|--envelope]` | 打开第一条未读会话，读正文 + 右侧简历 | **是**（打开即已读） |
| `im open --name <姓名> \| --index N [--dry-run] [--json|--envelope]` | 指定会话打开（同名用 `--index` 消歧） | **是**（打开即已读） |
| `resume --out <path.pdf> [--name X \| --index N]` | 下载会话里的在线简历 PDF（平台「存至本地」） | 否（可能耗点数） |
| `text` / `shot` | 导出可见文字 / 截图 | 否 |
| `greet --index N --name <片段> [--confirm]` | 对第 N 张卡点「立即聊」 | **是**，默认 dry-run |
| `click --index N [--confirm]` | 打开简历详情并回读 | **是**，默认 dry-run |
| `eval --expr <js> --confirm` | 页面内执行 JS（调试） | 可能 |
| `stop` | 关闭浏览器 | 否 |
| `version` / `capabilities` | 版本 / 静态能力清单（JSON，不连浏览器） | 否 |

`--edu` / `--exp` / `--age` / `--active` 直接接受计划写法并自动归一化：学历 `本科及以上` 直接传，`本科` 自动转 `本科及以上`；经验 `3年及以上` 自动转 `--exp-custom "3-不限"`，`3-8年` → `--exp-custom "3-8"`，`1-3年 / 3-5年 / 5-10年` 走平台预设；年龄 `40岁及以下` → `--age-custom "不限,40"`，`20-35岁` → `--age-custom "20,35"`；活跃度 `30天内活跃` → `近1个月`、`今日活跃` → `近1天`、`3天内活跃` → `近3天`、`7天内活跃` → `近1周`。仍兼容显式 `--exp-custom` / `--age-custom`（内部先点「自定义」，再选两端；单位自动补「年」/「岁」；端点可写「不限」）。无法识别或平台没有的选项会报错并列出页面可选值，不猜近似。

`--city` 按候选人期望城市做本地筛选（智联 CLI 当前未封装平台城市下拉）；必须是具体城市（如 `深圳`），不要把省级名称当城市。`--active` 为空时默认 `近3天`，非空时接受计划写法并映射到平台下拉（`30天内活跃` → `近1个月` 等）。`--hide-communicated` 对应页面排序栏的「未聊过」复选框，用于过滤已聊候选人；`search` 会按该开关设置勾选状态，找不到或未生效直接报错；`next --hide-communicated` 只校验勾选仍保持。

## 输出与稳定 ID

- `--json`：原始 data（兼容旧脚本）
- `--envelope`：统一外壳 `{schemaVersion, ok, channel, action, data, meta, error}`，支持 `scan/search/next/im`
- 稳定 ID：`scan` / `im status` / `im list` 每项附带 `candidateId`、`candidateKey`、`idQuality`、`idSource`
  - `candidateId` 来自卡片 DOM 的 `data-*`、链接参数，或页面 Vue 数据里的 `resumeNumber/resumeId/userId/sessionId`（实测推荐卡片和聊天行都返回 `vue:resumeNumber`）
  - 取不到时 `idQuality=weak`，`candidateKey` 是姓名/岗位/公司弱去重键，**不能当稳定主键**
- 退出码：0 成功 / 1 业务失败 / 2 参数或环境 / 3 登录或验证 / 4 风控或受限 / 5 额度或付费 / 6 选择器或页面 / 7 结果未确认

## 输出位置

- 未传 `--out` 时，截图/扫描产物落在**当前目录**。
- 建议显式给 `--out`，例如 `--out runtime/tmp/zhaopin-scan.json`。

## 安全约定

- 写动作默认 dry-run，必须 `--confirm`。
- 一次只点一个人。
- 只读 DOM，不猜业务接口；平台改版先用 `doctor` / `scan` 定位。
- `search` 每次从干净态开始：选岗位后先点「清空筛选」（平台会按职位回放上次条件），再设活跃度、学历、过滤已聊等筛选，并在 stderr 回显完整生效条件。
- 聊天页与 51job 一样**打开即已读**（实测角标 1 → 0）；`im` 只做逐条，不做全量打开。
- `im list` 会在 CLI 内部滚动虚拟列表并去重，不会把整页文本倒给调用方；适合按 `--limit` 分批读取未读；`--unread` 会启用页面上的「未读」筛选并保留，后续可直接用 `im next` 处理；`--exclude-weakening` 排除了灰色历史未读；不打开会话、不改平台数据。
- 聊天页目前只读：不发消息、不发「要附件简历」（那是写动作）。
