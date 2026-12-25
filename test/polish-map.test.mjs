// 打磨轮 · 地图页的可信度与报错透传（审计 front2-01 / 02 / 05 / 07 / 14 / 15 / 19 / 20、lang-07 / lang-11、learn-04 / 10 / 18）。
// 进程内：api() / codeMessage() / 复习条目的说法（public/p0-ui.js 的纯函数）、字典成对与无技术词、runDiagnose 的空窗口分支、源码断言。
// 浏览器级：隔离的 --mock 服务（临时数据目录 + vault 副本 + 随机端口）+ 无头 Edge（一个实例，用完即关）。
// 全程不碰真实 data/ 与 vault/，不碰 5178 端口。map.js 顶层直接操作页面，测试里不导入它，改为对源码做断言。
import assert from "node:assert/strict";
import test, { describe, before, after } from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as p0ui from "../public/p0-ui.js";
import { STR, setLang, t } from "../public/i18n-p0.js";
import { SCHEMA_ASSIGNMENT_PACK } from "../public/p0-validate.js";
import { runDiagnose } from "../lib/agent-diagnose.mjs";
import { importAssignmentPack } from "../lib/assignments.mjs";
import { seedDemo } from "../lib/demo-seed.mjs";
import { loadVault } from "../lib/vault.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, "public", f), "utf8").replace(/\r\n/g, "\n");   // 归一换行：全新检出在 Windows 上是 CRLF，源码断言不能依赖 LF
const MAP = read("map.js"), HTML = read("map.html");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
// 红线 11：新增文案里不许出现的技术词
const TECHY = /\b(json|api|http|status|code|server|request|endpoint|localStorage|DeepSeek|MiniMax|Claude)\b|字段|协议|状态码|接口|请求/i;
// 服务端把内部任务类型直接接在间隔点后面（如「老师布置 · compare」）；界面上的任务类型名不该是这个样子
const RAW_TYPE = /·\s*(compare|explain|experiment|quiz)\b/;
// 服务端在 lib/mastery.mjs 里拼好的中文句架（冻结件，不改它；界面不再显示它）
const SERVER_REASON = /老师布置|系统建议|误解待修复|证据不足|初步理解|到期复习/;
const CODES = ["proposal_stale", "proposal_reviewed", "review_already_done", "task_not_on_node", "review_duplicate"];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- 1. 报错按「码」透传（front2-02 / lang-07） ----------------
const realFetch = globalThis.fetch;
const withFetch = (impl, fn) => { globalThis.fetch = impl; return fn().finally(() => { globalThis.fetch = realFetch; }); };
const jsonResponse = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

test("api：服务端带 code 的 4xx → 错误对象带 status 与 serverCode；消息仍是通用句，原话只进 console；5xx 与不带 code 的 4xx 不带码", async () => {
  setLang("zh");
  const warnings = [], orig = console.warn;
  console.warn = (...a) => warnings.push(a.map(String).join(" "));
  try {
    let n = 0;
    await withFetch(() => { n++; return Promise.resolve(jsonResponse(409, { error: "知识库已更新，提案已过期，请学生重新生成提案", code: "proposal_stale" })); }, async () => {
      await assert.rejects(p0ui.api("/api/personal-notes/n1/propose", { method: "POST", body: {} }), (e) =>
        e.constructor === Error && e.message === STR.zh["err.requestFailed"] && e.status === 409 && e.serverCode === "proposal_stale" && !e.offline);
    });
    assert.equal(n, 1, "会改数据的请求不重试（原有行为不变）");
    await withFetch(() => Promise.resolve(jsonResponse(500, { error: "boom", code: "proposal_stale" })), async () => {
      await assert.rejects(p0ui.api("/api/graph"), (e) => e.message === STR.zh["err.requestFailed"] && e.status === 500 && e.serverCode === null && !e.offline);
    });
    await withFetch(() => Promise.resolve(jsonResponse(404, { error: "复习节点不存在" })), async () => {
      await assert.rejects(p0ui.api("/api/graph/node/x"), (e) => e.status === 404 && e.serverCode === null);
    });
    assert.ok(warnings.some((w) => w.includes("提案已过期")), "服务端原话只进 console");
  } finally { console.warn = orig; }
});

test("codeMessage：已知码按当前语言给字典里的一句话；没有码、字典里没有、或传入的不是错误 → null", () => {
  assert.equal(typeof p0ui.codeMessage, "function", "p0-ui.js 导出 codeMessage");
  const stale = Object.assign(new Error(STR.zh["err.requestFailed"]), { status: 409, serverCode: "proposal_stale" });
  setLang("zh");
  assert.equal(p0ui.codeMessage(stale), STR.zh["err.code.proposal_stale"]);
  setLang("en");
  assert.equal(p0ui.codeMessage(stale), STR.en["err.code.proposal_stale"]);
  assert.equal(CJK.test(p0ui.codeMessage(stale)), false, "英文界面拿到的是英文");
  setLang("zh");
  for (const bad of [new Error("x"), Object.assign(new Error("x"), { status: 409 }), Object.assign(new Error("x"), { status: 409, serverCode: "no_such_code" }),
    Object.assign(new Error("x"), { status: 409, serverCode: "" }), null, undefined, "proposal_stale"]) {
    assert.equal(p0ui.codeMessage(bad), null, `不该有按码的文案：${JSON.stringify(bad?.serverCode ?? bad)}`);
  }
});

test("五个可操作报错的文案中英成对：英文无中文、不含技术词、说清了下一步或结论", () => {
  for (const c of CODES) {
    const k = `err.code.${c}`;
    assert.match(STR.zh[k] || "", /[\u4e00-\u9fff]/, `缺中文 ${k}`);
    assert.equal(CJK.test(STR.en[k] || "中文"), false, `缺英文或英文含中文 ${k}`);
    for (const lang of ["zh", "en"]) assert.doesNotMatch(STR[lang][k], TECHY, `${lang}.${k} 不该出现技术词`);
  }
  assert.match(STR.zh["err.code.proposal_stale"], /学生.*重新/, "提案过期：说清要让学生重新发起");
  assert.match(STR.en["err.code.proposal_stale"], /student.*again/i);
  assert.match(STR.zh["err.code.review_duplicate"], /记过了/);
  assert.match(STR.zh["err.code.task_not_on_node"], /回到地图页/);
});

