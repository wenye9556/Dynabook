// 互动课逐步呈现 · 牛顿大炮（r7/lesson-steps-physics）：锁住「一关一屏、一次只给一步、写完才收、收了才出下一步」。
// 拍的顺序 / 每拍显示什么 / 每拍说什么 / 读存档都是 cannon.js 导出的纯函数，直接测；
// 再用最小假 DOM（含一个只认本课模板的极简 HTML 解析）把 mountCannon 整个跑一遍：画箭 → 飞 → 写 → 下一步，四拍走完再刷新回来。
// 不改既有断言；物理结论仍由 test/content-physics-chem.test.mjs / test/orbit.test.js 锁定，这里只管「什么时候出现什么」。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { nextBeat, opensWriting, controlsFor, beatLead, promptFor, receiptFor, nextHint, loadProgress, copy, mountCannon, STORAGE, LAST, PHASES } from "../public/cannon.js";
import { penUnit, origin } from "../public/orbit.js";
import { enoughInk } from "../public/seminar.js";

const zh = (z) => z, en = (_, e) => e;
const CJK = /[\u4e00-\u9fff]/;
const src = fs.readFileSync(new URL("../public/cannon.js", import.meta.url), "utf8");

// ---------- 纯函数：拍的状态机 ----------

test("拍的状态机：飞行结束开手写，写好了下一步亮，下一步 / 跳过进入下一拍；无效事件原样返回；走完四拍停在成果页", () => {
  const s0 = { beat: 0, phase: "fly" };
  assert.deepEqual(nextBeat(s0, "flight"), { beat: 0, phase: "write" }, "飞行结束 → 开手写");
  assert.deepEqual(nextBeat(s0, "written"), s0, "没飞就「写好了」不算");
  assert.deepEqual(nextBeat(s0, "next"), s0, "没写「下一步」不亮");
  const s1 = nextBeat(s0, "flight");
  assert.deepEqual(nextBeat(s1, "flight"), s1, "手写开着再飞一次，不退回也不跳拍");
  assert.deepEqual(nextBeat(s1, "next"), s1, "写好之前「下一步」无效");
  assert.deepEqual(nextBeat(s1, "written"), { beat: 0, phase: "ready" }, "写好了 → 下一步亮");
  const s2 = nextBeat(s1, "written");
  assert.deepEqual(nextBeat(s2, "flight"), s2);
  assert.deepEqual(nextBeat(s2, "written"), s2);
  assert.deepEqual(nextBeat(s2, "next"), { beat: 1, phase: "fly" }, "点下一步 → 下一拍从头走");
  assert.deepEqual(nextBeat(s1, "skip"), { beat: 1, phase: "fly" }, "手写开着也能跳过");
  assert.deepEqual(nextBeat(s0, "skip"), { beat: 1, phase: "fly" }, "没飞也能跳过：不想写的人不会被卡住");
  assert.equal(s0.beat, 0, "不改传入的对象");
  // 四拍走到头：第 4 拍写好点下一步 → 成果页；成果页上任何事件都停住
  let s = { beat: 0, phase: "fly" };
  for (let b = 0; b < 4; b++) { s = nextBeat(s, "flight"); s = nextBeat(s, "written"); s = nextBeat(s, "next"); }
  assert.deepEqual(s, { beat: LAST, phase: "ready" });
  for (const e of ["flight", "written", "next", "skip", "nonsense"]) assert.deepEqual(nextBeat(s, e), { beat: LAST, phase: "ready" });
  assert.deepEqual(nextBeat({ beat: 3, phase: "fly" }, "skip"), { beat: LAST, phase: "ready" });
});

test("每一拍里什么样的飞行算做完这一步：起步飞过就行；绕行要没落地；关引力要直线；逃逸要一去不回", () => {
  for (const k of ["hit", "circle", "ellipse", "wide", "escape", "straight", "return"]) assert.equal(opensWriting(0, k), true, "起步：" + k);
  for (const k of ["circle", "ellipse", "wide", "escape"]) assert.equal(opensWriting(1, k), true, "绕行：" + k);
  for (const k of ["hit", "straight", "return"]) assert.equal(opensWriting(1, k), false, "绕行：" + k + " 不算");
  assert.equal(opensWriting(2, "straight"), true);
  for (const k of ["hit", "circle", "ellipse", "wide", "escape", "return"]) assert.equal(opensWriting(2, k), false, "关引力：" + k);
  assert.equal(opensWriting(3, "escape"), true);
  for (const k of ["hit", "circle", "ellipse", "wide", "straight", "return"]) assert.equal(opensWriting(3, k), false, "逃逸：" + k + " 不算");
  assert.equal(opensWriting(3, undefined), false);
});

