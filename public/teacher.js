import { renderGraph } from "./graph-view.js";
import {
  h, api, fmtDate, downloadJson, readFileJson, toast, randomId, errMsg, codeMessage, loadFailedBox,
  STATE_LABELS, OUTCOME_LABELS, SUBJECT_LABELS, TYPE_LABELS, TASK_LABELS,
  stateChip, sourceText, outcomeText, stateText, initEink, scorePercent, nodeInView, openDialog, closeDialog,
} from "./p0-ui.js";
import {
  validateReportPackage, validateAssignmentPack, PACKAGE_MAX_BYTES, SCHEMA_ASSIGNMENT_PACK, summaryField, learnerDisplayName, completedSelfRating,
} from "./p0-validate.js";
import { t, resolveLangFromConfig, applyI18n, switchLang } from "./i18n-p0.js";

const $ = (id) => document.getElementById(id);
const eink = initEink();
const phoneMq = window.matchMedia("(max-width: 768px)");

let role = "teacher";
let report = null;
let tab = "analysis";
let selectedNodeId = null;
let assignSelected = new Set();
let draftAssignments = [];
let proposals = [];
let proposalCache = null;
let proposalsLoaded = false;
// 当前学习包是不是从这台电脑载入的（「载入本机学习包」）。文件导入的不是——那是别的设备导出的。
let reportFromLocal = false;
// 确认框要确认的那个误解（点「确认已纠正」时记下）
let confirmFixedNodeId = null;

const stateOf = (id) => report?.mastery?.states?.[id] || { state: "unseen", score: 0, confidence: 0, evidenceCount: 0, pendingCount: 0 };
const nodeOf = (id) => report?.graph?.nodes?.find((n) => n.id === id) || null;
const officialIds = () => new Set((report?.graph?.nodes || []).map((n) => n.id));
const independenceKey = (v) => ({ after_feedback: "independence.after_feedback", independent: "independence.independent", self_report: "independence.self_report" }[v] || null);

// ---------------- 导入与报告 ----------------
function showImport() {
  $("importView").classList.remove("hidden");
  $("reportView").classList.add("hidden");
}

function showReport() {
  $("importView").classList.add("hidden");
  $("reportView").classList.remove("hidden");
  $("reportLearner").textContent = learnerDisplayName(report.learner.name);
  $("reportMeta").textContent = t("report.exported", fmtDate(report.exportedAt, true));
  $("reportHeadline").textContent = parentLists().headline;
  renderStats();
  renderParent();
  renderAssign();
  updateRoleUI();
  if (role === "parent") setTab("parent");
  else if (phoneMq.matches) setTab("summary");
  else setTab(tab === "parent" || tab === "summary" ? "analysis" : tab);
}

function renderStats() {
  const nodes = report.graph.nodes;
  const states = report.mastery.states;
  const concepts = nodes.filter((n) => n.type === "concept");
  const explored = concepts.filter((n) => {
    const s = states[n.id];
    return s && (s.state !== "unseen" || s.evidenceCount > 0 || s.pendingCount > 0);
  }).length;
  const mastered = concepts.filter((n) => ["secure", "transfer"].includes(states[n.id]?.state)).length;
  const needsRepair = concepts.filter((n) => states[n.id]?.state === "misconception").length;
  const pending = Object.values(states).reduce((a, s) => a + (s.pendingCount || 0), 0);
  const tasks = report.assignments || [];
  const done = tasks.filter((a) => a.status === "completed").length;
  const cards = [
    { num: `${explored}/${concepts.length}`, label: t("stat.explored"), hint: t("stat.exploredHint"), cls: "" },
    { num: mastered, label: t("stat.mastered"), hint: t("stat.masteredHint"), cls: "good" },
    { num: needsRepair, label: t("stat.needsRepair"), hint: t("stat.needsRepairHint"), cls: needsRepair ? "alert" : "" },
    { num: pending, label: t("stat.pending"), hint: tasks.length ? t("report.taskDone", done, tasks.length) : t("report.pendingHint"), cls: pending ? "pending" : "" },
  ];
  $("teacherStats").replaceChildren(...cards.map((x) => h("div", { class: `teacher-stat ${x.cls}` },
    h("div", { class: "num" }, String(x.num)),
    h("div", { class: "label" }, x.label),
    h("div", { class: "hint" }, x.hint),
  )));
}

// ---------------- 角色 / 标签页 ----------------
function updateRoleUI() {
  document.querySelectorAll("#roleSwitch button").forEach((b) => b.classList.toggle("active", b.dataset.role === role));
  const tabs = $("teacherTabs");
  if (role === "parent") tabs.classList.add("hidden");
  else tabs.classList.remove("hidden");
}

