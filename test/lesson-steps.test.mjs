// 互动课逐步呈现（r7/lesson-steps）：锁住「一次只给一步、写完才收、收了才出下一步」的门控逻辑。
// 做法与 test/content-history.test.mjs 一致：页面代码用最小假 DOM 直接重放手势，外壳（seminar.js 的 shell）用记录调用的桩代替。
// 不改既有断言；史实与文案仍由内容审计测试锁定，这里只管「什么时候出现什么」。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { rome } from "../public/rome.js";
import { chemistry } from "../public/solubility.js";
import { enoughInk, nextLabel } from "../public/seminar.js";

const zh = (z) => z, en = (_, e) => e;

// 最小假 DOM：只实现课程代码用到的属性与方法。
function fakeDom() {
  const els = new Map();
  const make = (id) => {
    const el = {
      id, innerHTML: "", textContent: "", onclick: null, hidden: false, attrs: {}, classes: new Set(), children: [],
      setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, append() {}, replaceChildren() {},
      createSVGPoint() { const p = { x: 0, y: 0 }; p.matrixTransform = () => ({ x: p.x, y: p.y }); return p; },
      getScreenCTM() { return { inverse() { return {}; } }; }, setPointerCapture() {},
    };
    el.classList = {
      toggle(c, on) { on ? el.classes.add(c) : el.classes.delete(c); },
      add(c) { el.classes.add(c); }, remove(c) { el.classes.delete(c); }, contains(c) { return el.classes.has(c); },
    };
    return el;
  };
  return { el(id) { if (!els.has(id)) els.set(id, make(id)); return els.get(id); } };
}
const event = (type, x, y) => ({ type, pointerId: 1, button: 0, pointerType: "mouse", clientX: x, clientY: y, preventDefault() {} });
function stroke(svg, from, to) {
  svg.onpointerdown(event("pointerdown", from[0], from[1]));
  svg.onpointermove?.(event("pointermove", to[0], to[1]));
  svg.onpointerup(event("pointerup", to[0], to[1]));
}
const withQueryAll = (fn) => {
  const prev = globalThis.document;
  globalThis.document = { querySelectorAll: () => [] };
  try { return fn(); } finally { if (prev === undefined) delete globalThis.document; else globalThis.document = prev; }
};
// 外壳桩：记录 lead / show / next / write 的每次调用；「点写好了」由测试手动调用 write 传入的 onDone。
function spyShell({ done = false } = {}) {
  const calls = [];
  const rec = (n) => (...a) => { calls.push([n, ...a]); };
  const shell = { lead: rec("lead"), show: rec("show"), next: rec("next"), done: () => done, write: (opts) => calls.push(["write", opts]) };
  const named = (n) => calls.filter((c) => c[0] === n);
  const shownSteps = () => named("show").map((c) => c[1]);
  const lastWrite = () => named("write").at(-1)?.[1];
  return { shell, calls, named, shownSteps, lastWrite };
}
const page = (n, say, state = {}, spy = spyShell()) => {
  const dom = fakeDom(), ctx = { state: { page: n, ink: [[], [], [], [], []], ...state }, save() {}, render() {}, $: (id) => dom.el(id), say, shell: spy.shell };
  return { dom, state: ctx.state, lesson: rome(ctx) };
};
const threeButtons = (dom, id) => { dom.el(id).children = [fakeDom().el(id + 0), fakeDom().el(id + 1), fakeDom().el(id + 2)]; };

test("写够了没有：点一下不算写，一笔太短不算写，两小笔或一笔长就算", () => {
  const pts = (n) => Array.from({ length: n }, (_, i) => [i, i]);
  assert.equal(enoughInk([]), false);
  assert.equal(enoughInk(null), false);
  assert.equal(enoughInk([pts(1)]), false, "点一下只有 1 个点");
  assert.equal(enoughInk([pts(6)]), false, "只有一笔 6 个点，合计不够");
  assert.equal(enoughInk([pts(6), pts(6)]), true);
  assert.equal(enoughInk([pts(20)]), true);
});

