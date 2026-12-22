import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadVault } from "../lib/vault.mjs";
import {
  deriveMastery, buildReviewQueue, evaluateReflection,
} from "../lib/mastery.mjs";
import {
  readLedger, readProjected, appendEvidence, confirmEvidence, appendReviewEvidence,
} from "../lib/evidence.mjs";
import {
  syncNotebookEvidence, syncAllGuideNotebooksNow, scheduleGuideSync, drainGuideSync,
} from "../lib/guide-sync.mjs";

const VAULT = loadVault();
const NODES = VAULT.nodes;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-p0-"));

function ev(overrides = {}) {
  return {
    id: overrides.id || "ev_" + Math.random().toString(36).slice(2, 10),
    conceptId: "phy.grav.distance_inverse_square",
    sourceType: "guide_step",
    sourceRef: {},
    outcome: "correct",
    independence: "independent",
    strength: 1,
    confidence: 0.9,
    quote: "",
    status: "confirmed",
    verification: "auto",
    createdAt: "2026-12-20T08:00:00.000Z",
    ...overrides,
  };
}

function notebook(id, overrides = {}) {
  return {
    id,
    mode: "guide",
    guide: "gravity",
    lang: "zh",
    journey: {
      page: 4,
      record: [
        { selection: 1, visited: [0], attempts: [], passed: true, selected: "四分之一" },
        { selection: 1, visited: [0, 1], attempts: ["三分之一", "九分之一"], passed: true, selected: "九分之一" },
        { selection: 1, visited: [0, 1], attempts: ["不会，力一样大"], passed: true, selected: "不会，力一样大" },
        { selection: 1, visited: [0], attempts: ["F/2"], passed: true, selected: "F/2" },
      ],
      chat: [],
      answer: "两颗星质量都加倍，距离也加倍，质量乘积乘 4，距离平方乘 4，所以引力不变。",
      done: true,
    },
    ...overrides,
  };
}

test("append-only ledger: suggested is not counted, confirm counts, reject does not, duplicate decisions are rejected", () => {
  const dataDir = tmp();
  const opts = { dataDir };
  const pending = {
    dedupeKey: "local|gravity|reflection|test1",
    conceptId: "phy.grav.joint_change",
    sourceType: "reflection",
    sourceRef: { guide: "gravity", step: "reflection" },
    outcome: "correct",
    independence: "self_report",
    strength: 0.75,
    confidence: 0.5,
    quote: "答案",
    status: "suggested",
    verification: "pending",
    createdAt: "2026-12-20T08:00:00.000Z",
  };
  const res = appendEvidence([pending], opts);
  assert.equal(res.appended, 1);
  assert.equal(appendEvidence([pending], opts).appended, 0);
  let m = deriveMastery(NODES, readProjected(opts).items, { now: new Date("2026-12-20T09:00:00Z") });
  assert.equal(m.states["phy.grav.joint_change"].state, "insufficient");
  assert.equal(m.states["phy.grav.joint_change"].evidenceCount, 0);
  assert.equal(m.states["phy.grav.joint_change"].pendingCount, 1);

  const confirmed = confirmEvidence(res.events[0].id, { decision: "confirm", by: "learner" }, opts);
  assert.equal(confirmed.evidence.status, "confirmed");
  // 原始 evidence 事件没有被原地改写；账本里追加了一条 decision
  const raw = readLedger(opts);
  assert.equal(raw.find((e) => e.kind === "evidence").status, "suggested");
  assert.equal(raw.find((e) => e.kind === "decision").decision, "confirm");
  assert.throws(() => confirmEvidence(res.events[0].id, { decision: "reject", by: "learner" }, opts), (e) => e.status === 409);
  m = deriveMastery(NODES, readProjected(opts).items, { now: new Date("2026-12-20T09:00:00Z") });
  assert.equal(m.states["phy.grav.joint_change"].state, "insufficient"); // 单条 reflection 证据不足，且不能单独达到基本掌握
  assert.equal(m.states["phy.grav.joint_change"].evidenceCount, 1);

  // reject 路径
  const pending2 = { ...pending, dedupeKey: "local|gravity|reflection|test2", createdAt: "2026-12-21T08:00:00.000Z" };
  const r2 = appendEvidence([pending2], opts).events[0];
  confirmEvidence(r2.id, { decision: "reject", by: "teacher" }, opts);
  const items = readProjected(opts).items;
  assert.equal(items.find((e) => e.id === r2.id).status, "rejected");
  const m2 = deriveMastery(NODES, items, { now: new Date("2026-12-21T09:00:00Z") });
  assert.equal(m2.states["phy.grav.joint_change"].pendingCount, 0);
});

