// 学情诊断（第四轮 T3）：产品里第一个「多步 agent 循环」，做成显式状态机，步数上限 5。
//   ① collect   汇总学情：近 N 天证据 + 掌握度投影 + 学习者档案摘要 + 未完成任务（纯程序，只读）
//   ② diagnose  诊断：模型读汇总，输出一份结构化诊断（演示态改走 lib/mock.mjs 的回放）
//   ③ verify    校验：诊断引用的每条证据都必须真实存在于账本，且属于诊断所说的那个知识点；不实的整条剔除
//   ④ plan      产出：复习建议映射成现有任务包的形态（只生成、不落盘）
//   ⑤ present   呈现：浏览器画诊断卡（在 public/map.js 里完成，不计入服务端步数）
// 本模块对数据目录只读：不碰账本、不改掌握度、不存任务。学习者在卡片上点「加入任务清单」时，
// 由前端把任务包交给现有的任务导入接口，照常校验、照常保存——诊断自己从不保存任何东西。
// 口径一律复用现成的：证据投影 readProjected、掌握度 deriveMastery、任务清单 listAssignments、任务包校验 validateAssignmentPack。
// 整次请求有超时；任何失败都以带 reason 的结构化结果返回（学习者语言），原始报错只放在 detail 里供调用方记进 console。
import { readProjected, sortEvidenceDesc, sha1 } from "./evidence.mjs";
import { deriveMastery } from "./mastery.mjs";
import { loadVault } from "./vault.mjs";
import { listAssignments } from "./assignments.mjs";
import { profileFile, readJson, resolveOpts } from "./config.mjs";
import { ERR, DIAGNOSE } from "../prompts.mjs";
import { SCHEMA_ASSIGNMENT_PACK, TASK_TYPES, isUnsafeText, validateAssignmentPack } from "../public/p0-validate.js";

// 步骤名列表（顺序即执行顺序）与步数上限。服务端执行前四步，第五步「呈现」在浏览器里完成。
export const DIAGNOSE_STEPS = Object.freeze(["collect", "diagnose", "verify", "plan", "present"]);
export const MAX_DIAGNOSE_STEPS = DIAGNOSE_STEPS.length;
export const DEFAULT_WINDOW_DAYS = 7;
export const MAX_WINDOW_DAYS = 30;
export const DEFAULT_TIMEOUT_MS = 60000;
const DAY = 86400000;
const RECENT_LIMIT = 120;     // 给模型看的最近证据条数上限
const QUOTE_LIMIT = 240;      // 给模型看的证据原文长度上限
const PROFILE_LIMIT = 1500;   // 给模型看的档案摘要长度上限
const WEAK_LIMIT = 6, MIS_LIMIT = 6, SEQ_LIMIT = 5;
const SEVERITIES = ["high", "medium", "low"];
const DEAD = new Set(["rejected", "superseded"]);   // 已驳回 / 已更新的证据不能再当依据

// 失败时给学习者看的话（中英）。与 public/i18n-p0.js 的 diag.err* 是同一组句子；无 Key 沿用 ERR.noKey。
export const DIAGNOSE_ERR = {
  zh: {
    timeout: "这次想得太久，AI 同桌没有看完。再试一次，或者先去复习一会儿。",
    failed: "这次没能完成诊断，什么都没有改动。稍后再试一次。",
    stepLimit: "这次没能完成诊断，什么都没有改动。稍后再试一次。",
  },
  en: {
    timeout: "That took too long, and the AI deskmate did not finish looking. Try again, or do some review first.",
    failed: "The check-in did not complete this time; nothing was changed. Try again later.",
    stepLimit: "The check-in did not complete this time; nothing was changed. Try again later.",
  },
};
const REASON_STATUS = { noKey: 400, timeout: 504, failed: 502, stepLimit: 500, aborted: 499 };

// 结构化失败：reason 供前端挑文案，message 是学习者语言，detail 是原始报错（只进 console）。
export function diagnoseFailure(reason, message, { status, step = null, steps = [], detail = null } = {}) {
  const e = new Error(message);
  e.reason = reason;
  e.status = status || REASON_STATUS[reason] || 500;
  e.step = step;
  e.steps = [...steps];
  e.stepCount = e.steps.length;
  e.detail = detail;
  e.diagnose = true;
  return e;
}

