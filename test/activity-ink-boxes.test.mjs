// 互动卡纸面全手写（2026-12-30 行为调整）：无打字输入框、非 draw 框放大且不重叠、笔画驱动门控、标签不盖墨。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { library, ACTIVITY_META } from "../public/interact-library.js";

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

test("互动卡框布局通病：中英 16 条全部左右同边（50..1150）、上下有序、互不重叠，该有的题干材料卡齐全且不泄答案", () => {
  const js = read("activity.js");
  const start = js.indexOf("function computeLayout(");
  assert.ok(start > 0, "有 computeLayout");
  const end = js.indexOf("// ==== 布局结束 ====", start);
  assert.ok(end > start, "布局结束标记存在");
  const computeLayout = new Function(js.slice(start, end) + "; return computeLayout;")();
  const measure = (s, size) => Array.from(String(s)).reduce((w, ch) => w + (ch.codePointAt(0) > 0x2e80 ? size : size * 0.55), 0);
  const withMaterial = new Set(["source-card", "error-diagnosis", "timeline", "question-role"]);
  for (const a of library) {
    const l = computeLayout(a, a.language, measure), tag = `${a.template} ${a.language}`;
    assert.ok(Math.abs(l.prompt.x - 50) < 1e-6 && Math.abs(l.prompt.x + l.prompt.w - 1150) < 1e-6, `${tag} 题面卡左右同边`);
    assert.ok(l.prompt.h >= 80, `${tag} 题面卡高度合理`);
    if (withMaterial.has(a.template)) {
      assert.ok(l.material && l.material.h > 80, `${tag} 有题干材料卡`);
      assert.ok(Math.abs(l.material.x - 50) < 1e-6 && Math.abs(l.material.x + l.material.w - 1150) < 1e-6, `${tag} 材料卡左右同边`);
      assert.ok(l.material.y >= l.prompt.y + l.prompt.h, `${tag} 材料卡在题面下方`);
      assert.ok(l.material.pill && !/markStep/.test(JSON.stringify(l.material.text || "")), `${tag} 材料卡不含门控答案标记`);
    } else {
      assert.equal(l.material, null, `${tag} 无材料的卡不硬塞空材料框`);
    }
    const topLimit = l.material ? l.material.y + l.material.h : l.prompt.y + l.prompt.h;
    const rects = a.elicit.inputs.map((inp) => l.boxes.get(inp.id));
    for (const r of rects) {
      assert.ok(Math.abs(r.x - 50) < 1e-6 && Math.abs(r.x + r.w - 1150) < 1e-6, `${tag} 输入框左右边线与题面/材料/对照对齐（x=${r.x}, right=${r.x + r.w}）`);
      assert.ok(r.y >= topLimit - 1e-6 && r.y + r.h <= 1010 - 10, `${tag} 输入框在材料下方、对照区上方且不重叠`);
      assert.ok(r.h >= 110, `${tag} 手写框高度足够（${r.h}）`);
    }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const A = rects[i], B = rects[j];
      const overlapW = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
      const overlapH = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
      assert.ok(overlapW <= 0 || overlapH <= 0, `${tag} 框 ${i} 与 ${j} 不重叠`);
    }
    if (l.material) assert.ok(l.material.y + l.material.h < Math.min(...rects.map((r) => r.y)), `${tag} 材料卡不压任何输入框`);
  }
  // 错例材料绝不包含错在哪一步的标记（markStep 属于答案，只在揭示后的 annotate 里出现）
  assert.ok(js.includes("error-diagnosis") && !/pill:[^\n]*markStep/.test(js), "错例材料不用 markStep");
});

test("模板名称与纪年通病：八个模板名无内部 T 编号、互不重复且中英齐备；时间线公元前用负数、按年份升序上轴", () => {
  const zhNames = library.filter((a) => a.language === "zh").map((a) => ACTIVITY_META[a.template].zh);
  const enNames = library.filter((a) => a.language === "en").map((a) => ACTIVITY_META[a.template].en);
  assert.equal(new Set(zhNames).size, 8, "八个中文名互不重复");
  assert.equal(new Set(enNames).size, 8, "八个英文名互不重复");
  for (const n of [...zhNames, ...enNames]) assert.ok(!/\bT\d/.test(n), "模板名不带内部 T 编号：" + n);
  for (const n of zhNames) assert.ok(n.length >= 3 && n.length <= 8 && !n.includes("·"), "中文名简洁统一、无长短不一副标题：" + n);
  for (const a of library.filter((x) => x.template === "timeline")) {
    assert.ok(a.reveal.params.events.every((e) => e.year < 0 && Number.isInteger(e.year)), "四个年份都是公元前（负数）：" + a.language);
  }
  const js = read("activity.js");
  assert.ok(js.includes("y < 0 ? (lang === 'zh' ? `前 ${-y} 年` : `${-y} BCE`)"), "负数年份画成前 X 年 / X BCE");
  const tlSrc = js.slice(js.indexOf("function drawTimeline("), js.indexOf("function drawTable("));
  assert.ok(tlSrc.includes(".sort((x, y) => Number(x.year) - Number(y.year))"), "揭示时间线按年份升序画，时间从左向右前进");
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
