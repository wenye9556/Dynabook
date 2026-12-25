// 打磨轮 · 知识库内容（DECISIONS.md §3）的回归锁。
//   ① 误解节点 mis.phy.smaller_mass_less_force 改成方向中性的标题（lang-04）；
//   ② 27 个节点的英文对照（lang-15）：字段齐全、不含中文字符、数字与公式和中文一致、既有字段逐字节不变；
//   ③ lint 新增的校验对一个故意弄坏的副本会报错（lang-04 / lang-27）；
//   ④ 换行符归一（72cc50c 之后回修）：Windows 上重新克隆 / 检出时换行符是 CRLF，解析结果要与 LF 检出逐字节相同；
//   ⑤ 老师通过提案收录的新卡没有英文：lint 不要求它英文齐全（同一批回修）。
// 本文件自己也不依赖工作区的换行符：读到的文本先归一成 LF 再比对，副本可以按需写成 CRLF。
// 真知识库只读；会弄坏的副本都放在系统临时目录里。纯 node，不起服务，不读写 data/（提案流程用临时的数据目录与知识库副本）。
// 红线 8：这里的断言只增不改；既有断言的同步见 test/polish-ai-paths.test.mjs（只同步了编码旧标题的 6 处）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  DEFAULT_VAULT_DIR, EN_SECTION_MARKER, computeVaultVersion, getNodeDetail, loadVault, parseCard, readOfficialFiles,
  splitBodySections, validateVault,
} from "../lib/vault.mjs";
import { loadGuideMap, validateGuideMap } from "../lib/guide-map.mjs";
import { createNote, proposeFromNote, approveProposal } from "../lib/notes.mjs";
import { guides } from "../public/guide-data.js";
import { STAGES, MIS_PREFIX_ZH, MIS_PREFIX_EN, EN_CJK_ALLOWLIST, checkPolish } from "../scripts/lint-vault.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIS_ID = "mis.phy.smaller_mass_less_force";
// DECISIONS.md §3-①：由「误解：质量小的星受力更小」改成方向中性的标题，id 不变
const MIS_TITLE = "误解：两颗星受到的引力不相等";
// 27 个节点的 id（lib/vault.mjs 的读取顺序）：id、文件名、数量都不许变
const IDS = [
  "chem.ions.water_orientation", "chem.mixture.density_layering", "chem.solubility.dispersion_vs_dissolution",
  "chem.solubility.dissolution", "chem.solubility.emulsification", "mis.chem.light_oil_not_dissolve",
  "mis.chem.stirred_oil_dissolved", "method.control_variables", "method.evidence_explanation",
  "method.model_representation", "method.multi_factor", "hist.rome.causal_mechanism", "hist.rome.event_vs_structure",
  "hist.rome.evidence_interpretation", "hist.rome.form_vs_power", "hist.rome.long_term_pressures", "hist.rome.timeline",
  "mis.hist.caesar_death_restores_republic", "mis.hist.institutions_equal_republic", "mis.phy.distance_linear",
  "mis.phy.smaller_mass_less_force", "phy.grav.distance_inverse_square", "phy.grav.interaction_pair",
  "phy.grav.joint_change", "phy.grav.mass_acceleration", "phy.grav.mass_product", "phy.grav.point_mass_model",
];
// 改动前的字段（打磨轮之前的 lib/vault.mjs），顺序也锁住；英文对照的字段一律排在它们后面
const LEGACY_KEYS = ["id", "type", "title", "subject", "stage", "summary", "aliases", "prerequisites", "confusable_with", "targets", "cross_links", "sources", "rubric", "body", "linkRefs", "layer", "file"];
const EN_KEYS = ["title_en", "summary_en", "stage_en", "rubric_en", "body_en", "linkRefs_en"];
const EN_FM_KEYS = ["title_en", "summary_en", "stage_en", "rubric_en"];
// 中日韩文字、中文标点与全角符号（弯引号 “ ” ’ 属于通用标点，英文照常使用，不算在内）
const CJK_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/g;
// 专有名词的中文原文名允许清单：目前为空——英文里不出现任何中文字符。
// 将来要放行某个专名，在这里登记，并与 scripts/lint-vault.mjs 的 EN_CJK_ALLOWLIST 保持一致。
const CJK_ALLOWLIST = [];

const tmpDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
const allFiles = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) allFiles(f, out); else out.push(f);
  }
  return out;
};
// 知识库内容副本（concepts + _meta），与 test/polish-scripts.test.mjs 的复制方式相同。
// eol 是副本的换行符：默认一律写成 LF（不管工作区自己是 LF，还是被 git 检出成了 CRLF）；"crlf" 用来模拟 Windows 上的重新检出。
const EOL_OF = { lf: "\n", crlf: "\r\n" };
function vaultCopy(eol = "lf") {
  const d = tmpDir("dynabook-polish-vault-en-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  for (const f of allFiles(d)) fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n").replace(/\n/g, EOL_OF[eol]), "utf8");
  return d;
}
const fileOf = (vault, id) => path.join(vault.vaultDir, vault.byId.get(id).file);
const mapOf = (vault) => loadGuideMap(path.join(vault.vaultDir, "_meta", "guide-map.json"));
// 一份副本上本轮新增校验的结果（只取错误码，排序后比较）
const polishCodes = (dir) => {
  const vault = loadVault(dir);
  return checkPolish(vault.nodes, mapOf(vault), guides, vault).map((i) => i.code).sort();
};
// 改一张卡：读出来（先归一成 LF，替换都按 LF 写）、改、写回去（LF）
function editCard(file, fn) {
  const next = fn(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n"));
  assert.ok(!/\r\n/.test(next), "测试里写回的文件保持 LF");
  fs.writeFileSync(file, next, "utf8");
}
const cjkIn = (text) => [...new Set(String(text).match(CJK_RE) || [])].filter((c) => !CJK_ALLOWLIST.includes(c));
const runLint = (env) => {
  const e = { ...process.env, ...env };
  if (env.DYNA_VAULT_DIR === undefined) { delete e.DYNA_VAULT_DIR; delete e.DYNA_GUIDE_MAP; }
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", "lint-vault.mjs")], { cwd: ROOT, env: e, encoding: "utf8" });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
};
// 改动前的 normalizeNode（打磨轮之前 lib/vault.mjs 的实现，原样抄在这里作对照）
function legacyNode(fm, body, links, relFile) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  return {
    id: String(fm.id ?? ""),
    type: String(fm.type ?? ""),
    title: String(fm.title ?? ""),
    subject: String(fm.subject ?? ""),
    stage: String(fm.stage ?? ""),
    summary: String(fm.summary ?? ""),
    aliases: arr(fm.aliases).map(String),
    prerequisites: arr(fm.prerequisites).map(String),
    confusable_with: arr(fm.confusable_with).map(String),
    targets: arr(fm.targets).map(String),
    cross_links: arr(fm.cross_links).map((x) => ({
      to: String(x?.to ?? ""),
      relation: String(x?.relation ?? ""),
      rationale: String(x?.rationale ?? ""),
    })),
    sources: arr(fm.sources).map(String),
    rubric: arr(fm.rubric).map((x) => ({
      level: String(x?.level ?? ""),
      criterion: String(x?.criterion ?? ""),
    })),
    body: String(body || "").trim(),
    linkRefs: links,
    layer: "official",
    file: relFile,
  };
}

// ======================================================================
// ② 英文对照：27 个节点
// ======================================================================

test("27 个节点的 id、文件名、数量都不变", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  assert.deepEqual(vault.nodes.map((n) => n.id), IDS);
  for (const n of vault.nodes) assert.equal(n.file, `concepts/${n.subject}/${n.id}.md`, n.id);
  assert.ok(STAGES.includes("高中") && STAGES.length === 5, "学段的允许取值是 5 个");
});

test("27 个节点都有英文字段，英文里不含中文字符，也不是中文的原样照抄", () => {
  assert.deepEqual(EN_CJK_ALLOWLIST, CJK_ALLOWLIST, "允许清单在 lint 与测试里是同一份");
  const vault = loadVault(DEFAULT_VAULT_DIR);
  const stageWords = new Map();
  for (const n of vault.nodes) {
    assert.ok(n.title_en.trim() && n.summary_en.trim() && n.stage_en.trim() && n.body_en.trim(), `${n.id}：title_en / summary_en / stage_en / 英文小节都要有`);
    assert.equal(n.rubric_en.length, n.rubric.length, `${n.id}：rubric_en 与 rubric 一一对应`);
    n.rubric_en.forEach((r, i) => {
      assert.equal(r.level, n.rubric[i].level, `${n.id}：rubric_en[${i}] 的 level 相同`);
      assert.ok(r.criterion.trim(), `${n.id}：rubric_en[${i}] 有 criterion`);
    });
    const texts = [["title_en", n.title_en], ["summary_en", n.summary_en], ["stage_en", n.stage_en], ["body_en", n.body_en], ...n.rubric_en.map((r, i) => [`rubric_en[${i}]`, r.criterion])];
    for (const [field, text] of texts) assert.deepEqual(cjkIn(text), [], `${n.id} 的 ${field} 里出现中文字符`);
    assert.notEqual(n.title_en, n.title, `${n.id}：英文标题不是中文`);
    assert.notEqual(n.summary_en, n.summary, `${n.id}：英文摘要不是中文`);
    // 同一个学段只有一种英文，不同学段的英文互不相同
    if (stageWords.has(n.stage)) assert.equal(stageWords.get(n.stage), n.stage_en, `${n.id}：学段「${n.stage}」的英文要一致`);
    else stageWords.set(n.stage, n.stage_en);
  }
  assert.equal(new Set(stageWords.values()).size, stageWords.size, "不同学段的英文互不相同");
  // 误解节点的英文标题带 Misconception: 前缀，其他节点不带（与中文的「误解：」对应）
  for (const n of vault.nodes) {
    assert.equal(n.title.startsWith(MIS_PREFIX_ZH), n.type === "misconception", `${n.id}：中文前缀`);
    assert.equal(n.title_en.startsWith(MIS_PREFIX_EN), n.type === "misconception", `${n.id}：英文前缀`);
  }
});

test("英文小节：在正文末尾、以英文标题起头，链接与中文正文一一对应", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  for (const n of vault.nodes) {
    assert.ok(n.body_en.startsWith(`# ${n.title_en}\n`), `${n.id}：英文小节第一行是英文标题`);
    assert.ok(!n.body.includes(EN_SECTION_MARKER) && !n.body_en.includes(EN_SECTION_MARKER), `${n.id}：标记行只出现一次，且不在中文段里`);
    assert.deepEqual(cjkIn(n.linkRefs_en.map((l) => l.alias || "").join("\n")), [], `${n.id}：英文小节里链接的显示文字也是英文`);
    assert.deepEqual(n.linkRefs_en.map((l) => l.target), n.linkRefs.map((l) => l.target), `${n.id}：英文小节的链接与中文正文目标相同、顺序相同`);
  }
});

