import { renderGraph, bindGraphZoom } from "./graph-view.js";
import {
  h, api, fmtDate, downloadJson, readFileJson, toast, errMsg, codeMessage, loadFailedBox,
  STATE_LABELS, SOURCE_LABELS, OUTCOME_LABELS, SUBJECT_LABELS, TYPE_LABELS, TASK_LABELS,
  stateChip, sourceText, outcomeText, initEink, openDialog, closeDialog, scorePercent,
  reviewItemView, reviewSubLine, diagElapsedValue, nodeInView,
} from "./p0-ui.js";
import { validateAssignmentPack, PACKAGE_MAX_BYTES } from "./p0-validate.js";
import { t, getLang, resolveLangFromConfig, applyI18n, switchLang } from "./i18n-p0.js";
import { renderTimeline } from "./timeline-view.js";

const $ = (id) => document.getElementById(id);
const eink = initEink();

// 给学习者看的一句话：服务端带码的可操作报错（如提案过期、复习已记过）先按码翻译成当前语言，其余照旧走 errMsg
function errText(e) { return codeMessage(e) || errMsg(e); }

// 知识库节点在界面上的标题：英文界面取卡片上的英文；没有英文的（提案收录的新卡）或图上找不到的（个人笔记）退回 "",
// 由调用处回落到手里已有的中文。知识库内容之外的东西（任务标题、证据原话、笔记）原样显示。
function titleOf(id) {
  const n = graph?.nodes?.find((x) => x.id === id);
  return n ? nodeInView(n).title : "";
}

// 只播报一句结论的小状态区（读屏用）：图谱 / 轨迹 / 诊断这些大区域不再整块播报，有了结果才在这里说一句
function announce(text) { $("pageStatus").textContent = text; }

let graph = null;
let activeId = null;
let subject = "all";
let subjectAuto = false;
let stateFilter = "all";
let currentDetail = null;
let reviewCtx = null;
let noteEditing = null;
let view = "map";
let timelineLoaded = false;
let timelineStale = true;
let timelineData = null;

const graphCanvas = $("graphCanvas");
const nodeList = $("nodeList");
const overlay = $("overlay");
const drawer = $("nodeDrawer");
const drawerContent = $("drawerContent");
const reviewDialog = $("reviewDialog");
const noteDialog = $("noteDialog");
const timelineSection = $("timelineSection");
const zoom = bindGraphZoom(graphCanvas);

function drawerOpen() { return !drawer.classList.contains("hidden"); }

function setLoading(text) {
  graphCanvas.replaceChildren(h("p", { class: "gv-empty" }, text));
}

function renderAll({ keepZoom = false } = {}) {
  if (!graph) return;
  renderStats();
  renderGraphCanvas({ keepZoom });
  renderNodeList();
  renderReview();
  renderRecent();
  document.querySelectorAll("#subjectFilter button").forEach((b) => b.classList.toggle("active", b.dataset.subject === subject));
  $("stateFilter").value = stateFilter;
}

function renderStats() {
  const c = graph.summary.concepts;
  const cards = [
    { num: `${c.explored}/${c.total}`, label: t("stat.explored"), hint: t("stat.exploredHint"), cls: "" },
    { num: c.mastered, label: t("stat.mastered"), hint: t("stat.masteredHint"), cls: "good" },
    { num: c.needsRepair, label: t("stat.needsRepair"), hint: t("stat.needsRepairHint"), cls: c.needsRepair ? "alert" : "" },
    { num: c.pendingCount, label: t("stat.pending"), hint: t("stat.pendingHint"), cls: c.pendingCount ? "pending" : "" },
  ];
  $("heroStats").replaceChildren(...cards.map((x) => h("div", { class: `stat-card ${x.cls}` },
    h("div", { class: "num" }, String(x.num)),
    h("div", { class: "label" }, x.label),
    h("div", { class: "hint" }, x.hint),
  )));
}

