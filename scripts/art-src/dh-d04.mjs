// scripts/art-src/dh-d04.mjs
// D04 · 政治冲突（竞争诉诸威胁与暴力，协商与制度约束被削弱，长期压力之一）
// 运行：node scripts/art-src/dh-d04.mjs  （合并写入 public/rome/art-dh.mjs 的 D04）
//
// 构图对照 public/rome/D04.png：
//   上方中央是元老院议事厅（剖面式神庙：山花 + 檐梁 + 四柱 + 台阶，厅内拱形壁龛与弧形长凳）；
//   左侧两位托加元老："TRADITION UPHOLDS ROME!" 气泡 → 底部 "Competing Interests" 标签框（引线指向他们）；
//   右侧两位元老（红袍缘 = 要求变革的一方）：小气泡 "Political Rivalry" + 大气泡 "CHANGE IS NECESSARY!"；
//   中央台阶前三位元老在争辩："LET REASON PREVAIL!" 气泡 + 底部 "Institutional Instability" 标签框；
//   两侧各一支粗箭头压向中央（左墨、右红），表示竞争的压力同时挤向制度。
// 配色：墨色 + 红（右侧“变革派”的袍缘、压向中央的红箭头）。
import {INK, RED, makeFrame, orator, arrow, emit, newPen} from "./dh-kit.mjs";

const pen = newPen("Political Conflict · Competing Interests and Institutional Instability");
const T = {anchor: "middle"};

// ── 上方：元老院议事厅（剖面式神庙，厅内是拱形壁龛与弧形长凳）──────────────────────
{
  const x = 326, y = 74, w = 348, pedBase = 128, colTop = 152, base = 250, foot = 276;
  pen.poly([[x, pedBase], [x + w / 2, y], [x + w, pedBase]], {closed: true, w: 3.4});         // 山花
  pen.poly([[x + 26, pedBase - 6], [x + w / 2, y + 22], [x + w - 26, pedBase - 6]], {w: 1.9}); // 山花内框
  pen.line(x - 4, colTop, x + w + 4, colTop, 3.4);                                            // 檐部下沿
  pen.line(x - 8, pedBase, x - 4, colTop, 2.6); pen.line(x + w + 8, pedBase, x + w + 4, colTop, 2.6);
  // 厅内：拱形壁龛 + 弧形长凳（位于两根内柱之间）
  pen.poly([[472, 232], [472, 208], [485, 194], [515, 194], [528, 208], [528, 232]], {w: 2.6}); // 拱形壁龛
  pen.curve([[442, 246], [454, 228], [500, 220], [546, 228], [558, 246]], {w: 2.8});          // 弧形长凳
  // 四柱（外二柱夹着内二柱，内二柱之间是龛与长凳）
  for(const cx of [346, 424, 576, 654]){
    pen.poly([[cx + 12, colTop + 5], [cx - 8, colTop + 5], [cx - 8, base - 1]], {w: 3.2});     // 柱头 + 左缘
    pen.line(cx + 8, colTop + 5, cx + 8, base - 1, 3.2);                                       // 右缘
  }
  // 台阶
  pen.line(x - 6, base, x + w + 6, base, 3.6);
  pen.line(x - 34, foot, x + w + 34, foot, 3.4);
  pen.line(x - 6, base, x - 34, foot, 2.6); pen.line(x + w + 6, base, x + w + 34, foot, 2.6);
}

// ── 演说者：左二（传统派）/ 右二（变革派，红袍缘）/ 中三（台阶前争辩）──────────────────
// 左组（面向右，朝中央）：右后左前
orator(makeFrame(pen, 172, 262, 1, .84), {hair: "curly", beard: "full", arm: "raise"});
orator(makeFrame(pen, 92, 268, 1, .84), {hair: "short", beard: "short", arm: "none"});
// 右组（面向左，朝中央；dir=-1）：左后右前
orator(makeFrame(pen, 836, 262, -1, .84), {hair: "curly", beard: "short", arm: "high", color: RED});
orator(makeFrame(pen, 916, 268, -1, .84), {hair: "short", beard: "full", arm: "none", color: RED});
// 中组（站在台阶前）：左者朝右、右者朝左，各伸一指；中者被夹在中间
orator(makeFrame(pen, 604, 354, -1, .76), {hair: "curly", beard: "full", arm: "point"});
orator(makeFrame(pen, 506, 360, -1, .76), {hair: "short", beard: "short", arm: "none", drape: false});
orator(makeFrame(pen, 408, 356, 1, .76), {hair: "curly", beard: "short", arm: "point"});

// ── 粗箭头：两侧的竞争压力同时挤向中央 ────────────────────────────────────────────
arrow(pen, 290, 392, 366, 392, {w: 4.6, head: 16, spread: 26, color: INK});
arrow(pen, 712, 392, 642, 392, {w: 4.6, head: 16, spread: 26, color: RED});

// ── 对话气泡（手绘方框 + 三角尾）────────────────────────────────────────────────
function box(x0, y0, x1, y1, w = 2.8, color){
  pen.poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], {closed: true, w, color});
}
function bubble(x0, y0, x1, y1, tail, lines, size = 19, color){
  box(x0, y0, x1, y1, 2.8, color);
  pen.poly(tail, {closed: true, w: 2.6, color});
  const cx = (x0 + x1) / 2, n = lines.length, lh = size + 5;
  lines.forEach((t, i) => pen.label(t, cx, (y0 + y1) / 2 - (n - 1) * lh / 2 + size * .36 + i * lh, size, {anchor: "middle", color}));
}
bubble(76, 128, 262, 188, [[110, 188], [100, 216], [138, 188]], ["TRADITION", "UPHOLDS ROME!"]);        // 左：传统
bubble(766, 62, 956, 100, [[851, 100], [856, 108], [862, 100]], ["Political Rivalry"]);                    // 右上小气泡
pen.line(856, 104, 860, 128, 2.6);                                                                         // 小气泡引向大气泡
bubble(768, 128, 954, 194, [[800, 194], [786, 222], [828, 194]], ["CHANGE IS", "NECESSARY!"]);            // 右：变革
bubble(394, 282, 634, 326, [[540, 326], [552, 344], [572, 326]], ["LET REASON PREVAIL!"], 18);            // 中：理性

// ── 底部标签框 + 引线 ─────────────────────────────────────────────────────────
box(48, 502, 292, 544);
pen.label("Competing Interests", 170, 531, 20, T);
pen.line(174, 502, 166, 448, 2.6);                                               // 引线指向左组脚下
box(372, 552, 674, 594);
pen.label("Institutional Instability", 523, 581, 20, T);
pen.line(518, 552, 512, 526, 2.6);                                               // 引线指向中组脚下

// ── 产出 ─────────────────────────────────────────────────────────────────────
await emit("D04", pen.result());
