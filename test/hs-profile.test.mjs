// HS-5：结构化画像（age / preference）——上下文追加、旧行序不变、空字段不变、API 往返、备份保留。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildTurnContext } from "../lib/ai-client.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const nbOf = (lang = "zh") => ({
  lang, purpose: "月亮为什么不会掉下来", motivation: "好奇", depth: "理解",
  plan: null, log: [], pages: [{ items: [] }],
});
const body = { pageIndex: 0, trigger: "start", elements: "（空白页）" };

test("上下文：两栏都空时与改动前逐字节一致（不追加任何行）", () => {
  const old = buildTurnContext(nbOf(), { text: "P" }, body);
  const empty = buildTurnContext(nbOf(), { text: "P", age: "", preference: "" }, body);
  assert.equal(empty, old);
  assert.doesNotMatch(empty, /学习者画像|Learner profile\]/);
});

test("上下文：有字段时追加一段，旧行序与旧内容不变（去掉新行 == 空字段版本）", () => {
  const plain = buildTurnContext(nbOf(), { text: "P" }, body);
  const withFields = buildTurnContext(nbOf(), { text: "P", age: "初二", preference: "喜欢先提问、多用图" }, body);
  const line = withFields.split("\n").find((l) => l.startsWith("【学习者画像】"));
  assert.equal(line, "【学习者画像】年龄/年级：初二；讲解偏好：喜欢先提问、多用图");
  assert.equal(withFields.replace(/^【学习者画像】.*\n/m, ""), plain, "去掉新行后与旧上下文逐字节一致");
  assert.ok(withFields.indexOf("【学习者档案】") < withFields.indexOf("【学习者画像】"));
  assert.ok(withFields.indexOf("【学习者画像】") < withFields.indexOf("【本笔记本】"));
});

test("上下文：只填一项只出现一项；英文用英文标签", () => {
  const ageOnly = buildTurnContext(nbOf(), { text: "P", age: "14 岁" }, body);
  assert.match(ageOnly, /【学习者画像】年龄\/年级：14 岁\n/);
  assert.doesNotMatch(ageOnly, /讲解偏好/);
  const prefOnly = buildTurnContext(nbOf(), { text: "P", preference: "ask me first" }, body);
  assert.match(prefOnly, /【学习者画像】讲解偏好：ask me first\n/);
  assert.doesNotMatch(prefOnly, /年龄\/年级/);
  const en = buildTurnContext(nbOf("en"), { text: "P", age: "Grade 8", preference: "more pictures" }, body);
  assert.match(en, /^\[Learner profile\] Age\/grade: Grade 8; Preferences: more pictures$/m);
});

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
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

test("API：age/preference 可保存；只改文字不抹掉两项；备份导出包含两项", async () => {
  const dataDir = tmp("dynabook-profile-data-"), vaultDir = tmp("dynabook-profile-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  const req = (method, p, b) => fetch(base + p, { method, headers: { "Content-Type": "application/json" }, ...(b ? { body: JSON.stringify(b) } : {}), signal: AbortSignal.timeout(10000) });
  try {
    let r = await req("POST", "/api/profile", { text: "## 基本背景\n初二", age: "  初二  ", preference: " 喜欢先提问、多用图 " });
    assert.equal(r.status, 200);
    let p = await r.json();
    assert.equal(p.age, "初二");
    assert.equal(p.preference, "喜欢先提问、多用图");
    p = await (await req("GET", "/api/profile")).json();
    assert.equal(p.age, "初二");
    assert.equal(p.preference, "喜欢先提问、多用图");
    // 只改自由文本（老客户端 / 反思写回）不应抹掉两项
    r = await req("POST", "/api/profile", { text: "## 基本背景\n改过了" });
    p = await r.json();
    assert.equal(p.text, "## 基本背景\n改过了");
    assert.equal(p.age, "初二");
    assert.equal(p.preference, "喜欢先提问、多用图");
    // 超长截断
    r = await req("POST", "/api/profile", { age: "x".repeat(50), preference: "y".repeat(200) });
    p = await r.json();
    assert.equal(p.age.length, 20);
    assert.equal(p.preference.length, 80);
    // 备份导出带两项
    const pkg = await (await req("GET", "/api/data/export")).json();
    assert.equal(pkg.profile.age, p.age);
    assert.equal(pkg.profile.preference, p.preference);
  } finally {
    child.kill(); await wait(250);
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  }
});
