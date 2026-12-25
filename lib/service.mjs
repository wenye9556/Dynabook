// 服务端组合层：把 vault、个人笔记、证据、掌握度、任务与队列拼成前端需要的只读数据；
// 另有两个写账本的操作（老师确认误解已纠正、课堂自评入账），与读数据共用同一套「知识库 + 账本 → 掌握度」的组合。
import path from "node:path";
import { loadVault, getNodeDetail, DEFAULT_VAULT_DIR } from "./vault.mjs";
import { readProjected, getNodeEvidence, sortEvidenceDesc, appendTeacherConfirm, appendClassroomSelf } from "./evidence.mjs";
import { deriveMastery, buildReviewQueue } from "./mastery.mjs";
import { recordMasterySnapshot } from "./mastery-history.mjs";
import { listNotes, notesGraph } from "./notes.mjs";
import { listAssignments } from "./assignments.mjs";
import { resolveOpts, fail, notebooksDir, readJson } from "./config.mjs";
import { isUnsafeText } from "../public/p0-validate.js";

function officialNode(n) {
  return {
    id: n.id, type: n.type, title: n.title, subject: n.subject, stage: n.stage, summary: n.summary,
    aliases: n.aliases, prerequisites: n.prerequisites, confusable_with: n.confusable_with,
    targets: n.targets, cross_links: n.cross_links, rubric: n.rubric, sources: n.sources, layer: "official",
  };
}

function nodeTitle(vault, id) {
  return vault.byId.get(id)?.title || id;
}

export function getGraphData(opts = {}) {
  const { dataDir, vaultDir } = resolveOpts(opts);
  const now = opts.now ? new Date(opts.now) : new Date();
  const vault = loadVault(vaultDir);
  const notes = listNotes({ dataDir, vaultDir });
  const { items } = readProjected({ dataDir, vaultDir });
  const mastery = deriveMastery(vault.nodes, items, { now });
  // 掌握度快照是派生缓存：每次计算顺手落盘当天一条（同日覆盖）。
  recordMasterySnapshot({ dataDir, learnerId: opts.learnerId, now, mastery, vaultVersion: vault.version });
  const assignments = listAssignments({ dataDir, vaultDir });
  const queue = buildReviewQueue(vault.nodes, mastery.states, assignments, { now, limit: 6 });
  const pg = notesGraph(notes);
  const recentEvidence = sortEvidenceDesc(items)
    .filter((e) => e.status !== "rejected" && e.status !== "superseded" && e.sourceType !== "exposure")
    .slice(0, 8)
    .map((e) => ({
      id: e.id, conceptId: e.conceptId, nodeTitle: nodeTitle(vault, e.conceptId),
      sourceType: e.sourceType, outcome: e.outcome, status: e.status,
      quote: String(e.quote || "").slice(0, 160), createdAt: e.createdAt,
    }));
  return {
    generatedAt: now.toISOString(),
    vaultVersion: vault.version,
    nodes: vault.nodes.map(officialNode),
    edges: [...vault.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, type: e.type, ...(e.relation ? { relation: e.relation } : {}) })), ...pg.edges],
    personalNotes: notes,
    states: mastery.states,
    summary: mastery.summary,
    reviewQueue: queue,
    recentEvidence,
  };
}

export function getNodeDetailData(id, opts = {}) {
  const { dataDir, vaultDir } = resolveOpts(opts);
  const now = opts.now ? new Date(opts.now) : new Date();
  const vault = loadVault(vaultDir);
  const detail = getNodeDetail(vault, id);
  if (!detail) throw fail(404, "节点不存在");
  const { items } = readProjected({ dataDir, vaultDir });
  const mastery = deriveMastery(vault.nodes, items, { now });
  const evidence = getNodeEvidence(id, { dataDir, vaultDir }).map((e) => ({
    id: e.id, conceptId: e.conceptId, sourceType: e.sourceType, outcome: e.outcome, status: e.status,
    independence: e.independence, strength: e.strength, confidence: e.confidence, quote: e.quote || "",
    createdAt: e.createdAt, sourceRef: e.sourceRef || {}, suggestion: e.suggestion || null,
    decidedBy: e.decidedBy || null, decidedAt: e.decidedAt || null, decisionNote: e.decisionNote || "",
  }));
  const related = [];
  const seenRelated = new Set();
  for (const e of detail.edges) {
    const otherId = e.from === id ? e.to : e.from;
    const other = vault.byId.get(otherId);
    if (!other) continue;
    // 同一对“概念 ↔ 误解”可能同时有 targets 与 confusable 两条边，只展示一次。
    const dedupeKey = ["targets", "confusable"].includes(e.type) ? `mis:${otherId}` : `${e.type}:${otherId}`;
    if (seenRelated.has(dedupeKey)) continue;
    seenRelated.add(dedupeKey);
    related.push({
      edgeId: e.id, type: e.type, relation: e.relation || null, rationale: e.rationale || "",
      direction: e.from === id ? "out" : "in",
      other: { id: other.id, title: other.title, type: other.type, subject: other.subject },
    });
  }
  return {
    node: { ...officialNode(detail.node), body: detail.node.body, layer: "official" },
    state: mastery.states[id],
    evidence,
    backlinks: detail.backlinks,
    outgoing: detail.outgoing,
    related,
  };
}