test("控件按拍出现：进页面什么控件都没有；暂停 / 重放 / 清空记录第 1 拍飞行后；显示方向第 2 拍写好后；地球引力第 3 拍；进度条第 4 拍逃逸后；成果最后一拍之后", () => {
  assert.deepEqual(controlsFor(0, "fly"), [], "一进页面只有地球、山、起点红圈与一句话");
  assert.deepEqual(controlsFor(0, "write"), ["flight"]);
  assert.deepEqual(controlsFor(0, "ready"), ["flight"]);
  assert.deepEqual(controlsFor(1, "fly"), ["flight"]);
  assert.deepEqual(controlsFor(1, "write"), ["flight"], "第 2 拍还没写好，显示方向不出");
  assert.deepEqual(controlsFor(1, "ready"), ["flight", "vectors"]);
  assert.deepEqual(controlsFor(2, "fly"), ["flight", "vectors", "gravity"]);
  assert.deepEqual(controlsFor(2, "ready"), ["flight", "vectors", "gravity"]);
  assert.deepEqual(controlsFor(3, "fly"), ["flight", "vectors", "gravity"], "还没逃逸，进度条不出");
  assert.deepEqual(controlsFor(3, "write"), ["flight", "vectors", "gravity", "time"]);
  assert.deepEqual(controlsFor(3, "ready"), ["flight", "vectors", "gravity", "time"], "成果要等最后一拍之后");
  for (const phase of PHASES) assert.deepEqual(controlsFor(LAST, phase), ["flight", "vectors", "gravity", "time", "results"]);
  // 沿着真实流程走一遍：控件只增不减，已出现的不会收回
  let s = { beat: 0, phase: "fly" }, seen = new Set();
  for (const e of ["flight", "written", "next", "flight", "written", "next", "flight", "written", "next", "flight", "written", "next"]) {
    s = nextBeat(s, e);
    for (const name of seen) assert.ok(controlsFor(s.beat, s.phase).includes(name), `拍 ${s.beat} ${s.phase} 收回了 ${name}`);
    for (const name of controlsFor(s.beat, s.phase)) seen.add(name);
  }
  assert.deepEqual([...seen], ["flight", "vectors", "gravity", "time", "results"]);
});

test("老师的一句话：每拍每阶段中英都有一句，只说事实与下一步——英文零中文，没有感叹号、不表扬", () => {
  const praise = /太棒|真棒|做得好|厉害|正确答案|很棒|Great|Well done|Awesome|Excellent|Perfect|Good job/i;
  const all = [];
  for (const say of [zh, en]) {
    for (let beat = 0; beat <= LAST; beat++) for (const phase of PHASES) all.push(beatLead(beat, phase, say));
    // 第 3 拍手上没有可重放的飞行时，话说准；第 4 拍引力还关着时，先让打开
    all.push(beatLead(2, "fly", say, { flown: false }), beatLead(3, "fly", say, { gravity: false }));
    for (let beat = 0; beat < LAST; beat++) all.push(promptFor(beat, say), receiptFor(beat, say), nextHint(beat, "fly", say), nextHint(beat, "write", say));
  }
  for (const text of all) {
    assert.ok(typeof text === "string" && text.trim().length > 0, "空句子");
    assert.doesNotMatch(text, /!|！/, "不感叹：" + text);
    assert.doesNotMatch(text, praise, "不表扬：" + text);
  }
  for (const text of all.filter((t) => /[A-Za-z]{3}/.test(t) && !CJK.test(t))) assert.equal(CJK.test(text), false, "英文里有中文：" + text);
  for (const text of all.filter((t) => CJK.test(t))) assert.ok(text.split("。").length <= 3, "最多两句（结果 + 下一步）：" + text);
  // 内容抽查（中英各一句）
  assert.equal(beatLead(0, "write", zh), "第一次飞行结束。猜一猜：它为什么会掉下来？写在下面。");
  assert.equal(promptFor(1, en), "It is falling the whole time. Why doesn’t it land?");
  assert.equal(promptFor(2, zh), "两次飞行，哪里不同？");
  assert.match(beatLead(2, "fly", zh, { flown: false }), /再画一支箭/);
  assert.match(beatLead(3, "fly", en, { gravity: false }), /Gravity back on/);
  assert.equal(nextHint(0, "ready", zh), "", "下一步亮了就不需要说明");
  assert.equal(nextHint(LAST, "fly", zh), "");
  assert.match(receiptFor(3, en), /^✓ Your summary is noted\.$/);
});

test("读存档：坏存档、旧存档、缺字段、类型不对都不抛错，一律回到能走的样子；笔迹里的空笔与坏点丢掉", () => {
  const fresh = { beat: 0, phase: "fly", ink: [[], [], [], []] };
  for (const bad of [undefined, null, "", "{", "null", "42", '"x"', "[]", "[1,2]", '{"beat":"2"}', '{"beat":99}', '{"beat":-1}', '{"beat":1.5}', '{"phase":"done"}', '{"ink":5}', '{"ink":{"0":[]}}', "not json"])
    assert.deepEqual(loadProgress(bad), fresh, String(bad));
  assert.deepEqual(loadProgress({ beat: 2, phase: "write", ink: [[[[1, 2]]]] }), { beat: 2, phase: "write", ink: [[[[1, 2]]], [], [], []] }, "ink 短了补齐");
  assert.equal(loadProgress({ beat: 4, phase: "fly" }).phase, "ready", "成果页上阶段归一");
  assert.equal(loadProgress({ beat: 2, phase: "nonsense" }).phase, "fly");
  assert.equal(loadProgress('{"beat":3,"phase":"write","ink":[[],[[]],[[[1]],[[1,"2"]],[[1,2,3]],[[null,2]],[[3,4]]],[5,6]]}').ink[2].length, 1, "坏点丢掉，剩下的笔保留");
  assert.deepEqual(loadProgress('{"beat":3,"phase":"write","ink":[[],[[]],[[[1]],[[1,"2"]],[[1,2,3]],[[null,2]],[[3,4]]],[5,6]]}').ink[2], [[[3, 4]]]);
  assert.deepEqual(loadProgress('{"ink":[[[]],[[]]]}').ink, [[], [], [], []], "空笔丢掉（手写画布画不了空笔）");
  assert.equal(enoughInk(loadProgress('{"ink":[[[[0,0],[1,1],[2,2],[3,3],[4,4],[5,5],[6,6],[7,7],[8,8],[9,9],[10,10],[11,11]]]]}').ink[0]), true, "留下的笔迹照常算「写够了」");
});

