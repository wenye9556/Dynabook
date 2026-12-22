import { renderGraph } from "./graph-view.js";
import {
  h, api, fmtDate, downloadJson, readFileJson, toast, randomId,
  STATE_LABELS, OUTCOME_LABELS, SUBJECT_LABELS, TYPE_LABELS, TASK_LABELS,
  stateChip, sourceText, outcomeText, initEink, scorePercent,
} from "./p0-ui.js";
import {
  validateReportPackage, validateAssignmentPack, PACKAGE_MAX_BYTES, SCHEMA_ASSIGNMENT_PACK,
} from "./p0-validate.js";

const $ = (id) => document.getElementById(id);
const eink = initEink();

let role = "teacher";
let report = null;
let tab = "analysis";
let selectedNodeId = null;
let assignSelected = new Set();
let draftAssignments = [];
let proposals = [];
let proposalsLoaded = false;

const stateOf = (id) => report?.mastery?.states?.[id] || { state: "unseen", label: STATE_LABELS.unseen, score: 0, confidence: 0, evidenceCount: 0, pendingCount: 0 };
const nodeOf = (id) => report?.graph?.nodes?.find((n) => n.id === id) || null;
const officialIds = () => new Set((report?.graph?.nodes || []).map((n) => n.id));

// ---------------- 导入与报告 ----------------
function showImport() {
  $("importView").classList.remove("hidden");
  $("reportView").classList.add("hidden");
}

function showReport() {
  $("importView").classList.add("hidden");
  $("reportView").classList.remove("hidden");
  $("reportLearner").textContent = report.learner.name;
  $("reportMeta").textContent = `报告 ${report.reportId} · 导出于 ${fmtDate(report.exportedAt, true)}`;
  $("reportHeadline").textContent = report.parentSummary?.headline || "—";
  renderStats();
  renderParent();
  renderAssign();
  updateRoleUI();
  if (role === "parent") setTab("parent");
  else setTab(tab === "parent" ? "analysis" : tab);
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
    { num: `${explored}/${concepts.length}`, label: "已探索概念", hint: "留下过作答、实验或解释记录", cls: "" },
    { num: mastered, label: "基本掌握及以上", hint: "需要引导课表现，不只看自评", cls: "good" },
    { num: needsRepair, label: "需修复误解", hint: "误解单独建模，优先处理", cls: needsRepair ? "alert" : "" },
    { num: pending, label: "待确认建议", hint: tasks.length ? `任务完成 ${done}/${tasks.length}` : "开放解释待学生/老师确认", cls: pending ? "pending" : "" },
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
  document.querySelectorAll("#teacherTabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  for (const t of ["analysis", "assign", "librarian", "parent"]) {
    $(`panel-${t}`).classList.toggle("hidden", t !== tab);
  }
  if (tab === "analysis") renderAnalysis();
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
      else setTab(tab === "parent" ? "analysis" : tab);
    }
  });
});
document.querySelectorAll("#teacherTabs button").forEach((b) => {
  b.addEventListener("click", () => setTab(b.dataset.tab));
});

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
    return h("button", { class: "node-row", type: "button", onclick: () => selectNode(n.id) },
      h("div", { class: "node-row-top" },
        h("span", { class: "node-row-title" }, n.title),
        n.type === "method" ? h("span", { class: "chip plain" }, "跨学科方法") : stateChip(st.state, st.label),
      ),
      h("div", { class: "node-row-summary" }, `${SUBJECT_LABELS[n.subject] || n.subject} · ${TYPE_LABELS[n.type] || n.type}${n.summary ? " · " + n.summary : ""}`),
    );
  });
  $("teacherNodeList").replaceChildren(...rows);
}

