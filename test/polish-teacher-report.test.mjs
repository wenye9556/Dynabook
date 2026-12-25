// 打磨轮 · 教师页与报告页（评审 T6 / T7 / T8；审计 front2-06 / 10 / 17 / 19 / 20、lang-05 / 06 / 16 / 23、walk-18 / 24、learn-17 教师页部分）。
// 进程内：学习包导出与校验的纯函数（lib/report.mjs、public/p0-validate.js）、字典成对与无工程词、趋势图横轴（最小 DOM 桩）、源码断言。
// 浏览器级：隔离的 --mock 服务（临时数据目录 + vault 副本 + 随机端口）+ 无头 Edge（一个实例，用完即关）。
// 全程不碰真实 data/ 与 vault/，不碰 5178 端口。teacher.js / report.js 顶层直接操作页面，进程内不导入，行为放到浏览器级用例里验。
import assert from "node:assert/strict";
import test, { describe, before, after } from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { STR, setLang, translateWith, t } from "../public/i18n-p0.js";
import * as validate from "../public/p0-validate.js";
import { SCHEMA_REPORT, SCHEMA_ASSIGNMENT_PACK, validateReportPackage } from "../public/p0-validate.js";
import { buildParentSummary, exportReportData } from "../lib/report.mjs";
import { seedDemo } from "../lib/demo-seed.mjs";
import { renderTimeline } from "../public/timeline-view.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, "public", f), "utf8").replace(/\r\n/g, "\n");   // 归一换行：全新检出在 Windows 上是 CRLF，源码断言不能依赖 LF
const TEACHER = read("teacher.js"), TEACHER_HTML = read("teacher.html"), REPORT = read("report.js"), REPORT_HTML = read("report.html");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
const EN_FIELDS = ["headline", "strengths", "focus", "starters", "independence"];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (...dirs) => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } };
const copyVault = () => { const d = tmp("dynabook-polishteacher-vault-"); for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true }); return d; };
const section = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, `源码里找不到 ${from} … ${to}`); return src.slice(a, b); };

