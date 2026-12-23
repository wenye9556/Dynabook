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
export function writeJson(file, obj) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmp, file);
}
export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
export const nbFile = (id) => {
  if (!/^[a-z0-9-]+$/i.test(id)) throw httpError(400, "bad id");
  return path.join(NB_DIR, id + ".json");
};
export function loadProfile() { return readJson(PROFILE_FILE, { text: "", history: [], updatedAt: null }); }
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
};
const DEFAULT_CONFIG = { provider: "minimax", effort: "low", speed: "fast", lang: "zh", keys: {}, models: {}, baseURLs: {} };
export const langOf = (x) => (x === "en" ? "en" : "zh");
export function loadConfig() {
  const raw = readJson(CONFIG_FILE, {});
  const cfg = { ...DEFAULT_CONFIG, ...raw, keys: { ...raw.keys }, models: { ...raw.models }, baseURLs: { ...raw.baseURLs } };
  if (raw.apiKey && !cfg.keys.anthropic) cfg.keys.anthropic = raw.apiKey;   // 兼容 v0.1 的配置格式
  delete cfg.apiKey; delete cfg.model;
  if (!PROVIDERS[cfg.provider]) cfg.provider = "minimax";
  cfg.lang = langOf(cfg.lang);
  if (!["fast", "deep"].includes(cfg.speed)) cfg.speed = "fast";
  return cfg;
}
export function saveConfig(cfg) { writeJson(CONFIG_FILE, cfg); }

export function providerOf(cfg, id = cfg.provider) {
  const P = PROVIDERS[id];
  return {
    id, label: P.label,
    key: process.env[P.envKey] || cfg.keys[id] || "",
    model: cfg.models[id] || P.model,
    baseURL: cfg.baseURLs[id] || P.baseURL,
  };
}
export function getClient(cfg) {
  const P = providerOf(cfg);
  if (P.id === "anthropic" && !P.key) return new Anthropic(); // 交给 SDK 解析环境变量 / `ant auth login`
  if (!P.key) throw httpError(400, ERR[cfg.lang].noKey(P.label));
  return new Anthropic({ apiKey: P.key, ...(P.baseURL ? { baseURL: P.baseURL } : {}) });
}
export function hasCredentials(cfg, id = cfg.provider) {
  return Boolean(providerOf(cfg, id).key || (id === "anthropic" && process.env.ANTHROPIC_AUTH_TOKEN));
}

// ---------- 演示模式开关 ----------
export const MOCK_FLAG = process.argv.includes("--mock");
export function demoActive() { return readJson(DEMO_FILE, {}).active === true; }
export function isMock() { return MOCK_FLAG || demoActive(); }
