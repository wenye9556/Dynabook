// 掌握度与证据规则打磨（2026-12-25 主人拍板，出处 tmp/polish/DECISIONS.md 第 1、2 节）。
// 掌握度是靠重放账本推导的纯函数：每条规则改动都带一段「旧账本重放」——按旧口径写下的证据原样重放，结果必须确定，
// 且符合新口径的预期。规则本身不起服务就能验证；两个新接口（老师确认、课堂自评）另有起服务的端到端用例
//（临时数据目录 + vault 副本 + 随机端口，不碰 5178、真实 data/ 与 vault/）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadVault } from "../lib/vault.mjs";
import { deriveMastery, buildReviewQueue } from "../lib/mastery.mjs";
import {
  readLedger, readProjected, appendEvidence, appendDecision, appendReviewEvidence, SOURCE_TYPES,
  isDontKnowResponse, reviewAttemptCompletes,
} from "../lib/evidence.mjs";
import { importAssignmentPack, recordReview, listAssignments } from "../lib/assignments.mjs";
import { exportReportData } from "../lib/report.mjs";
import { validateReportPackage, EVIDENCE_SOURCES, SCHEMA_ASSIGNMENT_PACK } from "../public/p0-validate.js";
import { getNodeDetailData, confirmMisconceptionFixed, recordClassroomSelf } from "../lib/service.mjs";
import { collectSummary } from "../lib/agent-diagnose.mjs";
import { mockDiagnose } from "../lib/mock.mjs";

// 「不同日期」按服务端所在机器的本地日期算（DECISIONS ①）。这里把时区固定成北京时间：
// 一来复现拍板时举的例子（早上 7:30 与 8:30），二来不管测试在哪台机器上跑，结果都一样。
process.env.TZ = "Asia/Shanghai";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VAULT = loadVault();            // 只读：规则测试对着真实知识库的节点算，不写 vault
const NODES = VAULT.nodes;
const C = "phy.grav.distance_inverse_square";
const MIS = "mis.phy.distance_linear";            // targets 里有 C 的误解
const OTHER = "chem.mixture.density_layering";
const NODE_A = "chem.solubility.dispersion_vs_dissolution";

