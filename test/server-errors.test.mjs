// 服务端报错一律是学习者语言（红线 11）。两件事：
//   ① apiErrorMessage() / ownMessage()：服务端自己的提示原样返回；认不出的错误不再原样透传，换成一句人话，原始报错进 console；
//   ② 真起服务 + 假的模型接口：课堂回合、插画、自由实验室在「Key 不对 / 模型不存在 / 问得太快 / 什么都没画 / 服务商故障」时，
//      回给界面的是中英各一句的人话，不出现厂商名、状态码、内部原因。
// 起服务的用例照 test/red-lines.test.mjs 的写法——临时数据目录 + vault 副本 + 随机端口；模型接口是测试里起的本机假服务，不联网。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { apiErrorMessage, ownMessage } from "../lib/http.mjs";
import { ERR } from "../prompts.mjs";
import Anthropic from "@anthropic-ai/sdk";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const RAW = /https?:\/\/|\bJSON\b|ECONN|TypeError|undefined|null|stack|\b5\d\d\b|empty \(/i;

test("apiErrorMessage：认不出的错误换成一句人话（中英），原始报错进 console；服务端自己的提示原样返回", () => {
  const warnings = [], orig = console.warn;
  console.warn = (...a) => warnings.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(" "));
  const map = (e, lang) => apiErrorMessage(e, { lang }, { id: "custom" });
  try {
    const unknowns = [new TypeError("Cannot read properties of undefined (reading 'x')"), new SyntaxError("Unexpected token < in JSON at position 0"), new Error("fetch failed: ECONNRESET https://relay.example/v1"), "boom", undefined, null];
    for (const u of unknowns) for (const lang of ["zh", "en"]) assert.equal(map(u, lang), ERR[lang].api, `${String(u)} · ${lang}`);
    assert.equal(warnings.filter((w) => w.includes("未知错误")).length, unknowns.length * 2, "每条未知错误都进了 console");
    // 服务端自己的提示：带 4xx 状态的 httpError、正文就是 ERR 表里的某一句
    assert.equal(map(Object.assign(new Error("一次发来的内容太多了"), { status: 413 }), "zh"), "一次发来的内容太多了");
    assert.equal(map(new Error(ERR.en.noJson), "en"), ERR.en.noJson, "英文学习者看到的还是英文那句");
    assert.equal(map(new Error(ERR.zh.refusal), "zh"), ERR.zh.refusal);
    // SDK 的错误按类型翻译
    assert.equal(map(new Anthropic.APIConnectionTimeoutError(), "zh"), ERR.zh.timeout);
    assert.equal(map(new Anthropic.APIConnectionTimeoutError(), "en"), ERR.en.timeout);
    assert.equal(map(new Anthropic.APIConnectionError({ cause: new Error("ECONNREFUSED") }), "zh"), ERR.zh.api);
    assert.equal(map(new Anthropic.BadRequestError(400, { type: "error" }, "unexpected param output_config"), "en"), ERR.en.api);
    assert.equal(map(new Anthropic.AuthenticationError(401, { type: "error" }, "invalid x-api-key"), "zh"), ERR.zh.badKey);
    assert.equal(map(new Anthropic.NotFoundError(404, { type: "new_api_error" }, "Model x is not configured"), "en"), ERR.en.modelNotFound);
    assert.equal(map(new Anthropic.RateLimitError(429, { type: "error" }, "slow down"), "zh"), ERR.zh.rate);
    assert.equal(map(new Anthropic.InternalServerError(500, { type: "error" }, "boom"), "zh"), ERR.zh.api);
    for (const lang of ["zh", "en"]) for (const k of ["api", "timeout", "empty", "badKey", "modelNotFound", "rate", "noJson", "refusal", "truncated", "badProfile"]) assert.doesNotMatch(ERR[lang][k], RAW, `${lang}.${k} 不带技术细节`);
  } finally { console.warn = orig; }
  assert.equal(ownMessage(new Anthropic.AuthenticationError(401, {}, "x")), null, "SDK 的错误虽然也带 4xx 状态，但不算服务端自己的提示");
  assert.equal(ownMessage(Object.assign(new Error("内部故障"), { status: 500 })), null, "5xx 不算");
  assert.equal(ownMessage(new Error("随便一句话")), null);
});

