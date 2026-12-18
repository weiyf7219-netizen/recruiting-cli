import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZHAOPIN = path.join(ROOT, 'zhaopin', 'bin', 'zhaopin.mjs');

function runNode(args) {
  return spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
  });
}

test('zhaopin capabilities and help expose hide-communicated filter', () => {
  const cap = runNode([ZHAOPIN, 'capabilities']);
  assert.equal(cap.status, 0, cap.stderr);
  const parsed = JSON.parse(cap.stdout);
  assert.ok(parsed.commands.search.filters.includes('hide-communicated'));
  assert.match(parsed.commands.search.note, /未聊过/);

  const help = runNode([ZHAOPIN, '--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--hide-communicated/);
  assert.match(help.stdout, /未聊过/);
});
