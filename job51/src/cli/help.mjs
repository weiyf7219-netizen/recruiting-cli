/**
 * 一屏 help。官方命令只列名字，参数让调用方跑 51job <cmd> --help。
 */
export const HELP = `job51 — 前程无忧「人才沟通」执行器（官方 51job-cli 的扩展）

用法
  job51 <命令> [参数] [--json]

搜索（转发官方 51job-cli，补页参数）
  search [关键词|--position 岗位] [官方筛选参数] [--page N]
                         默认第 1 页直接走官方；--page N 尝试翻到第 N 页（每页约 50 人）
                         --edu/--exp/--age/--active 接受计划写法并自动转平台枚举（如 30天内活跃→近1个月）；无精确档位时自动不传并提示本地硬筛

人才沟通（逐人闭环；打开会话即已读，不可逆）
  inbox count            未读 / 已读未回 / 会话行数
  inbox next             下一个人：行字段 + 正文（--dry-run 只看不点）
  inbox status           未读角标行/条数 + 已读未回 + 平台推荐行数
  inbox list             全量会话行（含 cid/name/job/badge/time/snippet）
                         --unread 只看未读聊天行；只读，不打开、不标已读
  inbox open --name X    指定姓名打开（--cid 消歧；--dry-run 只看不点）

取件
  attach-chat            下载沟通页附件简历（--out）
  attach-detail          下载详情页附件（--out）
  resume                 在线简历导出 PDF（--out）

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

官方命令直接用 51job（本包不重复实现）
  51job login | search | greet | recommend | chat | send
  51job positions | talent-detail | preview | doctor | shutdown
（搜索分页参数请用 job51 search ... --page N）
`;
