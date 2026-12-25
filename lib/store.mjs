// 服务端存储与配置：数据目录里的文件读写、笔记本 / 档案、模型服务商配置、演示态。
// 从 server.mjs 拆出（M3-1）：路由模块与 lib/http.mjs 都从这里取路径与配置，避免循环依赖。
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { DATA_DIR } from "./config.mjs";
import { ERR } from "../prompts.mjs";
import { httpError } from "./http.mjs";

export const NB_DIR = path.join(DATA_DIR, "notebooks");
export const CONFIG_FILE = path.join(DATA_DIR, "config.json");
export const PROFILE_FILE = path.join(DATA_DIR, "profile.json");
// 运行时演示态：{active:true|false, updatedAt}。不放进 config.json（Key 的存取格式一个字符不动）。
// 每次都读文件而不缓存在内存里：/api/demo/enter、/api/demo/exit 写完后，下一次请求立即生效。
export const DEMO_FILE = path.join(DATA_DIR, "demo.json");

fs.mkdirSync(NB_DIR, { recursive: true });

// ---------- 存储 ----------
// Windows 的文件占用语义：别的进程（杀毒、同步客户端、别的测试）正好在读目标文件时，「改名覆盖」会以 EPERM / EBUSY / ENOTEMPTY 失败
// （本机实测：并发读取时约八成失败）。笔记本、档案、配置、演示态都从这里落盘，一次偶发失败就是一次保存丢失，所以不能直接往上抛：
//   ① 改名失败，如果只是「暂时被占用」，短暂退避后重试（最多 8 次，间隔从 10 毫秒起每次加 4 毫秒，10→34 毫秒，共约 0.15 秒）；别的错误照旧立刻抛；
//   ② 重试用尽：退一步，把 .tmp 的内容直接覆盖写进目标文件（不换文件、只改内容，读取方占着它也能写；读取方最坏读到一次旧内容
//      或半截内容，下一次读就是新的），再删掉 .tmp；
//   ③ 连覆盖写也不行才抛错——这时目标文件没被碰过，保持原样，不会被清空。
// 两条成功路径都不留 .tmp；最坏情况（改名 8 次 + 覆盖写 4 次都失败）总共阻塞约 0.25 秒。
const BUSY_CODES = new Set(["EPERM", "EBUSY", "ENOTEMPTY"]);
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function retryIfBusy(step, attempts) {
  for (let i = 0; ; i++) {
    try { return step(); }
    catch (e) {
      if (!BUSY_CODES.has(e?.code) || i >= attempts - 1) throw e;
      sleepSync(10 + i * 4);
    }
  }
}
export function writeJson(file, obj) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  try {
    retryIfBusy(() => fs.renameSync(tmp, file), 8);
  } catch (e) {
    if (!BUSY_CODES.has(e?.code)) throw e;
    try {
      retryIfBusy(() => fs.copyFileSync(tmp, file), 4);
    } catch (e2) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw e2;
    }
    // 数据已经落盘，删 .tmp 失败只是留个临时文件（下次保存会覆盖它）：再试几次，仍不行就记一句
    try { retryIfBusy(() => fs.rmSync(tmp, { force: true }), 4); }
    catch { console.warn("[store] 临时文件没删掉（数据已存好）：", tmp); }
  }
}
export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
export const nbFile = (id) => {
  if (!/^[a-z0-9-]+$/i.test(id)) throw httpError(400, "bad id");
  return path.join(NB_DIR, id + ".json");
};
export function loadProfile() {
  const p = readJson(PROFILE_FILE, {});
  return {
    text: typeof p.text === "string" ? p.text : "",
    history: Array.isArray(p.history) ? p.history : [],
    updatedAt: p.updatedAt || null,
    age: typeof p.age === "string" ? p.age : "",
    preference: typeof p.preference === "string" ? p.preference : "",
  };
}
export function loadNotebook(id) {
  const nb = readJson(nbFile(id), null);
  if (!nb) throw httpError(404, ERR[loadConfig().lang].noNotebook);
  return nb;
}

