// 追加式证据账本：evidence 事件 + decision 事件；不原地修改状态。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { resolveOpts, evidenceFile, ensureDir, fail } from "./config.mjs";
import { isUnsafeText } from "../public/p0-validate.js";

export const EVIDENCE_KINDS = ["evidence", "decision"];
// classroom_self：课堂里学生点了「把这次作答记下来」才入账的自评（DECISIONS 2，见 appendClassroomSelf）。
// 这里与 public/p0-validate.js 的 EVIDENCE_SOURCES 是同一份清单，改一处要同步另一处。
export const SOURCE_TYPES = ["guide_step", "exposure", "reflection", "review_self", "classroom_self", "teacher_confirm"];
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

// 往账本末尾追加若干行。追加前先看一眼最后一个字节：账本以半行结尾时（追加中途断电 / 被强杀），下一条会紧接在半行后面写进去，
// 从此读不出来——丢的可能正好是一条老师确认。所以先补一个换行再写（2026-12-25 主人拍板，DECISIONS ④）。
// 补的只是加在末尾的一个字节，已有的字节一个不动：账本仍然只追加（红线 3）。正常账本（以换行结尾）不受影响。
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
  if (fresh.length) appendLedgerLines(file, fresh.map((e) => JSON.stringify(e)));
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
  appendLedgerLines(evidenceFile(dataDir, learnerId), [JSON.stringify(event)]);
  return { decision: event, evidence: { ...target, status: decision === "confirm" ? "confirmed" : decision === "reject" ? "rejected" : "superseded", decidedBy: by, decidedAt: event.at, decisionNote: note } };
}

export function confirmEvidence(evidenceId, { decision = "confirm", by = "learner", note = "" } = {}, opts = {}) {
  if (!["confirm", "reject"].includes(decision)) throw fail(400, "只支持 confirm 或 reject");
  return appendDecision({ evidenceId, decision, by, note }, opts);
}

