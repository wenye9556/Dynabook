// 第四轮 T3 · 学情诊断（lib/agent-diagnose.mjs + POST /api/agent/diagnose + 地图页的诊断卡）。
// 进程内的用例：临时数据目录 + vault 副本 + 注入的假模型（不联网、确定性）。
// 真起服务的用例：照 test/p0-demo-seed.test.mjs / test/red-lines.test.mjs 的写法——临时数据目录 + vault 副本 + 随机端口。
// 全程不碰真实 data/ 与 vault/。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { seedDemo } from "../lib/demo-seed.mjs";
import { readProjected } from "../lib/evidence.mjs";
import { loadVault } from "../lib/vault.mjs";
import { runDiagnose, verifyDiagnosis, DIAGNOSE_STEPS, MAX_DIAGNOSE_STEPS, DIAGNOSE_ERR } from "../lib/agent-diagnose.mjs";
import { validateAssignmentPack } from "../public/p0-validate.js";
import { STR } from "../public/i18n-p0.js";
import { DIAGNOSE } from "../prompts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NOW = "2026-12-23T08:00:00Z";   // 进程内用例的固定「现在」：演示种子的时间都相对它，结果可复现
const SERVER_STEPS = ["collect", "diagnose", "verify", "plan"];   // 服务端执行的四步；第五步「呈现」在浏览器里

