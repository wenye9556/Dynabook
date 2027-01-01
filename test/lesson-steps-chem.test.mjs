// 化学互动课逐步呈现（r7/lesson-steps-chem）：锁住五页「一次只给一步、写完才收、收了才出下一步」的顺序。
// 做法与 test/lesson-steps.test.mjs 一致：页面代码用最小假 DOM 直接重放手势，外壳（seminar.js 的 shell）用记录调用的桩代替。
// 既有断言一条不改；密度读数、离子标注、拓展标注、末页三题与计分仍由内容审计测试锁定，这里只管「什么时候出现什么」。
import assert from "node:assert/strict";
import test from "node:test";
import { chemistry } from "../public/solubility.js";
import { mix, orient } from "../public/water.js";
import { nextLabel } from "../public/seminar.js";

const zh = (z) => z, en = (_, e) => e;

// 最小假 DOM：只实现课程代码与 water.js 用到的属性与方法。
// 元素都带上手势要的 svg 接口（createSVGPoint / getScreenCTM / setPointerCapture / classList）；insertAdjacentHTML 只认 slick / drop / dissolve 三种元素。
function fakeDom() {
  const els = new Map(), animated = [];
  const make = (id, ...classNames) => {
    const el = {
      id, innerHTML: "", textContent: "", value: "", hidden: false, attrs: {}, classes: new Set(classNames), children: [], dataset: {}, style: {}, animations: [],
      onclick: null, oninput: null, onpointerdown: null, onpointermove: null, onpointerup: null, onpointercancel: null, onlostpointercapture: null,
      setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
      append() {}, replaceChildren() { this.children = []; },
      createSVGPoint() { const p = { x: 0, y: 0 }; p.matrixTransform = () => ({ x: p.x, y: p.y }); return p; },
      getScreenCTM() { return { inverse() { return {}; } }; }, setPointerCapture() {},
      getAnimations() { return this.animations; },
      animate(keyframes, options) { const a = { keyframes, options, cancel() {} }; this.animations.push(a); animated.push(a); return a; },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) { return this.children.filter((c) => sel.replace(/^\./, "").split(".").every((cls) => c.classes.has(cls))); },
      insertAdjacentHTML(_, html) {
        for (const cls of ["slick", "drop", "dissolve"]) {
          const n = (html.match(new RegExp(`class="${cls}"`, "g")) || []).length;
          for (let i = 0; i < n; i++) this.children.push(make("", cls));
        }
      },
    };
    el.classList = {
      toggle(c, on) { on ? el.classes.add(c) : el.classes.delete(c); },
      add(c) { el.classes.add(c); }, remove(c) { el.classes.delete(c); }, contains(c) { return el.classes.has(c); },
    };
    return el;
  };
  return { el(id) { if (!els.has(id)) els.set(id, make(id)); return els.get(id); }, make, els, animated };
}
const at = (type, x, y) => ({ type, pointerId: 1, button: 0, pointerType: "mouse", clientX: x, clientY: y, preventDefault() {} });
function drag(svg, from, to) {
  svg.onpointerdown(at("pointerdown", from[0], from[1]));
  if (to) svg.onpointerup(at("pointerup", to[0], to[1]));
}
// orient 松笔后会等 550ms 再让水分子转回去：测试里让定时器立即执行，不用真等
const noWait = (fn) => {
  const saved = globalThis.setTimeout;
  globalThis.setTimeout = (f) => { f(); return 1; };
  try { return fn(); } finally { globalThis.setTimeout = saved; }
};
// 第 1 页要看 body 有没有 eink、末页要用 document 找三题的按钮：给一个最小 document（真页面里由浏览器提供）
function withDocument(fn, { quizButtons = [] } = {}) {
  const prev = globalThis.document;
  globalThis.document = { body: { classList: { contains: () => false } }, querySelectorAll: (sel) => (sel === "[data-q]" ? quizButtons : []) };
  try { return fn(); } finally { if (prev === undefined) delete globalThis.document; else globalThis.document = prev; }
}
// 外壳桩：记录 lead / show / next / write 的每次调用；「点写好了」由测试手动调用 write 传入的 onDone——
// 与真外壳一致，先把本页记成写好（sh.done() 变真），再调页面的 onDone。
// show 也照真外壳：已揭示过的步再调只是幂等放回，progress().shown 只记首次揭示的顺序；shownSteps() 读的就是它。
function spyShell({ done = false } = {}) {
  const calls = [], shown = [];
  let finished = done;
  const rec = (n) => (...a) => { calls.push([n, ...a]); };
  const shell = { lead: rec("lead"), shown: (name) => shown.includes(name),
    show: (name, delay) => { calls.push(["show", name, delay, !shown.includes(name)]); if (!shown.includes(name)) shown.push(name); },
    next: rec("next"), done: () => finished,
    write: (opts) => calls.push(["write", { ...opts, onDone: () => { finished = true; opts.onDone(); } }]) };
  const named = (n) => calls.filter((c) => c[0] === n);
  const shownSteps = () => [...shown];
  const lastLead = () => named("lead").at(-1)?.[1];
  const lastWrite = () => named("write").at(-1)?.[1];
  return { shell, calls, named, shownSteps, lastLead, lastWrite };
}
const page = (n, say, state = {}, spy = spyShell(), hooks = {}) => {
  const dom = fakeDom(), renders = [];
  const ctx = { state: { page: n, ink: [[], [], [], [], []], ...state }, save() {}, render: () => renders.push(1), $: (id) => dom.el(id), say, shell: spy.shell, ...hooks };
  return { dom, state: ctx.state, ctx, renders, lesson: chemistry(ctx) };
};
// 英文界面：老师的话、手写提示与回执都不得残留中文
const englishOnly = (spy) => {
  for (const [, text] of spy.named("lead")) assert.equal(/[\u4e00-\u9fff]/.test(text), false, `英文引导句里有中文残留：${text}`);
  for (const [, opts] of spy.named("write")) for (const k of ["prompt", "receipt"]) assert.equal(/[\u4e00-\u9fff]/.test(opts[k]), false, `英文手写${k === "prompt" ? "提示" : "回执"}里有中文残留：${opts[k]}`);
};
const hiddenSteps = (html) => [...html.matchAll(/data-step="([^"]+)" hidden/g)].map((m) => m[1]).sort();

