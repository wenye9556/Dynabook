// 逐步呈现外壳的打磨（r7/lesson-steps-polish）：键盘可达、本地朗读、常驻播报区、「先说再写」。
// 与 test/lesson-steps.test.mjs 同一做法（假 DOM 直接重放）；只追加新行为，不改既有断言。
// 末尾一组用例用较完整的假 DOM 直接跑 seminar.js 的 mount()：锁住外壳的真实路径（render → 揭示 → 门控 → 回执 → 朗读按钮）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { rome } from "../public/rome.js";
import { localVoice, announcer } from "../public/seminar.js";

const read = (f) => fs.readFileSync(new URL("../public/" + f, import.meta.url), "utf8");
const zh = (z) => z, en = (_, e) => e;
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
// 红线 11：新增文案里不该出现的技术词（朗读叫「读给我听」，不提语音、合成、引擎）
const TECHY = /\b(json|api|http|status|code|server|request|endpoint|localStorage|voice|speech|tts)\b|字段|协议|状态码|接口|请求|模型|语音|合成/i;

// 较完整的假 DOM：能派发事件（fire）、记焦点（focus → activeElement）、带 dataset / attrs / classList(Set)、数 textContent 写了几次
function fakeDoc() {
  const doc = { activeElement: null, created: [], els: new Map() };
  const ctx2d = { clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} };
  doc.el = (id) => {
    if (doc.els.has(id)) return doc.els.get(id);
    const classes = new Set();
    const el = {
      id, innerHTML: "", hidden: false, onclick: null, attrs: {}, dataset: {}, handlers: {}, children: [], writes: [],
      classList: {
        add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle: (c, on) => { if (on === undefined) classes.has(c) ? classes.delete(c) : classes.add(c); else on ? classes.add(c) : classes.delete(c); },
      },
      classes,
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; }, removeAttribute(k) { delete this.attrs[k]; },
      addEventListener(t, fn) { (this.handlers[t] ??= []).push(fn); },
      fire(t, ev = {}) { for (const fn of this.handlers[t] || []) fn({ preventDefault() {}, ...ev }); },
      focus() { doc.activeElement = this; }, scrollIntoView() {}, append() {},
      getContext() { return ctx2d; }, querySelectorAll() { return []; }, querySelector() { return null; },
      // Element.matches 的最小替身：只认外壳那条「可聚焦」选择器里的 [tabindex]
      matches: (sel) => sel.includes("[tabindex]") && el.attrs.tabindex === "0",
      // 手势要用的 SVG 几何（gesture() 把指针坐标换算到 viewBox）
      createSVGPoint() { const p = { x: 0, y: 0 }; p.matrixTransform = () => ({ x: p.x, y: p.y }); return p; },
      getScreenCTM() { return { inverse() { return {}; } }; }, setPointerCapture() {},
    };
    Object.defineProperty(el, "textContent", { get: () => el._text ?? "", set: (v) => { el._text = String(v); el.writes.push(el._text); } });
    doc.els.set(id, el);
    return el;
  };
  return doc;
}
// 临时换掉全局（document / window / matchMedia …），用完原样放回
const withGlobals = async (globals, fn) => {
  const g = globalThis, prev = {};
  for (const [k, v] of Object.entries(globals)) { prev[k] = g[k]; g[k] = v; }
  try { return await fn(); } finally { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete g[k]; else g[k] = v; } }
};
const spyShell = ({ done = false } = {}) => {
  const calls = [];
  const shell = { lead: (t) => calls.push(["lead", t]), show: (...a) => calls.push(["show", ...a]), next: (...a) => calls.push(["next", ...a]), done: () => done, write: (o) => calls.push(["write", o]) };
  const named = (n) => calls.filter((c) => c[0] === n);
  return { shell, calls, named, shownSteps: () => named("show").map((c) => c[1]), lastLead: () => named("lead").at(-1)?.[1] };
};
// 历史课某一页 + 较完整的假 DOM（点选按钮的 children 已配好）；调用方自己 lesson.init()
const page = (n, say, state = {}, spy = spyShell()) => {
  const doc = fakeDoc();
  const row = n === 0 ? "guessRow" : "questions";
  if (n === 0 || n === 1) doc.el(row).children = [doc.el(row + 0), doc.el(row + 1), doc.el(row + 2)];
  const ctx = { state: { page: n, ink: [[], [], [], [], []], ...state }, save() {}, render() {}, $: (id) => doc.el(id), say, shell: spy.shell };
  return { doc, state: ctx.state, spy, lesson: rome(ctx) };
};

