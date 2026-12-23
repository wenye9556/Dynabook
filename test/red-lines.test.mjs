// 给红线加锁：下面每条断言对应一条「任何打磨都不得削弱」的规则（见 docs/产品规格.md 与主控的九条红线）。
// 真起一个 --mock 服务（临时数据目录 + vault 副本 + 随机端口），不碰真实 data/。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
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
function copyVault() {
  const d = tmp("dynabook-redline-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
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
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}

const LIMIT = 25 * 1024 * 1024;   // server.mjs 里 readBody 的默认上限

test("red line: a request body over 25MB is rejected with 413 and leaves no trace", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, tmp("dynabook-redline-data-"), copyVault());
  try {
    const before = await (await fetch(base + "/api/profile")).json();
    // 恰好超出一个字节：服务端读完整个请求体才判定超限，连接可以干净地回 413（不会被半截上传打断）
    const res = await fetch(base + "/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(LIMIT + 1) }),
    });
    assert.equal(res.status, 413, "超过 25MB 必须是 413");
    const after = await (await fetch(base + "/api/profile")).json();
    assert.equal(after.text, before.text, "被拒的请求不能写进档案");
    assert.deepEqual(after.history, before.history);
    // 上限之内（25MB − 1 字节）照常受理：证明 413 来自上限而不是别的错误
    const ok = await fetch(base + "/api/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "y".repeat(LIMIT - 64) }) });
    assert.equal(ok.status, 200);
  } finally { await stopServer(child); }
});

test("red line: every response carries nosniff and Referrer-Policy, including API JSON and error responses", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, tmp("dynabook-redline-data-"), copyVault());
  try {
    const cases = [
      ["GET", "/api/config"],
      ["GET", "/api/graph"],
      ["GET", "/index.html"],
      ["GET", "/manifest.webmanifest"],
      ["GET", "/icon.svg"],
      ["GET", "/app.js"],
      ["POST", "/api/data/import", { schema: "other" }],        // 400 的 JSON 错误响应
      ["POST", "/api/demo/enter", {}],
    ];
    for (const [method, urlPath, body] of cases) {
      const res = await fetch(base + urlPath, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
      assert.ok(res.status < 500, `${method} ${urlPath} 不该是 5xx（实际 ${res.status}）`);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff", `${method} ${urlPath}`);
      assert.equal(res.headers.get("referrer-policy"), "same-origin", `${method} ${urlPath}`);
    }
  } finally { await stopServer(child); }
});

test("red line: static files cannot escape public/, not even into a sibling folder with the same prefix", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, tmp("dynabook-redline-data-"), copyVault());
  try {
    for (const p of ["/..%2Fserver.mjs", "/..%2Fpublic-evil%2Fx.js", "/..%5cserver.mjs", "/videos/..%5cserver.mjs", "/videos/..%2F..%2Fpackage.json"]) {
      const res = await fetch(base + p);
      assert.equal(res.status, 403, `${p} 必须 403（实际 ${res.status}）`);
      assert.ok(!(await res.text()).includes("import "), `${p} 没有泄露文件内容`);
    }
  } finally { await stopServer(child); }
});