test("化学课五页都声明 steps:true；进页面藏着的步都带 data-step 与 hidden；英文五页 html 零中文残留", () => {
  for (const say of [zh, en]) {
    const all = [0, 1, 2, 3, 4].map((n) => page(n, say).lesson);
    assert.deepEqual(all.map((l) => l.steps), [true, true, true, true, true]);
    assert.deepEqual(hiddenSteps(all[0].html), ["both", "rinse"], "第 1 页：两个工具藏着，烧杯与两碟在");
    assert.deepEqual(hiddenSteps(all[1].html), ["density", "density", "density"], "第 2 页：滑杆、它的说明与「复位」藏着，「开始实验」在");
    assert.deepEqual(hiddenSteps(all[2].html), ["arrhenius"], "第 3 页：折叠卡藏着，两离子与圈中的水分子在");
    assert.deepEqual(hiddenSteps(all[3].html), ["hint", "hint"], "第 4 页：提示与「保留这条提示」藏着，两句填空在");
    assert.deepEqual(hiddenSteps(all[4].html), ["q1", "q2", "result"], "第 5 页：第 2、3 题与结果句藏着，第 1 题在");
    if (say === en) for (const l of all) {
      for (const k of ["title", "html", "prompt", "guide", "explain"]) assert.equal(/[\u4e00-\u9fff]/.test(l[k]), false, `英文第 ${all.indexOf(l) + 1} 页的 ${k} 里有中文残留`);
    }
  }
  // 密度滑杆仍是真实食用油密度 0.92（内容审计锁定读数），只是进页面时藏着
  assert.match(page(1, zh).lesson.html, /<input id="density"[^>]*value="92" data-step="density" hidden>/);
});