// 整个 vault 的临时副本（含 _staging 目录结构）：演示种子会往 _staging/proposals.json 写提案，不能落到真实 vault
function copyVault() {
  const d = tmp("dynabook-diag-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}
// 一套独立的临时环境：{ dataDir, vaultDir, learnerDir, ledger }，顺手种上演示数据
function seeded(prefix = "dynabook-diag-") {
  const dataDir = tmp(prefix), vaultDir = copyVault();
  seedDemo({ dataDir, vaultDir, now: new Date(NOW) });
  const learnerDir = path.join(dataDir, "learners", "local");
  return { dataDir, vaultDir, learnerDir, ledger: path.join(learnerDir, "evidence.jsonl") };
}
const listFiles = (dir) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out.push(path.relative(dir, f)); } };
  walk(dir);
  return out.sort();
};
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
function startServer(port, dataDir, vaultDir, { mock = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", ...(mock ? ["--mock"] : [])], {
      cwd: ROOT,
      // 清掉环境里的 Key：有没有 Key 只看 data/config.json 与环境变量，测试里两者都为空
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
  const res = await fetch(base + urlPath, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const cleanup = (...dirs) => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } };

// 诊断结果里引用的每条证据，都要能在真实账本里找到，且属于所说的那个知识点、状态原样
function assertTraceable(result, items) {
  const byId = new Map(items.map((e) => [e.id, e]));
  for (const entry of [...result.weakPoints, ...result.misconceptions]) {
    assert.ok(entry.evidence.length >= 1, `${entry.conceptId} 至少引用一条证据`);
    for (const ev of entry.evidence) {
      const item = byId.get(ev.id);
      assert.ok(item, `引用的证据 ${ev.id} 必须真实存在于账本`);
      assert.equal(item.conceptId, entry.conceptId, `证据 ${ev.id} 必须属于所说的知识点`);
      assert.equal(ev.status, item.status, "证据状态原样带出，不改写");
      assert.ok(!["rejected", "superseded"].includes(item.status), "已驳回 / 已更新的证据不能当依据");
    }
    assert.equal(entry.confirmedCount, entry.evidence.filter((e) => e.status === "confirmed").length);
    assert.equal(entry.suggestedCount, entry.evidence.filter((e) => e.status === "suggested").length);
  }
}

test("T3 ① verify: citations that cannot be traced are removed whole and counted in filtered", () => {
  const nodes = [
    { id: "phy.a", type: "concept", title: "A" },
    { id: "phy.b", type: "concept", title: "B" },
    { id: "mis.a", type: "misconception", title: "误解：A 的错法" },
  ];
  const ev = (id, conceptId, status, outcome = "correct") => ({ id, conceptId, status, sourceType: "guide_step", outcome, quote: id, createdAt: "2026-12-20T00:00:00.000Z" });
  const ledger = [ev("ev_a1", "phy.a", "confirmed"), ev("ev_b1", "phy.b", "confirmed"), ev("ev_mis1", "mis.a", "confirmed", "triggered"), ev("ev_rej", "phy.b", "rejected")];
  const ctx = { nodes, ledger, summary: { states: { "mis.a": { state: "misconception", resolutionCount: 0 } } } };
  const raw = {
    summary: "总览",
    weakPoints: [
      { conceptId: "phy.a", severity: "high", reason: "站得住的一条", evidenceIds: ["ev_a1", "ev_a1"] },
      { conceptId: "phy.a", severity: "low", reason: "重复的一条", evidenceIds: ["ev_a1"] },
      { conceptId: "phy.b", severity: "high", reason: "编了一个证据", evidenceIds: ["ev_nope"] },
      { conceptId: "phy.b", severity: "high", reason: "证据是别的知识点的", evidenceIds: ["ev_a1"] },
      { conceptId: "phy.b", severity: "high", reason: "拿已驳回的证据当依据", evidenceIds: ["ev_rej"] },
      { conceptId: "phy.ghost", severity: "high", reason: "知识点不存在", evidenceIds: ["ev_a1"] },
      { conceptId: "phy.b", severity: "high", reason: "一条证据都没引", evidenceIds: [] },
      { conceptId: "mis.a", severity: "high", reason: "把误解塞进薄弱点", evidenceIds: ["ev_mis1"] },
      { conceptId: "phy.b", severity: "high", reason: "", evidenceIds: ["ev_b1"] },
    ],
    misconceptions: [
      { conceptId: "mis.a", status: "resolved", reason: "模型说已解除", evidenceIds: ["ev_mis1"] },
      { conceptId: "phy.a", status: "active", reason: "把知识点当误解", evidenceIds: ["ev_a1"] },
      { conceptId: "mis.a", status: "active", reason: "重复", evidenceIds: ["ev_mis1"] },
      { conceptId: "mis.a", status: "active", reason: "编了一个证据", evidenceIds: ["ev_zzz"] },
    ],
    reviewSequence: [
      { conceptId: "phy.a", taskType: "explain", title: "t1", prompt: "p1", successCriteria: "c1", why: "w1" },
      { conceptId: "nope", taskType: "quiz", prompt: "p2" },
      { conceptId: "phy.b", taskType: "quiz", prompt: "" },
      { conceptId: "phy.b", taskType: "bogus", prompt: "p3" },
      { conceptId: "phy.b", taskType: "quiz", prompt: "重复" },
    ],
  };
  const v = verifyDiagnosis(raw, ctx);
  // 无法溯源而整条剔除：薄弱点 7 条（编造 / 别人的 / 已驳回 / 知识点不存在 / 没引 / 误放入薄弱点 / 没理由）+ 误解 2 条（不是误解节点 / 编造）
  assert.equal(v.filtered, 9);
  // 落不了地的另算：重复的薄弱点 1、重复的误解 1、复习序列里知识点不存在 / 没任务语 / 重复 3
  assert.equal(v.dropped, 5);
  assert.deepEqual(v.weakPoints.map((w) => [w.conceptId, w.severity, w.evidence.map((e) => e.id)]), [["phy.a", "high", ["ev_a1"]]], "站得住的那条留着，重复引用去重");
  assert.equal(v.weakPoints[0].title, "A", "标题取知识库的，不采信模型给的");
  assert.deepEqual(v.misconceptions.map((m) => [m.conceptId, m.status, m.evidence.map((e) => e.id)]), [["mis.a", "active", ["ev_mis1"]]], "误解是否仍在按规则算：模型说 resolved 也不算");
  assert.deepEqual(v.reviewSequence.map((r) => [r.conceptId, r.taskType, r.title, r.prompt]), [["phy.a", "explain", "t1", "p1"], ["phy.b", "explain", "B", "p3"]], "任务类型不合法退回 explain，标题缺省用知识点标题");
  // 给的「诊断」根本不是一份结构化结果 → 结构化失败（failed），不是裸异常
  for (const garbage of ["text", 42, null, [], undefined]) {
    assert.throws(() => verifyDiagnosis(garbage, ctx), (e) => e.reason === "failed" && e.status === 502 && e.step === "verify" && e.message === DIAGNOSE_ERR.zh.failed);
    assert.throws(() => verifyDiagnosis(garbage, ctx, { lang: "en" }), (e) => e.message === DIAGNOSE_ERR.en.failed);
  }
  // 纯函数：不改动输入
  assert.equal(raw.weakPoints.length, 9);
  assert.equal(raw.misconceptions[0].status, "resolved");
  assert.equal(ledger.length, 4);
});

test("T3 ④ suggested is never treated as confirmed: counts, labels and the data handed to the model all keep the two apart", async () => {
  const env = seeded();
  try {
    const items = readProjected({ dataDir: env.dataDir }).items;
    const confirmed = items.find((e) => e.conceptId === "phy.grav.joint_change" && e.status === "confirmed" && e.sourceType === "guide_step");
    const suggested = items.find((e) => e.conceptId === "phy.grav.joint_change" && e.status === "suggested");
    const pendingOnly = items.find((e) => e.conceptId === "chem.solubility.dispersion_vs_dissolution" && e.status === "suggested");
    const triggered = items.find((e) => e.conceptId === "mis.phy.distance_linear" && e.outcome === "triggered");
    for (const [name, e] of Object.entries({ confirmed, suggested, pendingOnly, triggered })) assert.ok(e, `演示数据里应当有 ${name}`);
    assert.equal(confirmed.status, "confirmed");
    assert.equal(suggested.status, "suggested");
    const seen = [];
    const callModel = async ({ summary, lang }) => {
      seen.push({ summary, lang });
      return {
        summary: "总览",
        weakPoints: [
          { conceptId: "phy.grav.joint_change", severity: "high", reason: "一条里既有已确认也有待确认", evidenceIds: [confirmed.id, suggested.id] },
          { conceptId: "chem.solubility.dispersion_vs_dissolution", severity: "low", reason: "只有待确认的建议", evidenceIds: [pendingOnly.id] },
        ],
        misconceptions: [{ conceptId: "mis.phy.distance_linear", status: "resolved", reason: "模型声称误解已解除", evidenceIds: [triggered.id] }],
        reviewSequence: [],
      };
    };
    const result = await runDiagnose({ dataDir: env.dataDir, vaultDir: env.vaultDir, now: NOW, days: 7, lang: "zh", callModel });
    // 给模型看的汇总：已确认 / 待确认各数各的（演示数据 24 + 3 = 27），suggested 的 status 原样
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].summary.counts, { recent: 27, confirmed: 24, suggested: 3 });
    assert.equal(seen[0].summary.recentEvidence.find((e) => e.id === suggested.id).status, "suggested");
    assert.equal(seen[0].summary.recentEvidence.find((e) => e.id === confirmed.id).status, "confirmed");
    // 结果里每条证据的状态与账本一致；已确认 / 待确认分开计数
    assertTraceable(result, items);
    assert.equal(result.weakPoints[0].confirmedCount, 1);
    assert.equal(result.weakPoints[0].suggestedCount, 1);
    assert.equal(result.weakPoints[0].onlyPending, false, "只要有一条已确认，就不算「全是待确认」");
    assert.deepEqual(result.weakPoints[1].evidence.map((e) => e.status), ["suggested"]);
    assert.equal(result.weakPoints[1].confirmedCount, 0, "待确认的建议不能被数成已确认");
    assert.equal(result.weakPoints[1].suggestedCount, 1);
    assert.equal(result.weakPoints[1].onlyPending, true, "依据全是待确认的建议：前端据此标出来");
    // 误解是否仍在由规则决定：账本里它仍在，模型说 resolved 不算
    assert.equal(result.misconceptions[0].status, "active");
    assert.equal(/resolved/.test(JSON.stringify(result.misconceptions)), false);
    // 一条依据都引不到的诊断整条剔除，并计入 filtered
    const onlyPendingAsConfirmed = await runDiagnose({
      dataDir: env.dataDir, vaultDir: env.vaultDir, now: NOW, callModel: async () => ({ weakPoints: [{ conceptId: "chem.solubility.dispersion_vs_dissolution", reason: "把待确认说成已确认", evidenceIds: [pendingOnly.id, "ev_made_up"] }], misconceptions: [], reviewSequence: [] }),
    });
    assert.equal(onlyPendingAsConfirmed.weakPoints.length, 0);
    assert.equal(onlyPendingAsConfirmed.filtered, 1);
    assert.equal(result.filtered, 0);
    assert.equal(result.dropped, 0);
  } finally { cleanup(env.dataDir, env.vaultDir); }
});