// ---------------- 1. 报错按码透传（T7 / lang-07 / walk-24，教师页这一半） ----------------
test("教师页源码：审核提案失败时先按码翻译（如提案过期），没有对应的码再回落到原来的通用句", () => {
  const review = section(TEACHER, "async function reviewProposal(", "// ---------------- 家长视图");
  assert.match(review, /toast\(codeMessage\(e\) \|\| errMsg\(e\), "error", 4600\)/);
  assert.doesNotMatch(review.replace(/console\.[a-z]+\([^;]*\);?/g, ""), /toast\(errMsg\(e\)/, "不再只套通用句");
  assert.match(TEACHER, /codeMessage,/, "从 p0-ui 引入 codeMessage");
});

// ---------------- 2. 知识库维护的措辞（T6 / lang-06 / walk-18 / lang-23） ----------------
test("知识库维护的文案（中英）不含工程词与内部编号：vault、乐观、原子、Librarian、ID、版本、文件路径；「基线版本」一行删掉", () => {
  const TECHY = /vault|乐观|原子|Librarian|\bID\b|版本|\.md\b|[\\/]/i;
  const keys = Object.keys(STR.zh).filter((k) => k.startsWith("lib."));
  assert.ok(keys.length >= 20, `lib.* 应有一整组文案（实际 ${keys.length} 条）`);
  for (const k of keys) {
    for (const lang of ["zh", "en"]) {
      const v = translateWith(STR, lang, k, ...(lang === "zh" ? ["化学", "12-25 10:00", "v1", "来源甲"] : ["Chemistry", "12-25 10:00", "v1", "Source A"]));
      assert.equal(typeof v === "string" && v.trim().length > 0, true, `${lang}.${k} 有值`);
      assert.doesNotMatch(v, TECHY, `${lang}.${k} 不该出现工程词或内部编号：「${v}」`);
      if (lang === "en") assert.equal(CJK.test(v), false, `${lang}.${k} 英文不含中文`);
    }
  }
  assert.equal("lib.proposalMetaBase" in STR.zh, false);
  assert.equal("lib.proposalMetaBase" in STR.en, false);
  assert.doesNotMatch(TEACHER, /proposalMetaBase/, "教师页不再渲染「基线版本」");
  // 说得清这条链：学生提议收录的笔记 → 老师通过后成为知识库里的正式条目
  const zh = [STR.zh["lib.sub"], STR.zh["lib.approveHint"], STR.zh["lib.toastApproved"]].join("\n");
  assert.match(zh, /提议收录/); assert.match(zh, /知识库/);
  assert.match(STR.zh["lib.approveHint"] + STR.zh["lib.confirmApprove"], /冲突|校验|检查/);
});

test("教师页的静态标题与说明和字典逐字一致（回退文案不再停留在旧版，也不露出「原子发布」「本机 vault」）", () => {
  const html = (re) => { const m = TEACHER_HTML.match(re); assert.ok(m, `teacher.html 里找不到 ${re}`); return m[1]; };
  assert.equal(html(/<h2 data-i18n="lib\.title">([^<]*)<\/h2>/), STR.zh["lib.title"]);
  assert.equal(html(/<p class="panel-sub" data-i18n="lib\.sub">([^<]*)<\/p>/), STR.zh["lib.sub"]);
  assert.doesNotMatch(TEACHER_HTML.slice(TEACHER_HTML.indexOf('id="panel-librarian"'), TEACHER_HTML.indexOf('id="panel-parent"')), /原子|vault|Librarian|节点 ID|基线版本|来源笔记/);
});

test("教师页：「报告里的已有任务」为空时用报告自己的说法，不再借用任务清单那句", () => {
  const fn = section(TEACHER, "function renderReportAssignments(", "function taskResultChip(");
  assert.match(fn, /t\("report\.assignEmpty"\)/);
  assert.doesNotMatch(fn, /assign\.draftEmpty/);
});

test("教师页：已完成的任务如实写学生当时给自己的评价（还不稳 / 有点思路 / 能讲清楚），不再一律套绿色「已完成」；旧包里没有那次记录的只写「已完成」", () => {
  const row = section(TEACHER, "function renderReportAssignments(", "function taskResultChip(");
  assert.doesNotMatch(row, /state-secure/, "「已完成」不再用绿色「已掌握」的样子");
  assert.match(row, /taskResultChip\(a\)/);
  const chip = section(TEACHER, "function taskResultChip(", "function fillTemplate(");
  assert.match(chip, /completedSelfRating\(report\.evidence, a\.id\)/);
  assert.doesNotMatch(chip, /state-secure/, "自评不是掌握结论：三档自评都用中性样式");
  assert.match(chip, /: t\("assign\.done"\)/, "学习包里没有那次记录时只写「已完成」");
  const asg = "asg_x1";
  const rec = (outcome, over = {}) => ({ sourceType: "review_self", outcome, status: "confirmed", independence: "self_report", createdAt: "2026-12-20T08:00:00.000Z", sourceRef: { assignmentId: asg }, ...over });
  assert.equal(validate.completedSelfRating([rec("incorrect")], asg), "not_yet");
  assert.equal(validate.completedSelfRating([rec("partial")], asg), "getting_there");
  assert.equal(validate.completedSelfRating([rec("correct")], asg), "explain");
  assert.equal(validate.completedSelfRating([rec("resolved")], asg), "explain", "误解节点上「能讲清楚」记为已解除");
  assert.equal(validate.completedSelfRating([rec("correct", { sourceRef: { assignmentId: "asg_other" } })], asg), null, "别的任务的记录不算");
  assert.equal(validate.completedSelfRating([rec("correct", { sourceType: "guide_step", independence: "independent" })], asg), null, "引导课的作答不算自评");
  assert.equal(validate.completedSelfRating([rec("correct", { sourceRef: {} })], asg), null);
  assert.equal(validate.completedSelfRating([], asg), null, "旧包里没有那次记录");
  assert.equal(validate.completedSelfRating(undefined, asg), null);
  assert.equal(validate.completedSelfRating([rec("correct"), rec("partial", { createdAt: "2026-12-21T08:00:00.000Z" })], asg), "getting_there", "取最近一次");
  // 文案：与学生端自评的三档用词一致，中英成对
  setLang("zh");
  assert.equal(t("assign.selfResult", t("review.rating.not_yet")), "学生自评：还不稳");
  assert.equal(t("assign.selfResult", t("review.rating.getting_there")), "学生自评：有点思路");
  assert.equal(t("assign.selfResult", t("review.rating.explain")), "学生自评：能讲清楚");
  setLang("en");
  assert.equal(t("assign.selfResult", t("review.rating.not_yet")), "Self-rated: Not yet solid");
  assert.equal(CJK.test([t("assign.selfResult", t("review.rating.getting_there")), t("assign.selfResult", t("review.rating.explain"))].join("|")), false);
  setLang("zh");
});

test("学习报告页头只写导出时间，不再露出报告编号（报告页与教师页同）；带编号的旧键原样保留", () => {
  assert.equal(translateWith(STR, "zh", "report.exported", "12-25 10:00"), "导出于 12-25 10:00");
  assert.equal(translateWith(STR, "en", "report.exported", "12-25 10:00"), "exported 12-25 10:00");
  for (const src of [REPORT, TEACHER]) {
    assert.match(src, /t\("report\.exported", fmtDate\(/);
    assert.doesNotMatch(src, /"report\.meta"/, "页头不再用带编号的那条");
  }
});

// ---------------- 3. 家长摘要与学习者名的英文（T8 / lang-05①②） ----------------
const concept = (id, title) => ({ id, type: "concept", title });
const ev = (over = {}) => ({ status: "confirmed", sourceType: "guide_step", outcome: "correct", independence: "independent", ...over });

test("家长摘要：同一批节点同时拼出中英两份——中文模板逐字不变，英文五个字段是英文句架", () => {
  const A = buildParentSummary(
    { nodes: [concept("phy.a", "Gravity"), concept("phy.b", "Orbits"), { id: "mis.a", type: "misconception", title: "误解：Heavier falls faster" }] },
    {
      states: {
        "phy.a": { state: "insufficient", label: "证据不足", score: 0.3, evidenceCount: 2 },
        "phy.b": { state: "emerging", label: "初步理解", score: 0.5, evidenceCount: 1 },
        "mis.a": { state: "misconception", label: "有误解待修复" },
      },
      summary: { concepts: { explored: 2, total: 2, mastered: 0, needsRepair: 1 } },
    },
    [ev(), ev({ outcome: "corrected" }), ev({ sourceType: "review_self", independence: "self_report", outcome: "partial" }), { status: "suggested", sourceType: "reflection", outcome: "observed" }],
  );
  // 中文一份：修复前的模板，逐字不变
  assert.equal(A.headline, "已探索 2/2 个概念，0 个达到基本掌握及以上，1 个概念需要先修复误解。");
  assert.deepEqual(A.strengths, ["Gravity：已经开始留下学习证据，还在形成稳定理解。", "Orbits：已经开始留下学习证据，还在形成稳定理解。"]);
  assert.deepEqual(A.focus, ["Heavier falls faster（需要先修复这个误解）", "Gravity（证据不足，建议再复习一次）", "Orbits（初步理解，建议再复习一次）"]);
  assert.deepEqual(A.starters, ["可以问问孩子：“Heavier falls faster”这个说法为什么站不住脚？请用一个课上的证据说明。"]);
  assert.equal(A.independence, "引导课中首次作答即正确 1 次，经反馈后修正 1 次，自主复习自评 1 次，另有 1 条开放解释待确认。自评和待确认建议不会单独被当作“基本掌握”的结论。");
  // 英文一份：同一批节点、同样的顺序
  assert.equal(A.headlineEn, "Explored 2/2 concepts; 0 at “secure” or above; 1 needs a misconception repaired first.");
  assert.deepEqual(A.strengthsEn, ["Gravity: starting to leave learning evidence; understanding still forming.", "Orbits: starting to leave learning evidence; understanding still forming."]);
  assert.deepEqual(A.focusEn, ["Heavier falls faster (repair this misconception first)", "Gravity (Insufficient evidence; one more review is advised)", "Orbits (Emerging understanding; one more review is advised)"]);
  assert.deepEqual(A.startersEn, ["Ask your child why “Heavier falls faster” doesn’t hold up, using one piece of evidence from class."]);
  assert.equal(A.independenceEn, "1 correct on the first try in guided lessons, 1 corrected after feedback, 1 self-review, plus 1 open explanation awaiting confirmation. Self-ratings and pending suggestions alone never count as “secure”.");
  for (const f of EN_FIELDS) for (const s of [].concat(A[f + "En"])) assert.equal(CJK.test(s), false, `${f}En 不含中文：${s}`);

  // 已有稳的、也有待修复的误解：稳处、追问两种句式都用上
  const B = buildParentSummary(
    { nodes: [concept("phy.a", "Gravity"), concept("phy.b", "Orbits"), concept("phy.c", "Mass"), { id: "mis.a", type: "misconception", title: "误解：Heavier falls faster" }] },
    {
      states: {
        "phy.a": { state: "secure", label: "基本掌握", score: 0.8, evidenceCount: 3 },
        "phy.b": { state: "transfer", label: "可迁移", score: 0.9, evidenceCount: 4 },
        "phy.c": { state: "unseen", label: "未接触", evidenceCount: 0 },
        "mis.a": { state: "misconception", label: "有误解待修复" },
      },
      summary: { concepts: { explored: 2, total: 3, mastered: 2, needsRepair: 1 } },
    },
    [ev(), ev()],
  );
  assert.equal(B.headline, "已探索 2/3 个概念，2 个达到基本掌握及以上，1 个概念需要先修复误解。");
  assert.deepEqual(B.strengths, ["Orbits：已有较稳定的作答或解释证据。", "Gravity：已有较稳定的作答或解释证据。"]);
  assert.equal(B.headlineEn, "Explored 2/3 concepts; 2 at “secure” or above; 1 needs a misconception repaired first.");
  assert.deepEqual(B.strengthsEn, ["Orbits: steady answers or explanations.", "Gravity: steady answers or explanations."]);
  assert.deepEqual(B.focusEn, ["Heavier falls faster (repair this misconception first)"]);
  assert.deepEqual(B.startersEn, [
    "Ask your child why “Heavier falls faster” doesn’t hold up, using one piece of evidence from class.",
    "Ask your child to explain “Gravity” in their own words and give an example from life or class.",
    "Ask your child to explain “Orbits” in their own words and give an example from life or class.",
  ]);
  assert.equal(B.independenceEn, "2 correct on the first try in guided lessons, 0 corrected after feedback, 0 self-reviews. Self-ratings and pending suggestions alone never count as “secure”.");

  // 什么都没有：两边都退回兜底那一句
  const C = buildParentSummary({ nodes: [concept("phy.a", "Gravity")] }, { states: {}, summary: { concepts: { explored: 0, total: 1, mastered: 0, needsRepair: 0 } } }, []);
  assert.equal(C.headline, "已探索 0/1 个概念，0 个达到基本掌握及以上，0 个概念需要先修复误解。");
  assert.deepEqual(C.strengths, []); assert.deepEqual(C.focus, []);
  assert.deepEqual(C.starters, ["可以请孩子说说今天在 Dynabook 里最好奇的一个问题，以及他/她是怎么验证的。"]);
  assert.equal(C.headlineEn, "Explored 0/1 concepts; 0 at “secure” or above; 0 need a misconception repaired first.");
  assert.deepEqual(C.strengthsEn, []); assert.deepEqual(C.focusEn, []);
  assert.deepEqual(C.startersEn, ["Ask your child what they were most curious about in Dynabook today, and how they checked it."]);
  assert.equal(C.independenceEn, "0 correct on the first try in guided lessons, 0 corrected after feedback, 0 self-reviews. Self-ratings and pending suggestions alone never count as “secure”.");
});

test("学习包导出（带演示数据）：中英两份摘要都齐全，校验白名单放行英文字段并原样保留（长度不被截短）", () => {
  const dataDir = tmp("dynabook-polishteacher-exp-"), vaultDir = copyVault();
  try {
    seedDemo({ dataDir, vaultDir });
    const ps = exportReportData({ dataDir, vaultDir, learnerName: "小测试" }).parentSummary;
    assert.match(ps.headline, /^已探索 \d+\/\d+ 个概念，/, "中文摘要照旧");
    assert.match(ps.headlineEn, /^Explored \d+\/\d+ concepts/);
    for (const f of ["strengths", "focus", "starters"]) {
      assert.equal(Array.isArray(ps[f + "En"]), true, `${f}En 是数组`);
      assert.equal(ps[f + "En"].length, ps[f].length, `${f}En 与中文选的是同一批`);
    }
    assert.ok(ps.strengthsEn.length + ps.focusEn.length + ps.startersEn.length > 0, "演示数据下英文字段非空");
    assert.ok(ps.independenceEn.length > 0);
    const again = validateReportPackage(exportReportData({ dataDir, vaultDir, learnerName: "小测试" }));
    assert.equal(again.ok, true, again.errors.join(" | "));
    const out = again.report.parentSummary;
    for (const f of EN_FIELDS) assert.deepEqual(out[f + "En"], ps[f + "En"], `校验后 ${f}En 原样保留`);
  } finally { rm(dataDir, vaultDir); }
});

test("没有英文摘要字段的旧学习包照样通过校验；英文界面显示时回落到中文那一份，有英文字段时取英文", () => {
  const check = validateReportPackage(oldPackage());
  assert.equal(check.ok, true, check.errors.join(" | "));
  assert.equal("headlineEn" in check.report.parentSummary, false, "旧包不会被凭空补出英文字段");
  const ps = check.report.parentSummary;
  const withEn = { ...ps, headlineEn: "Explored 3/17 concepts; 1 at “secure” or above; 0 need a misconception repaired first.", strengthsEn: ["A: steady answers or explanations."] };
  assert.equal(validate.summaryField(ps, "headline", "en"), ps.headline, "旧包：英文界面回落到中文");
  assert.equal(validate.summaryField(withEn, "headline", "en"), withEn.headlineEn);
  assert.equal(validate.summaryField(withEn, "headline", "zh"), ps.headline, "中文界面不取英文");
  assert.deepEqual(validate.summaryField(withEn, "strengths", "en"), withEn.strengthsEn);
  assert.deepEqual(validate.summaryField(withEn, "focus", "en"), ps.focus);
  assert.equal(validate.summaryField({ headline: "中文", headlineEn: "  " }, "headline", "en"), "中文", "空的英文字段算没有");
  assert.deepEqual(validate.summaryField({ strengths: ["中文"], strengthsEn: [] }, "strengths", "en"), ["中文"]);
  assert.deepEqual(validate.summaryField({}, "focus", "en"), [], "两边都没有：给空数组，由界面兜底");
  assert.equal(validate.summaryField({}, "independence", "en"), "");
  // 两个页面都走这个口径
  for (const src of [REPORT, TEACHER]) assert.match(src, /summaryField\(/);
});

function oldPackage() {
  return {
    schemaVersion: SCHEMA_REPORT, exportedAt: "2026-12-20T08:00:00.000Z", reportId: "rep_old000001",
    learner: { id: "local", name: "本地学习者" },
    graph: { nodes: [{ id: "phy.a", type: "concept", subject: "physics", title: "重力" }], edges: [] },
    mastery: { states: {} }, evidence: [], assignments: [], personalNotes: [],
    parentSummary: { headline: "已探索 0/1 个概念", strengths: [], focus: [], starters: [], independence: "" },
  };
}

test("学习者名：不传名字时学习包里留空，不再写死中文；显示处用当前界面的「本地学习者」兜底（旧包里的旧缺省名也一样）", () => {
  const dataDir = tmp("dynabook-polishteacher-name-"), vaultDir = copyVault();
  try {
    const pkg = exportReportData({ dataDir, vaultDir });
    assert.equal(pkg.learner.name, "", "不传名字就留空");
    assert.equal(validateReportPackage(pkg).ok, true, "留空的名字照样通过校验");
    assert.equal(exportReportData({ dataDir, vaultDir, learnerName: "  小测试 " }).learner.name, "小测试", "写了名字照旧带上（去首尾空白）");
    assert.equal(validateReportPackage(oldPackage()).ok, true, "旧包里的中文名字照样通过校验");
  } finally { rm(dataDir, vaultDir); }
  setLang("en");
  assert.equal(validate.learnerDisplayName(""), STR.en["learner.local"]);
  assert.equal(validate.learnerDisplayName(undefined), STR.en["learner.local"]);
  assert.equal(validate.learnerDisplayName("本地学习者"), STR.en["learner.local"], "旧包里写死的旧缺省名按当前界面语言显示");
  assert.equal(validate.learnerDisplayName("小测试"), "小测试", "学生自己的名字原样显示");
  setLang("zh");
  assert.equal(validate.learnerDisplayName(""), STR.zh["learner.local"]);
  assert.equal(validate.learnerDisplayName("本地学习者"), STR.zh["learner.local"]);
  // 报告页的大标题、教师页的姓名与导入提示都走这个口径
  assert.match(REPORT, /h\("h1", \{\}, learnerDisplayName\(r\.learner\.name\)\)/);
  assert.equal((TEACHER.match(/learnerDisplayName\(report\.learner\.name\)/g) || []).length, 2);
});

// ---------------- 4. 选错文件时的第一条提示（front2-17） ----------------
test("选错文件：空对象、任务包这类不是学习包的文件，第一条提示是「这不是学习包文件」；版本不对但确实是学习包的，照旧说版本", () => {
  setLang("zh");
  const notReport = STR.zh["validate.notReport"];
  assert.deepEqual(validateReportPackage({}).errors, [notReport]);
  assert.deepEqual(validateReportPackage({ foo: 1, bar: [1, 2] }).errors, [notReport]);
  assert.deepEqual(validateReportPackage({ schemaVersion: SCHEMA_ASSIGNMENT_PACK, exportedAt: "2026-12-25T08:00:00.000Z", teacherName: "李老师", assignments: [] }).errors, [notReport], "把任务包当成学习包选了");
  assert.deepEqual(validateReportPackage([]).errors, [notReport]);
  assert.deepEqual(validateReportPackage("text").errors, [notReport]);
  const looksLikeReport = { schemaVersion: "dynabook.learning-report.v0", learner: { id: "local", name: "" }, graph: { nodes: [], edges: [] } };
  const wrongVersion = validateReportPackage(looksLikeReport).errors;
  assert.ok(wrongVersion.includes(STR.zh["validate.reportVersion"]), wrongVersion.join(" | "));
  assert.equal(wrongVersion.includes(notReport), false);
  const noVersion = validateReportPackage({ ...oldPackage(), schemaVersion: undefined }).errors;
  assert.ok(noVersion.includes(STR.zh["validate.reportVersion"]), noVersion.join(" | "));
  setLang("en");
  assert.deepEqual(validateReportPackage({}).errors, [STR.en["validate.notReport"]]);
  setLang("zh");
});

// ---------------- 5. 报告页：断网提示与播报范围（lang-16 / front2-19） ----------------
test("报告页源码：连不上服务时用与地图页、教师页同一句提示（先打开 Dynabook），不再让人「检查文件」；「请先完成一次引导课」只在报告确实为空时出现", () => {
  const load = section(REPORT, "async function loadReport(", '$("btnLang")');
  assert.match(load, /renderError\(e\?\.offline \? e\.message : t\("report\.errorNetwork"\)\)/);
  assert.doesNotMatch(STR.zh["report.errorNetwork"], /文件|导出/);
  assert.doesNotMatch(STR.en["report.errorNetwork"], /\bfile\b|export/i);
  assert.doesNotMatch(section(REPORT, "function renderError(", "function actionButtons("), /report\.emptyHint/, "失败态不再套「请先完成一次引导课」");
  assert.match(section(REPORT, "function renderReport(", "async function loadReport("), /report\.emptyHint/, "报告确实为空时才提示先去学一次");
});

test("报告页源码：报告根节点不再整块播报，只在一个小的状态区里播报一句结论", () => {
  const main = REPORT_HTML.match(/<main[^>]*>/)[0];
  assert.doesNotMatch(main, /aria-live/);
  assert.match(REPORT_HTML, /<p id="reportStatus" class="sr-only" role="status" aria-live="polite"><\/p>/);
  assert.match(REPORT, /function announce\(text\) \{ \$\("reportStatus"\)\.textContent = text; \}/);
  for (const fn of ["function renderLoading(", "function renderError(", "function renderReport("]) assert.match(section(REPORT, fn, "\n}\n"), /announce\(/, `${fn} 播报一句结论`);
  for (const lang of ["zh", "en"]) {
    assert.equal(CJK.test(translateWith(STR, lang, "report.readyAnnounce")), lang === "zh");
    assert.match(translateWith(STR, lang, "report.readyAnnounce"), lang === "zh" ? /报告.*生成/ : /report.*ready/i);
  }
});

// ---------------- 6. 切换语言后学习包还在（front2-06） ----------------
test("教师页源码：点「English / 中文」切换语言（整页刷新）前把已导入的学习包存进当前标签页，刷新后校验一遍再恢复，用掉即删", () => {
  assert.match(TEACHER, /\$\("btnLang"\)\.addEventListener\("click", \(\) => \{ saveSession\(\); switchLang\(\); \}\);/, "只在切换语言那一下存快照");
  const init = section(TEACHER, "async function init()", "\ninit();");
  assert.match(init, /showImport\(\);\s*restoreSession\(\);/, "先回到导入页，再恢复上一次的学习包");
  const restore = section(TEACHER, "function restoreSession(", "function adoptReport(");
  assert.match(restore, /validateReportPackage\(/, "恢复前照旧过一遍校验");
  assert.match(restore, /sessionStorage\.removeItem\(SESSION_KEY\)/, "快照用掉即删：平时打开教师页照旧从导入页开始");
});

// ---------------- 7. 趋势图横轴按日期间距（front2-20 横轴部分） ----------------
// 最小 DOM 桩：只需要 createElement / createElementNS / createTextNode 与 append / setAttribute / textContent
function installDom() {
  const text = (s) => ({ nodeType: 3, textContent: s });
  const make = (tag) => ({
    nodeType: 1, tag: String(tag).toUpperCase(), attrs: {}, children: [], className: "", dataset: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k]; },
    append(...xs) { for (const x of xs.flat(Infinity)) { if (x === undefined || x === null || x === false) continue; this.children.push(x.nodeType ? x : text(String(x))); } },
    replaceChildren(...xs) { this.children = []; this.append(...xs); },
    addEventListener() {},
    get textContent() { return this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this.children = v ? [text(String(v))] : []; },
  });
  globalThis.document = { createElement: make, createElementNS: (_ns, tag) => make(tag), createTextNode: text };
  return make("container");
}
const walk = (node, out = []) => { if (node.nodeType === 3) return out; out.push(node); for (const c of node.children) walk(c, out); return out; };
const snap = (date, explored, mastered = 0) => ({ date, summary: { concepts: { total: 17, explored, mastered } } });
function trendChart(history) {
  const container = installDom();
  try { renderTimeline(container, { evidence: [], nodes: [], history }); } finally { delete globalThis.document; }
  const all = walk(container);
  return {
    points: all.filter((n) => n.tag === "G" && String(n.attrs.class).includes("tl-point")).map((n) => ({ date: n.attrs["data-date"], x: Number(n.children.find((c) => c.attrs.class === "tl-point-dot").attrs.cx) })),
    labels: all.filter((n) => n.tag === "TEXT" && n.attrs.class === "tl-axis" && n.attrs["text-anchor"] === "middle").map((n) => ({ x: Number(n.attrs.x), text: n.textContent })),
  };
}

test("学习轨迹：趋势图的点按日期先后与间隔落在横轴上（断了两周就看得出断了），不再按下标等距；日期标签首尾都有且不挤在一起", () => {
  const PAD_L = 40, PLOT_W = 656;   // timeline-view.js 的 buildTrend：左右留白 40 / 24
  const { points, labels } = trendChart([snap("2026-12-01", 3), snap("2026-12-02", 5), snap("2026-12-15", 9, 1)]);
  assert.deepEqual(points.map((p) => p.date), ["2026-12-01", "2026-12-01", "2026-12-02", "2026-12-02", "2026-12-15", "2026-12-15"], "每个日期两条线各一个点");
  const xOf = (date) => points.filter((p) => p.date === date).map((p) => p.x)[0];
  assert.ok(Math.abs(xOf("2026-12-01") - PAD_L) < 0.01, `第一天贴着左边：${xOf("2026-12-01")}`);
  assert.ok(Math.abs(xOf("2026-12-15") - (PAD_L + PLOT_W)) < 0.01, `最后一天贴着右边：${xOf("2026-12-15")}`);
  const near = PAD_L + PLOT_W / 14;
  assert.ok(Math.abs(xOf("2026-12-02") - near) < 0.5, `第二天离第一天只有全程的 1/14（应在 ${near.toFixed(1)}，实际 ${xOf("2026-12-02")}）`);
  // 同一天的两个点不重叠：只有一个日期时点落在正中
  const single = trendChart([snap("2026-12-05", 4)]);
  assert.ok(single.points.every((p) => Math.abs(p.x - (PAD_L + PLOT_W / 2)) < 0.01), "只有一个日期时点在正中");
  // 标签：首尾都标，中间的只在离上一个标签够远时才标
  const crowded = trendChart([snap("2026-12-01", 1), snap("2026-12-02", 2), snap("2026-12-03", 3), snap("2026-12-15", 6), snap("2026-12-16", 7), snap("2026-12-30", 9)]);
  const xs = crowded.labels.map((l) => l.x);
  assert.equal(crowded.labels[0].text, "12-01"); assert.equal(crowded.labels[crowded.labels.length - 1].text, "12-30");
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 60, `相邻标签至少隔开 60：${JSON.stringify(crowded.labels)}`);
  assert.ok(xs.length >= 3, `中间够远的日期仍然标出来：${JSON.stringify(crowded.labels)}`);
});

// ---------------- 浏览器级：隔离的 --mock 服务 + 无头 Edge（一个实例） ----------------
// 看一份 PDF 每一页画了多少东西：按页序取出内容流、解压后量长度与曲线条数（地图是全篇线条最密的一块，文字页只有卡片圆角）。
// 只认 Chromium（printToPDF）排出来的平铺页树：根节点 Kids 直接列出各页。
function pdfPageInk(latin1) {
  const objs = new Map();
  for (const m of latin1.matchAll(/(\d+) 0 obj\r?\n?([\s\S]*?)endobj/g)) objs.set(Number(m[1]), m[2]);
  const stream = (id) => {
    const body = objs.get(id) || "";
    const at = body.indexOf("stream");
    if (at < 0) return "";
    const head = body.slice(0, at);
    const from = at + 6 + (body[at + 6] === "\r" ? 2 : 1);
    const bin = body.slice(from, from + Number((head.match(/\/Length\s+(\d+)/) || [])[1] || 0));
    try { return /FlateDecode/.test(head) ? zlib.inflateSync(Buffer.from(bin, "latin1")).toString("latin1") : bin; } catch { return bin; }
  };
  const root = [...objs.values()].find((b) => /\/Type\s*\/Pages\b/.test(b) && /\/Kids\s*\[/.test(b) && !/\/Parent\b/.test(b)) || "";
  const kids = [...root.matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  const ink = kids.map((id) => {
    const contents = ((objs.get(id) || "").match(/\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/) || ["", ""])[1];
    const text = [...contents.matchAll(/(\d+) 0 R/g)].map((m) => stream(Number(m[1]))).join("\n");
    return { size: text.length, curves: (text.match(/\d\s+c\r?\n/g) || []).length };
  });
  return { count: Number((root.match(/\/Count\s+(\d+)/) || [])[1] || 0), ink };
}

const EDGE = [process.env.EDGE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"]
  .filter(Boolean).find((p) => fs.existsSync(p)) || null;
const EDGE_ARGS = (cdpPort, profileDir) => ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profileDir}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions", "--disable-background-networking", "about:blank"];
function killEdge(child) {
  if (!child || !child.pid) return;
  if (process.platform === "win32" && child.exitCode === null && child.signalCode === null) {
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  }
  try { child.kill(); } catch {}
}
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
// 最小 CDP 客户端（Node 自带的 WebSocket，零依赖），写法照 scripts/qa-shots.mjs
class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.seq = 1; this.pending = new Map(); }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error("CDP 连接失败"));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: ok, reject: bad } = this.pending.get(msg.id); this.pending.delete(msg.id);
          msg.error ? bad(new Error(msg.error.message)) : ok(msg.result);
        }
      };
    });
  }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  close() { try { this.ws.close(); } catch {} }
}
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("server start timeout: " + out)); }, 15000);
    const onData = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(child); } };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); } });
  });
}
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}

