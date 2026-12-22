#!/usr/bin/env node
// 生成可验收的本地演示数据：三科引导课证据、一条复习证据、两条个人笔记、一条待审核提案。
// 不删除既有数据；重复运行是幂等的。
import { loadVault } from "../lib/vault.mjs";
import { appendEvidence, readProjected } from "../lib/evidence.mjs";
import { deriveMastery } from "../lib/mastery.mjs";
import { syncNotebookEvidence } from "../lib/guide-sync.mjs";
import { listNotes, createNote, proposeFromNote, listProposals } from "../lib/notes.mjs";
import { DEFAULT_VAULT_DIR } from "../lib/vault.mjs";

const now = new Date();
const guideTime = new Date(now.getTime() - 3 * 86400000).toISOString();
const reviewTime = new Date(now.getTime() - 1 * 86400000).toISOString();

const notebooks = [
  {
    id: "seed-gravity", mode: "guide", guide: "gravity", lang: "zh",
    journey: {
      page: 4, done: true, chat: [],
      record: [
        { selection: 1, visited: [0], attempts: [], passed: true, selected: "四分之一" },
        { selection: 1, visited: [0, 1], attempts: ["三分之一", "九分之一"], passed: true, selected: "九分之一" },
        { selection: 1, visited: [0, 1], attempts: ["不会，力一样大"], passed: true, selected: "不会，力一样大" },
        { selection: 1, visited: [0], attempts: ["F/2"], passed: true, selected: "F/2" },
      ],
      answer: "两颗星的质量都加倍，距离也加倍：质量乘积变成 4 倍，距离平方也变成 4 倍，所以引力不变。",
    },
  },
  {
    id: "seed-chemistry", mode: "guide", guide: "chemistry", lang: "zh",
    journey: {
      page: 4, done: true, chat: [],
      record: [
        { selection: 1, visited: [0], attempts: [], passed: true, selected: "盐溶解，油分层" },
        { selection: 1, visited: [0, 1], attempts: ["不能，要看静置后的分层"], passed: true, selected: "不能，要看静置后的分层" },
        { selection: 0, visited: [0, 1], attempts: ["哪一层在上面"], passed: true, selected: "哪一层在上面" },
        { selection: 0, visited: [0, 1], attempts: ["不同电荷相互吸引"], passed: true, selected: "不同电荷相互吸引" },
      ],
      answer: "只改变密度的思想实验里，液体变重后沉到下层，但仍然不互溶，所以浮沉和溶解要分开。",
    },
  },
  {
    id: "seed-history", mode: "guide", guide: "history", lang: "zh",
    journey: {
      page: 4, done: true, chat: [],
      record: [
        { selection: 0, visited: [0], attempts: [], passed: true, selected: "谁掌握军队" },
        { selection: 1, visited: [0, 1], attempts: ["后三头同盟成立"], passed: true, selected: "后三头同盟成立" },
        { selection: 1, visited: [0, 1], attempts: ["凯撒死于公元前 44 年", "士兵依赖将领兑现奖赏"], passed: true, selected: "士兵依赖将领兑现奖赏" },
        { selection: 1, visited: [0, 1], attempts: ["能", "不能，还要看谁实际掌权"], passed: true, selected: "不能，还要看谁实际掌权" },
      ],
      answer: "因为凯撒遇刺了，军队很强大。",
    },
  },
];

let appended = 0;
for (const nb of notebooks) {
  const r = syncNotebookEvidence(nb, { now: guideTime });
  appended += r.appended;
}

// 一条自主复习证据：让“密度与分层”从初步理解走到基本掌握，展示 secure 状态。
const rv = appendEvidence([{
  dedupeKey: "local|seed|review|chem.mixture.density_layering",
  conceptId: "chem.mixture.density_layering",
  sourceType: "review_self",
  sourceRef: { seed: true, selfRating: "explain" },
  outcome: "correct",
  independence: "self_report",
  strength: 0.55,
  confidence: 0.6,
  quote: "油变重会沉到下层，但仍然和水不互溶；密度只决定上下位置，不决定能否溶解。",
  status: "confirmed",
  verification: "self_report",
  createdAt: reviewTime,
  modelVersion: "p0-seed",
}]);
appended += rv.appended;

// 两条个人笔记；其中“乳化剂”提议收录，供教师端审核演示。
const notes = listNotes();
let emulsifier = notes.find((n) => n.title === "乳化剂");
if (!emulsifier) {
  emulsifier = createNote({
    title: "乳化剂",
    subject: "chemistry",
    content: "洗洁精里的乳化剂能让油污分散成小油滴，静置后也不容易重新聚并。它帮助油污被水冲走，但这仍然是乳化分散，不是溶解。",
    links: ["chem.solubility.emulsification", "chem.solubility.dispersion_vs_dissolution"],
  });
}
let timelineNote = notes.find((n) => n.title === "我的记忆：前 44 → 前 27");
if (!timelineNote) {
  timelineNote = createNote({
    title: "我的记忆：前 44 → 前 27",
    subject: "history",
    content: "前 44 凯撒遇刺；前 43 后三头同盟；前 31 亚克兴海战；前 27 屋大维获“奥古斯都”。公元前数字越小越晚。",
    links: ["hist.rome.timeline"],
  });
}
let proposal = listProposals().find((p) => p.sourceNoteId === emulsifier.id && p.status === "pending");
if (!proposal) {
  try {
    proposal = proposeFromNote(emulsifier.id, { rationale: "课堂延伸到生活中的乳化现象，建议收录为拓展卡。" });
  } catch (e) {
    if (e.status !== 409) throw e;
  }
}

const vault = loadVault(DEFAULT_VAULT_DIR);
const mastery = deriveMastery(vault.nodes, readProjected().items, { now });
const counts = Object.entries(mastery.summary.byState).map(([k, v]) => `${k}:${v}`).join(" ");
console.log(`演示数据已就绪：新增证据 ${appended} 条；状态 ${counts}`);
console.log(`概念：已探索 ${mastery.summary.concepts.explored}/${mastery.summary.concepts.total}，基本掌握及以上 ${mastery.summary.concepts.mastered}，需修复误解 ${mastery.summary.concepts.needsRepair}，待确认建议 ${mastery.summary.concepts.pendingCount}`);
console.log(`个人笔记 ${listNotes().length} 条；待审核提案 ${listProposals().filter((p) => p.status === "pending").length} 条`);
