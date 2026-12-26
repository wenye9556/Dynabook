// 打磨轮 · 服务端刚落地的三件事接到界面上（tmp/polish/DECISIONS.md 第 2、3 节）+ 复习「还没完成」说实话。
// 进程内：证据来源 / 结果的说法（public/p0-ui.js）、老师确认误解的报错按「码」给话（中英成对）、
//        英文字段进接口与界面（lib/service.mjs + public/p0-validate.js + p0-ui.js 的 nodeInView）、源码断言。
// 浏览器级：隔离的 --mock 服务（临时数据目录 + vault 副本 + 随机端口）+ 无头 Edge（一个实例，用完即关）。
// 全程不碰真实 data/ 与 vault/，不碰 5178 端口。map.js / teacher.js 顶层直接操作页面，测试里不导入它们，
// 改为浏览器级 + 源码断言。
import assert from "node:assert/strict";
import test, { describe, before, after } from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as p0ui from "../public/p0-ui.js";
import * as validate from "../public/p0-validate.js";
import { STR, setLang } from "../public/i18n-p0.js";
import { getGraphData, getNodeDetailData } from "../lib/service.mjs";
import { importAssignmentPack } from "../lib/assignments.mjs";
import { seedDemo } from "../lib/demo-seed.mjs";
import { loadVault } from "../lib/vault.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");   // 归一换行：全新检出在 Windows 上是 CRLF
const MAP = read("public/map.js"), GV = read("public/graph-view.js"), TEACHER = read("public/teacher.js"), TEACHER_HTML = read("public/teacher.html");
const UI = read("public/p0-ui.js"), I18N = read("public/i18n-p0.js"), SERVICE = read("lib/service.mjs");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
// 红线 11：新增文案里不许出现的技术词
const TECHY = /\b(json|api|http|status|code|server|request|endpoint|localStorage|DeepSeek|MiniMax|Claude)\b|字段|协议|状态码|接口|请求/i;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const copyVault = () => { const d = tmp("dynabook-polishfollow-vault-"); for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true }); return d; };
const rm = (...dirs) => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } };

// ======================= 1. 复习「还没完成」要说实话 =======================
test("复习没完成时的提示：中英成对，说「还没完成」与下一步，不说「已完成」，不含技术词", () => {
  for (const lang of ["zh", "en"]) {
    const f = STR[lang]["review.recordedNotYet"];
    assert.equal(typeof f, "function", `缺 ${lang} 的 review.recordedNotYet`);
    const s = f("some outcome");
    assert.ok(s.includes("some outcome"), "带上这次的结果");
    assert.doesNotMatch(s, TECHY, `${lang} 不含技术词`);
    assert.doesNotMatch(s, /已完成|Task completed/, `${lang}：不说「已完成」：${s}`);
    if (lang === "en") assert.equal(CJK.test(s), false, "英文界面是英文");
  }
  assert.match(STR.zh["review.recordedNotYet"]("X"), /还没完成.*隔天/, "中文：说还没完成 + 下一步");
  assert.match(STR.en["review.recordedNotYet"]("X"), /isn.t done yet.*another day/i, "英文：说还没完成 + 下一步");
});

test("map.js 源码：提交复习后按服务端的 notYet 分支，只在「带着任务」且服务端明确说没完成时用新那句；完成的那次与不带这两个字段的老版本服务端照旧", () => {
  const submit = MAP.slice(MAP.indexOf("async function submitReview("), MAP.indexOf("// ---------------- 学情诊断"));
  assert.ok(submit.length > 0, "找到 submitReview");
  assert.match(submit, /res\.notYet === true/, "只认服务端明确给的 notYet（老版本服务端不带这个字段）");
  assert.match(submit, /"review\.recordedNotYet"/, "没完成：用新那句");
  // 原有三句仍在：完成的那次（老师 / AI 同桌的任务）与老版本服务端都走它们
  assert.match(submit, /"review\.recordedDeskmate"/);
  assert.match(submit, /"review\.recorded", outcome, /);
});

// ======================= 2. 新来源的显示 =======================
test("证据来源：课堂自评有学习者能懂的说法，不露出内部名称；中英成对", () => {
  for (const lang of ["zh", "en"]) {
    const k = STR[lang]["source.classroom_self"];
    assert.equal(typeof k, "string", `缺 ${lang} 的 source.classroom_self`);
    assert.ok(k.trim().length > 0, `${lang} 的 source.classroom_self 不是空的`);
    assert.equal(/classroom_self|teacher_confirm/.test(k), false, "不露出内部名称");
    assert.doesNotMatch(k, TECHY);
    if (lang === "en") assert.equal(CJK.test(k), false, "英文界面是英文");
    setLang(lang);
    assert.equal(p0ui.SOURCE_LABELS.classroom_self, k, "SOURCE_LABELS 带上课堂自评");
    assert.equal(p0ui.SOURCE_LABELS.teacher_confirm, STR[lang]["source.teacher_confirm"], "老师确认也有说法");
    assert.equal(p0ui.sourceText({ sourceType: "classroom_self", outcome: "partial" }), k);
    assert.equal(p0ui.sourceText({ sourceType: "teacher_confirm", outcome: "resolved" }), STR[lang]["source.teacher_confirm"]);
  }
  setLang("zh");
});