test("第 1 页：进页面只有肖像和一句话，问题卡藏着；划过之后红杠留着、卡片逐个出现；点开一张卡手写区才来；写好了下一步才亮", () => {
  for (const say of [zh, en]) {
    const spy = spyShell(), { dom, state, lesson } = page(0, say, {}, spy);
    // 内容审计测试锁定的句子与两个工具的文案仍在页面里，只是换了样子、换了出场时机
    assert.match(lesson.html, say === en ? /A later reconstruction, not eyewitness evidence/ : /后世的艺术重构，不能当作现场记录/);
    assert.match(lesson.html, /<div class="links" data-step="tools" hidden>/);
    assert.ok(lesson.html.includes(say === en ? "Strike again" : "重划一次"));
    assert.ok(lesson.html.includes(say === en ? "How did later artists paint this?" : "后人是怎么画这一幕的？"));
    for (let i = 0; i < 3; i++) assert.match(lesson.html, new RegExp(`<g id="cause${i}" class="cause" data-step="cause${i}">`));
    assert.equal(lesson.steps, true);
    threeButtons(dom, "guessRow");
    lesson.init();
    // 还没划：只有一句话，没揭示任何步，手写区也没开
    assert.equal(spy.shownSteps().length, 0);
    assert.equal(spy.named("write").length, 0);
    assert.match(spy.named("lead").at(-1)[1], say === en ? /Strike a line through Caesar/ : /用笔在凯撒的肖像上划一道/);
    // 划得太短或没碰到肖像：不算
    stroke(dom.el("puzzle"), [330, 40], [380, 70]);
    assert.equal(state.struck, undefined);
    assert.equal(dom.el("cross").attrs.d, "", "没划成时把试的那一笔擦掉");
    // 划过肖像
    stroke(dom.el("puzzle"), [300, 108], [500, 108]);
    assert.equal(state.struck, true);
    assert.ok(dom.el("puzzle").classes.has("struck"));
    assert.ok((dom.el("cross").attrs.d || "").length > 0, "学生画的那道红杠要留在纸上，不再擦掉");
    assert.deepEqual(spy.shownSteps(), ["cause0", "cause1", "cause2", "tools"]);
    assert.equal(spy.named("write").length, 0, "没点卡之前手写区不出现");
    // 点第一张卡 → 卡下出现解释，手写区这才打开
    stroke(dom.el("puzzle"), [133, 290], [133, 290]);
    assert.equal(state.factor, 0);
    assert.equal(state.sawCause, true);
    assert.ok(dom.el("cause0").classes.has("chosen"));
    assert.match(dom.el("clue").textContent, /^✓ /);
    assert.equal(spy.named("write").length, 1);
    assert.equal(spy.named("next").length, 0, "还没写，下一步不亮");
    // 点「写好了」→ 收下猜想，「更接近哪一个」出现，下一步才亮
    spy.lastWrite().onDone();
    assert.deepEqual(spy.shownSteps().slice(-1), ["meaning"]);
    assert.equal(spy.named("next").length, 1);
    assert.match(spy.lastWrite().receipt, say === en ? /Your guess is noted/ : /你的猜想记下了/);
    // 点一个意思：记住，末页回看时带回
    dom.el("guessRow").children[1].onclick();
    assert.equal(state.guess, 1);
    assert.ok(dom.el("guessRow").children[1].classes.has("on"));
    assert.ok(!dom.el("guessRow").children[0].classes.has("on"));
    if (say === en) assert.equal(/[\u4e00-\u9fff]/.test(lesson.html), false, "英文第 1 页里有中文残留");
  }
});

test("第 1 页：回到这页，走过的步原样放回（肖像已划、红杠还在、选过的卡和意思都记得）；重划一次后还能再划", () => {
  const spy = spyShell({ done: true }), { dom, state, lesson } = page(0, zh, { struck: true, cross: "M1 1 L2 2", factor: 2, sawCause: true, guess: 1 }, spy);
  threeButtons(dom, "guessRow");
  lesson.init();
  assert.ok(dom.el("puzzle").classes.has("struck"));
  assert.equal(dom.el("cross").attrs.d, "M1 1 L2 2");
  assert.ok(dom.el("cause2").classes.has("chosen"));
  assert.match(dom.el("clue").textContent, /^✓ 元老院/);
  assert.equal(spy.named("write").length, 1, "写过的页要把手写区重新打开");
  assert.ok(dom.el("guessRow").children[1].classes.has("on"));
  assert.match(spy.named("lead").at(-1)[1], /猜想记下了/);
  // 重划一次：肖像回来、红杠清掉，话也回到「划一道」
  dom.el("restore").onclick();
  assert.equal(state.struck, false);
  assert.equal(dom.el("cross").attrs.d, "");
  assert.ok(!dom.el("puzzle").classes.has("struck"));
  assert.match(spy.named("lead").at(-1)[1], /划一道/);
  stroke(dom.el("puzzle"), [300, 108], [500, 108]);
  assert.equal(state.struck, true);
});

