// HS 演示机制彩排脚本：参数解析、通过判定，以及「导入不会自己开跑」的测试。
// 真跑一遍要起无头浏览器（约 1 分钟），不放进 npm run check；命令：node scripts/demo-rehearse.mjs
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs, judge, checkReadiness, TIMINGS } from "../scripts/demo-rehearse.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "demo-rehearse.mjs");
const good = () => Object.fromEntries(TIMINGS.map((k) => [k, 100]));
// 假的接口：按路径后缀返回预备好的数据；值是 Error 就当连接失败
const fakeFetch = (routes) => async (url) => {
  const key = Object.keys(routes).find((k) => String(url).endsWith(k));
  if (!key) return { ok: false, status: 404 };
  if (routes[key] instanceof Error) throw routes[key];
  return { ok: true, status: 200, json: async () => routes[key] };
};
const readyInstance = () => ({
  "/api/config": { mockLocked: true, demoActive: false, hasKey: false, lang: "zh" },
  "/api/graph": { nodes: [{ id: "a" }], reviewQueue: { items: [{}, {}] }, recentEvidence: [{}, {}, {}] },
  "/api/notebooks": [{ id: "n1", title: "月亮", mode: null, guide: null }, { id: "g1", title: "物理引导课", guide: "gravity" }],
});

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

test("参数：语言验证走法固定 1 遍并从中文开始；演示前自检的地址与报告位置", () => {
  const lang = parseArgs(["--scenario", "lang", "--runs", "5", "--lang", "en"]);
  assert.equal(lang.scenario, "lang");
  assert.equal(lang.runs, 1, "语言验证固定 1 遍");
  assert.equal(lang.lang, "zh", "从中文配置开始");
  assert.equal(parseArgs(["--runs", "2"]).scenario, "demo", "默认走法不变");
  assert.throws(() => parseArgs(["--scenario", "other"]), /--scenario/);
  const check = parseArgs(["--check", "http://127.0.0.1:5178, http://127.0.0.1:5179"]);
  assert.deepEqual(check.check, ["http://127.0.0.1:5178", "http://127.0.0.1:5179"], "多个地址用逗号分隔");
  assert.equal(check.out, path.join(ROOT, "tmp", "demo-readiness.json"), "自检报告不占用彩排报告的位置");
  assert.equal(parseArgs(["--check", "http://x", "--out", "tmp/a.json"]).out, path.join(ROOT, "tmp", "a.json"), "指定了就按要求写");
  assert.throws(() => parseArgs(["--check", "5178"]), /--check/, "地址要带协议");
  assert.throws(() => parseArgs(["--check", "http://x", "--scenario", "lang"]), /不能和 --scenario/);
});

test("演示前自检：连不上、没回应来源、地图没数据都算不过；都齐了才算过", async () => {
  const down = await checkReadiness("http://127.0.0.1:1/", fakeFetch({ "/api/config": new Error("connection refused") }));
  assert.equal(down.ok, false);
  assert.deepEqual(down.rows.map((r) => r.name), ["服务在线"], "连不上就不再往下查");

  const noSource = await checkReadiness("http://h", fakeFetch({ "/api/config": { mockLocked: false, demoActive: false, hasKey: false } }));
  assert.equal(noSource.ok, false);
  assert.equal(noSource.rows.find((r) => r.name === "AI 有回应来源").ok, false, "没 Key 也没进演示");

  const empty = await checkReadiness("http://h", fakeFetch({ ...readyInstance(), "/api/graph": { nodes: [], reviewQueue: { items: [] }, recentEvidence: [] } }));
  assert.equal(empty.ok, false);
  assert.equal(empty.rows.find((r) => r.name === "今日复习至少 1 项").detail.includes("demo:seed"), true, "提示下一步");

  const ok = await checkReadiness("http://h/", fakeFetch(readyInstance()));
  assert.equal(ok.ok, true);
  assert.equal(ok.base, "http://h", "去掉末尾斜杠");
  assert.equal(ok.rows.length, 7);
  assert.ok(ok.rows.every((r) => r.ok), JSON.stringify(ok.rows));
  assert.equal(ok.rows.find((r) => r.name === "有可预开的课堂笔记本").detail, "月亮", "引导课本不算可预开的课堂笔记本");

  const realKey = await checkReadiness("http://h", fakeFetch({ ...readyInstance(), "/api/config": { mockLocked: false, demoActive: false, hasKey: true } }));
  assert.equal(realKey.rows.find((r) => r.name === "AI 有回应来源").ok, true);
  assert.match(realKey.rows.find((r) => r.name === "AI 有回应来源").detail, /提醒/, "真实模型模式给出提醒");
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
