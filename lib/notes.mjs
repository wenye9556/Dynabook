// 个人笔记（个人层，不参与官方掌握度）与 Librarian 提案审核（个人笔记 → 官方节点）。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  DEFAULT_VAULT_DIR, ID_RE, RELATIONS, RUBRIC_LEVELS, loadVault, validateVault,
  computeVaultVersion, serializeCard, extractWikilinks,
} from "./vault.mjs";
import { resolveOpts, notesFile, proposalsFile, readJson, writeJsonAtomic, ensureDir, fail } from "./config.mjs";
import { isUnsafeText } from "../public/p0-validate.js";

const NOTE_SUBJECTS = ["physics", "chemistry", "history", "cross"];
const CONCEPT_SUBJECTS = ["physics", "chemistry", "history"];

function cleanString(v, min, max, label) {
  if (typeof v !== "string") throw fail(400, `${label} 必须是字符串`);
  const s = v.trim();
  if (s.length < min) throw fail(400, `${label} 不能为空`);
  if (s.length > max) throw fail(400, `${label} 过长（最多 ${max} 字）`);
  if (isUnsafeText(s)) throw fail(400, `${label} 包含不支持的 HTML/脚本片段`);
  return s;
}

function cleanLinks(links, vault) {
  if (links === undefined) return [];
  if (!Array.isArray(links)) throw fail(400, "links 必须是数组");
  const out = [];
  for (const raw of links) {
    if (typeof raw !== "string" || !vault.byId.has(raw)) throw fail(400, `关联节点不存在：${String(raw).slice(0, 60)}`);
    if (!out.includes(raw)) out.push(raw);
  }
  if (out.length > 8) throw fail(400, "一条笔记最多关联 8 个官方节点");
  return out;
}

function normalizeNoteInput(input, vault, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw fail(400, "请求体必须是对象");
  const out = {};
  if (!partial || input.title !== undefined) out.title = cleanString(input.title, 1, 80, "标题");
  if (!partial || input.subject !== undefined) {
    if (!NOTE_SUBJECTS.includes(input.subject)) throw fail(400, "subject 不合法");
    out.subject = input.subject;
  }
  if (!partial || input.content !== undefined) out.content = cleanString(input.content, 0, 5000, "笔记内容");
  if (!partial || input.links !== undefined) out.links = cleanLinks(input.links, vault);
  return out;
}

export function listNotes(opts = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  const data = readJson(notesFile(dataDir, learnerId), { version: 1, notes: [] });
  return Array.isArray(data.notes) ? data.notes : [];
}

function saveNotes(notes, opts = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  writeJsonAtomic(notesFile(dataDir, learnerId), { version: 1, notes });
}

export function createNote(input, opts = {}) {
  const vault = loadVault(opts.vaultDir || DEFAULT_VAULT_DIR);
  const clean = normalizeNoteInput(input, vault);
  const notes = listNotes(opts);
  const now = new Date().toISOString();
  const note = { id: "note_" + crypto.randomUUID().replace(/-/g, "").slice(0, 8), ...clean, layer: "personal", createdAt: now, updatedAt: now };
  notes.push(note);
  saveNotes(notes, opts);
  return note;
}

export function updateNote(id, input, opts = {}) {
  const vault = loadVault(opts.vaultDir || DEFAULT_VAULT_DIR);
  const notes = listNotes(opts);
  const i = notes.findIndex((n) => n.id === id);
  if (i < 0) throw fail(404, "笔记不存在");
  const clean = normalizeNoteInput(input, vault, { partial: true });
  notes[i] = { ...notes[i], ...clean, updatedAt: new Date().toISOString() };
  saveNotes(notes, opts);
  return notes[i];
}

export function deleteNote(id, opts = {}) {
  const notes = listNotes(opts);
  const next = notes.filter((n) => n.id !== id);
  if (next.length === notes.length) throw fail(404, "笔记不存在");
  saveNotes(next, opts);
  return { ok: true };
}