test("guide sync is idempotent across repeated calls and concurrent/queued syncs", async () => {
  const dataDir = tmp();
  const opts = { dataDir };
  const nb = notebook("nb-1");
  const a = syncNotebookEvidence(nb, opts);
  assert.ok(a.appended > 0);
  const b = syncNotebookEvidence(nb, opts);
  assert.equal(b.appended, 0);
  assert.equal(b.decisions, 0);

  // 写入 notebook 文件，模拟重启后/并发扫描
  fs.mkdirSync(path.join(dataDir, "notebooks"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "notebooks", "nb-1.json"), JSON.stringify(nb), "utf8");
  const [x, y] = await Promise.all([
    syncAllGuideNotebooksNow(opts),
    syncAllGuideNotebooksNow(opts),
  ]);
  assert.equal(x.appended + y.appended, 0);
  const projected = readProjected(opts).items;
  const perf = projected.filter((e) => e.conceptId === "phy.grav.distance_inverse_square" && e.sourceType === "guide_step");
  assert.equal(perf.length, 1);
  assert.equal(perf[0].outcome, "corrected");
  assert.equal(perf[0].independence, "after_feedback");
  assert.equal(perf[0].sourceRef.attemptIndex, 0);
  const trigger = projected.filter((e) => e.conceptId === "mis.phy.distance_linear");
  assert.equal(trigger.length, 1);
  assert.equal(trigger[0].outcome, "triggered");
  const reflection = projected.filter((e) => e.sourceType === "reflection");
  assert.equal(reflection.length, 1);
  assert.equal(reflection[0].status, "suggested");
  const exposure = projected.filter((e) => e.sourceType === "exposure" && e.conceptId === "phy.grav.distance_inverse_square");
  assert.equal(exposure.length, 2); // step 0 预测 + step 1 探索，各记一条 exposure，均不计分
});

test("scheduled sync queue drains before reads and does not duplicate evidence", async () => {
  const dataDir = tmp();
  const opts = { dataDir };
  const nb = notebook("nb-queue");
  scheduleGuideSync(nb, opts);
  scheduleGuideSync(nb, opts);
  await drainGuideSync();
  const n1 = readLedger(opts).filter((e) => e.kind === "evidence").length;
  assert.ok(n1 > 0);
  scheduleGuideSync(nb, opts);
  await drainGuideSync();
  const n2 = readLedger(opts).filter((e) => e.kind === "evidence").length;
  assert.equal(n1, n2);
});

