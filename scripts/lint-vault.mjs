#!/usr/bin/env node
// 校验 vault 与 guide-map：字段、先修无环、别名冲突、悬空链接、三课选项覆盖，外加打磨轮新增的校验（见下方「打磨轮新增校验」）。
// 门槛是「0 错 0 警」（AGENTS.md §3）：错误与警告都会让退出码为 1。
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateVault, loadVault, DEFAULT_VAULT_DIR, EN_SECTION_MARKER } from "../lib/vault.mjs";
import { validateGuideMap, loadGuideMap, DEFAULT_GUIDE_MAP_FILE } from "../lib/guide-map.mjs";
import { guides as defaultGuides } from "../public/guide-data.js";

// 一组校验结果对应的退出码：只要有错误或警告就是 1
export function exitCodeOf(issues) {
  return issues.length ? 1 : 0;
}

// ----------------------------------------------------------------------
// 打磨轮新增校验（DECISIONS.md §3）。全部是错误级，只增不改既有校验：
//   ① 英文对照齐全（title_en / summary_en / stage_en / rubric_en / 英文小节），且不是中文原样照抄、不含中文字符；
//   ② 数字与公式片段和中文对得上：标题、摘要的数字必须完全相同；完成标准与正文不得出现中文里没有的数字；
//      中文里的公式片段（a = F/m、F/4、2r、Na⁺ …）英文里必须原样出现；
//   ③ stage 只能取规定的取值；
//   ④ 误解节点的标题必须以「误解：」开头（英文 Misconception: ），其他节点不得以此开头；
//   ⑤ 引导课里答「会 / 能」这类纯肯定作答、而题目里带方向词（更大 / 更小 …）时，被映射的误解节点
//      必须在标题 / 摘要 / 别名里出现同一个方向词，guide-map 对这个选项的说明也要出现（lang-04：节点方向与错选项相反的回归锁）。
// 「映射到误解的选项必须是错项」由 validateGuideMap 的 correct_choice_misconception 负责，这里不重复。
// 题目里没有方向词的映射（如历史课）无从机械比对，不查。
// 豁免：老师通过提案收录的新卡（id 以 PROPOSAL_ID_PREFIX 开头）发布时不带英文、学段是自由文本，
//       对它不要求「英文齐全」与学段取值（①③），不然老师一通过提案检查就变红；有英文的部分与其余检查照常。
// 换行符：本脚本不读卡片文件，节点文本都来自 lib/vault.mjs（读入时已把 CRLF 归一成 LF）；
//         guide-map.json 经 JSON.parse 读入，本来就不看换行符。
// ----------------------------------------------------------------------

export const STAGES = ["高中", "初中", "初中拓展", "初高中", "跨学科"];
export const MIS_PREFIX_ZH = "误解：";
export const MIS_PREFIX_EN = "Misconception: ";
// 老师通过提案收录的新卡：lib/notes.mjs 的 proposeFromNote 是唯一的提案来源，生成的 id 一律以 user. 开头，
// approveProposal 原样发布（不带英文；学段是自由文本，默认「待审核」）。官方节点都是以学科开头（phy. / chem. / hist. / mis. / method.）。
export const PROPOSAL_ID_PREFIX = "user.";
const isProposalCard = (n) => String(n.id || "").startsWith(PROPOSAL_ID_PREFIX);
// 英文里允许出现的中文字符（专有名词的中文原文名）：目前没有；要加就写在这里，并在测试的允许清单里同步
export const EN_CJK_ALLOWLIST = [];
// 中日韩文字、中文标点与全角符号（弯引号 “ ” ’ 属于通用标点，英文照常使用，不算在内）
const CJK_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const DIGITS_RE = /\d+(?:\.\d+)*/g;
// 公式片段：带等号的式子（等号两侧最多一个空格）；不含空白的「字母数字 + 运算符 / 上下标」片段（F/4、r×2、2r、Na⁺、m₁）
const FORMULA_RE = /[A-Za-z0-9\u00b2\u00b3\u2070-\u209f]+(?: ?= ?[A-Za-z0-9\u00b2\u00b3\u2070-\u209f]+)+|[A-Za-z0-9\u00b2\u00b3\u2070-\u209f]+(?:[×/+→][A-Za-z0-9\u00b2\u00b3\u2070-\u209f]+)+|[A-Za-z]+[\u00b2\u00b3\u2070-\u209f]+|\d+[\u00b2\u00b3\u2070-\u209f]+|[A-Za-z]+\d+|\d+[A-Za-z]+/g;
// 引导课题目里的方向词与纯肯定作答（只认这两个封闭清单，拿不准的不查）
const COMPARATIVES = ["更大", "更小", "更多", "更少", "更快", "更慢", "更长", "更短", "更高", "更低", "更强", "更弱", "更远", "更近", "更重", "更轻"];
const PLAIN_YES = new Set(["会", "能", "是", "对"]);

