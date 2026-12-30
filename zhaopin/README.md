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
| `search --keyword <词> [--job <岗位>] [筛选...] [--json|--envelope]` | 通过搜索页 Vuex 状态设置岗位/关键词/全部平台筛选并校验请求回显后扫描（省略 `--job` = 不限职位；`--city` 是平台**期望工作地**筛选） | 否 |
| `next [--page N] [--page-size 20\|50] [--pages N] [--city <期望城市>] [--hide-communicated] [--json|--envelope]` | 沿用当前平台筛选，跳转到下一页/指定页并重扫；`--pages` 可跨页采集；带 `--hide-communicated` 校验「未聊过」仍勾选 | 否 |
| `im status [--json|--envelope]` | 聊天页当前 DOM：会话行 + 未读角标 + 当前会话 | 否 |
| `im list [--unread] [--exclude-weakening] [--limit N] [--offset N] [--max-scrolls N] [--json|--envelope]` | 聊天页只读采集会话列表；优先读 virtual-list 的 `dataSources`，DOM 滚动兜底；默认 `limit=50`，用 `--offset`/`meta.nextOffset` 续采；`--exclude-weakening` 排除灰色历史未读并在边界停止；不打开会话 | 否 |
| `im next [--dry-run] [--json|--envelope]` | 打开第一条未读会话，读正文 + 右侧简历 | **是**（打开即已读） |
| `im open --name <姓名> \| --candidate-id <ID> \| --index N [--dry-run] [--json|--envelope]` | 指定会话打开（`--candidate-id` 优先（`im list` 的 candidateId，稳定不重名）；`--name` 先看当前屏，未命中按 virtual-list 索引直跳；同名用 `--candidate-id`/`--index` 消歧） | **是**（打开即已读） |
| `im detail --name <姓名> \| --candidate-id <ID> \| --index N [--max-chars N] [--json|--envelope]` | 打开会话后点开「查看详情」弹层并回读完整在线简历文本（`--candidate-id` 优先；不下载 PDF） | **是**（打开会话即已读） |
| `resume --out <path.pdf> [--name X \| --candidate-id ID \| --index N]` | 下载会话里的在线简历 PDF（`--name` 自动滚动查找；弹层内先点电话旁「查看详情」，再「存至本地」；收件投递候选人免费） | 否 |
| `text` / `shot` | 导出可见文字 / 截图 | 否 |
| `greet --index N --name <片段> [--confirm]` | 对第 N 张卡点「立即聊」 | **是**，默认 dry-run |
| `click --index N [--confirm]` | 打开简历详情并回读 | **是**，默认 dry-run |
| `detail --index N [--confirm] [--out f] [--name 片段] [--greet] [--save-resume] [--close]` | 打开搜索详情弹层并回读；`--confirm` 后可加 `--greet` 在详情内打招呼、`--save-resume --out <pdf>` 在详情内「存至本地」下载（不跳聊天页）；写动作必须带 `--name` | **是**，默认 dry-run |
| `detail --indices 0,2,5 --confirm` | 批量只读详情（逗号分隔的序号，逐个本地节流；单条失败继续） | **是**（打开详情） |
| `eval --expr <js> --confirm` | 页面内执行 JS（调试） | 可能 |
| `stop` | 关闭浏览器 | 否 |
| `version` / `capabilities` | 版本 / 静态能力清单（JSON，不连浏览器） | 否 |

### 搜索筛选参数（Vuex 直控 + 请求回显校验）

`search` 不再逐项点 DOM，而是直接改智联搜索页 Vuex `search/searchCondition` 后触发一次搜索，并读取 `/api/talent/search/list` 请求体逐项校验回显；回显不符直接报错且不返回快照。`--job` 省略即「不限职位」。

**计划原值参数**

- `--edu`：`大专及以上 | 本科及以上 | 硕士及以上 | 博士`（`博士` 用平台自定义学历 `['1']`）；`--edu-custom "大专-本科"` 支持平台自定义连续区间（顺序：初中→高中→中专/中技→大专→本科→硕士→MBA/EMBA→博士）。
- `--exp`：`无经验 | 在校/应届生 | 26年毕业 | 27年毕业 | 1-3年 | 3-5年 | 5-10年`，也支持 `3年及以上`、`3年以下`、`3-8年` 等自定义写法；`--exp-custom "3-8"` 兼容高级用法。
- `--age`：平台预设 `20-25 / 25-30 / 30-35 / 35-40 / 40以上` 会保留在 `effective.age` / `agePreset`；自定义写法如 `40岁及以下 / 40岁以上 / 20-35岁` 写入 `effective.ageCustom`；`--age-custom "25,35"` 兼容高级用法。
- `--active`：默认 `近3天`；接受 `不限 / 近1天 / 近3天 / 近1周 / 近1个月 / 近2个月 / 近6个月 / 近1年` 及 `30天内活跃 / 今日活跃` 等计划写法。
- `--school`：`统招 / 985 / 211 / 双一流 / 海外院校`，可逗号分隔多选。

