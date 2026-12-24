// HS-8 复习曲线旁路对比：纯函数与只读脚本的测试（只增不改；lib/mastery.mjs 一个字符不动）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appendEvidence } from "../lib/evidence.mjs";
import { REVIEW_INTERVAL_DAYS } from "../lib/mastery.mjs";
import { dueForCurve, classifyDue, compareReviewCurves, CANDIDATE_INTERVAL_DAYS, BUCKETS } from "../lib/review-curve.mjs";
import { buildReport, renderMarkdown } from "../scripts/review-curve-compare.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "review-curve-compare.mjs");
const DAY = 86400000;
const T0 = Date.parse("2026-12-15T08:00:00.000Z");
const NOW = new Date("2026-12-22T10:00:00.000Z");
const at = (days) => new Date(T0 + days * DAY).toISOString();

test("到期时间：现有与候选都从「最近一次计分证据」起算", () => {
  for (const state of ["misconception", "insufficient", "emerging", "secure", "transfer"]) {
    const dueCurrent = at(REVIEW_INTERVAL_DAYS[state]);
    const d = dueForCurve(state, dueCurrent);
    assert.equal(d.current, dueCurrent, state);
    assert.equal(d.candidate, at(CANDIDATE_INTERVAL_DAYS[state]), state + " 候选 = 基准 + 候选间隔");
  }
  assert.deepEqual(dueForCurve("unseen", null), { current: null, candidate: null }, "未接触无排期");
  assert.deepEqual(dueForCurve("secure", "不是时间"), { current: null, candidate: null }, "无效时间不抛错");
});

test("到期分桶：按 UTC 日比较，逾期 / 今天 / 7 天内 / 更晚 / 无排期", () => {
  assert.equal(classifyDue(null, NOW), "none");
  assert.equal(classifyDue("2026-12-21T23:00:00.000Z", NOW), "overdue");
  assert.equal(classifyDue("2026-12-22T23:59:00.000Z", NOW), "today");
  assert.equal(classifyDue("2026-12-28T09:00:00.000Z", NOW), "week", "第 6 天仍在 7 天内");
  assert.equal(classifyDue("2026-12-29T00:00:00.000Z", NOW), "later", "第 7 天起算更晚");
});

test("两条曲线对比：分桶总数等于节点数；候选到期不早于现有", () => {
  // 现有到期 = 最近一次计分证据 + 现有间隔：a 基准 12-15（+7）、b 基准 12-18（+2）、c 基准 12-15（+0）、e 基准 12-30（+14）
  const states = [
    { nodeId: "a", state: "secure", dueAt: "2026-12-22T08:00:00.000Z" },
    { nodeId: "b", state: "emerging", dueAt: "2026-12-20T08:00:00.000Z" },
    { nodeId: "c", state: "misconception", dueAt: "2026-12-15T08:00:00.000Z" },
    { nodeId: "d", state: "unseen", dueAt: null },
    { nodeId: "e", state: "transfer", dueAt: "2027-01-13T08:00:00.000Z" },
  ];
  const r = compareReviewCurves(states, { now: NOW });
  const sum = (b) => BUCKETS.reduce((n, k) => n + b[k], 0);
  assert.equal(sum(r.buckets.current), 5);
  assert.equal(sum(r.buckets.candidate), 5);
  assert.deepEqual(r.buckets.current, { overdue: 2, today: 1, week: 0, later: 1, none: 1 });
  assert.deepEqual(r.buckets.candidate, { overdue: 1, today: 0, week: 1, later: 2, none: 1 });
  assert.equal(r.totals.scheduledCurrent, 4);
  assert.equal(r.totals.scheduledCandidate, 4);
  assert.equal(r.totals.dueNowCurrent, 3);
  assert.equal(r.totals.dueNowCandidate, 1);
  assert.equal(r.totals.withinWeekCurrent, 3);
  assert.equal(r.totals.withinWeekCandidate, 2);
  for (const n of r.nodes) {
    if (n.dueCurrent && n.dueCandidate) assert.ok(Date.parse(n.dueCandidate) >= Date.parse(n.dueCurrent), n.nodeId + " 候选不早于现有");
  }
  assert.deepEqual(r.nodes.map((n) => n.nodeId), ["a", "b", "c", "d", "e"], "按节点 id 排序，产物稳定");
  assert.deepEqual(r.next7Days.current, [1, 0, 0, 0, 0, 0, 0], "现有：a 在第 0 天到期");
  assert.deepEqual(r.next7Days.candidate, [0, 0, 0, 1, 0, 0, 0], "候选：b 推到第 3 天");
  assert.deepEqual(r.shiftDays, { min: 1, median: 8, max: 16 });
  assert.equal(r.asOf, NOW.toISOString());
});