// keepZoom：选中 / 关闭抽屉、取数后的原地刷新——图的内容没变，保留使用者调好的缩放与平移（平板和手机上要放大才看得清）；
// 换筛选条件（图变了）才复位
function renderGraphCanvas({ keepZoom = false } = {}) {
  if (!graph) return;
  renderGraph(graphCanvas, graph, { activeId, subject, stateFilter, onSelect: handleSelect });
  if (keepZoom) zoom.apply(); else zoom.reset();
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

// 手机端卡片流：每学科一节，节点 chip + 状态徽章；桌面/平板隐藏（由 CSS 控制）。
function renderNodeList() {
  if (!graph) return;
  const stOf = (id) => graph.states[id]?.state || "unseen";
  const sections = [];
  let total = 0;
  const addSection = (title, chips, cls = "") => {
    if (!chips.length) return;
    total += chips.length;
    sections.push(h("section", { class: `node-section ${cls}` },
      h("h3", { class: "node-section-title" }, title),
      h("div", { class: "node-chips" }, ...chips),
    ));
  };
  const subjects = subject === "all" ? ["physics", "chemistry", "history"] : subject === "cross" ? [] : [subject];
  for (const s of subjects) {
    const list = graph.nodes
      .filter((n) => n.subject === s && (n.type === "concept" || n.type === "misconception") && matchesState(n))
      .sort((a, b) => (a.type === b.type ? 0 : a.type === "concept" ? -1 : 1));
    addSection(SUBJECT_LABELS[s] || s, list.map((n) => h("button", { class: "node-chip", type: "button", dataset: { nodeId: n.id }, onclick: () => handleSelect(n.id) },
      h("span", { class: "node-chip-title" }, nodeInView(n).title),
      stateChip(stOf(n.id)),
    )), `subject-${s}`);
  }
  if (subject === "all" || subject === "cross") {
    const methods = graph.nodes.filter((n) => n.type === "method");
    addSection(t("map.methodTag"), methods.map((n) => h("button", { class: "node-chip", type: "button", dataset: { nodeId: n.id }, onclick: () => handleSelect(n.id) },
      h("span", { class: "node-chip-title" }, nodeInView(n).title),
      h("span", { class: "chip plain" }, t("map.methodTag")),
    )), "methods");
  }
  if (subject !== "cross") {
    const notes = graph.personalNotes.filter((n) => {
      if (stateFilter !== "all") return false;
      if (subject === "all") return true;
      return n.subject === subject || (n.links || []).some((id) => graph.nodes.find((x) => x.id === id)?.subject === subject);
    });
    addSection(t("legend.note"), notes.map((n) => h("button", { class: "node-chip", type: "button", dataset: { nodeId: "note:" + n.id }, onclick: () => handleSelect("note:" + n.id) },
      h("span", { class: "node-chip-title" }, nodeInView(n).title),
      h("span", { class: "chip plain" }, t("map.noteTag")),
    )), "notes");
  }
  nodeList.replaceChildren(...(total ? sections : [h("div", { class: "empty" }, t("map.filterEmpty"))]));
}

function renderReview() {
  if (!graph) return;
  const q = graph.reviewQueue;
  $("reviewCount").textContent = String(q.counts.total);
  // 小标题与每条的说法都在界面上按当前语言拼（reviewSubLine / reviewItemView），不显示服务端拼好的中文理由与内部任务类型
  $("reviewSub").textContent = reviewSubLine(q);
  if (!q.items.length) {
    $("reviewQueue").replaceChildren(h("div", { class: "empty" }, t("map.reviewEmpty")));
    return;
  }
  $("reviewQueue").replaceChildren(...q.items.map((item) => {
    const a = item.kind === "assignment" ? item.assignment : null;
    const view = reviewItemView(item, graph);
    const teacherTask = Boolean(a) && view.source === "teacher";
    return h("div", { class: `review-item ${a ? "assignment" : ""}` },
      h("div", { class: "review-top" },
        // 任务的来源：老师布置的（含没写来源的旧学习包）说「老师布置」，AI 同桌生成的说「AI 同桌建议」
        h("span", { class: "review-kicker" }, a ? `${t(teacherTask ? "review.teacherAssigned" : "review.deskmateAssigned")} · ${view.task}` : t("review.systemSuggest")),
        a?.dueAt ? h("span", { class: "review-due" }, t("review.due", fmtDate(a.dueAt))) : null,
      ),
      // 任务用自己的标题；系统建议是知识库的节点，按界面语言取标题
      h("div", { class: "review-title" }, a ? item.title : (titleOf(item.nodeId) || item.title)),
      view.reason ? h("div", { class: "review-reason" }, view.reason) : null,
      h("div", { class: "review-actions" },
        // 「完成后回传学习包给老师」只对老师布置的任务说；AI 同桌建议的不用回传
        h("span", { class: "review-due" }, teacherTask ? t("review.backToTeacher") : t("review.aboutMins")),
        h("button", { class: "btn small primary", type: "button", onclick: () => startReview(item) }, t("review.start")),
      ),
    );
  }));
}

function renderRecent() {
  if (!graph) return;
  const items = graph.recentEvidence || [];
  if (!items.length) {
    $("recentEvidence").replaceChildren(h("li", { class: "empty" }, t("map.recentEmpty")));
    return;
  }
  $("recentEvidence").replaceChildren(...items.map((e) => h("li", {},
    h("button", { class: "recent-button", type: "button", onclick: () => handleSelect(e.conceptId) },
      h("div", { class: "recent-title" }, titleOf(e.conceptId) || e.nodeTitle),
      e.quote ? h("div", { class: "recent-quote" }, e.quote) : null,
      h("div", { class: "recent-meta" },
        h("span", {}, outcomeText(e)),
        e.status === "suggested" ? h("span", { class: "mini-tag pending" }, t("tag.pending")) : null,
        h("span", {}, fmtDate(e.createdAt)),
      ),
    ),
  )));
}

// 抽屉的焦点管理：打开时把焦点移进抽屉、背后的内容设为不可达（它自称 aria-modal，键盘也该进不去背后）；
// 关闭时把焦点还回触发它的元素——图与卡片流刚被重画，触发元素多半已经不在了，就按节点重新找。
let drawerOpener = null;

// 抽屉背后一律 inert；遮罩（点它关抽屉）、对话框、提示条、状态区不在其列（抽屉里还能打开对话框）
function setBackgroundInert(on) {
  for (const el of document.body.children) {
    if (el === drawer || el.id === "overlay" || el.id === "toast" || el.id === "pageStatus" || /^(SCRIPT|STYLE|DIALOG|LINK)$/.test(el.tagName)) continue;
    if (on) el.setAttribute("inert", ""); else el.removeAttribute("inert");
  }
}

function openDrawer() {
  if (!drawerOpen()) drawerOpener = document.activeElement;
  overlay.classList.remove("hidden");
  drawer.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  setBackgroundInert(true);
  // 焦点落在抽屉本身：内容还在取、之后还会整块重画，落在里面哪个控件上都会被冲掉；抽屉的名称取自里面的标题
  drawer.focus({ preventScroll: true });
}

function closeDrawer() {
  const returnTo = activeId;
  overlay.classList.add("hidden");
  drawer.classList.add("hidden");
  document.body.style.overflow = "";
  setBackgroundInert(false);
  activeId = null;
  currentDetail = null;
  renderGraphCanvas({ keepZoom: true });
  renderNodeList();
  restoreFocus(returnTo);
}

// 触发它的元素还在就回到它；不在了就在图上或卡片流里按节点找，取看得见的那个（手机上图是藏着的、桌面下卡片流是藏着的）
function restoreFocus(nodeId) {
  const visible = (el) => Boolean(el) && el.isConnected && el.getClientRects().length > 0;
  if (visible(drawerOpener) && drawerOpener !== document.body) { drawerOpener.focus({ preventScroll: true }); return; }
  if (!nodeId) return;
  const sel = `[data-node-id="${CSS.escape(nodeId)}"]`;
  const target = [graphCanvas, nodeList].map((root) => root.querySelector(sel)).find(visible);
  if (target) target.focus({ preventScroll: true });
}

// 抽屉内容整块重画后，原先落在里面某个控件上的焦点会被冲掉（掉到页面背后）：这时把焦点放回抽屉本身
function refocusDrawer() {
  if (drawerOpen() && !drawer.contains(document.activeElement)) drawer.focus({ preventScroll: true });
}

function drawerHead(eyebrow, title, summary, meta = []) {
  return h("div", { class: "drawer-head" },
    h("div", {},
      h("p", { class: "eyebrow" }, eyebrow),
      h("h2", { class: "detail-title", id: "drawerTitle" }, title),
      summary ? h("p", { class: "detail-summary" }, summary) : null,
      meta.length ? h("div", { class: "detail-meta" }, ...meta) : null,
    ),
    h("button", { class: "icon-btn", type: "button", "aria-label": t("common.close"), onclick: closeDrawer }, "×"),
  );
}

function evidenceItem(e, { allowConfirm = true } = {}) {
  const pending = e.status === "suggested";
  const history = ["rejected", "superseded"].includes(e.status) || e.sourceType === "exposure";
  const statusBadge = pending ? h("span", { class: "mini-tag pending" }, t("tag.pending"))
    : e.status === "rejected" ? h("span", { class: "mini-tag bad" }, t("tag.rejected"))
      : e.status === "superseded" ? h("span", { class: "mini-tag" }, t("tag.superseded"))
        : e.sourceType === "exposure" ? h("span", { class: "mini-tag" }, t("tag.exposure"))
          : h("span", { class: "mini-tag" }, t("tag.confirmed"));
  const actions = [];
  if (pending && allowConfirm) {
    actions.push(h("button", { class: "btn small primary", type: "button", onclick: (ev) => confirmEvidence(e.id, "confirm", ev.currentTarget) }, t("evidence.confirm")));
    actions.push(h("button", { class: "btn small", type: "button", onclick: (ev) => confirmEvidence(e.id, "reject", ev.currentTarget) }, t("evidence.reject")));
  }
  const independenceKey = { after_feedback: "independence.after_feedback", independent: "independence.independent", self_report: "independence.self_report" }[e.independence];
  return h("div", { class: `evidence-item ${pending ? "pending" : ""} ${history ? "history" : ""}` },
    h("div", { class: "evidence-head" },
      h("span", { class: "evidence-source" }, sourceText(e)),
      h("span", { class: "evidence-badges" },
        h("span", { class: "chip plain" }, outcomeText(e)),
        statusBadge,
      ),
    ),
    e.quote ? h("p", { class: "evidence-quote" }, e.quote) : null,
    e.suggestion?.text ? h("p", { class: "evidence-suggestion" }, t("evidence.suggestion", e.suggestion.text)) : null,
    actions.length ? h("div", { class: "evidence-actions" }, ...actions) : null,
    h("div", { class: "evidence-meta" },
      h("span", {}, fmtDate(e.createdAt, true)),
      independenceKey ? h("span", {}, t(independenceKey)) : null,
      e.decidedBy ? h("span", {}, t("evidence.decidedBy", e.decidedBy === "teacher" ? t("who.teacher") : t("who.me"))) : null,
    ),
  );
}

function renderOfficialDrawer(detail) {
  const n = detail.node;
  const st = detail.state || { state: "unseen", label: STATE_LABELS.unseen };
  // 标题、摘要、学段、完成标准按界面语言取（英文界面取卡片上的英文，没有英文的退回中文）
  const view = nodeInView(n);
  const meaningful = (detail.evidence || []).filter((e) => e.sourceType !== "exposure" && !["rejected", "superseded"].includes(e.status));
  const historyItems = (detail.evidence || []).filter((e) => e.sourceType === "exposure" || ["rejected", "superseded"].includes(e.status));
  const meta = [
    h("span", { class: `chip subject-${n.subject}` }, SUBJECT_LABELS[n.subject] || n.subject),
    h("span", { class: "chip plain" }, TYPE_LABELS[n.type] || n.type),
    view.stage ? h("span", { class: "chip plain" }, view.stage) : null,
    h("span", { class: "chip plain" }, t("node.officialKb")),
  ];

  const isMisNode = n.type === "misconception";
  const banner = n.type === "method"
    ? h("div", { class: "state-banner" },
      h("div", { class: "state-banner-top" }, h("span", { class: "state-label" }, t("map.methodTag")), h("span", { class: "chip plain" }, t("node.noMastery"))),
      h("p", { class: "state-banner-note" }, t("node.methodBannerNote")),
    )
    : h("div", { class: `state-banner state-${st.state}` },
      h("div", { class: "state-banner-top" },
        stateChip(st.state),
        h("span", { class: "state-banner-note", style: "margin:0" }, isMisNode ? t("node.misRecords", st.evidenceCount) : t("node.evidenceConf", st.evidenceCount, scorePercent(st.confidence))),
      ),
      isMisNode ? null : h("div", { class: "meter" },
        h("div", { class: "meter-row" }, h("span", {}, t("node.evidenceScore")), h("span", {}, `${scorePercent(st.score)}%`)),
        h("div", { class: "meter-track" }, h("div", { class: "meter-fill", style: `width:${scorePercent(st.score)}%` })),
      ),
      st.pendingCount > 0 ? h("p", { class: "state-banner-note" }, t("node.pendingMore", st.pendingCount)) : null,
      !isMisNode && st.state === "misconception" ? h("p", { class: "state-banner-note" }, t("node.misActiveNote")) : null,
      isMisNode && st.resolutionCount > 0 ? h("p", { class: "state-banner-note" }, t("node.misResolvedTimes", st.resolutionCount)) : null,
      isMisNode && st.state === "misconception" && st.resolutionCount === 0 ? h("p", { class: "state-banner-note" }, t("node.misRule")) : null,
      st.resolvedBy ? h("p", { class: "state-banner-note" }, t("node.misClearedBy", st.resolvedBy === "teacher" ? t("node.byTeacher") : t("node.byReview"))) : null,
      h("p", { class: "state-banner-note" }, t("node.disclaimer")),
    );

  const rubric = view.rubric.length
    ? h("div", {},
      h("p", { class: "section-title" }, t("node.rubricTitle")),
      h("ul", { class: "criteria-list" }, ...view.rubric.map((r) => h("li", {}, r.criterion))),
    )
    : null;

  const evidenceSection = h("div", {},
    h("p", { class: "section-title" }, t("drawer.evidenceCount", meaningful.length)),
    meaningful.length
      ? h("div", { class: "evidence-list" }, ...meaningful.map((e) => evidenceItem(e)))
      : h("div", { class: "empty" }, n.type === "method" ? t("drawer.methodNoEvidence") : t("drawer.noEvidence")),
    historyItems.length
      ? h("details", { class: "history-box" },
        h("summary", {}, t("drawer.historySummary", historyItems.length)),
        h("div", { class: "evidence-list", style: "margin-top:8px" }, ...historyItems.map((e) => evidenceItem(e, { allowConfirm: false }))),
      )
      : null,
  );

  const relationLabel = (r) => {
    if (r.type === "prerequisite") return r.direction === "out" ? t("relation.next") : t("relation.prereq");
    if (r.type === "cross") return r.direction === "out" ? t("relation.method") : t("relation.from");
    if (r.type === "confusable") return t("relation.confusable");
    if (r.type === "targets") return r.direction === "out" ? t("relation.targetsOut") : t("relation.mis");
    return r.type;
  };
  const relatedRows = (detail.related || []).map((r) => h("button", { class: "related-item", type: "button", onclick: () => handleSelect(r.other.id) },
    h("span", {}, titleOf(r.other.id) || r.other.title),
    h("span", { class: "related-kind" }, `${relationLabel(r)}${r.relation ? " · " + r.relation : ""}`),
  ));
  const backlinks = (detail.backlinks || []).filter((b) => !(detail.related || []).some((r) => r.other.id === b.from));
  for (const b of backlinks) {
    relatedRows.push(h("button", { class: "related-item", type: "button", onclick: () => handleSelect(b.from) },
      h("span", {}, titleOf(b.from) || b.title), h("span", { class: "related-kind" }, t("relation.backlink")),
    ));
  }
  const relatedSection = h("div", {},
    h("p", { class: "section-title" }, t("node.relatedTitle")),
    relatedRows.length ? h("div", { class: "related-list" }, ...relatedRows) : h("div", { class: "empty" }, t("node.relatedEmpty")),
  );

  drawerContent.replaceChildren(
    drawerHead(`${TYPE_LABELS[n.type] || n.type} · ${SUBJECT_LABELS[n.subject] || n.subject}`, view.title, view.summary, meta),
    h("div", { class: "drawer-body" }, banner, rubric, evidenceSection, relatedSection),
    h("div", { class: "drawer-foot" },
      n.type !== "method"
        ? h("button", { class: "btn primary", type: "button", onclick: () => openReviewForNode(n) }, t("node.reviewConcept"))
        : null,
      h("button", { class: "btn", type: "button", onclick: () => openNoteDialog({ linkId: n.id }) }, t("node.noteAndLink")),
    ),
  );
  refocusDrawer();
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
    toast(errText(e), "error");
  }
}

