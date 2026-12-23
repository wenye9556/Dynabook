// 演示数据种子：三本学完的引导课笔记本（连同三科证据）、一条复习证据、两条个人笔记、一条待审核提案。
// 不删除既有数据；重复运行幂等——证据靠 dedupeKey，笔记本靠同 id 文件，笔记靠同标题，提案靠「同笔记已有待审核提案」。
// scripts/seed-demo.mjs（npm run demo:seed）与 POST /api/demo/seed、/api/demo/enter 共用这一份逻辑。
import fs from "node:fs";
import path from "node:path";
import { loadVault, DEFAULT_VAULT_DIR } from "./vault.mjs";
import { appendEvidence, readProjected } from "./evidence.mjs";
import { deriveMastery } from "./mastery.mjs";
import { syncNotebookEvidence } from "./guide-sync.mjs";
import { listNotes, createNote, proposeFromNote, listProposals } from "./notes.mjs";
import { resolveOpts, notebooksDir, writeJsonAtomic } from "./config.mjs";
import { courseFor } from "../public/guide-data.js";

// 三本引导课的作答记录（与真实引导课保存的 journey 同构）。id 既是笔记本文件名，也是证据里的 notebookId。
export const SEED_NOTEBOOKS = [
  {
    id: "seed-gravity", guide: "gravity",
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
    id: "seed-chemistry", guide: "chemistry",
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
    id: "seed-history", guide: "history",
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

// 引导课本的字段与 POST /api/notebooks 建出来的一致。因为 journey 已经走完，plan / pages / pageIndex 也按「学完」的状态写，
// 书架卡片才会显示「进度 5/5」而不是「未开始」，和地图里的证据对得上。
function seedNotebook(seed, at) {
  const guide = courseFor(seed.guide, "zh");
  const names = [...guide.steps.map((s) => s.title), "回顾"];
  return {
    id: seed.id, mode: "guide", guide: seed.guide,
    title: guide.title, purpose: guide.question,
    motivation: "", depth: "", lang: "zh",
    createdAt: at, updatedAt: at,
    plan: { title: guide.title, nodes: names.map((name, i) => ({ name, id: "s" + i, status: "done" })) },
    pages: names.map(() => ({ items: [] })),
    log: [], profileNotes: [], pageIndex: names.length - 1,
    journey: JSON.parse(JSON.stringify(seed.journey)),
  };
}

/**
 * 种演示数据。幂等：已有的（证据、笔记本、笔记、待审核提案）一律跳过，只补缺的。
 * @param {{dataDir?: string, vaultDir?: string, learnerId?: string, now?: Date}} opts
 * @returns {{ok: true, appended: number, firstTime: boolean, counts: object, summary: object, totals: object}}
 *   appended：这次新写进账本的证据条数；firstTime：这个数据目录之前有没有演示数据；counts：这次新建的数量。
 */
export function seedDemo(opts = {}) {
  const { dataDir } = resolveOpts(opts);
  const now = opts.now || new Date();
  const guideTime = new Date(now.getTime() - 3 * 86400000).toISOString();
  const reviewTime = new Date(now.getTime() - 1 * 86400000).toISOString();
  const dir = notebooksDir(dataDir);
  const firstSeedFile = path.join(dir, SEED_NOTEBOOKS[0].id + ".json");
  const firstTime = readProjected(opts).items.length === 0 && !fs.existsSync(firstSeedFile);

  // 三本引导课本：已有同 id 文件（学生可能已经写过）就不动；证据按磁盘上那一份同步，和书架保持一致
  let appended = 0, notebooks = 0;
  for (const seed of SEED_NOTEBOOKS) {
    let nb;
    const file = path.join(dir, seed.id + ".json");
    try { nb = JSON.parse(fs.readFileSync(file, "utf8")); } catch { nb = null; }
    if (!nb || typeof nb !== "object") {
      nb = seedNotebook(seed, new Date(now.getTime() - 3 * 86400000 + 40 * 60000).toISOString());
      writeJsonAtomic(file, nb);
      notebooks++;
    }
    appended += syncNotebookEvidence(nb, { ...opts, now: guideTime }).appended;
  }

  // 一条自主复习证据：让“密度与分层”从初步理解走到基本掌握，展示 secure 状态。
  const review = appendEvidence([{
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
  }], opts);
  appended += review.appended;

  // 两条个人笔记；其中“乳化剂”提议收录，供教师端审核演示。
  let notes = 0;
  const findNote = (title) => listNotes(opts).find((n) => n.title === title);
  let emulsifier = findNote("乳化剂");
  if (!emulsifier) {
    emulsifier = createNote({
      title: "乳化剂",
      subject: "chemistry",
      content: "洗洁精里的乳化剂能让油污分散成小油滴，静置后也不容易重新聚并。它帮助油污被水冲走，但这仍然是乳化分散，不是溶解。",
      links: ["chem.solubility.emulsification", "chem.solubility.dispersion_vs_dissolution"],
    }, opts);
    notes++;
  }
  if (!findNote("我的记忆：前 44 → 前 27")) {
    createNote({
      title: "我的记忆：前 44 → 前 27",
      subject: "history",
      content: "前 44 凯撒遇刺；前 43 后三头同盟；前 31 亚克兴海战；前 27 屋大维获“奥古斯都”。公元前数字越小越晚。",
      links: ["hist.rome.timeline"],
    }, opts);
    notes++;
  }
  let proposals = 0;
  const pendingFor = (noteId) => listProposals(opts).find((p) => p.sourceNoteId === noteId && p.status === "pending");
  if (!pendingFor(emulsifier.id)) {
    try {
      proposeFromNote(emulsifier.id, { rationale: "课堂延伸到生活中的乳化现象，建议收录为拓展卡。" }, opts);
      proposals++;
    } catch (e) {
      if (e.status !== 409) throw e;   // 并发下别人刚建了提案：按已有处理
    }
  }

  const vault = loadVault(opts.vaultDir || DEFAULT_VAULT_DIR);
  const mastery = deriveMastery(vault.nodes, readProjected(opts).items, { now });
  return {
    ok: true,
    appended,
    firstTime,
    counts: { guide: appended - review.appended, review: review.appended, notebooks, notes, proposals },
    summary: mastery.summary,
    totals: { notes: listNotes(opts).length, pendingProposals: listProposals(opts).filter((p) => p.status === "pending").length },
  };
}
