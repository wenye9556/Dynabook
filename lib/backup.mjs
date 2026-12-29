// 数据备份 / 恢复：把学习数据打包成单个 JSON，绝不包含 config.json 里的任何 Key。
// 导出附带 sha256 完整性校验（防手滑/损坏，不是防篡改签名——本地数据不引入密钥体系）。
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  resolveOpts, learnerDir, evidenceFile, notesFile, assignmentsFile, profileFile,
  notebooksDir, masteryHistoryFile, readJson, writeJsonAtomic, ensureDir, fail,
} from "./config.mjs";
import { readLedger, appendEvidence, projectLedger } from "./evidence.mjs";
import { listNotes } from "./notes.mjs";
import { listAssignments } from "./assignments.mjs";
import { loadVault } from "./vault.mjs";
import { isUnsafeText, validateAssignment, ASSIGNMENT_STATUSES } from "../public/p0-validate.js";
import { t } from "../public/i18n-p0.js";

export const BACKUP_SCHEMA = "dynabook-backup";
export const BACKUP_VERSION = 1;
const ID_RE = /^[a-z0-9_-]+$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTEBOOKS = 500;
const MAX_NOTEBOOK_BYTES = 4 * 1024 * 1024;
const MAX_EVENTS = 20000;
const MAX_NOTES = 2000;
const MAX_ASSIGNMENTS = 2000;
const MAX_ASSIGNMENT_RESULTS = 20;   // 一条任务完成时只记一条证据；留出余量，防止导入请求塞进任意长的列表
const MAX_PROFILE_CHANGES = 100;     // 档案历史每条的改动说明条数上限（合上笔记本一次通常只有几条）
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

/** 任务：按应用自己写出的形状校验。任务清单只有两个写入点（导入任务包、完成复习，都在 lib/assignments.mjs）：
 *  落盘的就是 public/p0-validate.js 里 validateAssignment 的返回值，再加上完成复习时补的状态 / 完成时间 / 产生的证据；
 *  任务与知识点的关联在 conceptIds 里。
 *  任务定义走与「导入任务包」同一道校验（知识点必须在本机知识库里真实存在），报错也用同一套话；
 *  完成记录只接受应用会写出的两种：已布置、已完成。只保留这两处的字段。 */
function cleanAssignment(a, officialIds, index) {
  if (!isPlainObject(a)) throw fail(400, "assignments 里的条目必须是对象");
  const prefix = t("validate.task", index + 1);
  const { status, completedAt, resultEvidenceIds, ...definition } = a;
  const errors = [];
  const task = validateAssignment({ ...definition, status: "assigned" }, officialIds, errors, prefix);
  // 不是应用会写出的形状，一律说「格式不对」，不透露字段名
  const malformed = t("validate.notObject", prefix);
  let completion = { status: "assigned", completedAt: null, resultEvidenceIds: [] };
  if (!ASSIGNMENT_STATUSES.includes(status)) errors.push(malformed);
  else if (status === "completed") {
    const ids = Array.isArray(resultEvidenceIds) ? resultEvidenceIds.filter((x) => typeof x === "string" && x.length <= 80).slice(0, MAX_ASSIGNMENT_RESULTS) : null;
    if (typeof completedAt !== "string" || Number.isNaN(new Date(completedAt).getTime()) || !ids) errors.push(malformed);
    else completion = { status, completedAt, resultEvidenceIds: ids };
  }
  if (errors.length) throw fail(400, errors.join("；"));
  return { ...task, ...completion };
}

