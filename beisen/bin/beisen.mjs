#!/usr/bin/env node
/**
 * beisen CLI 入口。
 * 参数、退出码、stdio 全部交给 src/main.mjs。
 */
import { main } from '../src/main.mjs';

await main(process.argv.slice(2));