async function handleSelect(id) {
  activeId = id;
  renderGraphCanvas({ keepZoom: true });
  renderNodeList();
  openDrawer();
  if (id.startsWith("note:")) {
    renderNoteDrawer(id.slice(5));
    return;
  }
  drawerContent.replaceChildren(h("div", { class: "drawer-loading" }, t("drawer.loading")));
  try {
    const detail = await api(`/api/graph/node/${encodeURIComponent(id)}`);
    if (activeId !== id) return;
    currentDetail = detail;
    renderOfficialDrawer(detail);
  } catch (e) {
    drawerContent.replaceChildren(h("div", { class: "drawer-loading" }, errText(e)));
  }
}

async function confirmEvidence(evidenceId, decision, btn) {
  if (btn) btn.disabled = true;
  try {
    await api("/api/evidence/confirm", { method: "POST", body: { evidenceId, decision, by: "learner" } });
    toast(decision === "confirm" ? t("evidence.confirmToast") : t("evidence.rejectToast"), "ok");
    await loadGraph({ silent: true });
  } catch (e) {
    toast(errText(e), "error");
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
      h("span", {}, target.title), h("span", { class: "related-kind" }, t("note.linkKind")),
    ) : null;
  }).filter(Boolean);
  const canPropose = ["physics", "chemistry", "history"].includes(n.subject);
  drawerContent.replaceChildren(
    drawerHead(t("note.personalEyebrow"), n.title, t("note.personalSummary"), [
      h("span", { class: `chip subject-${n.subject}` }, SUBJECT_LABELS[n.subject] || n.subject),
      h("span", { class: "chip plain" }, t("note.noMastery")),
    ]),
    h("div", { class: "drawer-body" },
      h("div", {}, h("p", { class: "section-title" }, t("note.content")), h("p", { class: "note-body" }, n.content || t("note.emptyContent"))),
      h("div", {},
        h("p", { class: "section-title" }, t("note.linkedNodes")),
        linkRows.length ? h("div", { class: "related-list" }, ...linkRows) : h("div", { class: "empty" }, t("note.noLinks")),
      ),
    ),
    h("div", { class: "drawer-foot" },
      h("button", { class: "btn primary", type: "button", disabled: !canPropose, title: canPropose ? "" : t("note.proposeDisabled"), onclick: (ev) => proposeNote(n, ev.currentTarget) }, t("note.propose")),
      h("button", { class: "btn", type: "button", onclick: () => openNoteDialog({ note: n }) }, t("note.edit")),
      h("button", { class: "btn danger", type: "button", onclick: () => deleteNote(n) }, t("note.delete")),
    ),
  );
  refocusDrawer();
}