function cleanProfile(p) {
  if (!isPlainObject(p)) throw fail(400, "profile 必须是对象");
  if (typeof p.text !== "string" || p.text.length > 20000 || isUnsafeText(p.text)) throw fail(400, "档案内容不合法");
  // 历史条目有两种形状：合上笔记本时写下的 {at, notebook, changes}，与最早的 {at, summary}。四个键都补齐——
  // 旧备份缺 notebook / changes 时给空值，「关于我」才读得到完整的条目（按「没有 changes 就显示 summary」来读）。
  const history = Array.isArray(p.history)
    ? p.history.slice(-50).filter((h) => h && typeof h === "object" && !isUnsafeText(JSON.stringify(h))).map((h) => ({
        at: typeof h.at === "string" ? h.at : null,
        summary: typeof h.summary === "string" ? h.summary.slice(0, 2000) : String(h.note || "").slice(0, 2000),
        notebook: typeof h.notebook === "string" ? h.notebook.slice(0, 200) : "",
        changes: Array.isArray(h.changes) ? h.changes.filter((c) => typeof c === "string").map((c) => c.slice(0, 2000)).slice(0, MAX_PROFILE_CHANGES) : [],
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

/** 证据账本这一节的第一阶段：只校验，不碰本地账本。
 *  证据事件的规则在 lib/evidence.mjs 里，没有单独导出；这里借 appendEvidence 往一个用完即删的临时目录「干跑」一遍——
 *  它先逐条校验、全部通过才写临时文件，抛出的就是该回给界面的那句人话，规则也不会和账本自己的校验走散。
 *  决策事件的类型检查在这里一次做完（改造前它们排在证据追加之后，不合法时证据已经进了账本）。 */
function validateEvidence(pkg, learnerId) {
  if (!Array.isArray(pkg.evidence) || pkg.evidence.length > MAX_EVENTS) throw fail(400, "evidence 数量不合法");
  for (const e of pkg.evidence) {
    if (!isPlainObject(e) || !["evidence", "decision"].includes(e.kind)) throw fail(400, "证据事件格式不合法");
  }
  const events = pkg.evidence.filter((e) => e.kind === "evidence");
  const decisions = pkg.evidence.filter((e) => e.kind === "decision");
  if (events.length) {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-backup-check-"));
    try { appendEvidence(events, { dataDir: scratch, learnerId }); }
    finally {
      // 清理自己出错（Windows 上刚写完的文件被杀毒或索引占着）不能盖掉校验结果：只记一句，不影响这次导入
      try { fs.rmSync(scratch, { recursive: true, force: true }); }
      catch (e) { console.warn("[backup] 导入校验用的临时目录没能删掉，不影响这次导入；里面是学习包里证据的副本，可以手动删除：", scratch, e?.code || e?.message || e); }
    }
  }
  for (const d of decisions) {
    if (!["confirm", "reject", "supersede"].includes(d.decision)) throw fail(400, "决策类型不合法");
    if (!["learner", "teacher", "system"].includes(d.by || "learner")) throw fail(400, "决策人类型不合法");
  }
  return { events, decisions };
}

/** 第一阶段：只校验，不写任何文件。各节按原来的先后顺序过一遍校验，任何一条不合法就抛出 400（任务一节沿用「导入任务包」的文案），返回校验后的内容。 */
function validateBackup(pkg, { learnerId, vaultDir }) {
  const plan = {};
  if (pkg.notebooks !== undefined) {
    if (!Array.isArray(pkg.notebooks) || pkg.notebooks.length > MAX_NOTEBOOKS) throw fail(400, "notebooks 数量不合法");
    plan.notebooks = pkg.notebooks.map(cleanNotebook);
  }
  if (pkg.evidence !== undefined) plan.evidence = validateEvidence(pkg, learnerId);
  if (pkg.notes !== undefined) {
    if (!Array.isArray(pkg.notes) || pkg.notes.length > MAX_NOTES) throw fail(400, "notes 数量不合法");
    plan.notes = pkg.notes.map(cleanNote);
  }
  if (pkg.assignments !== undefined) {
    if (!Array.isArray(pkg.assignments) || pkg.assignments.length > MAX_ASSIGNMENTS) throw fail(400, "assignments 数量不合法");
    // 知识点要对着本机知识库逐个核对，所以包里有任务时才读一次知识库（口径同「导入任务包」）
    const officialIds = pkg.assignments.length ? new Set(loadVault(vaultDir).byId.keys()) : new Set();
    plan.assignments = pkg.assignments.map((a, i) => cleanAssignment(a, officialIds, i));
  }
  if (pkg.profile !== undefined && pkg.profile !== null) plan.profile = cleanProfile(pkg.profile);
  if (pkg.masteryHistory !== undefined) {
    // 旧备份没有这个字段，跳过即可；格式不合法（日期键不对、条目不是对象）整个导入拒绝。
    if (!isPlainObject(pkg.masteryHistory) || Object.keys(pkg.masteryHistory).length > MAX_HISTORY_DAYS) throw fail(400, "掌握度快照格式不合法");
    plan.masteryHistory = Object.entries(pkg.masteryHistory).map(([date, raw]) => [date, cleanHistoryEntry(date, raw)]);
  }
  return plan;
}

/** 往账本末尾追加若干行——备份导入的 decision 事件走这里（证据事件走 lib/evidence.mjs 的 appendEvidence）。
 *  口径与 lib/evidence.mjs 里的 appendLedgerLines 相同：账本以半行结尾时（追加中途断电）先补一个换行，下一条才不会粘在坏行上、
 *  从此读不出来。补的只是加在末尾的一个字节，已有字节一个不动（账本仍然只追加，红线 3）；正常账本不受影响。
 *  那边的 appendLedgerLines 是模块内部函数、没有导出，这里没法直接引用，所以照同一口径写了一份——两处要一起改。 */
function appendLedgerLines(file, lines) {
  ensureDir(path.dirname(file));
  let pad = "";
  let fd = null;
  try {
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd);
    if (size > 0) {
      const last = Buffer.alloc(1);
      fs.readSync(fd, last, 0, 1, size - 1);
      if (last[0] !== 0x0a) pad = "\n";
    }
  } catch (e) {
    if (e?.code !== "ENOENT") throw e;   // 账本还没有：直接新建，不用补
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  fs.appendFileSync(file, pad + lines.join("\n") + "\n", "utf8");
}

/** 第二阶段：校验全部通过后才落盘。各节顺序、合并规则与统计口径同改造前。 */
function applyBackup(plan, { dataDir, learnerId }) {
  const stats = {
    notebooks: { imported: 0, skipped: 0 },
    evidence: { appended: 0, skipped: 0 },
    notes: { imported: 0, skipped: 0 },
    assignments: { imported: 0, skipped: 0 },
    masteryHistory: { imported: 0, skipped: 0 },
    profile: { imported: false },
  };

  // 1) 笔记本：本地的更新时间不早于包里的就保留本地
  if (plan.notebooks) {
    const dir = notebooksDir(dataDir);
    ensureDir(dir);
    for (const nb of plan.notebooks) {
      const file = path.join(dir, `${nb.id}.json`);
      const old = readJson(file, null);
      // 共笔课需要基版才能写，不能用导入时间戳绕开同本冲突保护。
      if (old && (old.dialogueLesson || nb.dialogueLesson)) { stats.notebooks.skipped++; continue; }
      if (old && String(old.updatedAt || "") >= String(nb.updatedAt || "")) { stats.notebooks.skipped++; continue; }
      writeJsonAtomic(file, nb);
      stats.notebooks.imported++;
    }
  }

  // 2) 证据账本（仅追加缺少的事件）
  if (plan.evidence) {
    const existing = readLedger({ dataDir, learnerId });
    const existingIds = new Set(existing.map((e) => e.id));
    // 先追加证据，再追加对应的决策，保证 projectLedger 能匹配
    const res = appendEvidence(plan.evidence.events, { dataDir, learnerId });
    stats.evidence.appended += res.appended;
    stats.evidence.skipped += res.skipped;
    const fresh = [...existing, ...res.events];
    const freshIds = new Set(fresh.map((e) => e.id));
    const decisions = new Set(fresh.filter((e) => e.kind === "decision").map((e) => e.id));
    const suggested = new Set(projectLedger(fresh).filter((e) => e.status === "suggested").map((e) => e.id));
    const lines = [];
    for (const d of plan.evidence.decisions) {
      if (typeof d.id !== "string" || !ID_RE.test(d.id) || decisions.has(d.id)) { stats.evidence.skipped++; continue; }
      if (existingIds.has(d.id) || freshIds.has(d.id)) { stats.evidence.skipped++; continue; }
      if (!suggested.has(d.evidenceId)) { stats.evidence.skipped++; continue; }
      lines.push(JSON.stringify({ ...d, by: d.by || "learner", at: typeof d.at === "string" ? d.at : new Date().toISOString() }));
      decisions.add(d.id);
      suggested.delete(d.evidenceId);
    }
    if (lines.length) {
      appendLedgerLines(evidenceFile(dataDir, learnerId), lines);
      stats.evidence.appended += lines.length;
    }
  }

  // 3) 个人笔记：按 id 去重（本地已有、包内重复都跳过）
  if (plan.notes) {
    const file = notesFile(dataDir, learnerId);
    const current = listNotes({ dataDir, learnerId });
    const ids = new Set(current.map((n) => n.id));
    for (const n of plan.notes) {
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

  // 4) 任务：按 id 去重
  if (plan.assignments) {
    const file = assignmentsFile(dataDir, learnerId);
    const current = listAssignments({ dataDir, learnerId });
    const ids = new Set(current.map((a) => a.id));
    for (const a of plan.assignments) {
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
  if (plan.profile) {
    const old = readJson(profileFile(dataDir), null);
    const oldAt = String(old?.updatedAt || "");
    if (!old || !old.text || (plan.profile.updatedAt !== null && plan.profile.updatedAt > oldAt)) {
      ensureDir(path.dirname(profileFile(dataDir)));
      writeJsonAtomic(profileFile(dataDir), plan.profile);
      stats.profile.imported = true;
    }
  }

  // 6) 掌握度每日快照（派生缓存）：只补本地缺少的日期。同一天以本地为准——
  //    当天那条会在下次读取图谱时按本地账本重算覆盖，更早的日期无法重算，所以必须靠备份带回来。
  if (plan.masteryHistory) {
    const file = masteryHistoryFile(dataDir, learnerId);
    const current = readMasteryHistory(dataDir, learnerId);
    let changed = false;
    for (const [date, entry] of plan.masteryHistory) {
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

/** 合并导入：按 id 幂等；证据只追加缺少的事件；带 checksum 的包先验完整性。
 *  分两阶段——先把每一节校验完，全部通过才写。账本只追加、写进去就收不回来，所以不能边校验边写。 */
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
  const plan = validateBackup(pkg, { learnerId, vaultDir });
  return applyBackup(plan, { dataDir, learnerId });
}
