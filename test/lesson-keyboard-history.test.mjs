// 历史课键盘等价（r7/lesson-keyboard-history）：时间线（第 4 页）与连线地图（第 5 页）不靠拖拽也能走完。
// 做法与 test/lesson-steps-shell.test.mjs 一致：能派发 keydown 的最小假 DOM 直接重放，外壳用记录调用的桩代替。
// 只增不改：既有测试文件一条断言不动；这里只管「键盘能不能走到拖拽能到的地方、走的是不是同一段代码」。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { rome } from "../public/rome.js";

const read = (f) => fs.readFileSync(new URL("../public/" + f, import.meta.url), "utf8");
const zh = (z) => z, en = (_, e) => e;
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
// 红线 11：新增文案里不该出现的技术词
const TECHY = /\b(json|api|http|status|code|server|request|endpoint|localStorage|voice|speech|tts)\b|字段|协议|状态码|接口|请求|模型|语音|合成/i;

// 较完整的假 DOM：能派发事件（fire）、记焦点（focus → active）、带 attrs / classList(Set)
function fakeDoc() {
  const doc = { active: null, els: new Map() };
  doc.el = (id) => {
    if (doc.els.has(id)) return doc.els.get(id);
    const classes = new Set();
    const el = {
      id, attrs: {}, handlers: {}, innerHTML: "", textContent: "", hidden: false, onclick: null, classes,
      classList: {
        add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle: (c, on) => { on ? classes.add(c) : classes.delete(c); },
      },
      setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; },
      addEventListener(t, fn) { (this.handlers[t] ??= []).push(fn); },
      fire(t, ev = {}) { for (const fn of this.handlers[t] || []) fn({ preventDefault() {}, ...ev }); },
      focus() { doc.active = this; }, append() {},
      // 手势要用的 SVG 几何（gesture() 把指针坐标换算到 viewBox）
      createSVGPoint() { const p = { x: 0, y: 0 }; p.matrixTransform = () => ({ x: p.x, y: p.y }); return p; },
      getScreenCTM() { return { inverse() { return {}; } }; }, setPointerCapture() {},
    };
    doc.els.set(id, el);
    return el;
  };
  return doc;
}
// 外壳桩：记录 lead / show / next / write 的每次调用
function spyShell() {
  const calls = [], shown = [];
  const rec = (n) => (...a) => calls.push([n, ...a]);
  const shell = { lead: rec("lead"), shown: (name) => shown.includes(name),
    show: (name) => { calls.push(["show", name]); if (!shown.includes(name)) shown.push(name); },
    next: rec("next"), done: () => false, write: (o) => calls.push(["write", o]) };
  const named = (n) => calls.filter((c) => c[0] === n);
  return { shell, calls, named, shownSteps: () => [...shown], lastLead: () => named("lead").at(-1)?.[1] };
}
// 历史课某一页 + 假 DOM；调用方自己 lesson.init()
const page = (n, say, state = {}, spy = spyShell(), renders = []) => {
  const doc = fakeDoc();
  const ctx = { state: { page: n, ink: [[], [], [], [], []], ...state }, save() {}, render: () => renders.push(1), $: (id) => doc.el(id), say, shell: spy.shell };
  return { doc, state: ctx.state, spy, renders, lesson: rome(ctx) };
};
const at = (type, x, y) => ({ type, pointerId: 1, button: 0, clientX: x, clientY: y, preventDefault() {} });
function stroke(svg, from, to) {
  svg.onpointerdown(at("pointerdown", from[0], from[1]));
  svg.onpointermove(at("pointermove", to[0], to[1]));
  svg.onpointerup(at("pointerup", to[0], to[1]));
}
// 时间线的牌面：事件 i 的年份与它起初头顶上那一列（order = [2,0,3,1] → 列的横坐标）
const YEARS = [44, 43, 31, 27], COL = [301, 697, 103, 499];