test("数字与公式片段：标题、摘要与中文完全一致；完成标准与正文没有中文里没有的数字；公式原样出现（真实知识库 0 问题）", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  assert.deepEqual(checkPolish(vault.nodes, mapOf(vault), guides, vault), []);
  // 规则本身（用合成的卡片验，不依赖现有内容）
  const base = () => ({
    id: "t.a", file: "concepts/physics/t.a.md", type: "concept", stage: "高中", stage_en: "High school", aliases: [],
    title: "距离变为 2 倍", title_en: "The distance becomes 2 times as large",
    summary: "引力变为 1/4", summary_en: "the force becomes 1/4",
    rubric: [{ level: "explain", criterion: "能用 a = F/m 解释 2r 时 F/4" }],
    rubric_en: [{ level: "explain", criterion: "Can use a = F/m to explain F/4 at 2r" }],
    body: "看读数：间距 2r 时引力是 F/4。", body_en: "Read it: at a distance of 2r the force is F/4.",
  });
  const codes = (node) => checkPolish([node], { guides: {} }, {}, { byId: new Map([[node.id, node]]) }).map((i) => i.code);
  assert.deepEqual(codes(base()), []);
  assert.deepEqual(codes({ ...base(), title_en: "The distance becomes 3 times as large" }), ["english_numbers_mismatch"], "标题的数字必须完全一致");
  assert.deepEqual(codes({ ...base(), summary_en: "the force becomes 1/4 of what it was" }), [], "摘要：同样的数字，换个说法可以");
  assert.deepEqual(codes({ ...base(), body_en: "Read it: at a distance of 2r the force is F/4. In 99 BCE nothing happened." }), ["english_numbers_mismatch"], "正文不得出现中文里没有的数字");
  assert.deepEqual(codes({ ...base(), body_en: "Read it: in March the force was F/4 at 2r." }), [], "正文里数字变少不报（月份、两次 / 三个这类写成英文词的数字无法机械比对，由翻译人负责）");
  assert.deepEqual(codes({ ...base(), rubric_en: [{ level: "explain", criterion: "Can use the formula to explain F/4 at 2r" }] }), ["english_formula_mismatch"], "中文里的公式片段英文里必须原样出现");
  assert.deepEqual(codes({ ...base(), rubric_en: [{ level: "explain", criterion: "Can use a=F/m to explain F/4 at 2r" }] }), [], "公式里的空格不计");
  assert.deepEqual(codes({ ...base(), summary_en: "引力 becomes 1/4" }), ["english_contains_cjk"], "英文里不许出现中文字符");
  assert.deepEqual(codes({ ...base(), title_en: "距离变为 2 倍" }), ["english_same_as_chinese", "english_contains_cjk"], "照抄中文");
  assert.deepEqual(codes({ ...base(), rubric_en: [] }), ["missing_english"], "rubric_en 不能缺");
  assert.deepEqual(codes({ ...base(), rubric_en: [{ level: "apply", criterion: "Can use a = F/m to explain F/4 at 2r" }] }), ["rubric_en_mismatch"], "rubric_en 的 level 要与 rubric 对应");
  assert.deepEqual(codes({ ...base(), body_en: "Read it: at a distance of 2r the force is F/4.\n<!-- lang: en -->\nAgain." }), ["en_marker_duplicate"], "英文小节只能有一个");
  assert.deepEqual(codes({ ...base(), stage: "高一" }), ["bad_stage"], "stage 只能取规定的取值");
  assert.deepEqual(codes({ ...base(), stage_en: "Grade 10" }), [], "只有一个节点时学段英文无从冲突");
  const same = { ...base(), id: "t.b", file: "concepts/physics/t.b.md", stage_en: "Senior high" };
  const pair = (nodes) => checkPolish(nodes, { guides: {} }, {}, { byId: new Map(nodes.map((n) => [n.id, n])) }).map((i) => i.code);
  assert.deepEqual(pair([base(), same]), ["stage_en_mismatch"], "同一个学段的英文前后要一致");
  assert.deepEqual(pair([base(), { ...same, stage: "初中" }]), [], "不同学段可以有不同的英文");
});

test("标题前缀：误解节点带「误解：」，其他节点不带；英文同理", () => {
  const node = (over) => ({ id: "t.a", file: "concepts/x/t.a.md", title: "溶解", title_en: "Dissolution", type: "concept", ...over });
  const codes = (n) => checkPolish([n], { guides: {} }, {}, { byId: new Map([[n.id, n]]) }).filter((i) => i.code === "misconception_prefix");
  assert.equal(codes(node({})).length, 0);
  assert.equal(codes(node({ type: "misconception" })).length, 2, "误解节点：中英文都缺前缀");
  assert.equal(codes(node({ title: "误解：溶解" })).length, 1, "普通节点的中文标题不能带「误解：」");
  assert.equal(codes(node({ title_en: "Misconception: Dissolution" })).length, 1, "普通节点的英文标题不能带 Misconception:");
});

