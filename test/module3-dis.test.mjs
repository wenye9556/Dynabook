// M4 · Module 3 的 DIS 层：声明式 schema 校验、14 条 lint、确定性干跑、三模板内置库、在线失败回落静态实例。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  DIS_VERSION, DIS_TEMPLATES, DIS_PRESETS, validateDis, lintDis, dryRunDis, classifyLocal,
  parseGate, gateOpen, copyUnits,
} from "../public/interact-schema.js";
import { library, pickActivity, ACTIVITY_META } from "../public/interact-library.js";
import { resolveActivity, checkActivity, activityPrompt, extractActivityJson } from "../lib/interact-activity.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const clone = (x) => structuredClone(x);
const T1 = library.find((a) => a.template === "predict-gate-sim" && a.language === "zh");
const T3 = library.find((a) => a.template === "source-card" && a.language === "zh");
const T10 = library.find((a) => a.template === "error-diagnosis" && a.language === "zh");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer(); srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

test("M4/M5 DIS 内置库：八模板 × 中英各一份，全部通过结构 / lint / 干跑，静态降级与来源齐备", () => {
  assert.deepEqual(DIS_TEMPLATES, ["predict-gate-sim", "source-card", "error-diagnosis", "vary-one", "timeline", "question-role", "construct-diagram", "paired-comparison"]);
  assert.equal(library.length, 16);
  assert.deepEqual([...new Set(library.map((a) => a.template))].sort(), [...DIS_TEMPLATES].sort());
  for (const template of DIS_TEMPLATES) {
    for (const lang of ["zh", "en"]) {
      const a = library.find((x) => x.template === template && x.language === lang);
      assert.ok(a, `${template} ${lang}`);
      assert.equal(a.spec, DIS_VERSION);
      assert.equal(a.reveal.gate, "after-ink", "门控固定");
      const hasRef = Boolean(a.fallback.static.artRef && DIS_PRESETS.has(a.fallback.static.artRef));
      const hasArt = Array.isArray(a.fallback.static.art) && a.fallback.static.art.length > 0;
      assert.ok(hasRef || hasArt, "静态降级指向预置图或手绘指令");
      assert.ok(a.fallback.static.caption && a.fallback.static.question);
      assert.ok(a.expect.branches.length >= 2, "至少两条分支");
      assert.ok(a.anim.eink === "static", "墨水屏静态");
      assert.deepEqual(validateDis(a), [], `${template} ${lang} 结构`);
      assert.deepEqual(lintDis(a), [], `${template} ${lang} lint`);
      const dry = dryRunDis(a);
      assert.equal(dry.ok, true, `${template} ${lang} 干跑：${dry.checks.filter((c) => !c.ok).map((c) => c.name + ":" + c.detail).join("; ")}`);
      // 每条分支的本地关键词 / 正则样例都能把自己分到该路
      for (const b of a.expect.branches) {
        const sample = b.match.local.keywords?.[0] || b.label;
        assert.deepEqual(classifyLocal(a, { text: sample }), { kind: "expect", id: b.id }, `${template} ${lang} ${b.id}`);
      }
      assert.deepEqual(classifyLocal(a, { text: "……" }), { kind: "unread", id: "unread" });
      assert.ok(copyUnits(a.elicit.prompt) <= 60 && a.expect.unread.respond);
    }
  }
  assert.ok(T3.audit.sourceRef && T3.audit.sourceRef.includes("内容审计"), "历史课带来源定位");
  assert.match(T10.reveal.params.note, /向心|圆心|引力/);
  assert.ok(!/T\d/.test(ACTIVITY_META["predict-gate-sim"].zh) && !/T\d/.test(ACTIVITY_META["predict-gate-sim"].en), "模板标签去掉内部 T 编号（2026-12-30 用户要求）");
  assert.equal(pickActivity("history", "en").template, "source-card");
  assert.equal(pickActivity("physics", "zh").template, "predict-gate-sim");
  assert.equal(pickActivity("chemistry", "zh").template, "error-diagnosis");
  assert.equal(pickActivity("unknown", "zh").template, "error-diagnosis");
  assert.equal(pickActivity("physics", "zh", "vary-one").template, "vary-one", "传模板按模板取");
  assert.equal(pickActivity("history", "en", "timeline").language, "en");
  assert.equal(pickActivity("physics", "zh", "no-such-template").template, "predict-gate-sim", "未知模板回默认");
  for (const t of DIS_TEMPLATES) assert.ok(ACTIVITY_META[t]?.zh && ACTIVITY_META[t]?.en, "每个模板都有中英标签");
});