function clampDays(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_WINDOW_DAYS) : DEFAULT_WINDOW_DAYS;
}

const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const listOf = (v) => (Array.isArray(v) ? v : []);

/**
 * 步 1 · 汇总学情（纯程序，只读）。数据目录等由 opts 注入（dataDir / vaultDir / learnerId / now / days）。
 * 返回 { summary（给模型的精简版）, ledger（整本账的投影，按 id 索引，供步 3 核对）, nodes（官方节点）, now, days, since }。
 */
export function collectSummary(opts = {}) {
  const { dataDir, vaultDir, learnerId } = resolveOpts(opts);
  const now = opts.now ? new Date(opts.now) : new Date();
  const days = clampDays(opts.days);
  const sinceMs = now.getTime() - days * DAY;
  const vault = loadVault(vaultDir);
  const { items } = readProjected({ dataDir, vaultDir, learnerId });
  const mastery = deriveMastery(vault.nodes, items, { now });
  // 证据的精简形态：status 原样带出（confirmed / suggested 各是各的，不合并）
  const brief = (e) => ({
    id: e.id, conceptId: e.conceptId, conceptTitle: vault.byId.get(e.conceptId)?.title || e.conceptId,
    status: e.status, sourceType: e.sourceType, outcome: e.outcome, independence: e.independence,
    quote: String(e.quote || "").slice(0, QUOTE_LIMIT), createdAt: e.createdAt,
  });
  const recent = sortEvidenceDesc(items)
    .filter((e) => !DEAD.has(e.status) && new Date(e.createdAt).getTime() >= sinceMs)
    .slice(0, RECENT_LIMIT);
  const states = {};
  for (const [id, s] of Object.entries(mastery.states)) {
    states[id] = {
      state: s.state, score: s.score, confidence: s.confidence, evidenceCount: s.evidenceCount, pendingCount: s.pendingCount,
      activeMisconceptionIds: s.activeMisconceptionIds, dueAt: s.dueAt, resolutionCount: s.resolutionCount,
    };
  }
  // 仍在的误解，连同它的触发 / 纠正记录（不限时间窗：误解常常是前几天触发的）
  const activeMisconceptions = vault.nodes
    .filter((n) => n.type === "misconception" && mastery.states[n.id]?.activeMisconception)
    .map((n) => {
      const evs = sortEvidenceDesc(items.filter((e) => e.conceptId === n.id && e.status === "confirmed" && (e.outcome === "triggered" || e.outcome === "resolved")));
      return {
        id: n.id, title: n.title, targets: n.targets, targetTitles: n.targets.map((t) => vault.byId.get(t)?.title || t),
        resolutionCount: mastery.states[n.id].resolutionCount, triggeredCount: evs.filter((e) => e.outcome === "triggered").length,
        // 是在哪几个知识点上被触发的（触发记录的 sourceRef.triggersFrom）
        triggeredIn: [...new Set(evs.filter((e) => e.outcome === "triggered").map((e) => e.sourceRef?.triggersFrom).filter(Boolean))],
        evidenceIds: evs.map((e) => e.id), evidence: evs.slice(0, 4).map(brief),
      };
    });
  const profile = readJson(profileFile(dataDir), { text: "", history: [] });
  const openAssignments = listAssignments({ dataDir, vaultDir, learnerId })
    .filter((a) => a && a.status !== "completed")
    .map((a) => ({ id: a.id, title: a.title, conceptIds: a.conceptIds, taskType: a.taskType, dueAt: a.dueAt || null }));
  const recentEvidence = recent.map(brief);
  return {
    now, days, since: new Date(sinceMs).toISOString(), nodes: vault.byId,
    ledger: new Map(items.map((e) => [e.id, e])),
    summary: {
      windowDays: days, since: new Date(sinceMs).toISOString(),
      counts: {
        recent: recentEvidence.length,
        confirmed: recentEvidence.filter((e) => e.status === "confirmed").length,
        suggested: recentEvidence.filter((e) => e.status === "suggested").length,
      },
      nodes: vault.nodes.map((n) => ({ id: n.id, type: n.type, title: n.title, subject: n.subject, summary: n.summary, prerequisites: n.prerequisites, rubric: n.rubric })),
      states, recentEvidence, activeMisconceptions, openAssignments,
      profile: String(profile.text || "").slice(0, PROFILE_LIMIT),
    },
  };
}

