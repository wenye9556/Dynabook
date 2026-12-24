// HS「快速」通道与只提供 Anthropic 兼容端点的自定义接口：根地址以 /anthropic 结尾时，引导课追问、漫游快速读页等
// 原本走对话接口（/v1/chat/completions）的调用改走同一地址的 Anthropic 协议（/v1/messages）；
// 其他自定义接口的行为不变（只增不改，既有断言照旧）。
import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { flashEndpoint } from "../lib/store.mjs";
import { flashReply } from "../lib/ai-client.mjs";

const cfgOf = (baseURL) => ({ provider: "custom", keys: { custom: "test-key" }, models: { custom: "m" }, baseURLs: { custom: baseURL } });

// 假的服务商：两种协议都接，记下每个请求的路径、鉴权头与请求体
function fakeProvider({ text = '{"text":"回答"}', stop = "end_turn" } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      seen.push({ url: req.url, auth: req.headers.authorization || "", apiKey: req.headers["x-api-key"] || "", json: body ? JSON.parse(body) : null });
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/v1/messages") res.end(JSON.stringify({ content: [{ type: "text", text }], stop_reason: stop }));
      else if (req.url === "/v1/chat/completions") res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: text } }] }));
      else { res.statusCode = 404; res.end("{}"); }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}`, seen })));
}

test("根地址以 /anthropic 结尾的自定义接口标记为「走 Anthropic 协议」；其他地址不变", () => {
  assert.equal(flashEndpoint(cfgOf("https://x.invalid/api/anthropic")).anthropic, true);
  assert.equal(flashEndpoint(cfgOf("https://x.invalid/anthropic/")).anthropic, true, "末尾带斜杠也算");
  const plain = flashEndpoint(cfgOf("https://x.invalid"));
  assert.equal(plain.anthropic, false);
  assert.equal(plain.baseURL, "https://x.invalid");
  assert.equal(plain.source, "custom");
});

test("走 Anthropic 协议时：发到 /v1/messages、带上同一把 Key、系统提示词与内容块原样带上", async () => {
  const f = await fakeProvider();
  try {
    const ep = { ...flashEndpoint(cfgOf(f.base + "/anthropic")), baseURL: f.base };
    const out = await flashReply([{ type: "text", text: "为什么月亮不掉下来？" }], new AbortController().signal, "只输出 JSON", ep);
    assert.deepEqual(out, { text: "回答" });
    assert.equal(f.seen.length, 1);
    assert.equal(f.seen[0].url, "/v1/messages", "不再去拼 /v1/chat/completions");
    assert.equal(f.seen[0].auth, "Bearer test-key", "同一把 Key；鉴权头由客户端决定");
    assert.equal(f.seen[0].json.system, "只输出 JSON");
    assert.equal(f.seen[0].json.model, "m");
    assert.equal(f.seen[0].json.messages[0].content[0].type, "text");
  } finally { f.server.close(); }
});

test("走 Anthropic 协议时：图片块原样发；带代码围栏的输出也能取出 JSON；没说完就不采用", async () => {
  const fenced = await fakeProvider({ text: "```json\n{\"text\":\"围栏里的\"}\n```" });
  try {
    const ep = { ...flashEndpoint(cfgOf(fenced.base + "/anthropic")), baseURL: fenced.base };
    const out = await flashReply([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } },
      { type: "text", text: "圈里是什么？" },
    ], new AbortController().signal, "sys", ep);
    assert.deepEqual(out, { text: "围栏里的" });
    const img = fenced.seen[0].json.messages[0].content[0];
    assert.equal(img.type, "image");
    assert.equal(img.source.media_type, "image/jpeg");
    assert.equal(img.source.data, "AAAA");
  } finally { fenced.server.close(); }
  const cut = await fakeProvider({ stop: "max_tokens" });
  try {
    assert.equal(await flashReply([{ type: "text", text: "问" }], new AbortController().signal, "sys", { ...flashEndpoint(cfgOf(cut.base + "/anthropic")), baseURL: cut.base }), null);
  } finally { cut.server.close(); }
});

test("不以 /anthropic 结尾的自定义接口：仍然走对话接口（既有行为不变）", async () => {
  const f = await fakeProvider();
  try {
    const ep = { ...flashEndpoint(cfgOf("https://x.invalid")), baseURL: f.base };
    assert.deepEqual(await flashReply([{ type: "text", text: "问" }], new AbortController().signal, "sys", ep), { text: "回答" });
    assert.equal(f.seen[0].url, "/v1/chat/completions");
    assert.equal(f.seen[0].auth, "Bearer test-key");
    assert.equal(f.seen[0].json.response_format.type, "json_object");
  } finally { f.server.close(); }
});