test("M5 DIS 新模板校验：五类新模板的揭示参数与降级手绘指令都受结构校验", () => {
  const by = (t) => library.find((a) => a.template === t && a.language === "zh");
  const errs = (v, rule) => validateDis(v).some((e) => !rule || e.rule === rule);
  const tl = by("timeline"), tb = by("paired-comparison"), cd = by("construct-diagram"), vo = by("vary-one"), t10 = by("error-diagnosis");
  assert.deepEqual(validateDis(clone(tl)), []);
  { const v = clone(tl); v.reveal.params.events = [{ year: 43, label: "x" }]; assert.ok(errs(v, "range"), "timeline 至少两个事件"); }
  { const v = clone(tl); v.reveal.params.events[0].year = 9999; assert.ok(errs(v, "type"), "年份越域"); }
  { const v = clone(tl); v.fallback.static.art = [{ op: "script" }]; assert.ok(errs(v, "enum"), "降级手绘指令也只用钢笔词表"); }
  { const v = clone(tl); v.fallback.static.art = [{ op: "line", x: 5000, y: 1, u: 2, v: 3 }]; assert.ok(errs(v, "range"), "降级手绘坐标越域"); }
  { const v = clone(tb); v.reveal.params.rows = []; assert.ok(errs(v, "range"), "table 至少一行"); }
  { const v = clone(tb); v.reveal.params.rows[0][0] = "长".repeat(30); assert.ok(errs(v, "type"), "单元格过长"); }
  { const v = clone(cd); v.reveal.params = { front: "x" }; assert.ok(errs(v, "type"), "cards 缺 back"); }
  { const v = clone(vo); v.reveal.params.surface = 2; assert.ok(lintDis(v).some((e) => e.rule === "domain"), "sim 参数越域仍被 lint 拦"); }
  { const v = clone(t10); delete v.reveal.params.fix; assert.ok(errs(v, "required"), "annotate 字段缺失"); }
  for (const a of library.filter((x) => x.language === "zh" && ["vary-one", "timeline", "question-role", "construct-diagram", "paired-comparison"].includes(x.template))) {
    assert.equal(dryRunDis(a).ok, true, a.template + " 干跑");
  }
});

