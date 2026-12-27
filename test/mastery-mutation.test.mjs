// 第六轮 T1 · 掌握度规则变异测试（借鉴 Game-Anything 的 groundTruth 思路，见 docs/改造计划-6.md）。
// 正向用例（test/polish-mastery-rules.test.mjs 等）回答「给一份账本 → 结果应如此」；这组反向锁回答另一半：
// **把一条决定性规则从源码里去掉，重放结果必须跟着变**。哪条规则被改坏或删掉而这组测试还绿，
// 就说明规则已经名存实亡、却没有用例发现——这是「规则不是摆设」的最后防线。
// 做法：lib/mastery.mjs 是零依赖纯函数模块——读它的源码，做一次字符串替换（先断言片段确实存在，实现挪了位置就红），
// 把变异后的源码写进系统临时目录再动态 import；同一份最小账本在「真实模块」与「变异模块」上各重放一遍。
// 每条断言两件事：真实模块给出规则口径内的结果（夹具有效）；变异模块给出更宽松的不同结果（规则确实决定结果）。
// 变异只发生在临时目录的副本上，lib/mastery.mjs 一个字符不动；临时目录用完即删。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as real from "../lib/mastery.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = path.join(ROOT, "lib", "mastery.mjs");
// 证据时间一律用本地时区构造再转 ISO：规则里的「不同本地日期」跟着服务端所在机器的日历走（localDateKey），
// 这样夹具在任意时区的机器上都落在预期的本地日期上。
const at = (mo, d, h, mi) => new Date(2026, mo - 1, d, h, mi).toISOString();
// 重放的「现在」：所有计分证据都落在 12-27 上午，衰减因子≈1，分数与置信度只由证据本身决定。
const NOW = new Date(2026, 11, 27, 12, 0);