// ======================================================================
// 既有字段逐字节不变（只追加英文字段）
// ======================================================================

test("loadVault 的既有字段与改动前逐字节相同：键与顺序不变，取值等于改动前的实现；英文只排在后面", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  for (const f of readOfficialFiles(DEFAULT_VAULT_DIR)) {
    const card = parseCard(f.raw);
    const node = vault.byId.get(card.frontmatter.id);
    assert.deepEqual(Object.keys(node), [...LEGACY_KEYS, ...EN_KEYS], `${f.rel}：节点字段`);
    const { title_en, summary_en, stage_en, rubric_en, body_en, linkRefs_en, ...original } = node;
    assert.equal(JSON.stringify(original), JSON.stringify(legacyNode(card.frontmatter, card.body, card.links, f.rel)), `${f.rel}：既有字段逐字节相同`);
    // frontmatter：原有键原样在前，英文键跟在最后一个原有键之后
    const fmKeys = Object.keys(card.frontmatter);
    const legacyFm = fmKeys.filter((k) => !EN_FM_KEYS.includes(k));
    assert.ok(legacyFm.includes("rubric") && legacyFm.indexOf("rubric") === legacyFm.length - 1, `${f.rel}：原有键的顺序不变，rubric 仍是最后一个原有键`);
    assert.deepEqual(fmKeys.slice(legacyFm.length), EN_FM_KEYS, `${f.rel}：英文键排在原有键之后`);
    // 正文在标记行处切成两段：中文段 = 标记行之前，英文段 = 标记行之后
    const marker = `\n${EN_SECTION_MARKER}\n`;
    const at = f.raw.indexOf(marker);
    assert.ok(at > 0 && at === f.raw.lastIndexOf(marker), `${f.rel}：正文末尾有且只有一个标记行`);
    const afterFm = (s) => s.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
    assert.equal(node.body, afterFm(f.raw.slice(0, at)).trim(), `${f.rel}：body 只取中文段`);
    assert.equal(node.body_en, f.raw.slice(at + marker.length).trim(), `${f.rel}：body_en 取英文段`);
    assert.ok(node.body_en.length > 0 && f.raw.slice(at + marker.length).trim().startsWith(`# ${node.title_en}`), `${f.rel}：英文小节紧跟标记行`);
  }
});

test("没有英文的卡片（改动前的老卡、提案收录的新卡）：解析结果与改动前逐字节相同，英文字段为空", () => {
  const raw = "---\nid: t.a\ntype: concept\ntitle: 测试节点\nsubject: physics\nstage: 高中\nsummary: 摘要\n---\n\n# 测试节点\n\n## 关联\n- [[t.b|别名]]\n";
  const card = parseCard(raw);
  const afterFm = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  assert.equal(card.body, afterFm, "body 是 frontmatter 之后的全部正文");
  assert.deepEqual(card.links, [{ target: "t.b", alias: "别名" }]);
  assert.equal(card.body_en, "");
  assert.deepEqual(card.links_en, []);
  // 经 loadVault 走一遍：节点带空的英文字段，链接照常能解析
  const dir = tmpDir("dynabook-polish-vault-legacy-");
  try {
    const d = path.join(dir, "concepts", "test");
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "t.b.md"), "---\nid: t.b\ntype: concept\ntitle: 另一节点\nsubject: physics\nstage: 高中\nsummary: 摘要\n---\n\n# 另一节点\n", "utf8");
    fs.writeFileSync(path.join(d, "t.a.md"), raw, "utf8");
    const node = loadVault(dir).byId.get("t.a");
    const { title_en, summary_en, stage_en, rubric_en, body_en, linkRefs_en, ...original } = node;
    assert.deepEqual([title_en, summary_en, stage_en, body_en], ["", "", "", ""]);
    assert.deepEqual([rubric_en, linkRefs_en], [[], []]);
    assert.equal(JSON.stringify(original), JSON.stringify(legacyNode(card.frontmatter, card.body, card.links, node.file)));
    assert.equal(node.body, afterFm.trim());
    assert.ok(!validateVault(dir).issues.some((i) => ["dangling_wikilink", "self_wikilink"].includes(i.code)), "老卡的链接照常能解析");
  } finally { rm(dir); }
});

test("节点详情：英文字段随节点一并带出，既有字段形状不变", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  const detail = getNodeDetail(vault, "phy.grav.distance_inverse_square");
  assert.equal(detail.node.title_en, vault.byId.get("phy.grav.distance_inverse_square").title_en);
  assert.equal(detail.node.body_en.split("\n")[0], `# ${detail.node.title_en}`);
  assert.deepEqual(detail.node.linkRefs_en.map((l) => l.target), detail.node.linkRefs.map((l) => l.target));
  for (const o of detail.outgoing) assert.deepEqual(Object.keys(o), ["target", "alias", "title"], "outgoing 的形状不变");
  for (const b of detail.backlinks) assert.deepEqual(Object.keys(b), ["from", "title"], "backlinks 的形状不变");
  // 图数据不夹带英文字段
  for (const e of vault.edges) assert.ok(!Object.keys(e).some((k) => k.endsWith("_en")), "edges 不变");
});

// ======================================================================
// ① 误解节点方向（lang-04 · DECISIONS.md §3-①）
// ======================================================================