test("T3 ② step limit and timeout end in a structured failure, never a bare exception, and the run stays read-only", async () => {
  assert.equal(MAX_DIAGNOSE_STEPS, 5);
  assert.deepEqual([...DIAGNOSE_STEPS], ["collect", "diagnose", "verify", "plan", "present"]);
  const env = seeded();
  const opts = { dataDir: env.dataDir, vaultDir: env.vaultDir, now: NOW, days: 7 };
  const filesBefore = listFiles(env.dataDir);
  const ledgerBefore = fs.readFileSync(env.ledger, "utf8");
  const inRange = (e) => e.stepCount <= MAX_DIAGNOSE_STEPS && e.steps.every((s, i) => DIAGNOSE_STEPS[i] === s);
  try {
    // 超时：模型一直不回（认取消信号的、和完全不认的两种），整次请求按上限停下
    const polite = ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    const stubborn = () => new Promise(() => {});
    for (const slow of [polite, stubborn]) {
      await assert.rejects(runDiagnose({ ...opts, callModel: slow, timeoutMs: 40 }), (e) =>
        e.reason === "timeout" && e.status === 504 && e.message === DIAGNOSE_ERR.zh.timeout && e.step === "diagnose" && inRange(e) && e.stepCount === 2 && e.detail instanceof Error);
    }
    // 报错语言跟随 lang；学习者语言里没有技术词
    await assert.rejects(runDiagnose({ ...opts, lang: "en", callModel: stubborn, timeoutMs: 30 }), (e) => e.reason === "timeout" && e.message === DIAGNOSE_ERR.en.timeout);
    for (const lang of ["zh", "en"]) for (const msg of Object.values(DIAGNOSE_ERR[lang])) assert.doesNotMatch(msg, /abort|signal|timeout|ms\b|Error|stack/i);
    // 步数上限：上限设为 1，跑完第 1 步就停，返回结构化失败，已走步数不超过上限
    await assert.rejects(runDiagnose({ ...opts, callModel: async () => ({}), maxSteps: 1 }), (e) => e.reason === "stepLimit" && e.status === 500 && e.steps.join(",") === "collect" && e.stepCount === 1 && e.message === DIAGNOSE_ERR.zh.stepLimit);
    await assert.rejects(runDiagnose({ ...opts, callModel: async () => ({ weakPoints: "x" }), maxSteps: 2 }), (e) => e.reason === "stepLimit" && e.steps.join(",") === "collect,diagnose" && e.stepCount === 2);
    // 上限最高就是 5：传 99 也按 5 算，四步正常走完，不会误报 stepLimit
    const capped = await runDiagnose({ ...opts, callModel: async () => ({}), maxSteps: 99 });
    assert.equal(capped.ok, true);
    assert.deepEqual(capped.steps, SERVER_STEPS);
    // 模型抛错 / 回的不是结构：failed，原始报错只放在 detail 里
    await assert.rejects(runDiagnose({ ...opts, callModel: async () => { throw new Error("boom https://vendor.example/v1 key=sk-secret"); } }), (e) =>
      e.reason === "failed" && e.status === 502 && e.message === DIAGNOSE_ERR.zh.failed && !/boom|vendor|sk-/.test(e.message) && /boom/.test(String(e.detail?.message)) && e.steps.join(",") === "collect,diagnose");
    for (const garbage of ["not json", 42, null]) {
      await assert.rejects(runDiagnose({ ...opts, callModel: async () => garbage }), (e) => e.reason === "failed" && e.status === 502 && inRange(e));
    }
    // 下游断开：外部取消信号 → aborted（响应已无人接收，不假装成功）
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 20);
    await assert.rejects(runDiagnose({ ...opts, callModel: stubborn, signal: ac.signal, timeoutMs: 5000 }), (e) => e.reason === "aborted" && e.status === 499);
    // 正常走完：四步各记下名字，步数 ≤ 5；没给复习建议时没有任务包
    const ok = await runDiagnose({ ...opts, callModel: async () => ({ summary: "s", weakPoints: [], misconceptions: [], reviewSequence: [] }) });
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.steps, SERVER_STEPS);
    assert.ok(ok.stepCount <= MAX_DIAGNOSE_STEPS);
    assert.equal(ok.assignmentPack, null);
    assert.equal(ok.demo, false);
    assert.equal(ok.promptVersion, DIAGNOSE.version);
  } finally {
    // 只读：账本一个字节不变；数据目录里没有多出任何文件（任务、掌握度快照、调试日志都没有）
    assert.equal(fs.readFileSync(env.ledger, "utf8"), ledgerBefore, "账本只读，诊断不追加");
    assert.deepEqual(listFiles(env.dataDir), filesBefore, "诊断不落任何盘");
    cleanup(env.dataDir, env.vaultDir);
  }
});