// 本地日期单独算一遍（指定北京时区），不借用被测代码里的函数
const DAY_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const localDay = (iso) => DAY_FMT.format(new Date(iso));
const utcDay = (iso) => new Date(iso).toISOString().slice(0, 10);

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
// 临时数据目录 + vault 副本（concepts 与 _meta；不带 _staging）
function sandbox(t) {
  const dataDir = tmp("dynabook-polish-rules-data-");
  const vaultDir = tmp("dynabook-polish-rules-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  t.after(() => { for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } });
  return { dataDir, vaultDir };
}

let seq = 0;
const ev = (o) => ({
  id: "ev_" + (++seq), conceptId: C, sourceType: "guide_step", sourceRef: {}, outcome: "correct",
  independence: "independent", strength: 1, confidence: 0.9, quote: "", status: "confirmed",
  verification: "auto", createdAt: "2026-12-20T02:00:00.000Z", ...o,
});
const trig = (at) => ev({ conceptId: MIS, outcome: "triggered", createdAt: at });
// 误解节点上的一条纠正证据；老师确认那一种按现有测试里的写法（teacher_review / 0.65）
const fixed = (at, sourceType = "review_self") => ev({
  conceptId: MIS, sourceType, outcome: "resolved",
  independence: sourceType === "teacher_confirm" ? "teacher_review" : "self_report",
  strength: sourceType === "teacher_confirm" ? 0.65 : 0.55, createdAt: at,
});
const selfReview = (conceptId, at, outcome = "correct", extra = {}) => ev({
  conceptId, sourceType: "review_self", outcome, independence: "self_report", strength: 0.55, createdAt: at, ...extra,
});
const at = (m, id) => m.states[id];

// ======================================================================
// ① 误解纠正的间隔口径（DECISIONS ①）：两次纠正至少相隔 20 小时，且不在同一个本地日期
// ======================================================================

test("① 北京时间同一天早上 7:30 与 8:30 的两次纠正不算两次（旧账本重放：原先按「两个 UTC 日期」会解除）", () => {
  const now = new Date("2026-12-24T04:00:00Z");
  const ledger = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-23T23:30:00Z"), fixed("2026-12-24T00:30:00Z")];
  assert.equal(localDay(ledger[1].createdAt), "2026-12-24");
  assert.equal(localDay(ledger[2].createdAt), "2026-12-24");                       // 同一个本地日期
  assert.notEqual(utcDay(ledger[1].createdAt), utcDay(ledger[2].createdAt));       // 却是两个 UTC 日期——旧口径据此解除
  const m = deriveMastery(NODES, ledger, { now });
  assert.equal(at(m, MIS).state, "misconception");
  assert.equal(at(m, MIS).resolutionCount, 1);
  assert.equal(at(m, MIS).resolvedBy, null);
  assert.equal(at(m, C).state, "misconception");                                  // 关联概念仍标为有误解待修复
  assert.deepEqual(deriveMastery(NODES, ledger, { now }), m);                     // 重放结果确定
});

test("① 前一夜 23:00 到当天早上 8:00（相隔 9 小时）不算两次；相隔 19 小时也不算", () => {
  const now = new Date("2026-12-26T04:00:00Z");
  const night = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-24T15:00:00Z"), fixed("2026-12-25T00:00:00Z")];
  assert.equal(localDay(night[1].createdAt), "2026-12-24");
  assert.equal(localDay(night[2].createdAt), "2026-12-25");
  let s = at(deriveMastery(NODES, night, { now }), MIS);
  assert.equal(s.state, "misconception");
  assert.equal(s.resolutionCount, 1);

  // 北京 12-24 09:00 → 12-25 04:00：跨了日期，但只隔 19 小时
  const nineteen = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-24T01:00:00Z"), fixed("2026-12-24T20:00:00Z")];
  assert.equal((new Date(nineteen[2].createdAt) - new Date(nineteen[1].createdAt)) / 3600000, 19);
  s = at(deriveMastery(NODES, nineteen, { now }), MIS);
  assert.equal(s.state, "misconception");
  assert.equal(s.resolutionCount, 1);
});

test("① 相隔 1 毫秒的两次（UTC 23:59:59.999 → 00:00:00.000）不算两次", () => {
  const now = new Date("2026-12-26T04:00:00Z");
  const ledger = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-24T23:59:59.999Z"), fixed("2026-12-25T00:00:00.000Z")];
  assert.notEqual(utcDay(ledger[1].createdAt), utcDay(ledger[2].createdAt));
  assert.equal(at(deriveMastery(NODES, ledger, { now }), MIS).state, "misconception");
});

test("① 正好 20 小时、却是同一个本地日期（凌晨 0:30 与晚上 20:30）不算两次", () => {
  const now = new Date("2026-12-26T04:00:00Z");
  const ledger = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-23T16:30:00Z"), fixed("2026-12-24T12:30:00Z")];
  assert.equal(localDay(ledger[1].createdAt), "2026-12-24");
  assert.equal(localDay(ledger[2].createdAt), "2026-12-24");
  assert.equal(new Date(ledger[2].createdAt) - new Date(ledger[1].createdAt), 20 * 3600000);
  assert.equal(at(deriveMastery(NODES, ledger, { now }), MIS).state, "misconception");
});

test("① 跨日期且相隔 20.5 小时解除（旧账本重放：原先因为落在同一个 UTC 日，反而不解除）", () => {
  const now = new Date("2026-12-26T04:00:00Z");
  // 北京 12-24 09:00 → 12-25 05:30
  const ledger = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-24T01:00:00Z"), fixed("2026-12-24T21:30:00Z")];
  assert.notEqual(localDay(ledger[1].createdAt), localDay(ledger[2].createdAt));
  assert.equal(utcDay(ledger[1].createdAt), utcDay(ledger[2].createdAt));
  const m = deriveMastery(NODES, ledger, { now });
  assert.equal(at(m, MIS).state, "secure");
  assert.equal(at(m, MIS).resolvedBy, "spaced_review");
  assert.equal(at(m, MIS).resolutionCount, 2);
  assert.notEqual(at(m, C).state, "misconception");
});

test("① 旧账本重放：隔一整天的两次纠正照旧解除，结果确定", () => {
  const now = new Date("2026-12-26T04:00:00Z");
  const ledger = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-20T10:00:00Z"), fixed("2026-12-21T10:00:00Z")];
  const m = deriveMastery(NODES, ledger, { now });
  assert.equal(at(m, MIS).state, "secure");
  assert.equal(at(m, MIS).resolvedBy, "spaced_review");
  assert.equal(at(m, MIS).resolutionCount, 2);
  assert.deepEqual(deriveMastery(NODES, [...ledger], { now }), m);
});

test("① resolutionCount 只数「算数的」纠正：同一天再来两次仍是 1 次，隔够 20 小时且跨日期才是第 2 次", () => {
  const now = new Date("2026-12-26T04:00:00Z");
  const base = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-23T16:30:00Z")];       // 北京 12-24 00:30
  const sameDay = [...base, fixed("2026-12-24T02:00:00Z"), fixed("2026-12-24T10:00:00Z")];   // 北京 12-24 10:00、18:00
  let s = at(deriveMastery(NODES, sameDay, { now }), MIS);
  assert.equal(s.state, "misconception");
  assert.equal(s.resolutionCount, 1);
  const nextDay = [...sameDay, fixed("2026-12-25T01:00:00Z")];                     // 北京 12-25 09:00
  s = at(deriveMastery(NODES, nextDay, { now }), MIS);
  // 它与「上一次算数的」（12-24 00:30）相隔 32.5 小时且跨了日期；与「上一条」（12-24 18:00）只隔 15 小时——
  // 中间那条没隔够的重复提交不该把它作废
  assert.equal(s.state, "secure");
  assert.equal(s.resolutionCount, 2);
  // 对照：只把日期跨过去、时数不够（北京 12-25 09:00 之前的 20 小时内）仍然不算
  const tooClose = [...sameDay, fixed("2026-12-24T11:30:00Z")];                    // 北京 12-24 19:30
  assert.equal(at(deriveMastery(NODES, tooClose, { now }), MIS).state, "misconception");
});

test("① 老师确认一次即解除，不需要间隔（与第 ⑤ 条的接口衔接）", () => {
  const now = new Date("2026-12-24T04:00:00Z");
  const ledger = [trig("2026-12-24T02:00:00Z"), fixed("2026-12-24T02:30:00Z", "teacher_confirm")];
  const m = deriveMastery(NODES, ledger, { now });
  assert.equal(at(m, MIS).state, "secure");
  assert.equal(at(m, MIS).resolvedBy, "teacher");
  // 已经被老师解除之后，早先的同日自评不会被算成第 2 次；解除状态不受影响
  const earlier = [fixed("2026-12-24T02:10:00Z"), ...ledger];
  const m2 = deriveMastery(NODES, earlier, { now });
  assert.equal(at(m2, MIS).state, "secure");
  assert.equal(at(m2, MIS).resolvedBy, "teacher");
});

// ======================================================================
// ② 「可迁移」的门槛（DECISIONS ②）：要有不同日期的证据，或第二种（非自述的）证据来源
// ======================================================================

test("② 同一天一道选择题 + 三次自评到不了「可迁移」（旧账本重放：原先是可迁移）", () => {
  const now = new Date("2026-12-20T04:00:00Z");
  const ledger = [ev({ createdAt: "2026-12-20T02:00:00Z" }),
    ...[1, 2, 3].map((i) => selfReview(C, `2026-12-20T02:0${i}:00Z`, "correct", { quote: "。。" }))];
  const s = at(deriveMastery(NODES, ledger, { now }), C);
  // 分数与置信度都到了原来的门槛——挡住它的只能是新加的条件
  assert.ok(s.score >= 0.88, `score=${s.score}`);
  assert.ok(s.confidence >= 0.65, `confidence=${s.confidence}`);
  assert.equal(s.state, "secure");
});

test("② 证据落在两个日期，分数够了就是「可迁移」；同样的证据挤在同一天则不是", () => {
  const now = new Date("2026-12-21T04:00:00Z");
  const guide = (day) => ev({ createdAt: `${day}T02:00:00Z` });
  const crossDay = [guide("2026-12-20"), selfReview(C, "2026-12-20T02:30:00Z"),
    ...[1, 2, 3].map((i) => selfReview(C, `2026-12-21T02:0${i}:00Z`))];
  const s = at(deriveMastery(NODES, crossDay, { now }), C);
  assert.ok(s.confidence >= 0.65, `confidence=${s.confidence}`);
  assert.equal(s.state, "transfer");

  const sameDay = [guide("2026-12-21"), selfReview(C, "2026-12-21T02:30:00Z"),
    ...[1, 2, 3].map((i) => selfReview(C, `2026-12-21T02:0${i}:00Z`))];
  const s2 = at(deriveMastery(NODES, sameDay, { now }), C);
  assert.ok(s2.confidence >= 0.65, `confidence=${s2.confidence}`);
  assert.equal(s2.state, "secure");
});

test("② 第二种来源（老师确认）同一天也能到「可迁移」；自评与最终解释都是学生自述，不算第二种来源", () => {
  const now = new Date("2026-12-20T04:00:00Z");
  const base = [ev({ createdAt: "2026-12-20T02:00:00Z" }), selfReview(C, "2026-12-20T02:01:00Z"), selfReview(C, "2026-12-20T02:02:00Z")];
  const teacher = ev({ conceptId: C, sourceType: "teacher_confirm", outcome: "correct", independence: "teacher_review", strength: 0.65, createdAt: "2026-12-20T02:03:00Z" });
  const s = at(deriveMastery(NODES, [...base, teacher], { now }), C);
  assert.ok(s.confidence >= 0.65, `confidence=${s.confidence}`);
  assert.equal(s.state, "transfer");

  const explained = ev({ conceptId: C, sourceType: "reflection", outcome: "correct", independence: "self_report", strength: 0.75, createdAt: "2026-12-20T02:04:00Z" });
  const s2 = at(deriveMastery(NODES, [...base, explained], { now }), C);
  assert.ok(s2.confidence >= 0.65, `confidence=${s2.confidence}`);
  assert.equal(s2.state, "secure");          // 引导课作答 + 两次自评 + 一段自己确认的最终解释，仍全是同一天的自述
});

test("② 「基本掌握」的门槛不变：一道选择题 + 一次自评仍是基本掌握；自评再多也单独到不了基本掌握；待确认建议不计分", () => {
  const now = new Date("2026-12-20T04:00:00Z");
  const pair = [ev({ createdAt: "2026-12-20T02:00:00Z" }), selfReview(C, "2026-12-20T02:30:00Z")];
  assert.equal(at(deriveMastery(NODES, pair, { now }), C).state, "secure");

  const only = [...Array(10)].map((_, i) => selfReview(C, `2026-12-${11 + i}T02:00:00Z`));
  const s = at(deriveMastery(NODES, only, { now }), C);
  assert.equal(s.state, "emerging");
  assert.ok(s.confidence >= 0.65, "置信度早就够了，但只有自评——不能单独达到基本掌握");

  const pending = [ev({ createdAt: "2026-12-20T02:00:00Z" }),
    ev({ conceptId: C, sourceType: "reflection", outcome: "correct", independence: "self_report", strength: 0.75, status: "suggested", createdAt: "2026-12-20T02:10:00Z" })];
  const s3 = at(deriveMastery(NODES, pending, { now }), C);
  assert.equal(s3.pendingCount, 1);
  assert.equal(s3.evidenceCount, 1);
  assert.equal(s3.state, "emerging");
});

test("② 旧账本重放结果确定：同一份账本算两遍逐项相等", () => {
  const now = new Date("2026-12-21T04:00:00Z");
  const ledger = [ev({ createdAt: "2026-12-20T02:00:00Z" }),
    ...[1, 2, 3].map((i) => selfReview(C, `2026-12-20T02:0${i}:00Z`)),
    selfReview(C, "2026-12-21T02:00:00Z")];
  assert.deepEqual(deriveMastery(NODES, ledger, { now }), deriveMastery(NODES, [...ledger], { now }));
});

// ======================================================================
// ③ 复习写「不知道」/ 自评「还不稳」不算任务完成（DECISIONS ③）
// ======================================================================

const pack = () => ({
  schemaVersion: SCHEMA_ASSIGNMENT_PACK, exportedAt: "2026-12-22T08:00:00.000Z", teacherName: "李老师",
  assignments: [{
    id: "asg_polish_1", title: "解释分散 ≠ 溶解", createdBy: { role: "teacher", name: "李老师" },
    conceptIds: [NODE_A], taskType: "explain", prompt: "用自己的话解释：为什么搅拌后看不到油层，不等于油溶解了？",
    successCriteria: "", dueAt: null, status: "assigned",
  }],
});
const queueHasTask = (opts, now) => {
  const m = deriveMastery(NODES, readProjected(opts).items, { now });
  return buildReviewQueue(NODES, m.states, listAssignments(opts), { now }).items.some((i) => i.id === "assignment:asg_polish_1");
};

test("③ 任务复习自评「还不稳」：证据照常入账，任务不标完成，留在今日复习", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  importAssignmentPack(pack(), opts);
  const text = "我还不确定，搅拌以后看起来像是溶了";
  const r = recordReview({ nodeId: NODE_A, assignmentId: "asg_polish_1", prompt: "解释分散与溶解", response: text, selfRating: "not_yet" }, opts);
  // 证据如实入账
  assert.equal(r.evidence.sourceType, "review_self");
  assert.equal(r.evidence.outcome, "incorrect");
  assert.equal(r.evidence.quote, text);
  assert.equal(readProjected(opts).items.filter((e) => e.sourceType === "review_self").length, 1);
  // 任务没完成
  assert.equal(r.assignment.status, "assigned");
  assert.equal(r.taskCompleted, false);
  assert.equal(r.notYet, true);
  assert.equal(listAssignments(opts)[0].status, "assigned");
  assert.deepEqual(listAssignments(opts)[0].resultEvidenceIds, []);
  // 留在今日复习
  assert.equal(queueHasTask(opts, new Date()), true);
});