test("mastery: one correct answer is emerging; pending does not count; confirming reflection can lift a concept with guide performance", () => {
  const now = new Date("2026-12-20T09:00:00Z");
  const one = deriveMastery(NODES, [ev({ createdAt: "2026-12-20T08:00:00.000Z" })], { now });
  assert.equal(one.states["phy.grav.distance_inverse_square"].state, "emerging");
  assert.ok(one.states["phy.grav.distance_inverse_square"].confidence < 0.45);

  const withPending = deriveMastery(NODES, [
    ev({ conceptId: "phy.grav.joint_change", createdAt: "2026-12-20T08:00:00.000Z", outcome: "correct" }),
    ev({ id: "ev_pending", conceptId: "phy.grav.joint_change", sourceType: "reflection", outcome: "correct", independence: "self_report", strength: 0.75, status: "suggested", createdAt: "2026-12-20T08:10:00.000Z" }),
  ], { now });
  assert.equal(withPending.states["phy.grav.joint_change"].state, "emerging");
  assert.equal(withPending.states["phy.grav.joint_change"].pendingCount, 1);
  assert.equal(withPending.states["phy.grav.joint_change"].evidenceCount, 1);

  const confirmed = deriveMastery(NODES, [
    ev({ conceptId: "phy.grav.joint_change", createdAt: "2026-12-20T08:00:00.000Z", outcome: "correct" }),
    ev({ id: "ev_pending", conceptId: "phy.grav.joint_change", sourceType: "reflection", outcome: "correct", independence: "self_report", strength: 0.75, status: "confirmed", createdAt: "2026-12-20T08:10:00.000Z" }),
  ], { now });
  assert.equal(confirmed.states["phy.grav.joint_change"].state, "secure");
});

test("self-review and teacher-confirm evidence cannot alone reach secure; guide performance plus support can", () => {
  const now = new Date("2026-12-20T09:00:00Z");
  const reviews = [0, 1, 2].map((i) => ev({
    id: "ev_r" + i, conceptId: "chem.mixture.density_layering", sourceType: "review_self", independence: "self_report",
    strength: 0.55, outcome: "correct", createdAt: `2026-12-20T0${i}:00:00.000Z`,
  }));
  const m1 = deriveMastery(NODES, reviews, { now });
  assert.equal(m1.states["chem.mixture.density_layering"].state, "emerging");

  const teachers = [0, 1].map((i) => ev({
    id: "ev_t" + i, conceptId: "chem.mixture.density_layering", sourceType: "teacher_confirm", independence: "teacher_review",
    strength: 0.65, outcome: "correct", createdAt: `2026-12-20T0${i}:00:00.000Z`,
  }));
  const m2 = deriveMastery(NODES, teachers, { now });
  assert.equal(m2.states["chem.mixture.density_layering"].state, "emerging");

  const mixed = deriveMastery(NODES, [
    ev({ id: "ev_g", conceptId: "chem.mixture.density_layering", createdAt: "2026-12-20T00:00:00.000Z" }),
    ...teachers,
  ], { now });
  assert.equal(mixed.states["chem.mixture.density_layering"].state, "secure");
});

test("misconception triggers, stays active after one resolution, resolves on two spaced days or teacher confirm", () => {
  const now = new Date("2026-12-22T09:00:00Z");
  const trigger = ev({ id: "ev_trig", conceptId: "mis.chem.stirred_oil_dissolved", outcome: "triggered", createdAt: "2026-12-20T08:00:00.000Z" });
  const res = (id, at, sourceType = "review_self") => ev({
    id, conceptId: "mis.chem.stirred_oil_dissolved", sourceType, outcome: "resolved",
    independence: sourceType === "teacher_confirm" ? "teacher_review" : "self_report",
    strength: sourceType === "teacher_confirm" ? 0.65 : 0.55, createdAt: at,
  });
  const one = deriveMastery(NODES, [trigger, res("ev_r1", "2026-12-20T10:00:00.000Z")], { now });
  assert.equal(one.states["mis.chem.stirred_oil_dissolved"].state, "misconception");
  assert.equal(one.states["mis.chem.stirred_oil_dissolved"].resolutionCount, 1);
  // 关联概念也被标为有误解待修复，并带出已纠正次数
  assert.equal(one.states["chem.solubility.dispersion_vs_dissolution"].state, "misconception");
  assert.equal(one.states["chem.solubility.dispersion_vs_dissolution"].resolutionCount, 1);

  const sameDay = deriveMastery(NODES, [trigger, res("ev_r1", "2026-12-20T10:00:00.000Z"), res("ev_r2", "2026-12-20T11:00:00.000Z")], { now });
  assert.equal(sameDay.states["mis.chem.stirred_oil_dissolved"].state, "misconception");
  assert.equal(sameDay.states["mis.chem.stirred_oil_dissolved"].resolutionCount, 1);

  const spaced = deriveMastery(NODES, [trigger, res("ev_r1", "2026-12-20T10:00:00.000Z"), res("ev_r2", "2026-12-21T10:00:00.000Z")], { now });
  assert.equal(spaced.states["mis.chem.stirred_oil_dissolved"].state, "secure");
  assert.equal(spaced.states["mis.chem.stirred_oil_dissolved"].resolvedBy, "spaced_review");
  assert.notEqual(spaced.states["chem.solubility.dispersion_vs_dissolution"].state, "misconception");

  const teacher = deriveMastery(NODES, [trigger, res("ev_t", "2026-12-20T10:00:00.000Z", "teacher_confirm")], { now });
  assert.equal(teacher.states["mis.chem.stirred_oil_dissolved"].state, "secure");
  assert.equal(teacher.states["mis.chem.stirred_oil_dissolved"].resolvedBy, "teacher");
});