async function proposeNote(note, btn) {
  if (btn) btn.disabled = true;
  try {
    await api(`/api/personal-notes/${encodeURIComponent(note.id)}/propose`, { method: "POST", body: { rationale: "学生根据个人笔记提议收录到官方知识库。" } });
    toast(t("note.proposedToast"), "ok", 4200);
  } catch (e) {
    toast(errText(e), "error", 4200);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function deleteNote(note) {
  if (!window.confirm(t("note.deleteConfirm", note.title))) return;
  try {
    await api(`/api/personal-notes/${encodeURIComponent(note.id)}`, { method: "DELETE" });
    toast(t("note.deleted"), "ok");
    closeDrawer();
    await loadGraph({ silent: true });
  } catch (e) { toast(errText(e), "error"); }
}

function openNoteDialog({ note = null, linkId = null } = {}) {
  noteEditing = note;
  $("noteDialogTitle").textContent = note ? t("note.dialogEdit") : t("note.dialogNew");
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
  if (!title) { toast(t("note.errNoTitle"), "error"); return; }
  if (links.length > 8) { toast(t("note.errTooManyLinks"), "error"); return; }
  if (action === "propose" && !["physics", "chemistry", "history"].includes(subjectVal)) {
    toast(t("note.errSubject"), "error"); return;
  }
  const body = { title, subject: subjectVal, content, links };
  try {
    let note;
    if (noteEditing) note = (await api(`/api/personal-notes/${encodeURIComponent(noteEditing.id)}`, { method: "PUT", body })).note;
    else note = (await api("/api/personal-notes", { method: "POST", body })).note;
    if (action === "propose") {
      await api(`/api/personal-notes/${encodeURIComponent(note.id)}/propose`, { method: "POST", body: { rationale: "学生根据个人笔记提议收录到官方知识库。" } });
      toast(t("note.msgProposed"), "ok", 4200);
    } else {
      toast(t("note.msgSaved"), "ok");
    }
    closeDialog(noteDialog);
    noteEditing = null;
    activeId = "note:" + note.id;
    await loadGraph({ silent: true });
    if (activeId) handleSelect(activeId);
  } catch (e) {
    toast(errText(e), "error", 4200);
  }
}

// ---------------- 复习 ----------------
function defaultPrompt(node) {
  const title = nodeInView(node).title;
  if (node.type === "misconception") return t("prompt.misconception", title.replace(/^(误解：|Misconception: )/, ""));
  return t("prompt.explain", title);
}

function openReview(ctx) {
  reviewCtx = ctx;
  $("reviewKind").textContent = ctx.kind || t("review.kind");
  $("reviewTitle").textContent = ctx.title;
  $("reviewReason").textContent = ctx.reason || "";
  $("reviewPromptBox").replaceChildren(...[
    h("span", { class: "prompt-label" }, ctx.assignmentId ? t("review.assignmentTask") : t("review.promptLabel")),
    h("div", {}, ctx.prompt),
    ctx.successCriteria ? h("p", { class: "criteria" }, t("review.successCriteria", ctx.successCriteria)) : null,
  ].filter(Boolean));
  $("reviewResponse").value = "";
  document.querySelectorAll("#reviewForm input[name=selfRating]").forEach((r) => { r.checked = false; });
  $("reviewSubmit").disabled = false;
  openDialog(reviewDialog);
  setTimeout(() => $("reviewResponse").focus(), 40);
}

function openReviewForNode(node) {
  openReview({
    nodeId: node.id, assignmentId: null, title: nodeInView(node).title, kind: t("review.selfKind"),
    reason: t("review.selfReason"),
    prompt: defaultPrompt(node), successCriteria: "",
  });
}

function startReview(item) {
  // 抬头、理由都按当前语言在界面上拼：任务的来源看 createdBy（AI 同桌生成的说「AI 同桌建议」，不说「老师布置」）
  const view = reviewItemView(item, graph);
  if (item.kind === "assignment") {
    const a = item.assignment;
    const node = graph.nodes.find((n) => n.id === item.nodeId);
    const desk = view.source === "deskmate";
    openReview({
      nodeId: item.nodeId, assignmentId: a.id, title: a.title, source: view.source,
      kind: desk ? t("review.deskmateKind", view.task) : t("review.teacherKind", view.task),
      reason: desk ? t("review.deskmateReason") : t("review.teacherReason", a.createdBy?.name || t("review.teacherName"), a.dueAt ? fmtDate(a.dueAt) : ""),
      prompt: a.prompt, successCriteria: a.successCriteria || "",
      nodeTitle: node?.title || item.title,
    });
  } else {
    const node = graph.nodes.find((n) => n.id === item.nodeId);
    if (!node) { toast(t("review.nodeMissing"), "error"); return; }
    openReview({
      nodeId: node.id, assignmentId: null, title: nodeInView(node).title, kind: t("review.systemKind"), reason: view.reason,
      prompt: defaultPrompt(node), successCriteria: "",
    });
  }
}

// 提交复习后，让刚记下的那条证据进入视野：「最近证据」排在今日复习下面，电脑 / 平板布局里常在屏幕外。
// 已经看得见就不动；手机单列布局不滚（提交后多半要接着复习下一项）；墨水屏与「减少动态效果」下直接跳到位，不做平滑滚动。
function revealRecentEvidence() {
  if (window.innerWidth <= 768) return;
  const first = $("recentEvidence").querySelector("li");
  if (!first) return;
  const box = first.getBoundingClientRect();
  if (box.top >= 0 && box.bottom <= window.innerHeight) return;
  try { first.scrollIntoView({ block: "center", behavior: prefersMotion() ? "smooth" : "auto" }); }
  catch { first.scrollIntoView({ block: "center" }); }
}

async function submitReview(ev) {
  ev.preventDefault();
  if (!reviewCtx) return;
  const response = $("reviewResponse").value.trim();
  const rating = document.querySelector("#reviewForm input[name=selfRating]:checked")?.value;
  if (response.length < 2) { toast(t("review.errShort"), "error"); return; }
  if (!rating) { toast(t("review.errNoRating"), "error"); return; }
  const btn = $("reviewSubmit");
  btn.disabled = true;
  try {
    const res = await api("/api/review/submit", {
      method: "POST",
      body: { nodeId: reviewCtx.nodeId, assignmentId: reviewCtx.assignmentId || null, prompt: reviewCtx.prompt || "", response, selfRating: rating },
    });
    const outcome = outcomeText(res.evidence) || t("review.recordedFallback");
    const hasTask = Boolean(reviewCtx.assignmentId);
    // 服务端说这次没完成任务（写了「不知道」或自评「还不稳」）：如实说「还没完成」——证据照常入账，任务留在今日复习。
    // 只认服务端明确给的 notYet：老版本服务端的响应里没有这个字段，照旧按「有没有任务」说。
    const notDone = hasTask && res.notYet === true;
    // AI 同桌建议的任务完成了不用说「重新导出学习包发给老师」
    const deskTask = hasTask && reviewCtx.source === "deskmate";
    toast(notDone ? t("review.recordedNotYet", outcome) : deskTask ? t("review.recordedDeskmate", outcome) : t("review.recorded", outcome, hasTask), "ok", 4200);
    closeDialog(reviewDialog);
    reviewCtx = null;
    await loadGraph({ silent: true });
    revealRecentEvidence();
  } catch (e) {
    toast(errText(e), "error", 4200);
    btn.disabled = false;
  }
}

// ---------------- 学情诊断（AI 同桌） ----------------
// 点按钮 → 请服务端跑一遍诊断（汇总记录 → 诊断 → 逐条核对依据 → 排复习顺序）→ 在首屏下方画一张卡。
// 卡片只展示：点了「加入任务清单」，才把服务端给的任务包交给现有的任务导入接口；「仅保留本次报告」什么都不动。
// 失败时服务端回 { ok:false, reason, error }，这里按 reason 挑学习者语言的中英文案，原始报错只进 console。
const DIAG_DAYS = 7;
const DIAG_CLIENT_TIMEOUT_MS = 75000;
const DIAG_ERR_KEY = { noKey: "diag.errNoKey", timeout: "diag.errTimeout", network: "diag.errNetwork", failed: "diag.errFailed" };
const diagOpenEvidence = new Set();   // 展开着的证据块（按知识点记），重画卡片时保持展开
let diag = { status: "idle", result: null, error: null, added: false, kept: false };
let diagTicker = null;
let diagAbort = null;
let diagRun = 0;

function diagHead(title, demo) {
  return h("div", { class: "diag-head" },
    h("div", { class: "diag-head-text" },
      h("p", { class: "eyebrow" }, t("diag.eyebrow")),
      h("h2", { class: "diag-title", id: "diagTitle" }, title),
      demo ? h("span", { class: "mini-tag diag-demo-tag" }, t("diag.demoTag")) : null,
    ),
    h("button", { class: "icon-btn", type: "button", "aria-label": t("diag.close"), title: t("diag.close"), onclick: closeDiag }, "×"),
  );
}

async function requestDiagnose() {
  const ac = new AbortController();
  diagAbort = ac;
  const timer = setTimeout(() => ac.abort(new DOMException("timeout", "TimeoutError")), DIAG_CLIENT_TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetch("/api/agent/diagnose", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ days: DIAG_DAYS, lang: getLang() }), signal: ac.signal,
      });
    } catch (e) {
      if (e?.name === "AbortError") throw e;   // 收起卡片时自己取消的
      // 等满 75 秒自己掐断的也原样抛出：这是「想得太久」，不是连不上服务——外层按超时给「再试一次」，而不是让人去启动 Dynabook
      if (e?.name === "TimeoutError") throw e;
      // 连不上服务（多半是没启动）：与地图其余部分同一句话，浏览器原始报错只进 console
      console.warn("[diagnose] 连不上服务：", e?.message || e);
      throw Object.assign(new Error(t("err.offline")), { reason: "network" });
    }
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok || !data || data.ok !== true) {
      console.warn("[diagnose]", res.status, data?.reason || "", data?.error || "");
      const e = new Error(data?.error || "diagnose failed");
      e.reason = data?.reason || "failed";
      throw e;
    }
    return data;
  } finally {
    clearTimeout(timer);
    if (diagAbort === ac) diagAbort = null;
  }
}

