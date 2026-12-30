// r7/model-backup · 主备模型互备测试（DeepSeek 主、智谱备只是部署配置；测试用本机假模型验证机制本身）：
//   ① 主健康优先主、主失败自动切备；
//   ② 流式只在还没吐字时切备，已吐字绝不重发（避免半段混杂）；
//   ③ 主备全失败 → allModelsFailed + 学习者语言提示（无状态码 / 厂商名 / 原始报错）；
//   ④ 快速接口兼容不认 thinking 参数的网关（422 去参重试一次），并在失败时回落备用；
//   ⑤ 真起服务端到端 /api/ai/turn：备用接管、双失败 SSE error 文案、备用 Key 不进 /api/config 与备份。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const load = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
const rm = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} };

const BASE_TMP = tmp("dynabook-backup-root-");
process.env.DYNA_DATA_DIR = path.join(BASE_TMP, "data");
process.env.DYNA_VAULT_DIR = path.join(BASE_TMP, "vault");
fs.mkdirSync(process.env.DYNA_DATA_DIR, { recursive: true });
for (const env of ["DEEPSEEK_API_KEY", "MINIMAX_API_KEY", "DYNA_API_KEY", "ANTHROPIC_API_KEY"]) delete process.env[env];

const { AI_UNREACHABLE, ERR } = await load("prompts.mjs");
const { createWithBackup, streamWithBackup, flashReply } = await load("lib/ai-client.mjs");
const { apiErrorMessage, ownMessage } = await load("lib/http.mjs");
const { exportBackup } = await load("lib/backup.mjs");

