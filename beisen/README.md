# beisen CLI

北森招聘云 RecruitV6 简历回传 CLI。**零依赖**，只需要 Node ≥ 22 和自己的北森开放平台凭据。

- 版本：0.1.0
- 依赖：Node ≥ 22（无 npm 依赖，不需要浏览器/登录态）
- 传输：北森开放平台 OpenAPI（`client_credentials` 取 token → `Apply/CreateApply`）
- 自建目录：`~/.beisen-cli/`（配置、token 缓存、本地推送记录、审计 outbox）

本包不含任何工作区内容：没有岗位名单、没有渠道 GUID、没有凭据、没有内部路径。岗位与渠道通过配置或平台接口查询。

## 第一次使用

```bash
mkdir -p ~/.beisen-cli
cp config.example.json ~/.beisen-cli/config.json
# 编辑 ~/.beisen-cli/config.json，只填 appKey / appSecret（其余按需）
node CLI/beisen/bin/beisen.mjs doctor
```

> **出口 IP 白名单**：北森开放平台通常只允许白名单内的公网 IP 调用。换机器/换网络后如遇 401/403，需要先在开放平台把新的出口 IP 加白。
> `doctor` 会显示服务端看到的出口 IP，便于核对。

## 配置

查找顺序：

1. `--config <path>`
2. 环境变量 `BEISEN_CONFIG`
3. `~/.beisen-cli/config.json`

凭据也可用环境变量覆盖：`BEISEN_APP_KEY` / `BEISEN_APP_SECRET` / `BEISEN_HOST`。

```json
{
  "envName": "prod",
  "host": "https://openapi.italent.cn",
  "appKey": "YOUR_APP_KEY",
  "appSecret": "YOUR_APP_SECRET",
  "jobs": { "岗位显示名": "岗位 jobId" },
  "jobCodes": { "岗位显示名": "岗位编码" },
  "channels": { "渠道显示名": "渠道 channelGuid" },
  "defaultChannelId": "",
  "history": "~/.beisen-cli/push-history.jsonl",
  "outbox": "~/.beisen-cli/outbox",
  "tokenCache": "~/.beisen-cli/token-cache.json",
  "pollTries": 36,
  "pollIntervalMs": 5000
}
```

- `jobs` / `jobCodes` / `channels` 都是**可选映射**：填了可直接用名称解析；不填则通过平台接口查询（部分租户的「职位全量列表」接口未开放，建议至少配置 `jobCodes`）。
- 相对路径相对于配置文件所在目录解析，支持 `~`。
- `--config` 指向的配置文件里含密钥，**不要提交到仓库或打进分享包**。

## 命令

| 命令 | 作用 | 写平台 |
|---|---|---|
| `doctor` | 自检：配置 / token / 只读接口 / 出口 IP。**只读**，不发送 `CreateApply` | 否 |
| `status [--online]` | 当前配置摘要；`--online` 额外验证 token（失败时退出码非零） | 否 |
| `jobs [--codes a,b] [--keyword 词]` | 查职位（默认查配置里的 jobCodes；否则查全量列表） | 否 |
| `channels [--name 渠道名]` | 查渠道列表 | 否 |
| `dedup ...` | 按姓名/岗位/手机号/文件/平台 ID 查本地推送记录 | 否 |
| `push ...` | 单条回传简历；**默认 dry-run，`--confirm` 才写入** | **是** |
| `batch --manifest <csv\|jsonl>` | 批量回传；**默认 dry-run，`--confirm` 才写入，且必须同时传 `--limit 1-20`** | **是** |
| `poll --sync-id <id>` | 轮询投递入库结果（部分租户未开放） | 否 |
| `verify --today \| --apply-id <id>` | 按 applyId 核对投递状态（部分租户未开放） | 否 |
| `history [--today]` | 查看本地推送记录 | 否 |
| `version` / `capabilities` | 版本 / 静态能力清单（JSON，不联网） | 否 |

写动作默认 dry-run：`push` / `batch` 不带 `--confirm` 只生成 payload 与本地审计文件；同时传 `--dry-run` 和 `--confirm` 仍按 dry-run。

## 单条推送

```bash
# 先 dry-run 看解析出的岗位/渠道与文件名
node CLI/beisen/bin/beisen.mjs push \
  --name "张三" --file "C:/resumes/张三.pdf" \
  --job "示例岗位" --channel "示例渠道" \
  --platform-id "平台候选人ID" --dry-run

# 确认无误后真正推送
node CLI/beisen/bin/beisen.mjs push \
  --name "张三" --file "C:/resumes/张三.pdf" \
  --job "示例岗位" --channel "示例渠道" \
  --platform-id "平台候选人ID" --confirm --no-poll
```

参数：