function setTab(next) {
  if (!report) return;
  tab = role === "parent" ? "parent" : next;
  if (tab === "parent" && role !== "parent") tab = "parent";
  if (tab === "summary" && !phoneMq.matches) tab = "analysis";
  document.querySelectorAll("#teacherTabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  for (const key of ["summary", "analysis", "assign", "librarian", "parent"]) {
    $(`panel-${key}`).classList.toggle("hidden", key !== tab);
  }
  if (tab === "summary") renderSummary();
  else if (tab === "analysis") renderAnalysis();
  else if (tab === "assign") renderAssign();
  else if (tab === "librarian") loadProposals();
  else if (tab === "parent") renderParent();
}

document.querySelectorAll("#roleSwitch button").forEach((b) => {
  b.addEventListener("click", () => {
    role = b.dataset.role;
    updateRoleUI();
    if (report) {
      if (role === "parent") setTab("parent");
      else setTab(tab === "parent" ? (phoneMq.matches ? "summary" : "analysis") : tab);
    }
  });
});
document.querySelectorAll("#teacherTabs button").forEach((b) => {
  b.addEventListener("click", () => setTab(b.dataset.tab));
});
const onPhoneChange = () => {
  if (!report) return;
  if (phoneMq.matches && role !== "parent" && tab === "analysis") setTab("summary");
  else if (!phoneMq.matches && tab === "summary") setTab("analysis");
};
if (phoneMq.addEventListener) phoneMq.addEventListener("change", onPhoneChange);
else if (phoneMq.addListener) phoneMq.addListener(onPhoneChange);

// ---------------- 学习分析 ----------------
function focusNodes() {
  const nodes = report.graph.nodes.filter((n) => ["concept", "misconception"].includes(n.type));
  const weight = { misconception: 0, insufficient: 1, emerging: 2 };
  return nodes
    .filter((n) => weight[stateOf(n.id).state] !== undefined)
    .sort((a, b) => weight[stateOf(a.id).state] - weight[stateOf(b.id).state] || (stateOf(a.id).score || 0) - (stateOf(b.id).score || 0))
    .slice(0, 12);
}

function graphData() {
  return {
    nodes: report.graph.nodes,
    edges: report.graph.edges,
    states: report.mastery.states,
    personalNotes: report.personalNotes || [],
  };
}

function renderAnalysis() {
  if (!report) return;
  const focus = focusNodes();
  if (selectedNodeId && !nodeOf(selectedNodeId)) selectedNodeId = null;
  renderGraph($("teacherGraph"), graphData(), { activeId: selectedNodeId, onSelect: selectNode });
  renderTeacherNodeList();
  renderFocusList(focus);
  renderEvidence();
}

function renderTeacherNodeList() {
  const rows = report.graph.nodes.map((n) => {
    const st = stateOf(n.id);
    // 标题、摘要按界面语言取（英文界面取卡片上的英文，没有英文的卡退回中文）
    const view = nodeInView(n);
    return h("button", { class: "node-row", type: "button", onclick: () => selectNode(n.id) },
      h("div", { class: "node-row-top" },
        h("span", { class: "node-row-title" }, view.title),
        n.type === "method" ? h("span", { class: "chip plain" }, t("map.methodTag")) : stateChip(st.state),
      ),
      h("div", { class: "node-row-summary" }, `${SUBJECT_LABELS[n.subject] || n.subject} · ${TYPE_LABELS[n.type] || n.type}${view.summary ? " · " + view.summary : ""}`),
    );
  });
  $("teacherNodeList").replaceChildren(...rows);
}

function renderFocusList(focus) {
  if (!focus.length) {
    $("focusList").replaceChildren(h("div", { class: "empty" }, t("analysis.focusEmpty")));
    return;
  }
  $("focusList").replaceChildren(...focus.map((n) => {
    const st = stateOf(n.id);
    return h("div", { class: `focus-item ${selectedNodeId === n.id ? "active" : ""}` },
      h("div", { class: "focus-top" },
        h("span", { class: "focus-title" }, nodeInView(n).title),
        stateChip(st.state),
      ),
      h("div", { class: "focus-meta" }, t("analysis.focusMeta", SUBJECT_LABELS[n.subject] || n.subject, st.evidenceCount, st.pendingCount || 0)),
      h("div", { class: "focus-actions" },
        h("button", { class: "btn small", type: "button", onclick: () => selectNode(n.id) }, t("analysis.viewEvidence")),
        h("button", { class: "btn small", type: "button", onclick: () => addToAssignment(n.id) }, t("analysis.addReview")),
      ),
    );
  }));
}

function selectNode(id) {
  selectedNodeId = id;
  renderGraph($("teacherGraph"), graphData(), { activeId: selectedNodeId, onSelect: selectNode });
  renderFocusList(focusNodes());
  renderEvidence();
  document.querySelector(`.focus-item.active`)?.scrollIntoView({ block: "nearest" });
}