test("T3 empty window: with no evidence in the window the machine stops after collect, calls no model and says so honestly", async () => {
  const dataDir = tmp("dynabook-diag-empty-"), vaultDir = copyVault();
  let calls = 0;
  const spy = async () => { calls++; return {}; };
  try {
    // 一条证据都没有：如实回空，不调模型
    const none = await runDiagnose({ dataDir, vaultDir, now: NOW, days: 7, callModel: spy });
    assert.equal(none.ok, true);
    assert.equal(none.empty, true);
    assert.equal(none.reason, "noEvidence");
    assert.deepEqual(none.steps, ["collect"]);
    assert.deepEqual(none.counts, { recent: 0, confirmed: 0, suggested: 0 });
    assert.equal(calls, 0);
    // 有证据，但都在 7 天窗口之外：同样回空；窗口放宽到 30 天就纳进来
    seedDemo({ dataDir, vaultDir, now: new Date(new Date(NOW).getTime() - 12 * 86400000) });
    const old = await runDiagnose({ dataDir, vaultDir, now: NOW, days: 7, callModel: spy });
    assert.equal(old.empty, true);
    assert.equal(old.windowDays, 7);
    assert.equal(calls, 0);
    const wide = await runDiagnose({ dataDir, vaultDir, now: NOW, days: 30, callModel: async () => ({ weakPoints: [], misconceptions: [], reviewSequence: [] }) });
    assert.equal(wide.empty, false);
    assert.equal(wide.windowDays, 30);
    assert.ok(wide.counts.recent > 0);
    assert.deepEqual(wide.steps, SERVER_STEPS);
  } finally { cleanup(dataDir, vaultDir); }
});