test("误解节点 mis.phy.smaller_mass_less_force：方向中性的新标题生效，id 不变，引导课错选项与它同向", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  const node = vault.byId.get(MIS_ID);
  assert.equal(node.id, MIS_ID);
  assert.equal(node.title, MIS_TITLE);
  assert.equal(node.body.split("\n")[0], `# ${MIS_TITLE}`, "正文标题跟着改");
  assert.ok(node.summary.includes("受力更小") && node.summary.includes("受力更大"), "摘要同时覆盖两个相反方向");
  assert.ok(node.aliases.includes("质量小的星受力更小") && node.aliases.includes("质量小的星受力更大"), "别名同时覆盖两个相反方向");
  assert.ok(node.body_en.startsWith(`# ${node.title_en}\n`) && node.title_en.startsWith(MIS_PREFIX_EN));
  // rubric 与 targets 没有动（评审 T14：rubric 两条不动）
  assert.deepEqual(node.rubric.map((r) => `${r.level}:${r.criterion}`), [
    "repair:能用“两边箭头等长”说明相互作用力大小相等。",
    "repair:能用 a = F/m 解释质量小的星加速度更大，而不是受力更小。",
  ]);
  assert.deepEqual(node.targets, ["phy.grav.mass_product", "phy.grav.interaction_pair", "phy.grav.mass_acceleration"]);
  // 引导课第 3 步（index 2）：问「…引力会更大吗？」，正确是「不会，力一样大」；错选「会」= 认定「更大」
  const step = guides.gravity.steps[2];
  assert.deepEqual(step.choices, ["会", "不会，力一样大"]);
  assert.equal(step.correct, 1);
  const word = step.ask.match(/更[大-龥]/)[0];
  assert.equal(word, "更大");
  assert.ok(node.summary.includes(word), "题目里的方向词出现在误解节点的摘要里（评审 T14 的回归锁）");
  assert.ok(node.body.includes(word), "「为什么容易错」也覆盖了这个方向");
  // guide-map：错选项「会」映射到它，说明与节点同向；正确选项从不映射到误解
  const map = mapOf(vault);
  const sm = map.guides.gravity.steps.find((s) => s.index === 2);
  assert.equal(sm.choices["会"].misconceptionId, MIS_ID);
  assert.ok(sm.choices["会"].note.includes(word), "guide-map 的说明与节点同向");
  assert.equal(sm.choices["不会，力一样大"].misconceptionId, undefined);
  assert.equal(validateGuideMap(map, guides, vault).ok, true);
  // 三处链接显示文字跟着改成新标题
  for (const id of ["phy.grav.interaction_pair", "phy.grav.mass_acceleration", "phy.grav.mass_product"]) {
    const link = vault.byId.get(id).linkRefs.find((l) => l.target === MIS_ID);
    assert.equal(link.alias, MIS_TITLE, `${id} 里的链接显示文字`);
  }
});

// ======================================================================
// ③ lint：真实知识库 0 错 0 警；故意弄坏的副本会被报错
// ======================================================================

test("lint：真实知识库 0 错 0 警（含本轮新增的校验）", () => {
  const r = runLint({});
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /通过：0 个错误，0 个警告/);
  assert.match(r.out, /vault: 27 个节点（concept 17 \/ method 4 \/ misconception 6）/);
});

// 修复前的样子：标题、摘要、别名都写成「受力更小」，与引导课错选项「会」（受力更大）方向相反
const OLD_CARD = [
  "---",
  "id: mis.phy.smaller_mass_less_force",
  "type: misconception",
  "title: 误解：质量小的星受力更小",
  "subject: physics",
  "stage: 高中",
  "summary: 把“质量小、加速度大”误当成“质量小、受力小”。",
  "aliases:",
  "  - 质量小受力小",
  "  - 质量小引力小",
  "prerequisites: []",
  "confusable_with: []",
  "targets:",
  "  - phy.grav.mass_product",
  "  - phy.grav.interaction_pair",
  "  - phy.grav.mass_acceleration",
  "cross_links: []",
  "sources:",
  "  - 万有引力引导课 · 第 3 步错选项分析",
  "rubric:",
  "  - level: repair",
  "    criterion: 能用 a = F/m 解释质量小的星加速度更大。",
  "---",
  "",
  "# 误解：质量小的星受力更小",
  "",
  "## 为什么容易错",
  "生活经验里“轻的东西被推得动”容易让人以为它受到的力更小。",
  "",
].join("\n");

