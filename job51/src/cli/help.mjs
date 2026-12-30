/**
 * 一屏 help。官方命令只列名字，参数让调用方跑 51job <cmd> --help。
 */
export const HELP = `job51 — 前程无忧「人才沟通」执行器（官方 51job-cli 的扩展）

用法
  job51 <命令> [参数] [--json]

搜索（通过官方登录态直接操作人才搜索页，统一卡片输出）
  search "<关键词>" [--city 城市] [--residence 居住地] [--edu 学历] [--exp 经验] [--age 年龄]
                    [--active 活跃度] [--school 学校性质] [--gender 性别] [--status 求职状态]
                    [--industry 行业] [--func 职能] [--work-industry 行业] [--work-func 职能]
                    [--page N] [--pages N] [--position 岗位名|jobId] [--json]
                         固定按关键词搜索；每次调用先重置页面筛选与职位范围；每页返回完整 50 条
                         --position 先按在招岗位设定职位范围（需配合关键词；按岗位名或 jobId 匹配，找不到时报错并列出可选岗位）
                         page 1 与后续页输出同一结构（含 platform / platformCandidateId / resumeId /
                         education / work 等字段）
                         --edu/--exp/--age/--active/--school/--gender/--status 自动识别计划写法
                         --active 平台可选：近1周|近2周|近1个月|近2个月|近6个月|近1年|1年及以上（未传默认近1年）
                         --exp/--age 无精确档位时自动跳过并在 stderr 提示本地硬筛
                         --salary 页面为固定档位，不传给平台，提示本地硬筛
                         --pages N 一次顺序读取 N 页（每页受本地节流 20–35s/次），到达末页/空页自动停

人才沟通（逐人闭环；打开会话即已读，不可逆）
  inbox count            未读 / 已读未回 / 会话行数
  inbox next             下一个未读聊天：行字段 + 正文（跳过已读/平台推荐；--dry-run 只看不点）
  inbox status           未读角标行/条数 + 已读未回 + 平台推荐行数
  inbox list             全部会话行（全部职位 + 全部分类，含已读；含 cid/name/job/badge/time/snippet）
                         --unread 只看未读聊天行；--max-rows N 限制行数；只读，不打开、不标已读
  inbox open --name X    指定姓名打开（--cid 消歧；可在全部会话中打开，含已读；--dry-run 只看不点）

寻源详情页闭环（不跳聊天页）
  inspect --resume-id <ID> [--job-id <ID>] [--max-chars N] [--json]
  inspect --resume-ids-file <file> [--job-id <ID>] [--out-dir <dir>] [--max-chars N] [--json]
                         只读打开 51job 搜索详情页并回读在线简历文本（不打招呼、不导出 PDF）；
                         批量模式逐份节流，单条失败继续；--out-dir 写 <resumeId>.json，已有文件自动跳过；
                         打开详情页受本地节流（20–35s/次，不设小时/日上限）
  detail-action --resume-id <ID> [--job-id <岗位ID>] [--name <姓名片段>] [--greet] [--out <path.pdf>]
                [--confirm] [--close]
                         在 51job 搜索详情页内完成「打招呼 + 导出 PDF」；默认复用匹配详情页，
                         否则开临时详情页（结束后关闭）；不调用 openChat、不切聊天页。
                         --greet 默认 dry-run，必须 --confirm 才点击详情页「立即Hi聊」；
                         以按钮离开「立即Hi聊」变为「继续聊」/ ischat=1 为成功，未确认停止。
                         --out 在打招呼确认成功后用 Page.printToPDF 导出（同三点菜单「打印」）。

取件
  print-resume --out <path.pdf> [--resume-id <ID>] [--name <姓名片段>]
                         从 51job 搜索详情页导出 PDF（同页面三点菜单「打印」/打印到本地）；
                         当前已在匹配的 resume/detail 页则直接复用，否则开临时标签页导出后关闭；
                         不调用 openChat、不跳聊天页；寻源优先使用 detail-action
  attach-chat            下载沟通页附件简历（--out）
  attach-detail          下载详情页附件（--out）
  resume                 在线简历导出 PDF（--out，需先打开会话；--cid 可自动打开会话）
  resume-text [--cid X] [--name X] [--max-chars N]
                         直接读取会话右侧「在线简历」DOM 文本（不导出、不落盘、不消耗导出额度；
                         --cid 可自动打开会话；支持 柯贤军 ↔ 柯先生 匿名标题匹配）

出站
  invite                 单人邀投递，默认 dry-run（--confirm 才执行）

通用
  --json                 JSON 输出
  --max-chars N          正文截断字数，默认 1500
  --port N               CDP 端口（默认读 ~/.51job-cli/state.json）
  capabilities           输出静态能力清单（JSON，不连浏览器）
  version                输出版本

退出码
  0 成功 / 1 业务失败 / 2 环境或参数 / 3 选择器失效

环境
  先跑 51job login 打开官方浏览器并登录；本包通过 CDP 连接该浏览器，不直接调用 51job 可执行文件
  旧版 JOB51_51JOB_BIN 已不再读取；若 51job 不在 PATH，用完整路径运行官方 login 即可

官方命令直接用 51job（本包不重复实现）
  51job login | search | greet | recommend | chat | send
  51job positions | talent-detail | preview | doctor | shutdown
（搜索分页参数请用 job51 search ... --page N）
`;