// 给模型的输出结构（结构化输出用；模型不支持时靠提示词约束 + 宽松解析）
const ID = { type: "string" };
const CITED = {
  type: "object",
  properties: { conceptId: ID, reason: { type: "string" }, evidenceIds: { type: "array", items: ID } },
  required: ["conceptId", "reason", "evidenceIds"], additionalProperties: false,
};
const DIAGNOSE_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    weakPoints: { type: "array", items: { ...CITED, properties: { ...CITED.properties, severity: { type: "string", enum: SEVERITIES } }, required: [...CITED.required, "severity"] } },
    misconceptions: { type: "array", items: { ...CITED, properties: { ...CITED.properties, status: { type: "string", enum: ["active", "resolved", "suspected"] } } } },
    reviewSequence: {
      type: "array",
      items: {
        type: "object",
        properties: { conceptId: ID, taskType: { type: "string", enum: TASK_TYPES }, title: { type: "string" }, prompt: { type: "string" }, successCriteria: { type: "string" }, why: { type: "string" } },
        required: ["conceptId", "taskType", "prompt"], additionalProperties: false,
      },
    },
  },
  required: ["summary", "weakPoints", "misconceptions", "reviewSequence"], additionalProperties: false,
};

// 一次引用是否站得住：每个 id 都要真实存在于整本账里、没有被判无效，并且属于本条所说的知识点。返回去重后的 id 列表，否则 null。
function traceableCitations(ids, conceptId, ledger) {
  if (!Array.isArray(ids)) return null;
  const out = [];
  for (const id of ids) {
    if (typeof id !== "string" || !id) return null;
    const item = ledger.get(id);
    if (!item || DEAD.has(item.status) || item.conceptId !== conceptId) return null;
    if (!out.includes(id)) out.push(id);
  }
  return out.length ? out : null;
}

// 证据在诊断结果里的形态：字段与地图页节点抽屉用的对齐（sourceRef / suggestion 供原样展示），status 原样
function citedView(e) {
  return {
    id: e.id, conceptId: e.conceptId, status: e.status, sourceType: e.sourceType, outcome: e.outcome, independence: e.independence,
    quote: String(e.quote || ""), createdAt: e.createdAt, sourceRef: e.sourceRef || {}, suggestion: e.suggestion || null,
    decidedBy: e.decidedBy || null, decidedAt: e.decidedAt || null, decisionNote: e.decisionNote || "",
  };
}
// 已确认 / 待确认各数各的：suggested 永远不并入 confirmed；一条已确认的都没有时标 onlyPending
function tally(entry) {
  entry.confirmedCount = entry.evidence.filter((e) => e.status === "confirmed").length;
  entry.suggestedCount = entry.evidence.filter((e) => e.status === "suggested").length;
  entry.onlyPending = entry.confirmedCount === 0;
  return entry;
}

/**
 * 步 3 · 校验（纯函数）。把模型（或回放）的诊断逐条核对账本：
 *   · 概念 id 必须是官方节点；薄弱点只能是知识点，误解判断只能是误解节点；
 *   · 每条引用的证据 id 都必须真实存在于整本账、没有被判无效，且属于本条所说的概念——否则整条剔除（计入 filtered）；
 *   · 误解是否仍在以掌握度规则为准（模型说了不算），不自行宣布解除；
 *   · 复习序列里的概念必须存在、任务语必须有；重复、超限或落不了地的条目计入 dropped。
 * 不改动任何输入，不产生任何副作用。
 * @param {object} raw 模型 / 回放给出的诊断
 * @param {{summary?: object, ledger: Map|Array, nodes?: Map|Array}} ctx 步 1 的汇总
 * @param {{lang?: "zh"|"en"}} opts 报错语言（只有「诊断不是一份结构化结果」这一种情况会抛错）
 */