test("第 1 页：进页面只有烧杯、两碟和手写区（先写猜想）；拖过一碟「换两杯清水」才出现，两样都放过了「同时放入」才出现；搅过油且写好了，下一步才亮", () => {
  for (const say of [zh, en]) {
    const spy = spyShell(), { dom, state, lesson } = page(0, say, {}, spy);
    withDocument(() => lesson.init());
    assert.equal(spy.named("write").length, 1, "一进页面就打开手写区写猜想");
    assert.equal(spy.lastWrite().prompt, say === en ? "Sketch both cups a moment later." : "画下两杯水一会儿的样子。");
    assert.deepEqual(spy.shownSteps(), [], "还没动手，两个工具都藏着");
    assert.equal(spy.named("next").length, 0);
    assert.match(spy.lastLead(), say === en ? /Predict first/ : /先猜一猜/);
    // 只写不搅：写好了也不解锁
    spy.lastWrite().onDone();
    assert.equal(spy.named("next").length, 0, "还没搅过油，下一步不亮");
    assert.match(spy.lastLead(), say === en ? /Your guess is noted/ : /猜想记下了/);
    // 拖盐入左杯：离子散开，「换两杯清水」出现，「同时放入」还藏着
    drag(dom.el("bench"), [201, 55], [201, 250]);
    assert.equal(state.seen.salt, true); assert.equal(state.seen.oil, undefined);
    assert.ok(dom.el("liquid201").children.some((c) => c.classes.has("dissolve")), "盐的离子画进了左杯");
    assert.equal(dom.el("benchNote").textContent, say === en ? "Zoom in mentally. Salt separates into sodium and chloride ions." : "放大看，盐分成钠离子和氯离子。");
    assert.deepEqual(spy.shownSteps(), ["rinse"]);
    assert.match(spy.lastLead(), say === en ? /Now drag the oil into a cup/ : /再把油拖进一杯水里/);
    // 拖油入右杯：油膜画进去，「同时放入」这才出现
    drag(dom.el("bench"), [599, 55], [599, 250]);
    assert.equal(state.seen.oil, true);
    assert.ok(dom.el("liquid599").children.some((c) => c.classes.has("slick")), "油膜画进了右杯");
    assert.deepEqual(spy.shownSteps(), ["rinse", "both"]);
    assert.match(spy.lastLead(), say === en ? /Tap Drop both/ : /同时放入/);
    // 点「同时放入」：两杯重摆（左盐右油），老师改口叫搅
    dom.el("testBoth").onclick();
    assert.equal(dom.el("liquid201").children.filter((c) => c.classes.has("dissolve")).length, 12, "左杯重摆为盐（桌面 12 个离子）");
    assert.equal(dom.el("liquid599").children.filter((c) => c.classes.has("slick")).length, 1, "右杯重摆为油");
    assert.match(spy.lastLead(), say === en ? /Stir the cup with oil/ : /搅一搅/);
    assert.equal(spy.shownSteps().length, 2, "重摆不新增步");
    // 在有油的杯里搅一下 → 搅过油且写好了 → 下一步这才亮
    drag(dom.el("bench"), [599, 300], [599, 300]);
    assert.equal(state.seen.stir, true);
    assert.equal(dom.el("benchNote").textContent, say === en ? "Oil disperses into drops and gathers again. Tiny droplets are still a separate phase." : "油暂时散成小滴，静置又聚到上层。分散成滴不等于溶解。");
    assert.equal(spy.named("next").length, 1);
    assert.deepEqual(spy.named("next").at(-1).slice(1), [], "亮的是普通的「下一步」");
    assert.match(spy.lastLead(), say === en ? /Noted\. Take your guess/ : /记下了。带着这个猜想/);
    assert.equal(spy.named("write").length, 1, "手写区只开一次");
    // 写好了再搅一次：不重复解锁（外壳的 unlock 会滚到按钮）
    drag(dom.el("bench"), [599, 300], [599, 300]);
    assert.equal(spy.named("next").length, 1);
    if (say === en) englishOnly(spy);
  }
});

