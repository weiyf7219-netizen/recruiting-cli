/**
 * 输出与退出码
 * 0 成功 / 1 业务失败 / 2 环境或参数 / 3 选择器失效
 */
export class ExitError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.name = 'ExitError';
    this.code = code;
  }
}

export const fail = (message, code = 1) => {
  throw new ExitError(message, code);
};

export function print(data, flags = {}, human = null) {
  if (flags.json) {
    process.stdout.write(JSON.stringify(data, null, 1) + '\n');
    return;
  }
  const lines = typeof human === 'function' ? human(data) : [JSON.stringify(data, null, 1)];
  process.stdout.write(lines.join('\n') + '\n');
}