export function notesGraph(notes) {
  const nodes = [];
  const edges = [];
  for (const n of notes || []) {
    const nodeId = "note:" + n.id;
    nodes.push({
      id: nodeId, noteId: n.id, type: "note", title: n.title, subject: n.subject || "cross",
      summary: String(n.content || "").slice(0, 120), layer: "personal",
      body: n.content || "", links: n.links || [], createdAt: n.createdAt, updatedAt: n.updatedAt,
    });
    for (const target of n.links || []) {
      edges.push({ id: `personal:${nodeId}->${target}`, from: nodeId, to: target, type: "personal_link" });
    }
  }
  return { nodes, edges };
}

// ---------------- Librarian 提案 ----------------
export function readProposals(opts = {}) {
  const vaultDir = opts.vaultDir || DEFAULT_VAULT_DIR;
  const data = readJson(proposalsFile(vaultDir), { version: 1, proposals: [] });
  return Array.isArray(data.proposals) ? data.proposals : [];
}

function saveProposals(proposals, opts = {}) {
  const vaultDir = opts.vaultDir || DEFAULT_VAULT_DIR;
  writeJsonAtomic(proposalsFile(vaultDir), { version: 1, proposals });
}

export function listProposals(opts = {}) {
  const all = readProposals(opts);
  const pending = all.filter((p) => p.status === "pending");
  const rest = all.filter((p) => p.status !== "pending");
  return [...pending.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))), ...rest.sort((a, b) => String(b.reviewedAt || "").localeCompare(String(a.reviewedAt || "")))].slice(0, 100);
}

function normalizeProposalPayload(raw, vault) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw fail(400, "提案 payload 必须是对象");
  const errors = [];
  const err = (m) => errors.push(m);
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!ID_RE.test(id)) err("id 格式不合法");
  if (id.length > 80) err("id 过长");
  if (vault.byId.has(id)) err("id 已存在");
  if (raw.type !== "concept") err("提案只能新建 concept 类型节点");
  const subject = raw.subject;
  if (!CONCEPT_SUBJECTS.includes(subject)) err("subject 必须是 physics/chemistry/history");
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title || title.length > 80) err("title 不能为空且不超过 80 字");
  if (isUnsafeText(title)) err("title 包含不支持的 HTML/脚本片段");
  const stage = typeof raw.stage === "string" && raw.stage.trim() ? raw.stage.trim().slice(0, 20) : "待审核";
  const summary = typeof raw.summary === "string" ? raw.summary.trim().slice(0, 300) : "";
  if (!summary) err("summary 不能为空");
  if (isUnsafeText(summary)) err("summary 包含不支持的 HTML/脚本片段");
  const aliases = Array.isArray(raw.aliases) ? raw.aliases.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean).slice(0, 10) : [];
  const prerequisites = Array.isArray(raw.prerequisites) ? [...new Set(raw.prerequisites.filter((x) => typeof x === "string"))] : [];
  const confusable_with = Array.isArray(raw.confusable_with) ? [...new Set(raw.confusable_with.filter((x) => typeof x === "string"))] : [];
  const cross_links = Array.isArray(raw.cross_links) ? raw.cross_links.filter((x) => x && typeof x === "object").map((x) => ({ to: String(x.to || ""), relation: String(x.relation || ""), rationale: String(x.rationale || "") })) : [];
  const sources = Array.isArray(raw.sources) ? raw.sources.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean).slice(0, 10) : [];
  const rubric = Array.isArray(raw.rubric) ? raw.rubric.filter((x) => x && typeof x === "object").map((x) => ({ level: String(x.level || ""), criterion: String(x.criterion || "") })).slice(0, 10) : [];
  let body = typeof raw.body === "string" ? raw.body.trim() : "";
  if (body.length < 10) err("正文太短");
  if (body.length > 8000) err("正文过长（最多 8000 字）");
  if (isUnsafeText(body)) err("正文包含不支持的 HTML/脚本片段");

  // 引用与冲突校验
  for (const p of prerequisites) {
    if (p === id) err("不能以自己为先修");
    else if (!vault.byId.has(p)) err(`先修目标不存在：${p}`);
  }
  for (const c of confusable_with) {
    if (c === id) err("不能与自己易混");
    else if (!vault.byId.has(c)) err(`易混目标不存在：${c}`);
  }
  for (const x of cross_links) {
    if (!x.to || !vault.byId.has(x.to)) err(`跨学科目标不存在：${x.to}`);
    else if (vault.byId.get(x.to).type !== "method") err(`跨学科目标必须是 method：${x.to}`);
    if (!RELATIONS.includes(x.relation)) err(`跨学科 relation 不合法：${x.relation}`);
    if (!x.rationale.trim()) err("跨学科 rationale 不能为空");
    if (isUnsafeText(x.rationale)) err("rationale 包含不支持的 HTML/脚本片段");
  }
  if (!sources.length || sources.some((s) => s.length > 200 || isUnsafeText(s))) err("sources 必须是非空、合法的来源");
  if (!rubric.length || rubric.some((r) => !RUBRIC_LEVELS.includes(r.level) || !r.criterion.trim() || r.criterion.length > 300 || isUnsafeText(r.criterion))) err("rubric 必须是合法 level + criterion 的非空数组");
  const titleConflict = [...vault.byId.values()].some((n) => n.title === title);
  if (titleConflict) err("title 与已有节点重复");
  const existingAliases = new Set();
  for (const n of vault.byId.values()) {
    existingAliases.add(n.id.toLowerCase());
    existingAliases.add(n.title.toLowerCase());
    for (const a of n.aliases || []) existingAliases.add(a.toLowerCase());
  }
  const localAliases = new Set();
  for (const a of aliases) {
    const k = a.toLowerCase();
    if (localAliases.has(k)) err(`别名重复：${a}`);
    if (existingAliases.has(k)) err(`别名与已有节点冲突：${a}`);
    localAliases.add(k);
  }
  if (aliases.length === 0) aliases.push(title);
  for (const l of extractWikilinks(body)) {
    if (l.target === id) err("正文 wikilink 不能指向自己");
    else if (!vault.byId.has(l.target)) err(`正文 wikilink 目标不存在：${l.target}`);
  }
  if (errors.length) throw fail(400, errors.join("；"));
  return { id, type: "concept", title, subject, stage, summary, aliases, prerequisites, confusable_with, cross_links, sources, rubric, body };
}