test("③ 写了「还不稳」之后可以再做一次并完成；两条证据都在账上", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  importAssignmentPack(pack(), opts);
  recordReview({ nodeId: NODE_A, assignmentId: "asg_polish_1", prompt: "解释", response: "忘了，想不起来", selfRating: "not_yet" }, opts);
  const r = recordReview({ nodeId: NODE_A, assignmentId: "asg_polish_1", prompt: "解释", response: "搅拌只是把油打散成小油滴，静置后会重新分层，所以不是溶解。", selfRating: "explain" }, opts);
  assert.equal(r.taskCompleted, true);
  assert.equal(r.notYet, false);
  assert.equal(r.assignment.status, "completed");
  const reviews = readProjected(opts).items.filter((e) => e.sourceType === "review_self");
  assert.equal(reviews.length, 2);
  assert.deepEqual(reviews.map((e) => e.outcome), ["incorrect", "correct"]);
  const saved = listAssignments(opts)[0];
  assert.equal(saved.status, "completed");
  assert.deepEqual(saved.resultEvidenceIds, [r.evidence.id]);
  assert.equal(queueHasTask(opts, new Date()), false);
});

test("③ 连着两次「还不稳」都如实入账，不会被去重吞掉", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  importAssignmentPack(pack(), opts);
  const r1 = recordReview({ nodeId: NODE_A, assignmentId: "asg_polish_1", prompt: "解释", response: "不知道", selfRating: "not_yet" }, opts);
  const r2 = recordReview({ nodeId: NODE_A, assignmentId: "asg_polish_1", prompt: "解释", response: "还是不确定", selfRating: "not_yet" }, opts);
  assert.ok(r1.evidence.id && r2.evidence.id && r1.evidence.id !== r2.evidence.id);
  assert.equal(readLedger(opts).filter((e) => e.kind === "evidence").length, 2);
  assert.equal(listAssignments(opts)[0].status, "assigned");
});

// 评审 P2-4：回答被认定为「不知道」时，无论自评选的是哪一档，结果一律按最低档记——说「不知道」不是一次纠正。
// （这条用例原先钉的是「结果照自评档位记」，即把「不知道 + 能讲清楚」记成一次纠正；按评审回修后改为下面的口径。）
test("③ 回答明确是「不知道」时，即使自评选了「能讲清楚」也不算完成；结果按最低档记，自评档位照学生选的如实存档", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  importAssignmentPack(pack(), opts);
  for (const [response, rating] of [["不知道。", "explain"], ["我真的忘了", "getting_there"], ["I don't know", "explain"], ["I forgot.", "getting_there"]]) {
    const r = recordReview({ nodeId: NODE_A, assignmentId: "asg_polish_1", prompt: "解释", response, selfRating: rating }, opts);
    assert.equal(r.evidence.quote, response, JSON.stringify(response));
    assert.equal(r.evidence.sourceRef.selfRating, rating);
    assert.equal(r.evidence.outcome, "incorrect", JSON.stringify(response));   // 结果按最低档记
    assert.equal(r.taskCompleted, false, JSON.stringify(response));
    assert.equal(r.notYet, true, JSON.stringify(response));
    assert.equal(listAssignments(opts)[0].status, "assigned", JSON.stringify(response));
  }
  assert.equal(readProjected(opts).items.filter((e) => e.sourceType === "review_self").length, 4);
});

test("③ 「不知道」+ 自评高档不算纠正：误解节点上两次「不知道」隔了一整天也不会解除（复习这条路）", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], opts);
  const node = VAULT.byId.get(MIS);
  // 隔了一整天、跨了日期：照自评档位记的话就是两次「间隔纠正」，误解会被解除
  const a = appendReviewEvidence({ node, response: "不知道", selfRating: "explain", now: new Date("2026-12-21T02:00:00Z") }, opts);
  const b = appendReviewEvidence({ node, response: "I don't know", selfRating: "getting_there", now: new Date("2026-12-22T02:00:00Z") }, opts);
  for (const e of [a, b]) assert.equal(e.outcome, "incorrect");
  assert.equal(a.sourceRef.selfRating, "explain");        // 学生自己选的档位照原样存着，对得上账
  assert.equal(b.sourceRef.selfRating, "getting_there");
  assert.equal(a.quote, "不知道");
  const s = at(deriveMastery(NODES, readProjected(opts).items, { now: new Date("2026-12-23T04:00:00Z") }), MIS);
  assert.equal(s.state, "misconception");
  assert.equal(s.resolutionCount, 0);
  // 概念节点上同理：不会把分数抬起来
  const c = appendReviewEvidence({ node: VAULT.byId.get(C), response: "忘了", selfRating: "explain", now: new Date("2026-12-22T02:00:00Z") }, opts);
  assert.equal(c.outcome, "incorrect");
  assert.equal(c.sourceRef.selfRating, "explain");
});

test("③ 对照：正常答对 + 自评高档照常算——误解节点上记一次纠正，隔够间隔的两次解除", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], opts);
  const node = VAULT.byId.get(MIS);
  const a = appendReviewEvidence({ node, response: "距离越远引力越小，但不是按距离线性变小，是按距离的平方", selfRating: "explain", now: new Date("2026-12-21T02:00:00Z") }, opts);
  assert.equal(a.outcome, "resolved");
  assert.equal(at(deriveMastery(NODES, readProjected(opts).items, { now: new Date("2026-12-21T04:00:00Z") }), MIS).resolutionCount, 1);
  // 回答里带到「不知道」三个字、但不是整句——照常算
  const b = appendReviewEvidence({ node, response: "不知道该怎么措辞，但引力随距离的平方变小", selfRating: "explain", now: new Date("2026-12-22T02:00:00Z") }, opts);
  assert.equal(b.outcome, "resolved");
  const s = at(deriveMastery(NODES, readProjected(opts).items, { now: new Date("2026-12-23T04:00:00Z") }), MIS);
  assert.equal(s.state, "secure");
  assert.equal(s.resolvedBy, "spaced_review");
});

test("③ 解释里带到「不知道」几个字不算：自评为高档时任务照常完成", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  importAssignmentPack(pack(), opts);
  const r = recordReview({
    nodeId: NODE_A, assignmentId: "asg_polish_1", prompt: "解释",
    response: "不知道该怎么措辞，但搅拌只是把油打散成小油滴，静置后会重新分层，所以不是溶解。", selfRating: "getting_there",
  }, opts);
  assert.equal(r.taskCompleted, true);
  assert.equal(r.notYet, false);
  assert.equal(r.assignment.status, "completed");
});