// ───────── 第 4 页：时间线 ─────────
test("第 4 页时间线：没放好的事件卡是可聚焦的按钮；回车 / 空格 = 拿起并落到年份槽上；← / → 换槽，卡、加粗与提示（报年份）跟着走；回车放下走与松手同一段：放对出证据开手写区，放错回原处并提示早晚；Esc 放回", () => {
  for (const say of [zh, en]) {
    const { doc, state, spy, lesson } = page(3, say);
    lesson.init();
    const card = (i) => doc.el("event" + i), slot = (i) => doc.el("slot" + i), hint = () => doc.el("dateHint").textContent;
    assert.deepEqual([0, 1, 2, 3].map((i) => card(i).attrs.role), ["button", "button", "button", "button"]);
    assert.deepEqual([0, 1, 2, 3].map((i) => card(i).attrs.tabindex), ["0", "0", "0", "0"], "四张卡都进 Tab 顺序");
    assert.deepEqual(state.placed, []);
    // 「亚克兴海战」（前 31 年，事件 2，自己的槽是第 2 个）起初在最左一列：回车 = 拿起，落到头顶那一列（第 0 槽）
    card(2).fire("keydown", { key: "Enter" });
    assert.equal(doc.active, card(2), "拿起来之后焦点在卡上（挪到最上层会丢焦点，要补回来）");
    assert.equal(card(2).attrs.transform, "translate(103 142)");
    assert.deepEqual([0, 1, 2, 3].map((i) => slot(i).classes.has("here")), [true, false, false, false], "脚下的槽加粗");
    assert.equal(hint(), say === en ? "Place at 44 BCE. Left and right arrows change the year, Enter places it, Esc puts it back." : "要放在前 44 年。左右箭头换年份，回车放下，Esc 放回原处。");
    assert.deepEqual(state.placed, [], "拿起不算放下");
    assert.equal(spy.named("write").length, 0);
    // → ：卡、加粗、提示一起挪到第 1 槽（前 43 年）
    card(2).fire("keydown", { key: "ArrowRight" });
    assert.equal(card(2).attrs.transform, "translate(301 142)");
    assert.deepEqual([0, 1, 2, 3].map((i) => slot(i).classes.has("here")), [false, true, false, false]);
    assert.equal(hint(), say === en ? "Place at 43 BCE. Left and right arrows change the year, Enter places it, Esc puts it back." : "要放在前 43 年。左右箭头换年份，回车放下，Esc 放回原处。");
    // ← 回到第 0 槽
    card(2).fire("keydown", { key: "ArrowLeft" });
    assert.equal(card(2).attrs.transform, "translate(103 142)");
    // 别的键不算
    card(2).fire("keydown", { key: "a" }); card(2).fire("keydown", { key: "ArrowDown" });
    assert.equal(card(2).attrs.transform, "translate(103 142)");
    // 在第 1 槽回车：放错（前 31 年的事不在前 43 年）→ 回原处、加粗收掉、提示「发生得更晚，再往右」；手写区不开；焦点还在卡上
    card(2).fire("keydown", { key: "ArrowRight" });
    card(2).fire("keydown", { key: "Enter" });
    assert.deepEqual(state.placed, []);
    assert.equal(card(2).attrs.transform, "translate(103 54)", "回到上方原处");
    assert.deepEqual([0, 1, 2, 3].map((i) => slot(i).classes.has("here")), [false, false, false, false], "加粗收掉");
    assert.equal(hint(), say === en ? "It happened later. Try further right." : "这件事发生得更晚，再往右试试。");
    assert.equal(spy.named("write").length, 0, "放错不打开手写区");
    assert.equal(doc.active, card(2), "焦点还在卡上，接着就能再拿");
    // 空格再拿 → → → 到第 2 槽 → 回车：放对，与拖拽松手同一段（证据、手写区、老师改口）
    card(2).fire("keydown", { key: " " });
    card(2).fire("keydown", { key: "ArrowRight" }); card(2).fire("keydown", { key: "ArrowRight" });
    assert.equal(card(2).attrs.transform, "translate(499 142)");
    card(2).fire("keydown", { key: "Enter" });
    assert.deepEqual(state.placed, [2]);
    assert.ok(card(2).classes.has("placed"));
    assert.equal(card(2).attrs.transform, "translate(499 142)", "放好的卡停在槽上");
    assert.match(doc.el("evidence").innerHTML, say === en ? /31 BCE · Actium/ : /前 31 年 · 亚克兴海战/, "证据出来了");
    assert.equal(spy.named("write").length, 1, "放对第一件，手写区打开");
    assert.deepEqual([0, 1, 2, 3].map((i) => slot(i).classes.has("here")), [false, false, false, false]);
    assert.equal(doc.active, card(2), "焦点跟到放好的卡上（之后 ← / → 不再挪它）");
    // 放好的卡：回车 = 重看证据（与点它相同），不重复放、不重复开手写区；← / → 对它没有作用
    card(2).fire("keydown", { key: "ArrowLeft" }); card(2).fire("keydown", { key: "Enter" });
    assert.deepEqual(state.placed, [2]);
    assert.equal(card(2).attrs.transform, "translate(499 142)");
    assert.equal(spy.named("write").length, 1);
    assert.match(doc.el("evidence").innerHTML, /31/);
    // Esc：拿起「凯撒遇刺」（事件 0，头顶是第 1 槽）后放回
    card(0).fire("keydown", { key: "Enter" });
    assert.equal(card(0).attrs.transform, "translate(301 142)");
    assert.ok(slot(1).classes.has("here"));
    card(0).fire("keydown", { key: "Escape" });
    assert.equal(card(0).attrs.transform, "translate(301 54)", "放回原处");
    assert.ok(!slot(1).classes.has("here"));
    assert.deepEqual(state.placed, [2], "放回不改变进度");
    assert.equal(spy.named("write").length, 1);
    // ← / → 不出界：「后三头同盟」（事件 1）在第 3 列，再往右停在原地；一路往左停在第 0 槽
    card(1).fire("keydown", { key: "Enter" });
    card(1).fire("keydown", { key: "ArrowRight" });
    assert.equal(card(1).attrs.transform, "translate(697 142)");
    for (let k = 0; k < 6; k++) card(1).fire("keydown", { key: "ArrowLeft" });
    assert.equal(card(1).attrs.transform, "translate(103 142)");
    card(1).fire("keydown", { key: "Escape" });
    // 没放好的三张卡各自从自己头顶那一列开始（事件 2 已放好，回车只是重看证据）
    for (const i of [0, 1, 3]) {
      card(i).fire("keydown", { key: "Enter" });
      assert.equal(card(i).attrs.transform, `translate(${COL[i]} 142)`, `事件 ${i} 从头顶那一列开始`);
      card(i).fire("keydown", { key: "Escape" });
    }
    assert.deepEqual(state.placed, [2]);
    if (say === en) assert.equal(CJK.test(hint() + doc.el("evidence").innerHTML), false, "英文界面零中文");
  }
});