async function mutated(pairs) {
  let src = fs.readFileSync(SOURCE, "utf8");
  for (const [from, to] of pairs) {
    assert.ok(src.includes(from), "lib/mastery.mjs 里找不到要变异的片段（实现挪了位置时请同步本测试）：" + from);
    src = src.split(from).join(to);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-mut-"));
  try {
    fs.writeFileSync(path.join(dir, "mastery.mjs"), src, "utf8");
    return await import(pathToFileURL(path.join(dir, "mastery.mjs")).href);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const concept = (id = "c1") => ({ id, type: "concept", title: "测试概念" + id });
const misNode = (id = "m1", targets = ["c1"]) => ({ id, type: "misconception", title: "测试误解" + id, targets });
const ev = (over) => ({
  conceptId: "c1", status: "confirmed", sourceType: "guide_step", outcome: "correct", independence: "independent",
  createdAt: at(12, 27, 9, 0), ...over,
});
const run = (mod, nodes, evidence) => mod.deriveMastery(nodes, evidence, { now: NOW });

test("变异①：去掉「两次纠正至少隔 20 小时」，误解会提前解除——结果必须变", async () => {
  const nodes = [concept(), misNode()];
  const evidence = [
    ev({ conceptId: "m1", outcome: "triggered", createdAt: at(12, 20, 10, 0) }),
    ev({ conceptId: "m1", outcome: "resolved", createdAt: at(12, 25, 23, 30) }),
    ev({ conceptId: "m1", outcome: "resolved", createdAt: at(12, 26, 1, 0) }),   // 1.5 小时后、跨了本地日期
  ];
  assert.equal(run(real, nodes, evidence).states.m1.state, "misconception", "真实规则：只隔 1.5 小时的第二次不算，误解仍待修复");
  const mut = await mutated([["20 * 60 * 60 * 1000", "0"]]);
  const got = run(mut, nodes, evidence).states.m1;
  assert.equal(got.state, "secure", "间隔归零后：跨日期的两条纠正都算数，误解被解除——间隔条件决定结果");
  assert.equal(got.resolvedBy, "spaced_review");
});

test("变异②：去掉「不在同一个本地日期」，误解会提前解除——结果必须变", async () => {
  const nodes = [concept(), misNode()];
  const evidence = [
    ev({ conceptId: "m1", outcome: "triggered", createdAt: at(12, 20, 10, 0) }),
    ev({ conceptId: "m1", outcome: "resolved", createdAt: at(12, 25, 0, 30) }),
    ev({ conceptId: "m1", outcome: "resolved", createdAt: at(12, 25, 21, 30) }),  // 正好 21 小时、同一个本地日期
  ];
  assert.equal(run(real, nodes, evidence).states.m1.state, "misconception", "真实规则：同一天里的两次复习不算间隔纠正");
  const mut = await mutated([["t - last.t >= MISCONCEPTION_SPACING_MS && day !== last.day", "t - last.t >= MISCONCEPTION_SPACING_MS"]]);
  const got = run(mut, nodes, evidence).states.m1;
  assert.equal(got.state, "secure", "去掉日期条件后：只看时长的 21 小时也算数——日期条件决定结果");
});

test("变异③：去掉「自评不能单独达到基本掌握」，纯自评会直接达标——结果必须变", async () => {
  const nodes = [concept()];
  const evidence = Array.from({ length: 4 }, (_, i) => ev({
    sourceType: "review_self", independence: "self_report", createdAt: at(12, 27, 9, i),
  }));
  const baseline = run(real, nodes, evidence).states.c1;
  assert.equal(baseline.state, "emerging", "真实规则：分数与置信度够高，但没有引导课作答，停在「初步理解」");
  const mut = await mutated([["!hasPerformance", "false"]]);
  assert.equal(run(mut, nodes, evidence).states.c1.state, "secure", "去掉表现门槛后：纯自评堆到「基本掌握」——门槛决定结果");
});

test("变异④：去掉「可迁移要有广度」，单日单来源会变「可迁移」——结果必须变", async () => {
  const nodes = [concept()];
  const evidence = Array.from({ length: 3 }, (_, i) => ev({ createdAt: at(12, 27, 9, i) }));  // 同一天、全部引导课独立答对
  assert.equal(run(real, nodes, evidence).states.c1.state, "secure", "真实规则：分数 / 置信度 / 独立答对都够，但没有广度，只是「基本掌握」");
  const mut = await mutated([["const hasBreadth = evidenceDays.size >= 2 || independentSources.size >= 2;", "const hasBreadth = true;"]]);
  assert.equal(run(mut, nodes, evidence).states.c1.state, "transfer", "广度恒真后：同一天反复作答就「可迁移」——广度条件决定结果");
});

test("变异⑤：去掉「建议证据必须确认才计分」，待确认建议会直接计分——结果必须变", async () => {
  const nodes = [concept()];
  const evidence = Array.from({ length: 3 }, (_, i) => ev({ status: "suggested", createdAt: at(12, 27, 9, i) }));
  const baseline = run(real, nodes, evidence).states.c1;
  assert.equal(baseline.state, "insufficient", "真实规则：三条都是待确认建议，不计分，停在「证据不足」");
  assert.equal(baseline.pendingCount, 3, "建议留在待确认里，等学生确认");
  const mut = await mutated([['const confirmed = all.filter((e) => e.status === "confirmed");', "const confirmed = all;"]]);
  assert.equal(run(mut, nodes, evidence).states.c1.state, "secure", "建议直接计分后：没确认也「基本掌握」——确认门槛决定结果");
});

test("变异⑥：去掉「误解再触发后，旧纠正不能洗白」，再犯会被旧账解除——结果必须变", async () => {
  const nodes = [concept(), misNode()];
  const evidence = [
    ev({ conceptId: "m1", outcome: "triggered", createdAt: at(12, 18, 10, 0) }),
    ev({ conceptId: "m1", outcome: "resolved", createdAt: at(12, 20, 10, 0) }),
    ev({ conceptId: "m1", outcome: "resolved", createdAt: at(12, 22, 10, 0) }),  // 间隔 48 小时、跨日期：第一次误解已解除
    ev({ conceptId: "m1", outcome: "triggered", createdAt: at(12, 24, 10, 0) }), // 又犯了
  ];
  assert.equal(run(real, nodes, evidence).states.m1.state, "misconception", "真实规则：只看最近一次触发之后的纠正，再犯后仍待修复");
  const mut = await mutated([["evs.slice(lastTrigger + 1)", "evs"]]);
  const got = run(mut, nodes, evidence).states.m1;
  assert.equal(got.state, "secure", "看全部旧纠正后：再犯被上一轮的纠正洗白——「只看触发之后」决定结果");
});
