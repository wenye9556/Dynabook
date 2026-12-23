import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { exportBackup, importBackup, BACKUP_SCHEMA } from "../lib/backup.mjs";
import { appendEvidence } from "../lib/evidence.mjs";
import { createNote, listNotes } from "../lib/notes.mjs";
import { profileFile, masteryHistoryFile } from "../lib/config.mjs";
import { recordMasterySnapshot, listMasteryHistory } from "../lib/mastery-history.mjs";

const tmp = (p = "dynabook-backup-") => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 端口由系统随机分配：固定端口在并行跑测试或有残留服务时会假红（EADDRINUSE）
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

function ev(overrides = {}) {
  return {
    conceptId: "phy.grav.distance_inverse_square",
    sourceType: "guide_step",
    sourceRef: {},
    outcome: "correct",
    independence: "independent",
    strength: 1,
    confidence: 0.9,
    quote: "飞得更远",
    status: "confirmed",
    verification: "auto",
    createdAt: "2026-12-20T08:00:00.000Z",
    dedupeKey: "test|backup|1",
    ...overrides,
  };
}

function seed(dataDir) {
  fs.mkdirSync(path.join(dataDir, "notebooks"), { recursive: true });
  const nb = { id: "nb-1", title: "测试本", purpose: "测试", pages: [{ items: [{ kind: "stroke", points: [[1, 2], [3, 4]] }] }], createdAt: "2026-12-20T08:00:00.000Z", updatedAt: "2026-12-20T08:10:00.000Z" };
  fs.writeFileSync(path.join(dataDir, "notebooks", "nb-1.json"), JSON.stringify(nb), "utf8");
  fs.writeFileSync(path.join(dataDir, "notebooks", "junk.txt"), "ignore", "utf8");
  appendEvidence([ev()], { dataDir });
  createNote({ title: "一条笔记", subject: "physics", content: "内容", links: [] }, { dataDir });
  fs.writeFileSync(profileFile(dataDir), JSON.stringify({ text: "我是测试者", history: [{ at: "2026-12-20T08:00:00.000Z", summary: "开始" }], updatedAt: "2026-12-20T08:00:00.000Z" }), "utf8");
  // 放一份带密钥的配置，确认导出绝不会带上它
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ keys: { minimax: "sk-secret-should-not-leak" }, lanCode: "123456" }), "utf8");
}

test("backup: export excludes secrets, import restores and is idempotent, bad input rejected", () => {
  const dataDir = tmp();
  seed(dataDir);
  const pkg = exportBackup({ dataDir, now: new Date("2026-12-22T10:00:00.000Z") });
  assert.equal(pkg.schema, BACKUP_SCHEMA);
  assert.equal(pkg.notebooks.length, 1);
  assert.equal(pkg.evidence.length, 1);
  assert.equal(pkg.notes.length, 1);
  assert.equal(pkg.profile.text, "我是测试者");
  const raw = JSON.stringify(pkg);
  assert.ok(!raw.includes("sk-secret-should-not-leak"));
  assert.ok(!raw.includes("lanCode"));
  assert.equal(pkg.config, undefined);

  // 清掉可导出数据（保留 config，模拟重新安装）
  fs.rmSync(path.join(dataDir, "notebooks", "nb-1.json"));
  fs.rmSync(path.join(dataDir, "learners", "local", "evidence.jsonl"));
  fs.rmSync(path.join(dataDir, "learners", "local", "notes.json"));
  fs.rmSync(profileFile(dataDir));

  const stats = importBackup(pkg, { dataDir });
  assert.equal(stats.notebooks.imported, 1);
  assert.equal(stats.evidence.appended, 1);
  assert.equal(stats.notes.imported, 1);
  assert.equal(stats.profile.imported, true);
  assert.equal(listNotes({ dataDir }).length, 1);
  assert.equal(JSON.parse(fs.readFileSync(profileFile(dataDir), "utf8")).text, "我是测试者");

  const again = importBackup(pkg, { dataDir });
  assert.equal(again.notebooks.skipped, 1);
  assert.equal(again.evidence.skipped, 1);
  assert.equal(again.notes.skipped, 1);
  assert.equal(again.profile.imported, false);

  assert.throws(() => importBackup({ schema: "other" }, { dataDir }), (e) => e.status === 400);
  assert.throws(() => importBackup({ notes: [{ id: "../evil", title: "x", content: "" }] }, { dataDir }), (e) => e.status === 400);
  assert.throws(() => importBackup({ config: {} }, { dataDir }), (e) => e.status === 400);
  assert.throws(() => importBackup([], { dataDir }), (e) => e.status === 400);
});