// 复习回答「明确是不知道」的认定（DECISIONS ③）：整句只是在说「不知道 / 不会 / 忘了」——可以带「我」「真的」「完全」和语气词，
// 但不含别的内容。只认整句：一段解释里带到「不知道」几个字（「不知道该怎么措辞，但……」）不算。
const DONT_KNOW_ZH = /^(?:我(?:真的|完全|实在|确实|也)?|真的|完全|实在|确实|也)?(?:不记得|不知道|不晓得|不懂|不会|没记住|没学会|忘记了|忘掉了|忘了|想不起来|记不清|记不得|记不起来|没印象|说不出来|说不清|讲不出来|讲不清|不清楚)(?:了|啊|呀|哦|呢|啦)*$/;
const DONT_KNOW_EN = /^(?:(?:i|i'?m|i am)\s+)?(?:(?:really|totally|completely|honestly|just|still)\s+)*(?:(?:do\s*not|don'?t|dont)\s+(?:know|remember|recall|understand|get\s+it|get\s+this)(?:\s+(?:it|this|that|the\s+answer))?|can'?t\s+(?:remember|recall|tell)(?:\s+(?:it|this|that))?|forgot(?:\s+(?:it|this|that))?|(?:have\s+)?no\s+(?:clue|idea)|idk)$/;

export function isDontKnowResponse(text) {
  const s = String(text ?? "").trim().toLowerCase().replace(/[\s。．.！!？?，,、…~～]+$/g, "");
  return s.length > 0 && (DONT_KNOW_ZH.test(s) || DONT_KNOW_EN.test(s));
}

/**
 * 这次复习算不算「完成任务」：自评不是最低档（还不稳），回答也不是一句「不知道」（DECISIONS ③）。
 * 不算完成的复习，证据照样入账、如实记录；只是任务不标记完成，留在今日复习。
 * 去重键也看它：算数的复习每个任务只有一条（assignment:<id>）；不算数的每一次各记一条（assignment:<id>:try:…），
 * 否则第一次「还不稳」会把之后那次合格的复习当重复吞掉，学生永远完不成这个任务。
 */
export function reviewAttemptCompletes(selfRating, response) {
  return selfRating !== "not_yet" && !isDontKnowResponse(response);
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
  const outcome = selfRatingOutcome(node, selfRating, response);
  const stamp = assignmentId
    ? (reviewAttemptCompletes(selfRating, response)
      ? `assignment:${assignmentId}`
      : `assignment:${assignmentId}:try:${now.toISOString()}:${crypto.randomUUID().slice(0, 8)}`)
    : `self:${now.toISOString()}:${crypto.randomUUID().slice(0, 8)}`;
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

// 自评档位 → 结果（与 appendReviewEvidence 里的档位映射相同）
const SELF_RATING_OUTCOME = { not_yet: "incorrect", getting_there: "partial", explain: "correct" };
const NOTE_MAX = 500;

/**
 * 自评证据的结果（复习自评与课堂自评共用）。
 * 回答 / 学生写的那句话被认定为「不知道」时，无论自评选的是哪一档，一律按最低档记（incorrect）——
 * 说「不知道」不是一次纠正，也不能把分数抬起来（评审 P2-4：「答不知道不是纠正」这一条不放松）。
 * 学生自己选的档位照原样留在 sourceRef.selfRating 里（原话在 quote 里），对得上账；既有字段的形状不变。
 * 否则按自评档位记；在误解节点上自评「能讲清楚」记为一次纠正（resolved），间隔口径见 lib/mastery.mjs。
 */
function selfRatingOutcome(node, selfRating, text) {
  if (isDontKnowResponse(text)) return "incorrect";
  return node.type === "misconception" && selfRating === "explain" ? "resolved" : SELF_RATING_OUTCOME[selfRating];
}

/**
 * 「老师确认这个误解已经纠正」的证据对象——只构造、不入账。
 * 来源类型用清单里早就有、却一直没有生产者的 teacher_confirm；强度与独立性按「老师确认」定（0.65 / teacher_review）。
 * 掌握度据此解除该误解——lib/mastery.mjs 的规则本来就认老师确认，一次即可，不需要间隔。
 * 单独拆出来是为了「先验后写」：lib/service.mjs 的 confirmMisconceptionFixed 先拿它接到账本末尾重放一遍，
 * 确认这条证据真能解除误解，才真正追加（评审 P2-2）。
 * @param {{node: object, note?: string, triggerId?: string|null, now?: Date}} args  triggerId：解除的是哪一次触发（再犯后可以再确认一次）
 */
export function buildTeacherConfirmEvent({ node, note = "", triggerId = null, now = new Date() }, opts = {}) {
  if (!node || node.type !== "misconception") throw fail(400, "只有误解才能确认纠正", "not_a_misconception");
  const { learnerId } = resolveOpts(opts);
  const text = String(note ?? "").trim().slice(0, NOTE_MAX);
  return {
    dedupeKey: `${learnerId}|teacher_confirm|${node.id}|${triggerId || "latest"}`,
    conceptId: node.id,
    sourceType: "teacher_confirm",
    sourceRef: { by: "teacher", nodeId: node.id, triggerId: triggerId || null, ...(text ? { note: text } : {}) },
    outcome: "resolved",
    independence: "teacher_review",
    strength: 0.65,
    confidence: 0.9,
    quote: text,
    status: "confirmed",
    verification: "teacher_review",
    createdAt: now.toISOString(),
    modelVersion: "p0-mastery-v1",
  };
}

/**
 * 追加一条「老师确认这个误解已经纠正」的证据（DECISIONS 2，learn-02）。事件形状见 buildTeacherConfirmEvent。
 * 由调用方保证节点是误解节点、误解当前待修复、这条确认真能解除它、操作者是老师（见 lib/service.mjs 的 confirmMisconceptionFixed）。
 * @returns {object|null} 入账的证据；按去重键已经记过时返回 null
 */
export function appendTeacherConfirm(args, opts = {}) {
  const res = appendEvidence([buildTeacherConfirmEvent(args, opts)], opts);
  return res.events[0] || null;
}

/**
 * 追加一条课堂自评证据（来源 classroom_self，DECISIONS 2 后半，learn-15 的根因）。
 * 只有学生在课堂里点了「把这次作答记下来」才会走到这里——这个动作就是学生本人的确认，所以入账即「已记录的自评证据」
 * （status = confirmed），不是待确认的 suggested。它与红线 4（AI 生成物不直接修改掌握度）不冲突：这里记的是学生对自己
 * 这次作答的评价（自述），不是 AI 的判断，入账的也只是自评级别的证据。
 * 分量与复习自评完全相同（0.55 / self_report）：自评不能单独达到「基本掌握」。
 * 在误解节点上自评「能讲清楚」记为一次纠正（resolved），间隔口径（DECISIONS ①）与复习自评一样；
 * 写的那句话是「不知道」时不算纠正，按最低档记（见 selfRatingOutcome）。
 * 去重：同一学习者、同一笔记本、同一节点、同一回合（turn）只记一条；不传 turn 则每次各记一条。
 * @param {{node: object, notebookId: string, turn?: string|number|null, note?: string, selfRating: string, now?: Date}} args
 * @returns {{event: object, duplicate: boolean}} duplicate：这一条之前已经记过（本次没有再写），event 是账本里那一条
 */
export function appendClassroomSelf({ node, notebookId, turn = null, note = "", selfRating, now = new Date() }, opts = {}) {
  if (!SELF_RATING_OUTCOME[selfRating]) throw fail(400, "请先选一个掌握程度", "self_rating_invalid");
  const text = String(note ?? "").trim();
  if (text.length > NOTE_MAX) throw fail(400, `备注太长了（最多 ${NOTE_MAX} 字）`, "note_too_long");
  if (isUnsafeText(text)) throw fail(400, "备注里有不支持的内容，请只写文字", "unsafe_text");
  if (!node) throw fail(404, "没有找到这个知识点，请回到地图重新选择", "node_not_found");
  const { learnerId } = resolveOpts(opts);
  const turnKey = (typeof turn === "string" || typeof turn === "number") && String(turn).trim() ? String(turn).trim().slice(0, 80) : null;
  const stamp = turnKey !== null ? `turn:${turnKey}` : `self:${now.toISOString()}:${crypto.randomUUID().slice(0, 8)}`;
  const event = {
    dedupeKey: `${learnerId}|classroom|${notebookId}|${node.id}|${stamp}`,
    conceptId: node.id,
    sourceType: "classroom_self",
    sourceRef: { notebookId, nodeId: node.id, turn: turnKey, selfRating },
    outcome: selfRatingOutcome(node, selfRating, text),
    independence: "self_report",
    strength: 0.55,
    confidence: 0.6,
    quote: text,
    status: "confirmed",
    verification: "self_report",
    createdAt: now.toISOString(),
    modelVersion: "p0-mastery-v1",
  };
  const res = appendEvidence([event], opts);
  if (res.events[0]) return { event: res.events[0], duplicate: false };
  const existing = readLedger(opts).find((e) => e.kind === "evidence" && e.dedupeKey === event.dedupeKey);
  return existing ? { event: existing, duplicate: true } : { event, duplicate: true };
}