test("第 2 页：先写自己的问题，预设问题才出现；点一个问题才有回答，问到制度才画示意图，听完回答下一步才亮", () => {
  for (const say of [zh, en]) {
    const spy = spyShell(), { dom, state, lesson } = page(1, say, {}, spy);
    assert.match(lesson.html, /<div id="questions" class="row choices" data-step="questions" hidden>/);
    assert.match(lesson.html, /<div data-step="institutions" hidden>/);
    assert.match(lesson.html, /<small>106–43 BCE<\/small>/);
    threeButtons(dom, "questions");
    withQueryAll(() => lesson.init());
    assert.equal(spy.named("write").length, 1, "一进页面先让写");
    assert.equal(spy.shownSteps().length, 0, "写完之前不露预设问题");
    spy.lastWrite().onDone();   // 点「写好了」
    assert.deepEqual(spy.shownSteps(), ["questions"]);
    assert.match(spy.named("lead").at(-1)[1], say === en ? /closest to your question/ : /你的问题更接近哪一个/);
    assert.equal(spy.named("next").length, 0, "还没听回答，下一步不亮");
    dom.el("questions").children[2].onclick();
    assert.ok(dom.el("voice").textContent.includes(say === en ? "Cicero died in 43 BCE" : "西塞罗死于公元前 43 年"));
    assert.equal(state.asked, 2);
    assert.equal(spy.named("next").length, 1);
    assert.deepEqual(spy.shownSteps(), ["questions"], "问「后来呢」不画制度图");
    dom.el("questions").children[0].onclick();
    assert.deepEqual(spy.shownSteps().slice(-1), ["institutions"]);
    if (say === en) assert.equal(/[\u4e00-\u9fff]/.test(lesson.html), false, "英文第 2 页里有中文残留");
  }
});

test("第 2 页：回到这页，听过的回答与下一步都还在，引导句不再退回「更接近哪一个」", () => {
  const spy = spyShell(), { dom, lesson } = page(1, zh, { asked: 0 }, spy);
  threeButtons(dom, "questions");
  withQueryAll(() => lesson.init());
  assert.match(dom.el("voice").textContent, /公民大会/);
  assert.ok(dom.el("questions").children[0].classes.has("on"));
  assert.deepEqual(spy.shownSteps(), ["institutions"]);
  assert.equal(spy.named("next").length, 1);
  spy.lastWrite().onDone();
  assert.match(spy.named("lead").at(-1)[1], /前 43 年/);
});

test("第 3 页：找到第一条直接线索之后，手写区才出现；写完下一步才亮", () => {
  const spy = spyShell(), { dom, state, lesson } = page(2, zh, {}, spy);
  assert.equal(lesson.steps, true);
  threeButtons(dom, "evidenceChoice");
  withQueryAll(() => lesson.init());
  assert.equal(spy.named("write").length, 0, "还没找到线索，手写区不出现");
  assert.match(spy.named("lead").at(-1)[1], /哪一条线索最直接支持这幅图/);
  // 第 0 幅（社会不平等）的直接线索是第 3 个按钮（大地产扩张）
  dom.el("evidenceChoice").children[2].onclick();
  assert.deepEqual(state.studied, [0]);
  assert.match(dom.el("reason").textContent, /^✓ 找到了最直接的线索。 1 \/ 3$/);
  withQueryAll(() => lesson.init());   // 页面重渲染后再进 init
  assert.equal(spy.named("write").length, 1);
  assert.match(spy.named("lead").at(-1)[1], /关键词和一个箭头/);
  spy.lastWrite().onDone();
  assert.equal(spy.named("next").length, 1);
});

test("第 4 页：放对第一件事之后手写区才出现；写完下一步才亮；重新排与查看顺序都照顾到", () => {
  const spy = spyShell(), { dom, state, lesson } = page(3, zh, {}, spy);
  assert.equal(lesson.steps, true);
  lesson.init();
  assert.equal(spy.named("write").length, 0);
  assert.match(spy.named("lead").at(-1)[1], /拖到对应的年份/);
  // 「凯撒遇刺」（前 44 年，事件 2）起初摆在最左，拖到它自己的年份槽（第 3 槽）
  stroke(dom.el("chronology"), [103, 60], [499, 160]);
  assert.deepEqual(state.placed, [2]);
  assert.equal(spy.named("write").length, 1);
  spy.lastWrite().onDone();
  assert.equal(spy.named("next").length, 1);
  dom.el("shuffle").onclick();
  assert.deepEqual(state.placed, []);
  assert.match(spy.named("lead").at(-1)[1], /拖到对应的年份/);
  dom.el("reveal").onclick();
  assert.deepEqual(state.placed, [0, 1, 2, 3]);
  assert.equal(spy.named("write").length, 2, "「查看顺序」放好全部事件后也打开手写区");
});