test("M4 DIS 结构校验：未知字段、越界、缺必填、颜色字面值、越权字段、历史来源、体量都拦", () => {
  const errs = (v, rule) => validateDis(v).some((e) => !rule || e.rule === rule);
  assert.ok(errs({ ...clone(T1), extra: 1 }, "unknown"));
  assert.ok(errs({ ...clone(T1), spec: "dyna.interactive/9" }, "enum"));
  assert.ok(errs({ ...clone(T1), template: "mini-game" }, "enum"));
  assert.ok(errs({ ...clone(T1), subject: "music" }, "enum"));
  assert.ok(errs({ ...clone(T1), language: "fr" }, "enum"));
  { const v = clone(T1); v.elicit.prompt = "字".repeat(70); assert.ok(errs(v, "length"), "prompt 超长"); }
  { const v = clone(T1); v.elicit.inputs[0].box = { x: 900, y: 90, w: 200, h: 100 }; assert.ok(errs(v, "range"), "输入框越出纸面"); }
  { const v = clone(T1); v.elicit.inputs[0].minPoints = 0; assert.ok(errs(v, "range")); }
  { const v = clone(T1); v.expect.branches = v.expect.branches.slice(0, 1); assert.ok(errs(v, "min"), "至少两条分支"); }
  { const v = clone(T1); v.expect.unread = undefined; assert.ok(errs(v, "required")); }
  { const v = clone(T1); v.reveal.gate = "always"; assert.ok(errs(v, "enum"), "门控必须 after-ink"); }
  { const v = clone(T1); v.reveal.gateRule = "ghost.minPoints>=1"; assert.ok(errs(v, "ref"), "gateRule 引用不存在的输入"); }
  { const v = clone(T1); v.reveal.gateRule = "path.minPoints>=1; process.exit()"; assert.ok(errs(v, "syntax"), "gateRule 只许比较"); }
  { const v = clone(T1); v.reveal.controls = [1, 2, 3].map((i) => ({ kind: "slider", key: "k" + i, range: [0, 1], step: 0.1, label: "x" })); assert.ok(errs(v, "max"), "滑杆最多 2 个"); }
  { const v = clone(T1); delete v.branches[0].respond; assert.ok(errs(v, "length")); }
  { const v = clone(T1); v.branches = v.branches.filter((b) => b.when !== "expect:orbit"); assert.ok(errs(v, "cover"), "分支必须覆盖全部 expect id"); }
  { const v = clone(T1); v.fallback = {}; assert.ok(errs(v, "required")); }
  { const v = clone(T1); v.inkRefs = v.inkRefs.filter((r) => r.input !== "reason"); assert.ok(errs(v, "cover"), "每个输入都要被 inkRefs 使用"); }
  { const v = clone(T1); v.fallback.static.caption = "#ff0000 红色"; assert.ok(errs(v, "style"), "不得写颜色字面值"); }
  { const v = clone(T1); v.mastery = 0.8; assert.ok(errs(v, "scope"), "不得出现掌握度字段"); }
  { const v = clone(T3); delete v.audit.sourceRef; assert.ok(errs(v, "required"), "历史课要来源定位"); }
  { const v = clone(T1); v.audit.limits = "长".repeat(9000); assert.ok(errs(v, "size"), "字符串总长上限"); }
  { const v = clone(T1); v.art = [{ op: "script", code: "alert(1)" }]; assert.ok(errs(v, "enum"), "art 只用钢笔词表"); }
  assert.deepEqual(validateDis(clone(T1)), []);
});

test("M4 DIS lint 14 条：禁用词、引用学生、文案总量、门控、降级、历史来源、体量", () => {
  const rules = (v) => lintDis(v).map((e) => e.rule);
  { const v = clone(T1); v.branches[0].respond = "你真棒！你写的「{input:reason}」对了。"; assert.ok(rules(v).includes("banned"), "评价学生的词被 lint 拦下"); }
  { const v = clone(T1); v.branches[0].respond = "猜它会掉回来。把速度加大试试看。"; assert.ok(rules(v).includes("cite"), "回应必须引用学生"); }
  { const v = clone(T1); v.branches[0].respond = "你写的「{input:reason}」" + "字".repeat(90); assert.ok(rules(v).includes("length"), "respond 超 80 字"); }
  { const v = clone(T1); v.branches.forEach((b) => { b.respond = "你写的「{input:reason}」" + "长".repeat(40); }); assert.ok(rules(v).includes("copy"), "可见文案合计超 200 字"); }
  { const v = clone(T1); v.reveal.gate = "always"; assert.ok(rules(v).includes("gate")); }
  { const v = clone(T1); v.expect.branches = v.expect.branches.slice(0, 1); assert.ok(rules(v).includes("branches")); }
  { const v = clone(T1); v.fallback.static = { caption: "x", question: "y", artRef: "preset://unknown" }; assert.ok(rules(v).includes("fallback")); }
  { const v = clone(T3); delete v.audit.sourceRef; assert.ok(rules(v).includes("history")); }
  { const v = clone(T1); v.reveal.params.surface = 3; assert.ok(rules(v).includes("domain"), "模拟参数越域"); }
  { const v = clone(T1); v.language = "zh"; v.elicit.prompt = "Throw a satellite and sketch the path."; assert.ok(rules(v).includes("bilingual"), "中文实例不能拿英文题面充数"); }
  { const v = clone(T1); v.reveal.params.mastery = 1; assert.ok(rules(v).includes("scope"), "越权字段"); }
  assert.deepEqual(lintDis(clone(T1)), []);
});