const digits = (s) => String(s ?? "").match(DIGITS_RE) || [];
const formulas = (s) => (String(s ?? "").match(FORMULA_RE) || []).map((t) => t.replace(/\s+/g, ""));
// 比较数字时去掉链接的显示文字（英文小节里的显示文字是别的节点的英文标题，不算这一段的内容）
const withoutLinkAliases = (s) => String(s ?? "").replace(WIKILINK_RE, "[[$1]]");
const cjkHits = (s) => {
  const hits = new Set(String(s ?? "").match(new RegExp(CJK_RE.source, "g")) || []);
  for (const allowed of EN_CJK_ALLOWLIST) hits.delete(allowed);
  return [...hits];
};

// 多重集合的包含：smaller 里的每个元素在 bigger 里都出现不少于同样多次
function containsBag(bigger, smaller) {
  const left = new Map();
  for (const x of bigger) left.set(x, (left.get(x) || 0) + 1);
  for (const x of smaller) {
    const c = left.get(x) || 0;
    if (c === 0) return false;
    left.set(x, c - 1);
  }
  return true;
}

// 一张卡片的英文文本，逐项对应中文：[字段名, 英文, 中文, 数字是否必须完全一致]
function englishPairs(n) {
  const pairs = [["title_en", n.title_en, n.title, true], ["summary_en", n.summary_en, n.summary, true]];
  (n.rubric || []).forEach((r, i) => pairs.push([`rubric_en[${i}]`, n.rubric_en?.[i]?.criterion, r.criterion, false]));
  pairs.push(["body_en", withoutLinkAliases(n.body_en), withoutLinkAliases(n.body), false]);
  return pairs;
}