test("T3 ③ demo replay end-to-end: --mock server → POST /api/agent/diagnose → every citation exists, two calls are identical", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const dataDir = tmp("dynabook-diag-mock-data-"), vaultDir = copyVault();
  const ledger = path.join(dataDir, "learners", "local", "evidence.jsonl");
  let child = await startServer(port, dataDir, vaultDir, { mock: true });
  try {
    const seededRes = await req(base, "POST", "/api/demo/seed");
    assert.equal(seededRes.status, 200);
    assert.ok(seededRes.data.appended > 0);
    const ledgerBefore = fs.readFileSync(ledger, "utf8");
    const first = await req(base, "POST", "/api/agent/diagnose", { days: 7 });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    const r = first.data;
    assert.equal(r.ok, true);
    assert.equal(r.empty, false);
    assert.equal(r.demo, true, "演示态如实标明");
    assert.deepEqual(r.steps, SERVER_STEPS, "每一步都记下名字");
    assert.ok(r.stepCount <= MAX_DIAGNOSE_STEPS);
    assert.equal(r.windowDays, 7);
    assert.equal(r.promptVersion, DIAGNOSE.version);
    // 一份完整的诊断：总览、薄弱点、误解判断、复习顺序、可直接提交的任务包
    assert.ok(typeof r.summary === "string" && r.summary.length > 10);
    assert.ok(r.weakPoints.length >= 2 && r.weakPoints.length <= 6);
    assert.ok(r.misconceptions.length >= 1);
    assert.ok(r.reviewSequence.length >= 2 && r.reviewSequence.length <= 5);
    assert.equal(r.filtered, 0, "回放引用的都是真实证据，不该有被剔除的");
    assert.equal(r.dropped, 0);
    // 引用的证据 id 都真实存在于账本、属于所说的知识点、状态原样（待确认仍是待确认）
    const items = readProjected({ dataDir, vaultDir }).items;
    assertTraceable(r, items);
    assert.ok(JSON.stringify(r).includes('"status":"suggested"'), "回放里引用到的待确认建议，状态原样是 suggested");
    assert.ok(r.weakPoints.some((w) => w.suggestedCount > 0 && w.confirmedCount > 0), "演示数据里有既含已确认又含待确认的条目");
    assert.ok(r.misconceptions.every((m) => m.status === "active"));
    // 任务包：现有任务结构，过现有校验；不带时间字段（同一份数据两次给出的包完全相同）
    assert.equal(r.assignmentPack.schemaVersion, "dynabook.assignment-pack.v1");
    assert.equal(r.assignmentPack.assignments.length, r.reviewSequence.length);
    assert.equal(validateAssignmentPack(r.assignmentPack, new Set(loadVault(vaultDir).byId.keys())).ok, true, "任务包必须能过现有校验");
    for (const a of r.assignmentPack.assignments) {
      assert.match(a.id, /^diag_[0-9a-f]{16}$/);
      assert.equal(a.createdBy.role, "system");
      assert.equal(a.status, "assigned");
      assert.ok(["explain", "compare", "experiment", "quiz"].includes(a.taskType));
      assert.equal(a.createdAt, undefined);
      assert.equal(a.dueAt, null);
    }
    // 同一份数据两次调用：结果完全相同
    const second = await req(base, "POST", "/api/agent/diagnose", { days: 7 });
    assert.equal(JSON.stringify(second.data), JSON.stringify(r));
    // 诊断过程不写账本、不落任务
    assert.equal(fs.readFileSync(ledger, "utf8"), ledgerBefore);
    assert.equal(fs.existsSync(path.join(dataDir, "learners", "local", "assignments.json")), false);
    // 界面语言随请求传上来：英文界面拿到英文的回放
    const en = await req(base, "POST", "/api/agent/diagnose", { days: 7, lang: "en" });
    assert.equal(en.status, 200);
    assert.match(en.data.summary, /records in this window/);
    assert.equal(en.data.assignmentPack.assignments[0].createdBy.name, "AI deskmate");
    // 换个界面语言：任务与知识点一一对应、id 相同（任务 id 只由知识点 + 任务类型决定），只有措辞随语言变
    assert.deepEqual(en.data.assignmentPack.assignments.map((a) => [a.id, a.conceptIds[0], a.taskType]), r.assignmentPack.assignments.map((a) => [a.id, a.conceptIds[0], a.taskType]));
    assert.notEqual(en.data.assignmentPack.assignments[0].prompt, r.assignmentPack.assignments[0].prompt);
    // 可选参数：天数越界按上限 / 默认值处理，不报错
    for (const days of [1, 30, 31, 0, "abc", null, -5]) {
      const x = await req(base, "POST", "/api/agent/diagnose", { days });
      assert.equal(x.status, 200, `days=${days}`);
      assert.ok(x.data.windowDays >= 1 && x.data.windowDays <= 30);
    }
    assert.ok((await req(base, "POST", "/api/agent/diagnose", { days: 3 })).data.counts.recent <= r.counts.recent, "窗口越短，纳入的证据越少");
  } finally {
    await stopServer(child);
    cleanup(dataDir, vaultDir);
  }
});