test("backup: checksum detects tampering, oversized notebook rejected, legacy package without checksum still imports", () => {
  const dataDir = tmp();
  seed(dataDir);
  const pkg = exportBackup({ dataDir, now: new Date("2026-12-22T10:00:00.000Z") });
  assert.equal(typeof pkg.checksum, "string");
  assert.ok(pkg.checksum.length === 64);

  // 正常往返（checksum 匹配）
  assert.doesNotThrow(() => importBackup({ ...pkg }, { dataDir: tmp() }));

  // JSON 往返后仍可导入（键序保留，checksum 不变）
  const roundTrip = JSON.parse(JSON.stringify(pkg));
  assert.doesNotThrow(() => importBackup(roundTrip, { dataDir: tmp() }));

  // 篡改任意内容后 checksum 必须不匹配
  const tampered = JSON.parse(JSON.stringify(pkg));
  tampered.profile.text = "被篡改";
  assert.throws(() => importBackup(tampered, { dataDir: tmp() }), (e) => e.status === 400);

  // 无 checksum 的旧格式仍然接受
  const legacy = JSON.parse(JSON.stringify(pkg));
  delete legacy.checksum;
  assert.doesNotThrow(() => importBackup(legacy, { dataDir: tmp() }));

  // 单本笔记本超过 4MB 拒收
  const huge = {
    notebooks: [{ id: "nb-huge", title: "太大", pages: [], blob: "x".repeat(5 * 1024 * 1024) }],
    evidence: [], notes: [], assignments: [], profile: null,
  };
  assert.throws(() => importBackup(huge, { dataDir: tmp() }), (e) => e.status === 400);
});

test("backup carries the daily mastery snapshots; import only fills the dates the local copy is missing", () => {
  const mastery = (d) => ({
    generatedAt: d + "T08:00:00.000Z",
    summary: { concepts: { explored: 3, total: 17, mastered: 1 } },
    states: { "phy.grav.distance_inverse_square": { state: "emerging", score: 0.6, confidence: 0.4, evidenceCount: 1, pendingCount: 0 } },
  });
  const src = tmp();
  seed(src);
  recordMasterySnapshot({ dataDir: src, now: new Date("2026-12-20T08:00:00.000Z"), mastery: mastery("2026-12-20"), vaultVersion: "v1" });
  recordMasterySnapshot({ dataDir: src, now: new Date("2026-12-22T08:00:00.000Z"), mastery: mastery("2026-12-22"), vaultVersion: "v1" });
  const pkg = exportBackup({ dataDir: src, now: new Date("2026-12-22T10:00:00.000Z") });
  assert.deepEqual(Object.keys(pkg.masteryHistory).sort(), ["2026-12-20", "2026-12-22"]);

  // 恢复到空目录：趋势线的历史日期回来了（这些日期无法从账本重算）
  const dst = tmp();
  const stats = importBackup(pkg, { dataDir: dst });
  assert.equal(stats.masteryHistory.imported, 2);
  const back = listMasteryHistory({ dataDir: dst });
  assert.deepEqual(back.map((h) => h.date), ["2026-12-20", "2026-12-22"]);
  assert.equal(back[0].summary.concepts.explored, 3);
  // 再导一次：同一天以本地为准，全部跳过
  assert.equal(importBackup(pkg, { dataDir: dst }).masteryHistory.skipped, 2);

  // 旧备份（没有这个字段）照样能导
  const legacy = JSON.parse(JSON.stringify(pkg));
  delete legacy.masteryHistory; delete legacy.checksum;
  assert.doesNotThrow(() => importBackup(legacy, { dataDir: tmp() }));

  // 格式不合法整体拒绝：日期键不对 / 条目不是对象
  assert.throws(() => importBackup({ masteryHistory: { "12-20": {} } }, { dataDir: tmp() }), (e) => e.status === 400);
  assert.throws(() => importBackup({ masteryHistory: { "2026-12-20": "x" } }, { dataDir: tmp() }), (e) => e.status === 400);

  // 超出范围的字段被收敛，不会原样落盘：非法节点 id 丢弃，节点上的多余键与条目上的多余键都不保留
  const dirty = { masteryHistory: { "2026-12-01": { extra: "drop me", summary: { a: 1 }, states: {
    "ok_node": { state: "secure", score: 0.9, confidence: 0.7, evidenceCount: 2, pendingCount: 0, evil: "x" },
    "bad id!": { state: "x" },
  } } } };
  const dst2 = tmp();
  assert.equal(importBackup(dirty, { dataDir: dst2 }).masteryHistory.imported, 1);
  const kept = JSON.parse(fs.readFileSync(masteryHistoryFile(dst2), "utf8"))["2026-12-01"];
  assert.deepEqual(Object.keys(kept.states), ["ok_node"]);
  assert.equal(kept.states.ok_node.evil, undefined);
  assert.equal(kept.extra, undefined);
});

