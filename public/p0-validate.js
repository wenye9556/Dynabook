// 浏览器/Node 共用的导入包校验（纯 JS，无 Node 依赖）。
// 报错文案走 i18n-p0 的 validate.*（中英各一份，跟随界面语言）：这些话会原样出现在教师端 / 地图页的提示里，
// 所以只说「第几个、哪一项不对」，不出现字段名与协议词（红线 11）。校验逻辑本身不依赖语言。
import { t, getLang } from "./i18n-p0.js";

export const PACKAGE_MAX_BYTES = 2 * 1024 * 1024;
export const SCHEMA_REPORT = "dynabook.learning-report.v1";
export const SCHEMA_ASSIGNMENT_PACK = "dynabook.assignment-pack.v1";
export const TASK_TYPES = ["explain", "compare", "experiment", "quiz"];
export const ASSIGNMENT_STATUSES = ["assigned", "completed"];
export const CREATOR_ROLES = ["teacher", "parent", "system", "self"];
export const NODE_TYPES = ["concept", "method", "misconception", "note"];
export const SUBJECTS = ["physics", "chemistry", "history", "cross"];
export const MASTERY_STATES = ["unseen", "insufficient", "emerging", "secure", "transfer", "misconception"];
// 与 lib/evidence.mjs 的 SOURCE_TYPES 是同一份清单（学习包里的证据要能原样导回），改一处要同步另一处。
// classroom_self：课堂里学生点了「把这次作答记下来」才入账的自评。
export const EVIDENCE_SOURCES = ["guide_step", "exposure", "reflection", "review_self", "classroom_self", "teacher_confirm"];
export const EVIDENCE_OUTCOMES = ["correct", "corrected", "partial", "incorrect", "observed", "triggered", "resolved"];
export const EVIDENCE_STATUSES = ["confirmed", "suggested", "rejected", "superseded"];
export const ID_RE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

// 只匹配真正的危险 HTML/脚本片段；不误伤普通英文（例如 “The force on each one = F”）。
const UNSAFE_RE = /<\s*\/?\s*(script|iframe|img|svg|object|embed|link|style|html|body|meta|form|input|button|video|audio|source)\b|javascript\s*:|data\s*:\s*text\/html|\b(?:onerror|onload|onclick|onmouseover|onmouseout|onmousedown|onmouseup|onmousemove|onfocus|onblur|onchange|oninput|onsubmit|onkeydown|onkeyup|onkeypress|ontouchstart|ontouchend|onanimationstart|ontransitionend|ontoggle|onscroll|onwheel|ondrag|ondrop|oncopy|onpaste|oncut|oncontextmenu|onpointerdown|onpointerup|onpointerover|onpointerenter|onpointerleave|onplay|onended|onresize|onselect|onreset|oninvalid|onmessage|onstorage|onhashchange|onpopstate|onbeforeprint|onafterprint)\s*=/i;

export function isUnsafeText(value) {
  return typeof value === "string" && (UNSAFE_RE.test(value) || value.includes("\0"));
}

export function byteLength(str) {
  try { return new TextEncoder().encode(String(str)).length; } catch { return String(str).length * 2; }
}

// label 是「第 1 个任务的标题」这样的人话，由调用方用 t() 拼好
export function safeText(value, min, max, label, errors, { optional = false } = {}) {
  if (value === undefined || value === null) {
    if (!optional) errors.push(t("validate.required", label));
    return "";
  }
  if (typeof value !== "string") { errors.push(t("validate.notText", label)); return ""; }
  const s = value.trim();
  if (s.length < min) errors.push(t("validate.required", label));
  if (s.length > max) errors.push(t("validate.tooLong", label, max));
  if (isUnsafeText(s)) errors.push(t("validate.unsafe", label));
  return s;
}

function isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function validDate(v) {
  return typeof v === "string" && !Number.isNaN(new Date(v).getTime());
}

