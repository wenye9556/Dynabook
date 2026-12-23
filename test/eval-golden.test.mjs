// 第四轮 T4 · golden set 评测（scripts/eval-golden.mjs）的回归测试。
// 真起临时服务（脚本自己起：临时数据目录 + vault 副本 + 随机端口，不碰真实 data/ 与 vault/）；不联网；确定性。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PROMPT_VERSION, DIAGNOSE } from "../prompts.mjs";
import { loadVault } from "../lib/vault.mjs";
import {
  QUESTIONS, LEGAL_TURN_OPS, LEGAL_ROAM_TOOLS, parseTurnStream, judgeOps, judgeGuideReply, checkImmutability,
} from "../scripts/eval-golden.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmpOut = (name) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-eval-test-")), name);
function runEval(outFile, env = {}) {
  const r = spawnSync(process.execPath, ["scripts/eval-golden.mjs", "--out", outFile], { cwd: ROOT, env: { ...process.env, EVAL_GOLDEN_FAULT: "", ...env }, encoding: "utf8", timeout: 120000 });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}

test("eval golden: the 20-question set covers three subjects and every target is a real vault node", () => {
  assert.equal(QUESTIONS.length, 20, "总数 20 题");
  const bySubject = {}; for (const q of QUESTIONS) bySubject[q.subject] = (bySubject[q.subject] || 0) + 1;
  assert.deepEqual(bySubject, { physics: 8, chemistry: 6, history: 6 }, "科目 × 意图分布与任务书一致");
  const ids = new Set(loadVault().byId.keys());
  for (const q of QUESTIONS) {
    assert.ok(ids.has(q.target), `第 ${q.n} 题的考什么（${q.target}）必须是 vault 里的真实节点`);
    assert.ok(q.question.trim() && q.goldenSources.length === 3, `第 ${q.n} 题要带问题与 golden 期望`);
  }
  assert.equal(new Set(QUESTIONS.map((q) => q.n)).size, 20, "题号不重复");
  assert.equal(QUESTIONS.filter((q) => q.target.startsWith("mis.")).length, 6, "含 6 个误解目标");
});

test("eval golden: mock run passes all 20 questions and two runs are byte-identical", () => {
  const a = tmpOut("a.json"), b = tmpOut("b.json");
  const r1 = runEval(a), r2 = runEval(b);
  assert.equal(r1.status, 0, r1.stdout.slice(-800) + r1.stderr.slice(-400));
  assert.equal(r2.status, 0, r2.stdout.slice(-800));
  const bytes1 = fs.readFileSync(a), bytes2 = fs.readFileSync(b);
  assert.ok(bytes1.equals(bytes2), "mock 下两次运行逐字节一致（报告里不含时间与随机 id）");
  const report = JSON.parse(bytes1.toString("utf8"));
  assert.equal(report.schema, "dynabook.eval-golden.v1");
  assert.equal(report.mode, "mock");
  assert.equal(report.promptVersion, PROMPT_VERSION, "报告输出 prompts.mjs 的版本常量");
  assert.equal(report.diagnoseVersion, DIAGNOSE.version);
  assert.equal(report.questions, 20);
  assert.equal(report.passed, 20);
  assert.equal(report.failed, 0);
  assert.deepEqual(report.violations, []);
  assert.deepEqual(report.immutability, { ledgerUnchanged: true, learnerFilesUnchanged: true, masteryUnchanged: true });
  assert.equal(report.items.length, 20);
  for (const it of report.items) {
    assert.ok(it.assertions.length >= 6 && it.assertions.every((x) => x.ok), `第 ${it.n} 题的断言全部通过`);
    assert.ok(it.guide.sources.length === 3 && it.guide.textHead.length > 0, `第 ${it.n} 题有 golden 检索结果`);
    assert.ok(it.turn.ops >= 1 && it.turn.opTypes.every((t) => LEGAL_TURN_OPS.includes(t)), `第 ${it.n} 题的动作都在词表里`);
  }
  assert.equal(report.turn.start.parseable, true);
  assert.equal(report.turn.start.vocabLegal, true);
  assert.ok(report.turn.start.types === undefined && report.turn.start.opTypes.some((t) => t === "plan" || t === "see"), "开场回合覆盖到剧本动作");
  assert.equal(report.roam.legal, true);
  assert.ok(LEGAL_ROAM_TOOLS.includes(report.roam.tool));
});

