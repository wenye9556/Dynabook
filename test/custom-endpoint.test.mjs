// 自定义接口（设置里的第三个服务商）：任何同时兼容 Anthropic Messages 与 OpenAI 协议的中转站。
//   ① 地址 / 模型 / Key 的存取与校验（normalizeBaseURL、customComplete、getClient）；
//   ② 「快速」功能的凭据来源：环境变量优先，其次自定义接口，都没有则不可用（flashEndpoint / flashReply）；
//   ③ 报错是学习者语言（没填全、模型不存在）；
//   ④ 真起服务：保存 → 读回（Key 不回传）、不完整的配置存不进去、「快速」功能确实改走自定义接口。
// 进程内的用例在导入 lib/store.mjs 之前先把数据目录指到临时目录，不碰真实 data/。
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
process.env.DYNA_DATA_DIR = tmp("dynabook-custom-data-");   // 必须在导入 lib/ 之前
delete process.env.DEEPSEEK_API_KEY; delete process.env.DYNA_API_KEY;

const store = await import("../lib/store.mjs");
const { PROVIDERS, providerOf, getClient, customComplete, normalizeBaseURL, flashEndpoint } = store;
const { buildRequest, flashReply } = await import("../lib/ai-client.mjs");
const { apiErrorMessage } = await import("../lib/http.mjs");
const { ERR } = await import("../prompts.mjs");
const Anthropic = (await import("@anthropic-ai/sdk")).default;

const TECH = /https?:\/\/|\bjson\b|baseURL|api[_ ]?key\s*(is|required)|\b404\b|undefined|null|error/i;
const base = () => ({ provider: "custom", effort: "low", speed: "fast", lang: "zh", keys: {}, models: {}, baseURLs: {} });
const full = () => ({ ...base(), keys: { custom: "sk-test-123" }, models: { custom: "relay-model-x" }, baseURLs: { custom: "https://relay.invalid" } });

test("自定义接口：地址统一存成不带 /v1 的根地址；三项缺一不可", () => {
  assert.ok(PROVIDERS.custom, "服务商表里有 custom");
  assert.equal(PROVIDERS.custom.baseURL, "", "没有默认地址");
  assert.equal(PROVIDERS.custom.model, "", "没有默认模型");
  assert.deepEqual(
    ["https://relay.example/v1", "https://relay.example/v1/", "https://relay.example/", "https://relay.example", "https://api.minimax.io/anthropic", "", "  "].map(normalizeBaseURL),
    ["https://relay.example", "https://relay.example", "https://relay.example", "https://relay.example", "https://api.minimax.io/anthropic", "", ""],
  );
  assert.equal(customComplete(base()), false);
  assert.equal(customComplete({ ...full(), keys: {} }), false, "缺 Key");
  assert.equal(customComplete({ ...full(), models: {} }), false, "缺模型");
  assert.equal(customComplete({ ...full(), baseURLs: {} }), false, "缺地址");
  assert.equal(customComplete(full()), true);
  const P = providerOf(full());
  assert.deepEqual([P.id, P.key, P.model, P.baseURL], ["custom", "sk-test-123", "relay-model-x", "https://relay.invalid"]);
});

test("自定义接口：没填全时 getClient 报 400 学习者语言（中英）；填全后客户端用填的地址与 Key", () => {
  for (const lang of ["zh", "en"]) {
    let thrown = null;
    try { getClient({ ...full(), models: {}, lang }); } catch (e) { thrown = e; }
    assert.equal(thrown?.status, 400);
    assert.equal(thrown.message, ERR[lang].customIncomplete);
    assert.doesNotMatch(thrown.message, TECH, `${lang} 报错不带技术细节`);
  }
  const client = getClient(full());
  assert.equal(client.baseURL, "https://relay.invalid", "客户端地址 = 根地址（SDK 自己补 /v1/messages）");
  assert.equal(client.apiKey, "sk-test-123");
});

test("「快速」功能的凭据：环境变量优先（DeepSeek 官方）；没有环境变量时用自定义接口；都没有则不可用", () => {
  const saved = process.env.DEEPSEEK_API_KEY;
  try {
    assert.equal(flashEndpoint(base()), null, "没配自定义接口、也没有环境变量");
    const custom = flashEndpoint(full());
    assert.equal(custom.source, "custom");
    assert.deepEqual([custom.baseURL, custom.key, custom.model], ["https://relay.invalid", "sk-test-123", "relay-model-x"]);
    assert.equal(flashEndpoint({ ...full(), models: {} }), null, "自定义接口没填全时「快速」功能仍不可用");
    process.env.DEEPSEEK_API_KEY = "env-key";
    const env = flashEndpoint(full());
    assert.equal(env.source, "env");
    assert.deepEqual([env.baseURL, env.key, env.model], ["https://api.deepseek.com", "env-key", "deepseek-flash"]);
  } finally {
    if (saved === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = saved;
  }
});

test("flashReply 与课堂请求都走自定义接口填的地址 / Key / 模型；「实时」模式不会把它换成别的模型", async () => {
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: '{"text":"你好","tool":"write"}' } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const reply = await flashReply([{ type: "text", text: "问题" }], new AbortController().signal, "系统提示", flashEndpoint(full()));
    assert.deepEqual(reply, { text: "你好", tool: "write" });
    const image = await flashReply([{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } }], new AbortController().signal, undefined, flashEndpoint(full()));
    assert.ok(image, "带图的请求也发得出去");
  } finally { globalThis.fetch = realFetch; }
  assert.equal(seen.length, 2);
  for (const s of seen) {
    assert.equal(s.url, "https://relay.invalid/v1/chat/completions", "OpenAI 协议：根地址 + /v1/chat/completions");
    assert.equal(s.auth, "Bearer sk-test-123");
    assert.equal(s.body.model, "relay-model-x");
  }
  assert.equal(seen[1].body.messages[1].content[0].type, "image_url", "图片转成 OpenAI 协议的 image_url");
  // 课堂回合（Anthropic 协议）
  for (const speed of ["fast", "deep"]) {
    const { api, params } = buildRequest({ ...full(), speed }, { system: "s", messages: [{ role: "user", content: "hi" }], live: true });
    assert.equal(params.model, "relay-model-x", `「${speed}」模式都用填的模型`);
    assert.ok(api, "拿到 messages 接口");
  }
  await assert.rejects(flashReply([{ type: "text", text: "x" }], new AbortController().signal, "s", null), /no flash endpoint/);
});

