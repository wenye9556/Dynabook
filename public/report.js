// 学习包只读报告页：打开自动 GET /api/export/report，校验后渲染；只读、可打印。
// 所有内容只用 p0-ui 的 h()（textContent）渲染，禁止 innerHTML。
import { h, api, fmtDate, downloadJson, initEink, sourceText, outcomeText, TASK_LABELS } from "./p0-ui.js";
import { validateReportPackage, summaryField, learnerDisplayName } from "./p0-validate.js";
import { renderGraph } from "./graph-view.js";
import { t, resolveLangFromConfig, applyI18n, switchLang } from "./i18n-p0.js";

const $ = (id) => document.getElementById(id);
const eink = initEink();
const MAX_EVIDENCE = 12;
let rawPkg = null;
let report = null;

// 读屏只在这一个小的状态区里听一句结论；报告本体不再整块播报（每次重画都会被整段念出来）
function announce(text) { $("reportStatus").textContent = text; }

function renderLoading() {
  announce(t("report.loading"));
  $("reportRoot").replaceChildren(h("div", { class: "rp-state empty" }, t("report.loading")));
}

// 失败态只说原因和「重试」。「请先完成一次引导课」不放在这里：这一页的学习包是现取的，取不到多半是连不上服务，
// 不是学生没学——那句话留给报告确实为空的时候（见 renderReport）。
function renderError(message) {
  announce(t("report.errorTitle"));
  $("reportRoot").replaceChildren(h("div", { class: "rp-state rp-error", role: "alert" },
    h("h2", {}, t("report.errorTitle")),
    h("p", {}, message),
    h("button", { class: "btn primary", type: "button", onclick: () => loadReport() }, t("report.retry")),
  ));
}

function actionButtons(extraClass = "") {
  return h("div", { class: `rp-actions ${extraClass}` },
    h("button", { class: "btn primary", type: "button", onclick: onDownload }, t("report.downloadJson")),
    h("button", { class: "btn", type: "button", onclick: () => window.print() }, t("report.printSave")),
  );
}

function onDownload() {
  if (!rawPkg) return;
  downloadJson(`dynabook-learning-report-${new Date().toISOString().slice(0, 10)}.json`, rawPkg);
}

function statCards(r) {
  const nodes = r.graph.nodes;
  const states = r.mastery.states || {};
  const concepts = nodes.filter((n) => n.type === "concept");
  const explored = concepts.filter((n) => {
    const s = states[n.id];
    return s && (s.state !== "unseen" || s.evidenceCount > 0 || s.pendingCount > 0);
  }).length;
  const mastered = concepts.filter((n) => ["secure", "transfer"].includes(states[n.id]?.state)).length;
  const needsRepair = concepts.filter((n) => states[n.id]?.state === "misconception").length;
  const pending = Object.values(states).reduce((a, s) => a + (s.pendingCount || 0), 0);
  const tasks = r.assignments || [];
  const done = tasks.filter((a) => a.status === "completed").length;
  const cards = [
    { num: `${explored}/${concepts.length}`, label: t("stat.explored"), hint: t("stat.exploredHint"), cls: "" },
    { num: mastered, label: t("stat.mastered"), hint: t("stat.masteredHint"), cls: "good" },
    { num: needsRepair, label: t("stat.needsRepair"), hint: t("stat.needsRepairHint"), cls: needsRepair ? "alert" : "" },
    { num: pending, label: t("stat.pending"), hint: tasks.length ? t("report.taskDone", done, tasks.length) : t("report.pendingHint"), cls: pending ? "pending" : "" },
  ];
  return h("section", { class: "rp-stats", "aria-label": t("report.statsAria") },
    ...cards.map((x) => h("div", { class: `rp-stat ${x.cls}` },
      h("div", { class: "num" }, String(x.num)),
      h("div", { class: "label" }, x.label),
      h("div", { class: "hint" }, x.hint),
    )),
  );
}