function renderEvidence() {
  const node = nodeOf(selectedNodeId);
  if (!node) {
    $("evidenceSub").textContent = t("analysis.evidenceSubDefault");
    $("evidencePanel").replaceChildren(h("div", { class: "empty" }, t("analysis.evidenceEmpty")));
    return;
  }
  const st = stateOf(node.id);
  const view = nodeInView(node);
  $("evidenceSub").textContent = `${view.title} · ${stateText(st.state)}`;
  const items = (report.evidence || [])
    .filter((e) => e.conceptId === node.id && e.sourceType !== "exposure" && !["rejected", "superseded"].includes(e.status))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const summary = h("div", { class: "selected-summary" },
    h("h3", {}, view.title),
    h("p", {}, view.summary || ""),
    node.type === "misconception"
      ? h("p", { class: "summary-line" }, t("analysis.misSummary", st.evidenceCount, st.resolutionCount || 0, st.resolvedBy ? (st.resolvedBy === "teacher" ? t("node.byTeacher") : t("node.byReview")) : ""))
      : node.type !== "method"
        ? h("p", { class: "summary-line" }, t("analysis.masterySummary", scorePercent(st.score), scorePercent(st.confidence), st.evidenceCount, st.pendingCount || 0))
        : h("p", { class: "summary-line" }, t("analysis.methodSummary")),
    st.state === "misconception" && node.type !== "misconception" && st.resolutionCount > 0 ? h("p", { class: "summary-line" }, t("analysis.misProgress", st.resolutionCount)) : null,
    node.type === "misconception" && st.state === "misconception" ? confirmFixedRow() : null,
  );
  const rows = items.map((e) => h("div", { class: `t-evidence ${e.status === "suggested" ? "pending" : ""}` },
    h("div", { class: "t-evidence-head" },
      h("span", { class: "t-evidence-source" }, sourceText(e)),
      h("span", { class: "t-evidence-badges" },
        h("span", { class: "chip plain" }, outcomeText(e)),
        e.status === "suggested" ? h("span", { class: "mini-tag pending" }, t("tag.pending")) : h("span", { class: "chip plain" }, t("tag.confirmed")),
      ),
    ),
    e.quote ? h("p", { class: "t-evidence-quote" }, e.quote) : null,
    e.suggestion?.text ? h("p", { class: "t-evidence-suggestion" }, t("evidence.suggestion", e.suggestion.text)) : null,
    h("div", { class: "t-evidence-meta" },
      h("span", {}, fmtDate(e.createdAt, true)),
      independenceKey(e.independence) ? h("span", {}, t(independenceKey(e.independence))) : null,
    ),
  ));
  if (!rows.length) rows.push(h("div", { class: "empty" }, node.type === "method" ? t("drawer.methodNoEvidence") : t("analysis.evidenceNone")));
  if (items.some((e) => e.status === "suggested")) {
    rows.push(h("p", { class: "side-hint" }, t("analysis.pendingNote")));
  }
  $("evidencePanel").replaceChildren(summary, ...rows);
}

// ---------------- 老师确认误解已纠正（tmp/polish/DECISIONS.md 第 2 节） ----------------
// 「确认已纠正」只对「本机学习包 + 教师视图」开放：确认会往这台电脑的学习账本记一条「老师确认」。文件导入的学习包是别的设备
// 导出的，在这里确认会记到错的账本上——那种情况不给按钮，只说清该去哪里操作。家长视图是只读摘要，也不给。
function confirmFixedRow() {
  if (role !== "teacher") return null;
  if (!reportFromLocal) return h("p", { class: "side-hint", id: "confirmFixedHint" }, t("misfix.fileOnly"));
  return h("p", { class: "summary-line" },
    h("button", { class: "btn small primary", type: "button", id: "btnConfirmFixed", onclick: openConfirmFixed }, t("misfix.btn")),
  );
}

// 确认框：说清这一步会做什么（记一条「老师确认」的证据，误解随之解除）；备注可不写
function openConfirmFixed() {
  const node = nodeOf(selectedNodeId);
  if (!node) return;
  confirmFixedNodeId = node.id;
  $("confirmFixedExplain").textContent = t("misfix.explain", nodeInView(node).title);
  $("confirmFixedNote").value = "";
  $("confirmFixedOk").disabled = false;
  openDialog($("confirmFixedDialog"));
  // 焦点落在备注上：回车只换行，不会误触「确认」
  setTimeout(() => $("confirmFixedNote").focus(), 40);
}