test("第 1 页：先搅后写也一样解锁；先拖油时老师的话跟着换；回到这页放过的步原样放回；旧存档缺 seen 当作没做过", () => {
  const spy = spyShell(), { dom, state, lesson } = page(0, zh, {}, spy);
  withDocument(() => lesson.init());
  drag(dom.el("bench"), [599, 55], [201, 250]);   // 先把油拖进左杯
  assert.equal(state.seen.oil, true);
  assert.deepEqual(spy.shownSteps(), ["rinse"], "只放过一样，「同时放入」不出");
  assert.match(spy.lastLead(), /油停在水面上。再把盐拖进一杯水里/);
  drag(dom.el("bench"), [201, 300], [201, 300]);  // 在左杯里搅一下（还没写过）
  assert.equal(state.seen.stir, true);
  assert.equal(spy.named("next").length, 0, "搅过但没写，下一步不亮");
  assert.match(spy.lastLead(), /油散成小滴，又聚回上层。把两杯水一会儿的样子画在下面/);
  spy.lastWrite().onDone();                       // 这才写好
  assert.equal(spy.named("next").length, 1);
  assert.match(spy.lastLead(), /记下了。带着这个猜想/);
  // 回到这页（存档里两样都放过、也搅过、写好了）：两个工具在、手写区开、下一步亮
  const back = spyShell({ done: true }), again = page(0, zh, { seen: { salt: true, oil: true, stir: true } }, back);
  withDocument(() => again.lesson.init());
  assert.deepEqual(back.shownSteps(), ["rinse", "both"]);
  assert.equal(back.named("write").length, 1, "写过的页要把手写区重新打开");
  back.lastWrite().onDone();
  assert.equal(back.named("next").length, 1);
  assert.match(back.lastLead(), /记下了。带着这个猜想/);
  // 旧存档只有 ink：不抛错，当作没做过
  const old = spyShell(), legacy = page(0, zh, {}, old);
  withDocument(() => legacy.lesson.init());
  assert.deepEqual(old.shownSteps(), []);
  assert.equal(legacy.state.seen.salt, undefined);
  assert.equal(old.named("write").length, 1);
});

test("第 2 页：「开始实验」出观察句，密度滑杆才出现；浮、悬、沉各见过一次手写区才开；写好了下一步才亮", () => {
  for (const say of [zh, en]) {
    const spy = spyShell(), { dom, state, lesson } = page(1, say, {}, spy);
    dom.el("density").value = "92";
    withDocument(() => lesson.init());
    assert.equal(spy.named("write").length, 0, "还没做实验，手写区不出现");
    assert.deepEqual(spy.shownSteps(), [], "滑杆、说明与「复位」都藏着");
    assert.match(spy.lastLead(), say === en ? /Tap Run experiment/ : /开始实验/);
    dom.el("play").onclick();   // 开始实验：默认 0.92，浮
    assert.deepEqual(state.tried, { float: true });
    assert.deepEqual(spy.shownSteps(), ["density"]);
    assert.equal(spy.named("show").at(-1)[2], 0.8, "滑杆比观察句晚一点出现");
    assert.ok(dom.el("cups").classes.has("mixed"));
    assert.equal(dom.el("observation").textContent, say === en ? "0.92 × water density · Floats and still separate." : "0.92 倍水的密度 · 浮在水面，仍然没有溶解。");
    assert.equal(spy.named("write").length, 0, "只见过浮，手写区还不开");
    assert.match(spy.lastLead(), say === en ? /Drag the slider: make the drop hang in the water, then sink to the bottom, once each\./ : /拖动滑杆，让油滴悬在水中、沉到杯底，各试一次。/);
    // 再点一次「开始实验」还是浮：不算新的一种
    dom.el("play").onclick();
    assert.equal(spy.named("write").length, 0);
    dom.el("density").value = "100"; dom.el("density").oninput();   // 悬
    assert.deepEqual(state.tried, { float: true, suspend: true });
    assert.equal(spy.named("write").length, 0, "只见过浮和悬，手写区还不开");
    assert.match(spy.lastLead(), say === en ? /make the drop sink to the bottom, once\.$/ : /让油滴沉到杯底，试一次。$/, "老师的话按还没见过的现算：见过悬之后就不再叫学生悬");    dom.el("density").value = "130"; dom.el("density").oninput();   // 沉
    assert.deepEqual(state.tried, { float: true, suspend: true, sink: true });
    assert.equal(spy.named("write").length, 1, "三种都见过，手写区这才打开");
    assert.equal(spy.lastWrite().prompt, say === en ? "How is floating different from dissolving?" : "写下「浮」和「溶」的区别。");
    assert.match(spy.lastLead(), say === en ? /float, hang and sink/ : /浮、悬、沉都见过了/);
    assert.equal(spy.named("next").length, 0, "还没写，下一步不亮");
    spy.lastWrite().onDone();
    assert.equal(spy.named("next").length, 1);
    assert.deepEqual(spy.named("next").at(-1).slice(1), []);
    assert.match(spy.lastLead(), say === en ? /Noted\. Next/ : /记下了。下一页/);
    // 写好了再动一次滑杆：手写区不重开，下一步不重复解锁
    dom.el("density").value = "110"; dom.el("density").oninput();
    assert.equal(spy.named("write").length, 1);
    assert.equal(spy.named("next").length, 1);
    // 复位只清画面，不抹掉「见过」
    dom.el("reset").onclick();
    assert.equal(dom.el("density").value, 92);
    assert.equal(dom.el("observation").textContent, "");
    assert.ok(!dom.el("cups").classes.has("mixed"));
    assert.deepEqual(state.tried, { float: true, suspend: true, sink: true });
    if (say === en) englishOnly(spy);
  }
});