test("cross-notebook retake is deduped per learner; changed reflection supersedes old pending suggestion", () => {
  const dataDir = tmp();
  const opts = { dataDir };
  const nb1 = notebook("nb-a");
  syncNotebookEvidence(nb1, opts);
  const count1 = readLedger(opts).filter((e) => e.kind === "evidence").length;
  const nb2 = notebook("nb-b", { journey: { ...nb1.journey, answer: "我觉得凯撒死了共和就恢复了，因为军队很厉害。" } });
  const r = syncNotebookEvidence(nb2, opts);
  assert.equal(r.appended, 1); // 只新增不同的最终解释
  assert.equal(r.decisions, 1); // 旧的 pending 被 supersede
  const items = readProjected(opts).items;
  const reflections = items.filter((e) => e.sourceType === "reflection");
  assert.equal(reflections.filter((e) => e.status === "suggested").length, 1);
  assert.equal(reflections.filter((e) => e.status === "superseded").length, 1);
  assert.equal(readLedger(opts).filter((e) => e.kind === "evidence").length, count1 + 1);
});

test("never-passed step records exposure + misconception only; later pass adds corrected performance with attemptIndex 0", () => {
  const dataDir = tmp();
  const opts = { dataDir };
  const nb = notebook("nb-fail", {
    journey: {
      page: 1, record: [
        { selection: 1, visited: [0], attempts: [], passed: true, selected: "四分之一" },
        { selection: 0, visited: [0], attempts: ["三分之一"], passed: false, selected: "三分之一" },
      ], chat: [], answer: "", done: false,
    },
  });
  syncNotebookEvidence(nb, opts);
  let items = readProjected(opts).items;
  assert.equal(items.filter((e) => e.sourceType === "guide_step" && e.conceptId === "phy.grav.distance_inverse_square").length, 0);
  assert.equal(items.filter((e) => e.outcome === "triggered").length, 1);
  assert.ok(items.some((e) => e.sourceType === "exposure" && e.conceptId === "phy.grav.distance_inverse_square"));

  nb.journey.record[1].attempts.push("九分之一");
  nb.journey.record[1].passed = true;
  nb.journey.record[1].selected = "九分之一";
  syncNotebookEvidence(nb, opts);
  items = readProjected(opts).items;
  const perf = items.filter((e) => e.sourceType === "guide_step" && e.conceptId === "phy.grav.distance_inverse_square");
  assert.equal(perf.length, 1);
  assert.equal(perf[0].outcome, "corrected");
  assert.equal(perf[0].sourceRef.attemptIndex, 0);
  assert.equal(items.filter((e) => e.outcome === "triggered").length, 1);
});