test("backup API: /api/data/export, /api/data/import, /api/mastery/history and /api/config.lan", async () => {
  const dataDir = tmp("dynabook-backup-api-");
  fs.mkdirSync(path.join(dataDir, "notebooks"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ keys: { minimax: "sk-api-secret" } }), "utf8");
  const vaultDir = tmp("dynabook-backup-vault-");
  fs.cpSync(path.join(process.cwd(), "vault", "concepts"), path.join(vaultDir, "concepts"), { recursive: true });
  fs.cpSync(path.join(process.cwd(), "vault", "_meta"), path.join(vaultDir, "_meta"), { recursive: true });
  const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}`;
  const child = spawn(process.execPath, ["server.mjs", "--mock"], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  const started = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 10000);
    child.stdout.on("data", (d) => { out += d; if (out.includes("已启动")) { clearTimeout(timer); resolve(true); } });
    child.stderr.on("data", (d) => { out += d; });
    child.on("exit", () => { clearTimeout(timer); resolve(false); });
  });
  try {
    assert.ok(started, "server should start: " + out);
    const get = async (p) => { const r = await fetch(BASE + p); return { status: r.status, data: await r.json() }; };
    const post = async (p, body) => {
      const r = await fetch(BASE + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, data: await r.json() };
    };

    const cfg = await get("/api/config");
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.lan, false);

    const exp = await get("/api/data/export");
    assert.equal(exp.status, 200);
    assert.equal(exp.data.schema, BACKUP_SCHEMA);
    assert.ok(!JSON.stringify(exp.data).includes("sk-api-secret"));
    assert.equal(typeof exp.data.masteryHistory, "object", "备份里带掌握度每日快照（趋势线的数据源）");

    const imp = await post("/api/data/import", exp.data);
    assert.equal(imp.status, 200);
    assert.equal(imp.data.ok, true);
    assert.equal(typeof imp.data.masteryHistory.imported, "number", "导入统计里报告快照条数");

    const bad = await post("/api/data/import", { schema: "other" });
    assert.equal(bad.status, 400);

    // 快照端点在读取图谱后可用且按日期升序
    await get("/api/graph");
    const hist = await get("/api/mastery/history");
    assert.equal(hist.status, 200);
    assert.ok(Array.isArray(hist.data.history));
    assert.equal(hist.data.history.length, 1);
  } finally {
    child.kill();
    await wait(200);
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  }
});