function legend() {
  const items = [
    ["sw-unseen", "legend.unseen"], ["sw-insufficient", "legend.insufficient"], ["sw-emerging", "legend.emerging"],
    ["sw-secure", "legend.secure"], ["sw-transfer", "legend.transfer"], ["sw-misconception", "legend.misconception"], ["sw-note", "legend.note"],
  ];
  return h("div", { class: "rp-legend", "aria-label": t("legend.aria") },
    h("span", { class: "legend-label" }, t("legend.label")),
    ...items.map(([cls, key]) => h("span", { class: "legend-item" }, h("span", { class: `rp-swatch ${cls}` }), t(key))),
  );
}

function independenceKey(v) {
  return { after_feedback: "independence.after_feedback", independent: "independence.independent", self_report: "independence.self_report" }[v] || null;
}

function evidenceList(r) {
  const titleOf = new Map((r.graph.nodes || []).map((n) => [n.id, n.title]));
  const items = (r.evidence || [])
    .filter((e) => e.sourceType !== "exposure" && (e.status === "confirmed" || e.status === "suggested"))
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!items.length) {
    return h("div", { class: "empty" }, t("report.evidenceEmpty"));
  }
  const shown = items.slice(0, MAX_EVIDENCE);
  const rest = items.length - shown.length;
  const rows = shown.map((e) => {
    const suggested = e.status === "suggested";
    const indKey = independenceKey(e.independence);
    const metaParts = [fmtDate(e.createdAt, true)];
    if (indKey) metaParts.push(t(indKey));
    metaParts.push(suggested ? t("report.evidenceStatusSuggested") : t("report.evidenceStatusConfirmed"));
    return h("article", { class: `rp-evidence${suggested ? " pending" : ""}` },
      h("div", { class: "rp-evidence-head" },
        h("h3", { class: "rp-evidence-node" }, titleOf.get(e.conceptId) || e.conceptId),
        h("span", { class: "rp-chips" },
          h("span", { class: "chip plain" }, sourceText(e)),
          h("span", { class: "chip plain" }, outcomeText(e)),
          suggested ? h("span", { class: "chip rp-chip-pending" }, t("report.evidenceStatusSuggested")) : null,
        ),
      ),
      e.quote ? h("p", { class: "rp-quote" }, e.quote) : null,
      e.suggestion?.text ? h("p", { class: "rp-suggestion" }, t("evidence.suggestion", e.suggestion.text)) : null,
      h("p", { class: "rp-evidence-meta" }, metaParts.join(" · ")),
    );
  });
  return h("div", {},
    h("div", { class: "rp-evidence-list" }, ...rows),
    rest > 0 ? h("p", { class: "rp-more" }, t("report.evidenceMore", rest)) : null,
  );
}

function parentCard(titleKey, list, emptyKey, extraClass = "") {
  const items = Array.isArray(list) && list.length ? list : [t(emptyKey)];
  return h("section", { class: `rp-parent-card ${extraClass}` },
    h("h3", {}, t(titleKey)),
    h("ul", {}, ...items.map((x) => h("li", {}, x))),
  );
}

// 家长摘要：界面是英文时取学习包里的英文那一份，旧包没有就回落中文（见 p0-validate 的 summaryField）
function parentSection(r) {
  const pick = (field) => summaryField(r.parentSummary, field);
  return h("section", { class: "rp-section" },
    h("h2", {}, t("report.parentTitle")),
    h("p", { class: "rp-sub" }, t("parent.note")),
    h("p", { class: "rp-parent-headline" }, pick("headline") || t("parent.emptyHeadline")),
    h("div", { class: "rp-parent-grid" },
      parentCard("parent.strengths", pick("strengths"), "parent.emptyStrengths"),
      parentCard("parent.focus", pick("focus"), "parent.emptyFocus", "focus"),
      parentCard("parent.starters", pick("starters"), "parent.emptyStarters"),
      h("section", { class: "rp-parent-card" },
        h("h3", {}, t("parent.independence")),
        h("p", {}, pick("independence") || t("parent.emptyIndependence")),
      ),
    ),
  );
}