test("③ 「不知道」只认整句：下面这些算，解释里带到这几个字的不算", () => {
  const dontKnow = ["不知道", "我不知道。", "不记得了", "真的忘了", "完全想不起来", "不会", "没印象", "I don't know", "i dont know", "I don't remember this", "I forgot.", "I can't recall it", "idk", "no idea", "No clue!", "我真的不清楚啦"];
  const notDontKnow = ["", "   ", "。。", "不知道该怎么措辞，但两边受力一样大，因为它们是一对作用力与反作用力", "因为距离变大了所以引力变小", "不会变大，是变小", "我还不太确定", "I don't think so", "I don't know why, but the forces are equal in size"];
  for (const s of dontKnow) assert.equal(isDontKnowResponse(s), true, JSON.stringify(s));
  for (const s of dontKnow) assert.equal(reviewAttemptCompletes("explain", s), false, JSON.stringify(s));
  for (const s of notDontKnow) assert.equal(isDontKnowResponse(s), false, JSON.stringify(s));
  for (const s of notDontKnow) assert.equal(reviewAttemptCompletes("explain", s), true, JSON.stringify(s));
  assert.equal(reviewAttemptCompletes("not_yet", "两边受力一样大，是一对作用力与反作用力"), false);   // 自评「还不稳」本身就不算完成
  assert.equal(reviewAttemptCompletes("getting_there", "两边受力一样大"), true);
});

test("③ 没有任务时自评「还不稳」照常入账（没有任务可完成）", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  const r = recordReview({ nodeId: NODE_A, prompt: "", response: "想不起来", selfRating: "not_yet" }, opts);
  assert.equal(r.evidence.outcome, "incorrect");
  assert.equal(r.assignment, null);
  assert.equal(r.taskCompleted, false);
  assert.equal(r.notYet, true);
  assert.equal(readProjected(opts).items.length, 1);
});

test("③ 旧账本重放：旧口径下「还不稳」记成已完成的任务，读地图不会去改任务文件，掌握度重放确定", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  importAssignmentPack(pack(), opts);
  // 旧代码写下的事件形状：去重键不带 try 段，任务被标成 completed
  appendEvidence([{
    dedupeKey: `local|review|assignment:asg_polish_1|${NODE_A}`, conceptId: NODE_A, sourceType: "review_self",
    sourceRef: { assignmentId: "asg_polish_1", nodeId: NODE_A, prompt: "", selfRating: "not_yet" },
    outcome: "incorrect", independence: "self_report", strength: 0.55, confidence: 0.6, quote: "忘了",
    status: "confirmed", verification: "self_report", createdAt: "2026-12-20T02:00:00Z", modelVersion: "p0-mastery-v1",
  }], opts);
  const assignments = listAssignments(opts);
  assignments[0].status = "completed";
  fs.writeFileSync(path.join(dataDir, "learners", "local", "assignments.json"), JSON.stringify({ version: 1, assignments }), "utf8");
  const before = fs.readFileSync(path.join(dataDir, "learners", "local", "assignments.json"), "utf8");
  const now = new Date("2026-12-22T04:00:00Z");
  const m1 = deriveMastery(NODES, readProjected(opts).items, { now });
  const m2 = deriveMastery(NODES, readProjected(opts).items, { now });
  assert.deepEqual(m1, m2);
  assert.equal(at(m1, NODE_A).state, "insufficient");                     // 一条「还不稳」自评不会把概念抬起来
  assert.equal(fs.readFileSync(path.join(dataDir, "learners", "local", "assignments.json"), "utf8"), before);
});

// ======================================================================
// ④ 账本以半行结尾时，追加前补一个换行（DECISIONS ④）
// ======================================================================

const ledgerFile = (dataDir) => path.join(dataDir, "learners", "local", "evidence.jsonl");
const rawEvent = (key, createdAt, extra = {}) => ({
  dedupeKey: key, conceptId: OTHER, sourceType: "review_self", outcome: "correct", independence: "self_report",
  strength: 0.55, confidence: 0.6, quote: "油浮在上面", status: "confirmed", verification: "self_report",
  createdAt, modelVersion: "p0-mastery-v1", ...extra,
});

test("④ 账本以半行结尾：追加前补一个换行，下一条证据读得出来，原有字节一个不动", (t) => {
  const { dataDir } = sandbox(t);
  const opts = { dataDir };
  const first = appendEvidence([rawEvent("local|t|1", "2026-12-20T08:00:00Z")], opts).events[0];
  const file = ledgerFile(dataDir);
  // 断电留下的半行：一条合法记录的前 40 个字符，没有换行
  fs.appendFileSync(file, JSON.stringify(rawEvent("local|t|lost", "2026-12-20T09:00:00Z")).slice(0, 40), "utf8");
  const before = fs.readFileSync(file);
  assert.notEqual(before.at(-1), 0x0a);                                       // 最后一个字节不是换行
  assert.equal(readLedger(opts).filter((e) => e.kind === "evidence").length, 1);

  const second = appendEvidence([rawEvent("local|t|2", "2026-12-20T10:00:00Z")], opts).events[0];
  const after = fs.readFileSync(file);
  assert.ok(after.subarray(0, before.length).equals(before), "原有字节原封不动");
  assert.equal(after[before.length], 0x0a, "补上的正好是一个换行");
  assert.deepEqual(readLedger(opts).filter((e) => e.kind === "evidence").map((e) => e.id), [first.id, second.id]);
});

test("④ 账本以半行结尾：确认建议（decision 事件）同样先补换行，读得出来", (t) => {
  const { dataDir } = sandbox(t);
  const opts = { dataDir };
  const pending = appendEvidence([rawEvent("local|t|p", "2026-12-20T08:00:00Z", { status: "suggested", sourceType: "reflection" })], opts).events[0];
  const file = ledgerFile(dataDir);
  fs.appendFileSync(file, JSON.stringify(rawEvent("local|t|lost", "2026-12-20T09:00:00Z")).slice(0, 40), "utf8");
  const before = fs.readFileSync(file);
  const r = appendDecision({ evidenceId: pending.id, decision: "confirm", by: "learner" }, opts);
  assert.equal(r.evidence.status, "confirmed");
  const after = fs.readFileSync(file);
  assert.ok(after.subarray(0, before.length).equals(before));
  assert.equal(after[before.length], 0x0a);
  assert.equal(readProjected(opts).items.find((e) => e.id === pending.id).status, "confirmed");
  assert.equal(readLedger(opts).filter((e) => e.kind === "decision").length, 1);
});

test("④ 正常账本（以换行结尾）不会多出空行；新建的账本不以换行开头；空文件也不补", (t) => {
  const { dataDir } = sandbox(t);
  const opts = { dataDir };
  const line = (e) => JSON.stringify(e) + "\n";
  const e1 = appendEvidence([rawEvent("local|t|1", "2026-12-20T08:00:00Z")], opts).events[0];
  const file = ledgerFile(dataDir);
  let content = fs.readFileSync(file, "utf8");
  assert.ok(content.startsWith("{"));
  assert.equal(content, line(e1));
  const e2 = appendEvidence([rawEvent("local|t|2", "2026-12-20T09:00:00Z")], opts).events[0];
  content = fs.readFileSync(file, "utf8");
  assert.equal(content, line(e1) + line(e2));

  // 空文件
  const emptyDir = path.join(dataDir, "learners", "empty");
  fs.mkdirSync(emptyDir, { recursive: true });
  fs.writeFileSync(path.join(emptyDir, "evidence.jsonl"), "", "utf8");
  const e3 = appendEvidence([rawEvent("local|t|3", "2026-12-20T10:00:00Z")], { dataDir, learnerId: "empty" }).events[0];
  assert.equal(fs.readFileSync(path.join(emptyDir, "evidence.jsonl"), "utf8"), line(e3));
});

test("④ 以孤零零的回车（\\r）结尾时也算半行：补换行后新的一行读得出来", (t) => {
  const { dataDir } = sandbox(t);
  const opts = { dataDir };
  const first = appendEvidence([rawEvent("local|t|1", "2026-12-20T08:00:00Z")], opts).events[0];
  const file = ledgerFile(dataDir);
  fs.appendFileSync(file, JSON.stringify(rawEvent("local|t|lost", "2026-12-20T09:00:00Z")).slice(0, 60) + "\r", "utf8");
  const broken = fs.readFileSync(file);
  assert.equal(broken.at(-1), 0x0d);
  const second = appendEvidence([rawEvent("local|t|2", "2026-12-20T10:00:00Z")], opts).events[0];
  const after = fs.readFileSync(file);
  assert.ok(after.subarray(0, broken.length).equals(broken), "原有字节原封不动");
  assert.equal(after[broken.length], 0x0a, "补上的正好是一个换行");
  assert.deepEqual(readLedger(opts).filter((e) => e.kind === "evidence").map((e) => e.id), [first.id, second.id]);
});

