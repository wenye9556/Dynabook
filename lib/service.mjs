// 服务端组合层：把 vault、个人笔记、证据、掌握度、任务与队列拼成前端需要的只读数据。
import { loadVault, getNodeDetail, DEFAULT_VAULT_DIR } from "./vault.mjs";
import { readProjected, getNodeEvidence, sortEvidenceDesc } from "./evidence.mjs";
import { deriveMastery, buildReviewQueue } from "./mastery.mjs";
import { recordMasterySnapshot } from "./mastery-history.mjs";
import { listNotes, notesGraph } from "./notes.mjs";
import { listAssignments } from "./assignments.mjs";
import { resolveOpts, fail } from "./config.mjs";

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