test("确定性与隐私：同样输入两次结果逐字相同；输出里没有证据原文", () => {
  const states = [{ nodeId: "a", state: "secure", dueAt: at(22), title: "标题" }];
  const r1 = compareReviewCurves(states, { now: NOW }), r2 = compareReviewCurves(states, { now: NOW });
  assert.equal(JSON.stringify(r1), JSON.stringify(r2));
  const keys = Object.keys(r1.nodes[0]).sort();
  assert.deepEqual(keys, ["bucketCandidate", "bucketCurrent", "dueCandidate", "dueCurrent", "nodeId", "state", "title", "type"], "逐节点输出只有 id、状态与日期");
  assert.ok(compareReviewCurves([], { now: NOW }).shiftDays.median === null, "空账本不抛错");
});

test("只读脚本：两次运行产物逐字相同；账本逐字节不变；--now 生效；不带 --now 不读系统时钟", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-rc-"));
  const vaultDir = path.join(dataDir, "vault");
  fs.cpSync(path.join(ROOT, "vault"), vaultDir, { recursive: true });
  const createdAt = "2026-12-20T08:00:00.000Z";
  appendEvidence([{
    dedupeKey: "local|review-curve|1", conceptId: "phy.grav.distance_inverse_square", sourceType: "guide_step", sourceRef: {},
    outcome: "correct", independence: "independent", strength: 1, confidence: 0.9, quote: "秘密原话", status: "confirmed", verification: "auto", createdAt,
  }], { dataDir });
  const ledger = path.join(dataDir, "learners", "local", "evidence.jsonl");
  const before = fs.readFileSync(ledger);
  const run = (out, extra = []) => spawnSync(process.execPath, [SCRIPT, "--out", out, "--data-dir", dataDir, "--vault-dir", vaultDir, ...extra],
    { cwd: ROOT, env: { ...process.env, DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir }, encoding: "utf8" });
  const out1 = path.join(dataDir, "out1"), out2 = path.join(dataDir, "out2");
  const r1 = run(out1, ["--now", "2026-12-22T10:00:00.000Z"]), r2 = run(out2, ["--now", "2026-12-22T10:00:00.000Z"]);
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(r2.status, 0, r2.stderr);
  for (const f of ["review-curve-compare.json", "review-curve-compare.md"]) {
    assert.equal(fs.readFileSync(path.join(out2, f), "utf8"), fs.readFileSync(path.join(out1, f), "utf8"), f + " 两次运行逐字相同");
  }
  assert.ok(fs.readFileSync(ledger).equals(before), "账本逐字节不变");
  const json1 = fs.readFileSync(path.join(out1, "review-curve-compare.json"), "utf8");
  const rep = JSON.parse(json1);
  assert.equal(rep.asOf, "2026-12-22T10:00:00.000Z", "--now 生效");
  assert.equal(rep.sample.evidence, 1);
  assert.ok(!json1.includes("秘密原话") && !fs.readFileSync(path.join(out1, "review-curve-compare.md"), "utf8").includes("秘密原话"), "产物不含证据原文");
  const rep1 = buildReport({ dataDir, vaultDir, now: "2026-12-22T10:00:00.000Z" });
  assert.equal(JSON.stringify(rep1), JSON.stringify(rep), "直接调用与命令行产物一致");
  const md = renderMarkdown(rep);
  assert.ok(md.includes("不改调度") && md.includes("现有 0/1/2/7/14") && md.includes("候选 1/3/7/15/30") && md.includes("这份对比没有回答的"), "报告写明只读、两条曲线与局限");
  const out3 = path.join(dataDir, "out3");
  const r3 = run(out3);
  assert.equal(r3.status, 0, r3.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out3, "review-curve-compare.json"), "utf8")).asOf, createdAt, "不带 --now：截至时刻 = 最新一条证据的时间");
  assert.equal(fs.readFileSync(ledger).toString(), before.toString(), "第三次运行后账本仍不变");
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--bogus"], { cwd: ROOT, encoding: "utf8" }).status, 1, "不认识的参数直接报错退出");
});
