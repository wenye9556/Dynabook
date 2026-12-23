// 学习包导出与家长只读摘要。
import crypto from "node:crypto";
import { loadVault, DEFAULT_VAULT_DIR } from "./vault.mjs";
import { readProjected, sortEvidenceDesc } from "./evidence.mjs";
import { deriveMastery } from "./mastery.mjs";
import { recordMasterySnapshot } from "./mastery-history.mjs";
import { listNotes } from "./notes.mjs";
import { listAssignments } from "./assignments.mjs";
import { resolveOpts, fail } from "./config.mjs";
import { validateReportPackage, SCHEMA_REPORT } from "../public/p0-validate.js";

export function buildParentSummary(vault, mastery, evidence = []) {
  const concepts = vault.nodes.filter((n) => n.type === "concept");
  const misconceptions = vault.nodes.filter((n) => n.type === "misconception");
  const stateOf = (id) => mastery.states[id]?.state || "unseen";
  const strengths = concepts
    .filter((n) => ["secure", "transfer"].includes(stateOf(n.id)))
    .sort((a, b) => (mastery.states[b.id]?.score || 0) - (mastery.states[a.id]?.score || 0))
    .slice(0, 4)
    .map((n) => `${n.title}：已有较稳定的作答或解释证据。`);
  if (strengths.length === 0) {
    const explored = concepts.filter((n) => (mastery.states[n.id]?.evidenceCount || 0) > 0).slice(0, 3);
    for (const n of explored) strengths.push(`${n.title}：已经开始留下学习证据，还在形成稳定理解。`);
  }
  const activeMis = misconceptions.filter((n) => stateOf(n.id) === "misconception");
  const focus = [];
  for (const m of activeMis) focus.push(`${m.title.replace(/^误解：/, "")}（需要先修复这个误解）`);
  for (const n of concepts) {
    if (["misconception", "emerging", "insufficient"].includes(stateOf(n.id)) && mastery.states[n.id]?.evidenceCount > 0 && !focus.some((f) => f.startsWith(n.title))) {
      focus.push(`${n.title}（${mastery.states[n.id].label}，建议再复习一次）`);
    }
  }
  const starters = [];
  for (const m of activeMis.slice(0, 2)) {
    starters.push(`可以问问孩子：“${m.title.replace(/^误解：/, "")}”这个说法为什么站不住脚？请用一个课上的证据说明。`);
  }
  for (const n of concepts.filter((c) => ["secure", "transfer"].includes(stateOf(c.id))).slice(0, 2)) {
    starters.push(`请孩子用自己的话讲讲“${n.title}”，再举一个生活或课堂里的例子。`);
  }
  if (starters.length === 0) starters.push("可以请孩子说说今天在 Dynabook 里最好奇的一个问题，以及他/她是怎么验证的。");

  const confirmed = evidence.filter((e) => e.status === "confirmed");
  const firstTry = confirmed.filter((e) => e.sourceType === "guide_step" && e.outcome === "correct" && e.independence === "independent").length;
  const corrected = confirmed.filter((e) => e.sourceType === "guide_step" && e.outcome === "corrected").length;
  const selfReviews = confirmed.filter((e) => e.sourceType === "review_self").length;
  const pending = evidence.filter((e) => e.status === "suggested").length;
  const independence = `引导课中首次作答即正确 ${firstTry} 次，经反馈后修正 ${corrected} 次，自主复习自评 ${selfReviews} 次${pending ? `，另有 ${pending} 条开放解释待确认` : ""}。自评和待确认建议不会单独被当作“基本掌握”的结论。`;

  const c = mastery.summary.concepts;
  const headline = `已探索 ${c.explored}/${c.total} 个概念，${c.mastered} 个达到基本掌握及以上，${c.needsRepair} 个概念需要先修复误解。`;
  return { headline, strengths: strengths.slice(0, 5), focus: focus.slice(0, 5), starters: starters.slice(0, 4), independence };
}

export function exportReportData(opts = {}) {
  const { learnerId, dataDir, vaultDir } = resolveOpts(opts);
  const now = opts.now ? new Date(opts.now) : new Date();
  const vault = loadVault(vaultDir);
  const notes = listNotes({ dataDir, vaultDir });
  const items = readProjected({ dataDir, vaultDir }).items;
  const mastery = deriveMastery(vault.nodes, items, { now });
  recordMasterySnapshot({ dataDir, learnerId, now, mastery, vaultVersion: vault.version });
  const assignments = listAssignments({ dataDir, vaultDir });
  const parentSummary = buildParentSummary(vault, mastery, items);

  const evidence = sortEvidenceDesc(items)
    .filter((e) => e.status === "confirmed" || e.status === "suggested")
    .map((e) => ({
      id: e.id, conceptId: e.conceptId, sourceType: e.sourceType, outcome: e.outcome, status: e.status,
      independence: e.independence, quote: e.quote || "", createdAt: e.createdAt,
      sourceRef: e.sourceRef || {},
      ...(e.suggestion ? { suggestion: { text: e.suggestion.text || "" } } : {}),
    }));
  const pkg = {
    schemaVersion: SCHEMA_REPORT,
    exportedAt: now.toISOString(),
    reportId: "rep_" + crypto.randomUUID().replace(/-/g, "").slice(0, 10),
    learner: { id: learnerId, name: typeof opts.learnerName === "string" && opts.learnerName.trim() ? opts.learnerName.trim().slice(0, 60) : "本地学习者" },
    graph: {
      nodes: vault.nodes.map((n) => ({
        id: n.id, type: n.type, title: n.title, subject: n.subject, stage: n.stage, summary: n.summary,
        layer: "official",
      })),
      edges: vault.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, type: e.type, ...(e.relation ? { relation: e.relation } : {}) })),
    },
    mastery,
    evidence,
    assignments,
    personalNotes: notes,
    parentSummary,
  };
  const check = validateReportPackage(pkg);
  if (!check.ok) throw fail(500, "学习包导出校验失败：" + check.errors.slice(0, 3).join("；"));
  return check.report;
}