test("④ 旧账本重放：半行被跳过，掌握度重放结果与没有这半行时逐项相等", (t) => {
  const { dataDir } = sandbox(t);
  const opts = { dataDir };
  const items = [trig("2026-12-20T08:00:00Z"), fixed("2026-12-24T01:00:00Z")].map((e, i) => appendEvidence([{
    dedupeKey: `local|replay|${i}`, conceptId: e.conceptId, sourceType: e.sourceType, outcome: e.outcome,
    independence: e.independence, strength: e.strength, confidence: 0.9, quote: "", status: "confirmed",
    verification: "auto", createdAt: e.createdAt,
  }], opts).events[0]);
  const now = new Date("2026-12-26T04:00:00Z");
  const clean = deriveMastery(NODES, items, { now });
  fs.appendFileSync(ledgerFile(dataDir), '{"dedupeKey":"local|half', "utf8");
  const m = deriveMastery(NODES, readProjected(opts).items, { now });
  assert.deepEqual(m, clean);
  assert.equal(at(m, MIS).state, "misconception");
});

// ======================================================================
// ⑤ 老师确认误解已纠正（DECISIONS 2，learn-02）：界面与文档一直承诺「或老师确认」，原先却没有任何接口能走到
// ======================================================================

// 引导课触发误解时写下的那种证据
const triggerEvent = (when) => ({
  dedupeKey: `local|gravity|1|misconception|${MIS}|0|${when}`, conceptId: MIS, sourceType: "guide_step", outcome: "triggered",
  independence: "independent", strength: 1, confidence: 0.9, quote: "三分之一", status: "confirmed",
  verification: "auto", createdAt: when, modelVersion: "p0-mastery-v1",
});
// 引导课首次答对时写下的那种证据
const correctEvent = (when) => ({
  dedupeKey: `local|gravity|1|performance|0|${when}`, conceptId: C, sourceType: "guide_step", outcome: "correct",
  independence: "independent", strength: 1, confidence: 0.9, quote: "九分之一", status: "confirmed",
  verification: "auto", createdAt: when, modelVersion: "p0-mastery-v1",
});
// 报错断言：状态码、code 都对，文案是学习者语言（不带英文字段名、尖括号这类技术词——红线 11）
const err = (status, code) => (e) => Boolean(e) && e.status === status && e.code === code && !/[A-Za-z_<>\[\]{}]/.test(e.message);
const NOTE = "课上让他讲解了一遍，已经分清了";

test("⑤ 老师确认：误解随即解除，resolvedBy 为 teacher；记下的是一条已确认的老师确认证据", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir, now: new Date("2026-12-26T02:00:00Z") };
  appendEvidence([triggerEvent("2026-12-26T01:00:00Z")], opts);        // 与确认同一天触发，之前一次纠正都没有
  assert.equal(getNodeDetailData(MIS, opts).state.state, "misconception");
  const r = confirmMisconceptionFixed({ nodeId: MIS, by: "teacher", note: NOTE }, opts);
  assert.equal(r.evidence.sourceType, "teacher_confirm");
  assert.equal(r.evidence.outcome, "resolved");
  assert.equal(r.evidence.status, "confirmed");
  assert.equal(r.evidence.independence, "teacher_review");
  assert.equal(r.evidence.strength, 0.65);
  assert.equal(r.evidence.conceptId, MIS);
  assert.equal(r.evidence.quote, NOTE);
  assert.equal(r.evidence.sourceRef.by, "teacher");
  assert.equal(r.state.state, "secure");
  assert.equal(r.state.resolvedBy, "teacher");
  const detail = getNodeDetailData(MIS, opts);
  assert.equal(detail.state.state, "secure");
  assert.equal(detail.state.resolvedBy, "teacher");
  assert.ok(detail.evidence.some((e) => e.sourceType === "teacher_confirm" && e.outcome === "resolved" && e.status === "confirmed"));
  // 误解解除了，它指向的概念不再标成「有误解待修复」
  assert.notEqual(getNodeDetailData(C, opts).state.state, "misconception");
});

test("⑤ 已解除的误解不能重复确认（409 带 code），账本一个字节不多；从未触发的误解也无处可确认", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], opts);
  confirmMisconceptionFixed({ nodeId: MIS }, opts);
  const before = fs.readFileSync(ledgerFile(dataDir));
  assert.throws(() => confirmMisconceptionFixed({ nodeId: MIS }, opts), err(409, "misconception_not_active"));
  assert.ok(fs.readFileSync(ledgerFile(dataDir)).equals(before));
  // 别的误解从没被触发过：同样回 409，不留证据
  assert.throws(() => confirmMisconceptionFixed({ nodeId: "mis.chem.light_oil_not_dissolve" }, opts), err(409, "misconception_not_active"));
  assert.ok(fs.readFileSync(ledgerFile(dataDir)).equals(before));
});

test("⑤ 节点必须是知识库里真实存在的误解节点，且只有老师能确认；备注太长或带脚本片段不收", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], opts);
  assert.throws(() => confirmMisconceptionFixed({ nodeId: "mis.no.such" }, opts), err(404, "misconception_not_found"));
  assert.throws(() => confirmMisconceptionFixed({ nodeId: "" }, opts), err(404, "misconception_not_found"));
  assert.throws(() => confirmMisconceptionFixed({ nodeId: [MIS] }, opts), err(404, "misconception_not_found"));
  assert.throws(() => confirmMisconceptionFixed({ nodeId: C }, opts), err(400, "not_a_misconception"));       // 真实存在，但不是误解
  assert.throws(() => confirmMisconceptionFixed({ nodeId: MIS, by: "learner" }, opts), err(400, "teacher_only"));
  assert.throws(() => confirmMisconceptionFixed({ nodeId: MIS, by: "system" }, opts), err(400, "teacher_only"));
  assert.throws(() => confirmMisconceptionFixed({ nodeId: MIS, note: "字".repeat(501) }, opts), err(400, "note_too_long"));
  assert.throws(() => confirmMisconceptionFixed({ nodeId: MIS, note: "<img src=x onerror=alert(1)>" }, opts), err(400, "unsafe_text"));
  // 这些都没有往账本里写东西
  assert.deepEqual(readLedger(opts).filter((e) => e.sourceType === "teacher_confirm"), []);
});

test("⑤ 只追加：确认前后账本原有字节一致；误解解除后再犯（再次触发）可以再确认一次，两条确认各归各的那次触发", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], opts);                                  // 12-20 课上选了错项
  const before = fs.readFileSync(ledgerFile(dataDir));
  const first = confirmMisconceptionFixed({ nodeId: MIS }, { ...opts, now: new Date("2026-12-21T02:00:00Z") }).evidence;
  assert.ok(fs.readFileSync(ledgerFile(dataDir)).subarray(0, before.length).equals(before));

  // 再犯：几天后又选了同一个错项（触发证据晚于老师的确认）
  appendEvidence([triggerEvent("2026-12-24T08:00:00Z")], opts);
  assert.equal(getNodeDetailData(MIS, opts).state.state, "misconception");
  const second = confirmMisconceptionFixed({ nodeId: MIS }, { ...opts, now: new Date("2026-12-24T10:00:00Z") }).evidence;
  assert.notEqual(second.id, first.id);
  assert.notEqual(second.dedupeKey, first.dedupeKey);
  assert.notEqual(second.sourceRef.triggerId, first.sourceRef.triggerId);
  assert.equal(getNodeDetailData(MIS, opts).state.state, "secure");
  assert.equal(getNodeDetailData(MIS, opts).state.resolvedBy, "teacher");
  assert.equal(readLedger(opts).filter((e) => e.sourceType === "teacher_confirm").length, 2);
});