export function validateAssignment(input, officialIds, errors, prefix = t("validate.taskAny")) {
  const official = officialIds instanceof Set ? officialIds : new Set(Array.isArray(officialIds) ? officialIds : Object.keys(officialIds || {}));
  if (!isObj(input)) { errors.push(t("validate.notObject", prefix)); return null; }
  const id = safeText(input.id, 1, 80, t("validate.assignmentId", prefix), errors);
  if (id && !/^[A-Za-z0-9_-]+$/.test(id)) errors.push(t("validate.idChars", t("validate.assignmentId", prefix)));
  const title = safeText(input.title, 1, 100, t("validate.assignmentTitle", prefix), errors);
  const createdByRaw = isObj(input.createdBy) ? input.createdBy : {};
  const role = CREATOR_ROLES.includes(createdByRaw.role) ? createdByRaw.role : "teacher";
  const name = safeText(createdByRaw.name, 0, 60, t("validate.creatorName", prefix), errors, { optional: true }) || (role === "teacher" ? "老师" : role === "parent" ? "家长" : role === "self" ? "我" : "系统");
  if (!Array.isArray(input.conceptIds) || input.conceptIds.length === 0) errors.push(t("validate.noConcepts", prefix));
  const conceptIds = [];
  let unknownSeen = false;   // 不再显示原始 id，同一个任务里未知的知识点只提示一次
  for (const cid of Array.isArray(input.conceptIds) ? input.conceptIds : []) {
    if (typeof cid !== "string" || !official.has(cid)) { if (!unknownSeen) { errors.push(t("validate.unknownConcept", prefix)); unknownSeen = true; } continue; }
    if (!conceptIds.includes(cid)) conceptIds.push(cid);
  }
  if (conceptIds.length > 8) errors.push(t("validate.tooManyConcepts", prefix, 8));
  const taskType = TASK_TYPES.includes(input.taskType) ? input.taskType : null;
  if (!taskType) errors.push(t("validate.badTaskType", prefix));
  const prompt = safeText(input.prompt, 1, 1000, t("validate.assignmentPrompt", prefix), errors);
  const successCriteria = safeText(input.successCriteria, 0, 600, t("validate.successCriteria", prefix), errors, { optional: true });
  let dueAt = null;
  if (input.dueAt !== undefined && input.dueAt !== null && input.dueAt !== "") {
    if (!validDate(input.dueAt)) errors.push(t("validate.badDue", prefix));
    else dueAt = new Date(input.dueAt).toISOString();
  }
  const status = input.status === undefined ? "assigned" : input.status;
  if (status !== "assigned") errors.push(t("validate.badStatus", prefix));
  if (errors.length) return null;
  return {
    id, title,
    createdBy: { role, name },
    conceptIds, taskType, prompt, successCriteria, dueAt,
    status: "assigned",
    createdAt: validDate(input.createdAt) ? new Date(input.createdAt).toISOString() : new Date().toISOString(),
    completedAt: null,
    resultEvidenceIds: [],
    sourceReportId: typeof input.sourceReportId === "string" ? input.sourceReportId.slice(0, 80) : null,
  };
}

export function validateAssignmentPack(pkg, officialIds) {
  const errors = [];
  if (!isObj(pkg)) return { ok: false, errors: [t("validate.notPack")], assignments: [] };
  if (pkg.schemaVersion !== SCHEMA_ASSIGNMENT_PACK) errors.push(t("validate.packVersion"));
  if (!Array.isArray(pkg.assignments) || pkg.assignments.length === 0) errors.push(t("validate.noTasks"));
  if (Array.isArray(pkg.assignments) && pkg.assignments.length > 20) errors.push(t("validate.tooManyTasks", 20));
  const assignments = [];
  const seen = new Set();
  for (const [i, raw] of (Array.isArray(pkg.assignments) ? pkg.assignments : []).entries()) {
    const local = [];
    const a = validateAssignment(raw, officialIds, local, t("validate.task", i + 1));
    if (a) {
      if (seen.has(a.id)) local.push(t("validate.duplicateTask", i + 1));
      seen.add(a.id);
    }
    if (local.length) errors.push(...local);
    else if (a) assignments.push(a);
  }
  return { ok: errors.length === 0, errors, assignments: errors.length ? [] : assignments, exportedAt: validDate(pkg.exportedAt) ? pkg.exportedAt : null, teacherName: typeof pkg.teacherName === "string" ? pkg.teacherName.slice(0, 60) : "" };
}