**平台筛选参数**

- `--city`：平台**期望工作地**（三级级联，最多 10 项，可逗号多选，如 `"深圳,成都"`；支持省/市/区，如 `宝安区`；`不限` 或省略 = 清空期望工作地）。
- `--residence` 现居住地、`--hukou` 户口所在地（均最多 10 项，与 `--city` 共用平台地区树）。
- `--gender 男|女`；`--status "在职-正在找工作,在职-看看机会"`（最多 3 项）；`--salary 18K-30K`（支持 `1.8万-3万`、`1万-2万`，按平台离散档位精确匹配，不匹配会报错列出档位）。
  - 平台求职状态筛选是 4 个分组：`在职-正在找工作(1)` 覆盖 在职/在校-正在找工作，`离职-正在找工作(2)` 覆盖 离职/离校-正在找工作，`在职-看看机会(4)` 覆盖 在职/在校-看看机会，`在职-暂不找工作(3)` 覆盖 在职/在校-暂不找工作。
  - 卡片 `careerStatus` 保留平台原始文案；同时输出 `careerStatusGroup` / `careerStatusGroupValue` 表示所属筛选分组，`meta.effective.statusScope` 列出所选分组的覆盖范围。
- `--job-type 硬件工程师`（期望职位，最多 3 项，支持 `父类 > 子类` 消歧；`电子/硬件开发` 这类分类名映射到其「全部」）；`--current-job-type` 从事职位。
- `--industry 电子/通信/半导体`（期望行业，最多 3 项）；`--current-industry` 从事行业。
- `--language "英语:CET6,德语"` 语言能力（`语言[:证书]`，证书可省略/用 `+` 选多个；证书省略表示无证书要求）。
- `--resume-level 金领人才|校园人才`、`--avatar 有照片|无照片`、`--resume-language 中文简历|英文简历`、`--job-hopping "5年内工作经历<3"|"最近一份工作在职时长>1年"`。
- 结果栏：`--hide-communicated`（未聊过）、`--hide-viewed`（未看过）、`--recent-work-related`（近一段工作相关）、`--no-phone`（未获取号码，平台状态 `filteringDownloaded`）、`--other-chatted "30天全部同事未沟通|90天全部同事未沟通|30天当前职位同事未沟通|90天当前职位同事未沟通"`（当前职位类需要同时指定 `--job`）、`--sort 综合排序|活跃优先|匹配优先|距离优先`。
- 高级搜索：`--job-kw 硬件 --org-kw 鼎阳 --school-kw 电子 --major-kw 电子信息`。
- 分页：`--page N`、`--page-size 20|50`、`--pages N`（跨页采集，按 `candidateId/candidateKey` 去重；跨页合并后的 `index` 不能直接用于 `click/greet`，需在当前页重新 `scan`）。

`search` 的 meta 会返回 `pageNo/pageSize/total/foundTotal/platformTotal/totalPages/hasMore/pagesFetched/stopReason`，并在 `diagnostics.requestEcho` 保留实际请求体用于核对。无法识别或平台没有的选项会报错并列出可选值，不猜近似。

弹窗树筛选（`--city/--residence/--hukou/--job-type/--current-job-type/--industry/--current-industry`）会先自动关闭 `novice-guide-popper` 新手引导；若 CDP 点击未弹出 `.s-dialog`（例如后台标签页 `visibilityState=hidden` 时输入事件未送达），会自动回退为对命中元素派发页面 JS 鼠标事件并重试。仍失败时报错会附带 `visibilityState / focus / guide / dialogs / 命中元素` 等诊断信息。

`search` 的页面搜索/翻页等待默认 30s 上限；若遇到 `CDP Runtime.evaluate 超时` 或页面内等待超时，会自动重新加载搜索页并重试一次（成功后 `diagnostics.timeoutRecovery` 记录恢复信息），错误信息会带阶段名（如 `search:applyVueState`）和表达式摘要。

## 输出与稳定 ID