function renderFocusList(focus) {
  if (!focus.length) {
    $("focusList").replaceChildren(h("div", { class: "empty" }, "目前没有需要优先关注的概念。可以查看地图上的其他节点。"));
    return;
  }
  $("focusList").replaceChildren(...focus.map((n) => {
    const st = stateOf(n.id);
    return h("div", { class: `focus-item ${selectedNodeId === n.id ? "active" : ""}` },
      h("div", { class: "focus-top" },
        h("span", { class: "focus-title" }, n.title),
        stateChip(st.state, st.label),
      ),
      h("div", { class: "focus-meta" }, `${SUBJECT_LABELS[n.subject] || n.subject} · 已确认证据 ${st.evidenceCount} 条${st.pendingCount ? ` · 待确认 ${st.pendingCount}` : ""}`),
      h("div", { class: "focus-actions" },
        h("button", { class: "btn small", type: "button", onclick: () => selectNode(n.id) }, "看证据"),
        h("button", { class: "btn small", type: "button", onclick: () => addToAssignment(n.id) }, "加入复习"),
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
    $("evidenceSub").textContent = "点击节点查看。";
    $("evidencePanel").replaceChildren(h("div", { class: "empty" }, "点击地图或“重点关注”中的节点，这里会出现证据原文。"));
    return;
  }
  const st = stateOf(node.id);
  $("evidenceSub").textContent = `${node.title} · ${st.label || STATE_LABELS[st.state] || st.state}`;
  const items = (report.evidence || [])
    .filter((e) => e.conceptId === node.id && e.sourceType !== "exposure" && !["rejected", "superseded"].includes(e.status))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const summary = h("div", { class: "selected-summary" },
    h("h3", {}, node.title),
    h("p", {}, node.summary || ""),
    node.type === "misconception"
      ? h("p", { style: "margin-top:6px" }, `触发/纠正记录 ${st.evidenceCount} 条 · 已纠正 ${st.resolutionCount} 次${st.resolvedBy ? ` · 已解除（${st.resolvedBy === "teacher" ? "老师确认" : "间隔复习"}）` : ""}`)
      : node.type !== "method"
        ? h("p", { style: "margin-top:6px" }, `掌握估计 ${scorePercent(st.score)}% · 置信度 ${scorePercent(st.confidence)}% · 已确认证据 ${st.evidenceCount} 条${st.pendingCount ? ` · 待确认 ${st.pendingCount} 条` : ""}`)
        : h("p", { style: "margin-top:6px" }, "跨学科方法：不单独计掌握度，看它连接到的概念证据。"),
    st.state === "misconception" && node.type !== "misconception" && st.resolutionCount > 0 ? h("p", { style: "margin-top:4px" }, `关联误解已纠正 ${st.resolutionCount} 次；还需 1 次间隔复习或老师确认才能解除。`) : null,
  );
  const rows = items.map((e) => h("div", { class: `t-evidence ${e.status === "suggested" ? "pending" : ""}` },
    h("div", { class: "t-evidence-head" },
      h("span", { class: "evidence-source", style: "font-size:11.5px;font-weight:600;color:var(--ink-soft)" }, sourceText(e)),
      h("span", { class: "evidence-badges", style: "display:inline-flex;gap:5px;align-items:center" },
        h("span", { class: "chip plain" }, outcomeText(e)),
        e.status === "suggested" ? h("span", { class: "mini-tag pending", style: "padding:1px 6px;border:1px solid #dcc39a;border-radius:999px;font-size:10.5px;background:#fff8e8;color:var(--amber)" }, "待确认") : h("span", { class: "chip plain" }, "已确认"),
      ),
    ),
    e.quote ? h("p", { class: "t-evidence-quote" }, e.quote) : null,
    e.suggestion?.text ? h("p", { class: "t-evidence-suggestion" }, `建议：${e.suggestion.text}`) : null,
    h("div", { class: "t-evidence-meta" },
      h("span", {}, fmtDate(e.createdAt, true)),
      e.independence === "after_feedback" ? h("span", {}, "反馈后修正") : null,
      e.independence === "independent" ? h("span", {}, "独立作答") : null,
      e.independence === "self_report" ? h("span", {}, "自评/自述") : null,
    ),
  ));
  if (!rows.length) rows.push(h("div", { class: "empty" }, node.type === "method" ? "方法节点没有单独的掌握证据。" : "这个节点还没有可查看的证据。"));
  if (items.some((e) => e.status === "suggested")) {
    rows.push(h("p", { class: "side-hint" }, "待确认建议需要学生在自己的设备上确认；教师端只读，不会改写学生的学习档案。"));
  }
  $("evidencePanel").replaceChildren(summary, ...rows);
}

// ---------------- 布置复习 ----------------
function addToAssignment(nodeId) {
  if (!nodeOf(nodeId)) return;
  if (!assignSelected.has(nodeId)) {
    if (assignSelected.size >= 8) { toast("一次任务最多选择 8 个知识点。", "error"); return; }
    assignSelected.add(nodeId);
  }
  setTab("assign");
  renderAssign();
  toast("已加入任务清单，继续填写任务提示。", "ok", 2000);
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
    const label = h("label", { class: checked ? "checked" : "", title: n.summary || n.title }, input, h("span", {}, n.title), stateChip(st.state, st.label));
    input.addEventListener("change", () => {
      if (input.checked) {
        if (assignSelected.size >= 8) { input.checked = false; toast("一次任务最多选择 8 个知识点。", "error"); return; }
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
    $("draftList").replaceChildren(h("div", { class: "empty" }, "还没有任务。选择左侧知识点，填写任务提示后加入清单。"));
    return;
  }
  $("draftList").replaceChildren(...draftAssignments.map((a) => h("div", { class: "draft-item" },
    h("div", { class: "draft-item-top" },
      h("div", { class: "draft-title" }, a.title),
      h("button", { class: "draft-remove", type: "button", onclick: () => { draftAssignments = draftAssignments.filter((x) => x.id !== a.id); renderDraftList(); } }, "移除"),
    ),
    h("div", { class: "draft-meta" }, `${TASK_LABELS[a.taskType] || a.taskType} · ${a.conceptIds.map((id) => nodeOf(id)?.title || id).join("、")}${a.dueAt ? ` · 截止 ${fmtDate(a.dueAt)}` : ""}`),
    h("div", { class: "draft-meta" }, a.prompt),
  )));
}

function renderReportAssignments() {
  const list = report.assignments || [];
  if (!list.length) {
    $("reportAssignments").replaceChildren(h("div", { class: "empty" }, "这份学习包里还没有老师布置的任务。" ));
    return;
  }
  $("reportAssignments").replaceChildren(...list.map((a) => h("div", { class: "draft-item" },
    h("div", { class: "draft-item-top" },
      h("div", { class: "draft-title" }, a.title),
      a.status === "completed" ? h("span", { class: "chip state-secure" }, h("span", { class: "chip-dot" }), "已完成") : h("span", { class: "chip plain" }, "待完成"),
    ),
    h("div", { class: "draft-meta" }, `${TASK_LABELS[a.taskType] || a.taskType} · ${a.conceptIds.map((id) => nodeOf(id)?.title || id).join("、")}${a.dueAt ? ` · 截止 ${fmtDate(a.dueAt)}` : ""}${a.completedAt ? ` · 完成于 ${fmtDate(a.completedAt, true)}` : ""}`),
  )));
}

function fillTemplate() {
  const ids = [...assignSelected];
  if (!ids.length) { toast("请先选择至少一个知识点。", "error"); return; }
  const first = nodeOf(ids[0]);
  const type = $("assignType").value;
  const title = first.title.replace(/^误解：/, "");
  const isMis = first.type === "misconception";
  let prompt = "", criteria = "";
  if (type === "explain") {
    prompt = isMis ? `“${title}”为什么站不住脚？请用一个课堂证据或例子说明。` : `请用自己的话解释“${first.title}”的核心意思，并举一个例子或证据。`;
    criteria = "能用自己的话解释核心意思，并给出一个具体的证据或例子；不出现被误解的说法。";
  } else if (type === "compare") {
    const second = ids[1] ? nodeOf(ids[1]) : null;
    prompt = second ? `比较“${first.title}”和“${second.title}”，说说它们的联系和区别，并各举一个例子。` : `把“${first.title}”和课上另一个相关概念作比较，说说联系和区别。`;
    criteria = "至少说出一个共同点和一个不同点，并各举一个例子或证据。";
  } else if (type === "experiment") {
    prompt = `设计一个小实验或思想实验，验证或检验“${first.title}”。写清：改变什么、保持什么不变、观察什么。`;
    criteria = "说明改变的条件与保持不变的条件，并写出预期的观察或结论。";
  } else {
    prompt = `围绕“${first.title}”出 2–3 个小问题自测，并写出答案要点；至少有一题问“为什么”。`;
    criteria = "问题覆盖核心概念，答案要点正确，并包含一个“为什么”的解释。";
  }
  $("assignTitle").value = `${TASK_LABELS[type]} · ${title}`;
  $("assignPrompt").value = prompt;
  $("assignCriteria").value = criteria;
}

function addAssignment() {
  if (!report) return;
  const conceptIds = [...assignSelected];
  if (!conceptIds.length) { toast("请先选择至少一个知识点。", "error"); return; }
  if (conceptIds.length > 8) { toast("一次任务最多选择 8 个知识点。", "error"); return; }
  const title = $("assignTitle").value.trim();
  const prompt = $("assignPrompt").value.trim();
  const successCriteria = $("assignCriteria").value.trim();
  const taskType = $("assignType").value;
  const dueVal = $("assignDue").value;
  const name = $("teacherName").value.trim() || "老师";
  if (!title) { toast("请填写任务标题；也可以点“按所选节点填入模板”。", "error"); return; }
  if (!prompt) { toast("请填写任务提示。", "error"); return; }
  const dueAt = dueVal ? new Date(`${dueVal}T12:00:00`).toISOString() : null;
  const assignment = {
    id: randomId("asg_"),
    title, createdBy: { role: "teacher", name }, conceptIds, taskType, prompt, successCriteria,
    dueAt, status: "assigned", createdAt: new Date().toISOString(),
    completedAt: null, resultEvidenceIds: [], sourceReportId: report.reportId,
  };
  const pack = { schemaVersion: SCHEMA_ASSIGNMENT_PACK, exportedAt: new Date().toISOString(), teacherName: name, assignments: [assignment] };
  const check = validateAssignmentPack(pack, officialIds());
  if (!check.ok) { toast(check.errors.slice(0, 3).join("；"), "error", 4200); return; }
  draftAssignments.push(assignment);
  $("assignTitle").value = "";
  $("assignPrompt").value = "";
  $("assignCriteria").value = "";
  $("assignDue").value = "";
  assignSelected.clear();
  renderAssign();
  toast("已加入任务清单。", "ok");
}

function exportPack() {
  if (!draftAssignments.length) { toast("任务清单还是空的，先加入至少一个任务。", "error"); return; }
  const pack = {
    schemaVersion: SCHEMA_ASSIGNMENT_PACK,
    exportedAt: new Date().toISOString(),
    teacherName: $("teacherName").value.trim() || "老师",
    assignments: draftAssignments,
  };
  const check = validateAssignmentPack(pack, officialIds());
  if (!check.ok) { toast(check.errors.slice(0, 3).join("；"), "error", 4200); return; }
  downloadJson(`dynabook-assignment-pack-${new Date().toISOString().slice(0, 10)}.json`, pack);
  toast("任务包已导出。发给学生，学生在“导入老师任务”中导入即可。", "ok", 4200);
}

// ---------------- 知识库维护 ----------------
async function loadProposals() {
  try {
    const res = await api("/api/librarian/proposals");
    proposals = res.proposals || [];
    proposalsLoaded = true;
    renderProposals();
  } catch (e) {
    $("proposalList").replaceChildren(h("div", { class: "empty" }, `读取提案失败：${e.message}`));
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
    $("proposalList").replaceChildren(h("div", { class: "empty" }, "目前没有提案。学生把个人笔记“提议收录”后，会出现在这里等待审核。"));
    return;
  }
  $("proposalList").replaceChildren(...proposals.map((p) => {
    const pending = p.status === "pending";
    const statusText = pending ? "待审核" : p.status === "approved" ? "已发布" : "已拒绝";
    const payload = p.payload || {};
    const actions = [];
    if (pending) {
      actions.push(h("button", { class: "btn primary small", type: "button", onclick: (ev) => reviewProposal(p, "approve", ev.currentTarget) }, "通过并发布"));
      actions.push(h("button", { class: "btn danger small", type: "button", onclick: (ev) => reviewProposal(p, "reject", ev.currentTarget) }, "拒绝"));
      actions.push(h("span", { class: "side-hint", style: "margin:0" }, "通过时会校验乐观版本与整库，原子写入 vault。"));
    }
    return h("div", { class: `proposal ${pending ? "pending" : ""}` },
      h("div", { class: "proposal-head" },
        h("div", {},
          h("h3", { class: "proposal-title" }, payload.title || "（无标题）"),
          h("p", { class: "proposal-sub" }, `${SUBJECT_LABELS[payload.subject] || payload.subject || "—"} · 来源笔记 ${p.sourceNoteId || "—"} · 提交于 ${fmtDate(p.createdAt, true)}`),
        ),
        h("span", { class: `chip ${pending ? "state-emerging" : p.status === "approved" ? "state-secure" : "state-unseen"}` }, h("span", { class: "chip-dot" }), statusText),
      ),
      h("p", { class: "proposal-rationale" }, p.rationale || "（无说明）"),
      h("div", { class: "proposal-body" }, proposalBodyPreview(payload.body)),
      h("div", { class: "proposal-meta" },
        h("span", {}, `节点 ID：${payload.id || "—"}`),
        h("span", {}, `来源：${(payload.sources || []).join("；") || "—"}`),
        h("span", {}, `基线版本：${p.baseVaultVersion || "—"}`),
      ),
      actions.length ? h("div", { class: "proposal-actions" }, ...actions) : null,
      !pending ? h("div", { class: "proposal-decision" }, `${p.reviewedBy || "老师"} 于 ${fmtDate(p.reviewedAt, true)} ${p.status === "approved" ? "通过并发布" : "拒绝"}${p.publishedPath ? ` · 已写入 ${p.publishedPath}` : ""}${p.reviewNote ? ` · 备注：${p.reviewNote}` : ""}`) : null,
    );
  }));
}

async function reviewProposal(p, action, btn) {
  const reviewer = $("reviewerName").value.trim() || "老师";
  if (action === "approve" && !window.confirm(`通过后将把“${p.payload?.title || "提案"}”写入官方知识库，确定吗？`)) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/librarian/proposals/${encodeURIComponent(p.id)}/${action}`, { method: "POST", body: { reviewer, note: "" } });
    toast(action === "approve" ? "已通过并发布到官方知识库。" : "已拒绝这条提案。", "ok", 3600);
    await loadProposals();
  } catch (e) {
    toast(e.message, "error", 4600);
    if (btn) btn.disabled = false;
  }
}

// ---------------- 家长视图 ----------------
function renderParent() {
  if (!report) return;
  const ps = report.parentSummary || {};
  $("parentHeadline").textContent = ps.headline || "暂无摘要";
  const fill = (id, arr, emptyText) => {
    const el = $(id);
    el.replaceChildren(...(arr && arr.length ? arr.map((x) => h("li", {}, x)) : [h("li", {}, emptyText)]));
  };
  fill("parentStrengths", ps.strengths, "暂无明显优势证据，继续积累学习记录。");
  fill("parentFocus", ps.focus, "目前没有需要特别修复的误解。");
  fill("parentStarters", ps.starters, "可以请孩子说说今天最好奇的问题。");
  $("parentIndependence").textContent = ps.independence || "暂无独立性数据。";
}

// ---------------- 导入事件 ----------------
async function acceptReport(pkg) {
  const check = validateReportPackage(pkg);
  if (!check.ok) throw new Error("学习包校验失败：" + check.errors.slice(0, 3).join("；"));
  report = check.report;
  selectedNodeId = null;
  assignSelected = new Set();
  draftAssignments = [];
  proposals = [];
  proposalsLoaded = false;
  showReport();
}

$("btnChooseReport").addEventListener("click", () => $("fileReport").click());
$("btnReplaceReport").addEventListener("click", () => $("fileReport").click());
$("fileReport").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const pkg = await readFileJson(file, PACKAGE_MAX_BYTES);
    await acceptReport(pkg);
    toast(`已导入 ${report.learner.name} 的学习包。`, "ok");
  } catch (err) {
    toast(err.message, "error", 4600);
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
    toast("已载入本机学习包（演示）。跨设备时请用“导入学生学习包”。", "ok", 4200);
  } catch (err) {
    toast(err.message, "error", 4600);
  } finally {
    btn.disabled = false;
  }
});
$("btnPrint").addEventListener("click", () => window.print());
$("btnFillTemplate").addEventListener("click", fillTemplate);
$("btnAddAssignment").addEventListener("click", addAssignment);
$("btnExportPack").addEventListener("click", exportPack);
$("btnRefreshProposals").addEventListener("click", loadProposals);
$("btnEink").addEventListener("click", () => {
  const on = eink.toggle();
  $("btnEink").textContent = on ? "墨水屏：开" : "墨水屏";
  $("btnEink").setAttribute("aria-pressed", String(on));
  toast(on ? "已切换墨水屏模式。" : "已退出墨水屏模式。", "info", 2000);
});
$("btnEink").textContent = eink.on ? "墨水屏：开" : "墨水屏";
$("btnEink").setAttribute("aria-pressed", String(eink.on));

showImport();
// 演示 / 截图入口：teacher.html?demo=1 自动载入本机学习包（跨设备仍用文件导入）。
if (new URLSearchParams(location.search).get("demo") === "1") $("btnLoadLocal").click();