test("map.js：显示报错的地方先按码翻译，没有对应的码再走原来的那句（不再直接显示 errMsg）", () => {
  assert.match(MAP, /function errText\(e\) \{ return codeMessage\(e\) \|\| errMsg\(e\); \}/);
  const withoutHelper = MAP.replace(/function errText\(e\) \{[^}]*\}/, "").replace(/console\.(warn|error|log|info)\([^;]*?\);?/g, "");
  assert.doesNotMatch(withoutHelper, /errMsg\((e|res\.error)\)/, "显示处统一走 errText");
  assert.match(MAP, /codeMessage,/, "从 p0-ui 引入 codeMessage");
});

// ---------------- 2 / 3. 今日复习：来源、任务类型、理由都按当前语言在界面里拼（front2-01 / learn-04 / learn-18） ----------------
const GRAPH = {
  nodes: [
    { id: "phy.a", type: "concept", title: "Gravity" },
    { id: "phy.b", type: "concept", title: "Orbits" },
    { id: "phy.c", type: "concept", title: "Mass" },
    { id: "phy.d", type: "concept", title: "Weight" },
    { id: "phy.e", type: "concept", title: "Falling" },
    { id: "phy.mis", type: "misconception", title: "误解：Distance doubles, force halves" },
    { id: "phy.mis2", type: "misconception", title: "误解：Heavier falls faster" },
  ],
  states: {
    "phy.a": { state: "insufficient", dueAt: "2026-12-01T00:00:00Z", resolutionCount: 0 },
    "phy.b": { state: "emerging", dueAt: "2026-12-01T00:00:00Z", resolutionCount: 0 },
    "phy.c": { state: "secure", dueAt: "2026-12-01T00:00:00Z", resolutionCount: 0 },
    "phy.d": { state: "transfer", dueAt: "2026-12-01T00:00:00Z", resolutionCount: 0 },
    "phy.e": { state: "unseen", resolutionCount: 0 },
    "phy.mis": { state: "misconception", resolutionCount: 0 },
    "phy.mis2": { state: "misconception", resolutionCount: 1 },
  },
};
const task = (over) => ({ id: "x", title: "Task", createdBy: { role: "teacher", name: "Ms. Wang" }, conceptIds: ["phy.a"], taskType: "explain", dueAt: null, status: "assigned", ...over });
const TEACHER = task({ id: "t1", taskType: "compare", dueAt: "2026-12-30T00:00:00Z" });
const DESKMATE = task({ id: "t2", createdBy: { role: "system", name: "AI 同桌" }, conceptIds: ["phy.b", "phy.c"] });
const LEGACY = task({ id: "t3" }); delete LEGACY.createdBy;
const itemOf = (kind, nodeId, over = {}) => ({ id: `${kind}:${nodeId}`, kind, nodeId, title: "Server title", reason: "老师布置 · compare", dueAt: null, priority: 0, ...over });
const assignmentItem = (a) => itemOf("assignment", a.conceptIds[0], { title: a.title, reason: `老师布置 · ${a.taskType}`, assignment: a });

test("复习条目的来源：AI 同桌生成的任务（createdBy.role = system）说「AI 同桌建议」；老师布置的与没写来源的旧学习包说「老师布置」", () => {
  assert.equal(typeof p0ui.assignmentSource, "function", "p0-ui.js 导出 assignmentSource");
  assert.equal(p0ui.assignmentSource(DESKMATE), "deskmate");
  assert.equal(p0ui.assignmentSource(TEACHER), "teacher");
  assert.equal(p0ui.assignmentSource(LEGACY), "teacher");
  assert.equal(p0ui.assignmentSource(task({ createdBy: { role: "parent", name: "Dad" } })), "teacher", "家长布置的与老师同归一类（verify-learn A-1 的口径）");
  setLang("zh");
  assert.equal(STR.zh["review.deskmateAssigned"], "AI 同桌建议");
  setLang("en");
  assert.equal(STR.en["review.deskmateAssigned"], "AI deskmate suggestion");
  setLang("zh");
});

test("复习条目的任务类型：用学习者能懂的说法，不露出内部类型名；不认识的类型退回「复习」", () => {
  assert.equal(typeof p0ui.reviewTaskText, "function", "p0-ui.js 导出 reviewTaskText");
  const KNOWN = ["explain", "compare", "experiment", "quiz"];
  for (const lang of ["zh", "en"]) {
    setLang(lang);
    for (const k of KNOWN) {
      const s = p0ui.reviewTaskText(k);
      assert.ok(s && s !== k && !RAW_TYPE.test(`· ${s} `), `${lang}.${k} 不该露出内部类型名：${s}`);
      if (lang === "en") assert.equal(CJK.test(s), false, `en.${k} 不含中文`);
    }
    assert.equal(p0ui.reviewTaskText("review"), STR[lang]["review.taskFallback"], "服务端兜底的 review 类型退回「复习」");
    assert.equal(p0ui.reviewTaskText(undefined), STR[lang]["review.taskFallback"]);
    assert.equal(p0ui.reviewTaskText("constructor"), STR[lang]["review.taskFallback"]);
  }
  setLang("zh");
  assert.equal(p0ui.reviewTaskText("compare"), "分清易混的两个概念");
});