test("证据结果：课堂自评走与复习自评相同的自评文案（能讲清楚 / 有点思路 / 还不稳），中英都是", () => {
  const cases = [["correct", "correct"], ["partial", "partial"], ["incorrect", "incorrect"], ["resolved", "resolved"]];
  for (const lang of ["zh", "en"]) {
    setLang(lang);
    for (const [outcome, key] of cases) {
      const want = STR[lang][`outcome.self.${key}`];
      assert.equal(p0ui.outcomeText({ sourceType: "classroom_self", outcome }), want, `${lang} classroom_self ${outcome}`);
      assert.equal(p0ui.outcomeText({ sourceType: "review_self", outcome }), want, `${lang} review_self ${outcome}（原有行为不变）`);
    }
  }
  setLang("zh");
});

test("证据结果：学生选的档位与记下的结果对不上时（写「不知道」却选了「能讲清楚」），两样都如实写出来；对得上的、不带档位的照旧只有一句", () => {
  for (const lang of ["zh", "en"]) {
    setLang(lang);
    for (const src of ["review_self", "classroom_self"]) {
      const down = p0ui.outcomeText({ sourceType: src, outcome: "incorrect", sourceRef: { selfRating: "explain" } });
      assert.equal(down, STR[lang]["outcome.self.dontKnow"](STR[lang]["review.rating.explain"], STR[lang]["outcome.self.incorrect"]), `${lang} ${src} 选「能讲清楚」记成最低档`);
      assert.ok(down.includes(STR[lang]["review.rating.explain"]), `${lang}：写着学生自己选的档位`);
      assert.ok(down.includes(STR[lang]["outcome.self.incorrect"]), `${lang}：写着实际记下的结果`);
      assert.doesNotMatch(down, TECHY);
      assert.equal(p0ui.outcomeText({ sourceType: src, outcome: "incorrect", sourceRef: { selfRating: "getting_there" } }), STR[lang]["outcome.self.dontKnow"](STR[lang]["review.rating.getting_there"], STR[lang]["outcome.self.incorrect"]));
      if (lang === "en") assert.equal(CJK.test(down), false, "英文界面是英文");
      // 对得上的照旧
      assert.equal(p0ui.outcomeText({ sourceType: src, outcome: "correct", sourceRef: { selfRating: "explain" } }), STR[lang]["outcome.self.correct"]);
      assert.equal(p0ui.outcomeText({ sourceType: src, outcome: "partial", sourceRef: { selfRating: "getting_there" } }), STR[lang]["outcome.self.partial"]);
      assert.equal(p0ui.outcomeText({ sourceType: src, outcome: "incorrect", sourceRef: { selfRating: "not_yet" } }), STR[lang]["outcome.self.incorrect"]);
      assert.equal(p0ui.outcomeText({ sourceType: src, outcome: "resolved", sourceRef: { selfRating: "explain" } }), STR[lang]["outcome.self.resolved"]);
      // 不带档位（旧学习包、最近证据）与乱写的档位：原有行为
      for (const sourceRef of [undefined, {}, { selfRating: "whatever" }]) {
        assert.equal(p0ui.outcomeText({ sourceType: src, outcome: "incorrect", sourceRef }), STR[lang]["outcome.self.incorrect"]);
      }
    }
    // 别的来源不受影响
    assert.equal(p0ui.outcomeText({ sourceType: "guide_step", outcome: "incorrect", sourceRef: { selfRating: "explain" } }), STR[lang]["outcome.incorrect"]);
  }
  setLang("zh");
});

test("学习包校验：证据里学生自己选的档位（sourceRef.selfRating）原样放行，教师页 / 报告页才能如实显示；没有的旧包不补，乱写的不放行", () => {
  const withEvidence = (sourceRef) => ({
    schemaVersion: validate.SCHEMA_REPORT, exportedAt: "2026-12-26T08:00:00.000Z", reportId: "rep_sr0000001",
    learner: { id: "local", name: "" },
    graph: { nodes: [{ id: "phy.a", type: "concept", subject: "physics", title: "重力" }], edges: [] },
    mastery: { states: {} },
    evidence: [{ id: "ev_1", conceptId: "phy.a", sourceType: "review_self", outcome: "incorrect", status: "confirmed", independence: "self_report", quote: "不知道", createdAt: "2026-12-26T01:00:00.000Z", sourceRef }],
    assignments: [], personalNotes: [],
    parentSummary: { headline: "已探索 0/1 个概念", strengths: [], focus: [], starters: [], independence: "" },
  });
  const ok = validate.validateReportPackage(withEvidence({ assignmentId: "asg_1", selfRating: "explain" }));
  assert.equal(ok.ok, true, ok.errors.join(" | "));
  assert.equal(ok.report.evidence[0].sourceRef.selfRating, "explain");
  assert.equal(ok.report.evidence[0].sourceRef.assignmentId, "asg_1", "原有字段照旧");
  for (const bad of [{ selfRating: "whatever" }, { selfRating: 42 }]) {
    const b = validate.validateReportPackage(withEvidence(bad));
    assert.equal(b.ok, true);
    assert.equal("selfRating" in b.report.evidence[0].sourceRef, false, `乱写的档位不放行：${JSON.stringify(bad)}`);
  }
  for (const none of [undefined, {}, { assignmentId: "asg_1" }]) {
    const o = validate.validateReportPackage(withEvidence(none));
    assert.equal(o.ok, true);
    assert.equal("selfRating" in o.report.evidence[0].sourceRef, false, "没有就不补");
  }
});

test("map.js / teacher.js / report.js：证据行都经 sourceText / outcomeText 取说法（课堂自评的证据不会直接显示内部名称）", () => {
  for (const [src, name] of [[MAP, "map.js"], [TEACHER, "teacher.js"], [read("public/report.js"), "report.js"]]) {
    assert.match(src, /sourceText\(e\)/, `${name} 用 sourceText`);
    assert.match(src, /outcomeText\(e\)/, `${name} 用 outcomeText`);
  }
});

