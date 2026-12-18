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
      search: { write: false, browser: true, note: '转发官方 51job search；--page N 读取指定页（默认 1 保持官方原样）；页面状态不可用时回退官方 --all 切片；--edu/--exp/--age/--active 自动归一化计划写法，无法精确表达的区间跳过并提示本地硬筛' },
      'inbox count': { write: false, browser: true },
      'inbox status': { write: false, browser: true },
      'inbox list': { write: false, browser: true, note: '全量会话行；--unread 只看未读聊天行；不打开、不标已读' },
      'inbox next': { write: true, browser: true, note: '打开会话即已读；--dry-run 只看不点' },
      'inbox open': { write: true, browser: true, note: '打开会话即已读；--dry-run 只看不点' },
      'attach-chat': { write: false, browser: true, output: '--out' },
      'attach-detail': { write: false, browser: true, output: '--out' },
      resume: { write: false, browser: true, output: '--out', note: '平台导出 PDF，可能消耗查看额度' },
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