test("复习条目的理由按当前语言重拼：老师 / AI 同桌的任务说对应的知识点，系统建议按节点状态说原因；中英都不出现服务端的中文句架与内部类型名", () => {
  assert.equal(typeof p0ui.reviewItemView, "function", "p0-ui.js 导出 reviewItemView");
  const CASES = [
    [assignmentItem(TEACHER), "teacher"],
    [assignmentItem(DESKMATE), "deskmate"],
    [assignmentItem(LEGACY), "teacher"],
    [itemOf("recommendation", "phy.mis", { reason: "误解待修复 · 先把它和正确概念分开" }), "system"],
    [itemOf("recommendation", "phy.mis2", { reason: "误解待修复 · 已有 1 次纠正，还需 1 次间隔复习或老师确认" }), "system"],
    [itemOf("recommendation", "phy.a", { reason: "证据不足 · 再做一次小复习" }), "system"],
    [itemOf("recommendation", "phy.b", { reason: "初步理解 · 隔一天再回忆一次" }), "system"],
    [itemOf("recommendation", "phy.c", { reason: "到期复习 · 巩固一下" }), "system"],
    [itemOf("recommendation", "phy.d", { reason: "到期复习 · 试试迁移" }), "system"],
  ];
  for (const lang of ["zh", "en"]) {
    setLang(lang);
    for (const [item, source] of CASES) {
      const v = p0ui.reviewItemView(item, GRAPH);
      assert.equal(v.source, source, `${lang} ${item.id} 的来源`);
      assert.ok(v.reason.trim(), `${lang} ${item.id} 有理由`);
      assert.equal(RAW_TYPE.test(v.reason), false, `${lang} ${item.id} 的理由不露出内部类型名：${v.reason}`);
      // 中文说法本来就该是中文；英文界面里不许残留服务端拼好的中文句架
      if (lang === "en") assert.equal(SERVER_REASON.test(v.reason), false, `en ${item.id} 的理由不残留服务端的中文句架：${v.reason}`);
      else assert.equal(CJK.test(v.reason), true, `zh ${item.id} 的理由是中文`);
      if (lang === "en") assert.equal(CJK.test(v.reason), false, `en ${item.id} 的理由不含中文：${v.reason}`);
      if (item.kind === "assignment") assert.equal(RAW_TYPE.test(`· ${v.task} `), false, `${lang} ${item.id} 的任务类型`);
    }
  }
  setLang("zh");
  const teacher = p0ui.reviewItemView(assignmentItem(TEACHER), GRAPH), desk = p0ui.reviewItemView(assignmentItem(DESKMATE), GRAPH);
  assert.equal(teacher.task, "分清易混的两个概念");
  assert.equal(teacher.reason, "对应知识点：Gravity");
  assert.equal(desk.task, "用自己的话讲清楚");
  assert.equal(desk.reason, "对应知识点：Orbits、Mass", "多个知识点都列出");
  assert.match(p0ui.reviewItemView(CASES[3][0], GRAPH).reason, /^误解待修复/);
  assert.match(p0ui.reviewItemView(CASES[4][0], GRAPH).reason, /已有 1 次纠正/, "已有纠正次数的误解带上次数");
  setLang("en");
  assert.equal(p0ui.reviewItemView(assignmentItem(DESKMATE), GRAPH).reason, "Covers: Orbits, Mass");
  assert.match(p0ui.reviewItemView(CASES[3][0], GRAPH).reason, /[Mm]isconception/);
  // 节点被筛掉 / 状态缺失时不抛错，只是没有理由可说
  assert.equal(p0ui.reviewItemView(itemOf("recommendation", "phy.zzz"), { nodes: [], states: {} }).reason, "");
  assert.equal(p0ui.reviewItemView(itemOf("recommendation", "phy.e"), GRAPH).reason, "");
  setLang("zh");
});

test("今日复习的小标题按来源拆开（老师 / AI 同桌 / 系统建议）；清单被截断看不全时只报总数，不猜", () => {
  assert.equal(typeof p0ui.reviewSubLine, "function", "p0-ui.js 导出 reviewSubLine");
  const queue = (items, counts) => ({ items, counts });
  setLang("zh");
  assert.equal(p0ui.reviewSubLine(queue([], { total: 2, assignments: 0, recommendations: 2 })), STR.zh["map.reviewSubDefault"], "没有任务时照旧说排序规则");
  assert.equal(p0ui.reviewSubLine(queue([assignmentItem(TEACHER), itemOf("recommendation", "phy.mis")], { total: 5, assignments: 1, recommendations: 4 })), "老师布置 1 个，系统建议 4 个。", "只有老师的任务时与原来的说法一致");
  assert.equal(p0ui.reviewSubLine(queue([assignmentItem(TEACHER), assignmentItem(DESKMATE), assignmentItem(LEGACY), itemOf("recommendation", "phy.mis")], { total: 4, assignments: 3, recommendations: 1 })), "老师布置 2 个，AI 同桌建议 1 个，系统建议 1 个。");
  assert.equal(p0ui.reviewSubLine(queue([assignmentItem(DESKMATE), assignmentItem(DESKMATE)], { total: 2, assignments: 2, recommendations: 0 })), "AI 同桌建议 2 个。", "没有的类别不出现");
  // 截断：服务端只给了前 6 条，剩下的任务不知道是谁的 → 不说「老师布置 N 个」
  const truncated = p0ui.reviewSubLine(queue(Array.from({ length: 6 }, (_, i) => assignmentItem(i % 2 ? DESKMATE : TEACHER)), { total: 9, assignments: 7, recommendations: 2 }));
  assert.equal(truncated, "任务 7 个，系统建议 2 个。");
  assert.doesNotMatch(truncated, /老师布置/, "截断时不知道剩下的是谁的，不说「老师布置 N 个」");
  setLang("en");
  assert.equal(p0ui.reviewSubLine(queue([assignmentItem(TEACHER), assignmentItem(DESKMATE), itemOf("recommendation", "phy.mis")], { total: 3, assignments: 2, recommendations: 1 })), "1 teacher assignment, 1 AI deskmate suggestion, 1 system suggestion.");
  assert.equal(CJK.test(p0ui.reviewSubLine(queue(Array.from({ length: 6 }, () => assignmentItem(TEACHER)), { total: 9, assignments: 7, recommendations: 2 }))), false);
  setLang("zh");
});

