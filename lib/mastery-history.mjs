// 掌握度每日快照：派生缓存，不是证据账本的一部分（账本仍然 append-only）。
// 同一天重复计算只覆盖当天这一条，因此读取多少次都不会让文件膨胀。
import {
  resolveOpts, masteryHistoryFile, readJson, writeJsonAtomic, fail,
} from "./config.mjs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 用 UTC 日期做键，和 evidence 里的 utcDate 口径一致。 */
export function snapshotDate(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function pickStates(states = {}) {
  const out = {};
  for (const [id, s] of Object.entries(states)) {
    if (!s) continue;
    out[id] = {
      state: s.state,
      score: s.score,
      confidence: s.confidence,
      evidenceCount: s.evidenceCount,
      pendingCount: s.pendingCount,
    };
  }
  return out;
}

/** 写入（或覆盖）当天快照，返回写入的条目。 */
export function recordMasterySnapshot({ dataDir, learnerId, now = new Date(), mastery, vaultVersion } = {}) {
  const date = snapshotDate(now);
  if (!date || !mastery || !mastery.states) return null;
  const opts = resolveOpts({ dataDir, learnerId });
  const file = masteryHistoryFile(opts.dataDir, opts.learnerId);
  const raw = readJson(file, {});
  const history = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const entry = {
    generatedAt: mastery.generatedAt || new Date(now).toISOString(),
    vaultVersion: vaultVersion || null,
    summary: mastery.summary || null,
    states: pickStates(mastery.states),
  };
  history[date] = entry;
  writeJsonAtomic(file, history);
  return { date, ...entry };
}

/** 按日期升序返回全部快照，供时间线/趋势图使用。 */
export function listMasteryHistory(opts = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  const raw = readJson(masteryHistoryFile(dataDir, learnerId), {});
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.keys(raw)
    .filter((k) => DATE_RE.test(k) && raw[k] && typeof raw[k] === "object")
    .sort()
    .map((date) => ({ date, ...raw[date] }));
}

/** 校验外部导入的快照文件（目前仅测试与未来导入用）。 */
export function validateHistoryEntry(entry) {
  if (!entry || typeof entry !== "object") throw fail(400, "快照条目必须是对象");
  if (typeof entry.date !== "string" || !DATE_RE.test(entry.date)) throw fail(400, "快照日期格式不合法");
  return entry;
}