// ① 英文对照齐全、不是照抄、不含中文字符；② 数字与公式片段和中文对得上
export function checkEnglish(nodes) {
  const issues = [];
  const bad = (n, code, message) => issues.push({ level: "error", code, nodeId: n.id, file: n.file, message });
  const stageWords = new Map();
  for (const n of nodes) {
    // 提案收录的新卡不要求英文齐全；下面「有英文就核对」的部分对它照常生效
    const noEnglishExpected = isProposalCard(n);
    if (!noEnglishExpected) {
      for (const key of ["title_en", "summary_en", "stage_en"]) {
        if (!String(n[key] || "").trim()) bad(n, "missing_english", `缺少英文 ${key}`);
      }
      if (!String(n.body_en || "").trim()) bad(n, "missing_english", `正文缺少英文小节（在正文末尾另起一行 ${EN_SECTION_MARKER}，下面写英文）`);
    }
    if (Array.isArray(n.rubric_en) && n.rubric_en.length) {
      if (n.rubric_en.length !== n.rubric.length) bad(n, "rubric_en_mismatch", `rubric_en 有 ${n.rubric_en.length} 条，rubric 有 ${n.rubric.length} 条，应一一对应`);
      n.rubric_en.forEach((r, i) => {
        if (!String(r?.criterion || "").trim()) bad(n, "missing_english", `rubric_en[${i}] 缺少 criterion`);
        if (n.rubric[i] && r.level !== n.rubric[i].level) bad(n, "rubric_en_mismatch", `rubric_en[${i}] 的 level（${r.level}）与 rubric[${i}]（${n.rubric[i].level}）不一致`);
      });
    } else if (!noEnglishExpected) bad(n, "missing_english", "缺少英文 rubric_en");
    if (String(n.body_en || "").includes(EN_SECTION_MARKER)) bad(n, "en_marker_duplicate", "英文小节里又出现了一次标记行（一张卡片只能有一个英文小节）");
    if (!String(n.body || "").trim()) bad(n, "chinese_body_missing", "标记行之前没有中文正文（英文小节必须放在正文末尾）");
    const stageEn = String(n.stage_en || "").trim();
    if (stageEn) {
      const seen = stageWords.get(n.stage);
      if (seen && seen !== stageEn) bad(n, "stage_en_mismatch", `学段「${n.stage}」的英文前后不一致：${seen} / ${stageEn}`);
      else stageWords.set(n.stage, stageEn);
    }
    const stageCjk = cjkHits(stageEn);
    if (stageCjk.length) bad(n, "english_contains_cjk", `stage_en 里出现中文字符：${stageCjk.join(" ")}`);

    for (const [field, en, zh, strictDigits] of englishPairs(n)) {
      const text = String(en ?? "").trim();
      if (!text) continue; // 没有英文：上面已经报过（提案收录的新卡豁免）
      if (text === String(zh ?? "").trim()) bad(n, "english_same_as_chinese", `${field} 与中文相同（没有翻译）`);
      const cjk = cjkHits(text);
      if (cjk.length) bad(n, "english_contains_cjk", `${field} 里出现中文字符：${cjk.join(" ")}`);
      const zhDigits = digits(zh), enDigits = digits(en);
      const numbersOk = strictDigits ? containsBag(enDigits, zhDigits) && containsBag(zhDigits, enDigits) : containsBag(zhDigits, enDigits);
      if (!numbersOk) bad(n, "english_numbers_mismatch", `${field} 的数字中英不一致：中文 [${zhDigits.join(" ")}] / 英文 [${enDigits.join(" ")}]`);
      const zhFormulas = formulas(zh), enFormulas = formulas(en);
      if (!containsBag(enFormulas, zhFormulas)) bad(n, "english_formula_mismatch", `${field} 的公式片段英文里没有原样出现：中文 [${zhFormulas.join(" ")}] / 英文 [${enFormulas.join(" ")}]`);
    }
  }
  return issues;
}

// ③ stage 只能取规定的取值（老师通过提案收录的新卡除外：它的学段是自由文本，默认「待审核」）
export function checkStage(nodes) {
  const issues = [];
  for (const n of nodes) {
    if (!STAGES.includes(n.stage) && !isProposalCard(n)) {
      issues.push({ level: "error", code: "bad_stage", nodeId: n.id, file: n.file, message: `stage 不合法：${n.stage || "（空）"}（只能是 ${STAGES.join(" / ")}）` });
    }
  }
  return issues;
}

// ④ 误解节点的标题必须带「误解：」前缀（学习地图、教师页、报告、演示回放都靠它辨认误解），其他节点不得以此开头；英文同理
export function checkTitlePrefix(nodes) {
  const issues = [];
  for (const n of nodes) {
    const isMis = n.type === "misconception";
    if (isMis ? !n.title.startsWith(MIS_PREFIX_ZH) : n.title.startsWith(MIS_PREFIX_ZH)) {
      issues.push({
        level: "error", code: "misconception_prefix", nodeId: n.id, file: n.file,
        message: isMis ? `误解节点的标题必须以「${MIS_PREFIX_ZH}」开头：${n.title}` : `这不是误解节点，标题不能以「${MIS_PREFIX_ZH}」开头：${n.title}`,
      });
    }
    if (n.title_en && (isMis ? !n.title_en.startsWith(MIS_PREFIX_EN) : n.title_en.startsWith(MIS_PREFIX_EN))) {
      issues.push({
        level: "error", code: "misconception_prefix", nodeId: n.id, file: n.file,
        message: isMis ? `误解节点的英文标题必须以「${MIS_PREFIX_EN.trim()}」开头：${n.title_en}` : `这不是误解节点，英文标题不能以「${MIS_PREFIX_EN.trim()}」开头：${n.title_en}`,
      });
    }
  }
  return issues;
}

