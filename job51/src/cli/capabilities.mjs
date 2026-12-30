/**
 * 静态能力清单：不读浏览器、不读登录态，供 agent/调用方判断边界。
 * 官方 51job-cli 的寻源与打招呼能力不在此重复声明，见 official 字段。
 */
export function buildCapabilities(version) {
  return {
    schemaVersion: 1,
    name: 'job51',
    version,
    role: 'extension',
    official: {
      package: '51job-cli',
      commands: ['login', 'search', 'greet', 'recommend', 'chat', 'send', 'positions', 'talent-detail', 'preview', 'doctor', 'shutdown'],
    },
    commands: {
      preflight: { write: false, browser: true, note: '端口 + 标签页' },
      search: { write: false, browser: true, note: '通过官方登录态直接操作人才搜索页：重置筛选/职位范围 → 写入本次筛选 → 触发搜索 → 从 Vue itemsForShow 读取完整一页（50 条）；page 1 与 page N 同一输出结构（含 platform/platformCandidateId/resumeId）；--pages N 顺序读 N 页（每页受本地节流 20–35s/次）；--edu/--exp/--age/--active/--school/--gender/--status 自动归一化，无法精确表达的区间跳过并提示本地硬筛；--position <岗位名|jobId> 配合关键词先按在招岗位设定职位范围（找不到报错并列出可选）；输出含 jobId/jobName' },
      'inbox count': { write: false, browser: true },
      'inbox status': { write: false, browser: true },
      'inbox list': { write: false, browser: true, note: '全部职位+全部分类下的全部会话行（含已读，优先读聊天页 Vue 会话列表）；--unread 只看未读聊天行；--max-rows 限制行数；不打开、不标已读' },
      'inbox next': { write: true, browser: true, note: '只打开未读聊天会话（跳过已读/平台推荐）；打开即已读；--dry-run 只看不点' },
      'inbox open': { write: true, browser: true, note: '在全部会话中按姓名/cid 打开（含已读）；打开即已读；--dry-run 只看不点' },
      'attach-chat': { write: false, browser: true, output: '--out' },
      'attach-detail': { write: false, browser: true, output: '--out' },
      inspect: { write: false, browser: true, note: '只读打开 51job 搜索详情页并回读在线简历文本；--resume-id 单人，--resume-ids-file 批量（逐份本地节流 20–35s/次；--out-dir 断点续跑）；不打招呼、不导出 PDF' },
      'detail-action': { write: true, browser: true, output: '--out', note: '在 51job 搜索详情页内完成打招呼 + PDF 导出：--greet 默认 dry-run，需 --confirm；以按钮变为「继续聊」/ischat=1 为成功；成功后同页 Page.printToPDF；不调用 openChat、不跳聊天页；未确认不导出、不自动重试' },
      'print-resume': { write: false, browser: true, output: '--out', note: '从 51job 搜索详情页 Page.printToPDF 导出（同「打印到本地」）；复用匹配详情页或开临时标签页；不跳聊天页、不需要先打开会话' },
      resume: { write: false, browser: true, output: '--out', note: '平台导出 PDF，需先打开会话；可能消耗查看额度' },
      'resume-text': { write: false, browser: true, note: '直接读取会话右侧「在线简历」DOM 文本；不导出、不落盘、不消耗导出额度；--cid 可自动打开会话' },
      invite: { write: true, browser: true, note: '默认 dry-run；--confirm 才点击' },
      version: { write: false, browser: false },
      capabilities: { write: false, browser: false },
    },
    conventions: {
      envelope: '--json 输出原始 data；文本输出默认给人读',
      dryRun: '写动作默认 dry-run，必须显式 --confirm',
      fileWrites: '只写 --out，不删除平台下载源文件',
    },
    exitCodes: { 0: '成功', 1: '业务失败', 2: '环境或参数', 3: '选择器失效' },
    browser: { mode: 'headful', drivenBy: 'official 51job-cli', note: '不提供无头模式' },
  };
}
