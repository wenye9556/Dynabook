// 数据备份 / 恢复：把学习数据打包成单个 JSON，绝不包含 config.json 里的任何 Key。
// 导出附带 sha256 完整性校验（防手滑/损坏，不是防篡改签名——本地数据不引入密钥体系）。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  resolveOpts, learnerDir, evidenceFile, notesFile, assignmentsFile, profileFile,
  notebooksDir, masteryHistoryFile, readJson, writeJsonAtomic, ensureDir, fail,
} from "./config.mjs";
import { readLedger, appendEvidence, projectLedger } from "./evidence.mjs";
import { listNotes } from "./notes.mjs";
import { listAssignments } from "./assignments.mjs";
import { isUnsafeText } from "../public/p0-validate.js";

export const BACKUP_SCHEMA = "dynabook-backup";
export const BACKUP_VERSION = 1;
const ID_RE = /^[a-z0-9_-]+$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTEBOOKS = 500;
const MAX_NOTEBOOK_BYTES = 4 * 1024 * 1024;
const MAX_EVENTS = 20000;
const MAX_NOTES = 2000;
const MAX_ASSIGNMENTS = 2000;
const MAX_HISTORY_DAYS = 4000;      // 掌握度每日快照：约十年的天数上限
const MAX_HISTORY_STATES = 500;     // 单日快照里最多保留多少个节点的状态
const MAX_HISTORY_SUMMARY_BYTES = 16 * 1024;

/** 对 JSON 稳定序列化取 sha256（键序即对象插入序，导出/导入两侧一致）。 */
function sha256Json(obj) {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex");
}

function readProfile(dataDir) {
  const p = readJson(profileFile(dataDir), null);
  if (!p || typeof p !== "object") return null;
  return {
    text: typeof p.text === "string" ? p.text : "",
    history: Array.isArray(p.history) ? p.history.slice(-50) : [],
    updatedAt: p.updatedAt || null,
    age: typeof p.age === "string" ? p.age.slice(0, 20) : "",
    preference: typeof p.preference === "string" ? p.preference.slice(0, 80) : "",
  };
}

function readNotebookFiles(dataDir) {
  const dir = notebooksDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    const nb = readJson(path.join(dir, f), null);
    if (nb && typeof nb === "object" && typeof nb.id === "string") out.push(nb);
  }
  return out.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
}

/** 掌握度每日快照（`mastery-history.json`，以 UTC 日期为键的派生缓存）。读不出来就当空。 */
function readMasteryHistory(dataDir, learnerId) {
  const raw = readJson(masteryHistoryFile(dataDir, learnerId), {});
  return isPlainObject(raw) ? raw : {};
}