async function confirmFixed() {
  const nodeId = confirmFixedNodeId;
  if (!nodeId) return;
  const btn = $("confirmFixedOk");
  btn.disabled = true;
  try {
    await api("/api/misconceptions/confirm-fixed", { method: "POST", body: { nodeId, by: "teacher", note: $("confirmFixedNote").value.trim() } });
  } catch (e) {
    // 服务端带码的报错（已经解除、找不到这个误解……）按码给当前语言的一句话，没有码的回落通用句；原话只进 console
    console.warn("[teacher] confirm-fixed 没成功：", e?.status || "", e?.serverCode || "", e?.message || "");
    closeDialog($("confirmFixedDialog"));
    toast(codeMessage(e) || errMsg(e), "error", 5200);
    confirmFixedNodeId = null;
    btn.disabled = false;
    await refreshAfterConfirm(nodeId);
    return;
  }
  closeDialog($("confirmFixedDialog"));
  confirmFixedNodeId = null;
  toast(t("misfix.done"), "ok", 4600);
  await refreshAfterConfirm(nodeId);
}

// 记下（或没记下）老师的确认之后，重新取本机学习包并保持选中的节点：老师当场看到这个误解已解除、证据里多了一条「老师确认」。
// 清空「加入复习」的草稿之类的事不做——那不是这一次操作的内容。
async function refreshAfterConfirm(keepNodeId) {
  try {
    const check = validateReportPackage(await api("/api/export/report"));
    if (!check.ok) throw new Error(t("teacher.invalid", check.errors.slice(0, 3).join(t("list.sep"))));
    report = check.report;
    if (nodeOf(keepNodeId)) selectedNodeId = keepNodeId;
    showReport();
  } catch (e) {
    console.warn("[teacher] 确认后没能刷新：", e?.status || "", e?.message || "");
    toast(t("map.refreshFailed", codeMessage(e) || errMsg(e)), "error", 4600);
  }
}

// ---------------- 布置复习 ----------------
function addToAssignment(nodeId) {
  if (!nodeOf(nodeId)) return;
  if (!assignSelected.has(nodeId)) {
    if (assignSelected.size >= 8) { toast(t("assign.toastMax"), "error"); return; }
    assignSelected.add(nodeId);
  }
  setTab("assign");
  renderAssign();
  toast(t("assign.toastAdded"), "ok", 2000);
}

function renderAssignConcepts() {
  const nodes = report.graph.nodes
    .filter((n) => n.type === "concept" || n.type === "misconception")
    .sort((a, b) => {
      const order = { misconception: 0, insufficient: 1, emerging: 2, secure: 3, transfer: 4, unseen: 5 };
      return (order[stateOf(a.id).state] ?? 9) - (order[stateOf(b.id).state] ?? 9) || a.subject.localeCompare(b.subject);
    });
  $("assignConcepts").replaceChildren(...nodes.map((n) => {
    const st = stateOf(n.id);
    const checked = assignSelected.has(n.id);
    const input = h("input", { type: "checkbox", value: n.id, checked });
    const label = h("label", { class: checked ? "checked" : "", title: n.summary || n.title }, input, h("span", {}, n.title), stateChip(st.state));
    input.addEventListener("change", () => {
      if (input.checked) {
        if (assignSelected.size >= 8) { input.checked = false; toast(t("assign.toastMax"), "error"); return; }
        assignSelected.add(n.id);
      } else assignSelected.delete(n.id);
      label.classList.toggle("checked", input.checked);
      $("assignSelectedCount").textContent = String(assignSelected.size);
    });
    return label;
  }));
  $("assignSelectedCount").textContent = String(assignSelected.size);
}

function renderAssign() {
  if (!report) return;
  renderAssignConcepts();
  renderDraftList();
  renderReportAssignments();
}

function renderDraftList() {
  $("draftCount").textContent = String(draftAssignments.length);
  if (!draftAssignments.length) {
    $("draftList").replaceChildren(h("div", { class: "empty" }, t("assign.draftEmpty")));
    return;
  }
  $("draftList").replaceChildren(...draftAssignments.map((a) => h("div", { class: "draft-item" },
    h("div", { class: "draft-item-top" },
      h("div", { class: "draft-title" }, a.title),
      h("button", { class: "draft-remove", type: "button", onclick: () => { draftAssignments = draftAssignments.filter((x) => x.id !== a.id); renderDraftList(); } }, t("assign.remove")),
    ),
    h("div", { class: "draft-meta" }, `${TASK_LABELS[a.taskType] || a.taskType} · ${a.conceptIds.map((id) => nodeOf(id)?.title || id).join(t("list.comma"))}${a.dueAt ? t("assign.dueSuffix", fmtDate(a.dueAt)) : ""}`),
    h("div", { class: "draft-meta" }, a.prompt),
  )));
}

function renderReportAssignments() {
  const list = report.assignments || [];
  if (!list.length) {
    $("reportAssignments").replaceChildren(h("div", { class: "empty" }, t("report.assignEmpty")));
    return;
  }
  $("reportAssignments").replaceChildren(...list.map((a) => h("div", { class: "draft-item" },
    h("div", { class: "draft-item-top" },
      h("div", { class: "draft-title" }, a.title),
      taskResultChip(a),
    ),
    h("div", { class: "draft-meta" }, `${TASK_LABELS[a.taskType] || a.taskType} · ${a.conceptIds.map((id) => nodeOf(id)?.title || id).join(t("list.comma"))}${a.dueAt ? t("assign.dueSuffix", fmtDate(a.dueAt)) : ""}${a.completedAt ? t("assign.completedSuffix", fmtDate(a.completedAt, true)) : ""}`),
  )));
}

