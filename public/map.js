import { renderGraph } from "./graph-view.js";
import {
  h, api, fmtDate, downloadJson, readFileJson, toast,
  STATE_LABELS, SOURCE_LABELS, OUTCOME_LABELS, SUBJECT_LABELS, TYPE_LABELS, TASK_LABELS,
  stateChip, sourceText, outcomeText, initEink, openDialog, closeDialog, scorePercent,
} from "./p0-ui.js";
import { validateAssignmentPack, PACKAGE_MAX_BYTES } from "./p0-validate.js";

const $ = (id) => document.getElementById(id);
const eink = initEink();

let graph = null;
let activeId = null;
let subject = "all";
let stateFilter = "all";
let currentDetail = null;
let reviewCtx = null;
let noteEditing = null;

const graphCanvas = $("graphCanvas");
const nodeList = $("nodeList");
const overlay = $("overlay");
const drawer = $("nodeDrawer");
const drawerContent = $("drawerContent");
const reviewDialog = $("reviewDialog");
const noteDialog = $("noteDialog");

function drawerOpen() { return !drawer.classList.contains("hidden"); }

function setLoading(text) {
  graphCanvas.replaceChildren(h("p", { class: "gv-empty" }, text));
}

function renderAll() {
  if (!graph) return;
  renderStats();
  renderGraphCanvas();
  renderNodeList();
  renderReview();
  renderRecent();
  document.querySelectorAll("#subjectFilter button").forEach((b) => b.classList.toggle("active", b.dataset.subject === subject));
  $("stateFilter").value = stateFilter;
}

function renderStats() {
  const c = graph.summary.concepts;
  const cards = [
    { num: `${c.explored}/${c.total}`, label: "已探索概念", hint: "留下过作答、实验或解释记录", cls: "" },
    { num: c.mastered, label: "基本掌握及以上", hint: "需要引导课表现，不只看自评", cls: "good" },
    { num: c.needsRepair, label: "需修复误解", hint: "误解单独建模，不靠总分掩盖", cls: c.needsRepair ? "alert" : "" },
    { num: c.pendingCount, label: "待确认建议", hint: "开放解释只给建议，确认后才计分", cls: c.pendingCount ? "pending" : "" },
  ];
  $("heroStats").replaceChildren(...cards.map((x) => h("div", { class: `stat-card ${x.cls}` },
    h("div", { class: "num" }, String(x.num)),
    h("div", { class: "label" }, x.label),
    h("div", { class: "hint" }, x.hint),
  )));
}

function renderGraphCanvas() {
  if (!graph) return;
  renderGraph(graphCanvas, graph, { activeId, subject, stateFilter, onSelect: handleSelect });
}

function matchesState(node) {
  if (stateFilter === "all") return true;
  if (node.type === "method" || node.type === "note") return false;
  const st = graph.states[node.id]?.state || "unseen";
  if (stateFilter === "attention") return ["misconception", "insufficient", "emerging"].includes(st);
  if (stateFilter === "mastered") return ["secure", "transfer"].includes(st);
  if (stateFilter === "due") {
    if (st === "misconception") return true;
    const due = graph.states[node.id]?.dueAt;
    return !!(due && new Date(due) <= new Date());
  }
  return true;
}