test("第 2 页：回到这页，做过的实验按滑杆位置原样放回（滑杆在、观察句在、手写区开）；旧存档缺 tried 不抛错", () => {
  const spy = spyShell(), { dom, lesson } = page(1, zh, { tried: { float: true, suspend: true, sink: true } }, spy);
  dom.el("density").value = "92";
  withDocument(() => lesson.init());
  assert.deepEqual(spy.shownSteps(), ["density"]);
  assert.match(dom.el("observation").textContent, /^0\.92 倍水的密度 · 浮在水面，仍然没有溶解。$/);
  assert.ok(dom.el("cups").classes.has("mixed"));
  assert.equal(spy.named("write").length, 1);
  assert.match(spy.lastLead(), /浮、悬、沉都见过了/);
  // 只做过一部分的存档：滑杆在，手写区不开
  const part = spyShell(), half = page(1, zh, { tried: { float: true } }, part);
  half.dom.el("density").value = "92";
  withDocument(() => half.lesson.init());
  assert.deepEqual(part.shownSteps(), ["density"]);
  assert.equal(part.named("write").length, 0);
  assert.match(part.lastLead(), /拖动滑杆/);
  // 旧存档：不抛错，当作没做过
  const old = spyShell(), legacy = page(1, zh, {}, old);
  withDocument(() => legacy.lesson.init());
  assert.deepEqual(old.shownSteps(), []);
  assert.equal(old.named("write").length, 0);
});

