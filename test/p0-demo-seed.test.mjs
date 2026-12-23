// T3.2 演示数据与运行时演示态：seedDemo 幂等并落下三本引导课本；普通服务（非 --mock）上走通
// 首启 → 进入演示 → 没有 Key 也能玩 → 退出演示 → 回到未配 Key 的正常态；首启引导 / 演示模式文案中英双份。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { seedDemo, SEED_NOTEBOOKS } from "../lib/demo-seed.mjs";
import { readProjected } from "../lib/evidence.mjs";
import { listNotes, listProposals } from "../lib/notes.mjs";
import { courseFor } from "../public/guide-data.js";
import { validAction } from "../public/roam.js";
import { STR } from "../public/i18n.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
// 整个 vault 的临时副本（含 _staging 目录结构）；不碰真实 vault —— 种子会往 _staging/proposals.json 写提案
function copyVault() {
  const d = tmp("dynabook-demo-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT,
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
async function req(base, method, urlPath, body, headers = {}) {
  const res = await fetch(base + urlPath, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
// 读 SSE：返回 JSON Lines 动作与事件名
async function sse(base, urlPath, body) {
  const { status, data } = await req(base, "POST", urlPath, body);
  const ops = [], events = [];
  let buf = "", error = null;
  for (const block of String(data).split("\n\n")) {
    const ev = /^event: (.*)$/m.exec(block)?.[1];
    if (!ev) continue;
    const payload = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] || "{}");
    events.push(ev);
    if (ev === "error") error = payload.message;
    if (ev === "delta") {
      buf += payload.t;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { if (buf.slice(0, i).trim()) ops.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
    }
  }
  if (buf.trim()) ops.push(JSON.parse(buf));
  return { status, ops, events, error };
}

test("demo seed: idempotent, writes three finished guide notebooks that match what POST /api/notebooks creates", () => {
  const dataDir = tmp("dynabook-demo-data-"), vaultDir = copyVault();
  const now = new Date("2026-12-23T08:00:00Z");
  const first = seedDemo({ dataDir, vaultDir, now });
  assert.equal(first.ok, true);
  assert.equal(first.firstTime, true);
  assert.ok(first.appended > 0, "第一次种下证据");
  assert.deepEqual(first.counts, { guide: first.appended - 1, review: 1, notebooks: 3, notes: 2, proposals: 1 });
  // 三本引导课本落在 notebooks/，字段与 POST /api/notebooks 建出来的同构，且是「学完」的状态
  const dir = path.join(dataDir, "notebooks");
  for (const seed of SEED_NOTEBOOKS) {
    const nb = read(path.join(dir, seed.id + ".json"));
    const guide = courseFor(seed.guide, "zh");
    assert.equal(nb.id, seed.id);
    assert.equal(nb.mode, "guide");
    assert.equal(nb.guide, seed.guide);
    assert.equal(nb.title, guide.title);
    assert.equal(typeof nb.purpose, "string");
    assert.ok(nb.purpose);
    for (const k of ["motivation", "depth", "lang", "createdAt", "updatedAt", "plan", "pages", "log", "profileNotes", "pageIndex", "journey"]) assert.ok(k in nb, k);
    assert.equal(nb.lang, "zh");
    assert.deepEqual(nb.journey, seed.journey);
    assert.equal(nb.journey.done, true);
    assert.ok(Array.isArray(nb.pages) && nb.pages.every((p) => Array.isArray(p.items)));
    assert.ok(nb.plan.nodes.length === guide.steps.length + 1 && nb.plan.nodes.every((n) => n.status === "done"), "学完的进度，书架卡片显示 5/5");
  }
  // 证据与笔记本对得上：账本里的引导课证据都指向这三本
  const items = readProjected({ dataDir }).items;
  const refs = [...new Set(items.filter((e) => e.sourceRef?.guide).map((e) => e.sourceRef.notebookId))].sort();
  assert.deepEqual(refs, SEED_NOTEBOOKS.map((s) => s.id).sort());
  assert.ok(items.some((e) => e.sourceType === "review_self" && e.dedupeKey.includes("seed")));
  assert.equal(listNotes({ dataDir }).length, 2);
  assert.equal(listProposals({ dataDir, vaultDir }).filter((p) => p.status === "pending").length, 1);
  const ledger = path.join(dataDir, "learners", "local", "evidence.jsonl");
  const before = fs.readFileSync(ledger, "utf8");
  // 再种一次：什么都不新增，账本一个字节不变
  const second = seedDemo({ dataDir, vaultDir, now: new Date(now.getTime() + 3600000) });
  assert.equal(second.appended, 0);
  assert.equal(second.firstTime, false);
  assert.deepEqual(second.counts, { guide: 0, review: 0, notebooks: 0, notes: 0, proposals: 0 });
  assert.equal(fs.readFileSync(ledger, "utf8"), before);
  assert.equal(listNotes({ dataDir }).length, 2);
  // 学生在种下的本子里改了答案：种子不覆盖笔记本文件，只按磁盘上那一份补证据
  const file = path.join(dir, "seed-gravity.json");
  const changed = read(file);
  changed.journey.answer = "质量乘积变成 4 倍，距离平方也变成 4 倍。";
  fs.writeFileSync(file, JSON.stringify(changed), "utf8");
  const third = seedDemo({ dataDir, vaultDir, now: new Date(now.getTime() + 7200000) });
  assert.equal(read(file).journey.answer, "质量乘积变成 4 倍，距离平方也变成 4 倍。", "不覆盖学生写过的笔记本");
  assert.equal(third.appended, 1, "只为改过的最终解释补一条待确认建议");
  assert.equal(readProjected({ dataDir }).items.filter((e) => e.sourceType === "reflection" && e.sourceRef?.notebookId === "seed-gravity" && e.status === "suggested").length, 1, "旧建议被取代，只剩一条待确认");
  for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
});

test("runtime demo: firstRun → enter → playable without a key → exit → back to the no-key state", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const dataDir = tmp("dynabook-demo-api-"), vaultDir = copyVault();
  const configFile = path.join(dataDir, "config.json"), ledger = path.join(dataDir, "learners", "local", "evidence.jsonl");
  let child = await startServer(port, dataDir, vaultDir);
  try {
    // 1) 首启：还没有 config.json，也没有演示态
    let r = await req(base, "GET", "/api/config");
    assert.equal(r.data.firstRun, true);
    assert.equal(r.data.mock, false);
    assert.equal(r.data.mockLocked, false);
    assert.equal(r.data.demoActive, false);
    assert.equal(r.data.hasKey, false);
    // 没进演示、没有 Key：AI 端点按真实路径回应「没有 Key」
    r = await req(base, "POST", "/api/ai/tutor", { course: "gravity", trigger: "ask" });
    assert.equal(r.status, 503);
    const nb = (await req(base, "POST", "/api/notebooks", { purpose: "月亮为什么绕着地球转？", lang: "zh" })).data;
    assert.equal(nb.mode, undefined, "普通笔记本");
    const denied = await sse(base, "/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger: "start" });
    // 报错文案已改成学习者语言（不再出现「API Key」）；这里断言的是「明确说还没填 Key」，第 278 行的「回放 / replay」断言不受影响
    assert.ok(denied.error?.includes("还没有填 Key"), "课堂回合报没有 Key");
    assert.equal(denied.ops.length, 0);

    // 2) 进入演示：写入演示态并种数据；不碰 config.json
    r = await req(base, "POST", "/api/demo/enter");
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.ok(r.data.appended > 0);
    assert.equal(r.data.firstTime, true);
    assert.equal(r.data.counts.notebooks, 3);
    r = await req(base, "GET", "/api/config");
    assert.equal(r.data.mock, true);
    assert.equal(r.data.demoActive, true);
    assert.equal(r.data.firstRun, true, "进演示不改 firstRun");
    assert.equal(r.data.mockLocked, false, "运行时演示态不是锁死的 --mock");
    assert.equal(fs.existsSync(configFile), false, "进演示不偷偷写 config.json");
    assert.equal(fs.existsSync(path.join(dataDir, "demo.json")), true);
    assert.equal(read(path.join(dataDir, "demo.json")).active, true);
    const seeded = (await req(base, "GET", "/api/notebooks")).data;
    assert.deepEqual(seeded.filter((b) => b.id.startsWith("seed-")).map((b) => b.id).sort(), ["seed-chemistry", "seed-gravity", "seed-history"]);
    const graph = (await req(base, "GET", "/api/graph")).data;
    assert.ok(graph.summary.concepts.explored > 0, "地图里有种子证据");
    assert.equal(graph.personalNotes.length, 2);
    assert.ok(graph.recentEvidence.length > 0);

    // 3) 演示路径全程无 Key 可玩：七个调用点都走回放（沿用上面那本普通笔记本）
    const turn = await sse(base, "/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger: "start" });
    assert.equal(turn.error, null);
    assert.ok(turn.ops.some((op) => op.op === "plan") && turn.ops.some((op) => op.op === "write"), "开场有学习地图和内容");
    r = await req(base, "POST", "/api/ai/tutor", { course: "gravity", trigger: "ask", language: "zh" });
    assert.equal(r.status, 200);
    assert.ok(r.data.reply?.text);
    r = await req(base, "POST", "/api/ai/studio", { phase: "create", request: "影子", scene: null });
    assert.equal(r.status, 200);
    assert.equal(r.data.action, "build");
    r = await req(base, "POST", "/api/ai/studio", { engine: "discovery", phase: "create", language: "Chinese", request: "影子", history: [] });
    assert.equal(r.status, 200);
    assert.equal(r.data.action, "build");
    const g = (await req(base, "POST", "/api/notebooks", { purpose: "万有引力", guide: "gravity", lang: "zh" })).data;
    assert.equal(g.mode, "guide");
    r = await req(base, "POST", "/api/ai/guide", { id: g.id, question: "为什么", step: 1, finish: false });
    assert.equal(r.status, 200);
    assert.ok(r.data.text);
    const roam = (await req(base, "POST", "/api/notebooks", { mode: "roam", purpose: "随手写画", title: "漫游", lang: "zh" })).data;
    assert.equal(roam.mode, "roam");
    r = await req(base, "POST", "/api/ai/roam", { notebookId: roam.id, trigger: "ask", canEcho: false, recent: [], image: "data:image/jpeg;base64,/9j/" }, { Accept: "application/x-ndjson" });
    assert.equal(r.status, 200);
    assert.ok(validAction(r.data.action, "ask", false));
    const art = await sse(base, "/api/ai/draw", { notebookId: nb.id, subject: "月亮", w: 400, h: 400 });
    assert.ok(art.ops.some((op) => op.op === "path"));
    await req(base, "PUT", `/api/notebooks/${nb.id}`, { plan: { title: "演示路径", nodes: [{ id: "n1", name: "看开场", status: "done" }, { id: "n2", name: "试建议墨迹", status: "doing" }] } });
    r = await req(base, "POST", `/api/notebooks/${nb.id}/reflect`);
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.deepEqual(r.data.changes[0], "合上《月亮为什么绕着地球转？》：学习路径走到 1/2。");
    // 再进一次：幂等，不重复种数据
    r = await req(base, "POST", "/api/demo/enter");
    assert.equal(r.data.appended, 0);
    assert.equal(r.data.firstTime, false);
    const ledgerBefore = fs.readFileSync(ledger, "utf8");

    // 4) 退出演示：回到未配 Key 的正常态；演示数据全部保留，config.json 仍不存在
    r = await req(base, "POST", "/api/demo/exit");
    assert.equal(r.status, 200);
    assert.equal(r.data.demoActive, false);
    assert.equal(r.data.mock, false);
    r = await req(base, "GET", "/api/config");
    assert.equal(r.data.mock, false);
    assert.equal(r.data.demoActive, false);
    assert.equal(r.data.firstRun, true);
    assert.equal(r.data.hasKey, false);
    assert.equal(fs.existsSync(configFile), false);
    assert.equal(read(path.join(dataDir, "demo.json")).active, false, "退出只关掉演示态，不删文件");
    assert.equal(fs.readFileSync(ledger, "utf8"), ledgerBefore, "账本只追加，退出不动它");
    assert.equal((await req(base, "GET", "/api/notebooks")).data.filter((b) => b.id.startsWith("seed-")).length, 3, "三本引导课还在书架上");
    assert.equal((await req(base, "GET", "/api/graph")).data.personalNotes.length, 2);
    // 没有 Key 的正常态：AI 端点回到真实路径的「没有 Key」
    r = await req(base, "POST", "/api/ai/tutor", { course: "gravity", trigger: "ask" });
    assert.equal(r.status, 503);
    const after = await sse(base, "/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger: "start" });
    assert.ok(after.error, "课堂回合报没有 Key");
    assert.equal(after.ops.length, 0);
    r = await req(base, "POST", "/api/ai/roam", { notebookId: roam.id, trigger: "ask", canEcho: false, recent: [] });
    assert.deepEqual(r.data, { action: null, reason: "key" });
    // 只种数据的端点仍然幂等
    r = await req(base, "POST", "/api/demo/seed");
    assert.equal(r.data.appended, 0);
    assert.equal(r.data.firstTime, false);

    // 5) 存了 Key 之后：不能再进演示（409）；firstRun 变为 false；演示态不混进 config.json
    r = await req(base, "POST", "/api/config", { provider: "minimax", apiKey: "sk-test-not-a-real-key" });
    assert.equal(r.data.hasKey, true);
    r = await req(base, "GET", "/api/config");
    assert.equal(r.data.firstRun, false);
    assert.equal(r.data.hasKey, true);
    r = await req(base, "POST", "/api/demo/enter");
    assert.equal(r.status, 409);
    assert.equal(read(configFile).active, undefined);
    assert.equal(read(configFile).demoActive, undefined);
  } finally {
    await stopServer(child);
    for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  }
});

test("i18n: onboarding and demo-mode copy exists in both zh and en, English has no leftover Chinese", () => {
  const keys = [
    "demoWarn", "demoTag", "exitDemo", "tryDemo", "demoHead", "demoOn", "demoOff", "demoLocked",
    "demoEnteredFirst", "demoEntered", "demoHasKey", "demoEnterFailed", "demoExited", "demoExitFailed", "switchedToReal",
    "ob1Title", "ob1Lead", "ob1aT", "ob1aD", "ob1bT", "ob1bD", "ob1cT", "ob1cD", "obFigYou", "obFigAi",
    "ob2Title", "ob2Lead", "ob2Note", "ob2Demo", "ob2ToKey", "ob3Title", "ob3Lead", "ob3Note", "ob3Go", "ob3Skip",
    "obBack", "obNext", "obSkip", "obNum1", "obNum2", "obNum3",
  ];
  const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/, fn = new Set(["demoEnterFailed", "demoExitFailed"]);
  for (const k of keys) {
    assert.equal(typeof STR.zh[k], fn.has(k) ? "function" : "string", `zh.${k}`);
    assert.equal(typeof STR.en[k], fn.has(k) ? "function" : "string", `en.${k}`);
    if (fn.has(k)) continue;
    assert.ok(STR.zh[k].trim() && STR.en[k].trim(), k);
    assert.equal(CJK.test(STR.en[k]), false, `en.${k} 不含中文`);
    if (/^(demoEntered|demoWarn|ob2Note)/.test(k)) assert.ok(/回放/.test(STR.zh[k]) && /replay/i.test(STR.en[k]), `${k}：中英都写明是预置回放`);
  }
  // 固定演示模式的横幅改为学习者语言（含「演示」与启动指引，不再出现命令行参数）
  assert.ok(STR.zh.mockWarn.includes("演示") && STR.zh.mockWarn.includes("启动Dynabook.bat") && !STR.zh.mockWarn.includes("--mock") && /demo/i.test(STR.en.mockWarn) && STR.en.mockWarn.includes("启动Dynabook.bat") && !STR.en.mockWarn.includes("--mock"));
  // 带参数的文案
  for (const lang of ["zh", "en"]) {
    assert.ok(STR[lang].demoEnterFailed("x").includes("x"));
    assert.ok(STR[lang].demoExitFailed("y").includes("y"));
  }
});
