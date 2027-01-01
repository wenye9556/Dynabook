// M3 · 三科同引擎：作者化脚本（纯 JSON 数据）+ 最小引擎（读义 / 分路 / 校验 / 提示）+ 三科共用读义级联与回合契约。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { specs } from "../public/course-specs.js";
import { cards } from "../public/lesson-cards.js";
import { engineFor } from "../public/course-engine.js";
import { createLesson, lessonSave } from "../lib/lesson-store.mjs";
import { validateTurn, validateAnswer, lessonPrompt } from "../lib/lesson-reader.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const SUBJECTS = ["history", "chemistry", "gravity"];
const specOf = (subject) => ({ subject, scriptVersion: "r3" });
const engineOf = (subject) => engineFor(specOf(subject));
let seq = 0;
const makeId = () => "id" + String(++seq).padStart(6, "0");

// 每拍两种独立的改写（不是界面上的选项标签）；中文在前、英文在后，必须分到同一条路。
const pairs = {
  H1: ["马上复兴", "另一位将领", "The Senate will rule", "A general takes over"],
  H2: ["谁能表决？", "谁赢了亚克兴海战？", "Who can vote?", "Who won at Actium?"],
  H3: ["土地牵动生计", "暴力威胁协商", "Land rights matter", "Violence matters"],
  H4: ["元老院还在", "前31年胜利", "Senate survived", "Victory at Actium"],
  H5: ["唯一的结局", "可能是原因", "The only outcome", "It might change"],
  H6: ["我同意", "更早", "I agree", "earlier"],
  C1: ["油轻才不溶", "搅匀就溶", "Oil floats", "Stir it"],
  C2: ["油消失了", "油会重新分层", "It vanished", "The layers return"],
  C3: ["液体沉底", "界面不变", "It sinks", "The boundary stays"],
  C4: ["盐不见了", "有带电粒子", "Salt is gone", "There are particles"],
  C5: ["外观就够了", "要看分子", "It looks clear", "Check the molecules"],
  C6: ["clear", "particles", "it looks clear", "molecules"],
  P1: ["竖直落下", "路越来越弯", "Straight down", "It bends"],
  P2: ["没有引力才绕", "引力改变方向", "No gravity", "Gravity still acts"],
  P3: ["速度是切线方向", "引力向地心", "Velocity is tangent", "The force is inward"],
  P4: ["出屏就是逃逸", "飞得快就没有引力", "It left the frame", "No gravity"],
  P5: ["不受引力", "一起下落", "No gravity", "They fall together"],
  P6: ["same fall", "different", "both fall", "stays up"],
};
const beatIds = (subject) => specs[subject].beats.map((b) => b.id);

function mark(slot, n = 60) {
  return { id: "m" + (++seq), t: "stroke", who: "user", kind: "ink", created: 1, w: 5, slot, pts: [[100, 100, 0.5], [100 + n, 100, 0.5]] };
}
function launchMark() {
  return { id: "m" + (++seq), t: "stroke", who: "user", kind: "ink", created: 1, w: 5, slot: "launch", pts: [[475, 176, 0.5], [677, 176, 0.5]] };
}
function predictMark() {
  return { id: "m" + (++seq), t: "stroke", who: "user", kind: "ink", created: 1, w: 5, slot: "predict", pts: [[475, 300, 0.5], [520, 360, 0.5]] };
}
// 把第 i 页推到指定步骤（含学生笔迹与读回）；默认走 a 路。
function pageAt(subject, i, step, route = "a", quote) {
  const e = engineOf(subject);
  const pages = e.freshPages(makeId);
  const p = pages[i];
  if (p.step === "launch") {
    p.items.push(launchMark());
    p.step = "predict";
    p.items.push(predictMark());
    p.words.predict = "先猜";
    p.step = "reason";
  }
  if (step === "launch" || step === "predict") return { e, pages, p };
  p.step = "reason";
  const q = quote ?? pairs[p.beat][route === "a" ? 0 : 1];
  p.items.push(mark("reason"));
  p.words.reason = q;
  if (step === "reason") return { e, pages, p };
  p.reading = e.reading(p, q, "local", route);
  p.step = "test";
  if (step === "test") return { e, pages, p };
  p.items.push(mark("test"));
  p.words.test = "我标了一处";
  p.step = "explain";
  if (step === "explain") return { e, pages, p };
  p.items.push(mark("explain"));
  p.words.explain = "我补充了条件";
  p.step = "done";
  return { e, pages, p };
}