test("故意弄坏的副本：本轮新增的校验逐项报错，命令行以非 0 退出", () => {
  const DISSOLVE = "chem.solubility.dissolution", DISTANCE = "phy.grav.distance_inverse_square", TIMELINE = "hist.rome.timeline", ACCEL = "phy.grav.mass_acceleration";
  const cases = [
    ["删掉 title_en", DISSOLVE, (raw) => raw.replace(/^title_en:.*\n/m, ""), ["missing_english"]],
    ["英文标题照抄中文", DISSOLVE, (raw) => raw.replace(/^title_en:.*$/m, `title_en: ${JSON.stringify("溶解")}`), ["english_same_as_chinese", "english_contains_cjk"]],
    ["英文标题的数字与中文不一致", DISTANCE, (raw) => raw.replace(/^title_en:.*$/m, 'title_en: "Inverse square 3"'), ["english_numbers_mismatch"]],
    ["英文正文里多出中文没有的数字", TIMELINE, (raw) => raw.replace("## Examples", "## Examples\n\nIn 99 BCE nothing special happened."), ["english_numbers_mismatch"]],
    ["公式片段没有原样出现", ACCEL, (raw) => raw.replace("Can use a = F/m to explain why the lighter star has the greater acceleration.", "Can use the formula to explain why the lighter star has the greater acceleration."), ["english_formula_mismatch"]],
    ["英文里出现中文字符", DISSOLVE, (raw) => raw.replace(/^title_en:.*$/m, 'title_en: "溶解 Dissolution"'), ["english_contains_cjk"]],
    ["删掉英文小节", DISTANCE, (raw) => `${raw.slice(0, raw.indexOf(`\n${EN_SECTION_MARKER}\n`))}\n`, ["missing_english"]],
    ["英文小节里又出现一次标记", DISTANCE, (raw) => `${raw}\n${EN_SECTION_MARKER}\n# Again\n`, ["en_marker_duplicate"]],
    ["rubric_en 少一条", DISTANCE, (raw) => raw.replace(/^  - level: apply\n    criterion: "Can[^\n]*\n/m, ""), ["rubric_en_mismatch"]],
    ["stage 不在允许的取值里", DISTANCE, (raw) => raw.replace(/^stage: 高中$/m, "stage: 高一"), ["bad_stage"]],
    ["误解标题丢了「误解：」", "mis.phy.distance_linear", (raw) => raw.replace(/^title: 误解：/m, "title: "), ["misconception_prefix"]],
    ["普通节点标题带「误解：」", DISSOLVE, (raw) => raw.replace(/^title: 溶解$/m, "title: 误解：溶解"), ["misconception_prefix"]],
  ];
  for (const [label, id, edit, expected] of cases) {
    const dir = vaultCopy();
    try {
      const clean = loadVault(dir);
      assert.deepEqual(checkPolish(clean.nodes, mapOf(clean), guides, clean), [], `${label}：弄坏之前副本是干净的`);
      editCard(fileOf(clean, id), edit);
      const vault = loadVault(dir);
      const codes = checkPolish(vault.nodes, mapOf(vault), guides, vault).map((i) => i.code);
      for (const code of expected) assert.ok(codes.includes(code), `${label}：应报 ${code}，实际 ${JSON.stringify(codes)}`);
      assert.equal(codes.length, expected.length, `${label}：只报该报的，实际 ${JSON.stringify(codes)}`);
    } finally { rm(dir); }
  }
});

test("故意弄坏的副本：guide-map 把正确选项映射到误解、误解节点方向反了、或说明反了，都会被报错", () => {
  // ① 正确选项映射到误解（既有校验 correct_choice_misconception，命令行照常拦下）
  const a = vaultCopy();
  try {
    const file = path.join(a, "_meta", "guide-map.json");
    const map = JSON.parse(fs.readFileSync(file, "utf8"));
    const choices = map.guides.gravity.steps.find((s) => s.index === 2).choices;
    choices["不会，力一样大"] = { ...choices["会"], note: "弄坏：正确选项映射到了误解" };
    delete choices["会"].misconceptionId;
    fs.writeFileSync(file, JSON.stringify(map, null, 2), "utf8");
    const vault = loadVault(a);
    const g = validateGuideMap(map, guides, vault);
    assert.ok(g.issues.some((i) => i.code === "correct_choice_misconception"), JSON.stringify(g.issues));
    const r = runLint({ DYNA_VAULT_DIR: a });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /\[correct_choice_misconception\]/);
  } finally { rm(a); }
  // ② 误解节点方向反了（lang-04 修复前的样子）：题目问「更大」，节点却只写「更小」
  const b = vaultCopy();
  try {
    editCard(path.join(b, "concepts", "physics", `${MIS_ID}.md`), () => OLD_CARD);
    const vault = loadVault(b);
    const issues = checkPolish(vault.nodes, mapOf(vault), guides, vault);
    const hit = issues.find((i) => i.code === "misconception_direction");
    assert.ok(hit, JSON.stringify(issues.map((i) => i.code)));
    assert.equal(hit.nodeId, MIS_ID);
    assert.match(hit.message, /更大/);
    assert.match(hit.message, /误解节点/, "报的是节点这一边");
    const r = runLint({ DYNA_VAULT_DIR: b });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /\[misconception_direction\]/);
  } finally { rm(b); }
  // ③ 节点改对了、guide-map 的说明还反着：单独报说明这一边
  const c = vaultCopy();
  try {
    const file = path.join(c, "_meta", "guide-map.json");
    editCard(file, (raw) => raw.replace("误以为质量小的星加速度大，所以受力也更大。", "把质量小、加速度大误当成受力小。"));
    const vault = loadVault(c);
    const issues = checkPolish(vault.nodes, mapOf(vault), guides, vault);
    assert.equal(issues.length, 1, JSON.stringify(issues));
    assert.equal(issues[0].code, "misconception_direction");
    assert.match(issues[0].message, /说明/, "报的是 guide-map 的说明");
  } finally { rm(c); }
});