function renderNodeList() {
  if (!graph) return;
  const rows = [];
  const official = graph.nodes.filter((n) => {
    if (subject === "all") return true;
    if (subject === "cross") return n.type === "method";
    return n.subject === subject || n.type === "method";
  });
  for (const n of official) {
    if (!matchesState(n)) continue;
    const st = graph.states[n.id]?.state || "unseen";
    rows.push(h("button", { class: "node-row", type: "button", onclick: () => handleSelect(n.id) },
      h("div", { class: "node-row-top" },
        h("span", { class: "node-row-title" }, n.title),
        n.type === "method" ? h("span", { class: "chip plain" }, "跨学科方法") : stateChip(st),
      ),
      h("div", { class: "node-row-summary" }, `${SUBJECT_LABELS[n.subject] || n.subject} · ${TYPE_LABELS[n.type] || n.type}${n.summary ? " · " + n.summary : ""}`),
    ));
  }
  const notes = graph.personalNotes.filter((n) => {
    if (stateFilter !== "all") return false;
    if (subject === "cross") return false;
    if (subject === "all") return true;
    return n.subject === subject || (n.links || []).some((id) => graph.nodes.find((x) => x.id === id)?.subject === subject);
  });
  for (const n of notes) {
    rows.push(h("button", { class: "node-row", type: "button", onclick: () => handleSelect("note:" + n.id) },
      h("div", { class: "node-row-top" }, h("span", { class: "node-row-title" }, n.title), h("span", { class: "chip plain" }, "个人笔记")),
      h("div", { class: "node-row-summary" }, String(n.content || "").slice(0, 90)),
    ));
  }
  nodeList.replaceChildren(...(rows.length ? rows : [h("div", { class: "empty" }, "当前筛选下没有节点。")]));
}

function renderReview() {
  if (!graph) return;
  const q = graph.reviewQueue;
  $("reviewCount").textContent = String(q.counts.total);
  $("reviewSub").textContent = q.counts.assignments
    ? `老师布置 ${q.counts.assignments} 个，系统建议 ${q.counts.recommendations} 个。`
    : "老师布置优先，其次修复误解与到期复习。";
  if (!q.items.length) {
    $("reviewQueue").replaceChildren(h("div", { class: "empty" }, "今天没有到期复习。完成一门引导课，或从地图里选一个节点开始复习。"));
    return;
  }
  $("reviewQueue").replaceChildren(...q.items.map((item) => {
    const a = item.kind === "assignment" ? item.assignment : null;
    return h("div", { class: `review-item ${a ? "assignment" : ""}` },
      h("div", { class: "review-top" },
        h("span", { class: "review-kicker" }, a ? `老师布置 · ${TASK_LABELS[a.taskType] || "复习"}` : "系统建议"),
        a?.dueAt ? h("span", { class: "review-due" }, `截止 ${fmtDate(a.dueAt)}`) : null,
      ),
      h("div", { class: "review-title" }, item.title),
      h("div", { class: "review-reason" }, item.reason),
      h("div", { class: "review-actions" },
        h("span", { class: "review-due" }, a ? "完成后回传学习包给老师" : "约 1–2 分钟"),
        h("button", { class: "btn small primary", type: "button", onclick: () => startReview(item) }, "开始复习"),
      ),
    );
  }));
}

function renderRecent() {
  if (!graph) return;
  const items = graph.recentEvidence || [];
  if (!items.length) {
    $("recentEvidence").replaceChildren(h("li", { class: "empty" }, "还没有学习证据。去完成一门引导课，这里就会出现你的作答与解释。"));
    return;
  }
  $("recentEvidence").replaceChildren(...items.map((e) => h("li", {},
    h("button", { class: "recent-button", type: "button", onclick: () => handleSelect(e.conceptId) },
      h("div", { class: "recent-title" }, e.nodeTitle),
      e.quote ? h("div", { class: "recent-quote" }, e.quote) : null,
      h("div", { class: "recent-meta" },
        h("span", {}, outcomeText(e)),
        e.status === "suggested" ? h("span", { class: "mini-tag pending" }, "待确认") : null,
        h("span", {}, fmtDate(e.createdAt)),
      ),
    ),
  )));
}

