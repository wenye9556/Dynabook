// 追加式证据账本：evidence 事件 + decision 事件；不原地修改状态。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { resolveOpts, evidenceFile, ensureDir, fail } from "./config.mjs";
import { isUnsafeText } from "../public/p0-validate.js";

export const EVIDENCE_KINDS = ["evidence", "decision"];
export const SOURCE_TYPES = ["guide_step", "exposure", "reflection", "review_self", "teacher_confirm"];
export const OUTCOMES = ["correct", "corrected", "partial", "incorrect", "observed", "triggered", "resolved"];
export const INDEPENDENCE = ["independent", "after_feedback", "self_report", "teacher_review", "not_applicable"];
export const INITIAL_STATUSES = ["confirmed", "suggested"];
export const DECISIONS = ["confirm", "reject", "supersede"];
export const DECISION_ACTORS = ["learner", "teacher", "system"];

export function sha1(text) {
  return crypto.createHash("sha1").update(String(text)).digest("hex");
}

export function normalizeText(text) {
  return String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function makeEvidenceId(dedupeKey) {
  return "ev_" + sha1(dedupeKey).slice(0, 20);
}

export function readLedger(opts = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  const file = evidenceFile(dataDir, learnerId);
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && (e.kind === "evidence" || e.kind === "decision")) out.push(e);
    } catch {
      // 跳过损坏行，避免单行损坏让整个学习档案不可用
    }
  }
  return out;
}

function validateEvidenceEvent(e) {
  if (!e || typeof e !== "object") throw fail(400, "证据事件必须是对象");
  if (!e.dedupeKey || typeof e.dedupeKey !== "string" || e.dedupeKey.length > 500) throw fail(400, "证据缺少有效 dedupeKey");
  if (!e.conceptId || typeof e.conceptId !== "string") throw fail(400, "证据缺少 conceptId");
  if (!SOURCE_TYPES.includes(e.sourceType)) throw fail(400, `sourceType 不合法：${e.sourceType}`);
  if (!OUTCOMES.includes(e.outcome)) throw fail(400, `outcome 不合法：${e.outcome}`);
  if (!INDEPENDENCE.includes(e.independence)) throw fail(400, `independence 不合法：${e.independence}`);
  if (!INITIAL_STATUSES.includes(e.status)) throw fail(400, `status 不合法：${e.status}`);
  if (!Number.isFinite(e.strength) || e.strength < 0 || e.strength > 1) throw fail(400, "strength 必须在 0-1 之间");
  if (!Number.isFinite(e.confidence) || e.confidence < 0 || e.confidence > 1) throw fail(400, "confidence 必须在 0-1 之间");
  if (Number.isNaN(new Date(e.createdAt).getTime())) throw fail(400, "createdAt 不是合法时间");
  if (e.quote !== undefined && (typeof e.quote !== "string" || e.quote.length > 4000 || isUnsafeText(e.quote))) throw fail(400, "quote 不合法");
}