test("eval golden: any protocol violation makes the exit code non-zero and is listed in the report", () => {
  // 退出码与违规记录的耦合证一次（bad_op）；bad_json / bad_guide 的判定由下面第 4 项的纯函数测试覆盖
  for (const [fault, expect] of [["bad_op", "turn-vocab"]]) {
    const out = tmpOut(fault + ".json");
    const r = runEval(out, { EVAL_GOLDEN_FAULT: fault });
    assert.equal(r.status, 1, `${fault} 应让退出码为 1（实际 ${r.status}）`);
    const report = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.ok(report.violations.some((v) => v.n === 1 && v.check === expect), `${fault} 应记一条第 1 题的「${expect}」违规：${JSON.stringify(report.violations)}`);
    assert.equal(report.passed, 19);
    assert.equal(report.failed, 1);
  }
});

test("eval golden: judges catch malformed streams, illegal ops, guide drift and any change to the ledger or mastery snapshot", () => {
  // 动作流：读不懂的一行 / 不在词表里的动作
  const sse = (obj) => `event: delta\ndata: ${JSON.stringify({ t: obj })}\n\nevent: done\ndata: {}\n\n`;
  const good = parseTurnStream(sse('{"op":"see","text":"x"}\n{"op":"write","text":"y"}\n'));
  assert.equal(good.parseError, null); assert.equal(good.ops.length, 2); assert.ok(good.done); assert.equal(judgeOps(good.ops).ok, true);
  const broken = parseTurnStream(`event: delta\ndata: ${JSON.stringify({ t: '{"op":"see",,}\n' })}\n\n`);
  assert.match(broken.parseError, /读不懂/);
  assert.deepEqual(judgeOps([{ op: "see" }, { op: "warp" }]), { ok: false, count: 2, types: ["see", "warp"], bad: ["warp"] });
  assert.equal(LEGAL_TURN_OPS.includes("draw"), true);
  // 引导回复：结构不对 / golden 漂移
  const q = QUESTIONS[0];
  assert.deepEqual(judgeGuideReply({ text: q.goldenTextHead + "…", sources: q.goldenSources, model: "本地资料" }, q), { shape: true, golden: true, sources: q.goldenSources, textHead: (q.goldenTextHead + "…").slice(0, 40), model: "本地资料" });
  assert.equal(judgeGuideReply({ text: "", sources: [], model: "x" }, q).shape, false);
  assert.equal(judgeGuideReply({ text: q.goldenTextHead + "…", sources: ["别的来源"], model: "本地资料" }, q).golden, false);
  assert.equal(judgeGuideReply({ text: "改了开头的检索结果……", sources: q.goldenSources, model: "本地资料" }, q).golden, false);
  // 不变量：账本变了一个字节 / 掌握度投影变了 / 多了文件，都要抓出来
  const base = { ledger: '{"id":"e1"}\n', files: ["evidence.jsonl"], mastery: '{"states":{}}' };
  assert.deepEqual(checkImmutability(base, { ...base }), { ledgerUnchanged: true, learnerFilesUnchanged: true, masteryUnchanged: true });
  assert.equal(checkImmutability(base, { ...base, ledger: base.ledger + '{"id":"e2"}\n' }).ledgerUnchanged, false);
  assert.equal(checkImmutability(base, { ...base, mastery: '{"states":{"a":1}}' }).masteryUnchanged, false);
  assert.equal(checkImmutability(base, { ...base, files: ["assignments.json", "evidence.jsonl"] }).learnerFilesUnchanged, false);
});