test("第 3 页：点一下不算转过；转一次之后朝向判定句写出、阿伦尼乌斯折叠卡才出现、手写区才开；写完下一步才亮", () => {
  for (const say of [zh, en]) {
    const spy = spyShell(), { dom, state, lesson } = page(2, say, {}, spy);
    withDocument(() => lesson.init());
    assert.equal(spy.named("write").length, 0, "还没转，手写区不出现");
    assert.deepEqual(spy.shownSteps(), [], "折叠卡藏着");
    assert.match(spy.lastLead(), say === en ? /Turn a circled water molecule/ : /转动虚线圈里的水分子/);
    // 在圆心点一下（没有转动）：不算转过
    noWait(() => drag(dom.el("molecules"), [283, 165], [283, 165]));
    assert.equal(state.turned, undefined);
    assert.deepEqual(spy.shownSteps(), []);
    assert.equal(spy.named("write").length, 0);
    // 真转一下：把 Na⁺ 侧圈中的水分子拨到侧面再松笔
    noWait(() => drag(dom.el("molecules"), [323, 165], [283, 205]));
    assert.equal(state.turned, true);
    assert.equal(dom.el("orientation").textContent, say === en ? "On release, water tends to turn to a more favorable orientation." : "松笔后，水分子会转回更有利的朝向。", "朝向判定句由 orient 写出");
    assert.deepEqual(spy.shownSteps(), ["arrhenius"], "折叠卡紧跟着出现");
    assert.equal(spy.named("write").length, 1, "转过之后手写区才开");
    assert.equal(spy.lastWrite().prompt, say === en ? "Draw water and mark the end nearest Na⁺." : "画一个水分子，标出靠近 Na⁺ 的一端。");
    assert.match(spy.lastLead(), say === en ? /turned back to where it started/ : /转回了原来的朝向/);
    assert.equal(spy.named("next").length, 0, "还没写，下一步不亮");
    spy.lastWrite().onDone();
    assert.equal(spy.named("next").length, 1);
    assert.deepEqual(spy.named("next").at(-1).slice(1), []);
    assert.match(spy.lastLead(), say === en ? /Noted\. Next/ : /记下了。下一页/);
    // 再转一次：不重复打开手写区
    noWait(() => drag(dom.el("molecules"), [503, 165], [463, 205]));
    assert.equal(spy.named("write").length, 1);
    if (say === en) englishOnly(spy);
  }
});

test("第 3 页：回到这页，转过的折叠卡在、手写区开；旧存档缺 turned 不抛错", () => {
  const spy = spyShell(), { lesson } = page(2, zh, { turned: true }, spy);
  withDocument(() => lesson.init());
  assert.deepEqual(spy.shownSteps(), ["arrhenius"]);
  assert.equal(spy.named("write").length, 1);
  assert.match(spy.lastLead(), /转回了原来的朝向/);
  const old = spyShell(), legacy = page(2, zh, {}, old);
  withDocument(() => legacy.lesson.init());
  assert.deepEqual(old.shownSteps(), []);
  assert.equal(old.named("write").length, 0);
  assert.match(old.lastLead(), /转动虚线圈里的水分子/);
});

test("第 4 页：一进页面就写两句话；写好了提示与「保留这条提示」才出现，下一步才亮；旧存档里保留过的提示回到这页照样看得见", () => {
  for (const say of [zh, en]) {
    const spy = spyShell(), { dom, state, ctx, renders, lesson } = page(3, say, {}, spy);
    lesson.init();
    assert.equal(spy.named("write").length, 1, "一进页面就打开手写区");
    assert.equal(spy.lastWrite().prompt, say === en ? "Finish both sentences in your own words." : "用自己的话完成两句话。");
    assert.deepEqual(spy.shownSteps(), [], "提示与「保留这条提示」藏着，先让学生自己写");
    assert.equal(spy.named("next").length, 0);
    assert.match(spy.lastLead(), say === en ? /Finish both sentences/ : /完成上面两句话/);
    spy.lastWrite().onDone();
    assert.deepEqual(spy.shownSteps(), ["hint"]);
    assert.equal(spy.named("next").length, 1);
    assert.deepEqual(spy.named("next").at(-1).slice(1), []);
    assert.match(spy.lastLead(), say === en ? /Your explanation is noted/ : /解释记下了/);
    // 「保留这条提示」照旧：记进存档并重渲染，提示由虚线框变成实线红框
    dom.el("keep").onclick();
    assert.equal(state.kept, true);
    assert.equal(renders.length, 1);
    assert.match(chemistry(ctx).html, /<p class="suggestion kept" data-step="hint" hidden>/);
    assert.ok(chemistry(ctx).html.includes(say === en ? "Undo keep" : "撤回提示"));
    if (say === en) englishOnly(spy);
  }
  // 旧存档：保留过提示、但按旧流程没写过
  const old = spyShell(), kept = page(3, zh, { kept: true }, old);
  kept.lesson.init();
  assert.deepEqual(old.shownSteps(), ["hint"], "保留过的提示照样看得见");
  assert.equal(old.named("write").length, 1);
  assert.equal(old.named("next").length, 0);
  // 旧存档什么都没有：不抛错
  const blank = spyShell(), fresh = page(3, zh, {}, blank);
  fresh.lesson.init();
  assert.deepEqual(blank.shownSteps(), []);
  assert.equal(blank.named("write").length, 1);
});

