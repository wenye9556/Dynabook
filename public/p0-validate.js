// 浏览器/Node 共用的导入包校验（纯 JS，无 Node 依赖）。
export const PACKAGE_MAX_BYTES = 2 * 1024 * 1024;
export const SCHEMA_REPORT = "dynabook.learning-report.v1";
export const SCHEMA_ASSIGNMENT_PACK = "dynabook.assignment-pack.v1";
export const TASK_TYPES = ["explain", "compare", "experiment", "quiz"];
export const ASSIGNMENT_STATUSES = ["assigned", "completed"];
export const CREATOR_ROLES = ["teacher", "parent", "system", "self"];
export const NODE_TYPES = ["concept", "method", "misconception", "note"];
export const SUBJECTS = ["physics", "chemistry", "history", "cross"];
export const MASTERY_STATES = ["unseen", "insufficient", "emerging", "secure", "transfer", "misconception"];
export const EVIDENCE_SOURCES = ["guide_step", "exposure", "reflection", "review_self", "teacher_confirm"];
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

export function safeText(value, min, max, label, errors, { optional = false } = {}) {
  if (value === undefined || value === null) {
    if (!optional) errors.push(`${label} 不能为空`);
    return "";
  }
  if (typeof value !== "string") { errors.push(`${label} 必须是字符串`); return ""; }
  const s = value.trim();
  if (s.length < min) errors.push(`${label} 不能为空`);
  if (s.length > max) errors.push(`${label} 过长（最多 ${max} 字）`);
  if (isUnsafeText(s)) errors.push(`${label} 包含不允许的 HTML/脚本片段`);
  return s;
}

function isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function validDate(v) {
  return typeof v === "string" && !Number.isNaN(new Date(v).getTime());
}

export function validateAssignment(input, officialIds, errors, prefix = "任务") {
  const official = officialIds instanceof Set ? officialIds : new Set(Array.isArray(officialIds) ? officialIds : Object.keys(officialIds || {}));
  if (!isObj(input)) { errors.push(`${prefix} 必须是对象`); return null; }
  const id = safeText(input.id, 1, 80, `${prefix}.id`, errors);
  if (id && !/^[A-Za-z0-9_-]+$/.test(id)) errors.push(`${prefix}.id 只能包含字母、数字、下划线和连字符`);
  const title = safeText(input.title, 1, 100, `${prefix}.title`, errors);
  const createdByRaw = isObj(input.createdBy) ? input.createdBy : {};
  const role = CREATOR_ROLES.includes(createdByRaw.role) ? createdByRaw.role : "teacher";
  const name = safeText(createdByRaw.name, 0, 60, `${prefix}.createdBy.name`, errors, { optional: true }) || (role === "teacher" ? "老师" : role === "parent" ? "家长" : role === "self" ? "我" : "系统");
  if (!Array.isArray(input.conceptIds) || input.conceptIds.length === 0) errors.push(`${prefix}.conceptIds 不能为空`);
  const conceptIds = [];
  for (const cid of Array.isArray(input.conceptIds) ? input.conceptIds : []) {
    if (typeof cid !== "string" || !official.has(cid)) { errors.push(`${prefix}.conceptIds 包含不存在的节点：${String(cid).slice(0, 60)}`); continue; }
    if (!conceptIds.includes(cid)) conceptIds.push(cid);
  }
  if (conceptIds.length > 8) errors.push(`${prefix}.conceptIds 最多 8 个节点`);
  const taskType = TASK_TYPES.includes(input.taskType) ? input.taskType : null;
  if (!taskType) errors.push(`${prefix}.taskType 必须是 explain/compare/experiment/quiz`);
  const prompt = safeText(input.prompt, 1, 1000, `${prefix}.prompt`, errors);
  const successCriteria = safeText(input.successCriteria, 0, 600, `${prefix}.successCriteria`, errors, { optional: true });
  let dueAt = null;
  if (input.dueAt !== undefined && input.dueAt !== null && input.dueAt !== "") {
    if (!validDate(input.dueAt)) errors.push(`${prefix}.dueAt 不是合法日期`);
    else dueAt = new Date(input.dueAt).toISOString();
  }
  const status = input.status === undefined ? "assigned" : input.status;
  if (status !== "assigned") errors.push(`${prefix}.status 导入时只能是 assigned`);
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
  if (!isObj(pkg)) return { ok: false, errors: ["任务包必须是 JSON 对象"], assignments: [] };
  if (pkg.schemaVersion !== SCHEMA_ASSIGNMENT_PACK) errors.push(`schemaVersion 必须是 ${SCHEMA_ASSIGNMENT_PACK}`);
  if (!Array.isArray(pkg.assignments) || pkg.assignments.length === 0) errors.push("assignments 不能为空");
  if (Array.isArray(pkg.assignments) && pkg.assignments.length > 20) errors.push("一次最多导入 20 个任务");
  const assignments = [];
  const seen = new Set();
  for (const [i, raw] of (Array.isArray(pkg.assignments) ? pkg.assignments : []).entries()) {
    const local = [];
    const a = validateAssignment(raw, officialIds, local, `assignments[${i}]`);
    if (a) {
      if (seen.has(a.id)) local.push(`assignments[${i}].id 重复：${a.id}`);
      seen.add(a.id);
    }
    if (local.length) errors.push(...local);
    else if (a) assignments.push(a);
  }
  return { ok: errors.length === 0, errors, assignments: errors.length ? [] : assignments, exportedAt: validDate(pkg.exportedAt) ? pkg.exportedAt : null, teacherName: typeof pkg.teacherName === "string" ? pkg.teacherName.slice(0, 60) : "" };
}

