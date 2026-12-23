// scripts/art-src/s06.mjs
// S06 · 长期压力 · 政治冲突（CAUSE 2 - Political Conflict / The Senate in debate）
// 运行：node scripts/art-src/s06.mjs  → 合并写入 public/rome/art-s.mjs 的 S06 条目
//
// 构图对照 public/rome/S06.png：
//   顶部居中圆角题牌 "The Senate in debate" → 拱顶大厅边框（两端穹顶弧带 + 两侧立柱）
//   → 两侧阶梯看台：左群元老面向右、右群元老面向左，各自举手/伸臂激烈辩论
//   → 上半部对话气泡（左 "Reform!"、右 "NO!" 为红字，其余空白气泡 + 中央小箭头互指）
//   → 袍上少量红色排线（冲突/情绪）→ 底部红色说明 "CAUSE 2 - Political Conflict"
// 配色：墨色 #181818 + 红 #b4553f（关键词气泡文字、袍上排线、底部说明）。
import {createPen, writeArtFile, artStats, INK, RED} from "../ink-svg.mjs";
import {frame, roundRect, arrowCurve, column} from "./s-parts.mjs";

const pen = createPen({title: "CAUSE 2 · 政治冲突（Political Conflict）"});

// ── 底部标题（文字标签不占笔画）────────────────────────────────────────────────
pen.label("CAUSE 2  -  Political Conflict", 500, 594, 28, {anchor: "middle", color: RED});

// ── 题牌 + 大厅外框（顶边在题牌两侧断开）────────────────────────────────────────
roundRect(pen, 362, 24, 276, 50, 22, {w: 2.8});
pen.label("The Senate in debate", 500, 57, 21, {anchor: "middle"});
pen.line(48, 48, 360, 48, 3.4);
pen.line(640, 48, 952, 48, 3.4);
pen.line(48, 48, 48, 472, 3.4);
pen.line(952, 48, 952, 472, 3.4);
pen.line(48, 472, 952, 472, 3.4);

// ── 穹顶弧带（左右角）+ 少量放射短线 ───────────────────────────────────────────
pen.curve([[54, 150], [80, 104], [146, 70], [240, 56]], {w: 3.2});
pen.curve([[54, 164], [88, 120], [152, 90], [240, 76]], {w: 2.2});
pen.curve([[946, 150], [920, 104], [854, 70], [760, 56]], {w: 3.2});
pen.curve([[946, 164], [912, 120], [848, 90], [760, 76]], {w: 2.2});
for (const [x1, y1, x2, y2] of [[94, 128, 80, 108], [152, 86, 142, 72], [906, 128, 920, 108], [848, 86, 858, 72]]) {
  pen.line(x1, y1, x2, y2, 2);
}

// ── 两侧立柱（简化：柱头 + 柱身 + 竖槽）────────────────────────────────────────
column(pen, 84, 156, 312, {ww: 19, flutes: 1, volute: false, w: 3.2});
column(pen, 916, 156, 312, {ww: 19, flutes: 1, volute: false, w: 3.2});

// ── 阶梯看台（左）与镜像（右）+ 中央地面弧线 ────────────────────────────────────
for (const [pts, w] of [
  [[[56, 352], [172, 352], [172, 394]], 2.6],
  [[[56, 394], [232, 394], [232, 438]], 2.6],
  [[[56, 438], [300, 438], [300, 472]], 3],
  [[[944, 352], [828, 352], [828, 394]], 2.6],
  [[[944, 394], [768, 394], [768, 438]], 2.6],
  [[[944, 438], [700, 438], [700, 472]], 3],
]) pen.poly(pts, {w});
pen.curve([[384, 468], [450, 461], [500, 462], [552, 461], [616, 468]], {w: 2});

// ── 元老模板：圆头 + 托加袍 + 单臂手势，朝中心（dir=+1 面向右）───────────────────
function senator(x, footY, dir, s, {pose = 0, red = false} = {}) {
  const f = frame(pen, x, footY - 64 * s, dir, s);
  f.circle(0, 0, 17, {w: 2.9});
  f.dot(6, -3, 2.4);
  f.curve([[3, 4], [7, 6], [11, 4]], {w: 1.8});              // 嘴
  f.curve([[-14, 20], [-28, 30], [-35, 64], [-12, 72], [12, 72], [35, 64], [28, 30], [14, 20]], {closed: true, w: 2.9});
  f.curve([[2, 24], [-8, 44], [-14, 64]], {w: 1.8});         // 袍褶
  if (red) f.line(-22, 34, -10, 62, 1.6, {color: RED});
  if (pose === 0) { f.poly([[16, 30], [36, 18], [44, -4]], {w: 2.6}); f.dot(45, -8, 3.8); }
  else if (pose === 1) { f.poly([[18, 32], [42, 28], [52, 18]], {w: 2.6}); f.dot(55, 15, 3.8); }
  else { f.poly([[18, 32], [40, 42], [48, 34]], {w: 2.6}); f.dot(50, 31, 3.8); }
}
// 左群（面向右）：上层看台 2 人 + 下层 3 人
senator(112, 352, 1, 0.86, {pose: 0});
senator(178, 352, 1, 0.86, {pose: 1});
senator(106, 438, 1, 1.0, {pose: 1});
senator(178, 438, 1, 1.0, {pose: 0, red: true});
senator(252, 438, 1, 1.0, {pose: 2});
// 右群（面向左，镜像）
senator(888, 352, -1, 0.86, {pose: 1});
senator(822, 352, -1, 0.86, {pose: 2, red: true});
senator(894, 438, -1, 1.0, {pose: 0, red: true});
senator(822, 438, -1, 1.0, {pose: 1});
senator(748, 438, -1, 1.0, {pose: 2});

// ── 对话气泡（椭圆 + 尾巴；"Reform!" / "NO!" 红字）──────────────────────────────
function bubble(cx, cy, rx, ry, rot, tail) {
  pen.ellipse(cx, cy, rx, ry, {rot, w: 2.8});
  pen.poly(tail, {w: 2.6});
}
bubble(170, 238, 56, 27, -4, [[152, 263], [134, 290], [174, 267]]);
pen.label("Reform!", 170, 246, 21, {anchor: "middle", color: RED});
bubble(268, 146, 36, 23, -6, [[250, 166], [238, 188], [268, 170]]);
bubble(324, 204, 28, 19, 5, [[308, 220], [300, 240], [324, 223]]);

bubble(598, 158, 34, 22, 8, [[612, 178], [628, 200], [604, 182]]);
pen.label("NO!", 600, 166, 21, {anchor: "middle", color: RED});
bubble(668, 198, 42, 26, -5, [[650, 220], [636, 242], [666, 223]]);
bubble(722, 258, 45, 27, 4, [[706, 283], [696, 308], [726, 285]]);

// ── 中央互指的小箭头 ───────────────────────────────────────────────────────────
arrowCurve(pen, [[516, 190], [492, 188], [468, 192]], {w: 2.4, head: 11});
arrowCurve(pen, [[450, 246], [478, 250], [502, 258]], {w: 2.4, head: 11});
arrowCurve(pen, [[546, 272], [520, 268], [498, 272]], {w: 2.4, head: 11});
arrowCurve(pen, [[492, 326], [518, 334], [546, 344]], {w: 2.4, head: 11});

const art = pen.result();
const target = new URL("../../public/rome/art-s.mjs", import.meta.url);
await writeArtFile(target, "ART_S", {S06: art}, {merge: true});
const s = artStats(art);
console.log(`S06: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