// 节点的英文字段（title_en / summary_en / stage_en / rubric_en / body_en / linkRefs_en，与服务端 lib/service.mjs 的放行清单同一份）是可选的：
// 有且类型对，就放行，追加在既有字段之后；没有就不补——修复前导出的旧学习包照样能导入，界面回落中文。
// 英文字段的长度上限：同一句中文译成英文，字符数往往是中文的两倍以上（知识库里中文标题最长 14 个汉字、英文标题最长 67 个字符，
// 所以在原先照抄中文的上限上放宽一倍（EN_TEXT_WIDTH）——学段 20 → 40、标题 100 → 200、摘要 400 → 800、完成标准逐条 400 → 800
//（档位 30 → 60）、英文正文 5000 → 10000、链接文字 120 → 240；条数上限不变。只放宽英文：中文字段与所有既有校验的上限一个不动。
//（原先英文学段被截到 20 个字符，「Junior and senior high」这样的英文学段进包后成了半截词。）
const EN_TEXT_WIDTH = 2;

function englishNodeFields(n) {
  const out = {};
  // 顺序与服务端一致：title_en / summary_en / stage_en / rubric_en / body_en / linkRefs_en
  for (const k of ["title_en", "summary_en", "stage_en"]) {
    if (typeof n[k] === "string" && n[k]) out[k] = n[k].slice(0, (k === "stage_en" ? 20 : k === "title_en" ? 100 : 400) * EN_TEXT_WIDTH);
  }
  if (Array.isArray(n.rubric_en) && n.rubric_en.length) {
    out.rubric_en = n.rubric_en.filter((r) => isObj(r) && typeof r.criterion === "string").slice(0, 12)
      .map((r) => ({ level: typeof r.level === "string" ? r.level.slice(0, 30 * EN_TEXT_WIDTH) : "", criterion: r.criterion.slice(0, 400 * EN_TEXT_WIDTH) }));
  }
  if (typeof n.body_en === "string" && n.body_en) out.body_en = n.body_en.slice(0, 5000 * EN_TEXT_WIDTH);
  if (Array.isArray(n.linkRefs_en) && n.linkRefs_en.length) {
    const clip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, v.slice(0, 120 * EN_TEXT_WIDTH)]));
    out.linkRefs_en = n.linkRefs_en.filter((l) => isObj(l) && typeof l.target === "string").slice(0, 40).map(clip);
  }
  return out;
}