// ======================= 3. 老师确认误解已纠正 =======================
const FIX_CODES = ["teacher_only", "note_too_long", "unsafe_text", "misconception_not_found", "not_a_misconception", "misconception_not_active", "misconception_already_confirmed", "misconception_confirm_ineffective"];
test("老师确认误解的七种报错：字典里各有一句中英成对的话，按码取得；码与服务端对得上；不含技术词", () => {
  for (const c of FIX_CODES) {
    const k = `err.code.${c}`;
    assert.match(STR.zh[k] || "", /[\u4e00-\u9fff]/, `缺中文 ${k}`);
    assert.equal(CJK.test(STR.en[k] || "中文"), false, `缺英文或英文含中文 ${k}`);
    for (const lang of ["zh", "en"]) assert.doesNotMatch(STR[lang][k], TECHY, `${lang}.${k} 不该出现技术词`);
    assert.ok(SERVICE.includes(`"${c}"`), `服务端确有这个码：${c}`);
    for (const lang of ["zh", "en"]) { setLang(lang); assert.equal(p0ui.codeMessage({ serverCode: c }), STR[lang][k], `${lang} 按码取到 ${c}`); }
  }
  setLang("zh");
  // 意思到位：找不到 → 回地图重开；已解除 → 不用再确认；只有老师能确认
  assert.match(STR.zh["err.code.misconception_not_found"], /回到地图/);
  assert.match(STR.en["err.code.misconception_not_found"], /map/i);
  assert.match(STR.zh["err.code.misconception_not_active"], /不用再确认/);
  assert.match(STR.zh["err.code.teacher_only"], /只有老师/);
  // 「先验后写」没记下（这台电脑的时钟比触发记录还早）：中文与服务端原话逐字一致，下一步是核对日期和时间
  const serverMsg = SERVICE.match(/fail\(409, "([^"]+)", "misconception_confirm_ineffective"\)/);
  assert.ok(serverMsg, "服务端确有这句话");
  assert.equal(STR.zh["err.code.misconception_confirm_ineffective"], serverMsg[1]);
  assert.match(STR.en["err.code.misconception_confirm_ineffective"], /date and time/i);
  assert.match(STR.en["err.code.misconception_confirm_ineffective"], /wasn.t recorded/i);
});

test("确认框的文案（中英）：说清这一步会做什么——记一条老师确认的证据、误解随之解除；成功后有一句结论", () => {
  const keys = ["misfix.title", "misfix.explain", "misfix.noteLabel", "misfix.notePh", "misfix.btn", "misfix.cancel", "misfix.done", "misfix.fileOnly"];
  for (const k of keys) {
    assert.ok(STR.zh[k], `缺中文 ${k}`);
    assert.ok(STR.en[k], `缺英文 ${k}`);
    for (const lang of ["zh", "en"]) {
      const s = typeof STR[lang][k] === "function" ? STR[lang][k]("X") : STR[lang][k];
      assert.doesNotMatch(s, TECHY, `${lang}.${k} 不含技术词`);
      if (lang === "en") assert.equal(CJK.test(s), false, `${k} 英文界面是英文`);
    }
  }
  assert.match(STR.zh["misfix.explain"]("「X」"), /老师确认.*「X」.*解除/, "中文：说清记什么、什么随之解除");
  assert.match(STR.en["misfix.explain"]("X"), /X.*cleared|cleared.*X/i, "英文：说清什么随之解除");
  assert.match(STR.zh["misfix.done"], /老师的确认.*误解已解除/);
  assert.match(STR.en["misfix.done"], /confirmation.*cleared/i);
  assert.match(STR.zh["misfix.fileOnly"], /文件导入/, "文件导入的学习包：说清为什么没有按钮");
});