export function verifyDiagnosis(raw, ctx = {}, { lang = "zh" } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw diagnoseFailure("failed", DIAGNOSE_ERR[lang].failed, { step: "verify", detail: new TypeError("diagnosis is not an object") });
  }
  const states = ctx.summary?.states || {};
  const nodes = ctx.nodes instanceof Map ? ctx.nodes : new Map([...(ctx.nodes || ctx.summary?.nodes || [])].map((n) => [n.id, n]));
  const ledger = ctx.ledger instanceof Map ? ctx.ledger : new Map([...(ctx.ledger || [])].map((e) => [e.id, e]));
  const out = { summary: text(raw.summary, 300), weakPoints: [], misconceptions: [], reviewSequence: [], filtered: 0, dropped: 0 };
  const seenWeak = new Set(), seenMis = new Set(), seenSeq = new Set();
  for (const w of listOf(raw.weakPoints)) {
    const conceptId = text(w?.conceptId, 120), node = nodes.get(conceptId), reason = text(w?.reason, 400);
    // 先验引用：引不到的算「无法溯源」（filtered）；引得到但重复或超限的算 dropped
    const ids = node && node.type !== "misconception" && reason && !isUnsafeText(reason) ? traceableCitations(w.evidenceIds, conceptId, ledger) : null;
    if (!ids) { out.filtered++; continue; }
    if (seenWeak.has(conceptId) || out.weakPoints.length >= WEAK_LIMIT) { out.dropped++; continue; }
    seenWeak.add(conceptId);
    out.weakPoints.push(tally({
      conceptId, title: node.title, severity: SEVERITIES.includes(w.severity) ? w.severity : "medium", reason,
      evidence: ids.map((id) => citedView(ledger.get(id))),
    }));
  }
  for (const m of listOf(raw.misconceptions)) {
    const conceptId = text(m?.conceptId, 120), node = nodes.get(conceptId), reason = text(m?.reason, 400);
    const ids = node && node.type === "misconception" && reason && !isUnsafeText(reason) ? traceableCitations(m.evidenceIds, conceptId, ledger) : null;
    if (!ids) { out.filtered++; continue; }
    if (seenMis.has(conceptId) || out.misconceptions.length >= MIS_LIMIT) { out.dropped++; continue; }
    seenMis.add(conceptId);
    const st = states[conceptId] || {};
    // 是否仍在只认掌握度规则：误解节点自己的 state 为 misconception 才是仍在；解除过的（secure 且有纠正记录）才是已解除；其余算待观察
    const status = st.state === "misconception" ? "active" : st.state === "secure" && (st.resolutionCount || 0) > 0 ? "resolved" : "suspected";
    out.misconceptions.push(tally({ conceptId, title: node.title, status, reason, evidence: ids.map((id) => citedView(ledger.get(id))) }));
  }
  for (const r of listOf(raw.reviewSequence)) {
    const conceptId = text(r?.conceptId, 120), node = nodes.get(conceptId), prompt = text(r?.prompt, 1000);
    if (!node || !prompt || isUnsafeText(prompt) || seenSeq.has(conceptId) || out.reviewSequence.length >= SEQ_LIMIT) { out.dropped++; continue; }
    seenSeq.add(conceptId);
    out.reviewSequence.push({
      conceptId, nodeTitle: node.title, taskType: TASK_TYPES.includes(r.taskType) ? r.taskType : "explain",
      title: text(r.title, 100) || node.title, prompt, successCriteria: text(r.successCriteria, 600), why: text(r.why, 200),
    });
  }
  return out;
}

/**
 * 步 4 · 产出：复习建议映射成现有任务包（lib/assignments.mjs 导入时认的形态），只生成、不落盘。
 * 任务 id 只由「知识点 + 任务类型」决定（校验已保证同一份建议里每个知识点至多一条）：同一份建议重复提交、
 * 或换个界面语言再提一次，现有导入接口都按「已存在」跳过，不会堆出重复任务；模型两次措辞不同也不受影响。
 * 不带时间字段：生成时刻由导入那一侧补上，所以同一份数据两次诊断给出的任务包完全相同。
 */