export function validateReportPackage(pkg) {
  const errors = [];
  if (!isObj(pkg)) return { ok: false, errors: [t("validate.notReport")], report: null };
  // 先认文件形状，再谈版本：版本对不上、又没有学习包该有的东西（任务包、随手选的 JSON…），直接说「这不是学习包」，
  // 免得老师去找「更新」；看着像学习包、只是版本不同的，照旧提示版本。
  const looksLikeReport = isObj(pkg.learner) || isObj(pkg.graph) || isObj(pkg.mastery) || isObj(pkg.parentSummary)
    || typeof pkg.reportId === "string" || Array.isArray(pkg.evidence) || Array.isArray(pkg.personalNotes);
  if (pkg.schemaVersion !== SCHEMA_REPORT && !looksLikeReport) return { ok: false, errors: [t("validate.notReport")], report: null };
  if (pkg.schemaVersion !== SCHEMA_REPORT) errors.push(t("validate.reportVersion"));
  if (!validDate(pkg.exportedAt)) errors.push(t("validate.badExportedAt"));
  const reportId = safeText(pkg.reportId, 1, 80, t("validate.reportId"), errors);
  const learnerRaw = isObj(pkg.learner) ? pkg.learner : {};
  const learner = {
    id: safeText(learnerRaw.id, 1, 60, t("validate.learnerId"), errors),
    // 名字可以没有（没写名字的学习包由界面显示「本地学习者」）
    name: safeText(learnerRaw.name, 0, 60, t("validate.learnerName"), errors, { optional: true }),
  };
  const graphRaw = isObj(pkg.graph) ? pkg.graph : {};
  const nodesRaw = Array.isArray(graphRaw.nodes) ? graphRaw.nodes : [];
  if (!Array.isArray(graphRaw.nodes)) errors.push(t("validate.mapNotList"));
  if (nodesRaw.length === 0) errors.push(t("validate.mapEmpty"));
  if (nodesRaw.length > 300) errors.push(t("validate.mapTooBig", 300));
  const nodes = [];
  const nodeIds = new Set();
  for (const [i, n] of nodesRaw.entries()) {
    const node = t("validate.node", i + 1);
    if (!isObj(n)) { errors.push(t("validate.notObject", node)); continue; }
    const nodeId = t("validate.nodeId", node);
    const id = safeText(n.id, 1, 80, nodeId, errors);
    if (id && !ID_RE.test(id) && !id.startsWith("note:")) errors.push(t("validate.idFormat", nodeId));
    if (id && nodeIds.has(id)) errors.push(t("validate.nodeDuplicate", node));
    nodeIds.add(id);
    const type = NODE_TYPES.includes(n.type) ? n.type : null;
    if (!type) errors.push(t("validate.nodeType", node));
    const subject = SUBJECTS.includes(n.subject) ? n.subject : null;
    if (!subject) errors.push(t("validate.nodeSubject", node));
    const title = safeText(n.title, 1, 100, t("validate.nodeTitle", node), errors);
    const summary = safeText(n.summary, 0, 400, t("validate.nodeSummary", node), errors, { optional: true });
    nodes.push({
      id, type, subject, title, summary, stage: typeof n.stage === "string" ? n.stage.slice(0, 20) : "", layer: n.layer === "personal" ? "personal" : "official",
      ...englishNodeFields(n),
    });
  }
  const edgesRaw = Array.isArray(graphRaw.edges) ? graphRaw.edges : [];
  if (edgesRaw.length > 1500) errors.push(t("validate.tooManyEdges"));
  const edges = [];
  for (const [i, e] of edgesRaw.entries()) {
    if (!isObj(e) || typeof e.from !== "string" || typeof e.to !== "string" || typeof e.type !== "string") { errors.push(t("validate.edgeBad", i + 1)); continue; }
    if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) { errors.push(t("validate.edgeDangling", i + 1)); continue; }
    edges.push({ from: e.from, to: e.to, type: e.type.slice(0, 30), relation: typeof e.relation === "string" ? e.relation.slice(0, 30) : undefined });
  }
  const masteryRaw = isObj(pkg.mastery) ? pkg.mastery : {};
  const statesRaw = isObj(masteryRaw.states) ? masteryRaw.states : {};
  const states = {};
  let stateNoNodeSeen = false, stateBadSeen = false;   // 同上：不逐个列出 id，各只提示一次
  for (const [nid, st] of Object.entries(statesRaw)) {
    if (!nodeIds.has(nid)) { if (!stateNoNodeSeen) { errors.push(t("validate.stateNoNode")); stateNoNodeSeen = true; } continue; }
    if (!isObj(st) || !MASTERY_STATES.includes(st.state)) { if (!stateBadSeen) { errors.push(t("validate.stateBad")); stateBadSeen = true; } continue; }
    const num = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
    states[nid] = {
      nodeId: nid, state: st.state, label: typeof st.label === "string" ? st.label.slice(0, 30) : st.state,
      score: num(st.score), confidence: num(st.confidence),
      evidenceCount: Number.isFinite(st.evidenceCount) ? Math.max(0, Math.min(9999, st.evidenceCount)) : 0,
      pendingCount: Number.isFinite(st.pendingCount) ? Math.max(0, Math.min(9999, st.pendingCount)) : 0,
      activeMisconceptionIds: Array.isArray(st.activeMisconceptionIds) ? st.activeMisconceptionIds.filter((x) => nodeIds.has(x)).slice(0, 10) : [],
      resolutionCount: Number.isFinite(st.resolutionCount) ? Math.max(0, st.resolutionCount) : 0,
      resolvedBy: ["teacher", "spaced_review"].includes(st.resolvedBy) ? st.resolvedBy : null,
      dueAt: validDate(st.dueAt) ? st.dueAt : null,
      lastEvidenceAt: validDate(st.lastEvidenceAt) ? st.lastEvidenceAt : null,
    };
  }
  const evRaw = Array.isArray(pkg.evidence) ? pkg.evidence : [];
  if (evRaw.length > 5000) errors.push(t("validate.tooManyEvidence"));
  const evidence = [];
  for (const [i, e] of evRaw.entries()) {
    const ev = t("validate.evidence", i + 1);
    if (!isObj(e)) { errors.push(t("validate.notObject", ev)); continue; }
    if (typeof e.id !== "string" || !e.id) { errors.push(t("validate.evidenceNoId", ev)); continue; }
    if (!nodeIds.has(e.conceptId)) { errors.push(t("validate.evidenceNoNode", ev)); continue; }
    if (!EVIDENCE_SOURCES.includes(e.sourceType) || !EVIDENCE_OUTCOMES.includes(e.outcome) || !EVIDENCE_STATUSES.includes(e.status)) { errors.push(t("validate.evidenceEnum", ev)); continue; }
    const quote = safeText(e.quote, 0, 4000, t("validate.evidenceQuote", ev), errors, { optional: true });
    evidence.push({
      id: e.id.slice(0, 80), conceptId: e.conceptId, sourceType: e.sourceType, outcome: e.outcome, status: e.status,
      independence: typeof e.independence === "string" ? e.independence.slice(0, 30) : "",
      quote, createdAt: validDate(e.createdAt) ? e.createdAt : new Date(0).toISOString(),
      sourceRef: isObj(e.sourceRef) ? {
        guide: typeof e.sourceRef.guide === "string" ? e.sourceRef.guide.slice(0, 30) : undefined, step: typeof e.sourceRef.step === "string" || typeof e.sourceRef.step === "number" ? e.sourceRef.step : undefined, assignmentId: typeof e.sourceRef.assignmentId === "string" ? e.sourceRef.assignmentId.slice(0, 80) : undefined,
        // 学生自己选的档位（复习 / 课堂自评）：教师页、报告页据此如实显示「选了哪一档、实际记成哪一档」；只认三个档位，没有就不补
        ...(["explain", "getting_there", "not_yet"].includes(e.sourceRef.selfRating) ? { selfRating: e.sourceRef.selfRating } : {}),
      } : {},
      suggestion: isObj(e.suggestion) && typeof e.suggestion.text === "string" ? { text: safeText(e.suggestion.text, 0, 500, t("validate.evidenceSuggestion", ev), errors, { optional: true }) } : undefined,
    });
  }
  const notesRaw = Array.isArray(pkg.personalNotes) ? pkg.personalNotes : [];
  const personalNotes = [];
  for (const [i, n] of notesRaw.entries()) {
    const note = t("validate.note", i + 1);
    if (!isObj(n)) { errors.push(t("validate.notObject", note)); continue; }
    personalNotes.push({
      id: safeText(n.id, 1, 80, t("validate.noteId", note), errors),
      title: safeText(n.title, 1, 100, t("validate.noteTitle", note), errors),
      subject: SUBJECTS.includes(n.subject) ? n.subject : "cross",
      content: safeText(n.content, 0, 5000, t("validate.noteContent", note), errors, { optional: true }),
      links: Array.isArray(n.links) ? n.links.filter((x) => nodeIds.has(x)).slice(0, 10) : [],
    });
  }
  const assignments = [];
  const officialIds = new Set([...nodeIds].filter((id) => !id.startsWith("note:")));
  for (const [i, a] of (Array.isArray(pkg.assignments) ? pkg.assignments : []).entries()) {
    const local = [];
    const raw = isObj(a) ? { ...a, status: "assigned" } : a;
    const norm = validateAssignment(raw, officialIds, local, t("validate.task", i + 1));
    if (local.length) errors.push(...local);
    else if (norm) assignments.push({ ...norm, status: a.status === "completed" ? "completed" : "assigned", completedAt: validDate(a.completedAt) ? a.completedAt : null });
  }
  const psRaw = isObj(pkg.parentSummary) ? pkg.parentSummary : {};
  const strList = (v, max) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").map((x) => x.slice(0, max)).slice(0, 8) : []);
  const parentSummary = {
    headline: typeof psRaw.headline === "string" ? psRaw.headline.slice(0, 200) : "",
    strengths: strList(psRaw.strengths, 200),
    focus: strList(psRaw.focus, 200),
    starters: strList(psRaw.starters, 240),
    independence: typeof psRaw.independence === "string" ? psRaw.independence.slice(0, 300) : "",
    // 英文那一份（*En）是可选的：有就按同样的类型与长度上限放行，没有就不补（旧学习包照样能导入）
    ...(typeof psRaw.headlineEn === "string" ? { headlineEn: psRaw.headlineEn.slice(0, 200) } : {}),
    ...(Array.isArray(psRaw.strengthsEn) ? { strengthsEn: strList(psRaw.strengthsEn, 200) } : {}),
    ...(Array.isArray(psRaw.focusEn) ? { focusEn: strList(psRaw.focusEn, 200) } : {}),
    ...(Array.isArray(psRaw.startersEn) ? { startersEn: strList(psRaw.startersEn, 240) } : {}),
    ...(typeof psRaw.independenceEn === "string" ? { independenceEn: psRaw.independenceEn.slice(0, 300) } : {}),
  };
  if (errors.length) return { ok: false, errors, report: null };
  return {
    ok: true, errors: [],
    report: {
      schemaVersion: SCHEMA_REPORT, exportedAt: new Date(pkg.exportedAt).toISOString(), reportId,
      learner, graph: { nodes, edges }, mastery: { states }, evidence, assignments, personalNotes, parentSummary,
    },
  };
}