test("教师页源码：按钮只在「本机学习包 + 教师视图」下出现；报错先按码翻译；确认框在 teacher.html 里", () => {
  assert.match(TEACHER, /\/api\/misconceptions\/confirm-fixed/);
  assert.match(TEACHER, /reportFromLocal/, "记下学习包是不是本机的");
  assert.match(TEACHER, /function confirmFixedRow\(\) \{\s*if \(role !== "teacher"\) return null;\s*if \(!reportFromLocal\) return h\("p", \{ class: "side-hint", id: "confirmFixedHint" \}, t\("misfix\.fileOnly"\)\);/, "本机学习包 + 教师视图才给按钮；文件导入的只给一句说明");
  const fix = TEACHER.slice(TEACHER.indexOf("async function confirmFixed("), TEACHER.indexOf("async function confirmFixed(") + 1600);
  assert.match(fix, /codeMessage\(e\) \|\| errMsg\(e\)/, "失败时按码给话，没有码回落通用句");
  assert.match(TEACHER_HTML, /<dialog id="confirmFixedDialog" class="p0-dialog" aria-labelledby="confirmFixedTitle">/);
  for (const id of ["confirmFixedTitle", "confirmFixedExplain", "confirmFixedNote", "confirmFixedCancel", "confirmFixedOk"]) {
    assert.match(TEACHER_HTML, new RegExp(`id="${id}"`), `teacher.html 有 #${id}`);
  }
  // 教师页不再自称「只读」：它现在能记老师的确认（待确认的建议仍只能由学生确认）
  assert.doesNotMatch(I18N, /教师端只读|teacher side is read-only/, "「教师端只读」这句已改实");
});

// ======================= 4. 英文字段进接口与界面 =======================
const LEGACY_GRAPH_KEYS = ["id", "type", "title", "subject", "stage", "summary", "aliases", "prerequisites", "confusable_with", "targets", "cross_links", "rubric", "sources", "layer"];
const EN_KEYS = ["title_en", "summary_en", "stage_en", "rubric_en", "body_en", "linkRefs_en"];
test("接口：学习地图与节点详情都带上六个英文字段，追加在既有字段之后；既有字段与顺序不变", () => {
  const dataDir = tmp("dynabook-polishfollow-svc-"), vaultDir = copyVault();
  try {
    const vaultNodes = loadVault(vaultDir).nodes;
    const graph = getGraphData({ dataDir, vaultDir });
    assert.equal(graph.nodes.length, vaultNodes.length);
    const node = graph.nodes.find((n) => n.id === "chem.mixture.density_layering");
    assert.deepEqual(Object.keys(node), [...LEGACY_GRAPH_KEYS, ...EN_KEYS], "图上的节点：既有字段在前、英文在最后");
    const src = vaultNodes.find((n) => n.id === node.id);
    for (const k of ["title", "summary", "stage", "rubric", "subject", "type"]) assert.equal(JSON.stringify(node[k]), JSON.stringify(src[k]), `既有字段原样：${k}`);
    for (const k of EN_KEYS) assert.deepEqual(node[k], src[k], `英文字段原样：${k}`);
    assert.ok(node.title_en.length > 0 && node.summary_en.length > 0 && node.rubric_en.length > 0, "这张卡有英文");
    // 没有英文的卡（提案收录的新卡）这些字段是 "" / []，照原样放行
    for (const n of graph.nodes) for (const k of EN_KEYS) assert.ok(k in n, `${n.id} 带字段 ${k}`);
    const detail = getNodeDetailData("chem.mixture.density_layering", { dataDir, vaultDir });
    assert.deepEqual(Object.keys(detail.node), [...LEGACY_GRAPH_KEYS, "body", ...EN_KEYS], "节点详情：body 仍在原位，英文在最后");
    for (const k of [...LEGACY_GRAPH_KEYS, "body"]) assert.equal(JSON.stringify(detail.node[k]), JSON.stringify(src[k]), `详情既有字段原样：${k}`);
    assert.equal(detail.node.body_en, src.body_en);
    assert.deepEqual(detail.node.linkRefs_en, src.linkRefs_en);
  } finally { rm(dataDir, vaultDir); }
});

test("学习包校验：节点带英文字段时原样放行（追加在既有字段之后）；没有英文字段的旧包不会被凭空补出", () => {
  const pkg = () => ({
    schemaVersion: validate.SCHEMA_REPORT, exportedAt: "2026-12-26T08:00:00.000Z", reportId: "rep_en0000001",
    learner: { id: "local", name: "" },
    graph: { nodes: [{ id: "phy.a", type: "concept", subject: "physics", title: "重力", summary: "地面附近近似不变", stage: "初中",
      title_en: "Gravity", summary_en: "Nearly constant near the ground", stage_en: "Junior high", rubric_en: [{ level: "explain", criterion: "Can define weight." }],
      body_en: "Body.", linkRefs_en: [{ target: "phy.b", alias: "B", title: "乙" }] }], edges: [] },
    mastery: { states: {} }, evidence: [], assignments: [], personalNotes: [],
    parentSummary: { headline: "已探索 0/1 个概念", strengths: [], focus: [], starters: [], independence: "" },
  });
  const check = validate.validateReportPackage(pkg());
  assert.equal(check.ok, true, check.errors.join(" | "));
  const n = check.report.graph.nodes[0];
  assert.deepEqual(Object.keys(n), ["id", "type", "subject", "title", "summary", "stage", "layer", "title_en", "summary_en", "stage_en", "rubric_en", "body_en", "linkRefs_en"]);
  for (const k of EN_KEYS) assert.deepEqual(n[k], pkg().graph.nodes[0][k], `校验后 ${k} 原样保留`);
  // 旧包：不补
  const old = structuredClone(pkg());
  for (const k of EN_KEYS) delete old.graph.nodes[0][k];
  const o = validate.validateReportPackage(old);
  assert.equal(o.ok, true, o.errors.join(" | "));
  assert.deepEqual(Object.keys(o.report.graph.nodes[0]), ["id", "type", "subject", "title", "summary", "stage", "layer"], "旧包不被凭空补出英文字段");
  // 类型不对的英文字段不进学习包（界面照旧显示中文）
  const bad = structuredClone(pkg());
  bad.graph.nodes[0].title_en = 42; bad.graph.nodes[0].rubric_en = "nope";
  const b = validate.validateReportPackage(bad);
  assert.equal(b.ok, true);
  assert.equal("title_en" in b.report.graph.nodes[0], false);
  assert.equal("rubric_en" in b.report.graph.nodes[0], false);
});

test("界面取英文：英文界面取 *_en，空的或没有的退回中文；中文界面一律中文；不改传入的节点", () => {
  assert.equal(typeof p0ui.nodeInView, "function", "p0-ui.js 导出 nodeInView");
  const full = {
    id: "a", title: "重力", summary: "摘要", stage: "初中", rubric: [{ level: "explain", criterion: "甲" }], body: "正文",
    linkRefs: [{ target: "b", alias: "乙", title: "丙" }],
    title_en: "Gravity", summary_en: "Summary", stage_en: "Junior high", rubric_en: [{ level: "explain", criterion: "A" }],
    body_en: "Body", linkRefs_en: [{ target: "b", alias: "Yi", title: "Bing" }],
  };
  const en = p0ui.nodeInView(full, "en");
  assert.deepEqual(en, { title: "Gravity", summary: "Summary", stage: "Junior high", rubric: full.rubric_en, body: "Body", linkRefs: full.linkRefs_en });
  assert.deepEqual(p0ui.nodeInView(full, "zh"), { title: "重力", summary: "摘要", stage: "初中", rubric: full.rubric, body: "正文", linkRefs: full.linkRefs });
  // 没有英文的卡（提案收录的 user. 新卡）：知识库解析出来是 "" / []，英文界面退回中文
  const bare = { id: "user.chemistry.note_stale01", ...full, title: "测试用知识卡", title_en: "", summary_en: "", stage_en: "", rubric_en: [], body_en: "", linkRefs_en: [] };
  assert.deepEqual(p0ui.nodeInView(bare, "en"), p0ui.nodeInView(bare, "zh"), "空英文退回中文");
  // 旧学习包：根本没有这些字段
  const old = { id: "n", title: "旧包里的节点", summary: "s" };
  assert.equal(p0ui.nodeInView(old, "en").title, "旧包里的节点");
  assert.equal(p0ui.nodeInView(old, "en").rubric.length, 0);
  assert.equal(p0ui.nodeInView(null, "en").title, "");
  // 默认跟随界面语言
  setLang("en");
  assert.equal(p0ui.nodeInView(full).title, "Gravity");
  setLang("zh");
  assert.equal(p0ui.nodeInView(full).title, "重力");
  // 不改传入的节点
  assert.equal(full.title, "重力");
  assert.equal("title_en" in en, false, "返回的是挑好的六个说法，不夹带原字段");
});

test("源码：map.js / graph-view.js / teacher.js / 复习清单都经 nodeInView 取知识库的说法；字典开头那句过时注释已改实", () => {
  for (const [src, name] of [[MAP, "map.js"], [GV, "graph-view.js"], [TEACHER, "teacher.js"], [UI, "p0-ui.js"]]) {
    assert.match(src, /nodeInView\(/, `${name} 用 nodeInView`);
  }
  assert.match(GV, /class: "gv-subject-stage" \}, nodeInView\(b\.concepts\[0\]\)\.stage/, "地图各学科的学段标签按界面语言");
  assert.doesNotMatch(I18N, /保持原文不翻译/, "过时注释已改");
  assert.match(I18N, /title_en/, "注释说清了英文字段");
});

// ======================= 浏览器级：隔离的 --mock 服务 + 无头 Edge（一个实例） =======================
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

describe("浏览器级：地图页复习、教师页确认误解、地图页英文界面（隔离的 --mock 服务 + 无头 Edge，一个实例）", { skip: EDGE ? false : "没找到 Edge（可用环境变量 EDGE_PATH 指定），跳过浏览器级用例" }, () => {
  let server, edge, cdp, base, dataDir, vaultDir, mis, concept, taskNodeId;
  const dirs = [];
  const cleanupSync = () => { killEdge(edge); };
  before(async () => {
    dataDir = tmp("dynabook-polishfollow-data-"); vaultDir = copyVault();
    dirs.push(dataDir, vaultDir);
    // 演示数据种在 12 天前：误解仍在待修复；再导入两条任务（老师布置的、AI 同桌建议的）
    seedDemo({ dataDir, vaultDir, now: new Date(Date.now() - 12 * 86400000) });
    const concepts = loadVault(vaultDir).nodes.filter((n) => n.type === "concept").map((n) => n.id);
    const mk = (id, role, name, taskType, cid) => ({ id, title: `Task ${id}`, createdBy: { role, name }, conceptIds: [cid], taskType, prompt: "p", successCriteria: "", dueAt: null, status: "assigned" });
    importAssignmentPack({ schemaVersion: validate.SCHEMA_ASSIGNMENT_PACK, assignments: [mk("t_teacher", "teacher", "Ms. Wang", "compare", concepts[0]), mk("t_deskmate", "system", "AI deskmate", "explain", concepts[1])] }, { dataDir, vaultDir });
    taskNodeId = concepts[0];
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = await startServer(port, dataDir, vaultDir);
    const g = await (await fetch(`${base}/api/graph`)).json();
    const active = g.nodes.filter((n) => n.type === "misconception" && g.states[n.id]?.state === "misconception");
    assert.ok(active.length >= 1, "演示数据里留有待修复的误解");
    mis = active[0];
    concept = loadVault(vaultDir).nodes.find((n) => n.id === "chem.mixture.density_layering");
    const cdpPort = await freePort();
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polishfollow-profile-"));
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
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  });
  after(async () => {
    process.removeListener("exit", cleanupSync);
    cdp?.close();
    killEdge(edge);
    await wait(300);
    await stopServer(server);
    for (let i = 0; i < 20; i++) {
      for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
      if (dirs.every((d) => !fs.existsSync(d))) break;
      await wait(400);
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
  const until = async (fn, what, ...args) => {
    for (let i = 0; i < 120; i++) {
      const v = await ev(fn, ...args).catch(() => null);
      if (v) return v;
      await wait(100);
    }
    throw new Error("等不到：" + what);
  };
  const click = (sel) => ev((s) => { const el = document.querySelector(s); if (!el) return false; el.click(); return true; }, sel);
  const TOAST = () => { const el = document.getElementById("toast"); return el && !el.classList.contains("hidden") ? el.textContent : null; };
  const openMap = async (query) => {
    const url = `${base}/map.html${query}`;
    await cdp.send("Page.navigate", { url });
    await until((u) => location.href === u && document.readyState === "complete", "地图页打开", url);
    await until(() => document.querySelectorAll("#graphCanvas [data-node-id]").length > 0 && document.querySelectorAll("#reviewQueue .review-item").length > 0, "地图画出来、今日复习有内容");
  };
  const taskTitles = () => ev(() => [...document.querySelectorAll("#reviewQueue .review-title")].map((el) => el.textContent));
  const startTask = (title) => ev((t) => { const el = [...document.querySelectorAll("#reviewQueue .review-item")].find((x) => x.querySelector(".review-title").textContent === t); el.querySelector(".review-actions button").click(); }, title);
  const fillReview = async (text, rating) => {
    await until(() => document.getElementById("reviewDialog").open && !document.getElementById("reviewSubmit").disabled, "复习对话框打开");
    await ev((txt, r) => { document.getElementById("reviewResponse").value = txt; document.querySelector(`#reviewForm input[name=selfRating][value="${r}"]`).click(); }, text, rating);
  };
  // 点提交 → 读提示；等到地图重新取数（刚写的那句话原样出现在「最近证据」里）再把清单交回去。
  // response 必须原样传入：写「不知道」时不能加别的字，否则服务端不把它当成「不知道」
  const submitReview = async (response) => {
    await ev(() => document.getElementById("reviewSubmit").click());
    const toast = await until(TOAST, "提交后的提示出现");
    await until((m) => [...document.querySelectorAll("#recentEvidence .recent-quote")].some((el) => el.textContent === m), "地图重新取数后出现刚才那条证据", response);
    // 刚记下的那条证据在「最近证据」里的结果说法（服务端按回答与自评定档，这里不替它猜）
    const outcome = await until((m) => [...document.querySelectorAll("#recentEvidence li")].find((li) => li.querySelector(".recent-quote")?.textContent === m)?.querySelector(".recent-meta span")?.textContent || null, "最近证据里的结果说法", response);
    return { toast, titles: await taskTitles(), outcome };
  };
  const openDrawer = async (query, id) => {
    await openMap(query);
    await ev((nid) => document.querySelector(`#graphCanvas [data-node-id="${nid}"]`).dispatchEvent(new MouseEvent("click", { bubbles: true })), id);
    await until(() => document.querySelector("#nodeDrawer:not(.hidden) #drawerTitle")?.textContent?.length > 0 && !document.querySelector("#nodeDrawer .drawer-loading"), "抽屉内容出现");
    return ev(() => ({
      title: document.getElementById("drawerTitle").textContent,
      summary: document.querySelector("#nodeDrawer .detail-summary")?.textContent ?? "",
      chips: [...document.querySelectorAll("#nodeDrawer .detail-meta .chip")].map((c) => c.textContent),
      criteria: [...document.querySelectorAll("#nodeDrawer .criteria-list li")].map((c) => c.textContent),
    }));
  };

  test("地图页（中文）：对老师布置的任务自评「还不稳」→ 提示说「还没完成」，不说「任务已完成」；任务仍在今日复习", async () => {
    await openMap("?lang=zh");
    assert.ok((await taskTitles()).includes("Task t_teacher"), "任务在今日复习里");
    await startTask("Task t_teacher");
    const response = `我想起来一部分 ${Date.now()}`;
    await fillReview(response, "not_yet");
    const got = await submitReview(response);
    assert.equal(got.toast, "复习已记录：自评：还不稳。这个任务还没完成，隔天再试一次。");
    assert.doesNotMatch(got.toast, /已完成|重新导出/, "不说「任务已完成」，也不催「重新导出学习包」");
    assert.ok(got.titles.includes("Task t_teacher"), "任务仍在今日复习");
    // 服务端：任务没被标记完成，证据如实入账
    const assignments = JSON.parse(fs.readFileSync(path.join(dataDir, "learners", "local", "assignments.json"), "utf8"));
    const a = (Array.isArray(assignments) ? assignments : assignments.assignments).find((x) => x.id === "t_teacher");
    assert.equal(a.status, "assigned");
    const ledger = fs.readFileSync(path.join(dataDir, "learners", "local", "evidence.jsonl"), "utf8");
    assert.match(ledger, /review_self/);
  });

  test("地图页（英文）：写「不知道」却自评「能讲清楚」→ 英文提示说还没完成，并把学生选的档位与实际记下的结果都写出来；证据面板同样如实", async () => {
    await openMap("?lang=en");
    await startTask("Task t_teacher");
    await fillReview("不知道", "explain");
    const got = await submitReview("不知道");
    assert.equal(CJK.test(got.toast), false, `英文界面拿到英文：${got.toast}`);
    // 服务端把这次记成哪一档由掌握度规则定（lib/evidence.mjs：写「不知道」按最低档记）。读账本里这条证据，不替它猜
    const line = fs.readFileSync(path.join(dataDir, "learners", "local", "evidence.jsonl"), "utf8").split("\n").filter(Boolean)
      .map((l) => JSON.parse(l)).filter((ev) => ev.sourceType === "review_self" && ev.quote === "不知道").pop();
    assert.equal(line.sourceRef.selfRating, "explain", "学生选的档位如实留在证据里");
    const shown = line.outcome === "incorrect"
      ? STR.en["outcome.self.dontKnow"](STR.en["review.rating.explain"], STR.en["outcome.self.incorrect"])
      : STR.en["outcome.self.correct"];
    assert.equal(got.toast, STR.en["review.recordedNotYet"](shown), "提示 = 句架 + 这条证据在界面上的说法");
    assert.ok(/can explain/i.test(got.toast), "提示里有学生自己选的档位");
    assert.doesNotMatch(got.toast, /Task completed/, "不说「任务已完成」");
    assert.ok(got.titles.includes("Task t_teacher"));
    // 证据面板：这条证据的说法与提示一致（学生选的档位 + 实际记下的结果）
    await ev((nid) => document.querySelector(`#graphCanvas [data-node-id="${nid}"]`).dispatchEvent(new MouseEvent("click", { bubbles: true })), taskNodeId);
    const chip = await until((q) => [...document.querySelectorAll("#nodeDrawer .evidence-item")].find((el) => el.querySelector(".evidence-quote")?.textContent === q)
      ?.querySelector(".evidence-badges .chip")?.textContent || null, "抽屉里出现这条证据", "不知道");
    assert.equal(chip, shown);
  });

  test("地图页（中文）：真答完并自评「能讲清楚」→ AI 同桌的任务照旧说「这个任务已完成」，任务从今日复习里消失（原有行为不变）", async () => {
    await openMap("?lang=zh");
    await startTask("Task t_deskmate");
    const response = `用自己的话讲一遍：这次讲清楚了 ${Date.now()}`;
    await fillReview(response, "explain");
    const got = await submitReview(response);
    assert.equal(got.toast, "复习已记录：自评：能讲清楚。这个任务已完成。");
    assert.equal((await taskTitles()).includes("Task t_deskmate"), false, "完成的任务离开今日复习");
  });

  test("地图页（英文界面）：节点抽屉的标题、摘要、学段、完成标准取知识库的英文；各学科的学段标签也是英文", async () => {
    const en = await openDrawer("?lang=en", concept.id);
    assert.equal(en.title, concept.title_en);
    assert.equal(en.summary, concept.summary_en);
    assert.equal(en.chips[2], concept.stage_en);
    assert.deepEqual(en.criteria, concept.rubric_en.map((r) => r.criterion));
    for (const s of en.chips) assert.equal(CJK.test(s), false, `英文界面的标签不含中文：${s}`);
    const stages = await ev(() => [...document.querySelectorAll("#graphCanvas .gv-subject-stage")].map((e) => e.textContent));
    const known = new Set(loadVault(vaultDir).nodes.map((n) => n.stage_en));
    assert.ok(stages.length >= 3, "三个学科各有学段标签");
    for (const s of stages) { assert.equal(CJK.test(s), false, `学段标签是英文：${s}`); assert.ok(known.has(s), `是知识库里的学段：${s}`); }
    // 学科名在英文界面更长（Physics / Chemistry）：学段标签要排在学科名后面，不压在一起
    const overlap = await ev(() => [...document.querySelectorAll("#graphCanvas .gv-subject-head")].filter((g) => {
      const a = g.querySelector(".gv-subject-title").getBoundingClientRect(), b = g.querySelector(".gv-subject-stage")?.getBoundingClientRect();
      return b && b.left < a.right - 0.5;
    }).map((g) => g.querySelector(".gv-subject-title").textContent));
    assert.deepEqual(overlap, [], "学段标签不压住学科名");
  });

  test("地图页（中文界面）：节点抽屉照旧是中文", async () => {
    const zh = await openDrawer("?lang=zh", concept.id);
    assert.equal(zh.title, concept.title);
    assert.equal(zh.summary, concept.summary);
    assert.equal(zh.chips[2], concept.stage);
    assert.deepEqual(zh.criteria, concept.rubric.map((r) => r.criterion));
  });

  const openTeacher = async (query) => {
    await cdp.send("Page.navigate", { url: `${base}/teacher.html${query}` });
    await until((u) => location.href === u && document.readyState === "complete", "教师页打开", `${base}/teacher.html${query}`);
  };
  const loadLocal = async () => {
    await click("#btnLoadLocal");
    await until(() => !document.getElementById("reportView").classList.contains("hidden"), "本机学习包载入");
  };
  // 按「界面上显示的标题」找这条误解的节点行并点开。中文界面用默认的中文标题；
  // 英文界面传英文标题，并把中文标题当作「不该出现」的对照传进来（见下面英文用例上方的说明）
  const selectMis = async (shown = mis.title, absent = null) => {
    const found = await ev((title) => {
      const rows = [...document.querySelectorAll("#teacherNodeList .node-row")];
      const titles = rows.map((r) => r.querySelector(".node-row-title").textContent);
      const row = rows.find((r) => r.querySelector(".node-row-title").textContent === title);
      if (!row) return { ok: false, rows: rows.length, sample: titles.slice(0, 3), report: !document.getElementById("reportView").classList.contains("hidden") };
      row.click();
      return { ok: true, titles, sub: document.getElementById("evidenceSub").textContent };
    }, shown);
    assert.ok(found.ok, `教师页的节点清单里有这条误解（${shown}）：${JSON.stringify(found)}`);
    assert.ok(found.sub.includes(shown), `选中后的抬头带着这个误解的标题：${found.sub}`);
    if (absent !== null) {
      assert.equal(found.titles.includes(absent), false, `这个界面语言下，节点清单里不出现该节点的另一种标题：${found.titles.join(" / ")}`);
      assert.equal(found.sub.includes(absent), false, `这个界面语言下，抬头不带该节点的另一种标题：${found.sub}`);
    }
  };

  // 【断言同步 · 主控授权】这条英文用例原先按中文标题 mis.title 找节点行、比对抬头与确认框说明——它钉住的是「英文界面下
  // 教师页显示中文标题」这个缺陷。61e03c3 让六个英文字段进接口与界面，本轮第 1 条让学习包的节点也带上 *_en，缺陷已修。
  // 同步后更严：英文界面下必须是英文标题（逐字一致），并断言这一页不出现该节点的中文标题。
  test("教师页（英文）：本机学习包下有「Confirm it’s fixed」；确认框说清这一步；文件导入的学习包没有按钮、有一句说明；不存在的误解 → 字典里那句", async () => {
    await openTeacher("?lang=en");
    await loadLocal();
    await selectMis(mis.title_en, mis.title);
    const before = await ev(() => ({ sub: document.getElementById("evidenceSub").textContent, btn: document.getElementById("btnConfirmFixed")?.textContent ?? null, hint: document.getElementById("confirmFixedHint")?.textContent ?? null }));
    assert.equal(before.btn, STR.en["misfix.btn"]);
    assert.equal(before.hint, null, "本机学习包不需要那句说明");
    assert.equal(before.sub, `${mis.title_en} · ${STR.en["state.misconception"]}`);
    assert.equal(CJK.test(before.sub), false, "英文界面下的抬头不含中文");
    await click("#btnConfirmFixed");
    await until(() => document.getElementById("confirmFixedDialog").open, "确认框打开");
    const dlg = await ev(() => ({ title: document.getElementById("confirmFixedTitle").textContent, body: document.getElementById("confirmFixedExplain").textContent, label: document.querySelector('label[for="confirmFixedNote"]')?.textContent ?? document.getElementById("confirmFixedNote").closest("label").querySelector("span").textContent }));
    assert.equal(dlg.title, STR.en["misfix.title"]);
    assert.equal(dlg.body, STR.en["misfix.explain"](mis.title_en));
    assert.equal(dlg.body.includes(mis.title), false, "确认框说明里用的是英文标题，不带中文标题");
    assert.equal(dlg.label, STR.en["misfix.noteLabel"]);
    assert.equal(CJK.test(dlg.title + dlg.label), false);
    await click("#confirmFixedCancel");
    assert.equal(await ev(() => document.getElementById("confirmFixedDialog").open), false, "「先不确认」只关窗，什么都不记");
    const graphAfterCancel = await (await fetch(`${base}/api/graph`)).json();
    assert.equal(graphAfterCancel.states[mis.id].state, "misconception", "取消后误解仍在待修复");
    // 文件导入的学习包：按钮不出现，说明为什么
    await ev(async () => { const pkg = await (await fetch("/api/export/report")).json(); sessionStorage.setItem("dyna.teacher.pack", JSON.stringify(pkg)); });
    await cdp.send("Page.reload");
    await until(() => !document.getElementById("reportView").classList.contains("hidden"), "学习包恢复");
    await selectMis(mis.title_en, mis.title);
    const fileOrigin = await ev(() => ({ btn: document.getElementById("btnConfirmFixed") ? true : false, hint: document.getElementById("confirmFixedHint")?.textContent ?? null }));
    assert.equal(fileOrigin.btn, false, "文件导入的学习包不给按钮（确认会记到这台电脑自己的账本上）");
    assert.equal(fileOrigin.hint, STR.en["misfix.fileOnly"]);
    assert.equal(CJK.test(fileOrigin.hint), false);
    // 不存在的误解：服务端 404 带码 → 字典里那句（真实链路）
    const line = await ev(async () => { const ui = await import("/p0-ui.js"); try { await ui.api("/api/misconceptions/confirm-fixed", { method: "POST", body: { nodeId: "mis.nope", by: "teacher" } }); return "no error"; } catch (e) { return ui.codeMessage(e); } });
    assert.equal(line, STR.en["err.code.misconception_not_found"]);
    assert.equal(CJK.test(line), false);
  });

  test("教师页（中文）：家长视图里看不到这个按钮；点确认 → 200，误解不再待修复；成功后有一句结论；不存在的误解 → 字典里那句", async () => {
    await openTeacher("?lang=zh");
    await loadLocal();
    await selectMis();
    assert.equal(await ev(() => document.getElementById("btnConfirmFixed")?.textContent ?? null), "确认已纠正");
    await click('#roleSwitch button[data-role="parent"]');
    assert.equal(await ev(() => { const b = document.getElementById("btnConfirmFixed"); return !b || b.offsetParent === null; }), true, "家长视图里看不到这个按钮");
    await click('#roleSwitch button[data-role="teacher"]');
    await until(() => { const b = document.getElementById("btnConfirmFixed"); return !!b && b.offsetParent !== null; }, "回到教师视图，按钮回来");
    await click("#btnConfirmFixed");
    await until(() => document.getElementById("confirmFixedDialog").open, "确认框打开");
    await ev(() => { document.getElementById("confirmFixedNote").value = "当面让学生讲了一次，讲清楚了。"; });
    await click("#confirmFixedOk");
    // 「载入本机学习包」那条提示可能还没消失：等到带「老师的确认」的这一句
    const toast = await until(() => { const el = document.getElementById("toast"); return el && !el.classList.contains("hidden") && el.textContent.includes("老师的确认") ? el.textContent : null; }, "成功后的提示");
    const after = await until(() => document.getElementById("btnConfirmFixed") ? false : { sub: document.getElementById("evidenceSub").textContent, sources: [...document.querySelectorAll("#evidencePanel .t-evidence-source")].map((e) => e.textContent) }, "面板刷新、按钮消失");
    assert.notEqual(after.sub, `${mis.title} · ${STR.zh["state.misconception"]}`, "不再显示待修复");
    assert.ok(after.sources.includes("老师确认"), `证据里多了一条「老师确认」：${after.sources.join(" / ")}`);
    const g = await (await fetch(`${base}/api/graph`)).json();
    assert.notEqual(g.states[mis.id].state, "misconception");
    const line = await ev(async () => { const ui = await import("/p0-ui.js"); try { await ui.api("/api/misconceptions/confirm-fixed", { method: "POST", body: { nodeId: "mis.nope", by: "teacher" } }); return "no error"; } catch (e) { return ui.codeMessage(e); } });
    assert.equal(line, STR.zh["err.code.misconception_not_found"]);
  });
});
