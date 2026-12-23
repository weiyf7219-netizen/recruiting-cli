import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  zhaopinPageDismissNoviceGuide,
  zhaopinPageJsClickAtPoint,
} from '../zhaopin/lib/search-vue.mjs';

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

test('zhaopinPageJsClickAtPoint dispatches mouse sequence to elementFromPoint target', () => {
  const events = [];
  const target = {
    tagName: 'SPAN',
    className: 'keyword-panel-city__label-text',
    dispatchEvent: (ev) => {
      events.push(ev);
      return true;
    },
  };
  const prevDoc = globalThis.document;
  const prevMouse = globalThis.MouseEvent;
  const prevWindow = globalThis.window;
  globalThis.document = { elementFromPoint: (x, y) => (x === 401 && y === 47 ? target : null) };
  globalThis.window = {};
  globalThis.MouseEvent = class {
    constructor(type, opts) {
      this.type = type;
      this.opts = opts;
    }
  };
  try {
    const res = zhaopinPageJsClickAtPoint({ x: 401, y: 47 });
    assert.equal(res.ok, true);
    assert.equal(res.tag, 'SPAN');
    assert.equal(res.className, 'keyword-panel-city__label-text');
    assert.deepEqual(events.map((e) => e.type), ['mousedown', 'mouseup', 'click']);
    assert.equal(events[0].opts.bubbles, true);
    assert.equal(events[0].opts.cancelable, true);
    assert.equal(events[0].opts.button, 0);
    assert.equal(events[0].opts.buttons, 1);
    assert.equal(events[1].opts.buttons, 0);
    assert.equal(zhaopinPageJsClickAtPoint({ x: 1, y: 1 }).ok, false);
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevMouse === undefined) delete globalThis.MouseEvent; else globalThis.MouseEvent = prevMouse;
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
  }
});

test('zhaopinPageDismissNoviceGuide clicks 全部跳过 when guide is visible', () => {
  let clicked = false;
  const skip = {
    innerText: '全部跳过',
    children: [],
    getBoundingClientRect: () => ({ width: 60, height: 20 }),
    click: () => { clicked = true; },
  };
  const popper = {
    innerText: '提示 全部跳过',
    getBoundingClientRect: () => ({ width: 240, height: 80 }),
    querySelectorAll: () => [skip],
  };
  const prevDoc = globalThis.document;
  globalThis.document = { querySelectorAll: (sel) => (sel === '.novice-guide-popper' ? [popper] : []) };
  try {
    const res = zhaopinPageDismissNoviceGuide();
    assert.equal(res.found, true);
    assert.equal(res.clicked, true);
    assert.equal(clicked, true);
    globalThis.document = { querySelectorAll: () => [] };
    assert.deepEqual(zhaopinPageDismissNoviceGuide(), { found: false, clicked: false });
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
  }
});
