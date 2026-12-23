// 「快速」通道的语言：自由探索页（discovery.html）的请求本来就带 language，它是给模型 / 演示回放的上下文的一部分，靠它定回答语言。
// 2026-12-23 的报错批次曾把它从上下文里拿掉（英文笔记本的回放变成中文），这里锁住：回放按 language 给中 / 英。
// 真起 mock 服务——临时数据目录 + vault 副本 + 随机端口，不联网。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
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
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;

test("演示回放：自由探索页按请求里的 language 给中文或英文；没带 language 按中文", async () => {
  const dataDir = tmp("dynabook-flash-lang-"), vaultDir = tmp("dynabook-flash-lang-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  const call = async (body) => (await fetch(base + "/api/ai/studio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) })).json();
  try {
    const base_body = { engine: "discovery", opening: "How shadows form", motivation: "", depth: "", history: [], request: "How shadows form" };
    const en = await call({ ...base_body, language: "English", phase: "create" });
    assert.equal(en.action, "build");
    assert.equal(en.title, "Where the shadow points · preset demo");
    assert.equal(CJK.test(en.title + en.caption + en.principle), false, "英文笔记本的回放里没有中文");
    const zh = await call({ ...base_body, language: "Chinese", phase: "create" });
    assert.equal(zh.title, "影子的方向 · 预置示例");
    const none = await call({ ...base_body, phase: "create" });
    assert.equal(none.title, "影子的方向 · 预置示例", "没带 language 按中文");
    const sumEn = await call({ ...base_body, language: "English", phase: "synthesis" });
    assert.match(sumEn.text, /^Demo replay/);
    const sumZh = await call({ ...base_body, language: "Chinese", phase: "synthesis" });
    assert.match(sumZh.text, /^演示回放/);
    const audit = await call({ ...base_body, language: "English", phase: "audit" });
    assert.deepEqual(audit, { issue: "", model: "Mock" });
  } finally {
    await stopServer(child);
    for (const d of [dataDir, vaultDir]) fs.rmSync(d, { recursive: true, force: true });
  }
});