// 可编程假模型：同时接 Anthropic /v1/messages 与 OpenAI /v1/chat/completions
function fakeModel(label, opts = {}) {
  const state = { mode: "ok", calls: [] };
  const server = http.createServer(async (req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", async () => {
      let json = {};
      try { json = body ? JSON.parse(body) : {}; } catch {}
      const isMessages = /\/v1\/messages$/.test(req.url || "");
      const isChat = /\/v1\/chat\/completions$/.test(req.url || "");
      state.calls.push({ url: req.url, isMessages, isChat, json });
      if (!isMessages && !isChat) { res.statusCode = 404; return res.end("{}"); }
      const sendAnthropicJson = (text) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "m_" + label, type: "message", role: "assistant", model: label, content: text ? [{ type: "text", text }] : [], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 8 } }));
      };
      const sendChatJson = (text) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "c_" + label, object: "chat.completion", model: label, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: text } }] }));
      };

      // 模式 1：完全不兼容 thinking 的网关——带 thinking 一律 422
      if (state.mode === "reject-thinking" && json.thinking) {
        res.writeHead(422, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ object: "error", message: "thinking: Extra inputs are not permitted", param: "thinking", code: 3051 }));
      }
      if (state.mode === "fail") {
        res.writeHead(500, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ type: "error", error: { type: "internal_error", message: "internal failure at " + label } }));
      }
      if (isMessages && json.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
        const ev = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
        ev("message_start", { message: { id: "m1", type: "message", role: "assistant", model: label, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
        ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
        if (state.mode === "partial-error") {
          ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: "PARTIAL-" + label } });
          await wait(30);
          return res.destroy(); // 吐了一部分就断流
        }
        const text = opts.streamText || `STREAM-${label}`;
        for (const piece of [text]) { ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: piece } }); await wait(10); }
        ev("content_block_stop", { index: 0 });
        ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
        ev("message_stop", {});
        return res.end();
      }
      const replyText = typeof opts.text === "function" ? opts.text(json) : (opts.text || `TEXT-${label}`);
      return isMessages ? sendAnthropicJson(replyText) : sendChatJson(replyText);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}`, state })));
}

const startServer = async (srv) => new Promise((r) => srv.server.listening ? r(srv) : srv.server.once("listening", () => r(srv)));
const cfgOf = (primaryBase, backupBase, extra = {}) => ({
  provider: "custom", effort: "low", speed: "fast", lang: "zh",
  keys: { custom: "key-primary-secret" }, models: { custom: "primary-model" }, baseURLs: { custom: primaryBase },
  fallbacks: [{ baseURL: backupBase, model: "backup-model", key: "key-backup-secret" }],
  ...extra,
});

test("createWithBackup：主模型健康时只调主；主模型失败（500）自动切备用并返回备用结果", async () => {
  const p = await fakeModel("p"), b = await fakeModel("b");
  try {
    const cfg = cfgOf(p.base, b.base);
    const msg1 = await createWithBackup(cfg, { system: "s", messages: [{ role: "user", content: "hi" }] });
    assert.equal(msg1.content[0].text, "TEXT-p");
    assert.equal(p.state.calls.length, 1);
    assert.equal(b.state.calls.length, 0, "主模型健康时备用 0 调用");

    p.state.mode = "fail";
    const msg2 = await createWithBackup(cfg, { system: "s", messages: [{ role: "user", content: "hi" }] });
    assert.equal(msg2.content[0].text, "TEXT-b");
    assert.equal(p.state.calls.length, 2);
    assert.equal(b.state.calls.length, 1, "主模型失败后备用接管 1 次");
  } finally { p.server.close(); b.server.close(); }
});

test("streamWithBackup：未出字失败切备用成功；已吐出部分文字绝不切备用；主动取消不重试", async () => {
  const p = await fakeModel("p", { streamText: "主模型正文" }), b = await fakeModel("b", { streamText: "备用模型正文" });
  try {
    const cfg = cfgOf(p.base, b.base);
    // 1) 主完全失败（500）→ 备用流式完成
    p.state.mode = "fail";
    const deltas = [];
    const r1 = await streamWithBackup(cfg, { system: "s", messages: [{ role: "user", content: "hi" }] }, {}, { onText: (t) => deltas.push(t) });
    assert.equal(deltas.join(""), "备用模型正文");
    assert.equal(r1.msg.stop_reason, "end_turn");
    assert.equal(b.state.calls.length, 1);

    // 2) 主吐了一半断流 → 抛错，备用 0 新增调用
    p.state.mode = "partial-error";
    const deltas2 = [];
    await assert.rejects(() => streamWithBackup(cfg, { system: "s", messages: [{ role: "user", content: "hi" }] }, {}, { onText: (t) => deltas2.push(t) }));
    assert.ok(deltas2.join("").includes("PARTIAL-p"), "主模型已吐出的部分如实交给上层");
    assert.equal(b.state.calls.length, 1, "已出字后失败不允许切备用重画");

    // 3) 调用方 signal 已 abort → 不重试备用
    const ac = new AbortController(); ac.abort();
    p.state.mode = "fail";
    await assert.rejects(() => createWithBackup(cfg, { system: "s", messages: [{ role: "user", content: "hi" }] }, { signal: ac.signal }));
    assert.equal(b.state.calls.length, 1);
  } finally { p.server.close(); b.server.close(); }
});

test("双模型全失败：allModelsFailed 标记 + 中英学习者语言提示（无状态码/厂商名/报错原文），ownMessage 认账", async () => {
  const p = await fakeModel("p"), b = await fakeModel("b");
  try {
    p.state.mode = b.state.mode = "fail";
    let err = null;
    try { await createWithBackup(cfgOf(p.base, b.base), { system: "s", messages: [{ role: "user", content: "hi" }] }); } catch (e) { err = e; }
    assert.ok(err && err.allModelsFailed === true, "错误带 allModelsFailed 标记");
    for (const lang of ["zh", "en"]) {
      const msg = apiErrorMessage(err, { lang }, { id: "custom" });
      assert.equal(msg, AI_UNREACHABLE[lang]);
      assert.equal(ownMessage(err), null, "原始 SDK 错误仍不被 ownMessage 当自有文案");
      assert.equal(ownMessage(new Error(AI_UNREACHABLE[lang])), AI_UNREACHABLE[lang], "人话提示进 ownMessage 白名单");
      assert.doesNotMatch(msg, /500|\bHTTP\b|DeepSeek|GLM|glm|Claude|internal_error|api\.[a-z]/i, "提示不含技术词与厂商名");
    }
  } finally { p.server.close(); b.server.close(); }
});

test("未配置 fallbacks 的单模型：主失败原样抛出原错误与既有文案（无 Key / 故障 / 限速分类不变）", async () => {
  const p = await fakeModel("solo");
  try {
    p.state.mode = "fail";
    const soloCfg = { provider: "custom", effort: "low", speed: "fast", lang: "zh", keys: { custom: "k" }, models: { custom: "m" }, baseURLs: { custom: p.base } };
    let err = null;
    try { await createWithBackup(soloCfg, { system: "s", messages: [{ role: "user", content: "hi" }] }); } catch (e) { err = e; }
    assert.ok(err && !err.allModelsFailed, "无备用时绝不打 allModelsFailed");
    assert.equal(apiErrorMessage(err, { lang: "zh" }, { id: "custom" }), ERR.zh.api);
    assert.equal(apiErrorMessage(err, { lang: "en" }, { id: "custom" }), ERR.en.api);
  } finally { p.server.close(); }
});

test("flashReply：自动兼容拒绝 thinking 的网关（去参重试一次）；主接口持续 500 时回落备用 Anthropic", async () => {
  const p = await fakeModel("p", { text: JSON.stringify({ from: "primary" }) });
  const b = await fakeModel("b", { text: JSON.stringify({ from: "backup" }) });
  try {
    // 临时写 config.json 让 loadConfig / flashEndpoint 读到主接口与 fallbacks
    fs.writeFileSync(path.join(process.env.DYNA_DATA_DIR, "config.json"), JSON.stringify(cfgOf(p.base, b.base)));
    p.state.mode = "reject-thinking";
    const r1 = await flashReply([{ type: "text", text: "hi" }], new AbortController().signal, "只输出 JSON");
    assert.deepEqual(r1, { from: "primary" });
    assert.equal(p.state.calls.length, 2, "第一次带 thinking 被 422，第二次去掉 thinking 成功");
    assert.equal(p.state.calls[0].json.thinking !== undefined, true);
    assert.equal(p.state.calls[1].json.thinking === undefined, true, "第二次请求不再带 thinking");
    assert.equal(b.state.calls.length, 0, "去参后成功就不动用备用");

    // 主接口彻底 500 → 自动走备用
    p.state.mode = "fail";
    const r2 = await flashReply([{ type: "text", text: "hi" }], new AbortController().signal, "只输出 JSON");
    assert.deepEqual(r2, { from: "backup" }, "flashReply 失败回落到备用");
    assert.ok(b.state.calls.length >= 1 && b.state.calls.at(-1).isMessages, "备用走 Anthropic /v1/messages");

    // 主备都失败 → allModelsFailed
    b.state.mode = "fail";
    let err = null;
    try { await flashReply([{ type: "text", text: "hi" }], new AbortController().signal, "只输出 JSON"); } catch (e) { err = e; }
    assert.ok(err?.allModelsFailed === true, "快速接口双失败也带 allModelsFailed");

    // 显式传独立 endpoint（单测用法）时保持单次调用原样抛错，不乱切配置里的备用
    b.state.mode = "ok";
    const before = b.state.calls.length;
    await assert.rejects(() => flashReply([{ type: "text", text: "hi" }], new AbortController().signal, "只输出 JSON", { key: "k", baseURL: p.base, model: "m", anthropic: false }));
    assert.equal(b.state.calls.length, before, "显式 endpoint 不触发默认备用链");
  } finally { p.server.close(); b.server.close(); }
});

function copyVaultForTest() {
  const d = tmp("dynabook-backup-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer(); s.once("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

test("端到端 server.mjs：主挂备用接管 SSE 回合；双失败 SSE error 回人话提示；备用 Key 不进配置接口与备份导出", { timeout: 60000 }, async () => {
  const p = await fakeModel("primary-e2e", { streamText: '{"op":"write","text":"来自主","x":100,"y":100,"w":400,"size":34}\n' });
  const b = await fakeModel("backup-e2e", { streamText: '{"op":"write","text":"来自备用","x":100,"y":100,"w":400,"size":34}\n' });
  const dataDir = tmp("dynabook-backup-e2e-data-"), vaultDir = copyVaultForTest();
  let child = null;
  try {
    p.state.mode = "fail";
    fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify(cfgOf(p.base, b.base)));
    fs.mkdirSync(path.join(dataDir, "notebooks"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "notebooks", "nb-backup-e2e.json"), JSON.stringify({ id: "nb-backup-e2e", title: "互备测试", purpose: "测试主备", lang: "zh", pages: [{ id: "p1", items: [] }], log: [], elements: [] }));

    const port = await freePort(), base = `http://127.0.0.1:${port}`;
    child = await new Promise((resolve, reject) => {
      const c = spawn(process.execPath, ["server.mjs"], {
        cwd: ROOT,
        env: { ...process.env, PORT: String(port), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir, DYNA_LESSON_BATCH: "", DYNA_TURN_TIMEOUT_MS: "15000" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      const timer = setTimeout(() => { c.kill(); reject(new Error("server timeout: " + out)); }, 15000);
      const onD = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(c); } };
      c.stdout.on("data", onD); c.stderr.on("data", onD);
      c.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error("exit " + code + ": " + out)); } });
    });

    const turn = async () => {
      const r = await fetch(base + "/api/ai/turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notebookId: "nb-backup-e2e", trigger: "ask", pageIndex: 0 }), signal: AbortSignal.timeout(25000) });
      return r.text();
    };
    const parseSse = (raw) => raw.split("\n\n").filter(Boolean).map((blk) => ({ ev: /^event: (.*)$/m.exec(blk)?.[1], data: /^data: (.*)$/m.exec(blk)?.[1] || "" }));
    const raw1 = await turn();
    const blocks1 = parseSse(raw1);
    const text1 = blocks1.filter((x) => x.ev === "delta").map((x) => JSON.parse(x.data).t).join("");
    assert.ok(text1.includes("来自备用"), "主模型失败时 SSE 正文来自备用模型：" + raw1.slice(0, 200));
    assert.ok(blocks1.some((x) => x.ev === "done"), "回合正常 done 结束");

    // 双失败 → SSE error 是人话提示
    b.state.mode = "fail";
    const raw2 = await turn();
    const blocks2 = parseSse(raw2);
    const errors = blocks2.filter((x) => x.ev === "error").map((x) => JSON.parse(x.data).message);
    assert.ok(errors.length >= 1, "双失败有 error 事件：" + raw2.slice(0, 300));
    assert.equal(errors[0], AI_UNREACHABLE.zh);
    assert.doesNotMatch(errors[0], /500|HTTP|DeepSeek|GLM|api\.oases|bigmodel|thinking/i);

    // 备用 Key 不外泄：/api/config 与备份导出
    const cfgText = await (await fetch(base + "/api/config")).text();
    assert.ok(!cfgText.includes("key-backup-secret") && !cfgText.includes("key-primary-secret"), "配置接口不返回任何 Key");
    const cfgJson = JSON.parse(cfgText);
    assert.equal(cfgJson.providers.custom.model, "primary-model", "配置接口仍显示主模型名");
    const backupText = JSON.stringify(exportBackup({ dataDir }));
    assert.ok(!backupText.includes("key-backup-secret") && !backupText.includes("key-primary-secret"), "备份导出不包含主备 Key");
  } finally {
    if (child) { child.kill(); await wait(250); try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} }
    p.server.close(); b.server.close();
    rm(dataDir); rm(vaultDir); rm(process.env.DYNA_DATA_DIR); rm(BASE_TMP);
  }
});