// 评审 P2-2：确认接口先验后写——这条确认解除不了误解时，不写任何证据（原先先写后验，会把去重键占掉，之后永远 409）。
test("⑤ 先验后写：触发记录的时间比这次确认还晚时，不写任何证据，回 409 带 code；时间过了再确认才写得进、解除得了", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  // 账本里这条触发记录的时间在「未来」（时钟拨错，或导入的账本带着这样的时间戳）
  appendEvidence([triggerEvent("2026-12-26T08:00:00Z")], opts);
  const before = fs.readFileSync(ledgerFile(dataDir));
  const early = { ...opts, now: new Date("2026-12-26T02:00:00Z") };
  assert.throws(() => confirmMisconceptionFixed({ nodeId: MIS }, early), err(409, "misconception_confirm_ineffective"));
  assert.ok(fs.readFileSync(ledgerFile(dataDir)).equals(before), "没有写任何证据");
  assert.equal(readLedger(opts).filter((e) => e.sourceType === "teacher_confirm").length, 0);
  assert.equal(getNodeDetailData(MIS, early).state.state, "misconception");
  // 时间过了那条触发记录：确认解除得了——老师这条路没有被堵死
  const r = confirmMisconceptionFixed({ nodeId: MIS }, { ...opts, now: new Date("2026-12-26T09:00:00Z") });
  assert.equal(r.state.state, "secure");
  assert.equal(r.state.resolvedBy, "teacher");
  assert.equal(readLedger(opts).filter((e) => e.sourceType === "teacher_confirm").length, 1);
});

test("⑤ 确认能解除时才写、写了解除；确认时间正好等于触发时间也算在触发之后", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  appendEvidence([triggerEvent("2026-12-26T01:00:00.000Z")], opts);
  const r = confirmMisconceptionFixed({ nodeId: MIS }, { ...opts, now: new Date("2026-12-26T01:00:00.000Z") });
  assert.equal(r.evidence.sourceType, "teacher_confirm");
  assert.equal(r.state.state, "secure");
  assert.equal(r.state.resolvedBy, "teacher");
  assert.equal(readLedger(opts).filter((e) => e.sourceType === "teacher_confirm").length, 1);
});

test("⑤ 老师确认之后学生又选错一次：那是一次新的触发——误解重新进入待修复，要再确认一次或走两次间隔纠正；按时间先后算，不按写入先后", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  const node = VAULT.byId.get(MIS);
  const stateAt = (when) => getNodeDetailData(MIS, { ...opts, now: new Date(when) }).state;
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], opts);
  const first = confirmMisconceptionFixed({ nodeId: MIS }, { ...opts, now: new Date("2026-12-21T02:00:00Z") }).evidence;
  assert.equal(stateAt("2026-12-21T03:00:00Z").state, "secure");

  // 确认之后又选错：新的触发记录晚于这次确认 → 重新进入待修复（上一次确认管不到它）
  appendEvidence([triggerEvent("2026-12-24T08:00:00Z")], opts);
  assert.equal(stateAt("2026-12-24T09:00:00Z").state, "misconception");
  // 这时的「再确认」是另一次确认（去重键跟着新的触发走），不是重复提交
  const second = confirmMisconceptionFixed({ nodeId: MIS }, { ...opts, now: new Date("2026-12-24T10:00:00Z") }).evidence;
  assert.notEqual(second.dedupeKey, first.dedupeKey);
  assert.equal(stateAt("2026-12-24T10:00:00Z").state, "secure");
  // 触发记录的时间早于确认的（哪怕写入得更晚），算在确认之前，不会让误解「复活」
  appendEvidence([triggerEvent("2026-12-22T08:00:00Z")], opts);
  assert.equal(stateAt("2026-12-24T10:00:00Z").state, "secure");

  // 再犯之后不找老师：隔够间隔的两次复习自评同样能解除
  appendEvidence([triggerEvent("2026-12-26T08:00:00Z")], opts);
  assert.equal(stateAt("2026-12-26T09:00:00Z").state, "misconception");
  appendReviewEvidence({ node, response: "引力随距离的平方变小，不是线性的", selfRating: "explain", now: new Date("2026-12-27T02:00:00Z") }, opts);
  assert.equal(stateAt("2026-12-27T03:00:00Z").state, "misconception");
  appendReviewEvidence({ node, response: "距离翻倍，引力变成四分之一", selfRating: "explain", now: new Date("2026-12-28T02:00:00Z") }, opts);
  const s = stateAt("2026-12-28T03:00:00Z");
  assert.equal(s.state, "secure");
  assert.equal(s.resolvedBy, "spaced_review");
  assert.equal(readLedger(opts).filter((e) => e.sourceType === "teacher_confirm").length, 2);   // 老师只确认过两次
});

// ======================================================================
// ⑥ 课堂自评证据（DECISIONS 2 后半，learn-15 的根因）：学生在课堂里点了「把这次作答记下来」才入账
// ======================================================================

const NB = "nb-classroom-1";
function writeNotebook(dataDir, id) {
  fs.mkdirSync(path.join(dataDir, "notebooks"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "notebooks", `${id}.json`), JSON.stringify({
    id, title: "万有引力", purpose: "弄懂引力怎么随距离变", createdAt: "2026-12-26T01:00:00Z", updatedAt: "2026-12-26T01:30:00Z",
    log: [], pages: [{ items: [] }],
  }), "utf8");
}

test("⑥ 课堂自评：入账即「已记录的自评证据」——已确认、自述、分量与复习自评相同；只有自评到不了基本掌握", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir, now: new Date("2026-12-26T02:00:00Z") };
  writeNotebook(dataDir, NB);
  const note = "离得越近引力越大，距离翻倍引力变成四分之一";
  const r = recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain", note, turn: 3 }, opts);
  assert.equal(r.duplicate, false);
  assert.equal(r.evidence.sourceType, "classroom_self");
  assert.equal(r.evidence.status, "confirmed");                 // 学生点按钮这个动作就是确认：不是待确认的 suggested
  assert.equal(r.evidence.independence, "self_report");
  assert.equal(r.evidence.strength, 0.55);
  assert.equal(r.evidence.outcome, "correct");
  assert.equal(r.evidence.conceptId, C);
  assert.equal(r.evidence.quote, note);
  assert.deepEqual(r.evidence.sourceRef, { notebookId: NB, nodeId: C, turn: "3", selfRating: "explain" });
  assert.equal(r.state.state, "insufficient");
  // 红线 4：账本里只有学生自己点的这一条自评，没有任何待确认的建议
  const items = readProjected(opts).items;
  assert.equal(items.length, 1);
  assert.equal(items.filter((e) => e.status === "suggested").length, 0);

  // 自评再多（哪怕跨了好几天、置信度早就够了）也单独到不了「基本掌握」
  for (let day = 2; day <= 9; day++) recordClassroomSelf({ notebookId: NB, nodeId: OTHER, selfRating: "explain", turn: day }, opts);
  const s = getNodeDetailData(OTHER, opts).state;
  assert.ok(s.confidence >= 0.65, `confidence=${s.confidence}`);
  assert.equal(s.state, "emerging");
});

test("⑥ 与复习自评同等分量：同一节点上换成复习自评，分数、置信度、状态完全一样", (t) => {
  const a = sandbox(t), b = sandbox(t);
  const now = new Date("2026-12-26T02:00:00Z");
  const when = new Date("2026-12-26T01:00:00Z");
  writeNotebook(a.dataDir, NB);
  recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain", turn: 1 }, { ...a, now: when });
  appendReviewEvidence({ node: VAULT.byId.get(C), response: "距离翻倍引力变四分之一", selfRating: "explain", now: when }, { dataDir: b.dataDir });
  const mine = at(deriveMastery(NODES, readProjected({ dataDir: a.dataDir }).items, { now }), C);
  const review = at(deriveMastery(NODES, readProjected({ dataDir: b.dataDir }).items, { now }), C);
  assert.deepEqual({ state: mine.state, score: mine.score, confidence: mine.confidence }, { state: review.state, score: review.score, confidence: review.confidence });
});

test("⑥ 同一笔记本同一回合重复提交按去重键只记一条；不同回合、不同笔记本各记一条", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  writeNotebook(dataDir, NB);
  const r1 = recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain", note: "第一次", turn: 7 }, opts);
  const r2 = recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "getting_there", note: "第二次点击", turn: 7 }, opts);
  assert.equal(r2.duplicate, true);
  assert.equal(r2.evidence.id, r1.evidence.id);
  assert.equal(r2.evidence.quote, "第一次");                        // 账本里还是第一次那条，没有被改写
  const r3 = recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain", turn: 8 }, opts);
  assert.equal(r3.duplicate, false);
  writeNotebook(dataDir, "nb-classroom-2");
  const r4 = recordClassroomSelf({ notebookId: "nb-classroom-2", nodeId: C, selfRating: "explain", turn: 7 }, opts);
  assert.equal(r4.duplicate, false);
  assert.equal(new Set([r1, r3, r4].map((x) => x.evidence.id)).size, 3);
  assert.equal(readLedger(opts).filter((e) => e.kind === "evidence").length, 3);
});