test("T3 ⑤ 「加入任务清单」goes through the existing task validation: a bad pack is rejected, a good one lands and shows up in the review queue", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const dataDir = tmp("dynabook-diag-tasks-"), vaultDir = copyVault();
  const learnerDir = path.join(dataDir, "learners", "local");
  const ledger = path.join(learnerDir, "evidence.jsonl"), assignmentsFile = path.join(learnerDir, "assignments.json");
  let child = await startServer(port, dataDir, vaultDir, { mock: true });
  try {
    await req(base, "POST", "/api/demo/seed");
    const ledgerBefore = fs.readFileSync(ledger, "utf8");
    const r = (await req(base, "POST", "/api/agent/diagnose", { days: 7 })).data;
    assert.equal(r.ok, true);
    assert.ok(r.assignmentPack?.assignments?.length >= 2);
    assert.equal(fs.existsSync(assignmentsFile), false, "诊断只生成任务包，不落盘");
    // 坏包：现有接口拒收，任务清单不受影响
    const clone = () => JSON.parse(JSON.stringify(r.assignmentPack));
    const badConcept = clone(); badConcept.assignments[0].conceptIds = ["nope.not_in_vault"];
    const badType = clone(); badType.assignments[0].taskType = "bogus";
    const badVersion = clone(); badVersion.schemaVersion = "dynabook.other.v9";
    const badPrompt = clone(); badPrompt.assignments[1].prompt = "";
    for (const [name, pack] of [["知识点不在知识库里", badConcept], ["任务类型不合法", badType], ["版本不对", badVersion], ["没有任务语", badPrompt]]) {
      const res = await req(base, "POST", "/api/assignments/import", pack);
      assert.equal(res.status, 400, name);
      assert.equal(fs.existsSync(assignmentsFile), false, `${name}：坏包一条都不落地`);
    }
    // 好包：经现有接口落地
    const good = await req(base, "POST", "/api/assignments/import", r.assignmentPack);
    assert.equal(good.status, 200, JSON.stringify(good.data));
    assert.equal(good.data.ok, true);
    assert.equal(good.data.imported, r.assignmentPack.assignments.length);
    assert.equal(good.data.skipped, 0);
    const saved = JSON.parse(fs.readFileSync(assignmentsFile, "utf8"));
    assert.equal(saved.assignments.length, r.assignmentPack.assignments.length);
    for (const a of saved.assignments) {
      assert.equal(a.status, "assigned");
      assert.ok(Number.isFinite(new Date(a.createdAt).getTime()), "创建时刻由导入那一侧补上");
      assert.equal(a.createdBy.role, "system");
      assert.deepEqual(a.resultEvidenceIds, []);
    }
    // 地图页与复习队列都能看到这些任务
    const graph = (await req(base, "GET", "/api/graph")).data;
    const inGraph = graph.reviewQueue.items.filter((i) => i.kind === "assignment" && i.id.startsWith("assignment:diag_"));
    assert.equal(inGraph.length, r.assignmentPack.assignments.length);
    assert.deepEqual(inGraph.map((i) => i.id).sort(), r.assignmentPack.assignments.map((a) => "assignment:" + a.id).sort());
    const queue = (await req(base, "GET", "/api/review/queue")).data;
    assert.equal(queue.items.filter((i) => i.kind === "assignment" && i.id.startsWith("assignment:diag_")).length, r.assignmentPack.assignments.length);
    // 任务包的 id 由内容决定：再提交一次全部按「已存在」跳过，不会堆出重复任务
    const again = await req(base, "POST", "/api/assignments/import", r.assignmentPack);
    assert.equal(again.data.imported, 0);
    assert.equal(again.data.skipped, r.assignmentPack.assignments.length);
    assert.equal(JSON.parse(fs.readFileSync(assignmentsFile, "utf8")).assignments.length, r.assignmentPack.assignments.length);
    // 再诊断一次给出的任务包与第一次相同（同样会被跳过）
    const rerun = (await req(base, "POST", "/api/agent/diagnose", { days: 7 })).data;
    assert.equal(JSON.stringify(rerun.assignmentPack), JSON.stringify(r.assignmentPack));
    // 从头到尾账本一个字节没变：诊断不写，导入任务也不写
    assert.equal(fs.readFileSync(ledger, "utf8"), ledgerBefore);
  } finally {
    await stopServer(child);
    cleanup(dataDir, vaultDir);
  }
});