test("第 4 页时间线：指针拖放照旧（判定与提示不变），键盘与拖拽走的是同一个 drop()；键盘拿着时又去拖，先放下手里那张", () => {
  const { doc, state, spy, lesson } = page(3, zh);
  lesson.init();
  const svg = doc.el("chronology"), card = (i) => doc.el("event" + i), hint = () => doc.el("dateHint").textContent;
  // 拖：最左那张（事件 2）放到第 1 槽 → 放错，提示方向；放到第 2 槽 → 放对
  stroke(svg, [103, 60], [301, 160]);
  assert.deepEqual(state.placed, []);
  assert.equal(hint(), "这件事发生得更晚，再往右试试。");
  stroke(svg, [103, 60], [499, 160]);
  assert.deepEqual(state.placed, [2]);
  assert.equal(spy.named("write").length, 1);
  // 拖了之后再用键盘：余下的卡照样能拿
  card(0).fire("keydown", { key: "Enter" });
  assert.equal(card(0).attrs.transform, "translate(301 142)");
  assert.ok(doc.el("slot1").classes.has("here"));
  // 键盘正拿着事件 0，又去拖事件 3：先放下手里那张（加粗收掉），这一拖照常判定（事件 3 的槽是第 3 个）
  stroke(svg, [499, 60], [697, 160]);
  assert.deepEqual(state.placed, [2, 3]);
  assert.equal(card(0).attrs.transform, "translate(301 54)", "手里那张回到原处");
  assert.ok(!doc.el("slot1").classes.has("here"));
  // 取消一次拖拽：不留加粗
  card(1).fire("keydown", { key: "Enter" });
  card(1).fire("keydown", { key: "ArrowLeft" });
  svg.onpointerdown(at("pointerdown", 697, 60)); svg.onpointercancel({ ...at("pointercancel", 697, 60), pointerId: 1 });
  assert.ok(![0, 1, 2, 3].some((i) => doc.el("slot" + i).classes.has("here")));
  assert.deepEqual(state.placed, [2, 3]);
  // 源码：松手与回车放下都调用 drop()
  const src = read("republic.js");
  assert.match(src, /finish\(p\)\{drop\(p\.y>102\?slots\.findIndex\(x=>Math\.abs\(p\.x-x\)<98\):-1\)\},cancel:draw/);
  assert.match(src, /else if\(ev\.key==="Enter"\|\|ev\.key===" "\)drop\(cursor\);/);
  // 原先写在 finish() 里的判定整段搬进 drop()，只剩一处
  assert.match(src, /function drop\(target\)\{\s*putBack\(\);\s*if\(target===index\)\{done\.push\(index\);draw\(\);show\(index\);openWriting\(\);line\(\)\}/);
  assert.doesNotMatch(src, /if\(p\.y>102 && target===index\)/);
  assert.equal((src.match(/这件事发生得更晚，再往右试试。/g) || []).length, 1, "早晚提示只剩一处");
});

// ───────── 第 5 页：连线地图 ─────────
test("第 5 页连线地图：五个框可聚焦（结果框只在选中了原因时进 Tab 顺序）；原因上回车 / 空格 = 选中，框加粗、线头指到该连的框、焦点挪过去；在那个框上回车 = 连线，走与松手同一段，焦点回到原因；落在别的框上与松手落在框外同一句话；Esc 取消", () => {
  for (const say of [zh, en]) {
    const { doc, state, spy, renders, lesson } = page(4, say);
    lesson.init();
    const node = (i) => doc.el("node" + i), count = () => doc.el("count").textContent, wire = () => doc.el("wire").attrs.d;
    const names = say === en ? ["Inequality", "Military power", "Political conflict", "Civil wars and instability", "Towards the Principate"] : ["社会不平等", "军权个人化", "政治冲突", "内战与政治动荡", "走向元首制"];
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => node(i).attrs.role), ["button", "button", "button", "button", "button"]);
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => node(i).attrs.tabindex), ["0", "0", "0", "0", "-1"], "结果框只是连线的另一头，平时不进 Tab 顺序");
    assert.deepEqual([0, 1, 2, 3].map((i) => node(i).attrs["aria-pressed"]), ["false", "false", "false", "false"]);
    assert.equal(spy.named("write").length, 0, "还没连线，手写区不出现");
    // 结果框上按回车：没有选中原因，没反应
    node(4).fire("keydown", { key: "Enter" });
    assert.deepEqual(state.links, []);
    assert.equal(count(), "0 / 4");
    // 「社会不平等」上回车 = 选中：框加粗、线指向「内战与政治动荡」、计数处说明下一步、焦点挪到该连的框；结果框此刻可聚焦
    node(0).fire("keydown", { key: "Enter" });
    assert.equal(wire(), "M135 52 L400 209");
    assert.ok(node(0).classes.has("picked"));
    assert.equal(count(), say === en ? "Selected “Inequality”. Press Enter to link it to “Civil wars and instability”; Esc cancels." : "已选中「社会不平等」，回车连到「内战与政治动荡」，Esc 取消。");
    assert.equal(doc.active, node(3), "焦点挪到它该连的框");
    assert.deepEqual(state.links, [], "选中不算连上");
    assert.equal(renders.length, 0, "选中不存档、不重渲染");
    // 在「内战与政治动荡」上回车 = 连线：存档 + 重渲染（与松手同一段），线头收掉，焦点回到原因上
    node(3).fire("keydown", { key: "Enter" });
    assert.deepEqual(state.links, [0]);
    assert.equal(renders.length, 1);
    assert.equal(wire(), undefined);
    assert.ok(!node(0).classes.has("picked"));
    assert.equal(node(0).attrs["aria-pressed"], "true");
    assert.equal(count(), "1 / 4");
    assert.equal(doc.active, node(0), "连上之后焦点回到原因上，接着 Tab 就是下一个原因");
    assert.equal(spy.named("write").length, 0, "重渲染由外壳负责重开手写区（这里 render 是桩）");
    // 选中「军权个人化」后在别的原因上回车：没连上，与松手落在框外同一句话，选中结束
    node(1).fire("keydown", { key: " " });
    assert.equal(wire(), "M400 52 L400 209");
    assert.equal(doc.active, node(3));
    node(2).fire("keydown", { key: "Enter" });
    assert.deepEqual(state.links, [0]);
    assert.equal(wire(), undefined);
    assert.equal(count(), say === en ? "End inside the next box." : "试着把线画进下一个框。");
    assert.ok(!node(1).classes.has("picked"));
    // 再选它、Esc：线收、计数复原、焦点回到它
    node(1).fire("keydown", { key: "Enter" });
    node(1).fire("keydown", { key: "Escape" });
    assert.equal(wire(), undefined);
    assert.equal(count(), "1 / 4");
    assert.equal(doc.active, node(1));
    assert.deepEqual(state.links, [0]);
    // 「内战与政治动荡」是原因也是结果：选中它 → 线指向「走向元首制」，焦点在结果框；回车连上
    node(3).fire("keydown", { key: "Enter" });
    assert.equal(wire(), "M400 209 L400 347");
    assert.equal(doc.active, node(4));
    assert.equal(node(4).attrs.tabindex, "0", "选中之后结果框进 Tab 顺序");
    node(4).fire("keydown", { key: "Enter" });
    assert.deepEqual(state.links, [0, 3]);
    assert.equal(node(4).attrs.tabindex, "-1", "连上之后结果框退出 Tab 顺序");
    assert.equal(doc.active, node(3));
    // 已连上的再连一次：不重复
    node(0).fire("keydown", { key: "Enter" }); node(3).fire("keydown", { key: "Enter" });
    assert.deepEqual(state.links, [0, 3]);
    // 选中时在结果框上按空格同样算连线；别处的键不算
    node(1).fire("keydown", { key: "Enter" }); node(3).fire("keydown", { key: " " });
    assert.deepEqual(state.links, [0, 3, 1]);
    node(2).fire("keydown", { key: "a" }); node(2).fire("keydown", { key: "ArrowRight" });
    assert.deepEqual(state.links, [0, 3, 1]);
    assert.equal(wire(), undefined);
    if (say === en) {
      assert.equal(CJK.test(count() + [0, 1, 2, 3, 4].map((i) => node(i).attrs["aria-pressed"]).join("")), false);
      assert.equal(CJK.test(lesson.html), false, "英文第 5 页零中文");
    }
    assert.ok(names.every((n) => lesson.html.includes(n)));
  }
  // 手写区：连上第一条线之后外壳打开（重渲染后的那一遍 init）
  const linked = page(4, zh, { links: [0] });
  linked.lesson.init();
  assert.equal(linked.spy.named("write").length, 1);
});