describe("浏览器级：教师页与报告页（隔离的 --mock 服务 + 无头 Edge，一个实例）", { skip: EDGE ? false : "没找到 Edge（可用环境变量 EDGE_PATH 指定），跳过浏览器级用例" }, () => {
  let server, edge, cdp, base, oldPackPath;
  const dirs = [];
  const cleanupSync = () => { killEdge(edge); };
  before(async () => {
    const dataDir = tmp("dynabook-polishteacher-data-"), vaultDir = copyVault();
    dirs.push(dataDir, vaultDir);
    seedDemo({ dataDir, vaultDir, now: new Date(Date.now() - 3 * 86400000) });
    // 一条「已过期」的真实提案（walk-24）：基线版本早于这份 vault 副本，审核时服务端回 409 并带 code
    const staging = path.join(vaultDir, "_staging");
    fs.mkdirSync(staging, { recursive: true });
    const proposalsFile = path.join(staging, "proposals.json");
    let staged = { version: 1, proposals: [] };
    try { staged = JSON.parse(fs.readFileSync(proposalsFile, "utf8")); } catch {}
    staged.proposals.push({
      id: "prop_stale01", status: "pending", createdAt: "2026-12-25T08:00:00.000Z", sourceNoteId: "note_stale01", baseVaultVersion: "0000000000000stale",
      rationale: "学生根据个人笔记提议收录到官方知识库。",
      payload: { id: "user.chemistry.note_stale01", title: "测试用知识卡", subject: "chemistry", body: "# 测试用知识卡\n正文。", sources: ["学生个人笔记：测试"] },
    });
    fs.writeFileSync(proposalsFile, JSON.stringify(staged));
    // 「旧学习包」：修复前导出的样子——没有英文摘要字段，学习者名是当时写死的中文缺省名
    const oldData = tmp("dynabook-polishteacher-olddata-"), oldVault = copyVault();
    dirs.push(oldData, oldVault);
    seedDemo({ dataDir: oldData, vaultDir: oldVault, now: new Date(Date.now() - 5 * 86400000) });
    const old = exportReportData({ dataDir: oldData, vaultDir: oldVault });
    for (const f of EN_FIELDS) delete old.parentSummary[f + "En"];
    old.learner.name = "本地学习者";
    oldPackPath = path.join(oldData, "old-learning-report.json");
    fs.writeFileSync(oldPackPath, JSON.stringify(old));
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = await startServer(port, dataDir, vaultDir);
    const cdpPort = await freePort();
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polishteacher-profile-"));
    dirs.push(profileDir);
    edge = spawn(EDGE, EDGE_ARGS(cdpPort, profileDir), { stdio: "ignore" });
    process.once("exit", cleanupSync);
    let up = false;
    for (let i = 0; i < 75 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).ok; } catch { await wait(200); } }
    if (!up) throw new Error("Edge 的调试口没有就绪");
    const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: "PUT" })).json();
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("DOM.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  });
  after(async () => {
    process.removeListener("exit", cleanupSync);
    cdp?.close();
    killEdge(edge);
    await wait(300);
    await stopServer(server);
    // 刚结束的 Edge 可能还占着临时 profile 里的文件：删不掉就稍等再试，别把目录留在临时文件夹里
    for (let i = 0; i < 6; i++) {
      for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
      if (dirs.every((d) => !fs.existsSync(d))) break;
      await wait(250);
    }
  });

  // 在页面里跑一段脚本（函数会原样传过去，不能引用这边的闭包）
  const ev = async (fn, ...args) => {
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      expression: `(${fn})(${args.map((a) => JSON.stringify(a)).join(",")})`, awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw new Error("页面内脚本出错：" + (exceptionDetails.exception?.description || exceptionDetails.text));
    return result.value;
  };
  const click = (sel) => ev((s) => { const el = document.querySelector(s); if (!el) return false; el.click(); return true; }, sel);
  // 等到条件成立（返回真值）；一直不成立就把最后一次的值交回去，由断言说明差在哪
  const settle = async (fn, tries = 80, ...args) => {
    let last = null;
    for (let i = 0; i < tries; i++) {
      last = await ev(fn, ...args).catch(() => null);
      if (last) return last;
      await wait(100);
    }
    return last;
  };
  const open = async (url) => {
    await cdp.send("Page.navigate", { url });
    const ok = await settle((u) => location.href === u && document.readyState === "complete", 100, url);
    assert.ok(ok, `页面没有打开：${JSON.stringify(await ev(() => ({ href: location.href, rs: document.readyState, title: document.title })).catch((e) => String(e)))}（期望 ${url}）`);
  };
  // 页面里的两段取值：会原样传进页面，所以写成字符串再拼进各个条件里（不能引用这边的闭包）
  const HEAD_SRC = '(() => { const view = document.getElementById("reportView"); return { lang: document.documentElement.lang, report: Boolean(view) && !view.classList.contains("hidden"), learner: document.getElementById("reportLearner").textContent, headline: document.getElementById("reportHeadline").textContent }; })()';
  const TOAST_SRC = '(() => { const el = document.getElementById("toast"); return el.classList.contains("hidden") ? false : el.textContent; })()';
  const settleExpr = (expr, tries = 80) => settle((x) => eval(x), tries, expr);

  test("教师页：提案过期时说清原因与下一步（真实链路：服务端 409 带码 → 字典里那句）；不带码的失败仍是通用句；「知识库维护」一栏不露工程词", async () => {
    await open(`${base}/teacher.html?lang=zh&demo=1`);
    assert.equal(await settle(() => !document.getElementById("reportView").classList.contains("hidden"), 150), true, "演示入口没有自动载入学习包");
    await ev(() => { window.confirm = () => true; });
    await click('#teacherTabs button[data-tab="librarian"]');
    // 待审区里还有演示数据自带的提案：只点「测试用知识卡」这一张（基线版本早于知识库的那条）
    const staleCard = `[...document.querySelectorAll("#proposalList .proposal")].find((el) => (el.querySelector(".proposal-title") || {}).textContent === "测试用知识卡")`;
    assert.equal(await settleExpr(`(() => { const c = ${staleCard}; return Boolean(c && c.querySelector(".btn.primary")); })()`, 100), true, "过期的提案没有出现在待审区");
    const clickStale = () => ev(() => {
      const card = [...document.querySelectorAll("#proposalList .proposal")].find((el) => (el.querySelector(".proposal-title") || {}).textContent === "测试用知识卡");
      const btn = card && card.querySelector(".btn.primary");
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    });
    const panel = await ev(() => document.getElementById("panel-librarian").innerText);
    assert.match(panel, /收录提议/);
    assert.doesNotMatch(panel, /基线版本|节点 ID|来源笔记|Librarian|原子|乐观|vault/, `「知识库维护」一栏：${panel}`);
    assert.match(panel, /知识卡编号/);
    // 真实链路：这条提案的基线版本早于隔离实例上的知识库 → 服务端回 409 并带 code
    await ev(() => { const el = document.getElementById("toast"); el.textContent = ""; el.classList.add("hidden"); });
    assert.equal(await clickStale(), true);
    assert.equal(await settleExpr(TOAST_SRC, 100), STR.zh["err.code.proposal_stale"], "服务端 409 带码：界面说清原因与下一步");
    // 其余两种失败由页面里的桩给出（只换审核那一个请求的结果），服务端原话不进界面
    await ev(() => {
      const real = window.fetch;
      window.__reply = { status: 409, body: { error: " whatever " } };
      window.fetch = (url, opts) => {
        const u = String(url), method = (opts && opts.method) || "GET";
        if (u.includes("/api/librarian/proposals/") && method === "POST") {
          return Promise.resolve(new Response(JSON.stringify(window.__reply.body), { status: window.__reply.status, headers: { "Content-Type": "application/json" } }));
        }
        return real(url, opts);
      };
    });
    const attempt = async (reply) => {
      await ev((r) => { window.__reply = r; const el = document.getElementById("toast"); el.textContent = ""; el.classList.add("hidden"); }, reply);
      assert.equal(await clickStale(), true);
      return settleExpr(TOAST_SRC, 100);
    };
    assert.equal(await attempt({ status: 409, body: { error: " whatever " } }), STR.zh["err.requestFailed"], "不带码的 4xx：照旧是通用句");
    assert.equal(await attempt({ status: 500, body: { error: "boom", code: "proposal_stale" } }), STR.zh["err.requestFailed"], "5xx 即使带了码也还是通用句");
  });

  test("教师页：切换语言（整页刷新）后已导入的学习包还在；英文界面下家长摘要与学习者名是英文", async () => {
    await open(`${base}/teacher.html?lang=zh`);
    assert.equal(await click("#btnLoadLocal"), true);
    const before = await settleExpr(`(() => { const s = ${HEAD_SRC}; return s.report && s.headline !== "—" ? s : false; })()`, 150);
    assert.ok(before, "本机学习包没有载入");
    assert.match(before.headline, /^已探索/, `中文界面是中文摘要：${before.headline}`);
    assert.equal(before.learner, STR.zh["learner.local"]);
    await click("#btnLang");   // switchLang()：写入本地存储，清掉 ?lang，整页刷新
    const after = await settleExpr(`(() => { const s = ${HEAD_SRC}; return s.lang === "en" && document.readyState === "complete" && s.report && s.headline !== "—" ? s : false; })()`, 150);
    assert.ok(after, "切换语言后回到了导入页，学习包丢了");
    assert.match(after.headline, /^Explored \d+\/\d+ concepts/, `英文界面取英文摘要：${after.headline}`);
    assert.equal(after.learner, STR.en["learner.local"], "学习者名跟随界面语言");
    assert.equal(await click('#roleSwitch button[data-role="parent"]'), true);
    const parent = await settleExpr(`(() => {
      const want = ${JSON.stringify(after.headline)};
      if (document.getElementById("parentHeadline").textContent !== want) return false;
      return { starters: [...document.querySelectorAll("#parentStarters li")].map((x) => x.textContent), all: [...document.querySelectorAll("#parentStarters li, #parentStrengths li, #parentFocus li")].map((x) => x.textContent) };
    })()`, 100);
    assert.ok(parent.all.length > 0);
    for (const s of parent.all) assert.doesNotMatch(s, /可以问问孩子|请孩子|可以请孩子|已经开始留下|已有较稳定|需要先修复|建议再复习/, `英文界面不残留中文句架：${s}`);
    assert.ok(parent.starters.length > 0, "演示数据下有可以问孩子的问题");
  });

  test("教师页：导入修复前导出的旧学习包（没有英文摘要、名字是旧缺省名）照样能导入，英文界面回落到中文摘要，名字用当前界面语言", async () => {
    await open(`${base}/teacher.html?lang=en`);
    // 上一个用例切换语言时存下的快照只对那一次刷新有效：重新打开教师页，照旧从导入页开始
    assert.equal(await settleExpr(`(() => { const view = document.getElementById("reportView"); return Boolean(view) && !view.classList.contains("hidden"); })()`, 15), false, "快照用掉即删：重新打开教师页不应自动恢复上一次的学习包");
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#fileReport" });
    await cdp.send("DOM.setFileInputFiles", { files: [oldPackPath], nodeId });
    const got = await settleExpr(`(() => { const s = ${HEAD_SRC}; const t = ${TOAST_SRC}; return s.report && t ? Object.assign({}, s, { toast: t }) : false; })()`, 150);
    assert.ok(got, "旧学习包没有导入成功");
    assert.match(got.toast, /^Imported /);
    assert.match(got.headline, /^已探索/, `旧包没有英文摘要：回落到中文那一份：${got.headline}`);
    assert.equal(got.learner, STR.en["learner.local"], "旧包里写死的「本地学习者」按当前界面语言显示");
  });

  test("报告页：连不上服务时说「先把 Dynabook 打开」（与地图页、教师页同一句），不再让人「检查文件」，也不套「请先完成一次引导课」", async () => {
    // 页面脚本开跑之前就把「取学习包」这一个请求掐断，其余照常
    const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: "(() => { const real = window.fetch; window.fetch = (u, o) => (String(u).includes(\"/api/export/report\") ? Promise.reject(new TypeError(\"Failed to fetch\")) : real(u, o)); })();",
    });
    try {
      await open(`${base}/report.html?lang=zh`);
      const box = await settle(() => {
        const el = document.querySelector("#reportRoot .rp-error");
        return el ? { msg: el.querySelector("p").textContent, hint: (el.querySelector(".rp-hint") || {}).textContent || "", retry: (el.querySelector("button") || {}).textContent || "", status: (document.getElementById("reportStatus") || {}).textContent } : false;
      }, 150);
      assert.ok(box, "报告页没有进入失败态");
      assert.equal(box.msg, STR.zh["err.offline"]);
      assert.equal(box.hint, "", "连不上服务时不再套「请先完成一次引导课」");
      assert.equal(box.retry, STR.zh["report.retry"]);
    } finally {
      await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    }
  });

  test("报告页打印：地图落回第 1 页且不截断，统计卡一行四列（A4，页数不增）", { timeout: 40000 }, async () => {
    await open(`${base}/report.html?lang=zh`);
    assert.equal(await settle(() => document.querySelectorAll(".rp-graph svg *").length > 50, 200), true, "报告没有画出来");
    // 按 @page（A4，上下 15mm、左右 13mm）的版心 emulate 打印媒体来量位置：第 1 页的范围就是 0 … 版心高
    const MM = 96 / 25.4;
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: Math.round(184 * MM), height: Math.round(267 * MM), deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setEmulatedMedia", { media: "print" });
    try {
      const m = await ev(() => {
        const mm = 96 / 25.4;
        const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top + scrollY), bottom: Math.round(b.bottom + scrollY), left: Math.round(b.left), w: Math.round(b.width), h: Math.round(b.height) }; };
        const g = document.querySelector(".rp-graph");
        return {
          pageW: Math.round(184 * mm), pageH: Math.round(267 * mm), media: matchMedia("print").matches,
          stats: [...document.querySelectorAll(".rp-stat")].map(box),
          graph: box(g), svg: box(g && g.querySelector("svg")), legend: box(document.querySelector(".rp-legend")),
          clipped: g ? g.scrollWidth > g.clientWidth + 1 || g.scrollHeight > g.clientHeight + 1 : null,
        };
      });
      const pdf = Buffer.from((await cdp.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true })).data, "base64").toString("latin1");
      const { count, ink } = pdfPageInk(pdf.toString("latin1"));
      const mapPage = ink.map((x) => x.curves).indexOf(Math.max(...ink.map((x) => x.curves)));
      const detail = JSON.stringify({ ...m, pages: count, ink, mapPage: mapPage + 1 });
      assert.equal(m.media, true, "确实在打印媒体下量的");
      assert.equal(count, ink.length, `每一页都读到了内容：${detail}`);
      assert.equal(m.stats.length, 4, detail);
      assert.ok(m.stats.every((s) => s.top === m.stats[0].top), `统计卡应排成一行：${detail}`);
      assert.ok(m.stats.every((s, i) => i === 0 || s.left > m.stats[i - 1].left), `四张统计卡从左到右排开：${detail}`);
      assert.ok(m.graph && m.graph.top >= 0 && m.pageH - m.graph.bottom >= 40, `地图应完整落在第 1 页，并且离页底留出余量（版心高 ${m.pageH}px，余量不足时标题多一行就会把地图挤到下一页）：${detail}`);
      assert.equal(m.clipped, false, `地图没有被裁切：${detail}`);
      assert.ok(m.svg && m.svg.top >= m.graph.top && m.svg.bottom <= m.graph.bottom, `地图整张画在框里：${detail}`);
      assert.ok(m.legend && m.legend.bottom <= m.pageH - 20, `图例跟着地图留在第 1 页：${detail}`);
      // 真打出来的 PDF：地图（曲线最多的一页）在第 1 页，页数不再因为首页空着半页而多出一页
      assert.equal(mapPage, 0, `地图应在 PDF 的第 1 页：${detail}`);
      assert.ok(count >= 3 && count <= 4, `A4 页数应在 3–4 页：实际 ${count} 页`);
    } finally {
      await cdp.send("Emulation.setEmulatedMedia", { media: "" });
      await cdp.send("Emulation.clearDeviceMetricsOverride");
    }
    // 无障碍：报告根节点不再整块播报，小的状态区只播报一句结论
    const live = await ev(() => ({ root: document.getElementById("reportRoot").getAttribute("aria-live"), status: (document.getElementById("reportStatus") || {}).textContent, role: (document.getElementById("reportStatus") || {}).getAttribute?.("role") }));
    assert.equal(live.root, null);
    assert.equal(live.status, STR.zh["report.readyAnnounce"]);
    assert.equal(live.role, "status");
  });
});
