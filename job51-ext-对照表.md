# job51-ext 对照表：我们的 10 个脚本 vs 官方 51job-cli

- 对照对象：`51job-cli@0.1.2`（本机 `/c/Users/Administrator/Recruiting/tools/51job`，命令名 `51job`）
- 我们的脚本：`runtime/tools/51job-*.mjs` + `runtime/tools/51-eval.mjs`
- 官方 help 摘录时间：2026-12-12
- 结论：**0 个需要重写；8 个保留为扩展，1 个降为内部库，1 个可选退役**

---

## 一、总表

| # | 我们的脚本 | 核心能力 | 官方对应 | 官方 help 原文（关键句） | 判定 |
|---|---|---|---|---|---|
| 1 | `51job-chatlist.mjs` | 人才沟通列表：全部/未读/分岗位/已读未回；`read` 批量清未读 | `list`、`positions --candidates` | `list`：「读取工作台【投递箱】候选人列表（全部职位聚合流，不区分职位）」；`positions`：「加 --candidates <职位名> 拉取该职位候选人」 | **保留**（职责收窄） |
| 2 | `51job-chat-attach.mjs` | 沟通页「附件简历」下载为 PDF | `preview`、`talent-detail` | `preview`：「打开预览截图/OCR 存档到本地」；`talent-detail`：「提取结构化 JSON」 | **保留**（无 PDF 导出） |
| 3 | `51job-download-attach.mjs` | 详情页「附件个人信息」PDF | 无 | — | **保留** |
| 4 | `51job-save-online-resume.mjs` | 在线简历导出 PDF（平台「保存」） | `preview`（相近但输出不同） | `preview`：「默认只存本地图片；设置 51JOB_RESUME_OCR=1 才上传云端 OCR」 | **保留**（合并候选） |
| 5 | `51job-invite.mjs` | 聊天页「邀投递」单个 | `action` | `action`：「可操作为：resume / unsuitable / note / wechat / phone / interview」——**无邀投递** | **保留** |
| 6 | `51job-invite-batch.mjs` | 批量邀投递 + 5 条件 + 防重 | 无 | — | **保留** |
| 7 | `51job-noreply-sweep.mjs` | 「已读未回」全量枚举 | 无 | `list` 只有投递箱；无「已读未回」子 tab | **保留** |
| 8 | `51job-noreply-triage.mjs` | 「已读未回」对台账分六类 | 无 | — | **保留**（硬编码岗位待抽配置） |
| 9 | `51job-port.mjs` | CDP 端口解析（lib） | 官方内部自带 | — | **降为内部库**，不作命令 |
| 10 | `51-eval.mjs` | 任意 JS eval 调试 | `probe` | `probe`：「探查当前页面结构，输出选择器校准建议」——不是任意 eval | **可选退役** |

---

## 二、官方已经有的能力（直接复用，别重写）

命令来自 `51job --help`（0.1.2）：

| 官方命令 | 作用 | 是否还造轮子 |
|---|---|---|
| `login` / `wait-login` | 打开登录页 / 轮询等待 | 否 |
| `list [--unread] [--json]` | 投递箱列表（全职位聚合） | 否 |
| `chat [姓名] --index/--unread/--strict` | 打开会话 | 否 |
| `send` | 发文本 | 否 |
| `action resume/unsuitable/note/wechat/phone/interview` | 会话内动作 | 否 |
| `search`（13 维筛选） | 人才搜索 | 否 |
| `recommend` | 人才望远镜推荐池 | 否 |
| `greet`（`--dry-run`、点数/风控退出码） | Hi 聊打招呼 | 否 |
| `inspect` / `talent-detail` | 搜索池 / 投递来源详情（结构化 JSON） | 否 |
| `preview` | 在线简历预览截图 + OCR（opt-in） | 否 |
| `positions [--candidates][--source]` | 职位列表 / 按职位拉候选人 | 否（可替代 chatlist 的岗位维度） |
| `jd` / `probe` / `shutdown` / `clean` / `doctor` / `update` | 运维与调试 | 否 |

> 也就是说：**登录、浏览器、搜索、打招呼、详情读取，全都不用我们写。**

---

## 三、真正的缺口（job51-ext 只做这 5 类）

| 缺口 | 原因 | 对应我们的脚本 |
|---|---|---|
| ① 人才沟通入口（全部/未读/分岗位/已读未回） | 官方 `list` 只读投递箱 | 1、7 |
| ② 简历 PDF 取件 | 官方 `preview` 只截图+OCR，不给 PDF | 2、3、4 |
| ③ 邀投递 | 官方 `action` 没有这个动作 | 5、6 |
| ④ 存量对账 | 官方不碰台账 | 8 |
| ⑤ 工作区自检 | 官方 `doctor` 只看 Chrome/Node/数据目录，不看台账 | 新增 `doctor`（我们已有） |

---

## 四、job51-ext 命令设计

```json
{
  "name": "@<scope>/job51-ext",
  "bin": { "job51": "bin/job51.mjs" },
  "dependencies": { "51job-cli": "^0.1.2" }
}
```

| 子命令 | 底层 | 说明 |
|---|---|---|
| `job51 doctor` | 自有 | Node / 51job-cli / 登录态 / CDP / 台账 / 目录 |
| `job51 chatlist count\|list\|read\|filter` | 自有 CDP | 人才沟通维度；岗位维度可改调 `51job positions --candidates` |
| `job51 attach-chat` | 自有 CDP | 沟通页附件简历 → PDF |
| `job51 attach-detail` | 自有 CDP | 详情页附件信息 → PDF |
| `job51 resume-pdf` | 自有 CDP | 在线简历 → PDF（与 `preview` 并存，产出不同） |
| `job51 invite` / `invite-batch` | 自有 CDP | 邀投递，默认 dry-run |
| `job51 noreply-sweep` / `noreply-triage` | 自有 | 已读未回枚举 / 对账 |

命名原则：**`job51` 只放官方没有的**；官方有的，skill 里直接写 `51job xxx`，不套一层。

---

## 五、两个待办

1. **`chatlist` 收窄**：岗位维度（`positions` / `--by-position`）已可由 `51job positions --candidates --source delivery|search` 覆盖，建议删掉自己那份，只保留「人才沟通」维度。
2. **`noreply-triage` 解耦**：`ROLE_MAP`（15 条）、`OUT_OF_SCOPE`、`MANUAL_HANDOFF`、`NOT_ON_PLATFORM`、`S16_CUTOFF` 全部抽到 `config.json`，否则这份扩展只适用于当前 18 个岗位。

---

## 六、未验证项

- 官方 `preview` 是否能稳定产出可用的 PDF（当前 help 只说截图/OCR）—— 未实测
- 官方 `positions --candidates --source search` 的滚动采集在风控下的实际成功率 —— 未实测
- `51job-cli` 后续版本若补上「邀投递」或「人才沟通」，本表需重核