export function validateReportPackage(pkg) {
  const errors = [];
  if (!isObj(pkg)) return { ok: false, errors: ["学习包必须是 JSON 对象"], report: null };
  if (pkg.schemaVersion !== SCHEMA_REPORT) errors.push(`schemaVersion 必须是 ${SCHEMA_REPORT}`);
  if (!validDate(pkg.exportedAt)) errors.push("exportedAt 不是合法时间");
  const reportId = safeText(pkg.reportId, 1, 80, "reportId", errors);
  const learnerRaw = isObj(pkg.learner) ? pkg.learner : {};
  const learner = {
    id: safeText(learnerRaw.id, 1, 60, "learner.id", errors),
    name: safeText(learnerRaw.name, 1, 60, "learner.name", errors),
  };
  const graphRaw = isObj(pkg.graph) ? pkg.graph : {};
  const nodesRaw = Array.isArray(graphRaw.nodes) ? graphRaw.nodes : [];
  if (!Array.isArray(graphRaw.nodes)) errors.push("graph.nodes 必须是数组");
  if (nodesRaw.length === 0) errors.push("graph.nodes 不能为空");
  if (nodesRaw.length > 300) errors.push("graph.nodes 过多");
  const nodes = [];
  const nodeIds = new Set();
  for (const [i, n] of nodesRaw.entries()) {
    if (!isObj(n)) { errors.push(`graph.nodes[${i}] 必须是对象`); continue; }
    const id = safeText(n.id, 1, 80, `graph.nodes[${i}].id`, errors);
    if (id && !ID_RE.test(id) && !id.startsWith("note:")) errors.push(`graph.nodes[${i}].id 格式不合法`);
    if (id && nodeIds.has(id)) errors.push(`graph.nodes[${i}].id 重复：${id}`);
    nodeIds.add(id);
    const type = NODE_TYPES.includes(n.type) ? n.type : null;
    if (!type) errors.push(`graph.nodes[${i}].type 不合法`);
    const subject = SUBJECTS.includes(n.subject) ? n.subject : null;
    if (!subject) errors.push(`graph.nodes[${i}].subject 不合法`);
    const title = safeText(n.title, 1, 100, `graph.nodes[${i}].title`, errors);
    const summary = safeText(n.summary, 0, 400, `graph.nodes[${i}].summary`, errors, { optional: true });
    nodes.push({ id, type, subject, title, summary, stage: typeof n.stage === "string" ? n.stage.slice(0, 20) : "", layer: n.layer === "personal" ? "personal" : "official" });
  }
  const edgesRaw = Array.isArray(graphRaw.edges) ? graphRaw.edges : [];
  if (edgesRaw.length > 1500) errors.push("graph.edges 过多");
  const edges = [];
  for (const [i, e] of edgesRaw.entries()) {
    if (!isObj(e) || typeof e.from !== "string" || typeof e.to !== "string" || typeof e.type !== "string") { errors.push(`graph.edges[${i}] 不合法`); continue; }
    if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) { errors.push(`graph.edges[${i}] 引用了不存在的节点`); continue; }
    edges.push({ from: e.from, to: e.to, type: e.type.slice(0, 30), relation: typeof e.relation === "string" ? e.relation.slice(0, 30) : undefined });
  }
  const masteryRaw = isObj(pkg.mastery) ? pkg.mastery : {};
  const statesRaw = isObj(masteryRaw.states) ? masteryRaw.states : {};
  const states = {};
  for (const [nid, st] of Object.entries(statesRaw)) {
    if (!nodeIds.has(nid)) { errors.push(`mastery.states 引用了不存在的节点：${nid}`); continue; }
    if (!isObj(st) || !MASTERY_STATES.includes(st.state)) { errors.push(`mastery.states[${nid}] 不合法`); continue; }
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
  if (evRaw.length > 5000) errors.push("evidence 过多");
  const evidence = [];
  for (const [i, e] of evRaw.entries()) {
    if (!isObj(e)) { errors.push(`evidence[${i}] 必须是对象`); continue; }
    if (typeof e.id !== "string" || !e.id) { errors.push(`evidence[${i}].id 不合法`); continue; }
    if (!nodeIds.has(e.conceptId)) { errors.push(`evidence[${i}] 引用了不存在的节点`); continue; }
    if (!EVIDENCE_SOURCES.includes(e.sourceType) || !EVIDENCE_OUTCOMES.includes(e.outcome) || !EVIDENCE_STATUSES.includes(e.status)) { errors.push(`evidence[${i}] 枚举不合法`); continue; }
    const quote = safeText(e.quote, 0, 4000, `evidence[${i}].quote`, errors, { optional: true });
    evidence.push({
      id: e.id.slice(0, 80), conceptId: e.conceptId, sourceType: e.sourceType, outcome: e.outcome, status: e.status,
      independence: typeof e.independence === "string" ? e.independence.slice(0, 30) : "",
      quote, createdAt: validDate(e.createdAt) ? e.createdAt : new Date(0).toISOString(),
      sourceRef: isObj(e.sourceRef) ? { guide: typeof e.sourceRef.guide === "string" ? e.sourceRef.guide.slice(0, 30) : undefined, step: typeof e.sourceRef.step === "string" || typeof e.sourceRef.step === "number" ? e.sourceRef.step : undefined, assignmentId: typeof e.sourceRef.assignmentId === "string" ? e.sourceRef.assignmentId.slice(0, 80) : undefined } : {},
      suggestion: isObj(e.suggestion) && typeof e.suggestion.text === "string" ? { text: safeText(e.suggestion.text, 0, 500, `evidence[${i}].suggestion.text`, errors, { optional: true }) } : undefined,
    });
  }
  const notesRaw = Array.isArray(pkg.personalNotes) ? pkg.personalNotes : [];
  const personalNotes = [];
  for (const [i, n] of notesRaw.entries()) {
    if (!isObj(n)) { errors.push(`personalNotes[${i}] 不合法`); continue; }
    personalNotes.push({
      id: safeText(n.id, 1, 80, `personalNotes[${i}].id`, errors),
      title: safeText(n.title, 1, 100, `personalNotes[${i}].title`, errors),
      subject: SUBJECTS.includes(n.subject) ? n.subject : "cross",
      content: safeText(n.content, 0, 5000, `personalNotes[${i}].content`, errors, { optional: true }),
      links: Array.isArray(n.links) ? n.links.filter((x) => nodeIds.has(x)).slice(0, 10) : [],
    });
  }
  const assignments = [];
  const officialIds = new Set([...nodeIds].filter((id) => !id.startsWith("note:")));
  for (const [i, a] of (Array.isArray(pkg.assignments) ? pkg.assignments : []).entries()) {
    const local = [];
    const raw = isObj(a) ? { ...a, status: "assigned" } : a;
    const norm = validateAssignment(raw, officialIds, local, `assignments[${i}]`);
    if (local.length) errors.push(...local);
    else if (norm) assignments.push({ ...norm, status: a.status === "completed" ? "completed" : "assigned", completedAt: validDate(a.completedAt) ? a.completedAt : null });
  }
  const psRaw = isObj(pkg.parentSummary) ? pkg.parentSummary : {};
  const parentSummary = {
    headline: typeof psRaw.headline === "string" ? psRaw.headline.slice(0, 200) : "",
    strengths: Array.isArray(psRaw.strengths) ? psRaw.strengths.filter((x) => typeof x === "string").map((x) => x.slice(0, 200)).slice(0, 8) : [],
    focus: Array.isArray(psRaw.focus) ? psRaw.focus.filter((x) => typeof x === "string").map((x) => x.slice(0, 200)).slice(0, 8) : [],
    starters: Array.isArray(psRaw.starters) ? psRaw.starters.filter((x) => typeof x === "string").map((x) => x.slice(0, 240)).slice(0, 8) : [],
    independence: typeof psRaw.independence === "string" ? psRaw.independence.slice(0, 300) : "",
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
