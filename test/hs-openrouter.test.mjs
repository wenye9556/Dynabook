// OpenRouter 免费模型适配：Anthropic 兼容端点可用，但要显式关思考（否则首字可能几十秒）。
import assert from "node:assert/strict";
import test from "node:test";
import { buildRequest } from "../lib/ai-client.mjs";

const cfgOf = (baseURL) => ({
  provider: "custom", effort: "low", speed: "fast",
  keys: { custom: "test-key" }, models: { custom: "free-model" }, baseURLs: { custom: baseURL },
});
const req = { system: "s", messages: [{ role: "user", content: "hi" }] };

test("OpenRouter：课堂/快速请求显式关思考，不带 output_config", () => {
  for (const baseURL of ["https://openrouter.ai/api", "https://openrouter.ai/api/v1"]) {
    for (const quick of [false, true]) {
      const { params } = buildRequest(cfgOf(baseURL), { ...req, quick, live: true });
      assert.equal(params.model, "free-model");
      assert.deepEqual(params.thinking, { type: "disabled" }, "关思考：" + baseURL);
      assert.equal("output_config" in params, false, "不把 output_config 发给 OpenRouter");
    }
  }
});

test("非 OpenRouter 的自定义中转保持原样（不动既有行为）", () => {
  const { params } = buildRequest(cfgOf("https://relay.invalid"), { ...req, quick: true, live: true });
  assert.deepEqual(params.output_config, { effort: "low" });
  assert.deepEqual(params.thinking, { type: "enabled", budget_tokens: 1024 });
  const live = buildRequest(cfgOf("https://relay.invalid"), { ...req, live: true }).params;
  assert.deepEqual(live.output_config, { effort: "low" });
  assert.equal("thinking" in live, false);
});
