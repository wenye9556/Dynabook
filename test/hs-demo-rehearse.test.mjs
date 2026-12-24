// HS 演示机制彩排脚本：参数解析、通过判定，以及「导入不会自己开跑」的测试。
// 真跑一遍要起无头浏览器（约 1 分钟），不放进 npm run check；命令：node scripts/demo-rehearse.mjs
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs, judge, TIMINGS } from "../scripts/demo-rehearse.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "demo-rehearse.mjs");
const good = () => Object.fromEntries(TIMINGS.map((k) => [k, 100]));

test("参数：默认值、覆盖与拒绝不认识的值", () => {
  const d = parseArgs([]);
  assert.equal(d.runs, 3);
  assert.equal(d.lang, "zh");
  assert.equal(d.window, "1440,900");
  assert.equal(d.out, path.join(ROOT, "reports", "demo-rehearsal.json"), "默认写到仓库的报告位置");
  assert.equal(d.shots, null);
  const a = parseArgs(["--runs", "1", "--lang", "en", "--window", "1200,1000", "--out", "tmp/x.json", "--shots", "tmp/shots"]);
  assert.equal(a.runs, 1);
  assert.equal(a.lang, "en");
  assert.equal(a.window, "1200,1000");
  assert.equal(a.out, path.join(ROOT, "tmp", "x.json"));
  assert.equal(parseArgs(["--help"]).help, true);
  assert.throws(() => parseArgs(["--runs", "0"]), /--runs/);
  assert.throws(() => parseArgs(["--runs", "abc"]), /--runs/);
  assert.throws(() => parseArgs(["--lang", "fr"]), /--lang/);
  assert.throws(() => parseArgs(["--window", "1440x900"]), /--window/);
  assert.throws(() => parseArgs(["--bogus"]), /不认识的参数/);
});

test("通过判定：每一步都有耗时、最近证据第一条是刚写的、接受建议出现过、诊断卡有步骤、0 console 错误", () => {
  const base = { ...good(), recentTopIsNew: true, ghostAfterReply: true, diagHasSteps: true, consoleErrors: [] };
  assert.equal(judge(base), true);
  for (const k of TIMINGS) assert.equal(judge({ ...base, [k]: null }), false, k + " 缺了就不算通过");
  assert.equal(judge({ ...base, recentTopIsNew: false }), false, "最近证据第一条不是刚写的那句");
  assert.equal(judge({ ...base, ghostAfterReply: false }), false, "回应后没有出现接受建议");
  assert.equal(judge({ ...base, diagHasSteps: false }), false, "诊断卡没有步骤行");
  assert.equal(judge({ ...base, consoleErrors: ["console.error: x"] }), false, "有 console 错误");
  assert.equal(judge({ ...base, consoleErrors: undefined }), false, "没采到 console 也算不过");
});

test("导入不会自己开跑；--help 打印用法并以 0 退出；参数不对以 1 退出", () => {
  const help = spawnSync(process.execPath, [SCRIPT, "--help"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /node scripts\/demo-rehearse\.mjs/);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--bogus"], { cwd: ROOT, encoding: "utf8" }).status, 1);
});