function stopDiagTicker() {
  if (diagTicker) { clearInterval(diagTicker); diagTicker = null; }
}

async function startDiagnose() {
  if (diag.status === "loading") return;
  const run = ++diagRun;
  const startedAt = Date.now();
  const btn = $("btnDiagnose");
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  diagOpenEvidence.clear();
  diag = { status: "loading", result: null, error: null, added: false, kept: false };
  renderDiag();
  diagPanel().focus({ preventScroll: true });
  diagPanel().scrollIntoView({ block: "start", behavior: prefersMotion() ? "smooth" : "auto" });
  try {
    const result = await requestDiagnose();
    if (run !== diagRun) return;
    diag = { status: "done", result, error: null, added: false, kept: false, elapsedMs: Date.now() - startedAt };
  } catch (e) {
    if (run !== diagRun) return;
    console.warn("[diagnose] failed:", e?.name || "", e?.reason || "", e?.message || "");
    const reason = e?.name === "TimeoutError" ? "timeout" : (typeof e?.reason === "string" && e.reason in DIAG_ERR_KEY ? e.reason : "failed");
    diag = { status: "error", result: null, error: { reason }, added: false, kept: false };
  } finally {
    // 只有最新的一次诊断才收尾：中途收起（或收起后又点了一次）时，按钮与计时器已由 closeDiag / 新一次诊断接管
    if (run === diagRun) {
      stopDiagTicker();
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
      renderDiag();
    }
  }
}