// ───────── 本机朗读：只认装在本机的语音 ─────────
const voice = (lang, local = true) => ({ lang, localService: local });
const synthWith = (voices) => ({ getVoices: () => voices });

test("localVoice：只认 localService===true 且语言对得上的语音；语言完全相同的优先，其次同一语系（zh → zh-CN / zh-TW，en → en-GB）", () => {
  assert.equal(localVoice("zh", synthWith([voice("zh-CN", false), { lang: "zh-CN" }, voice("zh-TW"), voice("en-US")]))?.lang, "zh-TW", "网络语音与没写 localService 的都不认");
  assert.equal(localVoice("zh", synthWith([voice("zh-CN"), voice("zh-TW")]))?.lang, "zh-CN", "同一语系里先到先得");
  assert.equal(localVoice("zh-CN", synthWith([voice("zh-TW"), voice("zh-CN")]))?.lang, "zh-CN", "语言完全相同优先");
  assert.equal(localVoice("en", synthWith([voice("zh-CN"), voice("en-GB", false), voice("en_US")]))?.lang, "en_US", "英文界面不认中文语音；下划线写法也算");
  assert.equal(localVoice("en", synthWith([voice("en-GB"), voice("en-AU")]))?.lang, "en-GB");
  assert.equal(localVoice("fr", synthWith([voice("zh-CN"), voice("en-US")])), null, "没有这种语言就不凑合");
});

test("localVoice：列表为空 / 没有匹配 / 只有网络语音 / 浏览器不支持 / 取语音时抛错 → 一律 null（朗读按钮整个不出现）", () => {
  assert.equal(localVoice("zh", synthWith([])), null);
  assert.equal(localVoice("zh", synthWith([voice("en-US")])), null);
  assert.equal(localVoice("zh", synthWith([voice("zh-CN", false)])), null, "只有网络语音时不算有");
  assert.equal(localVoice("zh", undefined), null, "浏览器不支持 speechSynthesis");
  assert.equal(localVoice("zh", {}), null, "有对象但没有 getVoices");
  assert.equal(localVoice("zh", { getVoices() { throw new Error("not allowed"); } }), null, "取语音时抛错也静默");
  assert.equal(localVoice("zh", { getVoices: () => null }), null);
  assert.equal(localVoice("", synthWith([voice("zh-CN")])), null, "没给语言不乱配");
});

// ───────── 第 1 页：键盘划像与键盘点卡 ─────────
test("第 1 页：肖像是可聚焦的按钮（中英各一个名字）；Enter / 空格 = 划一道穿过肖像的红杠，三张卡随后出现；只有键盘路径把焦点交给第一张卡", () => {
  assert.match(page(0, zh).lesson.html, /<g id="person" tabindex="0" role="button" aria-label="划掉凯撒">/);
  assert.match(page(0, en).lesson.html, /<g id="person" tabindex="0" role="button" aria-label="Strike out Caesar">/);
  const { doc, state, spy, lesson } = page(0, zh);
  lesson.init();
  const person = doc.el("person"), cards = [0, 1, 2].map((i) => doc.el("cause" + i));
  assert.equal(person.attrs.tabindex, "0", "还没划：肖像在 Tab 顺序里（role 与名字在 HTML 里，见上面的断言）");
  for (const c of cards) { assert.equal(c.attrs.role, "button"); assert.equal(c.attrs.tabindex, "-1", "卡没出来之前不在 Tab 顺序里"); }
  // 别的键不算
  person.fire("keydown", { key: "a" }); person.fire("keydown", { key: "Tab" });
  assert.equal(state.struck, undefined);
  assert.equal(spy.shownSteps().length, 0);
  // Enter 划像：与手划同一个 strike()
  person.fire("keydown", { key: "Enter" });
  assert.equal(state.struck, true);
  assert.match(state.cross, /^M\d+ \d+ L\d+ \d+ L\d+ \d+$/, "红杠是一条穿过肖像的折线，留在纸上");
  assert.equal(doc.el("cross").attrs.d, state.cross, "键盘划的那道立刻上纸，不用等重渲染");
  assert.ok(doc.el("puzzle").classes.has("struck"));
  assert.deepEqual(spy.shownSteps(), ["cause0", "cause1", "cause2", "tools"]);
  assert.deepEqual(spy.named("show")[0].slice(1), ["cause0", 0, { focus: true }], "键盘触发：第一张卡揭示时把焦点挪过去");
  assert.deepEqual(spy.named("show").slice(1).map((c) => c[3]), [undefined, undefined, undefined], "后两张卡与小链接不抢");
  assert.equal(person.attrs.tabindex, "-1", "划过之后肖像不再是按钮（再按没有意义）");
  for (const c of cards) assert.equal(c.attrs.tabindex, "0", "卡出来了，进 Tab 顺序");
  // 再按一次：不重复划
  person.fire("keydown", { key: " " });
  assert.equal(spy.shownSteps().length, 4);
  // 「重划一次」之后肖像恢复成按钮，空格同样能划
  doc.el("restore").onclick();
  assert.equal(person.attrs.tabindex, "0");
  person.fire("keydown", { key: " " });
  assert.equal(state.struck, true);
  assert.equal(state.cardsOut, true);
  assert.equal(doc.el("cross").attrs.d, state.cross);
});