// ⑤ 引导课错选项 → 误解节点的方向一致性（lang-04 的回归锁）
export function checkGuideDirection(map, guides, vault) {
  const issues = [];
  const mapGuides = map?.guides || {};
  for (const [key, guide] of Object.entries(guides || {})) {
    const gm = mapGuides[key];
    if (!gm || !Array.isArray(gm.steps)) continue;
    (guide.steps || []).forEach((step, i) => {
      const sm = gm.steps.find((s) => s && s.index === i);
      if (i === 0 || typeof step.ask !== "string" || !sm?.choices) return;
      const words = COMPARATIVES.filter((w) => step.ask.includes(w));
      if (words.length !== 1) return;
      const word = words[0];
      for (const [choice, meta] of Object.entries(sm.choices)) {
        const id = meta?.misconceptionId;
        if (!id || !PLAIN_YES.has(String(choice).trim())) continue;
        const node = vault?.byId?.get(id);
        if (!node) continue; // 误解 id 是否存在由 validateGuideMap 负责
        const where = `guide ${key} 第 ${i + 1} 步（index ${i}）问「${step.ask}」，答「${choice}」等于认定了「${word}」`;
        const nodeText = [node.title, node.summary, ...(node.aliases || [])].join("\n");
        // 节点与映射说明分别查：只改了一边、另一边还反着，也要报出来
        if (!nodeText.includes(word)) {
          issues.push({
            level: "error", code: "misconception_direction", nodeId: id, guide: key, step: i,
            message: `${where}；误解节点 ${id} 的标题 / 摘要 / 别名里都没有出现「${word}」，方向可能相反（见 docs/内容审计.md 第 7 节）`,
          });
        } else if (meta.note && !String(meta.note).includes(word)) {
          issues.push({
            level: "error", code: "misconception_direction", nodeId: id, guide: key, step: i,
            message: `${where}；guide-map 对这个选项的说明里没有出现「${word}」，与节点方向不一致：${meta.note}`,
          });
        }
      }
    });
  }
  return issues;
}

// 打磨轮新增的全部校验：给命令行与本轮测试共用
export function checkPolish(nodes, map, guides = defaultGuides, vault = { byId: new Map(nodes.map((n) => [n.id, n])) }) {
  return [...checkStage(nodes), ...checkTitlePrefix(nodes), ...checkEnglish(nodes), ...checkGuideDirection(map, guides, vault)];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const vaultDir = process.env.DYNA_VAULT_DIR || DEFAULT_VAULT_DIR;
  const mapFile = process.env.DYNA_GUIDE_MAP || DEFAULT_GUIDE_MAP_FILE;
  const vault = loadVault(vaultDir);
  const v = validateVault(vaultDir);
  const map = loadGuideMap(mapFile);
  const g = validateGuideMap(map, undefined, vault);
  const extra = checkPolish(vault.nodes, map, defaultGuides, vault);
  const all = [
    ...v.issues,
    ...g.issues.map((i) => ({ ...i, source: "guide-map" })),
    ...extra.map((i) => ({ ...i, source: "polish" })),
  ];
  const errors = all.filter((i) => i.level === "error");
  const warns = all.filter((i) => i.level !== "error");
  console.log(`vault: ${v.counts.total} 个节点（concept ${v.counts.concept} / method ${v.counts.method} / misconception ${v.counts.misconception}）`);
  console.log(`guide-map: ${g.ok ? "三本引导课覆盖完整" : "存在问题"}`);
  for (const i of all) {
    console.log(`${i.level === "error" ? "✗" : "!"} [${i.code}] ${i.message}${i.file ? ` (${i.file})` : ""}`);
  }
  if (exitCodeOf(all)) {
    console.error(`\n失败：${errors.length} 个错误，${warns.length} 个警告（门槛是 0 错 0 警）`);
    process.exit(1);
  }
  console.log(`\n通过：0 个错误，0 个警告`);
}
