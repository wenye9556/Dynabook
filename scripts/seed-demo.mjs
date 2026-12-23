#!/usr/bin/env node
// 生成可验收的本地演示数据：三本学完的引导课笔记本与三科证据、一条复习证据、两条个人笔记、一条待审核提案。
// 核心逻辑在 lib/demo-seed.mjs（与 /api/demo/seed、/api/demo/enter 共用）；这里只负责调用和打印结果。
// 不删除既有数据；重复运行是幂等的。
import { seedDemo } from "../lib/demo-seed.mjs";

const r = seedDemo();
const counts = Object.entries(r.summary.byState).map(([k, v]) => `${k}:${v}`).join(" ");
console.log(`演示数据已就绪：新增证据 ${r.appended} 条；状态 ${counts}`);
console.log(`概念：已探索 ${r.summary.concepts.explored}/${r.summary.concepts.total}，基本掌握及以上 ${r.summary.concepts.mastered}，需修复误解 ${r.summary.concepts.needsRepair}，待确认建议 ${r.summary.concepts.pendingCount}`);
console.log(`个人笔记 ${r.totals.notes} 条；待审核提案 ${r.totals.pendingProposals} 条`);
console.log(`引导课笔记本：本次新建 ${r.counts.notebooks} 本（seed-gravity / seed-chemistry / seed-history，已有则跳过）`);
