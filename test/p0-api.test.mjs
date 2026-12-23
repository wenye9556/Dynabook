import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { validateReportPackage, SCHEMA_ASSIGNMENT_PACK } from "../public/p0-validate.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 端口由系统随机分配：固定端口在并行跑测试或有残留服务时会假红（EADDRINUSE）
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function copyVault() {
  const d = tmp("dynabook-api-vault-");
  fs.cpSync(path.join(ROOT, "vault", "concepts"), path.join(d, "concepts"), { recursive: true });
  fs.cpSync(path.join(ROOT, "vault", "_meta"), path.join(d, "_meta"), { recursive: true });
  return d;
}

function startServer(dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("server start timeout: " + out)); }, 10000);
    const onData = (d) => {
      out += d.toString();
      if (out.includes("已启动")) { clearTimeout(timer); resolve(child); }
    };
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

async function req(method, urlPath, body, { raw = false, headers = {} } = {}) {
  const opts = { method, headers: { ...headers } };
  if (body !== undefined) {
    if (raw) opts.body = body;
    else { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
  }
  const res = await fetch(BASE + urlPath, opts);
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

test("P0 API: guide sync, confirmations, assignment loop, report export, restart persistence and input safety", async () => {
  const dataDir = tmp("dynabook-api-data-");
  const vaultDir = copyVault();
  let child = await startServer(dataDir, vaultDir);
  try {
    // 1) graph
    let r = await req("GET", "/api/graph");
    assert.equal(r.status, 200);
    assert.equal(r.data.nodes.length, 27);
    assert.equal(r.data.summary.totalNodes, 27);

    // 2) create guide notebook and PUT journey (async sync); 3 consecutive PUTs + immediate graph
    r = await req("POST", "/api/notebooks", { purpose: "万有引力", guide: "gravity", mode: "guide" });
    assert.equal(r.status, 200);
    const nb = r.data;
    assert.equal(nb.mode, "guide");
    const journey1 = {
      page: 1, done: false, chat: [],
      record: [
        { selection: 1, visited: [0], attempts: [], passed: true, selected: "四分之一" },
        { selection: 0, visited: [0], attempts: ["三分之一"], passed: false, selected: "三分之一" },
      ],
      answer: "",
    };
    const put = await req("PUT", `/api/notebooks/${nb.id}`, { journey: journey1 });
    assert.equal(put.status, 200);
    await req("PUT", `/api/notebooks/${nb.id}`, { journey: journey1 });
    await req("PUT", `/api/notebooks/${nb.id}`, { journey: journey1 });
    r = await req("GET", "/api/graph/node/phy.grav.distance_inverse_square");
    assert.equal(r.status, 200);
    assert.equal(r.data.evidence.filter((e) => e.outcome === "triggered").length, 0); // trigger 在误解节点上
    r = await req("GET", "/api/graph/node/mis.phy.distance_linear");
    assert.equal(r.data.evidence.filter((e) => e.outcome === "triggered").length, 1);
    assert.equal(r.data.state.state, "misconception");
    assert.equal(r.data.state.evidenceCount, 1);

    // pass after feedback + final answer (pending suggestion)
    const journey2 = {
      ...journey1, page: 4, done: true,
      record: [
        { selection: 1, visited: [0], attempts: [], passed: true, selected: "四分之一" },
        { selection: 1, visited: [0, 1], attempts: ["三分之一", "九分之一"], passed: true, selected: "九分之一" },
        { selection: 1, visited: [0, 1], attempts: ["不会，力一样大"], passed: true, selected: "不会，力一样大" },
        { selection: 1, visited: [0], attempts: ["F/2"], passed: true, selected: "F/2" },
      ],
      answer: "两颗星质量都加倍，距离也加倍：质量乘积变成 4 倍，距离平方也变成 4 倍，所以引力不变。",
    };
    await req("PUT", `/api/notebooks/${nb.id}`, { journey: journey2 });
    await req("PUT", `/api/notebooks/${nb.id}`, { journey: journey2 });
    r = await req("GET", "/api/graph/node/phy.grav.distance_inverse_square");
    const perf = r.data.evidence.filter((e) => e.sourceType === "guide_step");
    assert.equal(perf.length, 1);
    assert.equal(perf[0].outcome, "corrected");
    assert.equal(perf[0].sourceRef.attemptIndex, 0);
    r = await req("GET", "/api/graph/node/phy.grav.joint_change");
    const pending = r.data.evidence.filter((e) => e.status === "suggested");
    assert.equal(pending.length, 1);
    assert.equal(pending[0].sourceType, "reflection");
    assert.equal(r.data.state.evidenceCount, 1); // pending 不计分

    // 3) confirm pending; duplicate decision -> 409; reject path
    r = await req("POST", "/api/evidence/confirm", { evidenceId: pending[0].id, decision: "confirm", by: "learner" });
    assert.equal(r.status, 200);
    assert.equal(r.data.evidence.status, "confirmed");
    r = await req("POST", "/api/evidence/confirm", { evidenceId: pending[0].id, decision: "reject", by: "learner" });
    assert.equal(r.status, 409);
    r = await req("GET", "/api/graph/node/phy.grav.joint_change");
    // joint_change 与仍激活的 mis.phy.distance_linear 易混，所以仍显示“有误解待修复”，但待确认建议已计入、pending 清零
    assert.equal(r.data.state.state, "misconception");
    assert.equal(r.data.state.pendingCount, 0);
    assert.equal(r.data.state.evidenceCount, 2);

    // 4) restart persistence (no duplicate evidence)
    const beforeRestart = await req("GET", "/api/graph/node/phy.grav.joint_change");
    const countBefore = beforeRestart.data.evidence.length;
    await stopServer(child);
    child = await startServer(dataDir, vaultDir);
    const afterRestart = await req("GET", "/api/graph/node/phy.grav.joint_change");
    assert.equal(afterRestart.data.evidence.length, countBefore);
    assert.equal(afterRestart.data.state.state, "misconception");
    assert.equal(afterRestart.data.state.pendingCount, 0);

    // 5) assignment loop: import pack, queue, submit, duplicate submit 409, report export
    const pack = {
      schemaVersion: SCHEMA_ASSIGNMENT_PACK, exportedAt: new Date().toISOString(), teacherName: "李老师",
      assignments: [{
        id: "asg_api_1", title: "解释分散 ≠ 溶解", createdBy: { role: "teacher", name: "李老师" },
        conceptIds: ["chem.solubility.dispersion_vs_dissolution"], taskType: "explain",
        prompt: "为什么搅拌后看不到油层不等于溶解？", successCriteria: "提到静置后重新分层。",
        dueAt: null, status: "assigned",
      }],
    };
    r = await req("POST", "/api/assignments/import", pack);
    assert.equal(r.status, 200);
    assert.equal(r.data.imported, 1);
    r = await req("POST", "/api/assignments/import", pack);
    assert.equal(r.data.imported, 0);
    assert.equal(r.data.skipped, 1);
    r = await req("GET", "/api/review/queue");
    assert.equal(r.data.items[0].kind, "assignment");
    assert.equal(r.data.items[0].assignment.id, "asg_api_1");
    r = await req("POST", "/api/review/submit", { nodeId: "phy.grav.interaction_pair", assignmentId: "asg_api_1", response: "错节点", selfRating: "explain" });
    assert.equal(r.status, 400);
    r = await req("POST", "/api/review/submit", {
      nodeId: "chem.solubility.dispersion_vs_dissolution", assignmentId: "asg_api_1",
      prompt: "为什么搅拌后看不到油层不等于溶解？", response: "搅拌只是把油打散成小油滴，静置后会重新分层，所以不是溶解。", selfRating: "explain",
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.assignment.status, "completed");
    assert.equal(r.data.evidence.sourceType, "review_self");
    r = await req("POST", "/api/review/submit", {
      nodeId: "chem.solubility.dispersion_vs_dissolution", assignmentId: "asg_api_1", response: "再答一次", selfRating: "explain",
    });
    assert.equal(r.status, 409);
    r = await req("GET", "/api/export/report");
    assert.equal(r.status, 200);
    assert.equal(r.data.schemaVersion, "dynabook.learning-report.v1");
    assert.equal(r.data.assignments.find((a) => a.id === "asg_api_1").status, "completed");
    assert.ok(r.data.evidence.some((e) => e.sourceType === "review_self"));
    assert.equal(validateReportPackage(r.data).ok, true);
    assert.ok(r.data.parentSummary.headline.includes("已探索"));

    // 6) input validation / security
    r = await req("GET", "/api/graph/node/not.a.node");
    assert.equal(r.status, 404);
    r = await req("GET", "/api/graph/node/..%2F..%2Fserver.mjs");
    assert.equal(r.status, 404);
    r = await req("GET", "/..%2Fserver.mjs");
    assert.equal(r.status, 403);
    r = await req("POST", "/api/evidence/confirm", "{bad", { raw: true, headers: { "Content-Type": "application/json" } });
    assert.equal(r.status, 400);
    r = await req("POST", "/api/evidence/confirm", []);
    assert.equal(r.status, 400);
    r = await req("POST", "/api/evidence/confirm", { evidenceId: "ev_missing", decision: "confirm" });
    assert.equal(r.status, 404);
    r = await req("POST", "/api/personal-notes", { title: "<script>alert(1)</script>", subject: "physics", content: "x", links: [] });
    assert.equal(r.status, 400);
    r = await req("POST", "/api/personal-notes", { title: "原型测试", subject: "physics", content: "正常内容", links: [] });
    assert.equal(r.status, 200);
    assert.equal(Object.prototype.hasOwnProperty.call(r.data.note, "polluted"), false);
    const protoNoteId = r.data.note.id;
    // prototype pollution payload via raw JSON
    r = await req("POST", "/api/personal-notes", '{"__proto__":{"polluted":true},"title":"原型二","subject":"physics","content":"正常内容","links":[]}', { raw: true, headers: { "Content-Type": "application/json" } });
    assert.equal(r.status, 200);
    assert.equal(Object.prototype.hasOwnProperty.call(r.data.note, "polluted"), false);
    assert.equal({}.polluted, undefined);
    r = await req("DELETE", `/api/personal-notes/${protoNoteId}`);
    assert.equal(r.status, 200);

    // import size limit 413, unknown concept 400, unsafe HTML 400
    const huge = JSON.stringify({ schemaVersion: SCHEMA_ASSIGNMENT_PACK, exportedAt: new Date().toISOString(), assignments: [{ id: "asg_huge", title: "x", createdBy: { role: "teacher", name: "t" }, conceptIds: ["phy.grav.distance_inverse_square"], taskType: "explain", prompt: "x".repeat(2 * 1024 * 1024 + 100), successCriteria: "", dueAt: null, status: "assigned" }] });
    r = await req("POST", "/api/assignments/import", huge, { raw: true, headers: { "Content-Type": "application/json" } });
    assert.equal(r.status, 413);
    r = await req("POST", "/api/assignments/import", { ...pack, assignments: [{ ...pack.assignments[0], id: "asg_bad", conceptIds: ["no.such.id"] }] });
    assert.equal(r.status, 400);
    r = await req("POST", "/api/assignments/import", { ...pack, assignments: [{ ...pack.assignments[0], id: "asg_xss", prompt: "<img src=x onerror=alert(1)>" }] });
    assert.equal(r.status, 400);
  } finally {
    await stopServer(child);
  }
});