test("⑥ 不传回合号时不做去重：每次提交各记一条（不会把后来的记录当重复吞掉）", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  writeNotebook(dataDir, NB);
  const r1 = recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain" }, opts);
  const r2 = recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain" }, opts);
  assert.equal(r1.duplicate, false);
  assert.equal(r2.duplicate, false);
  assert.notEqual(r1.evidence.id, r2.evidence.id);
  assert.equal(readLedger(opts).filter((e) => e.kind === "evidence").length, 2);
});

test("⑥ 笔记本与知识点都必须真实存在；档位与备注不合规时不入账", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  writeNotebook(dataDir, NB);
  const good = { notebookId: NB, nodeId: C, selfRating: "explain" };
  assert.throws(() => recordClassroomSelf({ ...good, notebookId: "no-such-notebook" }, opts), err(404, "notebook_not_found"));
  assert.throws(() => recordClassroomSelf({ ...good, notebookId: "../secrets" }, opts), err(400, "notebook_id_invalid"));
  assert.throws(() => recordClassroomSelf({ ...good, notebookId: "" }, opts), err(400, "notebook_id_invalid"));
  assert.throws(() => recordClassroomSelf({ ...good, nodeId: "phy.no.such" }, opts), err(404, "node_not_found"));
  assert.throws(() => recordClassroomSelf({ ...good, selfRating: "perfect" }, opts), err(400, "self_rating_invalid"));
  assert.throws(() => recordClassroomSelf({ ...good, selfRating: undefined }, opts), err(400, "self_rating_invalid"));
  assert.throws(() => recordClassroomSelf({ ...good, note: "字".repeat(501) }, opts), err(400, "note_too_long"));
  assert.throws(() => recordClassroomSelf({ ...good, note: "<img src=x onerror=alert(1)>" }, opts), err(400, "unsafe_text"));
  assert.deepEqual(readLedger(opts), []);
});

test("⑥ 在误解节点上自评「能讲清楚」记为一次纠正，间隔口径同样适用：同一天两次不解除", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir, now: new Date("2026-12-26T02:00:00Z") };
  writeNotebook(dataDir, NB);
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], opts);
  const r = recordClassroomSelf({ notebookId: NB, nodeId: MIS, selfRating: "explain", turn: 1 }, opts);
  assert.equal(r.evidence.outcome, "resolved");
  assert.equal(r.state.state, "misconception");
  assert.equal(r.state.resolutionCount, 1);
  const r2 = recordClassroomSelf({ notebookId: NB, nodeId: MIS, selfRating: "explain", turn: 2 }, opts);    // 同一天再点一次
  assert.equal(r2.state.state, "misconception");
  assert.equal(r2.state.resolutionCount, 1);
  // 自评「还不稳」不是纠正
  const r3 = recordClassroomSelf({ notebookId: NB, nodeId: MIS, selfRating: "not_yet", turn: 3 }, opts);
  assert.equal(r3.evidence.outcome, "incorrect");
  assert.equal(r3.state.resolutionCount, 1);
});

test("⑥ 课堂自评写的那句话是「不知道」时同理：无论选哪一档都按最低档记，不算纠正；写了说法的照常算", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir, now: new Date("2026-12-26T02:00:00Z") };
  writeNotebook(dataDir, NB);
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], opts);
  const dk = recordClassroomSelf({ notebookId: NB, nodeId: MIS, selfRating: "explain", note: "不知道", turn: 1 }, opts);
  assert.equal(dk.evidence.outcome, "incorrect");            // 不是 resolved
  assert.equal(dk.evidence.sourceRef.selfRating, "explain"); // 学生选的档位照原样存着
  assert.equal(dk.state.state, "misconception");
  assert.equal(dk.state.resolutionCount, 0);
  const ok = recordClassroomSelf({ notebookId: NB, nodeId: MIS, selfRating: "explain", note: "距离越远引力越小，但不是线性的", turn: 2 }, opts);
  assert.equal(ok.evidence.outcome, "resolved");
  assert.equal(ok.state.resolutionCount, 1);
});

test("⑥ 学习包校验放行课堂自评：导出的学习包能通过校验；来源类型清单两处一致", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir };
  writeNotebook(dataDir, NB);
  recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain", note: "距离越远引力越小", turn: 1 }, opts);
  const pkg = exportReportData(opts);
  assert.ok(pkg.evidence.some((e) => e.sourceType === "classroom_self"));
  const check = validateReportPackage(pkg);
  assert.equal(check.ok, true, check.errors.join("；"));
  assert.ok(EVIDENCE_SOURCES.includes("classroom_self"));
  assert.ok(SOURCE_TYPES.includes("classroom_self"));
  assert.deepEqual([...EVIDENCE_SOURCES].sort(), [...SOURCE_TYPES].sort());
});

test("⑥ 课堂自评是自述，不算第二种来源：同一天一道选择题 + 三次课堂自评到不了「可迁移」", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir, now: new Date("2026-12-26T02:00:00Z") };
  writeNotebook(dataDir, NB);
  appendEvidence([correctEvent("2026-12-26T01:00:00Z")], opts);
  for (let turn = 1; turn <= 3; turn++) recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain", turn }, opts);
  const s = getNodeDetailData(C, opts).state;
  assert.ok(s.confidence >= 0.65, `confidence=${s.confidence}`);
  assert.equal(s.state, "secure");
});

test("⑥ 家长摘要的「自主复习自评 N 次」只数复习自评：课堂自评不是复习，不并进这一项；英文一份口径相同", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir, now: new Date("2026-12-26T02:00:00Z") };
  writeNotebook(dataDir, NB);
  appendReviewEvidence({ node: VAULT.byId.get(OTHER), response: "油变重会沉到下层，但仍然和水不互溶", selfRating: "explain", now: new Date("2026-12-26T01:00:00Z") }, opts);
  for (const turn of [1, 2]) recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "explain", turn }, opts);
  assert.equal(readProjected(opts).items.filter((e) => e.sourceType === "classroom_self").length, 2);
  const ps = exportReportData(opts).parentSummary;
  // 一次复习自评 + 两次课堂自评：报给家长的是「自主复习自评 1 次」（并进来就成了 3 次，家长会读成复习了 3 次）
  assert.equal(ps.independence, "引导课中首次作答即正确 0 次，经反馈后修正 0 次，自主复习自评 1 次。自评和待确认建议不会单独被当作“基本掌握”的结论。");
  assert.equal(ps.independenceEn, "0 correct on the first try in guided lessons, 0 corrected after feedback, 1 self-review. Self-ratings and pending suggestions alone never count as “secure”.");
});

test("⑥ 演示诊断把课堂自评与复习自评同等对待：有课堂自评的知识点不再被说成「还没有正式作答」", (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const opts = { dataDir, vaultDir, now: new Date("2026-12-26T02:00:00Z") };
  writeNotebook(dataDir, NB);
  const good = recordClassroomSelf({ notebookId: NB, nodeId: OTHER, selfRating: "explain", note: "密度只决定上下位置", turn: 1 }, opts).evidence;
  recordClassroomSelf({ notebookId: NB, nodeId: C, selfRating: "not_yet", note: "引力怎么随距离变还没想清楚", turn: 2 }, opts);
  const summary = collectSummary(opts).summary;
  const zh = mockDiagnose(summary, "zh");
  const pointOf = (r, id) => r.weakPoints.find((w) => w.conceptId === id);
  // 与复习自评同样的说法：自评「能讲清楚」→ 有一次答对的记录；自评「还不稳」→ 最近一次没做对
  assert.match(pointOf(zh, OTHER).reason, /有一次答对的记录（「密度只决定上下位置」）/);
  assert.doesNotMatch(pointOf(zh, OTHER).reason, /还没有正式作答/);
  assert.match(pointOf(zh, C).reason, /最近一次答的是「引力怎么随距离变还没想清楚」/);
  assert.ok(pointOf(zh, OTHER).evidenceIds.includes(good.id));
  assert.match(pointOf(mockDiagnose(summary, "en"), OTHER).reason, /one correct answer \("密度只决定上下位置"\)/);
  // 对照：只有探索记录的知识点，说法不变
  const bare = mockDiagnose({ ...summary, recentEvidence: [], states: { ...summary.states, [OTHER]: { ...summary.states[OTHER], state: "insufficient" } } }, "zh");
  assert.equal(bare.weakPoints.length, 0);   // 最近没有证据的知识点不进薄弱点
});