test("M3 脚本数据：三科各六拍、纯 JSON、双语成对、单问单任务、两层提示不泄结论", () => {
  assert.deepEqual(Object.keys(specs).sort(), [...SUBJECTS].sort());
  assert.equal(JSON.stringify(specs), JSON.stringify(JSON.parse(JSON.stringify(specs))), "脚本数据可无损 JSON 往返（没有函数 / 正则对象）");
  const banned = /真棒|聪明|笨蛋|太差|掌握|未掌握|分数|等级|满分|不及格|great job|smart|stupid|mastered|score|grade/i;
  for (const subject of SUBJECTS) {
    const spec = specs[subject];
    assert.equal(spec.v, 3); assert.equal(spec.subject, subject); assert.equal(spec.scriptVersion, "r3");
    const ids = beatIds(subject);
    assert.equal(ids.length, 6, subject + "：六拍");
    assert.equal(new Set(ids).size, 6, subject + "：拍号不重复");
    for (const lang of ["zh", "en"]) assert.ok(spec.title[lang] && spec.done[lang], subject + " 标题与收笔句 " + lang);
    for (const beat of spec.beats) {
      assert.equal(typeof beat.id, "string");
      for (const lang of ["zh", "en"]) {
        assert.ok(beat.title[lang].trim() && beat.ask[lang].trim() && beat.reflect[lang].trim(), beat.id + " 题面 " + lang);
        assert.equal(beat.hints.length, 2, beat.id + "：两层提示");
        for (const h of beat.hints) assert.ok(h[lang].trim(), beat.id + " 提示 " + lang);
        for (const k of ["a", "b"]) {
          const r = beat.routes[k];
          assert.equal(typeof r.pattern, "string", beat.id + " " + k + "：正则写成字符串");
          assert.doesNotThrow(() => new RegExp(r.pattern, "i"), beat.id + " " + k + "：正则可编译");
          assert.ok(r.name[lang] && r.evidence[lang] && r.task[lang], beat.id + " 路线 " + k + " " + lang);
        }
      }
      assert.ok((beat.ask.zh.match(/[。！？!?]/g) || []).length <= 3, beat.id + "：题面只有一两句");
      assert.ok((beat.ask.zh.match(/[？?]/g) || []).length <= 1, beat.id + "：一次只问一个问题");
      for (const k of ["a", "b"]) {
        const terms = (beat.routes[k].task.zh.match(/[。！？]/g) || []).length;
        if (["H1", "H2", "H3", "H4", "H5", "C1", "C2", "C3", "C4", "C5"].includes(beat.id)) assert.ok(terms >= 1 && terms <= 2, beat.id + " " + k + "：旧审定任务的句数（H4a 含两个问句）");
        else assert.equal(terms, 1, beat.id + " " + k + "：一个动笔任务一句话");
        const en = beat.routes[k].task.en.match(/[.!?]/g) || [];
        assert.ok(en.length >= 1 && en.length <= 2, beat.id + " " + k + "：英文任务不超过两句");
        for (const h of beat.hints) {
          assert.notEqual(h.zh, beat.routes[k].task.zh, beat.id + "：提示不是把任务再说一遍");
          assert.notEqual(h.zh, beat.routes[k].evidence.zh, beat.id + "：提示不直接给证据结论");
        }
      }
      assert.notEqual(beat.routes.a.task.zh, beat.routes.b.task.zh, beat.id + "：两条路任务不同");
      assert.notEqual(beat.routes.a.evidence.zh, beat.routes.b.evidence.zh, beat.id + "：两条路证据不同");
      assert.notEqual(beat.hints[0].zh, beat.hints[1].zh, beat.id + "：第二层比第一层更进一步");
      assert.ok(beat.hints[1].zh.length >= beat.hints[0].zh.length, beat.id + "：第二层更具体");
      const texts = [beat.title, beat.ask, beat.reflect, ...beat.hints, ...["a", "b"].flatMap((k) => [beat.routes[k].name, beat.routes[k].evidence, beat.routes[k].task])];
      for (const pair of texts) for (const lang of ["zh", "en"]) assert.doesNotMatch(pair[lang], banned, beat.id + " 出现评价人 / 打分 / 掌握标签：" + pair[lang]);
    }
    assert.equal(spec.beats.filter((b) => b.gate === "launch").length, subject === "gravity" ? 1 : 0, subject + "：只有物理有发射门控拍");
    if (subject === "gravity") {
      const p1 = spec.beats[0];
      assert.equal(p1.id, "P1"); assert.equal(p1.gate, "launch");
      assert.ok(p1.prompts.launch.zh && p1.prompts.predict.en);
    }
    if (subject === "history") assert.equal(spec.beats.find((b) => b.id === "H2")?.allowQuestion, true, "H2 允许提问式读义");
    else assert.equal(spec.beats.some((b) => b.allowQuestion), false, subject + "：只有 H2 允许提问式读义");
  }
});