test("第 1 页：手划（指针）不传 focus，鼠标用户不被抢焦点；「重划一次」从键盘上点时把焦点送回肖像", () => {
  const { doc, state, spy, lesson } = page(0, zh);
  lesson.init();
  const svg = doc.el("puzzle");
  const event = (type, x, y) => ({ type, pointerId: 1, button: 0, clientX: x, clientY: y, preventDefault() {} });
  svg.onpointerdown(event("pointerdown", 300, 108)); svg.onpointermove(event("pointermove", 500, 108)); svg.onpointerup(event("pointerup", 500, 108));
  assert.equal(state.struck, true);
  assert.ok(spy.named("show").every((c) => c[3] === undefined), "指针路径不传 {focus}");
  doc.el("restore").onclick({ detail: 1 });
  assert.equal(doc.activeElement, null, "鼠标点的：不挪焦点");
  doc.el("restore").onclick({ detail: 0 });
  assert.equal(doc.activeElement, doc.el("person"), "键盘点的（click 的 detail 为 0）：焦点回到肖像");
});

test("第 1 页：问题卡是按钮，Enter / 空格 = 点开；被选中的那张 aria-pressed=true，其余 false；带 on 的卡进 Tab 顺序", () => {
  for (const say of [zh, en]) {
    const { doc, state, spy, lesson } = page(0, say, { struck: true, cross: "M1 1 L2 2" });
    lesson.init();
    const card = (i) => doc.el("cause" + i);
    for (let i = 0; i < 3; i++) assert.equal(card(i).attrs.role, "button");
    assert.equal(card(1).attrs.tabindex, "-1", "外壳还没放回（没有 on）时不进 Tab 顺序");
    card(1).fire("keydown", { key: "Enter" });
    assert.equal(state.factor, 1, "choose(1)");
    assert.equal(state.sawCause, true);
    assert.deepEqual([0, 1, 2].map((i) => card(i).attrs["aria-pressed"]), ["false", "true", "false"]);
    assert.ok(card(1).classes.has("chosen") && !card(0).classes.has("chosen"));
    assert.equal(spy.named("write").length, 1, "点开一张卡手写区才出现");
    card(2).fire("keydown", { key: " " });
    assert.equal(state.factor, 2);
    card(2).fire("keydown", { key: "Escape" });
    assert.equal(state.factor, 2, "别的键不算");
    if (say === en) assert.equal(CJK.test(doc.el("clue").textContent), false, "英文界面的卡片解释里没有中文");
  }
  // 已划过的存档：外壳放回时卡带 on → 进 Tab 顺序
  const seen = page(0, zh, { struck: true, cross: "M1 1 L2 2" });
  for (let i = 0; i < 3; i++) seen.doc.el("cause" + i).classes.add("on");
  seen.lesson.init();
  assert.deepEqual([0, 1, 2].map((i) => seen.doc.el("cause" + i).attrs.tabindex), ["0", "0", "0"]);
});

test("第 1 页：回到已选过卡的存档，aria-pressed 跟着存档放回", () => {
  const { doc, lesson } = page(0, zh, { struck: true, cross: "M1 1 L2 2", sawCause: true, factor: 2 });
  lesson.init();
  assert.deepEqual([0, 1, 2].map((i) => doc.el("cause" + i).attrs["aria-pressed"]), ["false", "false", "true"]);
});

