// M0 · 交互事件日志（只追加、与证据账本分离）+ 读回上纸文本：纯函数、落盘、路由三层。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeInteraction, appendInteractions, readInteractions, interactionFile, INTERACTION_KINDS } from "../lib/interaction.mjs";
import { readBackLine, readBackLabel, READ_BACK_BOX } from "../public/read-back.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer(); srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

test("M0 事件校验：白名单字段、quote ≤ 40 字、多余字段丢掉、坏事件拒绝", () => {
  const e = normalizeInteraction({ kind: "read_result", notebookId: "nb1", pageId: "p1", quote: "学".repeat(80), intent: "a", strokes: 2.6, firstStrokeMs: 1234, secret: "不要写进来", at: 1700000000000 }, 1700000000000);
  assert.equal(e.kind, "read_result");
  assert.equal(e.quote.length, 40);
  assert.equal(e.strokes, 3);
  assert.equal(e.firstStrokeMs, 1234);
  assert.equal(e.at, new Date(1700000000000).toISOString());
  assert.equal("secret" in e, false, "白名单之外的字段不落盘");
  for (const bad of [null, [], "x", { kind: "nope" }, { kind: "ink_burst", strokes: -1 }, { kind: "ai_turn_end", replay: "yes" }, { kind: "ink_burst", notebookId: 3 }]) {
    assert.throws(() => normalizeInteraction(bad));
  }
  assert.equal(INTERACTION_KINDS.includes("reading_correct"), true);
  assert.equal(normalizeInteraction({ kind: "hint", level: 2 }).level, 2);
});

test("M0 只追加日志：半行结尾先补换行、按笔记本过滤、坏行跳过、不碰证据账本", () => {
  const dataDir = tmp("dynabook-ix-");
  const file = interactionFile(dataDir, "local");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ kind: "ask", at: "2026-12-30T00:00:00.000Z", notebookId: "old" }), "utf8");   // 故意没有换行
  const n = appendInteractions([
    { kind: "ink_burst", notebookId: "nb1", pageId: "p1", strokes: 1, pointerType: "pen" },
    { kind: "read_result", notebookId: "nb1", pageId: "p1", quote: "没有引力" },
    { kind: "reading_confirm", notebookId: "nb2", intent: "a" },
  ], { dataDir });
  assert.equal(n, 3);
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.equal(lines.length, 4, "半行后面补了换行，旧行没有被粘坏");
  assert.equal(JSON.parse(lines[0]).kind, "ask");
  assert.deepEqual(readInteractions({ dataDir }, { notebookId: "nb1" }).map((e) => e.kind), ["ink_burst", "read_result"]);
  assert.equal(readInteractions({ dataDir }, { limit: 1 }).length, 1);
  fs.appendFileSync(file, "{broken\n", "utf8");
  assert.equal(readInteractions({ dataDir }).length, 4, "坏行跳过，其余照常");
  assert.equal(fs.existsSync(path.join(dataDir, "learners", "local", "evidence.jsonl")), false, "不创建也不写证据账本");
  assert.throws(() => appendInteractions([], { dataDir }));
  assert.throws(() => appendInteractions(Array.from({ length: 61 }, () => ({ kind: "ask" })), { dataDir }));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("M0 读回上纸：中文 18 字 / 英文 32 字截断，不盖住学生红字", () => {
  assert.equal(readBackLine("  没有引力   才绕行 ", "zh"), "没有引力 才绕行");
  assert.equal(readBackLine("", "zh"), "");
  assert.equal(readBackLabel("没有引力", "zh"), "我读到：没有引力");
  assert.equal(readBackLabel("No gravity", "en"), "I read: No gravity");
  assert.equal(readBackLine("一".repeat(30), "zh").length, 18);
  assert.ok(readBackLine("一".repeat(30), "zh").endsWith("…"));
  assert.equal(readBackLine("a".repeat(40), "en").length, 32);
  assert.ok(READ_BACK_BOX.y + READ_BACK_BOX.size < READ_BACK_BOX.studentTextTop, "读回行在标题行，学生红字从下一行开始");
  assert.ok(READ_BACK_BOX.x + READ_BACK_BOX.maxWidth <= 1140, "读回行不越出初笔框右边");
});

test("M0 路由：POST 落盘、GET 按笔记本取回、坏类型 400、事件不写进证据账本（隔离主机）", async () => {
  const dataDir = tmp("dynabook-ix-api-");
  const vaultDir = path.join(dataDir, "vault");
  fs.cpSync(path.join(ROOT, "vault", "concepts"), path.join(vaultDir, "concepts"), { recursive: true });
  fs.cpSync(path.join(ROOT, "vault", "_meta"), path.join(vaultDir, "_meta"), { recursive: true });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server.mjs", "--mock"], { cwd: ROOT, env: { ...process.env, PORT: String(port), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1000) })).ok; } catch {} if (!up) await wait(150); }
    assert.ok(up, "临时服务就绪：" + out.slice(0, 200));
    const post = (body) => fetch(base + "/api/interaction", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    let r = await post({ events: [{ kind: "ink_burst", notebookId: "nb1", pageId: "p1", strokes: 1, pointerType: "pen", at: Date.now() }, { kind: "read_result", notebookId: "nb1", pageId: "p1", quote: "引力" }] });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).count, 2);
    r = await post({ event: { kind: "reading_confirm", notebookId: "nb2", intent: "b" } });
    assert.equal(r.status, 200, "单条 event 也收");
    r = await post({ events: [{ kind: "not-a-kind" }] });
    assert.equal(r.status, 400);
    r = await post({});
    assert.equal(r.status, 400);
    const got = await (await fetch(base + "/api/interaction?notebookId=nb1")).json();
    assert.deepEqual(got.events.map((e) => e.kind), ["ink_burst", "read_result"]);
    assert.ok(got.events.every((e) => e.notebookId === "nb1" && typeof e.at === "string"));
    const file = path.join(dataDir, "learners", "local", "interaction.jsonl");
    assert.equal(fs.existsSync(file), true);
    assert.equal(fs.readFileSync(file, "utf8").trim().split("\n").length, 3);
    assert.equal(fs.existsSync(path.join(dataDir, "learners", "local", "evidence.jsonl")), false, "证据账本没有被创建");
  } finally {
    try { child.kill(); } catch {}
    await wait(250);
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