- `--json`：原始 data（兼容旧脚本）
- `--envelope`：统一外壳 `{schemaVersion, ok, channel, action, data, meta, error}`，支持 `scan/search/next/im`
- 稳定 ID：`scan` / `im status` / `im list` 每项附带 `candidateId`、`candidateKey`、`idQuality`、`idSource`
  - `candidateId` 来自卡片 DOM 的 `data-*`、链接参数，或页面 Vue 数据里的 `resumeNumber/resumeId/userId/sessionId`（实测推荐卡片和聊天行都返回 `vue:resumeNumber`）
  - 取不到时 `idQuality=weak`，`candidateKey` 是姓名/岗位/公司弱去重键，**不能当稳定主键**
- 退出码：0 成功 / 1 业务失败 / 2 参数或环境 / 3 登录或验证 / 4 风控或受限 / 5 额度或付费 / 6 选择器或页面 / 7 结果未确认

### 详情读取与本地节流

- `search` / `next`（含 `--pages` 逐页）与 `detail` / `click`（真正打开详情时）共用本地节流：每次操作之间随机间隔 20–35 秒（不够就等待）；不设小时/日上限。状态文件 `~/.zhaopin-cli/pace.json`（可用 `ZHAOPIN_PACE_DIR` 覆盖目录）。
- 批量只读详情：`zhaopin detail --indices 0,2,5 --confirm`（逗号分隔，来自同一次 `scan` 的 `#` 列，按序去重）。不能与 `--greet` / `--save-resume` / `--out` / `--close` / `--name` 同时使用；每个序号逐个节流，单条失败继续，风控/登录失效立即停止；输出 `{results:[{ok,index,…}|{ok:false,index,error}],stopped?}`。

## 输出位置

- 未传 `--out` 时，截图/扫描产物落在**当前目录**。
- 建议显式给 `--out`，例如 `--out runtime/tmp/zhaopin-scan.json`。

## 安全约定

- 写动作默认 dry-run，必须 `--confirm`。
- 一次只点一个人。
- 只通过真实浏览器页面操作（DOM / Vuex 状态），不猜业务接口；平台改版先用 `doctor` / `scan` 定位。
- `search` 从完整默认状态构造条件（不再依赖页面残留的期望工作地/旧筛选），通过 Vuex 直接写入并校验请求回显；不修改平台的保存搜索等写动作。
- 聊天页与 51job 一样**打开即已读**（实测角标 1 → 0）；`im` 只做逐条，不做全量打开。
- `im list` 会在 CLI 内部优先读取聊天列表 virtual-list 的 `dataSources`（拿到完整会话后不再依赖滚动时机），拿不到时再用 DOM 滚动兜底并轮询等待渲染稳定；结果按 `candidateId/candidateKey` 去重，不会把整页文本倒给调用方；适合按 `--limit` 分批读取未读，截断时用 `meta.nextOffset` 配合 `--offset` 续采；`--unread` 会启用页面上的「未读」筛选并保留，后续可直接用 `im next` 处理；`--exclude-weakening` 排除了灰色历史未读；不打开会话、不改平台数据。
- `im list` 的 `meta` 除了 `rows/unreadRows/unreadTotal/activeUnreadRows/weakeningRows` 外，还返回 `source`（`vue`/`dom`）、`complete`、`stopReason`、`expectedTotal`（页面「N位人才等待您的回复」）、`virtualTotal`、`offset`、`nextOffset`、`hasMore`。`stopReason` 取值：`end`（列表到底）、`limit`（达到 `--limit`）、`max-scrolls`、`weakening-boundary`、`incomplete`（`dataSources` 仍有更多但未能加载，或 DOM 兜底时页面提示数量大于实际采集的活跃未读数）、`empty`。`complete=false` 或 `stopReason:"incomplete"` 时不能把结果当全量，应按 `nextOffset` 继续补采或报错。
- `im open` / `im detail` / `resume` 支持 `--candidate-id`（`im list` 返回的 `candidateId`，稳定不重名）；`--name` 时先看当前可见会话，未命中就读 virtual-list 的 `dataSources` 拿索引并 `scrollToIndex` 直跳（不再从头逐屏滚），仅当 dataSources 不可用/目标未加载时才回退从顶部滚动（上限 120 次）。行点击优先用页面内 DOM click，并在右侧会话标题未变化时回退坐标点击。
- `im detail` 在打开会话后点击右侧「查看详情」打开在线简历弹层并返回弹层全文（`--json` 字段 `text` / `aside` / `chat`），等价于过去手工用 `zhaopin eval` 循环点击；不会下载 PDF。下载仍用 `resume --out`，保存按钮优先 DOM click，失败才回退坐标点击。使用 `im open`/`im detail` 会打开会话并标记已读。
- 聊天页目前只读：不发消息、不发「要附件简历」（那是写动作）。