// ---------- 配置 ----------
// 两家都走 Anthropic Messages 协议：MiniMax 提供 Anthropic 兼容接口，所以同一个 SDK 换 baseURL 即可
export const PROVIDERS = {
  // fastModel：「实时」模式下每回合用的快模型（M4 每回合要先思考 25-40 秒；M3 不带思考，约 1-3 秒就开始动笔，看图也准，画得没有 M4 精细）
  minimax: { label: "MiniMax", baseURL: "https://api.minimax.io/anthropic", model: "MiniMax-M4", fastModel: "MiniMax-M3", envKey: "MINIMAX_API_KEY" },
  anthropic: { label: "Anthropic Claude", baseURL: "", model: "claude-opus-5-5", envKey: "ANTHROPIC_API_KEY" },
  // 自定义接口：任何同时兼容 Anthropic Messages 与 OpenAI 两种协议的中转站（new-api / one-api 一类）。
  // 没有默认地址和默认模型——选它时地址、模型名、Key 三项都要填（见 customComplete）。envKey 只是可选的环境变量入口。
  custom: { label: "自定义接口", baseURL: "", model: "", envKey: "DYNA_API_KEY" },
};
const DEFAULT_CONFIG = { provider: "minimax", effort: "low", speed: "fast", lang: "zh", keys: {}, models: {}, baseURLs: {} };
export const langOf = (x) => (x === "en" ? "en" : "zh");
export function loadConfig() {
  const raw = readJson(CONFIG_FILE, {});
  const cfg = { ...DEFAULT_CONFIG, ...raw, keys: { ...raw.keys }, models: { ...raw.models }, baseURLs: { ...raw.baseURLs } };
  if (raw.apiKey && !cfg.keys.anthropic) cfg.keys.anthropic = raw.apiKey;   // 兼容 v0.1 的配置格式
  delete cfg.apiKey; delete cfg.model;
  // 服务商名必须是表里真有的：手改过的配置、或早先被原型上的名字（constructor 之类）写坏的，落回默认服务商
  if (typeof cfg.provider !== "string" || !Object.hasOwn(PROVIDERS, cfg.provider)) cfg.provider = "minimax";
  cfg.lang = langOf(cfg.lang);
  if (!["fast", "deep"].includes(cfg.speed)) cfg.speed = "fast";
  return cfg;
}
export function saveConfig(cfg) { writeJson(CONFIG_FILE, cfg); }

// 接口地址统一存成「不带 /v1 的根地址」：Anthropic 协议的客户端自己补 /v1/messages，「快速」功能的调用自己补 /v1/chat/completions。
// 使用者照中转站的说明把地址填成 https://xxx/v1 也可以——这里去掉结尾的 /v1。
export function normalizeBaseURL(raw) {
  return String(raw || "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
}
const isHTTPS = (u) => /^https:\/\/\S+$/.test(u);

export function providerOf(cfg, id = cfg.provider) {
  const P = PROVIDERS[id];
  return {
    id, label: P.label,
    key: process.env[P.envKey] || cfg.keys[id] || "",
    model: cfg.models[id] || P.model,
    baseURL: cfg.baseURLs[id] || P.baseURL,
  };
}
// 自定义接口三项是否填全
export function customComplete(cfg) {
  const P = providerOf(cfg, "custom");
  return Boolean(P.key && P.baseURL && P.model);
}
export function getClient(cfg) {
  const P = providerOf(cfg);
  if (P.id === "custom" && !customComplete(cfg)) throw httpError(400, ERR[cfg.lang].customIncomplete);
  if (P.id === "anthropic" && !P.key) return new Anthropic(); // 交给 SDK 解析环境变量 / `ant auth login`
  if (!P.key) throw httpError(400, ERR[cfg.lang].noKey);
  return new Anthropic({ apiKey: P.key, ...(P.baseURL ? { baseURL: P.baseURL } : {}) });
}
export function hasCredentials(cfg, id = cfg.provider) {
  return Boolean(providerOf(cfg, id).key || (id === "anthropic" && process.env.ANTHROPIC_AUTH_TOKEN));
}

// 「快速」功能（自由实验室、快速图文、引导课追问、漫游）走 OpenAI 兼容协议。凭据按优先级取两处：
//   ① 环境变量 DEEPSEEK_API_KEY（原先唯一的方式）→ DeepSeek 官方接口、模型 deepseek-flash；
//   ② 设置里的「自定义接口」三项填全时 → 用它的地址 / Key / 模型（要求该接口同时兼容 OpenAI 协议）。
//      例外：根地址以 /anthropic 结尾的服务商只提供 Anthropic 兼容端点，没有对话接口可用——这时结果里带上 anthropic: true，
//      调用方（lib/ai-client.mjs 的 flashReply）改走同一地址、同一把 Key 的 Anthropic 协议。其他自定义接口的行为不变。
// 两处都没有返回 null：这些功能退回本地资料或提示还不能用。
export function flashEndpoint(cfg = loadConfig()) {
  if (process.env.DEEPSEEK_API_KEY) return { source: "env", key: process.env.DEEPSEEK_API_KEY, baseURL: "https://api.deepseek.com", model: "deepseek-flash", label: "DeepSeek Flash" };
  if (customComplete(cfg)) {
    const P = providerOf(cfg, "custom");
    return { source: "custom", key: P.key, baseURL: P.baseURL, model: P.model, label: "Custom", anthropic: /\/anthropic\/?$/i.test(P.baseURL || "") };
  }
  return null;
}

// ---------- 演示模式开关 ----------
export const MOCK_FLAG = process.argv.includes("--mock");
export function demoActive() { return readJson(DEMO_FILE, {}).active === true; }
export function isMock() { return MOCK_FLAG || demoActive(); }