test("T3 red lines: no key outside demo → clear 4xx in learner language (zh / en); an empty window is reported honestly as empty", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const dataDir = tmp("dynabook-diag-nokey-"), vaultDir = copyVault();
  let child = await startServer(port, dataDir, vaultDir, { mock: false });
  const TECHY = /DeepSeek|MiniMax|Claude|Anthropic|API|apiKey|JSON|http|\b40\d\b|Error|DEEPSEEK|--mock|环境变量/i;
  try {
    const cfg = (await req(base, "GET", "/api/config")).data;
    assert.equal(cfg.mock, false);
    assert.equal(cfg.hasKey, false);
    // 一条证据都没有：如实回空结果（没什么可诊断的），不需要 Key
    const empty = await req(base, "POST", "/api/agent/diagnose", { days: 7 });
    assert.equal(empty.status, 200);
    assert.equal(empty.data.ok, true);
    assert.equal(empty.data.empty, true);
    assert.deepEqual(empty.data.steps, ["collect"]);
    // 有证据、没有 Key、不是演示：明确的 4xx，学习者语言，带下一步
    await req(base, "POST", "/api/demo/seed");
    const zh = await req(base, "POST", "/api/agent/diagnose", { days: 7 });
    assert.equal(zh.status, 400);
    assert.equal(zh.data.ok, false);
    assert.equal(zh.data.reason, "noKey");
    assert.match(zh.data.error, /Key/);
    assert.match(zh.data.error, /设置/);
    assert.match(zh.data.error, /演示/);
    assert.doesNotMatch(zh.data.error, TECHY);
    assert.deepEqual(zh.data.steps, ["collect"], "没走到模型那一步就停了");
    // 界面语言随请求传上来
    const en = await req(base, "POST", "/api/agent/diagnose", { days: 7, lang: "en" });
    assert.equal(en.status, 400);
    assert.equal(en.data.reason, "noKey");
    assert.match(en.data.error, /key/i);
    assert.match(en.data.error, /Settings/);
    assert.match(en.data.error, /demo/);
    assert.doesNotMatch(en.data.error, TECHY);
    assert.equal(/[\u4e00-\u9fff]/.test(en.data.error), false);
    // 体积上限沿用现有做法：过大的请求体 413，报错也是学习者语言
    const big = await req(base, "POST", "/api/agent/diagnose", { days: 7, pad: "x".repeat(70 * 1024) });
    assert.equal(big.status, 413);
    assert.equal(/一次发来的内容太多/.test(big.data.error), true);
    assert.equal(fs.existsSync(path.join(dataDir, "learners", "local", "assignments.json")), false);
  } finally {
    await stopServer(child);
    cleanup(dataDir, vaultDir);
  }
});