test("第 5 页：回看第 4 页笔迹放最上面；第一题进页面就在，答过一题下一题才出；三题都答过结果句才出、手写区才开（不看对错）；写完亮「打印笔记」", () => {
  const spy = spyShell(), dom = fakeDom();
  // 三题各两个选项的按钮（真页面里由 document.querySelectorAll("[data-q]") 找到）
  const quizButtons = (d) => [0, 1, 2].flatMap((q) => [0, 1].map((a) => { const b = d.make(""); b.dataset = { q: String(q), a: String(a) }; return b; }));
  const buttons = quizButtons(dom);
  let ctx, lesson;
  // 真外壳点答案后会 save + render（重画整页再进 init）；这里照样子重放
  const rerender = () => { lesson = chemistry(ctx); withDocument(() => lesson.init(), { quizButtons: buttons }); };
  ctx = { state: { page: 4, ink: [[], [], [], [[1, 2]], []] }, save() {}, render: rerender, $: (id) => dom.el(id), say: zh, shell: spy.shell };
  lesson = chemistry(ctx);
  assert.match(lesson.html, /^<div class="recall"><small>我的解释<\/small><canvas class="hand" data-hand="3"><\/canvas><\/div>/, "第 4 页的笔迹带标签放在最上面");
  withDocument(() => lesson.init(), { quizButtons: buttons });
  assert.ok(dom.el("cups").classes.has("mixed"));
  assert.deepEqual(spy.shownSteps(), [], "第 2、3 题与结果句都藏着");
  assert.equal(spy.named("write").length, 0, "还没答完，手写区不出现");
  assert.equal(spy.named("next").length, 0);
  assert.match(spy.lastLead(), /选一个答案。答过一题，下一题才会出现/);
  assert.match(lesson.html, /<div><div class="quiz">/, "第 1 题进页面就在，不带 data-step");
  // 不看对错：第 0 题选错 → 第 1 题出现
  buttons[1].onclick();
  assert.deepEqual(ctx.state.answers, [1]);
  assert.deepEqual(spy.shownSteps(), ["q1"]);
  assert.equal(spy.named("write").length, 0);
  buttons[3].onclick();   // 第 1 题选错 → 第 2 题出现
  assert.deepEqual(ctx.state.answers, [1, 1]);
  assert.deepEqual(spy.shownSteps(), ["q1", "q2"]);
  assert.equal(spy.named("write").length, 0, "还差一题，手写区不出现");
  assert.match(spy.lastLead(), /选一个答案/);
  buttons[4].onclick();   // 第 2 题选对 → 结果句出现，手写区打开
  assert.deepEqual(ctx.state.answers, [1, 1, 0]);
  assert.deepEqual(spy.shownSteps(), ["q1", "q2", "result"]);
  assert.match(lesson.html, /<p class="result" data-step="result" hidden>1 \/ 3 · 溶解、分层、乳化是三件不同的事。<\/p>/);
  assert.equal(spy.named("write").length, 1, "三题都答过（不看对错），手写区这才打开");
  assert.equal(spy.lastWrite().prompt, "用一句话向同学解释。");
  assert.equal(spy.named("next").length, 0, "还没写，打印不亮");
  assert.match(spy.lastLead(), /三题都答过了。用一句话向同学解释你的笔记/);
  spy.lastWrite().onDone();
  assert.deepEqual(spy.named("next").at(-1).slice(1), ["print"], "存的是键不是文案，按钮上的字渲染时现算");
  assert.equal(nextLabel("print", en), "Print notes");
  assert.match(spy.lastLead(), /写好了。可以把这份笔记打印出来，或存成 PDF/);
  // 回到这页（三题都答过）：答过的题与结果句原样放回，手写区开
  const back = spyShell(), bdom = fakeDom(), bbuttons = quizButtons(bdom);
  const again = page(4, zh, { answers: [0, 1, 1], ink: [[], [], [], [[1, 2]], []] }, back);
  withDocument(() => again.lesson.init(), { quizButtons: bbuttons });
  assert.deepEqual(back.shownSteps(), ["q1", "q2", "result"]);
  assert.equal(back.named("write").length, 1);
  assert.match(back.lastLead(), /三题都答过了/);
  // 只答了一部分的存档：第 2 题出，第 3 题与结果句不出
  const part = spyShell(), half = page(4, zh, { answers: [0] }, part), hbuttons = quizButtons(half.dom);
  withDocument(() => half.lesson.init(), { quizButtons: hbuttons });
  assert.deepEqual(part.shownSteps(), ["q1"]);
  assert.equal(part.named("write").length, 0);
  // 没写过第 4 页就不放回看块；旧存档缺 answers 不抛错
  const blank = spyShell(), fresh = page(4, zh, {}, blank);
  assert.ok(!fresh.lesson.html.includes("recall"));
  withDocument(() => fresh.lesson.init());
  assert.deepEqual(blank.shownSteps(), []);
  assert.equal(blank.named("write").length, 0);
});