function assignmentsSection(r) {
  const titleOf = new Map((r.graph.nodes || []).map((n) => [n.id, n.title]));
  const list = r.assignments || [];
  return h("section", { class: "rp-section" },
    h("h2", {}, t("report.assignTitle")),
    list.length
      ? h("div", { class: "rp-assign-list" }, ...list.map((a) => {
        const done = a.status === "completed";
        const metaParts = [TASK_LABELS[a.taskType] || a.taskType];
        metaParts.push((a.conceptIds || []).map((id) => titleOf.get(id) || id).join(t("list.comma")));
        if (a.dueAt) metaParts.push(t("review.due", fmtDate(a.dueAt)));
        if (done && a.completedAt) metaParts.push(t("assign.completedSuffix", fmtDate(a.completedAt, true)).replace(/^ · /, ""));
        return h("article", { class: "rp-assign" },
          h("div", { class: "rp-assign-top" },
            h("span", { class: "rp-assign-title" }, a.title),
            done ? h("span", { class: "chip state-secure" }, h("span", { class: "chip-dot" }), t("assign.done")) : h("span", { class: "chip plain" }, t("assign.todo")),
          ),
          h("p", { class: "rp-assign-meta" }, metaParts.join(" · ")),
        );
      }))
      : h("div", { class: "empty" }, t("report.assignEmpty")),
  );
}

function renderReport() {
  const r = report;
  const root = $("reportRoot");
  // 真的还没有一条学习记录（纯浏览不算）时，才提示先去学生端学一次
  const noEvidence = (r.evidence || []).filter((e) => e.sourceType !== "exposure").length === 0;
  const header = h("section", { class: "rp-header" },
    h("div", {},
      h("p", { class: "eyebrow" }, t("report.eyebrow")),
      h("h1", {}, learnerDisplayName(r.learner.name)),
      h("p", { class: "rp-meta" }, t("report.exported", fmtDate(r.exportedAt, true))),
      h("p", { class: "rp-headline" }, summaryField(r.parentSummary, "headline") || t("report.headlineFallback")),
      noEvidence ? h("p", { class: "rp-sub" }, t("report.emptyHint")) : null,
    ),
    actionButtons(),
  );

  const overview = h("section", { class: "rp-section" },
    h("h2", {}, t("report.overviewTitle")),
    h("p", { class: "rp-sub" }, t("report.overviewSub")),
  );
  const graphEl = h("div", { class: "rp-graph" });
  overview.append(graphEl, legend());
  renderGraph(graphEl, {
    nodes: r.graph.nodes,
    edges: r.graph.edges,
    states: r.mastery.states,
    personalNotes: r.personalNotes || [],
  }, { readOnly: true });

  const evidenceCount = (r.evidence || []).filter((e) => e.sourceType !== "exposure" && (e.status === "confirmed" || e.status === "suggested")).length;
  const evidence = h("section", { class: "rp-section" },
    h("h2", {}, t("report.evidenceTitle")),
    h("p", { class: "rp-sub" }, t("report.evidenceSub", Math.min(evidenceCount, MAX_EVIDENCE))),
    evidenceList(r),
  );

  root.replaceChildren(
    header,
    statCards(r),
    overview,
    evidence,
    parentSection(r),
    assignmentsSection(r),
    actionButtons("rp-actions-bottom"),
    h("p", { class: "rp-footer-note" }, t("report.footerNote")),
  );
  announce(t("report.readyAnnounce"));
}

async function loadReport() {
  renderLoading();
  try {
    const pkg = await api("/api/export/report");
    const check = validateReportPackage(pkg);
    if (!check.ok) {
      console.warn("[report] validation", check.errors);
      renderError(t("report.errorInvalid"));
      return;
    }
    rawPkg = pkg;
    report = check.report;
    renderReport();
  } catch (e) {
    console.warn("[report]", e);
    // 连不上服务：那句话本身已经说明了下一步（先打开 Dynabook），与地图页、教师页一致；其余失败说「没能生成」
    renderError(e?.offline ? e.message : t("report.errorNetwork"));
  }
}

$("btnLang").addEventListener("click", () => switchLang());
$("btnEink").addEventListener("click", () => {
  const on = eink.toggle();
  $("btnEink").textContent = on ? t("eink.btnOn") : t("eink.btn");
  $("btnEink").setAttribute("aria-pressed", String(on));
});

async function init() {
  await resolveLangFromConfig();
  applyI18n();
  $("btnEink").textContent = eink.on ? t("eink.btnOn") : t("eink.btn");
  $("btnEink").setAttribute("aria-pressed", String(eink.on));
  loadReport();
}

init();
