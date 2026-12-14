#!/usr/bin/env node
/**
 * zhaopin CLI 入口（2026-12-12 从 skills/recruit-zhaopin/scripts/zhaopin.mjs 抽出）
 *
 * 只做转发：参数、退出码、stdio 全部透传给 lib/zhaopin.mjs。
 * 原脚本零依赖、Node >= 22，import 即执行 main()。
 */
import '../lib/zhaopin.mjs';