test("本课全部文案都经 say()：中英成对且非空，英文零中文；结果提示与四个挑战一字不改", () => {
  const pairs = [];
  const spy = (z, e) => { pairs.push([z, e]); return e; };
  const walk = (v, f) => { if (typeof v === "string") f(v); else if (Array.isArray(v)) v.forEach((x) => walk(x, f)); else if (v && typeof v === "object") Object.values(v).forEach((x) => walk(x, f)); };
  walk(copy(spy), () => {});
  for (const [z, e] of pairs) { assert.ok(z.trim() && e.trim(), "中英都要有：" + JSON.stringify([z, e])); assert.ok(CJK.test(z), "中文版里没有中文：" + z); }
  walk(copy(en), (s) => assert.equal(CJK.test(s), false, "英文里有中文：" + s));
  walk(copy(zh), (s) => assert.ok(s.trim(), "空文案"));
  const t = copy(zh);
  // 内容审计（docs/内容审计.md N-06…N-12、N-19）锁住的句子照旧
  assert.equal(t.hints.hit, "轨迹碰到了地面。试试把箭头画得更长，沿水平方向发射。");
  assert.equal(t.hints.escape, "它有足够的速度逃离地球。引力仍在改变它的速度。");
  assert.deepEqual(t.tasks.map(([k, label]) => label), ["落地", "绕行", "关引力", "逃逸"]);
  assert.equal(t.clear, "清空记录", "「清空」说清清的是什么");
  assert.equal(copy(en).footnote, "Tap a flight to replay. Dashes show earlier paths. No air drag or Earth spin; height exaggerated, time sped up.");
  assert.equal(t.canvas, "牛顿大炮画面：从山顶画一支箭，发射炮弹。用键盘时，按回车或空格，按虚线箭头的长度发射。");
  for (const [z, e] of pairs) assert.equal(/\b(localStorage|JSON|evidence|console|TODO)\b/i.test(e), false, "技术词汇不进界面：" + e);
});