/** 打包导出：不读取 config.json；附 checksum 供导入时校验。 */
export function exportBackup(opts = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  const now = opts.now ? new Date(opts.now) : new Date();
  const payload = {
    schema: BACKUP_SCHEMA,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    notebooks: readNotebookFiles(dataDir),
    evidence: readLedger({ dataDir, learnerId }),
    notes: listNotes({ dataDir, learnerId }),
    assignments: listAssignments({ dataDir, learnerId }),
    profile: readProfile(dataDir),
    // 趋势线的数据源。它是派生缓存，但历史日期的快照无法从账本重算（账本只记事件发生时间，不记「那天算出来是什么」），
    // 不随备份走的话，恢复后更早日期的趋势线就丢了——所以一并导出。
    masteryHistory: readMasteryHistory(dataDir, learnerId),
  };
  return { ...payload, checksum: sha256Json(payload) };
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function cleanNotebook(nb) {
  if (!isPlainObject(nb)) throw fail(400, "notebooks 里的条目必须是对象");
  if (typeof nb.id !== "string" || !ID_RE.test(nb.id)) throw fail(400, "笔记本 id 不合法");
  if (!Array.isArray(nb.pages)) throw fail(400, "笔记本缺少 pages 数组");
  if (typeof nb.title !== "string" || nb.title.length > 200) throw fail(400, "笔记本标题不合法");
  // 字段整体透传（保留 pages/journey/plan/thumbnail 等全部数据），但限制单本体积，
  // 防止导入请求塞入超大对象把数据目录撑爆。
  if (Buffer.byteLength(JSON.stringify(nb), "utf8") > MAX_NOTEBOOK_BYTES) {
    throw fail(400, `单个笔记本数据过大（上限 4MB）：${nb.id}`);
  }
  return { ...nb };
}

function cleanNote(n) {
  if (!isPlainObject(n)) throw fail(400, "notes 里的条目必须是对象");
  if (typeof n.id !== "string" || !ID_RE.test(n.id)) throw fail(400, "笔记 id 不合法");
  if (typeof n.title !== "string" || !n.title.trim() || n.title.length > 200 || isUnsafeText(n.title)) throw fail(400, "笔记标题不合法");
  if (typeof n.content !== "string" || n.content.length > 10000 || isUnsafeText(n.content)) throw fail(400, "笔记内容不合法");
  if (!["physics", "chemistry", "history", "cross"].includes(n.subject || "cross")) throw fail(400, "笔记学科不合法");
  const links = Array.isArray(n.links) ? n.links.filter((x) => typeof x === "string" && ID_RE.test(x)).slice(0, 8) : [];
  return {
    id: n.id,
    title: n.title,
    subject: n.subject || "cross",
    content: n.content,
    links,
    layer: "personal",
    createdAt: typeof n.createdAt === "string" ? n.createdAt : new Date().toISOString(),
    updatedAt: typeof n.updatedAt === "string" ? n.updatedAt : new Date().toISOString(),
  };
}

function cleanAssignment(a) {
  if (!isPlainObject(a)) throw fail(400, "assignments 里的条目必须是对象");
  if (typeof a.id !== "string" || !ID_RE.test(a.id) || a.id.length > 120) throw fail(400, "任务 id 不合法");
  if (typeof a.nodeId !== "string" || !ID_RE.test(a.nodeId)) throw fail(400, "任务 nodeId 不合法");
  return { ...a, id: a.id, nodeId: a.nodeId };
}

function cleanProfile(p) {
  if (!isPlainObject(p)) throw fail(400, "profile 必须是对象");
  if (typeof p.text !== "string" || p.text.length > 20000 || isUnsafeText(p.text)) throw fail(400, "档案内容不合法");
  const history = Array.isArray(p.history)
    ? p.history.slice(-50).filter((h) => h && typeof h === "object" && !isUnsafeText(JSON.stringify(h))).map((h) => ({
        at: typeof h.at === "string" ? h.at : null,
        summary: typeof h.summary === "string" ? h.summary.slice(0, 2000) : String(h.note || "").slice(0, 2000),
      }))
    : [];
  return {
    text: p.text, history, updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : null,
    age: typeof p.age === "string" ? p.age.trim().slice(0, 20) : "",
    preference: typeof p.preference === "string" ? p.preference.trim().slice(0, 80) : "",
  };
}

/** 单日快照：只保留时间线与趋势线真正读的字段，数值一律收敛成有限数，防止导入请求夹带任意大对象。 */
function cleanHistoryEntry(date, entry) {
  if (typeof date !== "string" || !DATE_RE.test(date)) throw fail(400, "掌握度快照的日期格式不合法");
  if (!isPlainObject(entry)) throw fail(400, "掌握度快照条目必须是对象");
  const num = (v) => (Number.isFinite(v) ? v : 0);
  const states = {};
  if (isPlainObject(entry.states)) {
    for (const [id, s] of Object.entries(entry.states)) {
      if (Object.keys(states).length >= MAX_HISTORY_STATES) break;
      if (typeof id !== "string" || !ID_RE.test(id) || !isPlainObject(s)) continue;
      states[id] = { state: String(s.state || "").slice(0, 32), score: num(s.score), confidence: num(s.confidence), evidenceCount: num(s.evidenceCount), pendingCount: num(s.pendingCount) };
    }
  }
  const summaryText = isPlainObject(entry.summary) ? JSON.stringify(entry.summary) : "";
  const summary = summaryText && summaryText.length <= MAX_HISTORY_SUMMARY_BYTES && !isUnsafeText(summaryText) ? entry.summary : null;
  return {
    generatedAt: typeof entry.generatedAt === "string" ? entry.generatedAt.slice(0, 40) : null,
    vaultVersion: typeof entry.vaultVersion === "string" ? entry.vaultVersion.slice(0, 80) : null,
    summary,
    states,
  };
}

/** 合并导入：按 id 幂等；证据只追加缺少的事件；带 checksum 的包先验完整性。 */
export function importBackup(pkg, opts = {}) {
  const { dataDir, learnerId, vaultDir } = resolveOpts(opts);
  if (!isPlainObject(pkg)) throw fail(400, "备份文件必须是 JSON 对象");
  if (pkg.schema !== undefined && pkg.schema !== BACKUP_SCHEMA) throw fail(400, "不是 Dynabook 备份文件");
  if (pkg.config !== undefined || pkg.keys !== undefined) throw fail(400, "备份文件不能包含配置或密钥");
  if (pkg.checksum !== undefined) {
    // 旧格式（无 checksum）仍然接受；有 checksum 则必须匹配
    const { checksum, ...payload } = pkg;
    if (typeof checksum !== "string" || checksum !== sha256Json(payload)) {
      throw fail(400, "备份文件校验失败：内容可能被修改或损坏");
    }
  }

  const stats = {
    notebooks: { imported: 0, skipped: 0 },
    evidence: { appended: 0, skipped: 0 },
    notes: { imported: 0, skipped: 0 },
    assignments: { imported: 0, skipped: 0 },
    masteryHistory: { imported: 0, skipped: 0 },
    profile: { imported: false },
  };

  // 1) 笔记本
  if (pkg.notebooks !== undefined) {
    if (!Array.isArray(pkg.notebooks) || pkg.notebooks.length > MAX_NOTEBOOKS) throw fail(400, "notebooks 数量不合法");
    const dir = notebooksDir(dataDir);
    ensureDir(dir);
    for (const raw of pkg.notebooks) {
      const nb = cleanNotebook(raw);
      const file = path.join(dir, `${nb.id}.json`);
      const old = readJson(file, null);
      if (old && String(old.updatedAt || "") >= String(nb.updatedAt || "")) { stats.notebooks.skipped++; continue; }
      writeJsonAtomic(file, nb);
      stats.notebooks.imported++;
    }
  }

  // 2) 证据账本（仅追加缺少的事件）
  if (pkg.evidence !== undefined) {
    if (!Array.isArray(pkg.evidence) || pkg.evidence.length > MAX_EVENTS) throw fail(400, "evidence 数量不合法");
    const existing = readLedger({ dataDir, learnerId });
    const existingIds = new Set(existing.map((e) => e.id));
    const evidenceEvents = pkg.evidence.filter((e) => e && e.kind === "evidence");
    const decisionEvents = pkg.evidence.filter((e) => e && e.kind === "decision");
    for (const e of pkg.evidence) {
      if (!isPlainObject(e) || !["evidence", "decision"].includes(e.kind)) throw fail(400, "证据事件格式不合法");
    }
    // 先追加证据，再追加对应的决策，保证 projectLedger 能匹配
    const res = appendEvidence(evidenceEvents, { dataDir, learnerId });
    stats.evidence.appended += res.appended;
    stats.evidence.skipped += res.skipped;
    const fresh = [...existing, ...res.events];
    const freshIds = new Set(fresh.map((e) => e.id));
    const decisions = new Set(fresh.filter((e) => e.kind === "decision").map((e) => e.id));
    const suggested = new Set(projectLedger(fresh).filter((e) => e.status === "suggested").map((e) => e.id));
    const lines = [];
    for (const d of decisionEvents) {
      if (typeof d.id !== "string" || !ID_RE.test(d.id) || decisions.has(d.id)) { stats.evidence.skipped++; continue; }
      if (existingIds.has(d.id) || freshIds.has(d.id)) { stats.evidence.skipped++; continue; }
      if (!["confirm", "reject", "supersede"].includes(d.decision)) throw fail(400, "决策类型不合法");
      if (!["learner", "teacher", "system"].includes(d.by || "learner")) throw fail(400, "决策人类型不合法");
      if (!suggested.has(d.evidenceId)) { stats.evidence.skipped++; continue; }
      lines.push(JSON.stringify({ ...d, by: d.by || "learner", at: typeof d.at === "string" ? d.at : new Date().toISOString() }));
      decisions.add(d.id);
      suggested.delete(d.evidenceId);
    }
    if (lines.length) {
      const file = evidenceFile(dataDir, learnerId);
      ensureDir(path.dirname(file));
      fs.appendFileSync(file, lines.join("\n") + "\n", "utf8");
      stats.evidence.appended += lines.length;
    }
  }

  // 3) 个人笔记
  if (pkg.notes !== undefined) {
    if (!Array.isArray(pkg.notes) || pkg.notes.length > MAX_NOTES) throw fail(400, "notes 数量不合法");
    const file = notesFile(dataDir, learnerId);
    const current = listNotes({ dataDir, learnerId });
    const ids = new Set(current.map((n) => n.id));
    for (const raw of pkg.notes) {
      const n = cleanNote(raw);
      if (ids.has(n.id)) { stats.notes.skipped++; continue; }
      ids.add(n.id);
      current.push(n);
      stats.notes.imported++;
    }
    if (stats.notes.imported) {
      ensureDir(path.dirname(file));
      writeJsonAtomic(file, { version: 1, notes: current });
    }
  }

  // 4) 任务
  if (pkg.assignments !== undefined) {
    if (!Array.isArray(pkg.assignments) || pkg.assignments.length > MAX_ASSIGNMENTS) throw fail(400, "assignments 数量不合法");
    const file = assignmentsFile(dataDir, learnerId);
    const current = listAssignments({ dataDir, learnerId });
    const ids = new Set(current.map((a) => a.id));
    for (const raw of pkg.assignments) {
      const a = cleanAssignment(raw);
      if (ids.has(a.id)) { stats.assignments.skipped++; continue; }
      ids.add(a.id);
      current.push(a);
      stats.assignments.imported++;
    }
    if (stats.assignments.imported) {
      ensureDir(path.dirname(file));
      writeJsonAtomic(file, { version: 1, assignments: current });
    }
  }

  // 5) 学习者档案（只在导入的更新时覆盖）
  if (pkg.profile !== undefined && pkg.profile !== null) {
    const prof = cleanProfile(pkg.profile);
    const old = readJson(profileFile(dataDir), null);
    const oldAt = String(old?.updatedAt || "");
    if (!old || !old.text || (prof.updatedAt !== null && prof.updatedAt > oldAt)) {
      ensureDir(path.dirname(profileFile(dataDir)));
      writeJsonAtomic(profileFile(dataDir), prof);
      stats.profile.imported = true;
    }
  }

  // 6) 掌握度每日快照（派生缓存）：只补本地缺少的日期。同一天以本地为准——
  //    当天那条会在下次读取图谱时按本地账本重算覆盖，更早的日期无法重算，所以必须靠备份带回来。
  // 旧备份没有这个字段，跳过即可；格式不合法（日期键不对、条目不是对象）整个导入拒绝。
  if (pkg.masteryHistory !== undefined) {
    if (!isPlainObject(pkg.masteryHistory) || Object.keys(pkg.masteryHistory).length > MAX_HISTORY_DAYS) throw fail(400, "掌握度快照格式不合法");
    const file = masteryHistoryFile(dataDir, learnerId);
    const current = readMasteryHistory(dataDir, learnerId);
    let changed = false;
    for (const [date, raw] of Object.entries(pkg.masteryHistory)) {
      const entry = cleanHistoryEntry(date, raw);
      if (current[date]) { stats.masteryHistory.skipped++; continue; }
      current[date] = entry;
      stats.masteryHistory.imported++;
      changed = true;
    }
    if (changed) {
      ensureDir(path.dirname(file));
      writeJsonAtomic(file, current);
    }
  }

  // learnerDir 仅用于保证目录存在
  if (stats.notes.imported || stats.evidence.appended) ensureDir(learnerDir(dataDir, learnerId));
  return stats;
}