test("第 5 页：最初的猜想放在最上面（点过的意思也带回）；连上第一条线手写区才出现；写完亮的是「打印笔记」", () => {
  const blank = spyShell(), fresh = page(4, zh, {}, blank);
  assert.ok(!fresh.lesson.html.includes("最初的猜想"), "没写过第 1 页就不放回看块");
  fresh.lesson.init();
  assert.equal(blank.named("write").length, 0, "还没连线，手写区不出现");
  assert.match(blank.named("lead").at(-1)[1], /连向动荡/);
  stroke(fresh.dom.el("map"), [135, 60], [400, 200]);   // 从「社会不平等」连到「内战与政治动荡」
  assert.deepEqual(fresh.state.links, [0]);
  // 已经连过线再进页面：回看块在、手写区开、写完亮「打印笔记」
  const spy = spyShell(), { lesson } = page(4, zh, { ink: [[[1, 2]], [], [], [], []], guess: 1, links: [0] }, spy);
  assert.match(lesson.html, /^<div class="recall"><small>最初的猜想 · 你当时选的是「带兵的将领会掌权」<\/small><canvas class="hand" data-hand="0"><\/canvas><\/div>/);
  lesson.init();
  assert.equal(spy.named("write").length, 1);
  spy.lastWrite().onDone();
  assert.deepEqual(spy.named("next").at(-1).slice(1), ["print"], "存的是键不是文案，按钮上的字渲染时现算");
  assert.equal(nextLabel("print", en), "Print notes");
  assert.equal(nextLabel("ask", zh), "下一步：问问当时的人");
  assert.equal(nextLabel("", zh), "下一步");
  const english = page(4, en, { ink: [[[1, 2]], [], [], [], []], guess: 1, links: [0] }, spy).lesson.html;
  assert.match(english, /^<div class="recall"><small>First prediction · You chose then “A general with an army would take power”<\/small>/);
  assert.equal(/[\u4e00-\u9fff]/.test(english), false, "英文第 5 页里有中文残留");
});

test("历史课与化学课五页都走逐步呈现（化学课在 r7/lesson-steps-chem 接入后，原来的「本任务不动」占位断言随之更新）", () => {
  for (let n = 0; n < 5; n++) {
    assert.equal(page(n, zh, {}, spyShell()).lesson.steps, true);
    assert.equal(chemistry({ say: zh, state: { page: n, ink: [[], [], [], [], []] }, $: fakeDom().el, save() {}, render() {} }).steps, true);
  }
});

test("样式只用色板：lab.css 没有颜色字面值；逐步呈现的动效在墨水屏与「降低动态效果」下关闭", () => {
  const css = fs.readFileSync(new URL("../public/lab.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}([^0-9a-zA-Z_-]|$)/);
  assert.match(css, /body\.eink [^{]*\.step-in\{[^}]*animation:none/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\s*#oil[^}]*\}\s*\.dissolve[^}]*\}\s*\.step-in\{animation:none\}/);
});

// ---------- r7/lesson-steps-polish 追加（只增不改）：外壳的导出与朗读规则 ----------
test("外壳打磨：seminar.js 的三个导出（enoughInk / nextLabel / paper）原样保留；localVoice 只认装在本机的语音，其余情况一律 null", async () => {
  const mod = await import("../public/seminar.js");
  assert.equal(typeof mod.enoughInk, "function");
  assert.equal(typeof mod.nextLabel, "function");
  assert.equal(typeof mod.paper, "function", "另一个任务会 import paper");
  const local = (lang, localService = true) => ({ lang, localService });
  assert.equal(mod.localVoice("zh", { getVoices: () => [local("zh-CN", false), local("zh-CN")] })?.lang, "zh-CN", "网络语音不认");
  assert.equal(mod.localVoice("en", { getVoices: () => [local("zh-CN")] }), null);
  assert.equal(mod.localVoice("zh", { getVoices: () => [] }), null);
  assert.equal(mod.localVoice("zh", undefined), null, "浏览器不支持");
});