test("源码守卫：模型调用路由里不再有写给开发者看的原始文案被直接发给界面", () => {
  const src = fs.readFileSync(path.join(ROOT, "routes", "ai.mjs"), "utf8");
  assert.doesNotMatch(src, /message: `empty \(/, "插画空输出不再把内部原因发给界面");
  assert.doesNotMatch(src, /DeepSeek 未输出|DeepSeek Flash 请求失败/, "不带厂商名的原始文案");
  assert.doesNotMatch(src, /\? *"生成超时" *:/, "超时提示要中英都给");
  const http = fs.readFileSync(path.join(ROOT, "lib", "http.mjs"), "utf8");
  assert.doesNotMatch(http, /return e\?\.message \|\| String\(e\)/, "apiErrorMessage 不再原样透传未知报错");
});

// ---------- 假的模型接口 ----------
// Anthropic 协议：POST /v1/messages；OpenAI 协议：POST /v1/chat/completions。剧本由测试经 POST /__mode 切换（模型请求是 Dynabook 服务端发出的，带不了自定义头）
function startFakeModel() {
  const seen = [];
  let current = "ok";
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      if (req.url === "/__mode") { current = JSON.parse(raw || "{}").mode || "ok"; res.end("ok"); return; }
      const mode = current;
      let parsed = null; try { parsed = JSON.parse(raw || "null"); } catch {}
      seen.push({ url: req.url, mode, auth: req.headers["x-api-key"] || req.headers.authorization, body: raw.length, json: parsed && typeof parsed === "object" ? parsed : null });
      res.setHeader("Content-Type", "application/json");
      if (mode === "http-401") { res.statusCode = 401; return res.end(JSON.stringify({ error: { message: "invalid api key sk-leaked-key-123", type: "new_api_error" } })); }
      if (mode === "http-404") { res.statusCode = 404; return res.end(JSON.stringify({ error: { message: "Model nope is not configured for any group available to this request", type: "new_api_error" } })); }
      if (mode === "http-429") { res.statusCode = 429; return res.end(JSON.stringify({ error: { message: "rate limited" } })); }
      if (mode === "http-500") { res.statusCode = 500; return res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "upstream crashed at https://db.internal:5432" } })); }
      const body = JSON.parse(raw || "{}");
      if (req.url === "/v1/chat/completions") {
        if (mode === "truncated-scene") {
          res.setHeader("Content-Type", "text/event-stream");
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '{"title":"半截",' }, finish_reason: null }] })}\n\n`);
          return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "" }, finish_reason: "length" }] })}\n\ndata: [DONE]\n\n`);
        }
        res.setHeader("Content-Type", "text/event-stream");
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '{"title":"x","caption":"y","action":"build",' }, finish_reason: null }] })}\n\n`);
        return res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      }
      // Anthropic 协议：message_start →（可选文本块）→ message_delta → message_stop
      const ev = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      res.setHeader("Content-Type", "text/event-stream");
      ev("message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
      if (mode === "empty") {
        ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
        ev("content_block_stop", { type: "content_block_stop", index: 0 });
        ev("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } });
      } else {
        ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
        ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: '{"op":"say","text":"你好"}\n' } });
        ev("content_block_stop", { type: "content_block_stop", index: 0 });
        ev("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } });
      }
      ev("message_stop", { type: "message_stop" });
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, seen, set: (mode) => fetch(`http://127.0.0.1:${server.address().port}/__mode`, { method: "POST", body: JSON.stringify({ mode }) }).then(() => {}), close: () => new Promise((r) => server.close(r)) })));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs"], {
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
// 读 SSE：返回 { deltas, errors, done }
async function readSse(res) {
  const text = await res.text();
  const blocks = text.split("\n\n").filter(Boolean).map((b) => ({ ev: /^event: (.*)$/m.exec(b)?.[1], data: /^data: (.*)$/m.exec(b)?.[1] || "" }));
  return { deltas: blocks.filter((b) => b.ev === "delta").map((b) => JSON.parse(b.data).t).join(""), errors: blocks.filter((b) => b.ev === "error").map((b) => JSON.parse(b.data).message), done: blocks.some((b) => b.ev === "done") };
}
const post = (base, p, body, headers = {}) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });

