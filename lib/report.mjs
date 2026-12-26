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

// 家长摘要：中英两份一起生成。中文五个字段的模板与选节点的逻辑逐字照旧（既有断言依赖）；英文放在 *En 五个字段里，
// 按同一批节点再拼一遍，由界面在英文态下取用（旧学习包没有这些字段，界面回落中文）。
// 节点标题属于知识库内容、保持原文，所以英文摘要里的标题仍可能是中文（节点英文标题到位之前的已声明边界）。
const EN_STATE = {
  unseen: "Not yet explored", insufficient: "Insufficient evidence", emerging: "Emerging understanding",
  secure: "Basically secure", transfer: "Transferable", misconception: "Misconception to repair",
};
const bareMisTitle = (title) => String(title).replace(/^误解：/, "");

export function buildParentSummary(vault, mastery, evidence = []) {
  const concepts = vault.nodes.filter((n) => n.type === "concept");
  const misconceptions = vault.nodes.filter((n) => n.type === "misconception");
  const stateOf = (id) => mastery.states[id]?.state || "unseen";
  const isSecure = (n) => ["secure", "transfer"].includes(stateOf(n.id));
  const byScore = (a, b) => (mastery.states[b.id]?.score || 0) - (mastery.states[a.id]?.score || 0);

  const steadyNodes = concepts.filter(isSecure).sort(byScore).slice(0, 4);
  const startingNodes = [];
  const strengths = steadyNodes.map((n) => `${n.title}：已有较稳定的作答或解释证据。`);
  if (strengths.length === 0) {
    startingNodes.push(...concepts.filter((n) => (mastery.states[n.id]?.evidenceCount || 0) > 0).slice(0, 3));
    for (const n of startingNodes) strengths.push(`${n.title}：已经开始留下学习证据，还在形成稳定理解。`);
  }
  const activeMis = misconceptions.filter((n) => stateOf(n.id) === "misconception");
  const focus = [];
  const focusNodes = [];   // 与 focus 一一对应：待修复的误解在前，需要再复习的概念在后
  for (const m of activeMis) {
    focus.push(`${m.title.replace(/^误解：/, "")}（需要先修复这个误解）`);
    focusNodes.push(m);
  }
  for (const n of concepts) {
    if (["misconception", "emerging", "insufficient"].includes(stateOf(n.id)) && mastery.states[n.id]?.evidenceCount > 0 && !focus.some((f) => f.startsWith(n.title))) {
      focus.push(`${n.title}（${mastery.states[n.id].label}，建议再复习一次）`);
      focusNodes.push(n);
    }
  }
  const starters = [];
  const starterMis = activeMis.slice(0, 2);
  const starterSecure = concepts.filter(isSecure).slice(0, 2);
  for (const m of starterMis) {
    starters.push(`可以问问孩子：“${m.title.replace(/^误解：/, "")}”这个说法为什么站不住脚？请用一个课上的证据说明。`);
  }
  for (const n of starterSecure) {
    starters.push(`请孩子用自己的话讲讲“${n.title}”，再举一个生活或课堂里的例子。`);
  }
  if (starters.length === 0) starters.push("可以请孩子说说今天在 Dynabook 里最好奇的一个问题，以及他/她是怎么验证的。");

  const confirmed = evidence.filter((e) => e.status === "confirmed");
  const firstTry = confirmed.filter((e) => e.sourceType === "guide_step" && e.outcome === "correct" && e.independence === "independent").length;
  const corrected = confirmed.filter((e) => e.sourceType === "guide_step" && e.outcome === "corrected").length;
  // 只数复习自评。课堂自评（classroom_self）同样是学生自评、分量也相同，但它不是复习——并进这一项，家长会把 N 读成「复习了 N 次」。
  // 要让家长看到课堂自评，得在这句话里另加一项（改中文模板）。英文一份（self-review）与此同口径。
  const selfReviews = confirmed.filter((e) => e.sourceType === "review_self").length;
  const pending = evidence.filter((e) => e.status === "suggested").length;
  const independence = `引导课中首次作答即正确 ${firstTry} 次，经反馈后修正 ${corrected} 次，自主复习自评 ${selfReviews} 次${pending ? `，另有 ${pending} 条开放解释待确认` : ""}。自评和待确认建议不会单独被当作“基本掌握”的结论。`;

  const c = mastery.summary.concepts;
  const headline = `已探索 ${c.explored}/${c.total} 个概念，${c.mastered} 个达到基本掌握及以上，${c.needsRepair} 个概念需要先修复误解。`;
  return {
    headline, strengths: strengths.slice(0, 5), focus: focus.slice(0, 5), starters: starters.slice(0, 4), independence,
    // 英文一份：同一批节点、同一个顺序
    headlineEn: `Explored ${c.explored}/${c.total} concepts; ${c.mastered} at “secure” or above; ${c.needsRepair} ${c.needsRepair === 1 ? "needs" : "need"} a misconception repaired first.`,
    strengthsEn: [
      ...steadyNodes.map((n) => `${n.title}: steady answers or explanations.`),
      ...startingNodes.map((n) => `${n.title}: starting to leave learning evidence; understanding still forming.`),
    ].slice(0, 5),
    focusEn: focusNodes.map((n) => (n.type === "misconception"
      ? `${bareMisTitle(n.title)} (repair this misconception first)`
      : `${n.title} (${EN_STATE[stateOf(n.id)]}; one more review is advised)`)).slice(0, 5),
    startersEn: [
      ...starterMis.map((m) => `Ask your child why “${bareMisTitle(m.title)}” doesn’t hold up, using one piece of evidence from class.`),
      ...starterSecure.map((n) => `Ask your child to explain “${n.title}” in their own words and give an example from life or class.`),
      ...(starterMis.length + starterSecure.length ? [] : ["Ask your child what they were most curious about in Dynabook today, and how they checked it."]),
    ].slice(0, 4),
    independenceEn: `${firstTry} correct on the first try in guided lessons, ${corrected} corrected after feedback, ${selfReviews} self-review${selfReviews === 1 ? "" : "s"}${pending ? `, plus ${pending} open explanation${pending === 1 ? "" : "s"} awaiting confirmation` : ""}. Self-ratings and pending suggestions alone never count as “secure”.`,
  };
}