test("T3 copy: every diag.* key used by the map page exists in both languages and stays learner language; the prompt constant carries its version and the two rules", () => {
  // map.js / map.html 里引用到的 diag.* key（静态字面量 + data-i18n）都必须在中英两份字典里
  const used = new Set();
  for (const f of ["map.js", "map.html"]) for (const m of fs.readFileSync(path.join(PUBLIC, f), "utf8").matchAll(/["'](diag\.[A-Za-z.]+)["']/g)) used.add(m[1]);
  assert.ok(used.size >= 30, `应扫描到足够多的 diag.* key（实际 ${used.size}）`);
  for (const k of used) { assert.ok(k in STR.zh, `缺中文 ${k}`); assert.ok(k in STR.en, `缺英文 ${k}`); }
  for (const k of Object.keys(STR.zh).filter((x) => x.startsWith("diag."))) assert.ok(k in STR.en, `缺英文 ${k}`);
  for (const k of ["diag.btn", "diag.add", "diag.keep", "diag.kept", "diag.errNoKey", "diag.errTimeout", "diag.errFailed", "diag.retry", "diag.loading", "diag.filtered", "diag.demoTag", "diag.onlyPending",
    "diag.mis.active", "diag.mis.resolved", "diag.mis.suspected", "diag.severity.high", "diag.severity.medium", "diag.severity.low"]) assert.ok(k in STR.zh && k in STR.en, k);
  const vals = (lang) => Object.entries(STR[lang]).filter(([k]) => k.startsWith("diag.")).map(([k, v]) => [k, typeof v === "function" ? v(3, 1, "x", "y") : v]);
  // 红线 11：按钮、卡片、按钮文案、提示的措辞里不得出现技术词
  const TECHY = /\b(agent|json|api|state machine|step|model|prompt|timeout|schema|localStorage|evidence id|token|DeepSeek|MiniMax|Claude)\b|状态机|模型|提示词|超时|字段|协议|端点/i;
  for (const lang of ["zh", "en"]) for (const [k, v] of vals(lang)) { assert.ok(v.trim(), `${lang}.${k} 为空`); assert.doesNotMatch(v, TECHY, `${lang}.${k} 不该出现技术词：${v}`); }
  // 中英都写「待确认」这件事：依据全是待确认的建议时要说清
  assert.match(STR.zh["diag.evidenceMixed"](1, 2), /已确认 1[\s\S]*待确认 2/);
  assert.match(STR.en["diag.evidenceMixed"](1, 2), /1 confirmed[\s\S]*2 awaiting confirmation/);
  // 与任务书给的按钮文案一致（学习者语言）
  assert.equal(STR.zh["diag.btn"], "帮我看看这周卡在哪");
  assert.equal(STR.en["diag.btn"], "What's been tripping me up this week?");
  // 提示词常量：带版本、中英各一份，写明「只引用给出的证据 id」「待确认不当成已确认」两条规矩
  assert.equal(DIAGNOSE.version, "diagnose-v1");
  for (const lang of ["zh", "en"]) {
    const p = DIAGNOSE[lang];
    assert.equal(typeof p, "string");
    assert.match(p, /"evidenceIds"/);
    assert.match(p, /"suggested"/);
    assert.match(p, lang === "zh" ? /待确认/ : /awaiting confirmation/);
    assert.match(p, /conceptId/);
  }
});