- `--job`：配置里的岗位名 / jobId / jobCode（纯数字编码）；未配置时会走接口解析
- `--channel`：配置里的渠道名或 channelGuid；不传则用 `defaultChannelId`
- `--platform-id`：平台候选人稳定 ID；不传则用文件 SHA256 作幂等键（**仅本地幂等/查重，不作为 API 字段发送**）
- `--kind placeholder`：主动触达占位件，**必须带 `--platform-id`**；文件名会自动加 `【触达】` 前缀
- `--has-contact`：本地标记简历有手机号/邮箱（**不作为 API 字段发送；服务端是否查重以接口为准**）
- `--phone`：本地查重用手机号（不作为 API 字段发送）
- `--no-poll`：不轮询入库结果（轮询接口未开放时使用）
- `--no-upgrade`：占位件已存在时禁止自动补推真简历（默认允许升级一次）
- `--force`：忽略本地幂等/查重
- `--with-person-profile`：额外发送 `personProfile.Name`（默认不发送，由服务端从文件解析）

支持文件：`png` / `jpg` / `jpeg` / `pdf` / `doc` / `docx`，单文件 ≤ 10MB。

## 批量

清单支持 CSV 或 JSONL：

```csv
name,file,job,channel,platform_id,has_contact,kind
张三,C:/resumes/张三.pdf,示例岗位,示例渠道,p-001,true,resume
李四,C:/resumes/李四.png,示例岗位,示例渠道,p-002,false,placeholder
```

```bash
node CLI/beisen/bin/beisen.mjs batch --manifest manifest.csv --dry-run --limit 3
node CLI/beisen/bin/beisen.mjs batch --manifest manifest.csv --interval 2000 --no-poll --confirm --limit 5
```

```jsonl
{"name":"张三","file":"C:/resumes/张三.pdf","job":"示例岗位","channel":"示例渠道","platform_id":"p-001","has_contact":true,"kind":"resume"}
```

批量输出逐条状态（`DRY` / `OK` / `FAIL` / `SKIP` / `ERROR`）和汇总；存在 `fail`/`error` 时退出码为 1。

- 真实推送（`--confirm`）**必须**同时给 `--limit N`，且单次上限 20；dry-run 可省略 `--limit`。
- `--json` 只输出单个汇总 JSON（不混逐条文字）。
- 批量中遇到鉴权失败（退出码 3）或白名单/风控受限（退出码 4）会立即停止后续推送。

> 本地 `push-history.jsonl` 只用于本机幂等/查重，不是团队事实源。多人协作时请由 skill/工作区台账记录 `syncId` / `applyId`，推送前先查台账；如果 `CreateApply` 网络超时，不要直接重推，先到北森或通过 `poll` 核实。

## 本地文件

- `~/.beisen-cli/token-cache.json`：token 缓存（权限 600）
- `~/.beisen-cli/push-history.jsonl`：每次成功推送的记录，用于幂等与 `dedup`
- `~/.beisen-cli/outbox/*.json`：每次推送前生成的审计文件（base64 内容已脱敏为长度）
- `~/.beisen-cli/pending-attach.jsonl`：占位件挡住真简历且 `--no-upgrade` 时的待人工补附件清单

这些文件只保存在本机；包本身不含任何真实数据。

## 输出与退出码

- `push` / `status` 始终输出单个 JSON；`push` 的 skip/blocked 结果也是纯 JSON，不会混入 `SKIP` 文本行
- `jobs` / `channels` / `dedup` / `verify` / `history` / `batch` 支持 `--json`
- 退出码：`0` 成功 / `1` 业务失败 / `2` 环境或参数 / `3` 鉴权失败 / `4` 受限（如出口 IP 未放行）
- `status --online` 鉴权失败时会返回非零退出码
- `history --today` / `verify --today` 默认按 `Asia/Shanghai` 计算日期，可用环境变量 `BEISEN_TZ` 覆盖
- 失败记录（`importStatus=3`）不参与查重，可直接重推；成功记录默认拒绝重复推送，`--on-duplicate error` 在任何重复分支都会非零退出

## 写链路验证

- `doctor` 只读，不再发送 `CreateApply` 空请求。
- 需要验证写权限时，请用**测试岗位 + 测试简历**执行：
  ```bash
  beisen push --name 测试 --file test.pdf --job 测试岗位 --channel 测试渠道 --dry-run
  beisen push --name 测试 --file test.pdf --job 测试岗位 --channel 测试渠道 --confirm --no-poll
  ```
- 确认 `CreateApply` 字段约定后再把 `--has-contact` / `--platform-id` 等扩展为 API 字段；当前它们只用于本地逻辑。

## 安全约定

- 写动作默认 dry-run，必须显式 `--confirm`；`batch --confirm` 还必须显式 `--limit 1-20`。
- 不把 `appKey` / `appSecret` 写进源码、README、示例配置或分享包。
- 分享时只压 `CLI/beisen/` 目录（不含 `~/.beisen-cli/`），同事自行填凭据并确认出口 IP 已加白。
- 图片简历由北森做 OCR 识别姓名；如姓名为打码名，查重只能依赖手机号/文件 hash/平台 ID。