function openDrawer() {
  overlay.classList.remove("hidden");
  drawer.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeDrawer() {
  overlay.classList.add("hidden");
  drawer.classList.add("hidden");
  document.body.style.overflow = "";
  activeId = null;
  currentDetail = null;
  renderGraphCanvas();
  renderNodeList();
}

function drawerHead(eyebrow, title, summary, meta = []) {
  return h("div", { class: "drawer-head" },
    h("div", {},
      h("p", { class: "eyebrow" }, eyebrow),
      h("h2", { class: "detail-title", id: "drawerTitle" }, title),
      summary ? h("p", { class: "detail-summary" }, summary) : null,
      meta.length ? h("div", { class: "detail-meta" }, ...meta) : null,
    ),
    h("button", { class: "icon-btn", type: "button", "aria-label": "关闭", onclick: closeDrawer }, "×"),
  );
}

function evidenceItem(e, { allowConfirm = true } = {}) {
  const pending = e.status === "suggested";
  const history = ["rejected", "superseded"].includes(e.status) || e.sourceType === "exposure";
  const statusBadge = pending ? h("span", { class: "mini-tag pending" }, "待确认")
    : e.status === "rejected" ? h("span", { class: "mini-tag bad" }, "已忽略")
      : e.status === "superseded" ? h("span", { class: "mini-tag" }, "已更新")
        : e.sourceType === "exposure" ? h("span", { class: "mini-tag" }, "探索")
          : h("span", { class: "mini-tag" }, "已确认");
  const actions = [];
  if (pending && allowConfirm) {
    actions.push(h("button", { class: "btn small primary", type: "button", onclick: (ev) => confirmEvidence(e.id, "confirm", ev.currentTarget) }, "确认计入"));
    actions.push(h("button", { class: "btn small", type: "button", onclick: (ev) => confirmEvidence(e.id, "reject", ev.currentTarget) }, "不采纳"));
  }
  return h("div", { class: `evidence-item ${pending ? "pending" : ""} ${history ? "history" : ""}` },
    h("div", { class: "evidence-head" },
      h("span", { class: "evidence-source" }, sourceText(e)),
      h("span", { class: "evidence-badges" },
        h("span", { class: "chip plain" }, outcomeText(e)),
        statusBadge,
      ),
    ),
    e.quote ? h("p", { class: "evidence-quote" }, e.quote) : null,
    e.suggestion?.text ? h("p", { class: "evidence-suggestion" }, `建议：${e.suggestion.text}`) : null,
    actions.length ? h("div", { class: "evidence-actions" }, ...actions) : null,
    h("div", { class: "evidence-meta" },
      h("span", {}, fmtDate(e.createdAt, true)),
      e.independence === "after_feedback" ? h("span", {}, "反馈后修正") : null,
      e.independence === "independent" ? h("span", {}, "独立作答") : null,
      e.independence === "self_report" ? h("span", {}, "自评/自述") : null,
      e.decidedBy ? h("span", {}, `${e.decidedBy === "teacher" ? "老师" : "我"}已处理`) : null,
    ),
  );
}

function renderOfficialDrawer(detail) {
  const n = detail.node;
  const st = detail.state || { state: "unseen", label: STATE_LABELS.unseen };
  const meaningful = (detail.evidence || []).filter((e) => e.sourceType !== "exposure" && !["rejected", "superseded"].includes(e.status));
  const historyItems = (detail.evidence || []).filter((e) => e.sourceType === "exposure" || ["rejected", "superseded"].includes(e.status));
  const meta = [
    h("span", { class: `chip subject-${n.subject}` }, SUBJECT_LABELS[n.subject] || n.subject),
    h("span", { class: "chip plain" }, TYPE_LABELS[n.type] || n.type),
    n.stage ? h("span", { class: "chip plain" }, n.stage) : null,
    h("span", { class: "chip plain" }, "官方知识库"),
  ];

  const isMisNode = n.type === "misconception";
  const banner = n.type === "method"
    ? h("div", { class: "state-banner" },
      h("div", { class: "state-banner-top" }, h("span", { class: "state-label" }, "跨学科方法"), h("span", { class: "chip plain" }, "不单独计掌握度")),
      h("p", { class: "state-banner-note" }, "它把不同学科里可迁移的思考方式连起来。方法本身不单独计掌握度；看它连接到的概念证据。"),
    )
    : h("div", { class: `state-banner state-${st.state}` },
      h("div", { class: "state-banner-top" },
        stateChip(st.state, st.label),
        h("span", { class: "state-banner-note", style: "margin:0" }, isMisNode ? `${st.evidenceCount} 条触发/纠正记录` : `${st.evidenceCount} 条证据 · 置信度 ${scorePercent(st.confidence)}%`),
      ),
      isMisNode ? null : h("div", { class: "meter" },
        h("div", { class: "meter-row" }, h("span", {}, "证据得分（仅已确认证据）"), h("span", {}, `${scorePercent(st.score)}%`)),
        h("div", { class: "meter-track" }, h("div", { class: "meter-fill", style: `width:${scorePercent(st.score)}%` })),
      ),
      st.pendingCount > 0 ? h("p", { class: "state-banner-note" }, `还有 ${st.pendingCount} 条待确认建议；确认前不计入掌握估计。`) : null,
      !isMisNode && st.state === "misconception" ? h("p", { class: "state-banner-note" }, "虽然已有部分正确证据，但关联误解仍处于激活态；先修复误解，再累计掌握证据。") : null,
      isMisNode && st.resolutionCount > 0 ? h("p", { class: "state-banner-note" }, `已经纠正 ${st.resolutionCount} 次；还需 1 次间隔复习或老师确认才能解除。`) : null,
      isMisNode && st.state === "misconception" && st.resolutionCount === 0 ? h("p", { class: "state-banner-note" }, "误解单独建模：需要 2 次间隔纠正，或 1 次老师确认，才能解除。") : null,
      st.resolvedBy ? h("p", { class: "state-banner-note" }, `误解已解除（${st.resolvedBy === "teacher" ? "老师确认" : "间隔复习"}）。`) : null,
      h("p", { class: "state-banner-note" }, "这是建议式诊断：每条判断都能点回证据；自评和待确认建议不能单独让概念达到“基本掌握”。"),
    );

  const rubric = (n.rubric || []).length
    ? h("div", {},
      h("p", { class: "section-title" }, "掌握标准 · 可观察的证据"),
      h("ul", { class: "criteria-list" }, ...n.rubric.map((r) => h("li", {}, r.criterion))),
    )
    : null;

  const evidenceSection = h("div", {},
    h("p", { class: "section-title" }, `证据账本 · ${meaningful.length} 条`),
    meaningful.length
      ? h("div", { class: "evidence-list" }, ...meaningful.map((e) => evidenceItem(e)))
      : h("div", { class: "empty" }, n.type === "method" ? "方法节点没有单独的掌握证据。" : "还没有已确认的证据。完成引导课或做一次复习后，这里会出现记录。"),
    historyItems.length
      ? h("details", { class: "history-box" },
        h("summary", {}, `探索记录与已处理记录（${historyItems.length}）`),
        h("div", { class: "evidence-list", style: "margin-top:8px" }, ...historyItems.map((e) => evidenceItem(e, { allowConfirm: false }))),
      )
      : null,
  );

  const relationLabel = (r) => {
    if (r.type === "prerequisite") return r.direction === "out" ? "后续" : "先修";
    if (r.type === "cross") return r.direction === "out" ? "方法" : "来自";
    if (r.type === "confusable") return "易混";
    if (r.type === "targets") return r.direction === "out" ? "指向" : "误解";
    return r.type;
  };
  const relatedRows = (detail.related || []).map((r) => h("button", { class: "related-item", type: "button", onclick: () => handleSelect(r.other.id) },
    h("span", {}, r.other.title),
    h("span", { class: "related-kind" }, `${relationLabel(r)}${r.relation ? " · " + r.relation : ""}`),
  ));
  const backlinks = (detail.backlinks || []).filter((b) => !(detail.related || []).some((r) => r.other.id === b.from));
  for (const b of backlinks) {
    relatedRows.push(h("button", { class: "related-item", type: "button", onclick: () => handleSelect(b.from) },
      h("span", {}, b.title), h("span", { class: "related-kind" }, "反链"),
    ));
  }
  const relatedSection = h("div", {},
    h("p", { class: "section-title" }, "关联节点"),
    relatedRows.length ? h("div", { class: "related-list" }, ...relatedRows) : h("div", { class: "empty" }, "暂无关联节点。"),
  );

  drawerContent.replaceChildren(
    drawerHead(`${TYPE_LABELS[n.type] || n.type} · ${SUBJECT_LABELS[n.subject] || n.subject}`, n.title, n.summary, meta),
    h("div", { class: "drawer-body" }, banner, rubric, evidenceSection, relatedSection),
    h("div", { class: "drawer-foot" },
      n.type !== "method"
        ? h("button", { class: "btn primary", type: "button", onclick: () => openReviewForNode(n) }, "复习这个概念")
        : null,
      h("button", { class: "btn", type: "button", onclick: () => openNoteDialog({ linkId: n.id }) }, "写笔记并关联"),
    ),
  );
}

async function refreshDetail() {
  if (!activeId || activeId.startsWith("note:")) return;
  const id = activeId;
  try {
    const detail = await api(`/api/graph/node/${encodeURIComponent(id)}`);
    if (activeId !== id) return;
    currentDetail = detail;
    renderOfficialDrawer(detail);
  } catch (e) {
    toast(e.message, "error");
  }
}

async function handleSelect(id) {
  activeId = id;
  renderGraphCanvas();
  renderNodeList();
  openDrawer();
  if (id.startsWith("note:")) {
    renderNoteDrawer(id.slice(5));
    return;
  }
  drawerContent.replaceChildren(h("div", { class: "drawer-loading" }, "正在翻开证据账本…"));
  try {
    const detail = await api(`/api/graph/node/${encodeURIComponent(id)}`);
    if (activeId !== id) return;
    currentDetail = detail;
    renderOfficialDrawer(detail);
  } catch (e) {
    drawerContent.replaceChildren(h("div", { class: "drawer-loading" }, e.message));
  }
}

async function confirmEvidence(evidenceId, decision, btn) {
  if (btn) btn.disabled = true;
  try {
    await api("/api/evidence/confirm", { method: "POST", body: { evidenceId, decision, by: "learner" } });
    toast(decision === "confirm" ? "已确认计入证据。" : "已不采纳这条建议。", "ok");
    await loadGraph({ silent: true });
  } catch (e) {
    toast(e.message, "error");
    if (btn) btn.disabled = false;
  }
}

// ---------------- 个人笔记 ----------------
function renderNoteDrawer(noteId) {
  const n = graph.personalNotes.find((x) => x.id === noteId);
  if (!n) { closeDrawer(); return; }
  const linkRows = (n.links || []).map((id) => {
    const target = graph.nodes.find((x) => x.id === id);
    return target ? h("button", { class: "related-item", type: "button", onclick: () => handleSelect(target.id) },
      h("span", {}, target.title), h("span", { class: "related-kind" }, "关联"),
    ) : null;
  }).filter(Boolean);
  const canPropose = ["physics", "chemistry", "history"].includes(n.subject);
  drawerContent.replaceChildren(
    drawerHead("个人笔记 · 个人层", n.title, "这张笔记属于你，不参与官方掌握度；可以提议收录到官方知识库，由老师审核。", [
      h("span", { class: `chip subject-${n.subject}` }, SUBJECT_LABELS[n.subject] || n.subject),
      h("span", { class: "chip plain" }, "不参与官方掌握度"),
    ]),
    h("div", { class: "drawer-body" },
      h("div", {}, h("p", { class: "section-title" }, "笔记内容"), h("p", { class: "note-body" }, n.content || "（暂无内容）")),
      h("div", {},
        h("p", { class: "section-title" }, "关联的官方节点"),
        linkRows.length ? h("div", { class: "related-list" }, ...linkRows) : h("div", { class: "empty" }, "还没有关联官方节点。"),
      ),
    ),
    h("div", { class: "drawer-foot" },
      h("button", { class: "btn primary", type: "button", disabled: !canPropose, title: canPropose ? "" : "请先把笔记学科改为物理/化学/历史", onclick: (ev) => proposeNote(n, ev.currentTarget) }, "提议收录到官方库"),
      h("button", { class: "btn", type: "button", onclick: () => openNoteDialog({ note: n }) }, "编辑"),
      h("button", { class: "btn danger", type: "button", onclick: () => deleteNote(n) }, "删除"),
    ),
  );
}

async function proposeNote(note, btn) {
  if (btn) btn.disabled = true;
  try {
    await api(`/api/personal-notes/${encodeURIComponent(note.id)}/propose`, { method: "POST", body: { rationale: "学生根据个人笔记提议收录到官方知识库。" } });
    toast("已提交给老师审核；通过后会成为官方知识卡。", "ok", 4200);
  } catch (e) {
    toast(e.message, "error", 4200);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function deleteNote(note) {
  if (!window.confirm(`删除个人笔记“${note.title}”？此操作不可恢复。`)) return;
  try {
    await api(`/api/personal-notes/${encodeURIComponent(note.id)}`, { method: "DELETE" });
    toast("笔记已删除。", "ok");
    closeDrawer();
    await loadGraph({ silent: true });
  } catch (e) { toast(e.message, "error"); }
}

function openNoteDialog({ note = null, linkId = null } = {}) {
  noteEditing = note;
  $("noteDialogTitle").textContent = note ? "编辑个人笔记" : "写一条笔记";
  $("noteTitle").value = note?.title || "";
  $("noteSubject").value = note?.subject || (["physics", "chemistry", "history"].includes(subject) ? subject : "chemistry");
  $("noteContent").value = note?.content || "";
  const links = new Set(note?.links || (linkId ? [linkId] : []));
  const candidates = graph.nodes;
  $("noteLinks").replaceChildren(...candidates.map((n) => h("label", { title: n.title },
    h("input", { type: "checkbox", value: n.id, checked: links.has(n.id) }),
    h("span", {}, n.title),
  )));
  openDialog(noteDialog);
  setTimeout(() => $("noteTitle").focus(), 30);
}

async function submitNote(ev) {
  ev.preventDefault();
  const action = ev.submitter?.dataset.action || "save";
  const title = $("noteTitle").value.trim();
  const subjectVal = $("noteSubject").value;
  const content = $("noteContent").value.trim();
  const links = [...$("noteLinks").querySelectorAll("input:checked")].map((x) => x.value);
  if (!title) { toast("请先写一个标题。", "error"); return; }
  if (links.length > 8) { toast("一条笔记最多关联 8 个官方节点。", "error"); return; }
  if (action === "propose" && !["physics", "chemistry", "history"].includes(subjectVal)) {
    toast("提议收录需要把学科选为物理、化学或历史之一。", "error"); return;
  }
  const body = { title, subject: subjectVal, content, links };
  try {
    let note;
    if (noteEditing) note = (await api(`/api/personal-notes/${encodeURIComponent(noteEditing.id)}`, { method: "PUT", body })).note;
    else note = (await api("/api/personal-notes", { method: "POST", body })).note;
    if (action === "propose") {
      await api(`/api/personal-notes/${encodeURIComponent(note.id)}/propose`, { method: "POST", body: { rationale: "学生根据个人笔记提议收录到官方知识库。" } });
      toast("笔记已保存并提交给老师审核。", "ok", 4200);
    } else {
      toast("笔记已保存到个人层。", "ok");
    }
    closeDialog(noteDialog);
    noteEditing = null;
    activeId = "note:" + note.id;
    await loadGraph({ silent: true });
    if (activeId) handleSelect(activeId);
  } catch (e) {
    toast(e.message, "error", 4200);
  }
}

// ---------------- 复习 ----------------
function defaultPrompt(node) {
  if (node.type === "misconception") return `“${node.title.replace(/^误解：/, "")}”为什么站不住脚？请用一个课堂证据或例子说明。`;
  return `请用自己的话解释“${node.title}”的核心意思，并举一个例子或证据。`;
}

function openReview(ctx) {
  reviewCtx = ctx;
  $("reviewKind").textContent = ctx.kind || "复习";
  $("reviewTitle").textContent = ctx.title;
  $("reviewReason").textContent = ctx.reason || "";
  $("reviewPromptBox").replaceChildren(...[
    h("span", { class: "prompt-label" }, ctx.assignmentId ? "老师布置的任务" : "复习提示"),
    h("div", {}, ctx.prompt),
    ctx.successCriteria ? h("p", { class: "criteria" }, `成功标准：${ctx.successCriteria}`) : null,
  ].filter(Boolean));
  $("reviewResponse").value = "";
  document.querySelectorAll("#reviewForm input[name=selfRating]").forEach((r) => { r.checked = false; });
  $("reviewSubmit").disabled = false;
  openDialog(reviewDialog);
  setTimeout(() => $("reviewResponse").focus(), 40);
}

function openReviewForNode(node) {
  openReview({
    nodeId: node.id, assignmentId: null, title: node.title, kind: "自主复习",
    reason: "从学习地图发起；自评会计入证据，但不能单独达到“基本掌握”。",
    prompt: defaultPrompt(node), successCriteria: "",
  });
}

function startReview(item) {
  if (item.kind === "assignment") {
    const a = item.assignment;
    const node = graph.nodes.find((n) => n.id === item.nodeId);
    openReview({
      nodeId: item.nodeId, assignmentId: a.id, title: a.title,
      kind: `老师布置 · ${TASK_LABELS[a.taskType] || "复习"}`,
      reason: `${a.createdBy?.name || "老师"}布置${a.dueAt ? ` · 截止 ${fmtDate(a.dueAt)}` : ""}`,
      prompt: a.prompt, successCriteria: a.successCriteria || "",
      nodeTitle: node?.title || item.title,
    });
  } else {
    const node = graph.nodes.find((n) => n.id === item.nodeId);
    if (!node) { toast("节点不存在", "error"); return; }
    openReview({
      nodeId: node.id, assignmentId: null, title: node.title, kind: "系统建议", reason: item.reason,
      prompt: defaultPrompt(node), successCriteria: "",
    });
  }
}

async function submitReview(ev) {
  ev.preventDefault();
  if (!reviewCtx) return;
  const response = $("reviewResponse").value.trim();
  const rating = document.querySelector("#reviewForm input[name=selfRating]:checked")?.value;
  if (response.length < 2) { toast("请先写下你的回忆或解释（至少 2 个字）。", "error"); return; }
  if (!rating) { toast("请选择这次回忆的掌握程度。", "error"); return; }
  const btn = $("reviewSubmit");
  btn.disabled = true;
  try {
    const res = await api("/api/review/submit", {
      method: "POST",
      body: { nodeId: reviewCtx.nodeId, assignmentId: reviewCtx.assignmentId || null, prompt: reviewCtx.prompt || "", response, selfRating: rating },
    });
    const outcome = outcomeText(res.evidence) || "已记录";
    toast(`复习已记录：${outcome}。${reviewCtx.assignmentId ? "任务已完成，记得重新导出学习包发给老师。" : ""}`, "ok", 4200);
    closeDialog(reviewDialog);
    reviewCtx = null;
    await loadGraph({ silent: true });
  } catch (e) {
    toast(e.message, "error", 4200);
    btn.disabled = false;
  }
}

// ---------------- 导出 / 导入 ----------------
async function exportReport() {
  const btn = $("btnExport");
  btn.disabled = true;
  try {
    const pkg = await api("/api/export/report");
    downloadJson(`dynabook-learning-report-${new Date().toISOString().slice(0, 10)}.json`, pkg);
    toast("学习包已导出。把它发给老师，老师就能在自己的设备上导入查看。", "ok", 4200);
  } catch (e) {
    toast(e.message, "error");
  } finally {
    btn.disabled = false;
  }
}

async function importAssignmentFile(file) {
  try {
    const pkg = await readFileJson(file, PACKAGE_MAX_BYTES);
    const ids = new Set((graph?.nodes || []).map((n) => n.id));
    const check = validateAssignmentPack(pkg, ids);
    if (!check.ok) throw new Error(check.errors.slice(0, 3).join("；"));
    const res = await api("/api/assignments/import", { method: "POST", body: pkg });
    toast(`已导入 ${res.imported} 个任务${res.skipped ? `，${res.skipped} 个已存在` : ""}。`, "ok");
    await loadGraph({ silent: true });
  } catch (e) {
    toast(e.message, "error", 4600);
  }
}

async function loadGraph({ silent = false } = {}) {
  if (!silent && !graph) setLoading("正在整理你的学习地图…");
  try {
    graph = await api("/api/graph");
    if (activeId) {
      const officialExists = graph.nodes.some((n) => n.id === activeId);
      const noteExists = activeId.startsWith("note:") && graph.personalNotes.some((n) => "note:" + n.id === activeId);
      if (!officialExists && !noteExists) activeId = null;
    }
    renderAll();
    if (drawerOpen() && activeId) {
      if (activeId.startsWith("note:")) renderNoteDrawer(activeId.slice(5));
      else await refreshDetail();
    }
  } catch (e) {
    graphCanvas.replaceChildren(h("div", { class: "empty" }, `加载失败：${e.message}`));
    toast(e.message, "error");
  }
}

// ---------------- 事件绑定 ----------------
document.querySelectorAll("#subjectFilter button").forEach((btn) => {
  btn.addEventListener("click", () => {
    subject = btn.dataset.subject;
    renderAll();
  });
});
$("stateFilter").addEventListener("change", (e) => { stateFilter = e.target.value; renderAll(); });
$("btnSync").addEventListener("click", async () => { await loadGraph({ silent: true }); toast("已刷新。", "ok", 1600); });
$("btnExport").addEventListener("click", exportReport);
$("btnImportAssignment").addEventListener("click", () => $("fileAssignment").click());
$("fileAssignment").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (file) await importAssignmentFile(file);
  e.target.value = "";
});
$("btnNewNote").addEventListener("click", () => openNoteDialog());
$("noteForm").addEventListener("submit", submitNote);
$("noteCancel").addEventListener("click", () => closeDialog(noteDialog));
$("noteClose").addEventListener("click", () => closeDialog(noteDialog));
$("reviewForm").addEventListener("submit", submitReview);
$("reviewCancel").addEventListener("click", () => closeDialog(reviewDialog));
$("reviewClose").addEventListener("click", () => closeDialog(reviewDialog));
overlay.addEventListener("click", closeDrawer);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && drawerOpen() && !document.querySelector("dialog[open]")) closeDrawer();
});
$("btnEink").addEventListener("click", () => {
  const on = eink.toggle();
  $("btnEink").textContent = on ? "墨水屏：开" : "墨水屏";
  $("btnEink").setAttribute("aria-pressed", String(on));
  toast(on ? "已切换墨水屏模式：纯白底、无阴影、状态靠文字和线型区分。" : "已退出墨水屏模式。", "info", 2200);
});
$("btnEink").textContent = eink.on ? "墨水屏：开" : "墨水屏";
$("btnEink").setAttribute("aria-pressed", String(eink.on));

loadGraph();