test("真起服务 + 假模型接口：各调用点回给界面的都是人话，原始报错不出服务端", async () => {
  const fake = await startFakeModel();
  const dataDir = tmp("dynabook-srv-err-"), vaultDir = tmp("dynabook-srv-err-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  // 直接写配置（本机假接口是 http，设置界面只收 https，所以不经接口）；没有环境变量 → 「快速」通道也走它
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ provider: "custom", effort: "low", speed: "fast", lang: "zh", keys: { custom: "sk-test-key" }, models: { custom: "fake-model" }, baseURLs: { custom: `http://127.0.0.1:${fake.port}` } }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  const check = (label, text, lang, key) => {
    assert.equal(text, ERR[lang][key], `${label}：应是 ${lang}.${key}`);
    assert.doesNotMatch(text, RAW, `${label}：不带技术细节`);
  };
  try {
    const nb = await (await fetch(base + "/api/notebooks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purpose: "测试报错" }) })).json();

    // 课堂回合：服务商 500 → 原始报错（内网地址、堆栈）不出服务端
    await fake.set("http-500");
    const turnFail = await readSse(await post(base, "/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger: "start" }));
    assert.equal(turnFail.done, false);
    assert.equal(turnFail.errors.length, 1);
    check("课堂回合 · 服务商故障（zh）", turnFail.errors[0], "zh", "api");
    // 课堂回合：正常时指令照常转发
    await fake.set("ok");
    const turnOk = await readSse(await post(base, "/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger: "start" }));
    assert.match(turnOk.deltas, /"op":"say"/);
    assert.equal(turnOk.done, true);
    assert.deepEqual(turnOk.errors, []);

    // 插画：模型什么都没画 → 人话（原先回的是 `empty (end_turn)`）
    await fake.set("empty");
    const drawEmpty = await readSse(await post(base, "/api/ai/draw", { notebookId: nb.id, subject: "物理", w: 400, h: 300 }));
    assert.equal(drawEmpty.deltas, "");
    assert.equal(drawEmpty.errors.length, 1);
    check("插画 · 什么都没画（zh）", drawEmpty.errors[0], "zh", "empty");
    assert.equal(drawEmpty.errors[0].includes("end_turn"), false);

    // 自由实验室（OpenAI 协议）：四种失败各一句，中英各验
    const cases = [["http-401", "badKey"], ["http-404", "modelNotFound"], ["http-429", "rate"], ["truncated-scene", "incomplete"]];
    for (const lang of ["zh", "en"]) {
      for (const [mode, key] of cases) {
        await fake.set(mode);
        const res = await post(base, "/api/ai/studio", { phase: "create", request: "画一个自由落体", language: lang === "en" ? "English" : "Chinese" });
        const out = await res.json();
        assert.ok([422, 502].includes(res.status), `${mode} → HTTP ${res.status}`);
        const expected = key === "incomplete" ? (lang === "en" ? "The scene didn’t finish this time. Please try again." : "这次没有写出完整的场景，请再试一次。") : ERR[lang][key];
        assert.equal(out.error, expected, `自由实验室 · ${mode} · ${lang}`);
        assert.doesNotMatch(out.error, RAW);
        assert.equal(out.error.includes("DeepSeek"), false, "不带厂商名");
      }
    }
    // 给模型的上下文：自由探索页请求里的 language 属于上下文（靠它定回答语言，键的位置也不变）；
    // 自由实验室页新加的 language 只用来挑报错文案，不进上下文
    await fake.set("ok");
    await post(base, "/api/ai/studio", { engine: "discovery", language: "English", opening: "How shadows form", motivation: "", depth: "", history: [], request: "How shadows form", phase: "create" });
    await post(base, "/api/ai/studio", { phase: "create", request: "画一个自由落体", language: "Chinese", scene: { title: "t" } });
    // 假接口收到的是 OpenAI 协议的请求：Dynabook 的上下文在 messages[1].content[0].text 里（一段 JSON 文本）
    const sent = fake.seen.filter((s) => s.url.startsWith("/v1/chat/completions") && s.json).map((s) => { try { return JSON.parse(s.json.messages[1].content[0].text); } catch { return null; } }).filter(Boolean);
    const disc = sent.find((j) => j.engine === "discovery"), stud = sent.find((j) => !j.engine && "scene" in j);
    assert.ok(disc && stud, "两种页面的请求都到了模型接口");
    assert.deepEqual(Object.keys(disc).slice(0, 3), ["engine", "language", "opening"], "language 在上下文里、位置不变");
    assert.equal(disc.language, "English");
    assert.ok(stud, "自由实验室请求到了模型接口");
    assert.equal("language" in stud, false, "自由实验室的 language 不进给模型的上下文");
    // 假接口确实被按两种协议调用过，且 Key 是从配置里带上的
    const seenBrief = JSON.stringify(fake.seen.map((s) => `${s.url} ${s.mode} ${String(s.auth).slice(0, 18)}`));
    assert.ok(fake.seen.some((s) => s.url.startsWith("/v1/messages") && String(s.auth).includes("sk-test-key")), "Anthropic 协议：Key 来自配置（SDK 放在鉴权头里）· " + seenBrief);
    assert.ok(fake.seen.some((s) => s.url.startsWith("/v1/chat/completions") && s.auth === "Bearer sk-test-key"), "OpenAI 协议：Bearer 来自配置 · " + seenBrief);
  } finally {
    await stopServer(child);
    await fake.close();
    for (const d of [dataDir, vaultDir]) fs.rmSync(d, { recursive: true, force: true });
  }
});