test("map.js：复习条目、对话框、小标题都用界面上拼的说法，不再原样显示服务端的 item.reason；AI 同桌的任务不提示「回传给老师」", () => {
  assert.doesNotMatch(MAP, /"review-reason" \},\s*item\.reason\)/, "理由行不再直接放 item.reason");
  assert.doesNotMatch(MAP, /reason:\s*item\.reason/, "对话框的理由不再直接用 item.reason");
  assert.match(MAP, /reviewItemView\(item, graph\)/, "条目的说法来自 reviewItemView（按当前语言拼）");
  assert.match(MAP, /reviewSubLine\(q\)/, "小标题按来源拆开");
  // 对话框：抬头与理由按来源分支
  assert.match(MAP, /t\("review\.deskmateKind", /);
  assert.match(MAP, /t\("review\.teacherKind", /);
  assert.match(MAP, /t\("review\.deskmateReason"\)/);
  // 「完成后回传学习包给老师」只对老师的任务说
  const RENDER = MAP.slice(MAP.indexOf("function renderReview("), MAP.indexOf("function renderRecent("));
  assert.doesNotMatch(RENDER, /h\("span", \{ class: "review-due" \}, a \? t\("review\.backToTeacher"\)/, "回传提示不再对所有任务一概而论");
  assert.match(MAP, /t\("review\.recordedDeskmate"/);
  // 复习提示的标签不再写死「老师布置的任务」
  assert.equal(STR.zh["review.assignmentTask"], "布置的任务");
  assert.equal(STR.en["review.assignmentTask"], "Assigned task");
  for (const k of ["review.deskmateKind", "review.deskmateReason", "review.recordedDeskmate", "review.forNode", "map.reviewSubSplit", "map.reviewSubTasks",
    "review.reason.misNew", "review.reason.misPartly", "review.reason.insufficient", "review.reason.emerging", "review.reason.secure", "review.reason.transfer",
    "review.task.explain", "review.task.compare", "review.task.experiment", "review.task.quiz"]) {
    assert.ok(STR.zh[k] && STR.en[k], `${k} 中英都给`);
    assert.equal(CJK.test(typeof STR.en[k] === "function" ? STR.en[k](1, 2, 3) : STR.en[k]), false, `${k} 英文不含中文`);
  }
  // 带参数的理由文案：英文在 1 次与 2 次时都成句
  assert.equal(/\b1 corrections\b/.test(STR.en["review.reason.misPartly"](1)), false);
  assert.match(STR.en["review.reason.misPartly"](2), /2 corrections/);
});

// ---------------- 4. 刷新失败（front2-14） ----------------
test("刷新：取数失败不提示「已刷新」；已有数据时留在原处不清，只说一句人话；第一次加载就失败才换成占位框", () => {
  const LOAD = MAP.slice(MAP.indexOf("async function loadGraph("), MAP.indexOf("// ---------------- 学习轨迹"));
  assert.match(LOAD, /return \{ ok: false, error: e \};/, "loadGraph 如实告诉调用方失败了");
  assert.match(LOAD, /return \{ ok: true \};/);
  assert.match(LOAD, /if \(graph\) toast\(t\("map\.refreshFailed", errText\(e\)\), "error", 4600\);\s*else \{/, "已有数据：不清画面，只说一句");
  assert.match(LOAD, /graphCanvas\.replaceChildren\(loadFailedBox\("map\.loadFailed", e, \(\) => loadGraph\(\)\)\);\s*(?:\/\/[^\n]*\n\s*)?if \(!e\?\.offline\) toast\(errText\(e\), "error"\);/, "第一次加载失败：占位框带「重试」（原有行为）");
  assert.match(MAP, /\$\("btnSync"\)\.addEventListener\("click", async \(\) => \{\s*const res = await loadGraph\(\{ silent: true \}\);\s*if \(res\.ok\) toast\(t\("map\.refreshed"\), "ok", 1600\);\s*\}\);/, "刷新成功才提示「已刷新」");
  setLang("zh");
  assert.match(STR.zh["map.refreshFailed"](""), /没能刷新.*还是上一次的内容/);
  assert.match(STR.zh["map.refreshFailed"](STR.zh["err.offline"]), /启动Dynabook\.bat/, "连不上时带着下一步");
  setLang("en");
  assert.match(STR.en["map.refreshFailed"](""), /[Cc]ouldn.t refresh.*previous content/);
  assert.equal(CJK.test(STR.en["map.refreshFailed"]("x")), false);
  setLang("zh");
});

// ---------------- 5. 诊断超时（front2-15） ----------------
test("诊断：等满 75 秒的超时与「连不上服务」分开说；超时的那句给「再试一次」", () => {
  const REQ = MAP.slice(MAP.indexOf("async function requestDiagnose("), MAP.indexOf("function stopDiagTicker("));
  assert.match(REQ, /if \(e\?\.name === "TimeoutError"\) throw e;/, "等满时限的取消原样抛出，不包成「连不上服务」");
  assert.match(REQ, /setTimeout\(\(\) => ac\.abort\(new DOMException\("timeout", "TimeoutError"\)\), DIAG_CLIENT_TIMEOUT_MS\)/, "75 秒到点用 TimeoutError 掐断（原有行为）");
  assert.match(REQ, /reason: "network" \}/, "真正的连不上才标成 network");
  for (const lang of ["zh", "en"]) {
    const timeout = STR[lang]["diag.errTimeout"], network = STR[lang]["diag.errNetwork"];
    assert.notEqual(timeout, network);
    assert.doesNotMatch(timeout, lang === "zh" ? /连不上|启动Dynabook/ : /reach Dynabook|start it on the computer/i, `${lang} 超时不说「连不上」`);
    assert.match(timeout, lang === "zh" ? /再试一次/ : /[Tt]ry again/);
    assert.match(network, lang === "zh" ? /启动Dynabook/ : /[Ss]tart it on the computer/);
  }
});

// ---------------- 6. 缩放与平移（front2-07） ----------------
test("缩放：点节点、关抽屉、原地刷新都保留缩放与平移；换筛选条件才复位", () => {
  const fn = MAP.match(/function renderGraphCanvas\(([^)]*)\) \{([\s\S]*?)\n\}/);
  assert.ok(fn, "renderGraphCanvas 存在");
  assert.match(fn[1], /keepZoom/);
  assert.match(fn[2], /if \(keepZoom\) zoom\.apply\(\); else zoom\.reset\(\);/, "保留时把当前缩放重新套到新画的图上");
  const select = MAP.slice(MAP.indexOf("async function handleSelect("), MAP.indexOf("async function confirmEvidence("));
  assert.match(select, /renderGraphCanvas\(\{ keepZoom: true \}\)/, "选中节点不复位");
  const close = MAP.slice(MAP.indexOf("function closeDrawer("), MAP.indexOf("function drawerHead("));
  assert.match(close, /renderGraphCanvas\(\{ keepZoom: true \}\)/, "关闭抽屉不复位");
  assert.match(MAP, /function renderAll\(\{ keepZoom = false \} = \{\}\)/, "renderAll 默认复位（筛选变化走这里）");
  assert.match(MAP, /renderGraphCanvas\(\{ keepZoom \}\)/);
  assert.match(MAP, /renderAll\(\{ keepZoom: true \}\)/, "取数成功后的原地刷新保留缩放");
  assert.doesNotMatch(MAP, /renderGraphCanvas\(\);\s*zoom\.reset\(\)/, "不再无条件复位");
});

// ---------------- 7. 无障碍（front2-05 / 19、lang-11） ----------------
test("无障碍：图谱 / 轨迹 / 诊断这些大区域不再整块播报，只留一个一句话的状态区；两个对话框有可访问名称；抽屉能接住焦点；侧栏的 aria 走字典", () => {
  for (const id of ["graphCanvas", "timelineSection", "diagPanel"]) {
    const tag = HTML.match(new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`))[0];
    assert.doesNotMatch(tag, /aria-live/, `${id} 不再整块播报`);
  }
  const status = HTML.match(/<[a-z]+[^>]*\bid="pageStatus"[^>]*>/)[0];
  assert.match(status, /role="status"/); assert.match(status, /aria-live="polite"/); assert.match(status, /class="sr-only"/);
  assert.match(HTML, /<dialog id="reviewDialog"[^>]*aria-labelledby="reviewTitle"/);
  assert.match(HTML, /<dialog id="noteDialog"[^>]*aria-labelledby="noteDialogTitle"/);
  assert.match(HTML, /<aside id="nodeDrawer"[^>]*tabindex="-1"/, "抽屉本身可以接住焦点（内容重画时焦点不会掉到页面背后）");
  assert.match(HTML, /<aside class="side-column"[^>]*data-i18n-aria="map\.sideColumn"/, "侧栏的 aria 不再写死中文");
  assert.equal(STR.zh["map.sideColumn"], "复习与最近证据");
  assert.equal(STR.en["map.sideColumn"], "Review and recent evidence");
  // map.js：打开时焦点进抽屉、背后的内容不可达、关闭时还回触发它的节点；Esc 可关
  const open = MAP.slice(MAP.indexOf("function openDrawer("), MAP.indexOf("function closeDrawer("));
  assert.match(open, /drawer\.focus\(/, "打开时把焦点移进抽屉");
  assert.match(open, /setBackgroundInert\(true\)/, "抽屉打开时背后的内容不可达");
  const close = MAP.slice(MAP.indexOf("function closeDrawer("), MAP.indexOf("function drawerHead("));
  assert.match(close, /setBackgroundInert\(false\)/);
  assert.match(close, /restoreFocus\(/, "关闭时把焦点还回去");
  assert.match(MAP, /e\.key === "Escape" && drawerOpen\(\)/, "Esc 可关（原有行为）");
  // 状态区只在诊断收尾与轨迹加载完成时写一句结论
  assert.match(MAP, /function announce\(text\) \{ \$\("pageStatus"\)\.textContent = text; \}/);
  const diag = MAP.slice(MAP.indexOf("function renderDiag("), MAP.indexOf("function diagLoadingBody("));
  assert.match(diag, /announce\(/, "诊断有结论时播报一句");
  assert.doesNotMatch(MAP.slice(MAP.indexOf("function diagLoadingBody("), MAP.indexOf("// 失败态 \/ 空态")), /announce\(/, "等待中的秒数不播报");
  assert.match(MAP.slice(MAP.indexOf("async function ensureTimeline("), MAP.indexOf("// ---------------- 平板默认单学科列")), /announce\(/);
  setLang("en");
  for (const k of ["diag.doneAnnounce", "tl.loadedAnnounce", "tl.historyUnavailable"]) {
    assert.ok(STR.zh[k] && STR.en[k], `${k} 中英都给`);
    assert.equal(CJK.test(STR.en[k]), false, `${k} 英文不含中文`);
    assert.doesNotMatch(STR.zh[k] + STR.en[k], TECHY, `${k} 不含技术词`);
  }
  setLang("zh");
});

test("抽屉的遮罩不设为不可达：抽屉背后加 inert 时跳过 #overlay，「点外面关掉」这条路径还在", () => {
  const fn = MAP.match(/function setBackgroundInert\(on\) \{([\s\S]*?)\n\}/);
  assert.ok(fn, "setBackgroundInert 存在");
  assert.match(fn[1], /el\.id === "overlay"/, "遮罩不在 inert 之列（inert 的元素收不到点击，关抽屉的监听就不会触发）");
  assert.match(MAP, /overlay\.addEventListener\("click", closeDrawer\)/, "点遮罩关抽屉的监听还在");
});

test("诊断步骤行的耗时：不足 1 秒时说「不到 1 秒」，不写「共 0 秒」（中英；不加字典键，句架仍走 diag.stepsTotal）", () => {
  assert.equal(typeof p0ui.diagElapsedValue, "function", "p0-ui.js 导出 diagElapsedValue");
  for (const lang of ["zh", "en"]) {
    setLang(lang);
    const under = lang === "en" ? "under 1" : "不到 1";
    for (const ms of [0, 1, 420, 690, 999]) {
      assert.equal(p0ui.diagElapsedValue(ms), under, `${lang} ${ms}ms 不足 1 秒`);
      assert.doesNotMatch(t("diag.stepsTotal", p0ui.diagElapsedValue(ms)), /\b0\b/, `${lang} ${lang === "zh" ? "不写「共 0 秒」" : "no “0 s total”"}`);
    }
    assert.equal(t("diag.stepsTotal", p0ui.diagElapsedValue(420)), lang === "en" ? "under 1 s total" : "共 不到 1 秒");
    assert.equal(p0ui.diagElapsedValue(1000), 1, "满 1 秒起按整秒");
    assert.equal(p0ui.diagElapsedValue(6500), 7);
    assert.equal(p0ui.diagElapsedValue(64000), 64);
    if (lang === "en") assert.equal(CJK.test(t("diag.stepsTotal", p0ui.diagElapsedValue(300))), false, "英文界面不含中文");
  }
  setLang("zh");
  assert.match(MAP, /t\("diag\.stepsTotal", diagElapsedValue\(elapsedMs\)\)/, "步骤行用它算占位值");
});

// ---------------- 8. 学习轨迹：趋势取数失败（front2-20 的失败分支） ----------------
test("学习轨迹：趋势取数失败时说「暂时读不到」并给「重试」，不显示成「还没有记录」", () => {
  const ENSURE = MAP.slice(MAP.indexOf("async function ensureTimeline("), MAP.indexOf("// ---------------- 平板默认单学科列"));
  assert.doesNotMatch(ENSURE, /\.catch\(\(\) => \(\{ history: \[\] \}\)\)/, "失败不再伪装成「没有快照」");
  assert.match(ENSURE, /tl\.historyUnavailable/);
  for (const lang of ["zh", "en"]) {
    const s = STR[lang]["tl.historyUnavailable"];
    assert.ok(s, `缺 ${lang} 文案`);
    assert.doesNotMatch(s, TECHY);
    assert.match(s, lang === "zh" ? /读不到/ : /can.t be read/i);
    assert.match(s, lang === "zh" ? /重试/ : /[Rr]etry/);
  }
  assert.equal(CJK.test(STR.en["tl.historyUnavailable"]), false);
});

// ---------------- 9. 诊断窗口（learn-10） ----------------
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const copyVault = () => { const d = tmp("dynabook-polishmap-vault-"); for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true }); return d; };
const NOW = "2026-12-23T08:00:00Z";
const rm = (...dirs) => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } };

test("runDiagnose：窗口内为空但误解仍在 → 结果带上没解除的误解，照旧不调模型、不写账本", async () => {
  const dataDir = tmp("dynabook-polishmap-diag-"), vaultDir = copyVault();
  let calls = 0;
  const spy = async () => { calls++; return {}; };
  try {
    seedDemo({ dataDir, vaultDir, now: new Date(new Date(NOW).getTime() - 12 * 86400000) });
    const ledger = fs.readFileSync(path.join(dataDir, "learners", "local", "evidence.jsonl"), "utf8");
    const r = await runDiagnose({ dataDir, vaultDir, now: NOW, days: 7, callModel: spy });
    assert.equal(r.ok, true);
    assert.equal(r.empty, true, "窗口内确实没有记录，仍是空结果");
    assert.equal(r.reason, "noEvidence");
    assert.deepEqual(r.steps, ["collect"]);
    assert.equal(calls, 0, "不调模型（原有行为）");
    const mis = r.unresolvedMisconceptions;
    assert.ok(Array.isArray(mis) && mis.length >= 1, "结果里带上有误解的提示");
    const misTitles = new Set(loadVault(vaultDir).nodes.filter((n) => n.type === "misconception").map((n) => n.title));
    for (const m of mis) {
      assert.ok(misTitles.has(m.title), `是知识库里的误解节点：${m.title}`);
      assert.equal(typeof m.id, "string");
      assert.equal(typeof m.resolutionCount, "number");
    }
    assert.equal(fs.readFileSync(path.join(dataDir, "learners", "local", "evidence.jsonl"), "utf8"), ledger, "诊断不写账本");
    assert.equal(fs.existsSync(path.join(dataDir, "learners", "local", "assignments.json")), false, "诊断不落任务");
  } finally { rm(dataDir, vaultDir); }
});

test("runDiagnose：正常路径与「完全没有记录」的空结果形状不变（不改响应形状，两次回放逐字节一致）", async () => {
  const a = tmp("dynabook-polishmap-ok-"), av = copyVault(), b = tmp("dynabook-polishmap-none-"), bv = copyVault();
  try {
    seedDemo({ dataDir: a, vaultDir: av, now: new Date(NOW) });
    const first = await runDiagnose({ dataDir: a, vaultDir: av, lang: "zh", mock: true, now: new Date(NOW) });
    const second = await runDiagnose({ dataDir: a, vaultDir: av, lang: "zh", mock: true, now: new Date(NOW) });
    assert.deepEqual(Object.keys(first), ["ok", "empty", "windowDays", "counts", "promptVersion", "demo", "summary", "weakPoints", "misconceptions", "reviewSequence", "filtered", "dropped", "assignmentPack", "steps", "stepCount"], "正常路径不多不少这些字段");
    assert.equal(JSON.stringify(first), JSON.stringify(second), "两次回放逐字节一致");
    assert.equal("unresolvedMisconceptions" in first, false, "正常路径不带这个字段");
    // 一条证据都没有（也没有误解）：与改动前逐字节相同
    const none = await runDiagnose({ dataDir: b, vaultDir: bv, now: new Date(NOW), days: 7, callModel: async () => ({}) });
    assert.equal(JSON.stringify(none), '{"ok":true,"empty":true,"reason":"noEvidence","windowDays":7,"counts":{"recent":0,"confirmed":0,"suggested":0},"promptVersion":"diagnose-v1","demo":false,"steps":["collect"],"stepCount":1}');
  } finally { rm(a, av, b, bv); }
});

test("诊断空态文案：带误解时说先去「今日复习」处理它（中英成对，不写死别的天数）", () => {
  for (const lang of ["zh", "en"]) {
    const f = STR[lang]["diag.emptyWithMis"];
    assert.equal(typeof f, "function", `缺 ${lang} 的 diag.emptyWithMis`);
    const one = f(7, "Distance doubles, force halves", 0), many = f(30, "Distance doubles, force halves", 2);
    assert.match(one, /7/); assert.match(many, /30/);
    assert.match(one, /Distance doubles, force halves/);
    assert.match(one, lang === "zh" ? /今日复习/ : /Today.s review/);
    assert.match(many, lang === "zh" ? /3 个/ : /3/);
    if (lang === "en") { assert.equal(CJK.test(one) || CJK.test(many), false); }
    assert.doesNotMatch(one + many, TECHY);
  }
});

// ---------------- 浏览器级：隔离的 --mock 服务 + 无头 Edge（一个实例） ----------------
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

describe("浏览器级：地图页（隔离的 --mock 服务 + 无头 Edge，一个实例）", { skip: EDGE ? false : "没找到 Edge（可用环境变量 EDGE_PATH 指定），跳过浏览器级用例" }, () => {
  let server, edge, cdp, base;
  const dirs = [];
  const cleanupSync = () => { killEdge(edge); };
  before(async () => {
    const dataDir = tmp("dynabook-polishmap-data-"), vaultDir = copyVault();
    dirs.push(dataDir, vaultDir);
    // 演示数据种在 12 天前：误解仍在，但最近 7 天没有记录（learn-10 的情形）；再导入一条老师的任务与一条 AI 同桌的任务
    seedDemo({ dataDir, vaultDir, now: new Date(Date.now() - 12 * 86400000) });
    const concepts = loadVault(vaultDir).nodes.filter((n) => n.type === "concept").map((n) => n.id);
    const mk = (id, role, name, taskType, cid) => ({ id, title: `Task ${id}`, createdBy: { role, name }, conceptIds: [cid], taskType, prompt: "p", successCriteria: "", dueAt: null, status: "assigned" });
    importAssignmentPack({ schemaVersion: SCHEMA_ASSIGNMENT_PACK, assignments: [mk("t_teacher", "teacher", "Ms. Wang", "compare", concepts[0]), mk("t_deskmate", "system", "AI deskmate", "explain", concepts[1])] }, { dataDir, vaultDir });
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = await startServer(port, dataDir, vaultDir);
    const cdpPort = await freePort();
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polishmap-profile-"));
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
    // 刚结束的 Edge 还会占着临时 profile 里的文件一小会儿：删不掉就等一下再试，别把目录留在临时文件夹里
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
  const openMap = async (query = "") => {
    const url = `${base}/map.html${query}`;
    await cdp.send("Page.navigate", { url });
    for (let i = 0; i < 100; i++) {
      if (await ev((u) => location.href === u && document.readyState === "complete", url).catch(() => false)) break;
      await wait(100);
    }
    for (let i = 0; i < 100; i++) {
      if (await ev(() => document.querySelectorAll("#graphCanvas [data-node-id]").length > 0 && document.querySelectorAll("#reviewQueue .review-item").length > 0).catch(() => false)) return;
      await wait(100);
    }
    throw new Error("地图没有画出来");
  };
  const until = async (fn, what) => {
    for (let i = 0; i < 80; i++) {
      const v = await ev(fn).catch(() => null);
      if (v) return v;
      await wait(100);
    }
    throw new Error("等不到：" + what);
  };
  const key = async (k, code, vk) => {
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  };
  const readReview = () => ev(() => ({
    sub: document.getElementById("reviewSub").textContent,
    sideAria: document.querySelector(".side-column").getAttribute("aria-label"),
    items: [...document.querySelectorAll("#reviewQueue .review-item")].map((el) => ({
      title: el.querySelector(".review-title").textContent,
      kicker: el.querySelector(".review-kicker").textContent,
      reason: el.querySelector(".review-reason").textContent,
      action: el.querySelector(".review-actions .review-due").textContent,
      start: el.querySelector(".review-actions button").textContent,
    })),
  }));

  test("今日复习（中文）：AI 同桌的任务不再说成「老师布置」，理由行不再露出内部类型名", async () => {
    await openMap();
    const got = await readReview();
    const byTitle = Object.fromEntries(got.items.map((i) => [i.title, i]));
    const teacher = byTitle["Task t_teacher"], desk = byTitle["Task t_deskmate"];
    assert.ok(teacher && desk, "清单里有老师的任务与 AI 同桌的任务");
    assert.equal(teacher.kicker, "老师布置 · 分清易混的两个概念");
    assert.equal(teacher.action, STR.zh["review.backToTeacher"]);
    assert.equal(desk.kicker, "AI 同桌建议 · 用自己的话讲清楚", "AI 同桌生成的任务不再标成老师布置");
    assert.equal(desk.action, STR.zh["review.aboutMins"], "不用回传学习包给老师");
    assert.match(desk.reason, /^对应知识点：/);
    assert.match(got.sub, /老师布置 1 个，AI 同桌建议 1 个/);
    for (const it of got.items) assert.equal(RAW_TYPE.test(it.reason), false, `理由行不露出内部类型名：${it.reason}`);
    // 打开 AI 同桌那条的对话框：抬头、理由、提示标签都不再说老师
    await ev(() => { const el = [...document.querySelectorAll("#reviewQueue .review-item")].find((x) => x.querySelector(".review-title").textContent === "Task t_deskmate"); el.querySelector(".review-actions button").click(); });
    await until(() => document.getElementById("reviewDialog").open);
    const dlg = await ev(() => ({ kind: document.getElementById("reviewKind").textContent, reason: document.getElementById("reviewReason").textContent, label: document.querySelector("#reviewPromptBox .prompt-label").textContent, name: document.getElementById("reviewDialog").getAttribute("aria-labelledby") }));
    assert.equal(dlg.kind, "AI 同桌建议 · 用自己的话讲清楚");
    assert.equal(dlg.reason, STR.zh["review.deskmateReason"]);
    assert.equal(dlg.label, "布置的任务");
    assert.equal(dlg.name, "reviewTitle");
    await ev(() => document.getElementById("reviewCancel").click());
  });

  test("今日复习（英文）：条目的句架是英文，不残留服务端的中文；侧栏的 aria 也是英文", async () => {
    await openMap("?lang=en");
    const got = await readReview();
    assert.ok(got.items.length >= 3, "有任务也有系统建议");
    assert.equal(got.sideAria, "Review and recent evidence");
    for (const it of got.items) {
      assert.equal(CJK.test(it.kicker + it.action + it.start), false, `英文界面的抬头与按钮不含中文：${it.kicker} / ${it.action}`);
      assert.equal(SERVER_REASON.test(it.reason) || RAW_TYPE.test(it.reason), false, `理由行不残留中文句架与内部类型名：${it.reason}`);
    }
    assert.equal(CJK.test(got.sub), false, `小标题不含中文：${got.sub}`);
    assert.match(got.sub, /1 teacher assignment, 1 AI deskmate suggestion/);
    // 系统建议的理由整句英文（任务的「对应知识点」里只有知识库的节点名是中文，属已声明的边界）
    const rec = got.items.filter((it) => it.kicker === "System suggestion");
    assert.ok(rec.length >= 1, "有系统建议");
    for (const it of rec) assert.equal(CJK.test(it.reason), false, `系统建议的理由是英文：${it.reason}`);
  });

  test("缩放与焦点：放大后点节点、关抽屉、原地刷新都保留缩放；抽屉打开时焦点在抽屉里、背后的内容够不着，关了以后回到原节点", async () => {
    await openMap();
    const zoomed = await ev(() => { for (let i = 0; i < 3; i++) document.getElementById("btnZoomIn").click(); return document.querySelector("#graphCanvas svg").style.transform; });
    assert.notEqual(zoomed, "translate(0px, 0px) scale(1)", "确实放大了");
    const opener = await ev(() => {
      const g = document.querySelector('#graphCanvas [data-node-id][tabindex="0"]');
      g.focus();
      return { id: g.dataset.nodeId, focused: document.activeElement === g };
    });
    assert.equal(opener.focused, true, "节点能用键盘聚焦");
    await key("Enter", "Enter", 13);
    await until(() => !!document.querySelector("#nodeDrawer:not(.hidden) .drawer-head .icon-btn"), "抽屉内容");
    const open = await ev(() => ({
      inDrawer: document.getElementById("nodeDrawer").contains(document.activeElement),
      transform: document.querySelector("#graphCanvas svg").style.transform,
      bgFocused: (() => { const b = document.getElementById("btnSync"); b.focus(); return document.activeElement === b; })(),
    }));
    assert.equal(open.inDrawer, true, "打开后焦点在抽屉里");
    assert.equal(open.transform, zoomed, "点节点不复位缩放");
    assert.equal(open.bgFocused, false, "抽屉背后的按钮够不着");
    await key("Tab", "Tab", 9); await key("Tab", "Tab", 9);
    assert.equal(await ev(() => document.getElementById("nodeDrawer").contains(document.activeElement)), true, "按 Tab 不会跑到抽屉背后");
    await key("Escape", "Escape", 27);
    await until(() => document.getElementById("nodeDrawer").classList.contains("hidden"), "抽屉关闭");
    const closed = await ev(() => ({
      activeNode: document.activeElement?.dataset?.nodeId || null,
      transform: document.querySelector("#graphCanvas svg").style.transform,
    }));
    assert.equal(closed.transform, zoomed, "关抽屉不复位缩放");
    assert.equal(closed.activeNode, opener.id, "焦点回到触发它的节点");
    // 换筛选才复位；原地刷新（成功）保留
    await ev(() => document.querySelector('#subjectFilter [data-subject="chemistry"]').click());
    assert.equal(await ev(() => document.querySelector("#graphCanvas svg").style.transform), "translate(0px, 0px) scale(1)", "换学科筛选后复位");
    const zoomed2 = await ev(() => { document.getElementById("btnZoomIn").click(); return document.querySelector("#graphCanvas svg").style.transform; });
    await ev(() => document.getElementById("btnSync").click());
    await until(() => document.getElementById("toast").textContent === "已刷新。", "刷新成功的提示");
    assert.equal(await ev(() => document.querySelector("#graphCanvas svg").style.transform), zoomed2, "原地刷新保留缩放");
  });

  test("点遮罩关抽屉：抽屉打开后点遮罩能关掉，焦点回到触发它的节点", async () => {
    await openMap();
    const opener = await ev(() => {
      const g = document.querySelector('#graphCanvas [data-node-id][tabindex="0"]');
      g.focus();
      return g.dataset.nodeId;
    });
    await key("Enter", "Enter", 13);
    await until(() => !!document.querySelector("#nodeDrawer:not(.hidden) .drawer-head .icon-btn"), "抽屉内容");
    // 抽屉占右边一栏，遮罩盖着其余地方。必须用真实鼠标事件：合成的 click() 会照常触发监听，看不出 inert
    const pt = { x: 200, y: 450 };
    const hit = await ev((p) => { const el = document.elementFromPoint(p.x, p.y); return el ? `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}` : null; }, pt);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    await wait(300);
    const closed = await ev(() => ({
      hidden: document.getElementById("nodeDrawer").classList.contains("hidden"),
      activeNode: document.activeElement?.dataset?.nodeId || null,
      hit: (() => { const el = document.elementFromPoint(200, 450); return el ? `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}` : null; })(),
    }));
    assert.equal(closed.hidden, true, `点遮罩后抽屉没关（这个位置点到的是 ${hit}）`);
    assert.equal(hit, "div#overlay", "这个位置点到的就是遮罩");
    assert.equal(closed.activeNode, opener, "焦点回到触发它的节点");
    assert.notEqual(closed.hit, "div#overlay", "关掉后遮罩收起");
  });

  test("刷新失败：不提示「已刷新」，旧数据留在画面上，给一句带下一步的话", async () => {
    await openMap();
    const got = await ev(async () => {
      const nodesBefore = document.querySelectorAll("#graphCanvas [data-node-id]").length;
      const orig = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const u = typeof input === "string" ? input : input.url;
        return u.includes("/api/graph") ? Promise.reject(new TypeError("Failed to fetch")) : orig(input, init);
      };
      document.getElementById("btnSync").click();
      await new Promise((r) => setTimeout(r, 1500));
      window.fetch = orig;
      return { toast: document.getElementById("toast").textContent, nodes: document.querySelectorAll("#graphCanvas [data-node-id]").length, nodesBefore };
    });
    assert.notEqual(got.toast, "已刷新。", "失败时不再提示成功");
    assert.match(got.toast, /^没能刷新/);
    assert.match(got.toast, /启动Dynabook\.bat/, "带着下一步");
    assert.equal(got.nodes, got.nodesBefore, "旧数据留在画面上");
  });

  test("诊断：最近 7 天没有记录但误解仍在时，提示先去处理那个误解，而不是只说「还没有留下学习记录」", async () => {
    await openMap();
    await ev(() => document.getElementById("btnDiagnose").click());
    const text = await until(() => document.querySelector("#diagPanel .diag-state-text")?.textContent, "诊断结果");
    assert.match(text, /误解/, "说到了仍在的误解");
    assert.match(text, /今日复习/, "给了下一步");
    assert.match(text, /最近 7 天/, "窗口如实说是 7 天");
    assert.doesNotMatch(text, /连不上/);
  });

  test("学习轨迹：趋势取数失败时说「暂时读不到」并给「重试」，不显示成「还没有记录」", async () => {
    await openMap();
    await ev(() => {
      const orig = window.fetch.bind(window);
      window.__polishMapFetch = orig;
      window.fetch = (input, init) => {
        const u = typeof input === "string" ? input : input.url;
        return u.includes("/api/mastery/history") ? Promise.resolve(new Response(JSON.stringify({ error: "boom" }), { status: 500, headers: { "Content-Type": "application/json" } })) : orig(input, init);
      };
      document.querySelector('#viewSwitch [data-view="timeline"]').click();
    });
    // 这段在页面里跑（until 会自己把它传过去）
    const read = () => {
      const trend = document.querySelector("#timelineSection .tl-trend");
      return trend ? {
        trend: trend.textContent,
        retry: !!trend.querySelector("button"),
        empty: trend.querySelector(".empty")?.textContent || null,
        live: document.getElementById("timelineSection").getAttribute("aria-live"),
        status: document.getElementById("pageStatus")?.textContent ?? null,
      } : null;
    };
    let got;
    try { got = await until(read, "轨迹区"); }
    catch (err) {
      err.message += "｜轨迹区当时的内容：" + (await ev(() => document.getElementById("timelineSection").textContent.slice(0, 300)));
      throw err;
    } finally { await ev(() => { window.fetch = window.__polishMapFetch; }); }
    assert.match(got.trend, /读不到/, "说明趋势暂时读不到");
    assert.equal(got.retry, true, "带「重试」");
    assert.doesNotMatch(got.trend, /先完成一次引导课或复习，这里会出现你的学习轨迹/, "不显示成「还没有记录」");
    assert.equal(got.live, null, "轨迹区不再整块播报");
    assert.equal(got.status, STR.zh["tl.historyUnavailable"], "状态区播报一句结论");
  });

  // 放在最后：它往测试数据里补一条「现在」的复习记录（诊断才有最近 7 天的证据），会改变后面用例看到的数据
  test("诊断卡步骤行的耗时（演示回放，一瞬间就完）：写「不到 1 秒」，不写「共 0 秒」（中英）", async () => {
    const concept = (await (await fetch(`${base}/api/graph`)).json()).nodes.find((n) => n.type === "concept").id;
    const submitted = await (await fetch(`${base}/api/review/submit`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nodeId: concept, assignmentId: null, prompt: "p", response: `补一条现在的复习记录 ${Date.now()}`, selfRating: "getting_there" }),
    })).json();
    assert.equal(submitted.ok, true, "补了一条现在的复习记录");
    await openMap();
    await ev(() => document.getElementById("btnDiagnose").click());
    const zh = await until(() => document.querySelector("#diagPanel .diag-step-ms")?.textContent ?? null, "步骤行");
    assert.equal(zh, "共 不到 1 秒");
    await openMap("?lang=en");
    await ev(() => document.getElementById("btnDiagnose").click());
    const en = await until(() => document.querySelector("#diagPanel .diag-step-ms")?.textContent ?? null, "步骤行（英文）");
    assert.equal(en, "under 1 s total");
  });
});
