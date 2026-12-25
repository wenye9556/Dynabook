// 本地单用户存储路径与 JSON 读写工具。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_VAULT_DIR } from "./vault.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.DYNA_DATA_DIR ? path.resolve(process.env.DYNA_DATA_DIR) : path.join(ROOT, "data");
export const LEARNER_ID = "local";

export function resolveOpts(opts = {}) {
  const dataDir = path.resolve(opts.dataDir || DATA_DIR);
  const vaultDir = path.resolve(opts.vaultDir || DEFAULT_VAULT_DIR);
  return { dataDir, vaultDir, learnerId: opts.learnerId || LEARNER_ID };
}

export const learnerDir = (dataDir = DATA_DIR, learnerId = LEARNER_ID) => path.join(dataDir, "learners", learnerId);
export const evidenceFile = (dataDir = DATA_DIR, learnerId = LEARNER_ID) => path.join(learnerDir(dataDir, learnerId), "evidence.jsonl");
export const notesFile = (dataDir = DATA_DIR, learnerId = LEARNER_ID) => path.join(learnerDir(dataDir, learnerId), "notes.json");
export const assignmentsFile = (dataDir = DATA_DIR, learnerId = LEARNER_ID) => path.join(learnerDir(dataDir, learnerId), "assignments.json");
export const masteryHistoryFile = (dataDir = DATA_DIR, learnerId = LEARNER_ID) => path.join(learnerDir(dataDir, learnerId), "mastery-history.json");
export const profileFile = (dataDir = DATA_DIR) => path.join(dataDir, "profile.json");
export const notebooksDir = (dataDir = DATA_DIR) => path.join(dataDir, "notebooks");
export const proposalsFile = (vaultDir = DEFAULT_VAULT_DIR) => path.join(vaultDir, "_staging", "proposals.json");

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(file, obj) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

// code（可选）：让界面认出「这是哪一种可以处理的错」，由统一错误出口一并带回（见 lib/http.mjs 的 sendError）
export function fail(status, message, code) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  return e;
}
