// 互动卡纸面全手写（2026-12-30 行为调整）：无打字输入框、非 draw 框放大且不重叠、笔画驱动门控、标签不盖墨。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { library } from "../public/interact-library.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, "public", f), "utf8");

test("互动卡页全手写：无打字输入框、无 act-in-*，框内提示写或画中英成对，dock 只给提示标签", () => {
  const html = read("activity.html"), js = read("activity.js");
  assert.doesNotMatch(html, /<input|<textarea/i, "activity.html 不得有 input / textarea");
  assert.ok(html.includes('id="actUndo"') && html.includes('id="actDone"'), "保留写好了并新增撤销一笔");
  assert.doesNotMatch(js, /type\s*=\s*["']text["']/, "activity.js 不得创建 text 输入框");
  assert.doesNotMatch(js, /act-in-|写一句…|Type here…/, "旧的打字输入框与打字占位全部移除");
  assert.ok(js.includes("在这里写或画 · 鼠标、手指或笔都行") && js.includes("Write or draw here · mouse, finger or pen"), "框内手写提示中英成对");
  assert.ok(js.includes("在这里画 · 鼠标、手指或笔都行") && js.includes("Sketch here · mouse, finger or pen"), "画图框提示中英成对");
  assert.ok(js.includes("撤销一笔") && js.includes("Undo stroke"), "撤销按钮中英成对");
  // dock 只生成 span.chip 提示，不用 label.field 包输入框
  assert.ok(!js.includes("className = 'field'"), "dock 不再渲染输入框 label.field");
  // 标签文字（我来标意思）只在框右上角写「已标意思」标记，不把标签字符串画进框内压住笔迹
  const drawInputSrc = js.slice(js.indexOf("function drawInput("), js.indexOf("function drawReveal("));
  assert.doesNotMatch(drawInputSrc, /text\(c,\s*st\.text|wrap\(c,\s*st\.text|st\.text\[inp\.id\]\s*\)/, "drawInput 不把 st.text 当正文绘制，只允许检查是否非空来画已标意思标记");
});

test("互动卡框布局：全部 16 条库实例的非 draw 框放大，互不重叠，不压题面也不进对照区", () => {
  const js = read("activity.js");
  const start = js.indexOf("function layoutInputBoxes(");
  assert.ok(start > 0, "有 layoutInputBoxes");
  const end = js.indexOf("const boxOf =", start);
  const body = js.slice(start, end);
  const fn = new Function("IN_TOP", "IN_BOTTOM", "IN_GAP", body + "; return layoutInputBoxes;")(50, 630, 20);
  // 与 activity.js 的 IN 映射一致：IN = { x: 50, y: 300, s: 1.1 }，题面卡底 346，对照区顶 1010
  const toCanvas = (r) => ({ x: 50 + r.x * 1.1, y: 300 + r.y * 1.1, w: r.w * 1.1, h: r.h * 1.1 });
  for (const a of library) {
    const laid = fn(a.elicit.inputs);
    const boxes = a.elicit.inputs.map((inp) => ({ inp, c: toCanvas(laid.get(inp.id)) }));
    for (const { inp, c } of boxes) {
      assert.ok(c.y >= 350, `${a.template} ${inp.id} 不压题面卡（顶 ${c.y}）`);
      assert.ok(c.y + c.h <= 1000, `${a.template} ${inp.id} 不进对照区（底 ${c.y + c.h}）`);
      if (inp.kind !== "draw") assert.ok(c.h >= 160, `${a.template} ${inp.id} 手写框高度足够（${c.h}）`);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const A = boxes[i].c, B = boxes[j].c;
      const overlapW = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
      const overlapH = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
      assert.ok(overlapW <= 0 || overlapH <= 0, `${a.template} ${boxes[i].inp.id} 与 ${boxes[j].inp.id} 不得重叠`);
    }
  }
});

test("互动卡门控与撤销：非 draw 输入按笔画数折算 chars，撤销清空墨时同步清掉标义标签", () => {
  const js = read("activity.js");
  const s0 = js.indexOf("function stateOf("), s1 = js.indexOf("const supported =", s0);
  assert.ok(s0 > 0 && s1 > s0, "有 stateOf");
  assert.ok(js.slice(s0, s1).includes("strokes * 2"), "非 draw 输入 chars 由笔画数折算");
  const u0 = js.indexOf("function undoInk("), u1 = js.indexOf("doneBtn.onclick = reveal", u0);
  assert.ok(u0 > 0 && u1 > u0, "有 undoInk");
  const undoSrc = js.slice(u0, u1);
  assert.ok(undoSrc.includes("ref.strokes.pop()") && undoSrc.includes("delete st.ink[id]") && undoSrc.includes("delete st.text[id]"), "撤销最后一笔时清空该框墨迹与标义");
  // 非 draw 输入不再有 type 输入事件埋点（打字已不存在）
  assert.ok(!js.includes("ix('type'"), "互动卡不再产生 type 打字事件");
});