function prefersMotion() {
  return !eink.on && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

function closeDiag() {
  diagRun++;
  stopDiagTicker();
  diagAbort?.abort();
  diagAbort = null;
  diag = { status: "idle", result: null, error: null, added: false, kept: false };
  const btn = $("btnDiagnose");
  btn.disabled = false;
  btn.removeAttribute("aria-busy");
  renderDiag();
}

function diagPanel() { return $("diagPanel"); }

function renderDiag() {
  const panel = diagPanel();
  if (!panel) return;
  if (diag.status === "idle") { panel.classList.add("hidden"); panel.replaceChildren(); return; }
  panel.classList.remove("hidden");
  const title = t("diag.title", DIAG_DAYS);
  if (diag.status === "loading") panel.replaceChildren(diagHead(t("diag.loading", DIAG_DAYS)), diagLoadingBody());
  // 没 Key 时重试没有意义（先去设置或看演示），所以只有超时 / 没能完成才给「再试一次」
  else if (diag.status === "error") {
    const text = t(DIAG_ERR_KEY[diag.error?.reason] || DIAG_ERR_KEY.failed);
    announce(text);
    panel.replaceChildren(diagHead(title), diagStateBody(text, diag.error?.reason !== "noKey"));
  } else if (diag.result?.empty) {
    // 窗口内没有记录、但误解还在（结果里带 unresolvedMisconceptions）：说清先去「今日复习」处理它，而不是只说「还没有记录」
    const mis = diag.result.unresolvedMisconceptions || [];
    const text = mis.length
      ? t("diag.emptyWithMis", DIAG_DAYS, String(mis[0].title || "").replace(/^误解：/, ""), mis.length - 1)
      : t("diag.empty", DIAG_DAYS);
    announce(text);
    panel.replaceChildren(diagHead(title), diagStateBody(text, false));
  } else {
    announce(t("diag.doneAnnounce"));
    panel.replaceChildren(diagHead(title, diag.result.demo), diagResultBody(diag.result, diag.elapsedMs));
  }
}

function diagLoadingBody() {
  const elapsed = eink.on ? null : h("span", { class: "diag-elapsed" }, t("diag.elapsed", 0));
  if (elapsed) {
    const started = Date.now();
    diagTicker = setInterval(() => { elapsed.textContent = t("diag.elapsed", Math.round((Date.now() - started) / 1000)); }, 1000);
  }
  return h("div", { class: "diag-progress" },
    h("span", { class: "diag-pulse", "aria-hidden": "true" }),
    h("div", {},
      h("p", { class: "diag-progress-text" }, t("diag.loadingSteps")),
      h("p", { class: "diag-progress-wait" }, t("diag.loadingWait"), " ", elapsed),
    ),
  );
}

// 失败态 / 空态：一句话 + 下一步（失败可重试；没 Key 时重试没有意义，只给关闭）
function diagStateBody(text, retry) {
  return h("div", { class: "diag-state" },
    h("p", { class: "diag-state-text" }, text),
    h("div", { class: "diag-actions" },
      retry ? h("button", { class: "btn primary", type: "button", onclick: startDiagnose }, t("diag.retry")) : null,
      h("button", { class: "btn", type: "button", onclick: closeDiag }, t("common.close")),
    ),
  );
}

function diagNodeButton(conceptId, title) {
  return h("button", { class: "diag-node", type: "button", onclick: () => handleSelect(conceptId) }, title);
}

// 证据引用：默认收起，点开看原文（复用节点抽屉里的 evidenceItem）；待确认的建议原样标「待确认」，不提供确认按钮（去节点里确认）
function diagEvidenceBlock(entry) {
  const evs = entry.evidence || [];
  const key = entry.conceptId;
  const details = h("details", { class: "diag-evidence", open: diagOpenEvidence.has(key) },
    h("summary", {},
      h("span", {}, t("diag.evidenceCount", evs.length)),
      entry.suggestedCount > 0 ? h("span", { class: "diag-ev-mixed" }, t("diag.evidenceMixed", entry.confirmedCount, entry.suggestedCount)) : null,
    ),
    entry.onlyPending ? h("p", { class: "diag-only-pending" }, t("diag.onlyPending")) : null,
    h("div", { class: "evidence-list" }, ...evs.map((e) => evidenceItem(e, { allowConfirm: false }))),
  );
  details.addEventListener("toggle", () => { if (details.open) diagOpenEvidence.add(key); else diagOpenEvidence.delete(key); });
  return details;
}

function diagWeakItem(w, n) {
  return h("li", { class: "diag-item diag-weak-item" },
    h("div", { class: "diag-item-top" },
      h("span", { class: "diag-num", "aria-hidden": "true" }, String(n)),
      diagNodeButton(w.conceptId, w.title),
      h("span", { class: `chip diag-sev diag-sev-${w.severity}` }, t(`diag.severity.${w.severity}`)),
    ),
    h("p", { class: "diag-reason" }, w.reason),
    diagEvidenceBlock(w),
  );
}

function diagMisItem(m) {
  const label = m.title.replace(/^误解：/, "");
  return h("li", { class: `diag-item diag-mis-item diag-misstate-${m.status}` },
    h("div", { class: "diag-item-top" },
      h("span", { class: "diag-mis-mark", "aria-hidden": "true" }, "!"),
      diagNodeButton(m.conceptId, label),
      h("span", { class: `chip diag-mis-chip diag-mis-${m.status}` }, t(`diag.mis.${m.status}`)),
    ),
    h("p", { class: "diag-reason" }, m.reason),
    diagEvidenceBlock(m),
  );
}

function diagSeqItem(s, n) {
  return h("li", { class: "diag-item diag-seq-item" },
    h("div", { class: "diag-item-top" },
      h("span", { class: "diag-num", "aria-hidden": "true" }, String(n)),
      h("span", { class: "diag-seq-title" }, s.title),
      h("span", { class: "chip plain" }, TASK_LABELS[s.taskType] || t("review.taskFallback")),
    ),
    h("p", { class: "diag-seq-prompt" }, s.prompt),
    s.successCriteria ? h("p", { class: "diag-seq-criteria" }, t("review.successCriteria", s.successCriteria)) : null,
    s.why ? h("p", { class: "diag-seq-why" }, s.why) : null,
    h("button", { class: "link-btn diag-view-node", type: "button", onclick: () => handleSelect(s.conceptId) }, t("diag.viewNode")),
  );
}

function diagStepsRow(r, elapsedMs) {
  const steps = Array.isArray(r?.steps) ? r.steps : [];
  if (!steps.length) return null;
  return h("div", { class: "diag-steps", "aria-label": t("diag.stepsTitle") },
    h("span", { class: "diag-steps-title" }, t("diag.stepsTitle")),
    ...steps.map((s) => h("span", { class: "diag-step" },
      h("span", { class: "diag-step-name" }, t(`diag.step.${s}`)),
    )),
    Number.isFinite(elapsedMs) ? h("span", { class: "diag-step-ms" }, t("diag.stepsTotal", diagElapsedValue(elapsedMs))) : null,
  );
}

function diagResultBody(r, elapsedMs = null) {
  const weak = r.weakPoints || [], mis = r.misconceptions || [], seq = r.reviewSequence || [];
  return h("div", { class: "diag-body" },
    r.summary ? h("p", { class: "diag-overview" }, r.summary) : null,
    diagStepsRow(r, elapsedMs),
    h("div", { class: "diag-grid" },
      h("div", { class: "diag-col" },
        h("p", { class: "section-title" }, t("diag.weakTitle")),
        weak.length ? h("ol", { class: "diag-list" }, ...weak.map((w, i) => diagWeakItem(w, i + 1))) : h("div", { class: "empty" }, t("diag.weakEmpty")),
        mis.length ? h("p", { class: "section-title diag-sub-title" }, t("diag.misTitle")) : null,
        mis.length ? h("ul", { class: "diag-list diag-mis-list" }, ...mis.map(diagMisItem)) : null,
      ),
      h("div", { class: "diag-col" },
        h("p", { class: "section-title" }, t("diag.seqTitle")),
        seq.length ? h("ol", { class: "diag-list" }, ...seq.map((s, i) => diagSeqItem(s, i + 1))) : h("div", { class: "empty" }, t("diag.seqEmpty")),
      ),
    ),
    h("div", { class: "diag-foot" },
      r.filtered > 0 ? h("p", { class: "diag-filtered" }, t("diag.filtered", r.filtered)) : null,
      h("p", { class: "diag-note" }, t("diag.note")),
      h("div", { class: "diag-actions" }, ...diagActions(r)),
    ),
  );
}

function diagActions(r) {
  if (diag.added) return [h("span", { class: "diag-done" }, t("diag.addedLabel"))];
  if (diag.kept) return [h("span", { class: "diag-done" }, t("diag.kept"))];
  return [
    r.assignmentPack ? h("button", { class: "btn primary", type: "button", onclick: addDiagTasks }, t("diag.add")) : null,
    r.assignmentPack ? h("button", { class: "btn", type: "button", onclick: keepDiagReport }, t("diag.keep")) : null,
  ];
}

function keepDiagReport() {
  diag.kept = true;
  renderDiag();
}

// 把任务包交给现有的任务导入接口：校验、去重、保存都在那边；这里只负责刷新地图与提示
async function addDiagTasks(ev) {
  const pack = diag.result?.assignmentPack;
  if (!pack) return;
  const btn = ev?.currentTarget;
  if (btn) btn.disabled = true;
  try {
    const res = await api("/api/assignments/import", { method: "POST", body: pack });
    diag.added = true;
    toast(t("diag.added", res.imported, res.skipped || 0), "ok", 4600);
    await loadGraph({ silent: true });
    renderDiag();
  } catch (e) {
    console.warn("[diagnose] add tasks failed:", e?.status || "", e?.message || "");
    toast(t("diag.addFailed"), "error", 4200);
    if (btn) btn.disabled = false;
  }
}

// ---------------- 导出 / 导入 ----------------
async function exportReport() {
  const btn = $("btnExport");
  btn.disabled = true;
  try {
    const pkg = await api("/api/export/report");
    downloadJson(`dynabook-learning-report-${new Date().toISOString().slice(0, 10)}.json`, pkg);
    toast(t("map.exportedToast"), "ok", 4200);
  } catch (e) {
    toast(errText(e), "error");
  } finally {
    btn.disabled = false;
  }
}

async function importAssignmentFile(file) {
  try {
    const pkg = await readFileJson(file, PACKAGE_MAX_BYTES);
    const ids = new Set((graph?.nodes || []).map((n) => n.id));
    const check = validateAssignmentPack(pkg, ids);
    if (!check.ok) throw new Error(check.errors.slice(0, 3).join(t("list.sep")));
    const res = await api("/api/assignments/import", { method: "POST", body: pkg });
    toast(t("map.imported", res.imported, res.skipped || 0), "ok");
    await loadGraph({ silent: true });
  } catch (e) {
    toast(errText(e), "error", 4600);
  }
}

async function loadGraph({ silent = false } = {}) {
  if (!silent && !graph) setLoading(t("map.loading"));
  try {
    graph = await api("/api/graph");
    if (activeId) {
      const officialExists = graph.nodes.some((n) => n.id === activeId);
      const noteExists = activeId.startsWith("note:") && graph.personalNotes.some((n) => "note:" + n.id === activeId);
      if (!officialExists && !noteExists) activeId = null;
    }
    timelineStale = true;
    // 原地刷新：筛选没变、图的内容也没变，使用者调好的缩放与平移保留
    renderAll({ keepZoom: true });
    if (drawerOpen() && activeId) {
      if (activeId.startsWith("note:")) renderNoteDrawer(activeId.slice(5));
      else await refreshDetail();
    }
    if (view === "timeline") ensureTimeline(false);
    return { ok: true };
  } catch (e) {
    if (graph) toast(t("map.refreshFailed", errText(e)), "error", 4600);
    else {
      graphCanvas.replaceChildren(loadFailedBox("map.loadFailed", e, () => loadGraph()));
      // 连不上服务时占位框里已经写清下一步（先打开 Dynabook）并带「重试」，不再同时弹提示条
      if (!e?.offline) toast(errText(e), "error");
    }
    // 已经有上一次的数据：留在画面上不清（清单、统计都还是上一次的内容），只说一句「没能刷新」；调用方据此不再提示「已刷新」
    return { ok: false, error: e };
  }
}

// ---------------- 学习轨迹（懒加载） ----------------
function setView(next) {
  view = next === "timeline" ? "timeline" : "map";
  document.querySelectorAll("#viewSwitch button").forEach((b) => {
    const on = b.dataset.view === view;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  $("mapWorkspace").classList.toggle("hidden", view !== "map");
  timelineSection.classList.toggle("hidden", view !== "timeline");
  if (view === "timeline") ensureTimeline(false);
}

function renderTimelineView() {
  if (!timelineData) return;
  renderTimeline(timelineSection, {
    ...timelineData,
    onSelect: (id) => handleSelect(id),
    onRefresh: () => ensureTimeline(true),
  });
  // 趋势的快照没取到：趋势区里那句「先完成一次引导课或复习」说的是「还没有记录」，不对——换成「暂时读不到」加「重试」；事件时间线照常
  if (timelineData.historyUnavailable) {
    timelineSection.querySelector(".tl-trend > .empty")?.replaceWith(h("div", { class: "empty load-failed" },
      h("div", {}, t("tl.historyUnavailable")),
      h("button", { class: "btn ghost small", type: "button", onclick: () => ensureTimeline(true) }, t("common.retry")),
    ));
  }
}

async function ensureTimeline(force) {
  if (!force && timelineLoaded && !timelineStale) return;
  if (force || !timelineLoaded) timelineSection.replaceChildren(h("div", { class: "empty" }, t("tl.loading")));
  try {
    const [rep, hist] = await Promise.all([
      api("/api/export/report"),
      // 快照取不到不拖累整页，但要记下来：不能让它看起来像「还没有记录」
      api("/api/mastery/history").then((x) => ({ data: x, failed: false }), () => ({ data: null, failed: true })),
    ]);
    timelineData = {
      evidence: rep.evidence || [],
      nodes: rep.graph?.nodes || graph?.nodes || [],
      history: hist.data?.history || [],
      historyUnavailable: hist.failed,
    };
    timelineLoaded = true;
    timelineStale = false;
    renderTimelineView();
    announce(timelineData.historyUnavailable ? t("tl.historyUnavailable") : t("tl.loadedAnnounce"));
  } catch (e) {
    timelineSection.replaceChildren(loadFailedBox("tl.loadFailed", e, () => ensureTimeline(true)));
    announce(t("tl.loadFailed", errText(e)));
  }
}

// ---------------- 平板默认单学科列 ----------------
const narrowMq = window.matchMedia("(max-width: 1279px)");
function applyNarrowSubject() {
  if (narrowMq.matches && subject === "all") {
    subject = "physics";
    subjectAuto = true;
    if (graph) renderAll();
  } else if (!narrowMq.matches && subjectAuto) {
    subject = "all";
    subjectAuto = false;
    if (graph) renderAll();
  }
}
if (narrowMq.addEventListener) narrowMq.addEventListener("change", applyNarrowSubject);
else if (narrowMq.addListener) narrowMq.addListener(applyNarrowSubject);

// ---------------- 事件绑定 ----------------
document.querySelectorAll("#subjectFilter button").forEach((btn) => {
  btn.addEventListener("click", () => {
    subjectAuto = false;
    subject = btn.dataset.subject;
    renderAll();
  });
});
document.querySelectorAll("#viewSwitch button").forEach((btn) => {
  btn.addEventListener("click", () => setView(btn.dataset.view));
});
$("stateFilter").addEventListener("change", (e) => { stateFilter = e.target.value; renderAll(); });
// 刷新失败时 loadGraph 已经说了「没能刷新，还是上一次的内容」，这里只在成功时提示
$("btnSync").addEventListener("click", async () => {
  const res = await loadGraph({ silent: true });
  if (res.ok) toast(t("map.refreshed"), "ok", 1600);
});
$("btnExport").addEventListener("click", exportReport);
$("btnImportAssignment").addEventListener("click", () => $("fileAssignment").click());
$("fileAssignment").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (file) await importAssignmentFile(file);
  e.target.value = "";
});
$("btnNewNote").addEventListener("click", () => openNoteDialog());
$("btnDiagnose").addEventListener("click", startDiagnose);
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
// 抽屉开着时焦点不该跑到它背后（不支持 inert 的浏览器、或壳后来才装上的元素）：一跑出去就拉回抽屉；打开着的对话框不算
document.addEventListener("focusin", (e) => {
  if (!drawerOpen() || drawer.contains(e.target)) return;
  if (e.target?.closest?.("dialog[open]")) return;
  drawer.focus({ preventScroll: true });
});
$("btnLang").addEventListener("click", () => switchLang());
$("btnZoomIn").addEventListener("click", () => zoom.zoomIn());
$("btnZoomOut").addEventListener("click", () => zoom.zoomOut());
$("btnZoomReset").addEventListener("click", () => zoom.reset());
$("btnEink").addEventListener("click", () => {
  const on = eink.toggle();
  $("btnEink").textContent = on ? t("eink.btnOn") : t("eink.btn");
  $("btnEink").setAttribute("aria-pressed", String(on));
  toast(on ? t("eink.onToast") : t("eink.offToast"), "info", 2200);
});

async function init() {
  await resolveLangFromConfig();
  applyI18n();
  $("btnEink").textContent = eink.on ? t("eink.btnOn") : t("eink.btn");
  $("btnEink").setAttribute("aria-pressed", String(eink.on));
  applyNarrowSubject();
  loadGraph();
}

init();
