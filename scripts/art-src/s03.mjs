// scripts/art-src/s03.mjs
// S03 · 公元前 31 年 亚克兴海战（31 BCE - Battle of Actium）
// 运行：node scripts/art-src/s03.mjs  → 合并写入 public/rome/art-s.mjs 的 S03 条目
//
// 构图对照 public/rome/S03.png：
//   顶部红色标题 → 左侧大型舰队（安东尼与克娄巴特拉一方，5 艘大船，由左下向右上排开）
//   → 右侧较小舰队（屋大维一方，4 艘小船，其中 3 艘起火，红色火苗）→ 中央 "Octavian wing" 标注
//   → 两舰队之间的对射箭头（右向 3、左向 1）→ 海面波浪短线
//   → 底部 4 节点时间线（第 3 节点填红）+ 说明 "Antony and Cleopatra were defeated at sea."
// 配色：墨色 #181818 + 红 #b4553f（标题、火苗、当前时间线节点）。
import {createPen, writeArtFile, artStats, INK, RED} from "../ink-svg.mjs";
import {frame, arrowCurve, timeline} from "./s-parts.mjs";

const pen = createPen({title: "31 BCE · 亚克兴海战（Battle of Actium）"});

// 局部坐标：原点在吃水线中点，+u 船头方向，+v 向下；基准船长约 170
function warship(x, y, s, {small = false, dir = 1} = {}) {
  const f = frame(pen, x, y, dir, s);
  // 船体：舷墙线（向船头翘起）+ 船底龙骨线
  f.curve([[-78, -30], [-56, -20], [-20, -16], [20, -16], [54, -23], [76, -40], [88, -60]], {w: 3.4});
  f.curve([[-78, -30], [-72, -6], [-46, 8], [-10, 14], [28, 12], [56, 0], [76, -22], [88, -60]], {w: 3.6});
  f.curve([[-78, -30], [-88, -42], [-82, -54], [-74, -50]], {w: 2.6});            // 船尾卷饰
  if (!small) {
    f.circle(66, -32, 4.5, {w: 2});                                                // 船眼
    f.dot(-36, -25, 3.4); f.dot(-14, -25, 3.4); f.dot(8, -25, 3.4); f.dot(30, -27, 3.4); // 舷侧圆盾
    for (let i = 0; i < 3; i++) f.line(-38 + i * 22, 12, -30 + i * 22, 27, 2.1);  // 桨
  } else {
    for (let i = 0; i < 2; i++) f.line(-22 + i * 22, 11, -15 + i * 22, 24, 2.1);
  }
  // 桅杆 + 帆桁 + 方帆 + 帆褶
  f.line(0, -16, 5, small ? -100 : -116, 3.2);
  f.line(-40, small ? -90 : -104, 46, small ? -94 : -108, 3);
  f.curve([[-36, small ? -89 : -102], [6, small ? -94 : -108], [42, small ? -92 : -105], [44, -50], [6, -42], [-38, -48]], {closed: true, w: 2.8});
  f.curve([[-14, small ? -90 : -103], [-13, -70], [-14, -47]], {w: 1.5});
  f.curve([[20, small ? -92 : -106], [21, -72], [20, -47]], {w: 1.5});
  f.line(5, small ? -100 : -116, -70, -28, 1.2);                                   // 后支索
  f.line(-66, -16, -88, 15, 2.6);                                                  // 舵桨
}
// 红色火苗（在右翼小船帆/甲板处）：外焰 + 内焰
function flame(x, y, s) {
  const f = frame(pen, x, y, 1, s);
  f.curve([[-8, 10], [-11, 0], [-5, -5], [-6, -14], [0, -20], [4, -11], [8, -5], [5, 4], [9, 9], [0, 12]], {closed: true, w: 2.2, color: RED});
  f.curve([[-2, 8], [-3, 2], [0, -6], [3, 1], [2, 7]], {w: 1.6, color: RED});
}

// ── 标题 ───────────────────────────────────────────────────────────────────────
pen.label("31 BCE - Battle of Actium", 500, 46, 32, {anchor: "middle", color: RED});

// ── 海面波浪（先画底纹，再被船体压住）───────────────────────────────────────────
const waves = [
  [120, 370, 100, 5], [250, 392, 120, 5], [390, 368, 100, 5], [330, 222, 80, 4],
  [690, 388, 120, 5], [830, 380, 110, 5], [600, 412, 90, 4],
  [470, 330, 70, 4], [905, 246, 70, 4],
];
for (const [x, y, w, a] of waves) pen.curve([[x - w / 2, y], [x - w / 4, y - a], [x, y], [x + w / 4, y + a], [x + w / 2, y]], {w: 2.2});

// ── 左翼大舰队（由后到前）──────────────────────────────────────────────────────
warship(372, 252, 0.82);
warship(456, 240, 0.78);
warship(272, 326, 0.94);
warship(140, 334, 0.96);

// ── 右翼小舰队（屋大维一方；3 艘起火）─────────────────────────────────────────
warship(776, 302, 0.6, {small: true});
warship(934, 312, 0.6, {small: true});
warship(858, 340, 0.64, {small: true});
warship(658, 350, 0.68, {small: true});
flame(690, 296, 1.0);
flame(866, 286, 0.9);
flame(962, 274, 0.9);

// ── 两舰队之间的对射箭头 + 标注 ────────────────────────────────────────────────
arrowCurve(pen, [[478, 186], [516, 190], [556, 196]], {w: 2.6, head: 13});
arrowCurve(pen, [[638, 170], [600, 174], [560, 182]], {w: 2.6, head: 13});
arrowCurve(pen, [[492, 284], [528, 290], [566, 298]], {w: 2.6, head: 13});
arrowCurve(pen, [[528, 322], [562, 332], [600, 342]], {w: 2.6, head: 13});
arrowCurve(pen, [[612, 386], [576, 382], [540, 374]], {w: 2.6, head: 13});
pen.label("Octavian wing", 660, 238, 19, {anchor: "middle"});

// ── 底部 4 节点时间线（当前 = 第 3 节点，填红）+ 说明 ────────────────────────────
timeline(pen, [185, 385, 600, 805], 538, {active: 2, color: RED, r: 13});
pen.label("Antony and Cleopatra were defeated at sea.", 500, 596, 23, {anchor: "middle"});

const art = pen.result();
const target = new URL("../../public/rome/art-s.mjs", import.meta.url);
await writeArtFile(target, "ART_S", {S03: art}, {merge: true});
const s = artStats(art);
console.log(`S03: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