test("M3 脚本数据：前五拍与 r2 审定卡片逐字段一致（内容不漂移）", () => {
  for (const subject of SUBJECTS) {
    for (const beat of specs[subject].beats.slice(0, 5)) {
      const c = cards[beat.id];
      assert.ok(c, beat.id);
      for (const f of ["title", "ask", "reflect"]) assert.deepEqual(beat[f], c[f], beat.id + " " + f);
      for (const k of ["a", "b"]) {
        const r = beat.routes[k], cr = c.routes[k];
        assert.equal(r.pattern, cr.pattern.source, beat.id + " " + k + " pattern");
        assert.equal(new RegExp(r.pattern, "i").flags, cr.pattern.flags, beat.id + " " + k + " flags");
        for (const f of ["name", "evidence", "task"]) assert.deepEqual(r[f], cr[f], beat.id + " " + k + " " + f);
      }
      if (c.hints) assert.deepEqual(beat.hints, c.hints, beat.id + " hints");
    }
  }
  // 第六拍是新写的内容：三科各有一拍，且图形用描述符声明
  for (const [subject, id] of [["history", "H6"], ["chemistry", "C6"], ["gravity", "P6"]]) {
    const b = specs[subject].beats.at(-1);
    assert.equal(b.id, id, subject + "：第六拍");
    assert.ok(["timeline", "cups", "boxes", "orbit"].includes(b.art.kind), id + " 图形描述符");
    assert.equal(b.hints.length, 2);
    for (const k of ["a", "b"]) if (b.routes[k].art) assert.ok(["timeline", "cups", "boxes", "orbit"].includes(b.routes[k].art.kind), id + " " + k + " 路线图");
  }
  assert.match(specs.history.beats.at(-1).routes.a.evidence.zh, /前 43 年.*前 27 年/);
  assert.match(specs.chemistry.beats.at(-1).routes.b.evidence.zh, /糖分子.*油/);
  assert.match(specs.gravity.beats.at(-1).routes.a.evidence.zh, /引力/);
});

test("M3 读义：三科每拍两种改写分到两条路，中英一致，读不准不硬猜", () => {
  for (const subject of SUBJECTS) {
    for (const id of beatIds(subject)) {
      const i = beatIds(subject).indexOf(id);
      const { e, p } = pageAt(subject, i, "reason");
      const [a, b, enA, enB] = pairs[id];
      const ra = e.reading(p, a, "local"), rb = e.reading(p, b, "local");
      const enRa = e.reading(p, enA, "local"), enRb = e.reading(p, enB, "local");
      assert.equal(ra.intent, "a", id + " zh a");
      assert.equal(rb.intent, "b", id + " zh b");
      assert.equal(enRa.intent, "a", id + " en a");
      assert.equal(enRb.intent, "b", id + " en b");
      assert.equal(ra.taskId, id + "_a"); assert.equal(rb.taskId, id + "_b");
      assert.equal(enRa.taskId, id + "_a"); assert.equal(enRb.taskId, id + "_b");
      assert.equal(ra.quote, a, id + "：原话一字不改");
      assert.deepEqual(ra.refs, e.focus(p).map((s) => s.id), id + "：引用指向学生原笔");
      const unclear = e.reading(p, "……", "local");
      assert.equal(unclear.intent, "unclear", id + "：读不准");
      assert.equal(unclear.taskId, "confirm_object");
    }
  }
  // 提问与否定：只有 H2 允许提问式读义；否定不当作肯定断言
  const h2 = pageAt("history", 1, "reason");
  assert.equal(h2.e.interpret(h2.p, "谁能表决？"), "a", "H2：问题可以按取证方向读");
  const c6 = pageAt("chemistry", 5, "reason");
  assert.equal(c6.e.interpret(c6.p, "Sugar water is a clear solution"), "a", "solution 里的 ion 不算离子");
  const p2 = pageAt("gravity", 1, "reason");
  assert.equal(p2.e.interpret(p2.p, "没有引力吗？"), "unclear", "疑问不当作“没有引力”断言");
  assert.equal(p2.e.interpret(p2.p, "不是没有引力"), "unclear", "否定不当作肯定");
  assert.equal(p2.e.interpret(p2.p, "not without gravity"), "unclear");
  const p6 = pageAt("gravity", 5, "reason");
  assert.equal(p6.e.interpret(p6.p, "different but both feel gravity"), "b", "不同但都受引力只走 b");
  assert.equal(p6.e.interpret(p6.p, "same fall"), "a");
  const h6 = pageAt("history", 5, "reason");
  assert.equal(h6.e.interpret(h6.p, "不同意"), "b", "否定式表态走另一条路");
  assert.equal(h6.e.interpret(h6.p, "I disagree"), "b");
  assert.equal(h6.e.interpret(h6.p, "I don't agree"), "b");
  assert.equal(h6.e.interpret(h6.p, "the government"), "unclear", "词界：government 里的 over 不算一夜结束");
  assert.equal(h6.e.interpret(h6.p, "我同意"), "a");
  assert.equal(h6.e.interpret(h6.p, "更早"), "b");
});