test("misconception resolutions before the latest trigger do not wash out a new trigger", () => {
  const now = new Date("2026-12-22T09:00:00Z");
  const res = (id, at) => ev({
    id, conceptId: "mis.chem.stirred_oil_dissolved", sourceType: "review_self", outcome: "resolved",
    independence: "self_report", strength: 0.55, createdAt: at,
  });
  const trigger = ev({ id: "ev_trig_late", conceptId: "mis.chem.stirred_oil_dissolved", outcome: "triggered", createdAt: "2026-12-20T08:00:00.000Z" });
  // 两次旧复习发生在最新触发之前，不应直接解除新误解
  const stale = deriveMastery(NODES, [res("ev_old1", "2026-12-18T08:00:00.000Z"), res("ev_old2", "2026-12-19T08:00:00.000Z"), trigger], { now });
  assert.equal(stale.states["mis.chem.stirred_oil_dissolved"].state, "misconception");
  assert.equal(stale.states["mis.chem.stirred_oil_dissolved"].resolutionCount, 0);
  // 触发之后两次不同日期才解除
  const fresh = deriveMastery(NODES, [
    res("ev_old1", "2026-12-18T08:00:00.000Z"), res("ev_old2", "2026-12-19T08:00:00.000Z"), trigger,
    res("ev_new1", "2026-12-21T08:00:00.000Z"), res("ev_new2", "2026-12-22T08:00:00.000Z"),
  ], { now });
  assert.equal(fresh.states["mis.chem.stirred_oil_dissolved"].state, "secure");
  assert.equal(fresh.states["mis.chem.stirred_oil_dissolved"].resolutionCount, 2);
});

test("English guide notebooks use localized choices and English reflection groups", () => {
  const dataDir = tmp();
  const opts = { dataDir };
  const nb = {
    id: "nb-en", mode: "guide", guide: "gravity", lang: "en",
    journey: {
      page: 4, done: true, chat: [],
      record: [
        { selection: 1, visited: [0], attempts: [], passed: true, selected: "A quarter" },
        { selection: 1, visited: [0, 1], attempts: ["One ninth"], passed: true, selected: "One ninth" },
        { selection: 1, visited: [0, 1], attempts: ["No, the forces are equal"], passed: true, selected: "No, the forces are equal" },
        { selection: 1, visited: [0], attempts: ["F/2"], passed: true, selected: "F/2" },
      ],
      answer: "Both masses double, so the mass product is 4 times. The distance doubles, so the squared distance is 4 times. 4/4 = 1, so the force is unchanged.",
    },
  };
  syncNotebookEvidence(nb, opts);
  const items = readProjected(opts).items;
  const perf = items.filter((e) => e.conceptId === "phy.grav.distance_inverse_square" && e.sourceType === "guide_step");
  assert.equal(perf.length, 1);
  assert.equal(perf[0].outcome, "correct"); // 英文首答正确不能被误记成 corrected
  assert.equal(perf[0].independence, "independent");
  assert.equal(perf[0].quote, "One ninth");
  assert.equal(perf[0].sourceRef.choiceIndex, 1);
  assert.equal(items.filter((e) => e.outcome === "triggered").length, 0);
  const reflection = items.find((e) => e.sourceType === "reflection");
  assert.equal(reflection.status, "suggested");
  assert.equal(reflection.outcome, "correct");
  assert.ok(reflection.suggestion.text.includes("force is unchanged"));

  const m = deriveMastery(NODES, items, { now: new Date("2026-12-22T09:00:00Z") });
  assert.equal(m.states["phy.grav.distance_inverse_square"].state, "emerging");
  assert.equal(m.states["phy.grav.distance_inverse_square"].activeMisconception, false);

  // 英文误解选项也要按同一下标映射：选 "One third" 应触发 mis.phy.distance_linear
  const dataDir2 = tmp();
  const nbWrong = {
    id: "nb-en-wrong", mode: "guide", guide: "gravity", lang: "en",
    journey: {
      page: 1, done: false, chat: [],
      record: [
        { selection: 1, visited: [0], attempts: [], passed: true, selected: "A quarter" },
        { selection: 1, visited: [0, 1], attempts: ["One third", "One ninth"], passed: true, selected: "One ninth" },
      ],
      answer: "",
    },
  };
  syncNotebookEvidence(nbWrong, { dataDir: dataDir2 });
  const wrongItems = readProjected({ dataDir: dataDir2 }).items;
  const wrongPerf = wrongItems.find((e) => e.conceptId === "phy.grav.distance_inverse_square" && e.sourceType === "guide_step");
  assert.equal(wrongPerf.outcome, "corrected");
  assert.equal(wrongPerf.independence, "after_feedback");
  assert.equal(wrongItems.filter((e) => e.conceptId === "mis.phy.distance_linear" && e.outcome === "triggered").length, 1);
});