// ───────── 常驻播报区 ─────────
test("announcer：sr-only 播报区只建一次、挂在 body 下、aria-live=polite；文字没变不重复写", () => {
  const doc = fakeDoc();
  doc.body = { appended: [], append(el) { this.appended.push(el); } };
  doc.createElement = () => { const el = doc.el("live"); doc.created.push(el); return el; };
  const say = announcer(doc);
  assert.equal(doc.created.length, 1, "创建时就建好（空着），不等第一句话");
  const live = doc.created[0];
  assert.equal(doc.body.appended[0], live, "挂在 body 下：不随 #board 的 innerHTML 重建");
  assert.equal(live.className, "sr-only");
  assert.equal(live.attrs["aria-live"], "polite");
  say("划掉凯撒"); say("划掉凯撒"); say("人没了");
  assert.deepEqual(live.writes, ["划掉凯撒", "人没了"], "同一句只写一次");
});

test("announcer：建不出元素 / 没有 body 时静默，不抛错", () => {
  assert.doesNotThrow(() => announcer({ createElement() { throw new Error("no doc"); } })("x"));
  const doc = fakeDoc();
  doc.createElement = () => doc.el("live");
  assert.doesNotThrow(() => announcer(doc)("x"), "没有 body");
  assert.doesNotThrow(() => announcer({ createElement: () => ({ setAttribute() { throw new Error("nope"); } }) })("x"));
});