export function buildPlan(verified, ctx = {}, { lang = "zh" } = {}) {
  const official = new Set((ctx.nodes?.values ? [...ctx.nodes.values()] : ctx.summary?.nodes || []).map((n) => n.id));
  const creator = { role: "system", name: lang === "en" ? "AI deskmate" : "AI 同桌" };
  const assignments = verified.reviewSequence.map((r) => ({
    id: "diag_" + sha1(`${r.conceptId}|${r.taskType}`).slice(0, 16),
    title: r.title, createdBy: creator, conceptIds: [r.conceptId], taskType: r.taskType,
    prompt: r.prompt, successCriteria: r.successCriteria || "", dueAt: null, status: "assigned",
  }));
  const assignmentPack = assignments.length ? { schemaVersion: SCHEMA_ASSIGNMENT_PACK, assignments } : null;
  // 交给导入接口之前先过一遍同一道校验：保证「加入任务清单」拿到的一定是能落地的好包
  if (assignmentPack && !validateAssignmentPack(assignmentPack, official).ok) {
    throw diagnoseFailure("failed", DIAGNOSE_ERR[lang].failed, { step: "plan", detail: new Error("generated task pack failed validation") });
  }
  return { ...verified, assignmentPack };
}

// 真实模型调用：非流式，参照合上笔记本的反思（routes/ai.mjs 的 reflect）——同一个 buildRequest / extractJson，结构化输出 + 宽松解析。
// 按需再引入 ai-client（它会连带引入模型 SDK）：进程内单测只走注入的假模型或回放，不必加载 SDK。
async function callRealModel({ cfg, lang, summary, signal }) {
  if (!cfg) throw diagnoseFailure("noKey", ERR[lang].noKey, { status: 400 });
  const { buildRequest, extractJson } = await import("./ai-client.mjs");
  const { api, params } = buildRequest(cfg, {
    system: DIAGNOSE[lang], messages: [{ role: "user", content: JSON.stringify(summary) }],
    max_tokens: 4000, quick: true,
    format: { type: "json_schema", schema: DIAGNOSE_SCHEMA },
  });
  const msg = await api.create(params, { signal, maxRetries: 0 });
  if (msg.stop_reason === "refusal") throw new Error(ERR[lang].refusal);
  const out = extractJson(msg.content.filter((b) => b.type === "text").map((b) => b.text).join(""), lang);
  return out;
}

function toFailure(e, { lang, timedOut, clientGone, trace }) {
  if (e?.diagnose) { e.steps = [...trace]; e.stepCount = trace.length; if (!e.step) e.step = trace.at(-1) || null; return e; }
  const base = { step: trace.at(-1) || null, steps: trace, detail: e };
  if (timedOut) return diagnoseFailure("timeout", DIAGNOSE_ERR[lang].timeout, base);
  if (clientGone) return diagnoseFailure("aborted", DIAGNOSE_ERR[lang].failed, base);
  if (e?.status === 400 && e.message === ERR[lang].noKey) return diagnoseFailure("noKey", ERR[lang].noKey, { ...base, status: 400 });
  return diagnoseFailure("failed", DIAGNOSE_ERR[lang].failed, base);
}

/**
 * 跑一次学情诊断（显式状态机）。
 * @param {object} opts
 *   days / now / dataDir / vaultDir / learnerId  汇总口径（测试里用临时目录与固定时间）
 *   lang       "zh" | "en"，决定提示词与报错语言
 *   mock       演示态：不调模型，走 lib/mock.mjs 的回放
 *   callModel  注入的假模型（测试用）：({ summary, lang, signal }) => 诊断对象
 *   cfg / hasKey  真实调用用的服务商配置与「有没有 Key」；有证据、非演示、没注入假模型、又没有 Key → reason "noKey"（400）
 *   timeoutMs  整次请求的超时（默认 60 秒）；signal 外部取消信号（如下游连接断开）
 *   maxSteps   步数上限（默认且最高 5）
 * @returns {object} 成功：{ ok:true, empty, summary, weakPoints, misconceptions, reviewSequence, filtered, dropped, assignmentPack, steps, stepCount, demo }
 *   窗口内没有证据时 empty:true、不调模型（有没有 Key 都一样）。失败：抛出 diagnoseFailure（reason / status / steps / detail 齐全）。
 */