test("reflection suggestion and review queue prioritize assignments, misconceptions, then due reviews", () => {
  const r1 = evaluateReflection("质量都加倍，距离也加倍，所以引力不变", { groups: [["质量"], ["距离"], ["不变"]], text: "参考" });
  assert.equal(r1.outcome, "correct");
  assert.equal(evaluateReflection("我觉得和距离有关", { groups: [["质量"], ["距离"], ["不变"]], text: "参考" }).outcome, "partial");
  assert.equal(evaluateReflection("不知道", { groups: [["质量"], ["距离"], ["不变"]], text: "参考" }).outcome, "incorrect");

  const now = new Date("2026-12-22T09:00:00Z");
  const evidence = [
    ev({ id: "ev1", conceptId: "mis.chem.stirred_oil_dissolved", outcome: "triggered", createdAt: "2026-12-20T08:00:00.000Z" }),
    ev({ id: "ev2", conceptId: "phy.grav.interaction_pair", createdAt: "2026-12-20T08:00:00.000Z" }),
  ];
  const m = deriveMastery(NODES, evidence, { now });
  const assignments = [{ id: "a1", title: "老师任务：解释分散≠溶解", conceptIds: ["chem.solubility.dispersion_vs_dissolution"], taskType: "explain", status: "assigned", dueAt: "2026-12-23T00:00:00.000Z" }];
  const q = buildReviewQueue(NODES, m.states, assignments, { now, limit: 10 });
  assert.equal(q.items[0].kind, "assignment");
  assert.equal(q.items[0].assignment.id, "a1");
  assert.ok(q.items.some((i) => i.kind === "recommendation" && i.nodeId === "mis.chem.stirred_oil_dissolved"));
  assert.ok(q.items.some((i) => i.kind === "recommendation" && i.nodeId === "phy.grav.interaction_pair"));
});

test("appendReviewEvidence records review_self and is idempotent per assignment", () => {
  const dataDir = tmp();
  const opts = { dataDir };
  const node = VAULT.byId.get("phy.grav.interaction_pair");
  const e1 = appendReviewEvidence({ node, assignmentId: "a1", prompt: "解释", response: "两边受力一样大", selfRating: "explain", now: new Date("2026-12-22T08:00:00Z") }, opts);
  const e2 = appendReviewEvidence({ node, assignmentId: "a1", prompt: "解释", response: "两边受力一样大", selfRating: "explain", now: new Date("2026-12-22T09:00:00Z") }, opts);
  assert.equal(e2, null);
  assert.equal(e1.sourceType, "review_self");
  assert.equal(e1.outcome, "correct");
  const m = deriveMastery(NODES, readProjected(opts).items, { now: new Date("2026-12-22T10:00:00Z") });
  assert.equal(m.states["phy.grav.interaction_pair"].state, "insufficient");
  assert.equal(m.states["phy.grav.interaction_pair"].evidenceCount, 1);
});