export function proposeFromNote(noteId, input = {}, opts = {}) {
  const vaultDir = opts.vaultDir || DEFAULT_VAULT_DIR;
  const vault = loadVault(vaultDir);
  const note = listNotes(opts).find((n) => n.id === noteId);
  if (!note) throw fail(404, "笔记不存在");
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw fail(400, "请求体必须是对象");
  const proposals = readProposals(opts);
  const existing = proposals.find((p) => p.sourceNoteId === note.id && p.status === "pending");
  if (existing) throw fail(409, "这张笔记已有待审核提案，请等待老师处理");
  const subject = CONCEPT_SUBJECTS.includes(input.subject) ? input.subject : (CONCEPT_SUBJECTS.includes(note.subject) ? note.subject : "physics");
  const title = typeof input.title === "string" && input.title.trim() ? input.title.trim() : note.title;
  const linkLines = (note.links || []).map((id) => `- [[${id}|${vault.byId.get(id)?.title || id}]]`).join("\n");
  const body = `# ${title}\n\n${note.content || "（学生个人笔记）"}\n\n## 关联\n${linkLines || "（暂无关联节点）"}`;
  const payloadRaw = {
    id: `user.${subject}.note_${crypto.randomUUID().replace(/-/g, "").slice(0, 6)}`,
    type: "concept",
    title,
    subject,
    stage: typeof input.stage === "string" && input.stage.trim() ? input.stage.trim() : "待审核",
    summary: typeof input.summary === "string" && input.summary.trim() ? input.summary.trim() : (note.content || note.title).slice(0, 80),
    aliases: [title],
    prerequisites: [],
    confusable_with: [],
    cross_links: [],
    sources: [`学生个人笔记：${note.title}`],
    rubric: [{ level: "explain", criterion: "能用自己的话解释这张卡片的核心意思（待老师确认）。" }],
    body,
  };
  const payload = normalizeProposalPayload(payloadRaw, vault);
  const rationale = cleanString(typeof input.rationale === "string" && input.rationale.trim() ? input.rationale : "学生根据个人笔记提议收录到官方知识库。", 1, 300, "提案理由");
  const now = new Date().toISOString();
  const proposal = {
    id: "prop_" + crypto.randomUUID().replace(/-/g, "").slice(0, 10),
    kind: "new_node",
    status: "pending",
    createdBy: "learner",
    createdAt: now,
    sourceNoteId: note.id,
    baseVaultVersion: vault.version,
    rationale,
    payload,
    reviewedAt: null,
    reviewedBy: null,
    reviewNote: "",
    publishedPath: null,
  };
  proposals.push(proposal);
  saveProposals(proposals, opts);
  return proposal;
}

