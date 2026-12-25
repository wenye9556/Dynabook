// 服务端组合层：把 vault、个人笔记、证据、掌握度、任务与队列拼成前端需要的只读数据；
// 另有两个写账本的操作（老师确认误解已纠正、课堂自评入账），与读数据共用同一套「知识库 + 账本 → 掌握度」的组合。
import path from "node:path";
import { loadVault, getNodeDetail, DEFAULT_VAULT_DIR } from "./vault.mjs";
import { readProjected, getNodeEvidence, sortEvidenceDesc, readLedger, projectLedger, buildTeacherConfirmEvent, appendTeacherConfirm, appendClassroomSelf } from "./evidence.mjs";
import { deriveMastery, buildReviewQueue } from "./mastery.mjs";
import { recordMasterySnapshot } from "./mastery-history.mjs";
import { listNotes, notesGraph } from "./notes.mjs";
import { listAssignments } from "./assignments.mjs";
import { resolveOpts, fail, notebooksDir, readJson } from "./config.mjs";
import { isUnsafeText } from "../public/p0-validate.js";

// 【英文字段放行 · hs/polish 地图对接】本文件里属于这项改动的只有三处：englishFields()、officialNode()（多带 extra 与下面两行展开）、
// getNodeDetailData() 里的 `node: officialNode(detail.node, { body })`。其余改动（导入行、confirmMisconceptionFixed 的「先验后写」）是另一名实施者的。
// 知识库节点的英文字段（72cc50c 起 27 个节点带英文）。只追加在既有字段之后，既有字段与顺序不变；这里不做判断、原样放行——
// 没有英文的卡（提案收录的 user. 新卡）这些字段是 "" / []，界面退回中文（public/p0-ui.js 的 nodeInView）。
function englishFields(n) {
  return {
    title_en: typeof n.title_en === "string" ? n.title_en : "",
    summary_en: typeof n.summary_en === "string" ? n.summary_en : "",
    stage_en: typeof n.stage_en === "string" ? n.stage_en : "",
    rubric_en: Array.isArray(n.rubric_en) ? n.rubric_en : [],
    body_en: typeof n.body_en === "string" ? n.body_en : "",
    linkRefs_en: Array.isArray(n.linkRefs_en) ? n.linkRefs_en : [],
  };
}

// 【英文字段放行】extra：节点详情多带的 body（仍排在既有字段之后、英文字段之前）
function officialNode(n, extra = {}) {
  return {
    id: n.id, type: n.type, title: n.title, subject: n.subject, stage: n.stage, summary: n.summary,
    aliases: n.aliases, prerequisites: n.prerequisites, confusable_with: n.confusable_with,
    targets: n.targets, cross_links: n.cross_links, rubric: n.rubric, sources: n.sources, layer: "official",
    ...extra,
    ...englishFields(n),   // 【英文字段放行】六个 *_en 追加在最后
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
    node: officialNode(detail.node, { body: detail.node.body }),   // 【英文字段放行】节点详情：既有字段与顺序不变，英文在最后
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
 * 先验后写（评审 P2-2）：下面三道检查都在只读的账本上做完，任何一道不过就什么都不写、回 4xx——
 *   ① 误解此刻必须是「待修复」状态（已解除或从未触发的，没有东西可确认）；
 *   ② 这次触发没有被确认过（去重键还没被占用）；
 *   ③ 这条确认接进账本重放一遍，确实能解除这个误解。解除不了的情形：账本里最近一次触发记录的时间比这次确认还晚
 *      （时钟拨错，或导入的账本带着这样的时间戳）——这条确认排在触发之前不起作用；原先先写后验，写下了一条没用的确认，
 *      还占掉了去重键，之后真正的确认永远被当成重复（409）。
 * 「老师确认之后学生又选错一次」怎么算：按现有规则如实处理。确认解除的是它之前的那次触发；之后的新触发
 * （记录的时间晚于这次确认）就是一次新的触发——误解重新进入待修复，需要老师再确认一次（去重键跟着新的触发走，所以能再确认），
 * 或者走两次间隔纠正。时间早于确认的触发记录（哪怕写入得更晚）算在确认之前，不会让误解「复活」。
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
  const events = readLedger({ dataDir, vaultDir });
  const items = projectLedger(events);
  if (deriveMastery(vault.nodes, items, { now }).states[node.id]?.state !== "misconception") {
    throw fail(409, "这个误解已经不在待修复状态，不用再确认", "misconception_not_active");
  }
  // 这次解除的是「最近一次触发」：按时间先后取（与掌握度重放同一个顺序），不按写入先后
  const latestTrigger = items
    .filter((e) => e.conceptId === node.id && e.status === "confirmed" && e.outcome === "triggered")
    .reduce((a, e) => (!a || String(e.createdAt) >= String(a.createdAt) ? e : a), null);
  const args = { node, note: text, triggerId: latestTrigger?.id ?? null, now };
  const event = buildTeacherConfirmEvent(args, opts);
  if (items.some((e) => e.dedupeKey === event.dedupeKey)) throw fail(409, "这次触发已经确认过了，不用重复确认", "misconception_already_confirmed");
  // 把这条确认（还没入账）接到账本末尾，按掌握度规则重放一遍
  const preview = deriveMastery(vault.nodes, projectLedger([...events, { kind: "evidence", ...event }]), { now }).states[node.id];
  if (preview?.state === "misconception") {
    throw fail(409, "这次确认没有记下：这个误解最近一次被触发的时间比现在还晚，现在确认解除不了它。请确认这台电脑的日期和时间是正确的，然后再试一次。", "misconception_confirm_ineffective");
  }
  const written = appendTeacherConfirm(args, opts);
  if (!written) throw fail(409, "这次触发已经确认过了，不用重复确认", "misconception_already_confirmed");
  const state = deriveMastery(vault.nodes, readProjected({ dataDir, vaultDir }).items, { now }).states[node.id];
  return { evidence: written, state };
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