// 已完成的任务如实写学生当时给自己的评价（自评不是掌握结论，所以不用绿色「已掌握」的样子）；
// 学习包里没有那次记录（修复前导出的旧包）时只写「已完成」。评价用词与学生端自评的三档一致。
const SELF_RATING_KEY = { not_yet: "review.rating.not_yet", getting_there: "review.rating.getting_there", explain: "review.rating.explain" };

function taskResultChip(a) {
  if (a.status !== "completed") return h("span", { class: "chip plain" }, t("assign.todo"));
  const rating = completedSelfRating(report.evidence, a.id);
  return h("span", { class: "chip plain" }, rating ? t("assign.selfResult", t(SELF_RATING_KEY[rating])) : t("assign.done"));
}

function fillTemplate() {
  const ids = [...assignSelected];
  if (!ids.length) { toast(t("assign.errNoConcept"), "error"); return; }
  const first = nodeOf(ids[0]);
  const type = $("assignType").value;
  const title = first.title.replace(/^误解：/, "");
  const isMis = first.type === "misconception";
  let prompt = "", criteria = "";
  if (type === "explain") {
    prompt = isMis ? t("tpl.explainPromptMis", title) : t("tpl.explainPrompt", first.title);
    criteria = t("tpl.explainCriteria");
  } else if (type === "compare") {
    const second = ids[1] ? nodeOf(ids[1]) : null;
    prompt = second ? t("tpl.comparePrompt2", first.title, second.title) : t("tpl.comparePrompt1", first.title);
    criteria = t("tpl.compareCriteria");
  } else if (type === "experiment") {
    prompt = t("tpl.experimentPrompt", first.title);
    criteria = t("tpl.experimentCriteria");
  } else {
    prompt = t("tpl.quizPrompt", first.title);
    criteria = t("tpl.quizCriteria");
  }
  $("assignTitle").value = `${TASK_LABELS[type]} · ${title}`;
  $("assignPrompt").value = prompt;
  $("assignCriteria").value = criteria;
}

function addAssignment() {
  if (!report) return;
  const conceptIds = [...assignSelected];
  if (!conceptIds.length) { toast(t("assign.errNoConcept"), "error"); return; }
  if (conceptIds.length > 8) { toast(t("assign.toastMax"), "error"); return; }
  const title = $("assignTitle").value.trim();
  const prompt = $("assignPrompt").value.trim();
  const successCriteria = $("assignCriteria").value.trim();
  const taskType = $("assignType").value;
  const dueVal = $("assignDue").value;
  const name = $("teacherName").value.trim() || t("review.teacherName");
  if (!title) { toast(t("assign.errTitle"), "error"); return; }
  if (!prompt) { toast(t("assign.errPrompt"), "error"); return; }
  const dueAt = dueVal ? new Date(`${dueVal}T12:00:00`).toISOString() : null;
  const assignment = {
    id: randomId("asg_"),
    title, createdBy: { role: "teacher", name }, conceptIds, taskType, prompt, successCriteria,
    dueAt, status: "assigned", createdAt: new Date().toISOString(),
    completedAt: null, resultEvidenceIds: [], sourceReportId: report.reportId,
  };
  const pack = { schemaVersion: SCHEMA_ASSIGNMENT_PACK, exportedAt: new Date().toISOString(), teacherName: name, assignments: [assignment] };
  const check = validateAssignmentPack(pack, officialIds());
  if (!check.ok) { toast(check.errors.slice(0, 3).join(t("list.sep")), "error", 4200); return; }
  draftAssignments.push(assignment);
  $("assignTitle").value = "";
  $("assignPrompt").value = "";
  $("assignCriteria").value = "";
  $("assignDue").value = "";
  assignSelected.clear();
  renderAssign();
  toast(t("assign.toastAddedShort"), "ok");
}

function exportPack() {
  if (!draftAssignments.length) { toast(t("assign.errEmpty"), "error"); return; }
  const pack = {
    schemaVersion: SCHEMA_ASSIGNMENT_PACK,
    exportedAt: new Date().toISOString(),
    teacherName: $("teacherName").value.trim() || t("review.teacherName"),
    assignments: draftAssignments,
  };
  const check = validateAssignmentPack(pack, officialIds());
  if (!check.ok) { toast(check.errors.slice(0, 3).join(t("list.sep")), "error", 4200); return; }
  downloadJson(`dynabook-assignment-pack-${new Date().toISOString().slice(0, 10)}.json`, pack);
  toast(t("assign.exportedToast"), "ok", 4200);
}