function assertWhitelistedPath(vaultDir, subject, id) {
  if (!CONCEPT_SUBJECTS.includes(subject)) throw fail(400, "subject 不在允许范围");
  if (!ID_RE.test(id) || id.includes("..") || id.includes("/") || id.includes("\\")) throw fail(400, "id 不在白名单路径规则内");
  const base = path.resolve(vaultDir, "concepts", subject);
  const file = path.resolve(base, `${id}.md`);
  if (!file.startsWith(base + path.sep)) throw fail(400, "非法目标路径");
  return file;
}

export function approveProposal(id, { reviewer = "teacher", note = "" } = {}, opts = {}) {
  const vaultDir = opts.vaultDir || DEFAULT_VAULT_DIR;
  const vault = loadVault(vaultDir);
  const proposals = readProposals(opts);
  const idx = proposals.findIndex((p) => p.id === id);
  if (idx < 0) throw fail(404, "提案不存在");
  const p = proposals[idx];
  if (p.status !== "pending") throw fail(409, "提案已经审核过，不能重复审核", "proposal_reviewed");
  if (p.baseVaultVersion !== vault.version) throw fail(409, "知识库已更新，提案已过期，请学生重新生成提案", "proposal_stale");
  if (typeof reviewer !== "string" || !reviewer.trim() || reviewer.length > 40) throw fail(400, "reviewer 不合法");
  const reviewNote = typeof note === "string" ? note.trim().slice(0, 300) : "";
  if (isUnsafeText(reviewNote)) throw fail(400, "审核备注包含不支持的片段");
  // 重新校验提案载荷（防绕过、防手改 proposals.json）
  const payload = normalizeProposalPayload(p.payload, vault);
  const file = assertWhitelistedPath(vaultDir, payload.subject, payload.id);
  ensureDir(path.dirname(file));
  const fm = {
    id: payload.id, type: "concept", title: payload.title, subject: payload.subject, stage: payload.stage,
    summary: payload.summary, aliases: payload.aliases, prerequisites: payload.prerequisites,
    confusable_with: payload.confusable_with, cross_links: payload.cross_links, sources: payload.sources, rubric: payload.rubric,
  };
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, serializeCard(fm, payload.body), "utf8");
  fs.renameSync(tmp, file);
  // 发布前对整库重新校验；失败则回滚
  const check = validateVault(vaultDir);
  if (!check.ok) {
    try { fs.rmSync(file, { force: true }); } catch {}
    throw fail(409, "发布前校验失败：" + (check.issues.find((i) => i.level === "error")?.message || "vault 不合法"));
  }
  const now = new Date().toISOString();
  proposals[idx] = {
    ...p,
    status: "approved",
    reviewedAt: now,
    reviewedBy: reviewer.trim(),
    reviewNote,
    publishedPath: path.relative(vaultDir, file).replace(/\\/g, "/"),
  };
  try {
    saveProposals(proposals, opts);
  } catch (e) {
    try { fs.rmSync(file, { force: true }); } catch {}
    throw e;
  }
  return proposals[idx];
}

export function rejectProposal(id, { reviewer = "teacher", note = "" } = {}, opts = {}) {
  const proposals = readProposals(opts);
  const idx = proposals.findIndex((p) => p.id === id);
  if (idx < 0) throw fail(404, "提案不存在");
  const p = proposals[idx];
  if (p.status !== "pending") throw fail(409, "提案已经审核过，不能重复审核");
  if (typeof reviewer !== "string" || !reviewer.trim() || reviewer.length > 40) throw fail(400, "reviewer 不合法");
  const reviewNote = typeof note === "string" ? note.trim().slice(0, 300) : "";
  if (isUnsafeText(reviewNote)) throw fail(400, "审核备注包含不支持的片段");
  proposals[idx] = { ...p, status: "rejected", reviewedAt: new Date().toISOString(), reviewedBy: reviewer.trim(), reviewNote, publishedPath: null };
  saveProposals(proposals, opts);
  return proposals[idx];
}