// 知识卡的英文对照字段（72cc50c 起 27 个节点带英文）。教师页 / 报告页的节点标题取自这里拼的学习包，
// 不带英文时英文界面只能显示中文标题。有才加、没有不补（提案收录的 user. 新卡没有英文，旧学习包也不回填）；
// 只追加在既有字段之后，中文模板逐字不变。类型与上限由 validateReportPackage 的白名单
//（public/p0-validate.js 的 englishNodeFields）把关——最终返回的是校验后的副本。
function englishNodeFields(n) {
  const out = {};
  for (const k of ["title_en", "summary_en", "stage_en"]) {
    if (typeof n[k] === "string" && n[k]) out[k] = n[k];
  }
  if (Array.isArray(n.rubric_en) && n.rubric_en.length) out.rubric_en = n.rubric_en;
  if (typeof n.body_en === "string" && n.body_en) out.body_en = n.body_en;
  if (Array.isArray(n.linkRefs_en) && n.linkRefs_en.length) out.linkRefs_en = n.linkRefs_en;
  return out;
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
    // 没写名字就留空：由界面按当前语言显示「本地学习者」，不再在这里写死中文
    learner: { id: learnerId, name: typeof opts.learnerName === "string" && opts.learnerName.trim() ? opts.learnerName.trim().slice(0, 60) : "" },
    graph: {
      nodes: vault.nodes.map((n) => ({
        id: n.id, type: n.type, title: n.title, subject: n.subject, stage: n.stage, summary: n.summary,
        layer: "official",
        ...englishNodeFields(n),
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