// ───────── 文案与标记（源码层） ─────────
test("外壳：#lead 不再带 aria-live（播报交给常驻区），旁边一个默认 hidden 的「读给我听」（data-speak）；西塞罗回答旁「听他说」同理；时间线提示也主动播报", () => {
  const seminar = read("seminar.js"), romeSrc = read("rome.js"), republicSrc = read("republic.js");
  assert.match(seminar, /<p class="lead" id="lead">\$\{lesson\.guide\}<\/p><button class="link" type="button" data-speak="#lead" aria-label="\$\{say\("读给我听","Read aloud"\)\}" hidden>\$\{say\("读给我听","Read aloud"\)\}<\/button>/);
  assert.doesNotMatch(seminar, /id="lead"[^>]*aria-live/, "#lead 自己不带 aria-live，免得念两遍");
  assert.match(romeSrc, /<div class="read-row"><p id="voice" aria-live="polite">.*?<\/p><button class="link" type="button" data-speak="#voice" aria-label="\$\{s\("听他说","Hear him"\)\}" hidden>\$\{s\("听他说","Hear him"\)\}<\/button><\/div>/);
  assert.match(republicSrc, /<p id="clue" class="result" aria-live="polite"><\/p>/, "#clue 的 aria-live 保持");
  assert.match(republicSrc, /<p id="dateHint" class="result" aria-live="polite"><\/p>/, "时间线的提示也主动播报");
  for (const [z, e] of [["读给我听", "Read aloud"], ["听他说", "Hear him"], ["划掉凯撒", "Strike out Caesar"]]) {
    assert.ok(`${seminar}${romeSrc}${republicSrc}`.includes(`("${z}","${e}")`), `${z} 中英成对`);
    assert.doesNotMatch(z + e, TECHY, `${z}：学习者语言`);
  }
  for (const say of [zh, en]) {
    const html = rome({ state: { page: 1, ink: [[], [], [], [], []] }, say, $: fakeDoc().el, save() {}, render() {} }).html;
    assert.ok(html.includes(say === en ? ">Hear him</button>" : ">听他说</button>"));
    if (say === en) assert.equal(CJK.test(html), false, "英文第 2 页零中文");
  }
  const css = read("lab.css");
  assert.match(css, /\.sr-only\{position:absolute;width:1px;height:1px;[^}]*clip-path:inset\(50%\)/);
  assert.match(css, /#person:focus-visible,#puzzle \.cause:focus-visible\{outline:/, "键盘焦点落上去看得见");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}([^0-9a-zA-Z_-]|$)/, "lab.css 仍然没有颜色字面值");
});

test("「先说给同桌听，再写下来」：西塞罗页写问题前、第 5 页连线后手写区打开时各多这半句（同一段，只提一次）；问过 / 写完之后不再提", () => {
  for (const say of [zh, en]) {
    const extra = say === en ? "Say it to your neighbour first, then write." : "先说给同桌听，再写下来。";
    // 西塞罗页：写之前
    const before = page(1, say);
    before.lesson.init();
    const first = before.spy.lastLead();
    assert.ok(first.startsWith(say === en ? "Cicero, a senator." : "西塞罗，元老院的一员。"), "接在该步那句话后面");
    assert.ok(first.endsWith(extra), first);
    assert.equal(first.split(extra).length, 2, "只提一次");
    // 问过之后回到这页：不再提
    const asked = page(1, say, { asked: 1 });
    asked.lesson.init();
    assert.equal(asked.spy.lastLead().includes(extra), false);
    // 第 5 页：没连线不提；连了线、手写区开了才提；写完不提
    const blank = page(4, say);
    blank.lesson.init();
    assert.equal(blank.spy.lastLead().includes(extra), false, "还没连线、手写区没开");
    assert.equal(blank.spy.named("write").length, 0);
    const linked = page(4, say, { links: [0, 1] });
    linked.lesson.init();
    assert.ok(linked.spy.lastLead().endsWith(extra), linked.spy.lastLead());
    assert.equal(linked.spy.named("write").length, 1, "连线后手写区打开");
    const finished = page(4, say, { links: [0, 1] }, spyShell({ done: true }));
    finished.lesson.init();
    assert.equal(finished.spy.lastLead().includes(extra), false, "写完就不提了");
    assert.doesNotMatch(extra, TECHY);
    if (say === en) assert.equal(CJK.test(first + linked.spy.lastLead()), false, "英文界面零中文");
  }
  assert.ok(read("rome.js").includes('s("先说给同桌听，再写下来。","Say it to your neighbour first, then write.")'));
});

test("第 5 页：回看块的两块手写有按页算的无障碍名称（最初的猜想 / 我的关键词），按「图片」报给读屏", async () => {
  for (const say of [zh, en]) {
    const { doc, state } = page(4, say, { links: [0] });
    const canvases = [doc.el("c0"), doc.el("c2")];
    canvases[0].dataset.hand = "0"; canvases[1].dataset.hand = "2";
    const document = { querySelectorAll: (sel) => (sel === "[data-hand]" ? canvases : []) };
    await withGlobals({ document }, async () => rome({ state, save() {}, render() {}, $: (id) => doc.el(id), say, shell: spyShell().shell }).init());
    assert.deepEqual(canvases.map((c) => c.attrs.role), ["img", "img"]);
    assert.deepEqual(canvases.map((c) => c.attrs["aria-label"]), say === en ? ["First prediction (handwritten)", "My keywords (handwritten)"] : ["最初的猜想（手写）", "我的关键词（手写）"]);
    for (const c of canvases) assert.doesNotMatch(c.attrs["aria-label"], TECHY);
  }
});

// ───────── 外壳真实路径：直接跑 seminar.js 的 mount() ─────────
// 浏览器级用例（无头 Edge + CDP）这套 harness 太重（起服务、起浏览器、最小 CDP 客户端约 100 行），这里不起浏览器：
// 用较完整的假 DOM 把 mount() 的 render → 揭示 → 门控 → 回执 → 朗读按钮这条真路径走一遍；布局、真焦点、语音显隐留给集成人在浏览器里走查。
const STROKE = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12]];
const INK = [[STROKE, STROKE], [], [], [], []];   // 两笔各 6 个点：够「写好了」的门槛
const fresh = () => ({ page: 0, ink: [[], [], [], [], []] });
// 装好假环境 → mount() → 跑 body，最后把全局原样放回（外壳的函数在调用时才找 document / matchMedia，所以 body 也要在环境里跑）
async function withBoot(state, { lang = "zh", voices = [], reduce = true, supported = true } = {}, body) {
  const doc = fakeDoc();
  doc.body = { classList: { contains: () => false }, appended: [], append(el) { this.appended.push(el); } };
  doc.createElement = () => { const el = doc.el("live"); doc.created.push(el); return el; };
  doc.querySelectorAll = () => [];
  doc.addEventListener = () => {};
  const pagehide = [];
  const window = { scrollTo() {}, addEventListener(t, fn) { if (t === "pagehide") pagehide.push(fn); } };
  const synth = supported ? { cancels: 0, spoken: [], voices, listeners: {}, getVoices() { return this.voices; }, cancel() { this.cancels++; }, speak(u) { this.spoken.push(u); }, addEventListener(t, fn) { this.listeners[t] = fn; } } : undefined;
  class Utterance { constructor(text) { this.text = text; } }
  // #board 只认外壳问的两种选择器：[data-step="causeN"] 与 [data-speak]（后者是 innerHTML 里那个「读给我听」的替身）
  const readButton = doc.el("readLead");
  readButton.dataset.speak = "#lead";
  const board = doc.el("board");
  board.querySelectorAll = (sel) => {
    const m = /^\[data-step="(cause\d)"\]$/.exec(sel);
    if (m) return [doc.el(m[1])];
    return sel === "[data-speak]" ? [readButton] : [];
  };
  board.querySelector = (sel) => board.querySelectorAll(sel)[0] || null;
  doc.el("guessRow").children = [doc.el("g0"), doc.el("g1"), doc.el("g2")];
  const $ = (id) => doc.el(id), say = (z, e) => (lang === "en" ? e : z);
  const mod = await import("../public/seminar.js");
  return withGlobals({ document: doc, window, localStorage: { getItem: () => JSON.stringify(state), setItem() {} }, matchMedia: () => ({ matches: reduce }), speechSynthesis: synth, SpeechSynthesisUtterance: supported ? Utterance : undefined }, async () => {
    await mod.mount("history", { $, say, eink: false });
    return body({ doc, synth, $, say, pagehide });
  });
}

