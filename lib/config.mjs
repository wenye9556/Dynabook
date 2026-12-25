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

// ---------- 落盘：先写 .tmp，再把它换成目标文件 ----------
// Windows 的文件占用语义：别的进程（杀毒、同步客户端、别的测试）正好在读目标文件时，「改名覆盖」会以 EPERM / EBUSY / ENOTEMPTY 失败
// （本机实测：并发读取时约八成失败）。笔记本、档案、配置、笔记、任务、备份都走这里，一次偶发失败就是一次保存丢失，所以不能直接往上抛：
//   ① 改名失败，如果只是「暂时被占用」，短暂退避后重试（最多 8 次，间隔从 10 毫秒起每次加 4 毫秒，10→34 毫秒，共约 0.15 秒）；别的错误照旧立刻抛；
//   ② 重试用尽：退一步，把 .tmp 的内容直接覆盖写进目标文件（不换文件、只改内容，读取方占着它也能写；读取方最坏读到一次旧内容
//      或半截内容，下一次读就是新的），再删掉 .tmp；
//   ③ 连覆盖写也不行才抛错——这时目标文件没被碰过，保持原样，不会被清空。
// 两条成功路径都不留 .tmp；最坏情况（改名 8 次 + 覆盖写 4 次都失败）总共阻塞约 0.25 秒。
// 这里的 writeJsonAtomic 与 lib/store.mjs 的 writeJson 共用这一份实现（各自写 .tmp 的方式与内容格式不变）。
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
export function replaceFile(tmp, file) {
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

export function writeJsonAtomic(file, obj) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", "utf8");
  replaceFile(tmp, file);
}

// code（可选）：让界面认出「这是哪一种可以处理的错」，由统一错误出口一并带回（见 lib/http.mjs 的 sendError）
export function fail(status, message, code) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  return e;
}