test("故意弄坏的副本：英文小节里的悬空链接、指向自己的链接，既有校验照常拦下", () => {
  const dir = vaultCopy();
  try {
    editCard(path.join(dir, "concepts", "physics", "phy.grav.distance_inverse_square.md"), (raw) => `${raw}- [[not.exists|Nowhere]]\n`);
    const v = validateVault(dir);
    assert.ok(v.issues.some((i) => i.code === "dangling_wikilink" && i.nodeId === "phy.grav.distance_inverse_square"), JSON.stringify(v.issues));
    editCard(path.join(dir, "concepts", "physics", "phy.grav.distance_inverse_square.md"), (raw) => raw.replace("[[not.exists|Nowhere]]", "[[phy.grav.distance_inverse_square]]"));
    const w = validateVault(dir);
    assert.ok(w.issues.some((i) => i.code === "self_wikilink"), JSON.stringify(w.issues));
    assert.equal(w.errorCount, 0, "自指只是警告");
  } finally { rm(dir); }
});

// ======================================================================
// ④ 换行符归一（72cc50c 之后回修）：Windows 上重新克隆 / 检出时 core.autocrlf=true 会把 LF 写成 CRLF，
//    同一份知识库不能因为换行符不同而解析出不同的结果。归一只在 lib/vault.mjs 读入卡片文本的入口做。
// ======================================================================

// loadVault 的结果里除 vaultDir / loadedAt 之外的全部内容（byId 是 Map，单独比键的顺序）
function snapshot(v) {
  return JSON.stringify({ version: v.version, parseIssues: v.parseIssues, nodes: v.nodes, edges: v.edges, backlinks: [...v.backlinks], byId: [...v.byId.keys()] });
}

test("换行符归一：知识库副本全部转成 CRLF 后，loadVault 的结果与 LF 版本逐字节相同", () => {
  const lf = vaultCopy("lf"), crlf = vaultCopy("crlf");
  try {
    assert.ok(fs.readFileSync(path.join(crlf, "concepts", "physics", `${MIS_ID}.md`), "utf8").includes("\r\n"), "副本确实写成了 CRLF");
    const a = loadVault(lf), b = loadVault(crlf);
    assert.equal(snapshot(b), snapshot(a), "CRLF 与 LF 的 loadVault 结果逐字节相同");
    assert.equal(b.version, a.version, "版本号只看内容、不看换行符");
    assert.equal(computeVaultVersion(crlf), computeVaultVersion(lf));
    for (const n of b.nodes) {
      const was = a.byId.get(n.id);
      assert.ok(!/\r/.test(n.body) && !/\r/.test(n.body_en), `${n.id}：中文段与英文段里都不留 \\r`);
      assert.equal(n.body.split("\n")[0], `# ${n.title}`, `${n.id}：body 只取中文段，第一行是中文标题`);
      assert.equal(n.body_en.split("\n")[0], `# ${n.title_en}`, `${n.id}：英文段第一行是英文标题`);
      assert.equal(n.body.includes(EN_SECTION_MARKER), false, `${n.id}：中文段里没有标记行`);
      assert.deepEqual(n.linkRefs, was.linkRefs, `${n.id}：linkRefs`);
      assert.deepEqual(n.linkRefs_en, was.linkRefs_en, `${n.id}：linkRefs_en`);
      assert.deepEqual(EN_KEYS.map((k) => n[k]), EN_KEYS.map((k) => was[k]), `${n.id}：英文字段`);
      assert.deepEqual(Object.keys(n), [...LEGACY_KEYS, ...EN_KEYS], `${n.id}：字段与顺序不变`);
    }
    // 校验与版本号都从 readOfficialFiles 的 raw 来：raw 也已归一
    assert.ok(readOfficialFiles(crlf).every((f) => !/\r\n/.test(f.raw)), "readOfficialFiles 给出的 raw 不带 CRLF");
    assert.deepEqual(validateVault(crlf), validateVault(lf), "既有校验的结果（含版本号）相同");
    assert.equal(validateVault(crlf).errorCount + validateVault(crlf).warnCount, 0);
  } finally { rm(lf); rm(crlf); }
});

test("换行符归一：lint 在 CRLF 副本上 0 错 0 警，输出与 LF 副本逐字相同", () => {
  const lf = vaultCopy("lf"), crlf = vaultCopy("crlf");
  try {
    const a = runLint({ DYNA_VAULT_DIR: lf }), b = runLint({ DYNA_VAULT_DIR: crlf });
    assert.equal(b.status, 0, b.out);
    assert.match(b.out, /通过：0 个错误，0 个警告/);
    assert.equal(b.out, a.out, "CRLF 与 LF 的 lint 输出逐字相同");
    assert.equal(b.out.match(/\[([a-z_]+)\]/g), null, "没有任何问题被报出来");
    assert.deepEqual(polishCodes(crlf), polishCodes(lf));
  } finally { rm(lf); rm(crlf); }
});