// ======================================================================
// 端到端：起一个服务（临时数据目录 + vault 副本 + 随机端口），走一遍三个接口
// ======================================================================

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
      cwd: ROOT,
      // 清掉环境里的 Key，演示态的判断只看数据目录；时区沿用本文件设定的北京时间
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("server start timeout: " + out)); }, 10000);
    const onData = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(child); } };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); } });
  });
}
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}
async function req(base, method, urlPath, body) {
  const res = await fetch(base + urlPath, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = JSON.parse(await res.text()); } catch {}
  return { status: res.status, data };
}
// 接口报错：状态码、code 都对，文案是学习者语言（红线 11）
async function expectApiError(base, urlPath, body, status, code) {
  const x = await req(base, "POST", urlPath, body);
  assert.equal(x.status, status, `${code}：状态码`);
  assert.equal(x.data?.code, code, `${code}：响应要带 code`);
  assert.doesNotMatch(String(x.data?.error), /[A-Za-z_<>\[\]{}]/, `${code}：${x.data?.error}`);
}

test("③ 接口：复习提交的响应说明任务有没有完成——「还不稳」时任务仍未完成、还在今日复习里", async (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  try {
    assert.equal((await req(base, "POST", "/api/assignments/import", pack())).status, 200);
    let r = await req(base, "POST", "/api/review/submit", { nodeId: NODE_A, assignmentId: "asg_polish_1", response: "忘了", selfRating: "not_yet" });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.taskCompleted, false);
    assert.equal(r.data.notYet, true);
    assert.equal(r.data.assignment.status, "assigned");
    assert.equal(r.data.evidence.outcome, "incorrect");
    r = await req(base, "GET", "/api/review/queue");
    assert.ok(r.data.items.some((i) => i.id === "assignment:asg_polish_1"));
    r = await req(base, "POST", "/api/review/submit", { nodeId: NODE_A, assignmentId: "asg_polish_1", response: "搅拌只是把油打散成小油滴，静置后会重新分层，所以不是溶解。", selfRating: "explain" });
    assert.equal(r.status, 200);
    assert.equal(r.data.taskCompleted, true);
    assert.equal(r.data.notYet, false);
    assert.equal(r.data.assignment.status, "completed");
    r = await req(base, "GET", `/api/graph/node/${NODE_A}`);
    assert.equal(r.data.evidence.filter((e) => e.sourceType === "review_self").length, 2);       // 两条都在账上
  } finally { await stopServer(child); }
});

test("③ 接口：复习回答「不知道」而自选「能讲清楚」——证据结果是「未答对」，误解不因此多一次纠正", async (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], { dataDir });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  try {
    let r = await req(base, "POST", "/api/review/submit", { nodeId: MIS, response: "不知道", selfRating: "explain" });
    assert.equal(r.status, 200);
    assert.equal(r.data.evidence.outcome, "incorrect");
    assert.equal(r.data.evidence.sourceRef.selfRating, "explain");
    assert.equal(r.data.taskCompleted, false);
    r = await req(base, "GET", `/api/graph/node/${MIS}`);
    assert.equal(r.data.state.state, "misconception");
    assert.equal(r.data.state.resolutionCount, 0);
  } finally { await stopServer(child); }
});

test("⑤ 接口：触发记录的时间比现在还晚时，确认接口回 409 带 code，账本里不多任何证据", async (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  appendEvidence([triggerEvent(new Date(Date.now() + 86400000).toISOString())], { dataDir });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  try {
    const before = fs.readFileSync(ledgerFile(dataDir));
    await expectApiError(base, "/api/misconceptions/confirm-fixed", { nodeId: MIS }, 409, "misconception_confirm_ineffective");
    assert.ok(fs.readFileSync(ledgerFile(dataDir)).equals(before), "没有写任何证据");
    const r = await req(base, "GET", `/api/graph/node/${MIS}`);
    assert.equal(r.data.state.state, "misconception");
  } finally { await stopServer(child); }
});

test("⑤ 接口 POST /api/misconceptions/confirm-fixed：确认后地图上误解解除；报错带 code 与学习者语言", async (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  appendEvidence([triggerEvent("2026-12-20T08:00:00Z")], { dataDir });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  try {
    let r = await req(base, "GET", `/api/graph/node/${MIS}`);
    assert.equal(r.data.state.state, "misconception");
    r = await req(base, "POST", "/api/misconceptions/confirm-fixed", { nodeId: MIS, by: "teacher", note: NOTE });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.evidence.sourceType, "teacher_confirm");
    assert.equal(r.data.evidence.status, "confirmed");
    assert.equal(r.data.evidence.quote, NOTE);
    assert.equal(r.data.state.state, "secure");
    assert.equal(r.data.state.resolvedBy, "teacher");
    r = await req(base, "GET", `/api/graph/node/${MIS}`);
    assert.equal(r.data.state.state, "secure");
    assert.equal(r.data.state.resolvedBy, "teacher");
    assert.ok(r.data.evidence.some((e) => e.sourceType === "teacher_confirm" && e.outcome === "resolved" && e.status === "confirmed"));
    // 不带 by 也按老师确认；已解除的不能重复确认
    assert.equal((await req(base, "POST", "/api/misconceptions/confirm-fixed", { nodeId: "mis.chem.stirred_oil_dissolved" })).status, 409);
    const P = "/api/misconceptions/confirm-fixed";
    await expectApiError(base, P, { nodeId: MIS }, 409, "misconception_not_active");
    await expectApiError(base, P, { nodeId: "mis.no.such" }, 404, "misconception_not_found");
    await expectApiError(base, P, { nodeId: C }, 400, "not_a_misconception");
    await expectApiError(base, P, { nodeId: MIS, by: "learner" }, 400, "teacher_only");
  } finally { await stopServer(child); }
});

test("⑥ 接口 POST /api/evidence/classroom：记一条已确认的课堂自评；同一回合重复提交不重复记；报错带 code 与学习者语言", async (t) => {
  const { dataDir, vaultDir } = sandbox(t);
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  try {
    let r = await req(base, "POST", "/api/notebooks", { purpose: "弄懂引力怎么随距离变" });
    assert.equal(r.status, 200);
    const nbId = r.data.id;
    const P = "/api/evidence/classroom";
    r = await req(base, "POST", P, { notebookId: nbId, nodeId: C, note: "离得越近引力越大", selfRating: "explain", turn: 12 });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.duplicate, false);
    assert.equal(r.data.evidence.sourceType, "classroom_self");
    assert.equal(r.data.evidence.status, "confirmed");
    assert.equal(r.data.evidence.conceptId, C);
    assert.equal(r.data.state.nodeId, C);
    // 同一回合重复提交：不报错，也不再记一条，账本里还是第一次那条
    r = await req(base, "POST", P, { notebookId: nbId, nodeId: C, note: "改了一下", selfRating: "getting_there", turn: 12 });
    assert.equal(r.status, 200);
    assert.equal(r.data.duplicate, true);
    r = await req(base, "GET", `/api/graph/node/${C}`);
    const cls = r.data.evidence.filter((e) => e.sourceType === "classroom_self");
    assert.equal(cls.length, 1);
    assert.equal(cls[0].status, "confirmed");
    assert.equal(cls[0].quote, "离得越近引力越大");
    // 导出的学习包带着这条证据，仍能通过校验
    r = await req(base, "GET", "/api/export/report");
    assert.ok(r.data.evidence.some((e) => e.sourceType === "classroom_self"));
    assert.equal(validateReportPackage(r.data).ok, true);
    // 报错
    const good = { notebookId: nbId, nodeId: C, selfRating: "explain" };
    await expectApiError(base, P, { ...good, notebookId: "00000000-0000-4000-8000-000000000000" }, 404, "notebook_not_found");
    await expectApiError(base, P, { ...good, notebookId: "../x" }, 400, "notebook_id_invalid");
    await expectApiError(base, P, { ...good, nodeId: "phy.no.such" }, 404, "node_not_found");
    await expectApiError(base, P, { ...good, selfRating: "perfect" }, 400, "self_rating_invalid");
    await expectApiError(base, P, { ...good, note: "字".repeat(501) }, 400, "note_too_long");
    await expectApiError(base, P, { ...good, note: "<img src=x onerror=alert(1)>" }, 400, "unsafe_text");
  } finally { await stopServer(child); }
});