// ---------------- 知识库维护 ----------------
async function loadProposals() {
  try {
    const res = await api("/api/librarian/proposals");
    proposals = res.proposals || [];
    proposalCache = proposals;
    proposalsLoaded = true;
    renderProposals();
  } catch (e) {
    console.warn("[teacher] proposals failed:", e?.offline ? "offline" : "", e?.message || e);
    $("proposalList").replaceChildren(loadFailedBox("lib.loadFailed", e, () => loadProposals()));
  }
}

function proposalBodyPreview(body) {
  return String(body || "")
    .replace(/^#\s+.*\n?/, "")
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .trim();
}

function renderProposals() {
  if (!proposals.length) {
    $("proposalList").replaceChildren(h("div", { class: "empty" }, t("lib.empty")));
    return;
  }
  $("proposalList").replaceChildren(...proposals.map((p) => {
    const pending = p.status === "pending";
    const statusText = pending ? t("lib.statusPending") : p.status === "approved" ? t("lib.statusApproved") : t("lib.statusRejected");
    const payload = p.payload || {};
    const actions = [];
    if (pending) {
      actions.push(h("button", { class: "btn primary small", type: "button", onclick: (ev) => reviewProposal(p, "approve", ev.currentTarget) }, t("lib.approve")));
      actions.push(h("button", { class: "btn danger small", type: "button", onclick: (ev) => reviewProposal(p, "reject", ev.currentTarget) }, t("lib.reject")));
      actions.push(h("span", { class: "side-hint", style: "margin:0" }, t("lib.approveHint")));
    }
    const decision = !pending
      ? h("div", { class: "proposal-decision" },
        p.status === "approved" ? t("lib.reviewedApprove", p.reviewedBy || t("review.teacherName"), fmtDate(p.reviewedAt, true)) : t("lib.reviewedReject", p.reviewedBy || t("review.teacherName"), fmtDate(p.reviewedAt, true)),
        p.publishedPath ? t("lib.publishedPath", p.publishedPath) : "",
        p.reviewNote ? t("lib.reviewNote", p.reviewNote) : "",
      )
      : null;
    return h("div", { class: `proposal ${pending ? "pending" : ""}` },
      h("div", { class: "proposal-head" },
        h("div", {},
          h("h3", { class: "proposal-title" }, payload.title || t("lib.untitled")),
          h("p", { class: "proposal-sub" }, t("lib.proposalSub", SUBJECT_LABELS[payload.subject] || payload.subject || "—", fmtDate(p.createdAt, true))),
        ),
        h("span", { class: `chip ${pending ? "state-emerging" : p.status === "approved" ? "state-secure" : "state-unseen"}` }, h("span", { class: "chip-dot" }), statusText),
      ),
      h("p", { class: "proposal-rationale" }, p.rationale || t("lib.noRationale")),
      h("div", { class: "proposal-body" }, proposalBodyPreview(payload.body)),
      h("div", { class: "proposal-meta" },
        h("span", {}, t("lib.proposalMetaId", payload.id || "—")),
        h("span", {}, t("lib.proposalMetaSources", (payload.sources || []).join(t("list.sep")) || "—")),
      ),
      actions.length ? h("div", { class: "proposal-actions" }, ...actions) : null,
      decision,
    );
  }));
}

async function reviewProposal(p, action, btn) {
  const reviewer = $("reviewerName").value.trim() || t("review.teacherName");
  if (action === "approve" && !window.confirm(t("lib.confirmApprove", p.payload?.title || t("lib.fallbackTitle")))) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/librarian/proposals/${encodeURIComponent(p.id)}/${action}`, { method: "POST", body: { reviewer, note: "" } });
    toast(action === "approve" ? t("lib.toastApproved") : t("lib.toastRejected"), "ok", 3600);
    await loadProposals();
  } catch (e) {
    // 服务端带码的可操作报错（提案过期、已审核过…）按码翻译成当前语言；没有码的照旧是通用句
    toast(codeMessage(e) || errMsg(e), "error", 4600);
    if (btn) btn.disabled = false;
  }
}

// ---------------- 家长视图 ----------------
// 家长摘要：界面是英文时取学习包里的英文那一份，旧包没有就回落中文（见 p0-validate 的 summaryField）
function parentLists() {
  const pick = (field) => summaryField(report?.parentSummary, field);
  const list = (xs, emptyKey) => (xs.length ? xs : [t(emptyKey)]);
  return {
    headline: pick("headline") || t("parent.emptyHeadline"),
    strengths: list(pick("strengths"), "parent.emptyStrengths"),
    focus: list(pick("focus"), "parent.emptyFocus"),
    starters: list(pick("starters"), "parent.emptyStarters"),
    independence: pick("independence") || t("parent.emptyIndependence"),
  };
}

function fillList(id, arr) {
  const el = $(id);
  if (!el) return;
  el.replaceChildren(...arr.map((x) => h("li", {}, x)));
}

function renderParent() {
  if (!report) return;
  const ps = parentLists();
  $("parentHeadline").textContent = ps.headline;
  fillList("parentStrengths", ps.strengths);
  fillList("parentFocus", ps.focus);
  fillList("parentStarters", ps.starters);
  $("parentIndependence").textContent = ps.independence;
  // 手机摘要视图复用同一份家长摘要
  const sh = $("summaryHeadline");
  if (sh) {
    sh.textContent = ps.headline;
    fillList("summaryStrengths", ps.strengths);
    fillList("summaryFocus", ps.focus);
    fillList("summaryStarters", ps.starters);
    const si = $("summaryIndependence");
    if (si) si.textContent = ps.independence;
  }
}

// ---------------- 手机摘要视图：待办与待审核 ----------------
function summaryPendingCount() {
  return Object.values(report?.mastery?.states || {}).reduce((a, s) => a + (s.pendingCount || 0), 0);
}

function fillSummaryProposalGroup(el, { failed = false, othersExist = false } = {}) {
  const pendingProps = (proposalCache || []).filter((p) => p.status === "pending");
  el.replaceChildren();
  if (failed) { el.append(h("p", { class: "summary-todo-label" }, t("summary.todoProposalsFailed"))); return; }
  if (!pendingProps.length) {
    if (!othersExist) el.append(h("p", { class: "summary-todo-label" }, t("summary.todoNone")));
    return;
  }
  el.append(
    h("p", { class: "summary-todo-label" }, t("summary.todoProposals", pendingProps.length)),
    ...pendingProps.slice(0, 5).map((p) => h("button", { class: "summary-todo-item", type: "button", onclick: () => setTab("librarian") },
      h("span", { class: "summary-todo-title" }, p.payload?.title || t("lib.untitled")),
      h("span", { class: "mini-tag pending" }, t("lib.statusPending")),
    )),
    h("button", { class: "btn small", type: "button", onclick: () => setTab("librarian") }, t("summary.goLibrarian")),
  );
}

function renderSummaryTodo() {
  if (!report) return;
  const wrap = $("summaryTodo");
  const groups = [];
  const openAssignments = (report.assignments || []).filter((a) => a.status !== "completed");
  if (openAssignments.length) {
    groups.push(h("div", { class: "summary-todo-group" },
      h("p", { class: "summary-todo-label" }, t("summary.todoAssign", openAssignments.length)),
      ...openAssignments.slice(0, 5).map((a) => h("button", { class: "summary-todo-item", type: "button", onclick: () => setTab("assign") },
        h("span", { class: "summary-todo-title" }, a.title),
        h("span", { class: "mini-tag" }, t("assign.todo")),
      )),
      h("button", { class: "btn small", type: "button", onclick: () => setTab("assign") }, t("summary.goAssign")),
    ));
  }
  const pending = summaryPendingCount();
  if (pending > 0) {
    groups.push(h("div", { class: "summary-todo-group" },
      h("p", { class: "summary-todo-label" }, t("summary.todoPending", pending)),
      h("button", { class: "btn small", type: "button", onclick: () => setTab("analysis") }, t("summary.goAnalysis")),
    ));
  }
  const othersExist = groups.length > 0;
  const propGroup = h("div", { class: "summary-todo-group" });
  if (proposalCache) {
    fillSummaryProposalGroup(propGroup, { othersExist });
    wrap.replaceChildren(...groups, propGroup);
    return;
  }
  propGroup.append(h("p", { class: "summary-todo-label" }, t("summary.todoProposalsLoading")));
  wrap.replaceChildren(...groups, propGroup);
  api("/api/librarian/proposals")
    .then((res) => { proposalCache = res.proposals || []; if (report) fillSummaryProposalGroup(propGroup, { othersExist }); })
    .catch(() => { if (report) fillSummaryProposalGroup(propGroup, { failed: true }); });
}

function renderSummary() {
  if (!report) return;
  renderParent();
  renderSummaryTodo();
}

// ---------------- 导入事件 ----------------
// 切换语言后学习包还在：切换语言 = 整页刷新（i18n-p0 的 switchLang）。点「English / 中文」时把已导入的学习包
// 存进当前标签页，刷新后照旧校验一遍再恢复，老师不用重新找文件。只对紧跟着的那一次刷新有效（用掉即删）：
// 平时打开教师页、演示入口自动载入，都照旧从导入页或本机学习包开始。
const SESSION_KEY = "dyna.teacher.pack";
// 那份快照是不是本机学习包：切换语言整页刷新后，「确认已纠正」只对本机学习包开放这件事要接着成立
const LOCAL_KEY = "dyna.teacher.pack.local";

function saveSession() {
  // 存不下（超出上限）就当没导入过，刷新后照旧回到导入页
  try {
    if (report) sessionStorage.setItem(SESSION_KEY, JSON.stringify(report));
    if (report && reportFromLocal) sessionStorage.setItem(LOCAL_KEY, "1");
  } catch {}
}

function restoreSession() {
  let saved = null;
  let local = false;
  try {
    saved = sessionStorage.getItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY);
    local = sessionStorage.getItem(LOCAL_KEY) === "1"; sessionStorage.removeItem(LOCAL_KEY);
  } catch {}
  if (!saved) return false;
  let check = null;
  try { check = validateReportPackage(JSON.parse(saved)); } catch {}
  if (!check || !check.ok) return false;
  // 没带本机标记的快照（修复前存的、或文件导入的）一律当作文件导入的：宁可不给按钮，也不把确认记到错的账本上
  reportFromLocal = local;
  adoptReport(check.report);
  return true;
}

function adoptReport(pkg) {
  report = pkg;
  selectedNodeId = null;
  assignSelected = new Set();
  draftAssignments = [];
  proposals = [];
  proposalCache = null;
  proposalsLoaded = false;
  showReport();
}

async function acceptReport(pkg) {
  const check = validateReportPackage(pkg);
  if (!check.ok) throw new Error(t("teacher.invalid", check.errors.slice(0, 3).join(t("list.sep"))));
  adoptReport(check.report);
}

$("btnChooseReport").addEventListener("click", () => $("fileReport").click());
$("btnReplaceReport").addEventListener("click", () => $("fileReport").click());
$("fileReport").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const pkg = await readFileJson(file, PACKAGE_MAX_BYTES);
    // 文件导入的学习包：是别的设备导出的，不在这台电脑上记老师的确认
    reportFromLocal = false;
    await acceptReport(pkg);
    toast(t("teacher.imported", learnerDisplayName(report.learner.name)), "ok");
  } catch (err) {
    toast(errMsg(err), "error", 4600);
  } finally {
    e.target.value = "";
  }
});
$("btnLoadLocal").addEventListener("click", async (ev) => {
  const btn = ev.currentTarget;
  btn.disabled = true;
  try {
    const pkg = await api("/api/export/report");
    await acceptReport(pkg);
    reportFromLocal = true;
    toast(t("teacher.loadedLocal"), "ok", 4200);
  } catch (err) {
    toast(errMsg(err), "error", 4600);
  } finally {
    btn.disabled = false;
  }
});
$("btnPrint").addEventListener("click", () => window.print());
$("btnFillTemplate").addEventListener("click", fillTemplate);
$("btnAddAssignment").addEventListener("click", addAssignment);
$("btnExportPack").addEventListener("click", exportPack);
$("btnRefreshProposals").addEventListener("click", loadProposals);
$("confirmFixedCancel").addEventListener("click", () => closeDialog($("confirmFixedDialog")));
$("confirmFixedClose").addEventListener("click", () => closeDialog($("confirmFixedDialog")));
$("confirmFixedOk").addEventListener("click", confirmFixed);
$("btnLang").addEventListener("click", () => { saveSession(); switchLang(); });
$("btnEink").addEventListener("click", () => {
  const on = eink.toggle();
  $("btnEink").textContent = on ? t("eink.btnOn") : t("eink.btn");
  $("btnEink").setAttribute("aria-pressed", String(on));
  toast(on ? t("eink.onToastShort") : t("eink.offToast"), "info", 2000);
});

// ---------------- 局域网 / 非本机访问：安全边界横幅（T4.7） ----------------
async function initLanBanner() {
  let cfg = null;
  try { cfg = await api("/api/config"); } catch {}
  const host = location.hostname;
  const localHost = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
  if (!((cfg && cfg.lan) || !localHost)) return;
  const banner = $("lanBanner");
  if (!banner) return;
  banner.classList.remove("hidden");
  document.body.classList.add("has-banner");
  const setOffset = () => document.documentElement.style.setProperty("--banner-offset", `${banner.offsetHeight}px`);
  setOffset();
  if (typeof ResizeObserver === "function") new ResizeObserver(setOffset).observe(banner);
  window.addEventListener("resize", setOffset);
}

async function init() {
  await resolveLangFromConfig();
  applyI18n();
  $("teacherName").value = t("review.teacherName");
  $("reviewerName").value = t("review.teacherName");
  $("btnEink").textContent = eink.on ? t("eink.btnOn") : t("eink.btn");
  $("btnEink").setAttribute("aria-pressed", String(eink.on));
  initLanBanner();
  showImport();
  restoreSession();
  // 演示 / 截图入口：teacher.html?demo=1 自动载入本机学习包（跨设备仍用文件导入）。
  if (new URLSearchParams(location.search).get("demo") === "1") $("btnLoadLocal").click();
}

init();