test("water.js 的手势信号：没传 onEvent 时一切照旧；传了就按动作送出 salt / oil / both / stirOil / turn，说明文字与动画次数不变", () => {
  const benchRun = (hook) => withDocument(() => {
    const dom = fakeDom(), events = [];
    mix({ $: (id) => dom.el(id), say: zh, eink: false, ...(hook ? { onEvent: (type, info) => events.push([type, info]) } : {}) });
    drag(dom.el("bench"), [201, 55], [201, 250]);   // 盐入左杯
    drag(dom.el("bench"), [201, 55], [599, 250]);   // 盐入右杯
    drag(dom.el("bench"), [201, 55], [201, 250]);   // 左杯已经有盐：不算新事件
    drag(dom.el("bench"), [201, 300], [201, 300]);  // 搅盐（没有油）：不是搅油
    drag(dom.el("bench"), [350, 300], [350, 300]);  // 左杯右缘（判定区 201±150）：搅左杯的盐，不是搅油
    drag(dom.el("bench"), [400, 300], [400, 300]);  // 两杯之间：没落在杯里
    dom.el("testBoth").onclick();                   // 同时放入
    drag(dom.el("bench"), [599, 300], [599, 300]);  // 搅右杯的油
    drag(dom.el("bench"), [201, 300], [201, 300]);  // 搅左杯的盐
    return { events, note: dom.el("benchNote").textContent, animated: dom.animated.length, oils: dom.el("liquid599").children.filter((c) => c.classes.has("slick")).length };
  });
  const hooked = benchRun(true), plain = benchRun(false);
  assert.deepEqual(hooked.events, [["salt", { cup: 0 }], ["salt", { cup: 1 }], ["salt", { cup: 0 }], ["oil", { cup: 1 }], ["both", undefined], ["stirOil", { cup: 1 }]]);
  assert.equal(plain.events.length, 0);
  assert.equal(plain.note, hooked.note);
  assert.equal(plain.animated, hooked.animated);
  assert.equal(hooked.oils, 1, "返回值与画面都没变：右杯一层油膜");
  const turnRun = (hook) => withDocument(() => {
    const dom = fakeDom(), events = [];
    orient({ $: (id) => dom.el(id), say: zh, eink: false, ...(hook ? { onEvent: (type, info) => events.push([type, info]) } : {}) });
    noWait(() => drag(dom.el("molecules"), [283, 165], [283, 165]));      // Na⁺ 侧点一下：不算
    noWait(() => drag(dom.el("molecules"), [653, 165], [653, 165]));      // Cl⁻ 侧圈心点一下：不算
    noWait(() => drag(dom.el("molecules"), [323, 165], [283, 205]));      // Na⁺ 侧真转一下
    return { events, note: dom.el("orientation").textContent };
  });
  const turned = turnRun(true), turnedPlain = turnRun(false);
  assert.deepEqual(turned.events, [["turn", { cx: 175 }]]);
  assert.equal(turnedPlain.events.length, 0);
  assert.equal(turnedPlain.note, turned.note);
});