test("源码红线：不新增颜色字面值（Canvas 色值只沿用存量）；旧存档键照常读、笔迹不塞进 dyna.flights；seminar.js 走动态加载不进静态 import", () => {
  const hex = (s) => new Set(s.match(/#[0-9a-fA-F]{3,8}\b/g) || []);
  assert.deepEqual(hex(src), new Set(["#203043", "#111", "#215987", "#b9412e", "#e4eff4", "#aaa", "#bdd3df", "#ddd", "#b7cfc0", "#fbf4de", "#ac9472", "#a06131", "#e3c48b", "#8596a2", "#888"]));
  assert.doesNotMatch(src, /rgba?\(/);
  assert.doesNotMatch(src, /style\s*=\s*"/, "不写内联样式");
  assert.match(src, /getItem\("dyna\.flights"\)/);
  assert.match(src, /getItem\("dyna\.missions"\)/);
  assert.equal(STORAGE, "dynabook.lesson.gravity");
  assert.match(src, /import\(["']\.\/seminar\.js["']\)/, "手写区复用 seminar.js 的 paper / enoughInk，动态加载");
  assert.doesNotMatch(src, /^import[^;\n]*seminar/m);
  assert.doesNotMatch(src, /completed\.clear|removeItem\("dyna\.missions"\)/, "「清空记录」不再清四项挑战");
});

// ---------- 整课用最小假 DOM 跑一遍 ----------

// 极简假 DOM：元素 + 一个只认本课模板的 HTML 解析（<tag a="b" c>…</tag>，canvas / input 视为自闭合）。
// 只实现 cannon.js 用到的东西：按 id 找、hidden / disabled / checked、textContent、innerHTML、classList、dataset、事件、全是空操作的画布上下文。
function fakeBrowser(initial = {}) {
  const byId = new Map();
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  const VOID = new Set(["canvas", "input", "br", "img", "hr", "meta", "link"]);
  const TAG = /<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|([^<]+)/g;
  class Base { constructor() { this.parentElement = null; } }
  class Text extends Base { constructor(s) { super(); this.value = String(s); } get textContent() { return this.value; } }
  class El extends Base {
    constructor(tag) {
      super(); this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.dataset = {}; this.style = {};
      this.hidden = false; this.disabled = false; this.checked = false; this.value = ""; this._text = ""; this._html = "";
      const list = () => (this.attrs.class || "").split(/\s+/).filter(Boolean);
      const put = (k) => { this.attrs.class = k.join(" "); };
      this.classList = {
        toggle: (c, on) => { const k = list(), i = k.indexOf(c); if (on && i < 0) k.push(c); if (!on && i >= 0) k.splice(i, 1); put(k); },
        add: (...cs) => cs.forEach((c) => this.classList.toggle(c, true)), remove: (...cs) => cs.forEach((c) => this.classList.toggle(c, false)),
        contains: (c) => list().includes(c),
      };
    }
    get className() { return this.attrs.class || ""; } set className(v) { this.attrs.class = v; }
    setAttribute(k, v) {
      v = String(v); this.attrs[k] = v;
      if (k === "id") byId.set(v, this);
      if (k === "hidden") this.hidden = true;
      if (k === "disabled") this.disabled = true;
      if (k === "checked") this.checked = true;
      if (k === "value") this.value = v;
      if (k.startsWith("data-")) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
    }
    removeAttribute(k) { delete this.attrs[k]; if (k === "hidden") this.hidden = false; if (k === "disabled") this.disabled = false; }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    append(...nodes) { for (const n of nodes) { const node = typeof n === "string" ? new Text(n) : n; node.parentElement = this; this.children.push(node); } }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    set innerHTML(html) { this.children = []; this._text = ""; this._html = String(html); parse(String(html), this); }
    get innerHTML() { return this._html; }
    set textContent(v) { this.children = []; this._text = String(v); this._html = String(v); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
    focus() { body.active = this; }   // document.activeElement 的替身
    scrollIntoView() {} setPointerCapture() {} releasePointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 720, right: 800, bottom: 720 }; }
    get clientWidth() { return 800; } get clientHeight() { return 720; }
    getContext() { return ctx; }
  }
  function parse(html, root) {
    const stack = [root];
    for (const m of html.matchAll(TAG)) {
      if (m[1]) { if (stack.length > 1 && stack.at(-1).tagName === m[1].toUpperCase()) stack.pop(); }
      else if (m[2]) {
        const el = new El(m[2].toLowerCase());
        for (const a of (m[3] || "").matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) el.setAttribute(a[1], a[2] ?? a[3] ?? a[4] ?? "");
        stack.at(-1).append(el);
        if (!m[4] && !VOID.has(el.tagName.toLowerCase())) stack.push(el);
      } else if (m[5] && m[5].trim()) stack.at(-1).append(m[5]);
    }
  }
  const body = new El("body");
  // lab.html 的纸面与侧栏三个容器本来就在页面上（article > #board、aside > #notes / #controls），先建好
  for (const id of ["board", "notes", "controls"]) { const el = new El("div"); el.setAttribute("id", id); body.append(el); }
  const doc = { body, active: null, getElementById: (id) => byId.get(id) || null, createElement: (tag) => new El(tag) };
  const store = new Map(Object.entries(initial));
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
  const frames = new Map(); let rid = 0;
  Object.assign(globalThis, {
    document: doc, localStorage,
    requestAnimationFrame: (fn) => { frames.set(++rid, fn); return rid; }, cancelAnimationFrame: (id) => frames.delete(id),
    devicePixelRatio: 1, matchMedia: () => ({ matches: false }), Path2D: class { constructor(p) { this.d = p; } },
    ResizeObserver: class { observe() {} }, fetch: () => Promise.reject(new Error("offline")),
  });
  return {
    el: (id) => byId.get(id), body, store, flying: () => frames.size > 0,
    // 把飞行动画跑到底：每帧 100ms
    run() { let now = 1000, n = 0; while (frames.size) { const [id, fn] = frames.entries().next().value; frames.delete(id); now += 100; fn(now); assert.ok(++n < 600, "动画停不下来"); } },
  };
}
const ev = (type, x, y, pointerType = "mouse", pointerId = 1) => ({ type, pointerId, button: 0, pointerType, clientX: x, clientY: y, preventDefault() {} });
const [ox, oy] = origin;
// 在大炮画布上从 a 画到 b（画面坐标 1:1；假画布 800×720，发射点就是 origin）
function draw(canvas, a, b, steps = 6) {
  canvas.onpointerdown(ev("pointerdown", a[0], a[1]));
  for (let i = 1; i <= steps; i++) canvas.onpointermove(ev("pointermove", a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps));
  canvas.onpointerup(ev("pointerup", b[0], b[1]));
}
// 在手写区写两笔（每笔 8 个点）→ enoughInk
function write(hand, strokes = 2) {
  for (let s = 0; s < strokes; s++) {
    hand.onpointerdown(ev("pointerdown", 10 + s * 20, 10, "mouse", 9));
    for (let i = 1; i < 8; i++) hand.onpointermove(ev("pointermove", 10 + s * 20 + i * 15, 10 + i * 5, "mouse", 9));
    hand.onpointerup(ev("pointerup", 200, 60, "mouse", 9));
  }
}
const mount = async (initial = {}, eink = false) => { const b = fakeBrowser(initial); await mountCannon({ $: b.el, say: zh, eink }); return b; };
const progress = (b) => JSON.parse(b.store.get(STORAGE));

test("整课走一遍：每拍飞行结束手写区才开，写够了「下一步」才亮，收了才出下一步的控件；四拍走完出成果；笔迹进新存档", async () => {
  const b = await mount(), $ = b.el, t = copy(zh);
  // 第 1 拍：进页面只有地球、山、起点红圈与一句话；侧栏一个控件都没有；「下一步」没亮、旁边一句说明，「先跳过这一步」可点
  assert.equal($("lead").textContent, "从山顶向右画一支箭，抬笔就发射。");
  for (const id of ["writing", "stepFlight", "stepVectors", "stepGravity", "time", "stepResults"]) assert.equal($(id).hidden, true, id + " 一进页面藏着");
  assert.equal($("receipt").textContent, "");
  assert.equal($("nextInline").disabled, true);
  assert.equal($("nextHint").hidden, false); assert.equal($("nextHint").textContent, "这一关飞过一次、写完，才能点「下一步」。");
  assert.equal($("skipRow").hidden, false); assert.equal($("skip").textContent, "先跳过这一步");
  assert.equal(b.body.dataset.beat, "0"); assert.equal(b.body.dataset.phase, "fly"); assert.equal(b.body.dataset.writing, "0");
  assert.equal($("orbit").attrs.role, "img"); assert.equal($("orbit").attrs.tabindex, "0"); assert.match($("orbit").attrs["aria-label"], /回车或空格/);
  // 画一支短箭：飞的过程中手写区还不开；飞完落地 → 手写区打开，暂停 / 重放 / 清空记录出来，「下一步」仍没亮
  draw($("orbit"), [ox, oy], [ox + 70, oy]);
  assert.ok(b.flying(), "飞行在跑"); assert.equal($("writing").hidden, true);
  b.run();
  assert.equal($("feedback").textContent, t.hints.hit);
  assert.equal($("writing").hidden, false);
  assert.equal($("stepFlight").hidden, false); assert.equal($("stepVectors").hidden, true); assert.equal($("stepGravity").hidden, true);
  assert.equal($("writePrompt").textContent, "猜一猜：它为什么会掉下来？");
  assert.match($("lead").textContent, /猜一猜：它为什么会掉下来/);
  assert.equal($("nextInline").disabled, true); assert.equal($("done").disabled, true, "还没写，「写好了」不亮");
  assert.equal($("nextHint").textContent, "先在框里写几笔。");
  assert.deepEqual([progress(b).beat, progress(b).phase], [0, "write"]);
  // 写两笔 → 「写好了」亮 → 点它：出回执、「下一步」亮、跳过收起、焦点挪到回执
  write($("hand"));
  assert.equal($("done").disabled, false);
  assert.equal(progress(b).ink[0].length, 2, "笔迹立刻存档");
  $("erase").onclick();
  assert.equal(progress(b).ink[0].length, 1, "「撤一笔」撤掉最后一笔");
  assert.equal($("done").disabled, true, "撤到不够又灭掉");
  write($("hand"));
  $("done").onclick();
  assert.equal($("receipt").textContent, "✓ 你的猜想记下了。"); assert.equal(b.body.active, $("receipt"));
  assert.equal($("nextInline").disabled, false); assert.equal($("skipRow").hidden, true); assert.equal($("nextHint").hidden, true);
  assert.equal($("done").hidden, true); assert.equal($("erase").disabled, true);
  assert.match($("lead").textContent, /猜想记下了/);
  // 下一步 → 第 2 拍：手写区收起、回执清掉、话说成「画到虚线箭头的末端」
  $("nextInline").onclick();
  assert.deepEqual([b.body.dataset.beat, b.body.dataset.phase], ["1", "fly"]);
  assert.equal($("writing").hidden, true); assert.equal($("receipt").textContent, "");
  assert.match($("lead").textContent, /虚线箭头的末端/);
  assert.equal($("stepVectors").hidden, true);
  // 画到虚线末端 → 圆轨道 → 手写区打开；写好 → 「显示方向」出来（第 2 拍写好后）
  draw($("orbit"), [ox, oy], [ox + penUnit, oy]); b.run();
  assert.equal($("feedback").textContent, t.hints.circle);
  assert.equal($("writing").hidden, false); assert.equal($("writePrompt").textContent, "它一直在下落，为什么没落地？");
  assert.equal($("stepVectors").hidden, true, "还没写好");
  write($("hand")); $("done").onclick();
  assert.equal($("receipt").textContent, "✓ 你的解释记下了。");
  assert.equal($("stepVectors").hidden, false); assert.equal($("stepGravity").hidden, true);
  // 下一步 → 第 3 拍：「地球引力」出来；关掉它 → 同一支箭再飞一次、走直线 → 手写区打开
  $("nextInline").onclick();
  assert.equal(b.body.dataset.beat, "2");
  assert.equal($("stepGravity").hidden, false); assert.equal($("time").hidden, true);
  assert.match($("lead").textContent, /关掉「地球引力」/);
  $("toggleGravity").checked = false; $("toggleGravity").onchange(); b.run();
  assert.equal($("feedback").textContent, t.hints.straight);
  assert.equal($("writing").hidden, false); assert.equal($("writePrompt").textContent, "两次飞行，哪里不同？");
  assert.match($("lead").textContent, /走直线/);
  write($("hand")); $("done").onclick(); $("nextInline").onclick();
  // 第 4 拍：上一关把引力关了，先让打开；打开后重飞上一支；进度条要等逃逸之后
  assert.equal(b.body.dataset.beat, "3");
  assert.match($("lead").textContent, /先把「地球引力」打开/);
  assert.equal($("time").hidden, true);
  $("toggleGravity").checked = true; $("toggleGravity").onchange(); b.run();
  assert.match($("lead").textContent, /更远的那支虚线箭头/, "引力打开后，话回到画更长");
  assert.equal($("writing").hidden, true, "重飞的是上一支（圆轨道），不算逃逸");
  draw($("orbit"), [ox, oy], [ox + Math.SQRT2 * penUnit + 2, oy]); b.run();
  assert.equal($("feedback").textContent, t.hints.escape);
  assert.equal($("writing").hidden, false); assert.equal($("time").hidden, false, "逃逸之后进度条才出");
  assert.equal($("stepResults").hidden, true, "成果要等最后一拍之后");
  write($("hand")); $("done").onclick();
  assert.equal($("receipt").textContent, "✓ 你的总结记下了。");
  // 下一步 → 成果：纸面的手写区 / 下一步 / 跳过都收起；四项挑战全 ✓，飞行记录与下个实验链接在
  $("nextInline").onclick();
  assert.equal(b.body.dataset.beat, "4"); assert.equal($("foot").hidden, true);
  assert.equal($("stepResults").hidden, false);
  assert.match($("lead").textContent, /四关都走过了/);
  assert.equal(($("challenges").innerHTML.match(/✓ /g) || []).length, 4, "四项挑战都打了勾");
  assert.equal($("history").children.length, 4, "飞行记录留最近 4 次");
  assert.equal($("nextInline").disabled, false, "成果页没有下一步可点，按钮随纸面一起收起");
  // 存档：拍与四拍笔迹在新键里；飞行记录里没有笔迹
  const saved = progress(b);
  assert.deepEqual([saved.beat, saved.phase], [4, "ready"]);
  assert.deepEqual(saved.ink.map((s) => s.length), [3, 2, 2, 2], "第 1 拍写两笔、撤一笔、再写两笔");
  for (const rec of JSON.parse(b.store.get("dyna.flights"))) assert.equal("ink" in rec, false);
  assert.deepEqual(JSON.parse(b.store.get("dyna.missions")).sort(), ["circle", "escape", "hit", "straight"]);
});

test("刷新回到本课：按存档回到当前拍，手写区开过的直接打开、写好的回执与亮着的下一步都在，已揭示的控件直接显示不播动画", async () => {
  // 走到第 3 拍手写区开着时刷新
  const b = await mount(), $ = b.el;
  for (let i = 0; i < 3; i++) {
    draw($("orbit"), [ox, oy], [ox + penUnit, oy]); b.run();
    if (i === 2) { write($("hand")); $("done").onclick(); }
    else { write($("hand")); $("done").onclick(); }
    $("nextInline").onclick();
  }
  // 上一段循环停在第 4 拍开头：再退一步用第 3 拍「写好未点下一步」的存档更直观——直接造存档
  const saved = JSON.parse(b.store.get(STORAGE));
  saved.beat = 2; saved.phase = "ready";
  const again = await mount({ [STORAGE]: JSON.stringify(saved), "dyna.flights": b.store.get("dyna.flights"), "dyna.missions": '["hit","circle"]' }), A = again.el;
  assert.deepEqual([A("lead").textContent, b.body.dataset.beat], ["记下了。点「下一步」，试着让炮弹一去不回。", "2"]);
  assert.equal(A("writing").hidden, false, "写过的拍要把手写区重新打开");
  assert.equal(A("receipt").textContent, "✓ 你的比较记下了。");
  assert.equal(A("done").hidden, true); assert.equal(A("nextInline").disabled, false); assert.equal(A("skipRow").hidden, true);
  assert.equal(A("stepFlight").hidden, false); assert.equal(A("stepVectors").hidden, false); assert.equal(A("stepGravity").hidden, false);
  assert.equal(A("time").hidden, true); assert.equal(A("stepResults").hidden, true);
  for (const id of ["stepFlight", "stepVectors", "stepGravity", "writing"]) assert.equal(A(id).classList.contains("step-in"), false, id + " 刷新回来不播动画");
  assert.equal(A("history").children.length, 3, "旧键里的飞行记录照常读");
  assert.match(A("challenges").innerHTML, /✓ 落地/, "旧键里的挑战 ✓ 照常读（成果块仍藏着）");
  // 继续往下走：点下一步到第 4 拍，再刷新 → 还在第 4 拍，引力的默认状态回到「开」
  A("nextInline").onclick();
  const third = await mount({ [STORAGE]: again.store.get(STORAGE), "dyna.flights": again.store.get("dyna.flights") }), C = third.el;
  assert.equal(C("lead").textContent, "这次画到更远的那支虚线箭头，长度大约是上一支的 1.4 倍。");
  assert.equal(C("writing").hidden, true); assert.equal(C("time").hidden, true);
  // 成果页刷新：直接是成果
  const last = await mount({ [STORAGE]: JSON.stringify({ beat: 4, phase: "ready", ink: [[], [], [], []] }) }), L = last.el;
  assert.equal(L("foot").hidden, true); assert.equal(L("stepResults").hidden, false); assert.equal(L("nextInline").disabled, false, "成果页没有下一步可点，按钮随纸面一起收起");
});

test("旧存档（只有 dyna.flights / dyna.missions）照常读，从第 1 拍开始；只有旧记录也能直接在第 3 拍重放", async () => {
  const b = await mount({ "dyna.flights": JSON.stringify([{ v: [1, 0], g: true }, { v: [0.5, 0], g: true }, { bad: true }, { v: ["x", 1] }]), "dyna.missions": '{"hit":1}' }), $ = b.el;
  assert.equal(b.body.dataset.beat, "0", "没有进度存档 → 从第 1 拍开始");
  assert.equal($("history").children.length, 2, "坏的飞行记录丢掉，好的留着");
  assert.equal(($("challenges").innerHTML.match(/✓ /g) || []).length, 0, "挑战存档坏了当没完成，不抛错");
  assert.equal($("writing").hidden, true);
  // 跳过两拍到第 3 拍：手上有旧记录，关掉引力就能重放
  $("skip").onclick(); $("skip").onclick();
  assert.equal(b.body.dataset.beat, "2");
  $("toggleGravity").checked = false; $("toggleGravity").onchange(); b.run();
  assert.equal($("feedback").textContent, copy(zh).hints.straight);
  assert.equal($("writing").hidden, false);
});

test("跳过：不出回执、手写区不开，直接进下一拍；没飞也能跳，跳到最后一拍之后停在成果页", async () => {
  const b = await mount(), $ = b.el;
  $("skip").onclick();
  assert.deepEqual([b.body.dataset.beat, progress(b).phase], ["1", "fly"]);
  assert.equal($("receipt").textContent, ""); assert.equal($("writing").hidden, true);
  // 飞完开了手写区再跳：也不出回执
  draw($("orbit"), [ox, oy], [ox + penUnit, oy]); b.run();
  assert.equal($("writing").hidden, false);
  $("skip").onclick();
  assert.equal(b.body.dataset.beat, "2"); assert.equal($("receipt").textContent, ""); assert.equal($("writing").hidden, true);
  assert.equal(progress(b).ink[1].length, 0);
  $("skip").onclick(); $("skip").onclick();
  assert.equal(b.body.dataset.beat, "4", "四拍都跳过 → 成果页");
  assert.equal($("foot").hidden, true); assert.equal($("stepResults").hidden, false);
  assert.equal(($("challenges").innerHTML.match(/✓ /g) || []).length, 1, "跳过不替学生打勾：只有真飞出来的那一项");
});

test("键盘发射：画布上有回车 / 空格 = 按虚线箭头的长度发射（第 4 拍是 √2 倍那支），只用键盘也能走到逃逸", async () => {
  const b = await mount(), $ = b.el;
  $("orbit").onkeydown({ key: "Enter", preventDefault() {} });
  assert.ok(b.flying(), "回车发射"); b.run();
  assert.equal($("feedback").textContent, copy(zh).hints.circle);
  assert.equal($("writing").hidden, false, "飞完照常开手写区");
  assert.equal(JSON.parse(b.store.get("dyna.flights")).length, 1);
  $("orbit").onkeydown({ key: "a", preventDefault() {} });
  assert.equal(b.flying(), false, "别的键不发射");
  // 跳到第 4 拍：空格 = √2 倍 → 逃逸
  for (let i = 0; i < 3; i++) $("skip").onclick();
  assert.equal(b.body.dataset.beat, "3");
  $("orbit").onkeydown({ key: " ", preventDefault() {} }); b.run();
  assert.equal($("feedback").textContent, copy(zh).hints.escape);
  assert.equal($("writing").hidden, false); assert.equal($("time").hidden, false);
});

test("顺手修：只在正常松笔时提示「画长一点」，取消 / 丢失捕获悄悄收笔；「清空记录」只清飞行记录，不清四项挑战", async () => {
  const b = await mount(), $ = b.el, t = copy(zh);
  const orbit = $("orbit");
  // 太短的正常松笔 → 提示
  draw(orbit, [ox, oy], [ox + 8, oy]);
  assert.equal($("feedback").textContent, t.shortStroke); assert.equal(b.flying(), false);
  // 画到一半被打断（手掌压到 / 系统打断）→ 不提示、不发射
  $("feedback").textContent = "";
  orbit.onpointerdown(ev("pointerdown", ox, oy)); orbit.onpointermove(ev("pointermove", ox + 40, oy)); orbit.onpointercancel(ev("pointercancel", ox + 40, oy));
  assert.equal($("feedback").textContent, "", "pointercancel 不提示"); assert.equal(b.flying(), false);
  orbit.onpointerdown(ev("pointerdown", ox, oy)); orbit.onpointermove(ev("pointermove", ox + 40, oy)); orbit.onlostpointercapture(ev("lostpointercapture", ox + 40, oy));
  assert.equal($("feedback").textContent, "", "lostpointercapture 不提示");
  // 飞两次、拿到两个 ✓ 之后清空记录：记录没了，✓ 还在
  draw(orbit, [ox, oy], [ox + 70, oy]); b.run();
  draw(orbit, [ox, oy], [ox + penUnit, oy]); b.run();
  assert.equal($("history").children.length, 2);
  assert.equal(($("challenges").innerHTML.match(/✓ /g) || []).length, 2);
  assert.equal($("clear").textContent, "清空记录"); assert.equal($("clear").disabled, false);
  $("clear").onclick();
  assert.deepEqual(JSON.parse(b.store.get("dyna.flights")), []);
  assert.equal($("history").textContent, t.emptyLog);
  assert.equal(($("challenges").innerHTML.match(/✓ /g) || []).length, 2, "挑战的 ✓ 不清");
  assert.deepEqual(JSON.parse(b.store.get("dyna.missions")).sort(), ["circle", "hit"]);
  assert.equal($("clear").disabled, true); assert.equal($("speed").textContent, "—");
});

test("墨水屏：控件与手写区揭示时不播动画；存档损坏或禁用存储也不让课打不开", async () => {
  const e = await mount({ [STORAGE]: "{bad json", "dyna.flights": "[[[", "dyna.missions": "null" }, true), E = e.el;
  assert.equal(E("lead").textContent, "从山顶向右画一支箭，抬笔就发射。");
  draw(E("orbit"), [ox, oy], [ox + 70, oy]); e.run();
  assert.equal(E("writing").hidden, false);
  for (const id of ["writing", "stepFlight"]) assert.equal(E(id).classList.contains("step-in"), false, id + " 墨水屏不播动画");
  // 禁用存储：读写都抛错，课照样能走
  const b = fakeBrowser(), $ = b.el;
  Object.assign(globalThis, { localStorage: { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } } });
  await mountCannon({ $, say: en, eink: false });
  assert.equal($("lead").textContent, "Draw an arrow to the right from the mountaintop. Lift your pen to launch.");
  draw($("orbit"), [ox, oy], [ox + 70, oy]); b.run();
  assert.equal($("writing").hidden, false);
  write($("hand")); $("done").onclick();
  assert.equal($("receipt").textContent, "✓ Your guess is noted.");
  $("nextInline").onclick();
  assert.equal(b.body.dataset.beat, "1");
  assert.equal(/[\u4e00-\u9fff]/.test($("notes").innerHTML + $("controls").innerHTML + $("board").innerHTML), false, "英文界面零中文");
});

// ---------- 集成走查（r7/lessons-polish）补上的两处：等飞时路标常在；换关收起上一段画面 ----------
// 既有断言一条不改。走查发现：第 2–4 关一开始，画布停着上一段的飞行画面，这一关的虚线参考箭头不显示，画的过程中也不显示——
// 学生要「画到虚线箭头的末端」却看不见箭头。路标是 Canvas 画出来的，假 DOM 看不见，所以把「什么时候画」抽成纯函数来锁。

import { guideShown } from "../public/cannon.js";

test("等飞时路标常在：guideShown——这一关还在等一次合格飞行、且此刻没有正在播的飞行；飞行播着、写 / 记下了的阶段不画", () => {
  assert.equal(guideShown("fly", null), true, "刚进这一关，手上没有飞行");
  assert.equal(guideShown("fly", undefined), true);
  assert.equal(guideShown("fly", { elapsed: 5500, duration: 5500 }), true, "上一支没成功、已经播完：仍要看得到「这次画到哪里」");
  assert.equal(guideShown("fly", { elapsed: 1200, duration: 5500 }), false, "飞行播着的时候不画");
  assert.equal(guideShown("write", null), false);
  assert.equal(guideShown("ready", null), false);
  assert.equal(guideShown("ready", { elapsed: 5500, duration: 5500 }), false);
  // draw() 的两个分支都问它：笔没抬（画着）也画路标
  assert.match(src, /if\(pen!==null\)\{\s*if\(guideOn\)guide\(\);/);
  assert.match(src, /\}else if\(guideOn\)guide\(\);/);
});

test("换关收起上一段画面：进下一关时进度条灭着（上一支不再是当前飞行）、「重放」照常可用、飞行记录不丢；进成果页保留最后一支", async () => {
  const b = await mount(), $ = b.el;
  // 第 1 拍：短箭落地 → 写 → 下一步
  draw($("orbit"), [ox, oy], [ox + 70, oy]); b.run();
  assert.equal($("time").disabled, false, "飞过之后进度条可用");
  write($("hand")); $("done").onclick(); $("nextInline").onclick();
  assert.equal(b.body.dataset.beat, "1");
  assert.equal($("time").disabled, true, "换关后上一支的画面收起：进度条等这一关飞过再用");
  assert.equal($("again").disabled, false, "飞行记录还在，「重放」可用");
  assert.equal($("history").children.length, 1, "飞行记录不丢");
  // 第 2 拍里一支没画到位、落了地：还在等飞，这支留在画面上可以拖进度条回看，路标照旧在（guideShown）
  draw($("orbit"), [ox, oy], [ox + 40, oy]); b.run();
  assert.equal(b.body.dataset.phase, "fly");
  assert.equal($("time").disabled, false);
  // 画到虚线末端 → 圆轨道 → 写 → 下一步 → 第 3 拍：同样收起
  draw($("orbit"), [ox, oy], [ox + penUnit, oy]); b.run(); write($("hand")); $("done").onclick(); $("nextInline").onclick();
  assert.equal(b.body.dataset.beat, "2");
  assert.equal($("time").disabled, true); assert.equal($("again").disabled, false);
  // 关引力重放走直线 → 写 → 下一步 → 第 4 拍：先开引力重飞上一支，再画到 √2 末端逃逸 → 写 → 下一步 → 成果页
  $("toggleGravity").checked = false; $("toggleGravity").onchange(); b.run(); write($("hand")); $("done").onclick(); $("nextInline").onclick();
  assert.equal(b.body.dataset.beat, "3");
  assert.equal($("time").disabled, true, "进度条要等这一关逃逸之后");
  $("toggleGravity").checked = true; $("toggleGravity").onchange(); b.run();
  draw($("orbit"), [ox, oy], [ox + Math.SQRT2 * penUnit + 2, oy]); b.run(); write($("hand")); $("done").onclick(); $("nextInline").onclick();
  assert.equal(b.body.dataset.beat, "4");
  assert.equal($("time").disabled, false, "成果页不收：最后一支（逃逸）留在画面上，进度条可用");
  assert.equal($("history").children.length, 4);
});