test("外壳 mount()：老师的话同时写进 #lead 与常驻播报区（只建一个）；键盘 Enter 划像后三张卡带 on、焦点落在第一张卡", async () => {
  await withBoot(fresh(), {}, ({ doc, $ }) => {
    assert.equal(doc.created.length, 1, "常驻播报区只建一次");
    const live = doc.created[0];
    assert.equal(doc.body.appended[0], live);
    assert.equal(live.className, "sr-only");
    assert.equal(live.attrs["aria-live"], "polite");
    assert.match($("board").innerHTML, /<div class="read-row"><p class="lead" id="lead">划掉凯撒，共和国就能恢复吗？<\/p>/);
    assert.doesNotMatch($("board").innerHTML, /id="lead"[^>]*aria-live/);
    const firstLine = $("lead").textContent;
    assert.equal(live.textContent, firstLine, "老师的第一句话进播报区");
    assert.equal($("person").attrs.tabindex, "0");
    // 键盘划像：focus:true → 外壳把焦点挪到第一张卡
    $("person").fire("keydown", { key: "Enter" });
    for (const id of ["cause0", "cause1", "cause2"]) { assert.ok($(id).classes.has("on"), `${id} 揭示了`); assert.equal($(id).hidden, false); }
    assert.equal(doc.activeElement, $("cause0"), "键盘用户接着就能点卡");
    assert.equal($("tools").hidden, false, "降低动态效果下小链接立刻出现");
    // 点开一张卡：老师换句话，播报区跟着换；手写区打开
    $("cause0").fire("keydown", { key: "Enter" });
    assert.equal(live.textContent, $("lead").textContent);
    assert.notEqual(live.textContent, firstLine);
    assert.equal($("writing").hidden, false);
  });
});

test("外壳 mount()：「下一步」按钮的字随界面语言现算；重渲染不给 #writing 重加 step-in；点「写好了」后焦点在回执上；英文界面零中文", async () => {
  for (const lang of ["zh", "en"]) {
    const shown = ["cause0", "cause1", "cause2", "tools"];
    const saved = { page: 0, ink: INK, struck: true, cross: "M1 1 L2 2", sawCause: true, factor: 0, steps: { 0: { shown, opened: false, done: false, next: "ask" } } };
    await withBoot(saved, { lang, reduce: false }, ({ doc, $ }) => {
      const label = lang === "en" ? "Next: ask someone who was there" : "下一步：问问当时的人";
      const everything = () => $("board").innerHTML + $("controls").innerHTML + $("notes").innerHTML;
      assert.equal($("nextInline").textContent, label, "存的是键不是文案，渲染时现算");
      const writing = $("writing");
      assert.equal(writing.hidden, false);
      assert.ok(writing.classes.has("step-in"), "第一次打开手写区有入场动画");
      // 重渲染（「回到第一页」也走 render）：#writing 是重建过的节点，不该再带 step-in
      writing.classes.clear();
      $("restart").onclick();
      assert.equal($("writing").classes.has("step-in"), false, "重渲染不重播入场动画");
      assert.equal($("nextInline").textContent, label, "重渲染后按钮的字不变");
      assert.equal(doc.created[0].textContent, $("lead").textContent, "老师的话照旧进播报区");
      // 笔迹够了 →「写好了」亮；点了 → 焦点挪到回执
      assert.equal($("done").disabled, false, "笔迹够了，「写好了」才亮");
      $("done").onclick();
      assert.equal(doc.activeElement, $("receipt"), "「写好了」随即隐藏，焦点挪到回执上");
      assert.equal($("done").hidden, true);
      assert.match($("receipt").textContent, /^✓/);
      if (lang === "en") assert.equal(CJK.test(everything()), false, "英文界面零中文");
      else assert.equal(CJK.test(everything()), true, "中文界面");
    });
  }
});