test("M3 三科共用：r3 读义走 a/b（含物理 P2），r2 旧三义原样保留", () => {
  const r3 = engineOf("gravity");
  const pages = r3.freshPages(makeId);
  const p2 = pages[1];
  assert.equal(p2.beat, "P2");
  p2.items.push(mark("reason")); p2.words.reason = "没有引力才绕";
  const r = r3.reading(p2, "没有引力才绕", "local");
  assert.equal(r.intent, "a"); assert.equal(r.taskId, "P2_a");
  assert.equal(r3.taskText({ ...p2, reading: r }, "zh"), cards.P2.routes.a.task.zh);

  const legacy = engineFor({ subject: "gravity", scriptVersion: "r2" });
  assert.deepEqual(legacy.beats, ["P1", "P2", "P3", "P4", "P5"]);
  const lp = legacy.freshPages(makeId)[1];
  assert.equal(legacy.cardFor(lp), null, "r2 P2 仍走旧三义");
  lp.items.push(mark("reason")); lp.words.reason = "没有引力才绕";
  assert.equal(legacy.reading(lp, "没有引力才绕", "local").taskId, "draw_no_gravity");
  assert.equal(legacy.cardFor(legacy.freshPages(makeId)[0]) !== null, true, "r2 P1 仍走卡片 a/b");

  const src = read("public/course-engine.js");
  assert.match(src, /export function engineFor/);
  assert.doesNotMatch(src, /spec\.subject\s*===\s*['"]history['"]|spec\.subject\s*===\s*['"]chemistry['"]/, "r3 引擎不按学科分支");
  const session = read("public/paper-session.js");
  assert.doesNotMatch(session, /from '\.\/lesson-cards\.js'/, "共笔课页面不再直接依赖旧卡片表");
  assert.doesNotMatch(session, /\bclassify\(/, "读义只经引擎");
  assert.match(session, /engine\.reading\(/, "分路任务由引擎生成");
  assert.match(session, /engine\.validPages\(/, "校验由引擎执行");
  assert.match(session, /engine\.prompt\(/, "题面与任务提示由引擎给出");
});

test("M3 页面校验：先墨后讲、读回必须指向原笔、六拍顺序与门控缺一不可", () => {
  for (const subject of SUBJECTS) {
    for (let i = 0; i < 6; i++) {
      const done = pageAt(subject, i, "done");
      assert.equal(done.e.validPages(done.pages), true, subject + " 第 " + (i + 1) + " 拍写完成立");
      assert.equal(done.e.validPages(done.e.freshPages(makeId)), true, subject + " 新本成立");

      const noRead = pageAt(subject, i, "reason"); noRead.p.step = "test";
      assert.equal(noRead.e.validPages(noRead.pages), false, subject + " 没读回不能进检验");
      noRead.p.step = "explain";
      assert.equal(noRead.e.validPages(noRead.pages), false, subject + " 没读回不能进后笔");

      const noInk = pageAt(subject, i, "test");
      noInk.p.items = noInk.p.items.filter((x) => x.slot !== "reason"); noInk.p.words.reason = "";
      assert.equal(noInk.e.hasInput(noInk.p, "reason"), false);
      assert.equal(noInk.e.validPages(noInk.pages), false, subject + " 没有原笔的读回不成立");

      const badIntent = pageAt(subject, i, "test"); badIntent.p.reading.intent = "c";
      assert.equal(badIntent.e.validPages(badIntent.pages), false, subject + " 非法意图");
      const badTask = pageAt(subject, i, "test"); badTask.p.reading.taskId = "other";
      assert.equal(badTask.e.validPages(badTask.pages), false, subject + " 任务与路不匹配");
      const badRefs = pageAt(subject, i, "test"); badRefs.p.reading.refs = ["not-a-stroke"];
      assert.equal(badRefs.e.validPages(badRefs.pages), false, subject + " 引用必须落在原笔");
      const badRecord = pageAt(subject, i, "done"); badRecord.p.record = { rating: "explain", note: "x", status: "saved" };
      assert.equal(badRecord.e.validPages(badRecord.pages), false, subject + " 共笔课不写自评记录");
      const extra = pageAt(subject, i, "done"); extra.p.extra = 1;
      assert.equal(extra.e.validPages(extra.pages), false, subject + " 不许多余字段");
      const wrongBeat = pageAt(subject, i, "done"); wrongBeat.p.beat = "ZZ";
      assert.equal(wrongBeat.e.validPages(wrongBeat.pages), false, subject + " 拍号必须与页序一致");

      const noTest = pageAt(subject, i, "explain");
      noTest.p.items = noTest.p.items.filter((x) => x.slot !== "test"); noTest.p.words.test = "";
      noTest.p.step = "done"; noTest.p.items.push(mark("explain")); noTest.p.words.explain = "后笔";
      assert.equal(noTest.e.validPages(noTest.pages), false, subject + " 没有检验笔迹不能收笔");
      const noExplain = pageAt(subject, i, "done");
      noExplain.p.items = noExplain.p.items.filter((x) => x.slot !== "explain"); noExplain.p.words.explain = "";
      assert.equal(noExplain.e.validPages(noExplain.pages), false, subject + " 没有后笔不能写完");
    }
  }
  // 物理 P1：没有合格发射箭不能进预测；没有预测笔迹不能进理由
  const g = engineOf("gravity");
  const p1 = g.freshPages(makeId);
  p1[0].step = "predict";
  assert.equal(g.validPages(p1), false, "P1：没有发射箭不能进预测");
  const p2 = g.freshPages(makeId);
  p2[0].items.push(launchMark()); p2[0].step = "predict";
  assert.equal(g.validPages(p2), true, "P1：合格发射箭可进预测");
  p2[0].step = "reason";
  assert.equal(g.validPages(p2), false, "P1：没有预测笔迹不能进理由");
  const p3 = pageAt("gravity", 0, "done");
  assert.equal(g.validPages(p3.pages), true, "P1 走完成立");
  p3.pages[0].reference = true;
  assert.equal(g.validPages(p3.pages), false, "P1 不是参照页");
});

test("M3 服务端回合契约：建本、保存、读义请求与读义回答三科共用同一套校验", () => {
  for (const subject of SUBJECTS) {
    const spec = specOf(subject);
    let book = createLesson({ id: "book-" + subject, pageIndex: 0 }, { lessonSpec: { ...spec, createId: "create-" + subject } });
    assert.equal(book.pages.length, 6, subject + "：建本即六拍");
    assert.deepEqual(book.pages.map((p) => p.beat), beatIds(subject));
    const e = engineFor(book.dialogueLesson);

    // 用第 2 拍（三科都是参照页）走读义请求；物理第 1 拍另有发射门控，在页面校验用例里单测。
    const at = 1;
    const pages = structuredClone(book.pages);
    const p = pages[at];
    p.step = "reason";
    p.items.push(mark("reason")); p.words.reason = pairs[p.beat][0];
    book = lessonSave(book, { sessionId: book.dialogueLesson.sessionId, expectedRev: book.rev, rev: book.rev + 1, saveId: "s1", pages, pageIndex: at });
    assert.equal(book.pages[at].step, "reason");

    const req = { v: 1, kind: "text", text: book.pages[at].words.reason, consent: true, lang: "zh", turnId: "t1", notebookId: book.id, rev: book.rev, pageId: book.pages[at].id, sessionId: book.dialogueLesson.sessionId, refs: [book.pages[at].items[0].id] };
    assert.equal(validateTurn(book, req), book.pages[at], subject + "：读义请求通过");
    assert.throws(() => validateTurn(book, { ...req, refs: [] }), subject + "：引用必须对应原笔");
    assert.throws(() => validateTurn(book, { ...req, consent: false }), subject + "：外发必须显式同意");

    const ok = validateAnswer(book.pages[at], req, { quote: req.text, intent: "a" }, book.dialogueLesson);
    assert.equal(ok.taskId, p.beat + "_a", subject + "：回答按路给任务");
    assert.equal(validateAnswer(book.pages[at], req, { quote: req.text, intent: "b" }, book.dialogueLesson).intent, "unclear", subject + "：与本地规则冲突时降为不明确");
    assert.throws(() => validateAnswer(book.pages[at], req, { quote: req.text, intent: "mastered" }, book.dialogueLesson), subject + "：不接受打分 / 掌握字段");
    assert.throws(() => validateAnswer(book.pages[at], req, { quote: req.text, intent: "a", score: 1 }, book.dialogueLesson));

    const zh = lessonPrompt(book.pages[at], "zh", book.dialogueLesson), en = lessonPrompt(book.pages[at], "en", book.dialogueLesson);
    const card = e.cardFor(book.pages[at]);
    assert.ok(zh.includes(card.ask.zh) && zh.includes(card.routes.a.name.zh) && zh.includes(card.routes.b.name.zh), subject + "：读义提示带本题题面与两条路名");
    assert.ok(en.includes(card.ask.en) && en.includes(card.routes.a.name.en), subject + "：英文读义提示同样");
    assert.match(zh, /不要答题或打分/); assert.match(en, /No answers or grades/);

    // 读回 + 检验步可以保存；没有后笔不能收笔
    const pages2 = structuredClone(book.pages);
    pages2[at].reading = e.reading(pages2[at], pages2[at].words.reason, "local", "a");
    pages2[at].step = "test";
    const book2 = lessonSave(book, { sessionId: book.dialogueLesson.sessionId, expectedRev: book.rev, rev: book.rev + 1, saveId: "s2", pages: pages2, pageIndex: at });
    assert.equal(book2.pages[at].reading.taskId, p.beat + "_a", subject + "：读回随页面保存");
    const bad = structuredClone(book2.pages);
    bad[at].step = "done";
    assert.throws(() => lessonSave(book2, { sessionId: book2.dialogueLesson.sessionId, expectedRev: book2.rev, rev: book2.rev + 1, saveId: "s3", pages: bad, pageIndex: at }), subject + "：没有后笔不能收笔");
  }
  assert.throws(() => createLesson({ id: "x", pageIndex: 0 }, { lessonSpec: { subject: "chemistry", scriptVersion: "stage", createId: "c" } }), "不存在的学科 / 版本组合被拒");
  assert.throws(() => createLesson({ id: "x", pageIndex: 0 }, { lessonSpec: { subject: "toString", scriptVersion: "r3", createId: "c" } }), "原型链上的键不能当学科");
  assert.equal(engineFor({ subject: "history", scriptVersion: "r2" }).kind, "legacy", "r2 旧本仍可打开");
  assert.equal(engineFor({ subject: "history", scriptVersion: "r3" }).kind, "r3");
});

test("M3 红线：新模块无颜色字面值；预缓存包含新模块；i18n 未新增半截键", () => {
  const COLOR = /#[0-9a-fA-F]{8}(?![0-9a-fA-F])|#[0-9a-fA-F]{6}(?![0-9a-fA-F])|#[0-9a-fA-F]{3,4}(?![0-9a-fA-F])|rgba?\(|hsla?\(/;
  for (const f of ["course-engine.js", "course-specs.js", "course-art.js", "lesson-art.js", "paper-session.js"]) {
    const src = read("public/" + f).replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(src, COLOR, f + " 不得写颜色字面值");
  }
  const sw = read("public/sw.js");
  for (const f of ["course-engine.js", "course-specs.js", "course-art.js"]) assert.ok(sw.includes(`"${f}"`), "预缓存包含 " + f);
  const shell = read("public/sw.js");
  assert.match(shell, /const CACHE = "dynabook-v4"/, "缓存名随预缓存清单升级（测试锁定）：M6 加 sketch.js → v3；r7/lesson-offline 加互动课 11 个课程模块 → v4");
});
