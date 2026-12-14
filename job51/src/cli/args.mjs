/**
 * 参数解析：只做形状，不注入任何业务默认值
 *   --json            → flags.json = true
 *   --max-chars 1500  → flags['max-chars'] = '1500'
 *   inbox next        → { cmd:'inbox', sub:'next', rest:[] }
 */
export function parse(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = true;
      else { flags[key] = next; i++; }
    } else if (a === '-h') {
      flags.help = true;
    } else if (a === '-v') {
      flags.version = true;
    } else {
      pos.push(a);
    }
  }
  return { cmd: pos[0] || null, sub: pos[1] || null, rest: pos.slice(2), flags };
}