test("外壳 mount()：有本机语音才出「读给我听」；绝不自动播；点了先 cancel 再 speak（语速稍慢、语言跟界面）；重渲染 / pagehide 都 cancel；语音列表变了按钮跟着显隐", async () => {
  const huihui = voice("zh-CN");
  await withBoot(fresh(), { voices: [huihui] }, ({ synth, $, pagehide }) => {
    assert.equal($("readLead").hidden, false, "有本机中文语音 → 按钮出现");
    assert.equal(synth.spoken.length, 0, "绝不自动播放");
    const before = synth.cancels;
    $("readLead").onclick();
    assert.equal(synth.cancels, before + 1, "点了先 cancel 再 speak");
    assert.equal(synth.spoken.length, 1);
    const [u] = synth.spoken;
    assert.equal(u.text, $("lead").textContent, "读的是当前这句");
    assert.equal(u.voice, huihui);
    assert.equal(u.lang, "zh-CN", "语言跟界面");
    assert.ok(u.rate > 0 && u.rate < 1, "语速稍慢");
    // 重渲染（翻页 / 回到第一页）：上一句不接着读
    const beforeRender = synth.cancels;
    $("restart").onclick();
    assert.equal(synth.cancels, beforeRender + 1, "重渲染时 cancel");
    // 页面隐藏 / 关闭
    const beforeHide = synth.cancels;
    assert.ok(pagehide.length > 0, "外壳在 pagehide 上挂了处理器");
    for (const fn of pagehide) fn();
    assert.ok(synth.cancels > beforeHide, "pagehide 时 cancel");
    // 语音列表变了（拔掉 / 装上）：按钮跟着显隐
    synth.voices = [];
    synth.listeners.voiceschanged();
    assert.equal($("readLead").hidden, true, "没有本机语音 → 按钮收起");
    synth.voices = [voice("en-US")];
    synth.listeners.voiceschanged();
    assert.equal($("readLead").hidden, true, "英文语音不给中文界面用");
    synth.voices = [huihui];
    synth.listeners.voiceschanged();
    assert.equal($("readLead").hidden, false);
  });
  await withBoot(fresh(), { lang: "en", voices: [voice("en-GB")] }, ({ synth, $ }) => {
    assert.equal($("readLead").hidden, false, "英文界面配英文语音");
    $("readLead").onclick();
    assert.equal(synth.spoken[0].lang, "en-GB");
    assert.equal(synth.spoken[0].text, $("lead").textContent);
  });
});

test("外壳 mount()：没有本机语音 / 浏览器不支持朗读 → 按钮整个不出现，页面照常工作、不报错", async () => {
  let firstLine;
  await withBoot(fresh(), { voices: [] }, ({ synth, $ }) => {
    assert.equal($("readLead").hidden, true, "没有语音就不出按钮（不占位）");
    assert.doesNotThrow(() => $("readLead").onclick(), "点了没语音就静默");
    assert.equal(synth.spoken.length, 0);
    firstLine = $("lead").textContent;
    assert.ok(firstLine.length > 0);
    $("person").fire("keydown", { key: "Enter" });
    assert.ok($("cause0").classes.has("on"), "没有朗读，键盘路径照常");
  });
  await withBoot(fresh(), { supported: false }, ({ doc, $ }) => {
    assert.equal($("readLead").hidden, true, "浏览器不支持 → 不出按钮");
    assert.doesNotThrow(() => $("readLead").onclick());
    assert.equal(doc.created.length, 1, "播报区照常建");
    assert.equal($("lead").textContent, firstLine);
  });
});