test("报错是学习者语言：模型不存在（中转站回 404）不露原始报错", () => {
  const e = new Anthropic.NotFoundError(404, { type: "new_api_error" }, "Model relay-model-x is not configured for any group available to this request");
  for (const lang of ["zh", "en"]) {
    const msg = apiErrorMessage(e, { lang }, { id: "custom" });
    assert.equal(msg, ERR[lang].modelNotFound);
    assert.doesNotMatch(msg, /new_api_error|relay-model-x|404|Model/, `${lang} 不带原始报错`);
  }
});

// ---------- 真起服务 ----------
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
async function call(base, method, urlPath, body) {
  const res = await fetch(base + urlPath, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text };
}

test("服务端：自定义接口存得进、读得回（Key 不回传、地址去掉 /v1），不完整的存不进去，「快速」功能改走它", async () => {
  const dataDir = tmp("dynabook-custom-"), vaultDir = tmp("dynabook-custom-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  const KEY = "sk-test-relay-key-0001";
  try {
    // 还什么都没配：快速功能不可用，自由实验室给出「到设置里选自定义接口」的指引
    const empty = await call(base, "GET", "/api/config");
    assert.equal(empty.data.flashAvailable, false);
    assert.deepEqual(Object.keys(empty.data.providers).sort(), ["anthropic", "custom", "minimax"]);
    const studioBefore = await call(base, "POST", "/api/ai/studio", { phase: "create", request: "hi" });
    assert.equal(studioBefore.status, 400);
    assert.match(studioBefore.data.error, /自定义接口/);

    // 存了 Key 但缺模型：不让存
    const noModel = await call(base, "POST", "/api/config", { provider: "custom", apiKey: KEY, baseURL: "https://relay.invalid/v1/" });
    assert.equal(noModel.status, 400);
    assert.equal(noModel.data.error, ERR.zh.customIncomplete);
    assert.equal((await call(base, "GET", "/api/config")).data.providers.custom.hasKey, false, "没存进去");

    // 非 https 地址不收
    const insecure = await call(base, "POST", "/api/config", { provider: "custom", apiKey: KEY, baseURL: "http://relay.invalid", model: "relay-model-x" });
    assert.equal(insecure.status, 400, "地址不是 https → 配置不完整，不让存");

    // 填全：地址按使用者习惯带 /v1、带结尾斜杠
    const saved = await call(base, "POST", "/api/config", { provider: "custom", apiKey: KEY, baseURL: "https://relay.invalid/v1/", model: "relay-model-x", lang: "zh", speed: "fast", effort: "low" });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.hasKey, true);
    const cfg = await call(base, "GET", "/api/config");
    assert.equal(cfg.data.provider, "custom");
    assert.equal(cfg.data.hasKey, true);
    assert.equal(cfg.data.flashAvailable, true, "没有环境变量时，自定义接口也让「快速」功能可用");
    assert.deepEqual(
      (({ label, model, baseURL, hasKey, defaultModel, defaultBaseURL }) => ({ label, model, baseURL, hasKey, defaultModel, defaultBaseURL }))(cfg.data.providers.custom),
      { label: "自定义接口", model: "relay-model-x", baseURL: "https://relay.invalid", hasKey: true, defaultModel: "", defaultBaseURL: "" },
    );
    assert.equal(cfg.text.includes(KEY), false, "GET /api/config 不回传 Key 本身");
    assert.equal(fs.readFileSync(path.join(dataDir, "config.json"), "utf8").includes(KEY), true, "Key 只在 data/config.json 里");

    // 自由实验室：不再是「还不能用」，而是真的去连自定义接口（relay.invalid 这个保留域名必然连不上 → 502）
    const studioAfter = await call(base, "POST", "/api/ai/studio", { phase: "create", request: "hi" });
    assert.equal(studioAfter.status, 502, "已改走自定义接口：" + JSON.stringify(studioAfter.data).slice(0, 120));

    // 换回别的服务商：自定义接口的配置留着，「快速」功能照样能用它
    await call(base, "POST", "/api/config", { provider: "minimax" });
    const switched = await call(base, "GET", "/api/config");
    assert.equal(switched.data.provider, "minimax");
    assert.equal(switched.data.providers.custom.hasKey, true);
    assert.equal(switched.data.flashAvailable, true);
  } finally {
    await stopServer(child);
    for (const d of [dataDir, vaultDir]) fs.rmSync(d, { recursive: true, force: true });
  }
});