test("第 5 页连线地图：指针拖线照旧；键盘正选着时又去拖或拖线被取消，先收掉选中；源码里松手与回车走同一个 settle()", () => {
  const { doc, state, renders, lesson } = page(4, zh);
  lesson.init();
  const map = doc.el("map"), node = (i) => doc.el("node" + i), count = () => doc.el("count").textContent, wire = () => doc.el("wire").attrs.d;
  // 从「社会不平等」拖到「内战与政治动荡」→ 连上
  stroke(map, [135, 60], [400, 200]);
  assert.deepEqual(state.links, [0]);
  assert.equal(renders.length, 1);
  // 松手落在框外：那句话、不存
  stroke(map, [665, 60], [135, 60]);
  assert.deepEqual(state.links, [0]);
  assert.equal(count(), "试着把线画进下一个框。");
  // 拖到一半取消：线收、计数复原、不存
  map.onpointerdown(at("pointerdown", 665, 60)); map.onpointermove(at("pointermove", 300, 300));
  assert.equal(wire(), "M665 52 L300 300");
  map.onpointercancel({ ...at("pointercancel", 300, 300), pointerId: 1 });
  assert.equal(wire(), undefined);
  assert.equal(count(), "1 / 4");
  assert.deepEqual(state.links, [0]);
  // 键盘选中「政治冲突」后改用指针拖「军权个人化」：选中先收掉，这一拖照常
  node(2).fire("keydown", { key: "Enter" });
  assert.ok(node(2).classes.has("picked"));
  stroke(map, [400, 60], [400, 200]);
  assert.ok(!node(2).classes.has("picked"));
  assert.equal(wire(), undefined);
  assert.deepEqual(state.links, [0, 1]);
  const src = read("rome.js");
  assert.match(src, /settle\(Math\.abs\(p\.x-a\)<185&&Math\.abs\(p\.y-b\)<54\);/);
  assert.match(src, /const from=settle\(i===targetOf\(src\)\);/);
  // 连线的入档只剩 settle() 里那一句；「落在框外」那句话也只剩一处
  assert.match(src, /function settle\(hit\)\{[\s\S]*?if\(!links\.includes\(from\)\)links\.push\(from\);\s*save\(\);render\(\);sync\(\);/);
  assert.equal((src.match(/links\.push\(/g) || []).length, 1);
  assert.equal((src.match(/试着把线画进下一个框。/g) || []).length, 1);
});

// ───────── 标记与样式（源码层） ─────────
test("键盘焦点落上去看得见（lab.css 只用色板）；事件卡的开标签不改（内容审计测试逐字锁定，可聚焦属性在 init 里补）；#count 主动播报；新增文案中英成对、不含技术词", () => {
  const css = read("lab.css"), republicSrc = read("republic.js"), romeSrc = read("rome.js");
  assert.match(css, /#chronology g:focus-visible rect,#map g\[role="button"\]:focus-visible rect\{stroke:var\(--accent\);stroke-width:4\}/);
  assert.match(css, /#chronology \.here,#map \.picked rect\{stroke:var\(--accent\);stroke-width:4;stroke-dasharray:none\}/);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}([^0-9a-zA-Z_-]|$)/, "lab.css 仍然没有颜色字面值");
  for (const say of [zh, en]) {
    const map = page(4, say).lesson.html;
    for (let i = 0; i < 5; i++) assert.match(map, new RegExp(`<g id="node${i}" transform="translate\\([^)]*\\)"><rect`), `第 ${i} 个框有稳定的 id`);
    assert.match(map, /<p id="count" class="result" aria-live="polite">0 \/ 4<\/p>/);
    const timeline = page(3, say).lesson.html;
    assert.match(timeline, /<g id="event2" transform="translate\(103 54\)">\s*<rect[^>]*\/>\s*<text[^>]*>[^<]+<\/text><\/g>/, "事件卡的开标签一字不改");
    assert.doesNotMatch(timeline, /<g id="event\d"[^>]*tabindex/, "可聚焦属性不在 HTML 里");
  }
  // 文案是拼出来的（中间插年份 / 框的名字），所以按半句查：每一半中英都在、成对出现
  const both = `${republicSrc}${romeSrc}`;
  for (const [z, e] of [
    ["要放在前 ", "Place at "],
    [" 年。左右箭头换年份，回车放下，Esc 放回原处。", " BCE. Left and right arrows change the year, Enter places it, Esc puts it back."],
    ["已选中「", "Selected “"],
    ["」，回车连到「", "”. Press Enter to link it to “"],
    ["」，Esc 取消。", "”; Esc cancels."],
  ]) {
    for (const half of [z, e]) assert.equal(both.split(half).length, 2, `${half}：源码里恰好一处`);
    assert.equal(CJK.test(e), false, `${e}：英文一侧不含中文`);
    assert.doesNotMatch(z + e, TECHY, `${z}：学习者语言`);
  }
  assert.ok(romeSrc.includes('<g id="node${i}" transform='));
});
