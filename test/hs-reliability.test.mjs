// HS-4：课堂回合显式超时（假模型挂起 → 1s 内回人话 error + done）；正常流式不受影响；前端有停止/重试。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ERR } from "../prompts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer(); srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

let mode = "hang";
const fake = http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  if (mode === "hang") return;   // 接受请求但永不响应
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const ev = (n, d) => res.write(`event: ${n}\ndata: ${JSON.stringify(d)}\n\n`);
  ev("message_start", { type: "message_start", message: { id: "msg_fake", type: "message", role: "assistant", model: "fake", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });
  ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  for (const op of [{ op: "see", text: "看到空白页" }, { op: "write", text: "你好", x: 100, y: 100, w: 200, size: 34 }]) {
    ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify(op) + "\n" } });
  }
  ev("content_block_stop", { type: "content_block_stop", index: 0 });
  ev("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
  ev("message_stop", { type: "message_stop" });
  res.end();
});

function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs"], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir, DYNA_TURN_TIMEOUT_MS: "1000" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("server start timeout: " + out)); }, 10000);
    const onData = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(child); } };
    child.stdout.on("data", onData); child.stderr.on("data", onData);
    child.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); } });
  });
}
const blocks = (sse) => sse.split("\n\n").filter(Boolean).map((b) => ({
  ev: /^event: (.*)$/m.exec(b)?.[1], data: JSON.parse(/^data: (.*)$/m.exec(b)?.[1] || "{}"),
}));

test("挂起的模型：课堂回合 1s 超时，回学习者语言的 error + done，不露原始报错", async () => {
  const fakePort = await freePort();
  await new Promise((r) => fake.listen(fakePort, "127.0.0.1", r));
  const dataDir = tmp("dynabook-rel-data-"), vaultDir = tmp("dynabook-rel-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({
    provider: "custom", effort: "low", speed: "fast", lang: "zh",
    keys: { custom: "test-key" }, models: { custom: "fake-model" }, baseURLs: { custom: `http://127.0.0.1:${fakePort}` },
  }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  try {
    const nb = await (await fetch(base + "/api/notebooks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lang: "zh", title: "超时测试", purpose: "测试" }) })).json();
    const post = () => fetch(base + "/api/ai/turn", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notebookId: nb.id, pageIndex: 0, trigger: "start", lasso: null, elements: "（空白页）" }),
      signal: AbortSignal.timeout(8000),
    });
    // 挂起：1s 超时
    mode = "hang";
    let t0 = Date.now();
    let r = await post();
    let bs = blocks(await r.text());
    const elapsed = Date.now() - t0;
    const err = bs.find((b) => b.ev === "error"), done = bs.find((b) => b.ev === "done");
    assert.ok(err, "有 error 事件");
    assert.equal(err.data.message, ERR.zh.timeout, "回的是学习者语言的超时文案");
    assert.doesNotMatch(err.data.message, /timeout|abort|Error|500|模型/i, "不带技术词");
    assert.equal(done, undefined, "错误回合不补 done（与既有 error 事件语义一致）");
    assert.ok(elapsed >= 900 && elapsed < 5000, "约 1s 超时，不会挂住（实测 " + elapsed + "ms）");
    // 正常流式
    mode = "ok";
    r = await post();
    bs = blocks(await r.text());
    const text = bs.filter((b) => b.ev === "delta").map((b) => b.data.t).join("");
    assert.match(text, /"op":"see"/);
    assert.match(text, /"op":"write"/);
    assert.ok(bs.some((b) => b.ev === "done" && b.data.stop === "end_turn"), "正常回合照常 done");
  } finally {
    child.kill(); await wait(250);
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    fake.close();
    for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  }
});

test("前端：有停止按钮与重试按钮；中英文案齐全", () => {
  const app = fs.readFileSync(path.join(ROOT, "public/app.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
  const i18n = fs.readFileSync(path.join(ROOT, "public/i18n.js"), "utf8");
  assert.match(html, /id="btnStop"/);
  assert.match(app, /btnStop"\)\.onclick = \(\) => \{ turnUserStopped = true; turnAbort\?\.abort\(\); \}/);
  assert.match(app, /label: t\("retry"\)/);
  for (const k of ["retry", "stop", "stStopped"]) {
    assert.ok(new RegExp(`\\b${k}: "`).test(i18n), `i18n 有 ${k}`);
  }
});