test("换行符归一：直接把含 \\r\\n 的卡片文本喂给解析函数，中英两段照常切出，与 LF 文本的结果逐字节相同", () => {
  const lines = [
    "---", "id: t.a", "type: concept", "title: 测试节点", "subject: physics", "stage: 高中", "summary: 摘要",
    "rubric:", "  - level: explain", "    criterion: 能解释", "title_en: Test node", "rubric_en:", "  - level: explain", '    criterion: "Can explain"',
    "---", "", "# 测试节点", "", "## 关联", "- [[t.b|别名]]", "", EN_SECTION_MARKER, "# Test node", "", "## Related", "- [[t.b|Alias]]", "",
  ];
  const lf = lines.join("\n"), crlf = lines.join("\r\n");
  assert.deepEqual(parseCard(crlf), parseCard(lf), "CRLF 与 LF 的卡片解析结果逐字节相同");
  const card = parseCard(crlf);
  assert.equal(card.body, "\n# 测试节点\n\n## 关联\n- [[t.b|别名]]\n\n", "中文段：标记行之前，不带 \\r");
  assert.equal(card.body_en, "\n# Test node\n\n## Related\n- [[t.b|Alias]]\n", "英文段：标记行之后，不带 \\r");
  assert.deepEqual(card.links, [{ target: "t.b", alias: "别名" }]);
  assert.deepEqual(card.links_en, [{ target: "t.b", alias: "Alias" }]);
  assert.equal(card.frontmatter.title_en, "Test node");
  assert.equal(card.frontmatter.stage, "高中");
  // 只切正文：两种换行符下结果相同；没有标记行时英文段为空
  const same = { body: "中文\n\n", body_en: "\n英文\n" };
  assert.deepEqual(splitBodySections(`中文\n\n${EN_SECTION_MARKER}\n英文\n`), same);
  assert.deepEqual(splitBodySections(`中文\r\n\r\n${EN_SECTION_MARKER}\r\n英文\r\n`), same);
  assert.deepEqual(splitBodySections("只有中文\r\n"), { body: "只有中文\n", body_en: "" });
  // 改动前就有的行为不变：没有 frontmatter 照样报错
  assert.throws(() => parseCard(crlf.replace(/^---\r\n/, "")), /frontmatter/);
});

// ======================================================================
// ⑤ 老师通过提案收录的新卡（lib/notes.mjs：proposeFromNote → approveProposal）：发布时不带英文，学段是自由文本。
//    lint 对这类卡不要求「英文齐全」与学段取值——不然老师一通过提案，检查就变红；其余检查照常。
// ======================================================================

// 走一遍真实流程：学生写笔记 → 提议收录 → 老师通过并发布。只用临时的数据目录与知识库副本。
function publishProposal(opts) {
  const note = createNote({ title: "乳化剂为什么能洗掉油污", subject: "chemistry", content: "洗涤剂把油打散成小油滴，静置后还会重新分层。", links: ["chem.solubility.emulsification"] }, opts);
  const proposal = proposeFromNote(note.id, {}, opts);
  approveProposal(proposal.id, { reviewer: "王老师" }, opts);
  return proposal.payload.id;
}

test("提案收录的新卡（没有英文、学段是自由文本）：老师发布之后 lint 仍是 0 错 0 警", () => {
  const dir = vaultCopy(), dataDir = tmpDir("dynabook-polish-vault-en-data-");
  try {
    const id = publishProposal({ dataDir, vaultDir: dir });
    const vault = loadVault(dir);
    const card = vault.byId.get(id);
    assert.ok(card, "提案已经发布成知识库里的一张卡");
    assert.ok(id.startsWith("user."), "proposeFromNote 生成的 id 以 user. 开头");
    assert.deepEqual([card.title_en, card.summary_en, card.stage_en, card.body_en, card.rubric_en], ["", "", "", "", []], "发布出来的卡不带英文");
    assert.ok(!STAGES.includes(card.stage), `学段是自由文本（这里是「${card.stage}」）`);
    assert.equal(validateVault(dir).ok, true, "既有校验照常通过");
    assert.deepEqual(polishCodes(dir), [], "新增的校验不要求这张卡有英文，也不管它的学段写法");
    const r = runLint({ DYNA_VAULT_DIR: dir });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /通过：0 个错误，0 个警告/);
    assert.match(r.out, /vault: 28 个节点（concept 18 \/ method 4 \/ misconception 6）/);
  } finally { rm(dir); rm(dataDir); }
});

test("豁免只限「英文齐全」与学段取值，且只认 user. 开头的提案卡；其余检查照常", () => {
  const dir = vaultCopy(), dataDir = tmpDir("dynabook-polish-vault-en-data-");
  try {
    const id = publishProposal({ dataDir, vaultDir: dir });
    const file = fileOf(loadVault(dir), id);
    // ① 标题带「误解：」：界面靠这个前缀辨认误解，提案卡也不能带，照常报
    editCard(file, (raw) => raw.replace(/^title: /m, "title: 误解："));
    assert.deepEqual(polishCodes(dir), ["misconception_prefix"]);
    editCard(file, (raw) => raw.replace(/^title: 误解：/m, "title: "));
    assert.deepEqual(polishCodes(dir), []);
    // ② 只补了一半英文：有英文的部分照常核对（英文标题里出现中文没有的数字 3）
    editCard(file, (raw) => raw.replace(/^summary: /m, 'title_en: "3"\nsummary: '));
    assert.deepEqual(polishCodes(dir), ["english_numbers_mismatch"]);
    editCard(file, (raw) => raw.replace(/^title_en: "3"\n/m, ""));
    assert.deepEqual(polishCodes(dir), []);
    // ③ 同一张卡换成不是 user. 开头的 id（没走提案流程、手写进知识库的卡）：仍然要求英文齐全与学段取值
    editCard(file, (raw) => raw.replace(/^id: user\./m, "id: custom."));
    fs.renameSync(file, path.join(path.dirname(file), `${id.replace(/^user\./, "custom.")}.md`));
    assert.deepEqual(polishCodes(dir), [...Array(5).fill("missing_english"), "bad_stage"].sort());
  } finally { rm(dir); rm(dataDir); }
});