export async function runDiagnose(opts = {}) {
  const o = {
    ...resolveOpts(opts),
    lang: opts.lang === "en" ? "en" : "zh",
    days: clampDays(opts.days),
    timeoutMs: Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS,
    maxSteps: Number.isInteger(opts.maxSteps) && opts.maxSteps > 0 ? Math.min(opts.maxSteps, MAX_DIAGNOSE_STEPS) : MAX_DIAGNOSE_STEPS,
    mock: opts.mock === true,
    callModel: typeof opts.callModel === "function" ? opts.callModel : null,
    hasKey: opts.hasKey !== false,
    cfg: opts.cfg || null,
    now: opts.now ? new Date(opts.now) : new Date(),
    signal: opts.signal || null,
  };
  const trace = [];
  const controller = new AbortController();
  let timedOut = false, clientGone = false;
  // 「已取消」做成一个会拒绝的 promise：模型调用与它赛跑，哪怕模型不认取消信号也不会拖住整次请求
  const aborted = new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true }));
  aborted.catch(() => {});   // 没人在等它时也不能变成未处理的 rejection
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error("diagnose timeout")); }, o.timeoutMs);
  const onOuter = () => { clientGone = true; controller.abort(new Error("client closed")); };
  if (o.signal) { if (o.signal.aborted) onOuter(); else o.signal.addEventListener("abort", onOuter, { once: true }); }
  // 每一步先登记名字再执行；到了上限就停，返回结构化失败
  const at = async (name, fn) => {
    if (trace.length >= o.maxSteps) throw diagnoseFailure("stepLimit", DIAGNOSE_ERR[o.lang].stepLimit, { status: 500, step: name, steps: trace });
    trace.push(name);
    return fn();
  };
  try {
    const collected = await at("collect", () => collectSummary(o));
    const base = { windowDays: o.days, counts: collected.summary.counts, promptVersion: DIAGNOSE.version, demo: o.mock };
    // 窗口里一条证据都没有：没什么可诊断的，如实回空结果，不调模型（有没有 Key 都一样）
    if (!collected.summary.recentEvidence.length) {
      // 例外：窗口外还有没解除的误解时，把它带出来（只在这种情况多这一个字段，其余空结果与原来逐字节相同），
      // 前端据此说「先去今日复习处理这个误解」，而不是只说「最近 N 天还没有留下学习记录」
      const unresolved = collected.summary.activeMisconceptions.map((m) => ({ id: m.id, title: m.title, resolutionCount: m.resolutionCount }));
      return {
        ok: true, empty: true, reason: "noEvidence",
        ...(unresolved.length ? { unresolvedMisconceptions: unresolved } : {}),
        ...base, steps: [...trace], stepCount: trace.length,
      };
    }
    // 有证据但要不到诊断：非演示、没注入模型、又没有 Key —— 明确报错，不假装成功
    if (!o.callModel && !o.mock && !o.hasKey) throw diagnoseFailure("noKey", ERR[o.lang].noKey, { status: 400 });
    const raw = await at("diagnose", async () => {
      const call = o.callModel || (o.mock ? (async (args) => (await import("./mock.mjs")).mockDiagnose(args.summary, args.lang)) : (args) => callRealModel({ ...args, cfg: o.cfg }));
      const value = await Promise.race([Promise.resolve().then(() => call({ summary: collected.summary, lang: o.lang, signal: controller.signal })), aborted]);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("diagnosis output is not an object");
      return value;
    });
    const verified = await at("verify", () => verifyDiagnosis(raw, collected, { lang: o.lang }));
    const planned = await at("plan", () => buildPlan(verified, collected, { lang: o.lang }));
    return { ok: true, empty: false, ...base, ...planned, steps: [...trace], stepCount: trace.length };
  } catch (e) {
    throw toFailure(e, { lang: o.lang, timedOut, clientGone, trace });
  } finally {
    clearTimeout(timer);
    if (o.signal) o.signal.removeEventListener("abort", onOuter);
  }
}