export function appendEvidence(events, opts = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  const file = evidenceFile(dataDir, learnerId);
  const existing = readLedger({ dataDir, learnerId });
  const keys = new Set(existing.filter((e) => e.kind === "evidence").map((e) => e.dedupeKey));
  const ids = new Set(existing.filter((e) => e.kind === "evidence").map((e) => e.id));
  const fresh = [];
  for (const raw of events || []) {
    const e = {
      kind: "evidence",
      ...raw,
      learnerId: raw.learnerId || learnerId,
      id: raw.id || makeEvidenceId(raw.dedupeKey),
      quote: raw.quote === undefined ? "" : String(raw.quote).slice(0, 4000),
      createdAt: raw.createdAt || new Date().toISOString(),
    };
    validateEvidenceEvent(e);
    if (keys.has(e.dedupeKey) || ids.has(e.id)) continue;
    keys.add(e.dedupeKey);
    ids.add(e.id);
    fresh.push(e);
  }
  if (fresh.length) {
    ensureDir(path.dirname(file));
    fs.appendFileSync(file, fresh.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  }
  return { appended: fresh.length, skipped: (events || []).length - fresh.length, events: fresh };
}

export function projectLedger(events = []) {
  const items = new Map();
  const order = [];
  for (const e of events) {
    if (e.kind === "evidence") {
      const item = { ...e, status: e.status || "confirmed", decisions: [] };
      if (!items.has(item.id)) order.push(item.id);
      items.set(item.id, item);
    } else if (e.kind === "decision") {
      const target = items.get(e.evidenceId);
      if (!target) continue;
      // 只允许处理仍为 pending 的建议；重复/过期 decision 直接忽略。
      if (target.status !== "suggested") continue;
      const next = e.decision === "confirm" ? "confirmed" : e.decision === "reject" ? "rejected" : e.decision === "supersede" ? "superseded" : null;
      if (!next) continue;
      target.status = next;
      target.decidedBy = e.by || null;
      target.decidedAt = e.at || null;
      target.decisionNote = e.note || "";
      target.decisions.push(e);
    }
  }
  return order.map((id) => items.get(id));
}

export function readProjected(opts = {}) {
  const events = readLedger(opts);
  return { events, items: projectLedger(events) };
}

export function sortEvidenceDesc(items) {
  return [...items].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}

export function getNodeEvidence(nodeId, opts = {}) {
  return sortEvidenceDesc(readProjected(opts).items.filter((e) => e.conceptId === nodeId));
}

export function appendDecision({ evidenceId, decision, by = "learner", note = "" }, opts = {}) {
  if (!DECISIONS.includes(decision)) throw fail(400, "decision 不合法");
  if (!DECISION_ACTORS.includes(by)) throw fail(400, "by 不合法");
  if (typeof evidenceId !== "string" || !evidenceId) throw fail(400, "缺少 evidenceId");
  if (typeof note !== "string" || note.length > 500) throw fail(400, "note 过长");
  const { items } = readProjected(opts);
  const target = items.find((e) => e.id === evidenceId);
  if (!target) throw fail(404, "证据不存在");
  if (target.status !== "suggested") throw fail(409, "这条证据已经处理过，不能重复审核");
  const event = {
    kind: "decision",
    id: "dec_" + crypto.randomUUID(),
    evidenceId,
    decision,
    by,
    at: new Date().toISOString(),
    ...(note ? { note } : {}),
  };
  const { dataDir, learnerId } = resolveOpts(opts);
  const file = evidenceFile(dataDir, learnerId);
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(event) + "\n", "utf8");
  return { decision: event, evidence: { ...target, status: decision === "confirm" ? "confirmed" : decision === "reject" ? "rejected" : "superseded", decidedBy: by, decidedAt: event.at, decisionNote: note } };
}

export function confirmEvidence(evidenceId, { decision = "confirm", by = "learner", note = "" } = {}, opts = {}) {
  if (!["confirm", "reject"].includes(decision)) throw fail(400, "只支持 confirm 或 reject");
  return appendDecision({ evidenceId, decision, by, note }, opts);
}

/**
 * 追加一条复习自评证据（review_self）。由调用方保证 assignment 状态与完成逻辑。
 */
export function appendReviewEvidence({ node, assignmentId = null, prompt = "", response, selfRating, now = new Date() }, opts = {}) {
  const rating = { not_yet: "incorrect", getting_there: "partial", explain: "correct" };
  if (!rating[selfRating]) throw fail(400, "selfRating 必须是 not_yet / getting_there / explain");
  if (typeof response !== "string" || response.trim().length < 2) throw fail(400, "请先写下你的回忆或解释");
  if (response.length > 2000) throw fail(400, "回答过长（最多 2000 字）");
  if (isUnsafeText(response) || isUnsafeText(prompt)) throw fail(400, "回答包含不支持的 HTML/脚本片段");
  if (!node) throw fail(404, "节点不存在");
  const { learnerId } = resolveOpts(opts);
  const outcome = node.type === "misconception" && selfRating === "explain" ? "resolved" : rating[selfRating];
  const stamp = assignmentId ? `assignment:${assignmentId}` : `self:${now.toISOString()}:${crypto.randomUUID().slice(0, 8)}`;
  const dedupeKey = `${learnerId}|review|${stamp}|${node.id}`;
  const event = {
    dedupeKey,
    conceptId: node.id,
    sourceType: "review_self",
    sourceRef: { assignmentId: assignmentId || null, nodeId: node.id, prompt: String(prompt || "").slice(0, 300), selfRating },
    outcome,
    independence: "self_report",
    strength: 0.55,
    confidence: 0.6,
    quote: response.trim().slice(0, 2000),
    status: "confirmed",
    verification: "self_report",
    createdAt: now.toISOString(),
    modelVersion: "p0-mastery-v1",
  };
  const res = appendEvidence([event], opts);
  return res.events[0] || null;
}