test("M4 DIS 干跑：门控挡住揭示、写够才打开、关键词分路不串、坏门控/串路判失败", () => {
  const terms = parseGate(T1.reveal.gateRule);
  assert.deepEqual(terms, [{ id: "path", field: "minPoints", op: ">=", n: 12 }, { id: "reason", field: "chars", op: ">=", n: 4 }]);
  assert.equal(gateOpen(T1, { path: { minPoints: 0 }, reason: { chars: 0 } }), false, "未写：关");
  assert.equal(gateOpen(T1, { path: { minPoints: 12 }, reason: { chars: 3 } }), false, "只写了一半：关");
  assert.equal(gateOpen(T1, { path: { minPoints: 12 }, reason: { chars: 4 } }), true, "写够：开");
  assert.equal(parseGate("anything"), null, "不认识的规则解析为空");
  const dry = dryRunDis(T1);
  assert.equal(dry.ok, true);
  assert.ok(dry.checks.some((c) => c.name === "gate-closed-before-ink" && c.ok));
  assert.ok(dry.checks.some((c) => c.name === "gate-open-after-ink" && c.ok));
  { const v = clone(T1); v.reveal.gateRule = "path.minPoints>=999 && reason.chars>=4"; const d = dryRunDis(v); assert.equal(d.ok, false, "门槛高于输入上限时干跑应失败"); assert.ok(d.checks.some((c) => c.name === "gate-open-after-ink" && !c.ok)); }
  { const v = clone(T1); v.expect.branches[1].match.local.keywords = ["落", "圈", "圆"]; const d = dryRunDis(v); assert.equal(d.ok, false, "关键词串路时干跑应失败"); assert.ok(d.checks.some((c) => c.name === "local-orbit" && !c.ok)); }
  { const v = clone(T1); v.branches = v.branches.filter((b) => b.when !== "expect:escape"); const d = dryRunDis(v); assert.equal(d.ok, false); }
  assert.equal(classifyLocal(T1, { text: "没力就不动，要推着" }).kind, "misconception", "迷思优先于普通分支");
  assert.equal(classifyLocal(T1, { text: "会绕起来" }).id, "orbit");
});