export function getReviewQueueData(opts = {}) {
  const { dataDir, vaultDir } = resolveOpts(opts);
  const now = opts.now ? new Date(opts.now) : new Date();
  const vault = loadVault(vaultDir);
  const { items } = readProjected({ dataDir, vaultDir });
  const mastery = deriveMastery(vault.nodes, items, { now });
  const assignments = listAssignments({ dataDir, vaultDir });
  return buildReviewQueue(vault.nodes, mastery.states, assignments, { now, limit: 8 });
}

// ---------- 两个写账本的操作（2026-12-25 主人拍板，tmp/polish/DECISIONS.md 第 2 节）----------
// 报错都是学习者语言并带 code（界面按 code 显示可以怎么做）；技术细节只进 console。

const NOTE_MAX = 500;
const NOTE_LANG = /^[a-z0-9-]+$/i;   // 笔记本编号：新建时是随机串，与 routes/notebooks.mjs 的路径校验同一口径

/**
 * 老师确认某个误解已经纠正（learn-02：界面与文档一直承诺「或老师确认」，原先没有任何接口能走到）。
 * 往账本追加一条老师确认证据，误解据此解除（不需要间隔，一次即可）。已有的证据一个字节不动。
 *   - 节点必须是知识库里真实存在的误解节点；
 *   - 误解必须是「待修复」状态：已解除（或从未触发）的没有东西可确认，也就不会留下重复的确认；
 *   - 解除的是「最近一次触发」——误解解除后再犯会有新的触发，届时可以再确认一次。
 * 操作者限定老师。同一台机器上的角色不是权限边界（产品规格早已声明），这里只是不让别的界面误调。
 * @returns {{evidence: object, state: object}} state：入账后这个节点的掌握状态
 */
export function confirmMisconceptionFixed({ nodeId, by = "teacher", note = "" } = {}, opts = {}) {
  if (by !== "teacher") throw fail(400, "只有老师能确认纠正", "teacher_only");
  const text = typeof note === "string" ? note.trim() : "";
  if (text.length > NOTE_MAX) throw fail(400, `备注太长了（最多 ${NOTE_MAX} 字）`, "note_too_long");
  if (isUnsafeText(text)) throw fail(400, "备注里有不支持的内容，请只写文字", "unsafe_text");
  const { dataDir, vaultDir } = resolveOpts(opts);
  const now = opts.now ? new Date(opts.now) : new Date();
  const vault = loadVault(vaultDir);
  const node = typeof nodeId === "string" && nodeId ? vault.byId.get(nodeId) : null;
  if (!node) throw fail(404, "没有找到这个误解，请回到地图重新打开", "misconception_not_found");
  if (node.type !== "misconception") throw fail(400, "这个知识点不是误解，不需要确认纠正", "not_a_misconception");
  const items = readProjected({ dataDir, vaultDir }).items;
  if (deriveMastery(vault.nodes, items, { now }).states[node.id]?.state !== "misconception") {
    throw fail(409, "这个误解已经不在待修复状态，不用再确认", "misconception_not_active");
  }
  const latestTrigger = items
    .filter((e) => e.conceptId === node.id && e.status === "confirmed" && e.outcome === "triggered")
    .reduce((a, e) => (!a || String(e.createdAt) > String(a.createdAt) ? e : a), null);
  const event = appendTeacherConfirm({ node, note: text, triggerId: latestTrigger?.id ?? null, now }, opts);
  if (!event) throw fail(409, "这次触发已经确认过了，不用重复确认", "misconception_already_confirmed");
  const state = deriveMastery(vault.nodes, readProjected({ dataDir, vaultDir }).items, { now }).states[node.id];
  return { evidence: event, state };
}

/**
 * 课堂自评入账（learn-15 的根因：课堂原先不产生任何证据）。
 * 学生在课堂里点了「把这次作答记下来」才会调用——记下的是一条「已记录的自评证据」，不是待确认的建议
 * （见 lib/evidence.mjs 的 appendClassroomSelf，那里写明了它与红线 4 的关系）。
 * 笔记本与知识点都必须真实存在。同一笔记本同一回合重复提交按去重键只记一条：重复时不报错，回 duplicate = true。
 * @returns {{evidence: object, state: object, duplicate: boolean}} state：入账后这个节点的掌握状态
 */
export function recordClassroomSelf({ notebookId, nodeId, note = "", selfRating, turn = null } = {}, opts = {}) {
  const { dataDir, vaultDir } = resolveOpts(opts);
  if (typeof notebookId !== "string" || !NOTE_LANG.test(notebookId)) throw fail(400, "这本笔记本的编号不对，请回到书架重新打开", "notebook_id_invalid");
  // 笔记本文件在 <数据目录>/notebooks/<编号>.json（与 routes/notebooks.mjs 同一处）；读不出来就按不存在处理
  const nb = readJson(path.join(notebooksDir(dataDir), `${notebookId}.json`), null);
  if (!nb || typeof nb !== "object") throw fail(404, "没有找到这本笔记本，请回到书架重新打开", "notebook_not_found");
  const now = opts.now ? new Date(opts.now) : new Date();
  const vault = loadVault(vaultDir);
  const node = typeof nodeId === "string" && nodeId ? vault.byId.get(nodeId) : null;
  if (!node) throw fail(404, "没有找到这个知识点，请回到地图重新选择", "node_not_found");
  const { event, duplicate } = appendClassroomSelf({ node, notebookId, turn, note, selfRating, now }, opts);
  const items = readProjected({ dataDir, vaultDir }).items;
  const state = deriveMastery(vault.nodes, items, { now }).states[node.id];
  return { evidence: event, state, duplicate };
}