// ---------------- 学习包在界面上的两个显示口径（教师页 / 报告页共用，纯函数便于测试） ----------------
const SUMMARY_LISTS = ["strengths", "focus", "starters"];

// 家长摘要的某个字段：英文界面优先取学习包里的英文那一份（*En），旧包没有（或为空）就回落中文。
export function summaryField(parentSummary, field, lang = getLang()) {
  const ps = isObj(parentSummary) ? parentSummary : {};
  const isList = SUMMARY_LISTS.includes(field);
  const base = ps[field];
  if (lang === "en") {
    const en = ps[field + "En"];
    if (isList ? Array.isArray(en) && en.length > 0 : typeof en === "string" && en.trim().length > 0) return en;
  }
  if (isList) return Array.isArray(base) ? base : [];
  return typeof base === "string" ? base : "";
}

// 修复前的学习包里写死的旧缺省名：显示时同样换成当前界面的「本地学习者」
const LEGACY_LOCAL_NAME = "本地学习者";

// 学习者名：没有名字时显示当前界面的「本地学习者」；学生自己的名字原样显示。
export function learnerDisplayName(name) {
  const s = typeof name === "string" ? name.trim() : "";
  return s && s !== LEGACY_LOCAL_NAME ? s : t("learner.local");
}

// 一个已完成任务对应的学生自评档位：学习包里不带自评的原值，按那次复习记录的结果反推
// （还不稳 / 有点思路 / 能讲清楚）。学习包里没有那次记录（修复前导出的旧包）时返回 null——这时只能说「已完成」，不替学生猜结果。
const SELF_RATING_BY_OUTCOME = { incorrect: "not_yet", partial: "getting_there", correct: "explain", resolved: "explain" };

export function completedSelfRating(evidence, assignmentId) {
  const rows = (Array.isArray(evidence) ? evidence : [])
    .filter((e) => e && e.sourceType === "review_self" && e.sourceRef?.assignmentId === assignmentId && SELF_RATING_BY_OUTCOME[e.outcome])
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return rows.length ? SELF_RATING_BY_OUTCOME[rows[0].outcome] : null;
}