test("M4 在线生成失败回落静态实例：没网 / Key 错 / 超时 / 读不出 / 不合规 / lint / 干跑，全部有得用", async () => {
  const base = await resolveActivity({ subject: "physics", lang: "zh" });
  assert.equal(base.source, "library"); assert.equal(base.fallback, true); assert.equal(base.reason, "offline");
  const thrown = (code) => async () => { const e = new Error("x"); if (code) e.code = code; throw e; };
  assert.equal((await resolveActivity({ subject: "physics", lang: "zh", generate: thrown() })).reason, "key");
  assert.equal((await resolveActivity({ subject: "physics", lang: "zh", generate: thrown("timeout") })).reason, "timeout");
  assert.equal((await resolveActivity({ subject: "physics", lang: "zh", generate: async () => "not json at all" })).reason, "unreadable");
  const wrong = clone(T3); wrong.subject = "history"; wrong.language = "zh";
  assert.equal((await resolveActivity({ subject: "physics", lang: "zh", generate: async () => JSON.stringify(wrong) })).reason, "invalid", "学科不一致");
  { const v = clone(T1); v.branches[0].respond = "你真棒，你写的「{input:reason}」对了。"; assert.equal((await resolveActivity({ subject: "physics", lang: "zh", generate: async () => JSON.stringify(v) })).reason, "lint"); }
  { const v = clone(T1); v.reveal.gateRule = "path.minPoints>=999 && reason.chars>=4"; assert.equal((await resolveActivity({ subject: "physics", lang: "zh", generate: async () => JSON.stringify(v) })).reason, "dryrun"); }
  const good = await resolveActivity({ subject: "physics", lang: "zh", generate: async (system) => { assert.match(system, /dyna\.interactive\/0/); return "```json\n" + JSON.stringify(T1) + "\n```"; } });
  assert.equal(good.source, "generated"); assert.equal(good.fallback, false); assert.equal(good.activity.template, "predict-gate-sim");
  const wrongTpl = await resolveActivity({ subject: "chemistry", lang: "zh", template: "paired-comparison", generate: async (system) => { assert.match(system, /paired-comparison/); return JSON.stringify(T1); } });
  assert.equal(wrongTpl.reason, "invalid", "生成模板与所选模板不一致时回落内置实例");
  const think = extractActivityJson("<think>先想想</think>\n" + JSON.stringify(T3));
  assert.equal(think.template, "source-card");
  assert.match(activityPrompt("history", "en"), /source-card/);
  assert.equal(checkActivity("garbage", "history", "zh").ok, false);
});

test("M4 路由：/api/ai/lesson-activity 离线直接给内置静态实例（200），坏请求 400，不写证据账本", async () => {
  const dataDir = tmp("dynabook-dis-api-");
  const vaultDir = path.join(dataDir, "vault");
  fs.cpSync(path.join(ROOT, "vault", "concepts"), path.join(vaultDir, "concepts"), { recursive: true });
  fs.cpSync(path.join(ROOT, "vault", "_meta"), path.join(vaultDir, "_meta"), { recursive: true });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server.mjs", "--mock"], { cwd: ROOT, env: { ...process.env, PORT: String(port), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir, DYNA_LESSON_BATCH: "", DYNA_LESSON_COST: "", DYNA_LESSON_DAY: "", DYNA_LESSON_TOTAL: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1000) })).ok; } catch {} if (!up) await wait(150); }
    assert.ok(up, "临时服务就绪：" + out.slice(0, 200));
    const post = (body) => fetch(base + "/api/ai/lesson-activity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    let r = await post({ v: 1, subject: "history", lang: "zh", beat: "H6", question: "如果老兵不再依赖将领呢？" });
    assert.equal(r.status, 200);
    let data = await r.json();
    assert.equal(data.source, "library"); assert.equal(data.fallback, true); assert.equal(data.reason, "offline");
    assert.equal(data.activity.template, "source-card");
    assert.equal(validateDis(data.activity).length, 0);
    r = await post({ v: 1, subject: "physics", lang: "en" });
    data = await r.json();
    assert.equal(data.activity.language, "en"); assert.equal(data.activity.template, "predict-gate-sim");
    r = await post({ v: 1, subject: "chemistry", lang: "zh", template: "paired-comparison" });
    data = await r.json();
    assert.equal(data.activity.template, "paired-comparison");
    assert.equal(validateDis(data.activity).length, 0);
    for (const bad of [{}, { v: 2, subject: "physics", lang: "zh" }, { v: 1, subject: "music", lang: "zh" }, { v: 1, subject: "physics", lang: "fr" }, { v: 1, subject: "physics", lang: "zh", template: "mini-game" }]) assert.equal((await post(bad)).status, 400);
    assert.equal(fs.existsSync(path.join(dataDir, "learners", "local", "evidence.jsonl")), false, "不写证据账本");
    assert.equal(fs.existsSync(path.join(dataDir, "learners", "local", "interaction.jsonl")), false, "也不写交互日志");
  } finally {
    try { child.kill(); } catch {}
    await wait(250);
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
