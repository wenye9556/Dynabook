// scripts/art-src/s02.mjs
// S02 · 公元前 43 年 后三头同盟（43 BCE - Second Triumvirate）
// 运行：node scripts/art-src/s02.mjs  → 合并写入 public/rome/art-s.mjs 的 S02 条目
//
// 构图对照 public/rome/S02.png：
//   顶部红色标题 → 顶点圆点向下张开的三角形结盟线 → 左侧屋大维（月桂冠、托加袍）
//   → 中央安东尼（卷发络腮胡、胸甲+皮条裙、披风、右手持短剑下指）→ 右侧雷必达（短卷发+络腮胡、托加袍）
//   → 三人牵手相连（中央手位下方垂着短剑）→ 底部 4 节点时间线（第 2 节点填红）
//   → 说明 "An official three-man alliance divided power."
// 配色：墨色 #181818 + 红 #b4553f（标题、月桂叶、剑柄、当前时间线节点）。
import {createPen, writeArtFile, artStats, INK, RED} from "../ink-svg.mjs";
import {frame, face, curlyCap, beardCurls, laurel, togaBody, armTo, timeline, W_OUT, W_MID} from "./s-parts.mjs";

const pen = createPen({title: "43 BCE · 后三头同盟（Second Triumvirate）"});

// ── 标题 ───────────────────────────────────────────────────────────────────────
pen.label("43 BCE - Second Triumvirate", 500, 46, 31, {anchor: "middle", color: RED});

// ── 结盟三角：顶点圆点 + 两条斜线落向两侧人物肩后 ───────────────────────────────
pen.dot(500, 80, 5.5);
pen.line(497, 84, 296, 216, 2.4);
pen.line(503, 84, 704, 216, 2.4);

const CLASP_L = [306, 322], CLASP_R = [692, 322];

// ── 左：屋大维（月桂冠、无髯、微笑、托加袍）─────────────────────────────────────
{
  const f = frame(pen, 190, 236, 1, 0.96);
  togaBody(f, {hem: 198, drape: 2});
  face(f, {smile: 1});
  laurel(f, {color: RED, leaves: 9});
  armTo(pen, [124, 296], [112, 368], {spread: 10, handR: 8.5});        // 垂在身侧的右臂
  armTo(pen, [248, 294], [CLASP_L[0] - 4, CLASP_L[1]], {spread: 10, handR: 9}); // 伸向中央的左臂
}
// ── 右：雷必达（短卷发、络腮胡、托加袍；镜像）───────────────────────────────────
{
  const f = frame(pen, 810, 236, -1, 0.96);
  togaBody(f, {hem: 198, drape: 2});
  face(f, {smile: 0.4, brows: true});
  curlyCap(f, {bumps: 6, amp: 7.5});
  beardCurls(f, {bumps: 4});
  armTo(pen, [876, 296], [888, 368], {spread: 10, handR: 8.5});
  armTo(pen, [752, 294], [CLASP_R[0] + 4, CLASP_R[1]], {spread: 10, handR: 9});
}

// ── 中央：安东尼（卷发 + 络腮胡 + 胸甲 + 皮条裙 + 披风 + 短剑）────────────────────
{
  const f = frame(pen, 500, 190, 1, 1.02);
  // 披风（在身体后，向观者右后方飘垂）
  f.curve([[96, 70], [132, 108], [144, 178], [136, 248], [114, 294]], {w: 3.6});
  f.curve([[104, 98], [122, 156], [116, 226], [100, 280]], {w: 1.9});
  // 颈
  f.line(-15, 34, -17, 54, 2.6);
  f.line(15, 34, 17, 54, 2.6);
  // 肩甲
  f.curve([[-28, 52], [-64, 55], [-92, 74], [-102, 102]], {w: W_OUT});
  f.curve([[28, 52], [64, 55], [92, 74], [102, 102]], {w: W_OUT});
  f.curve([[-72, 66], [-94, 86], [-96, 114]], {w: 2.2});
  f.curve([[72, 66], [94, 86], [96, 114]], {w: 2.2});
  // 胸甲
  f.curve([[-86, 110], [-82, 160], [-78, 200], [-74, 228]], {w: 3.4});
  f.curve([[86, 110], [82, 160], [78, 200], [74, 228]], {w: 3.4});
  f.curve([[-52, 114], [-24, 130], [0, 136], [24, 130], [52, 114]], {w: 2.2});
  f.curve([[-46, 132], [-26, 148], [-9, 153]], {w: 1.8});
  f.curve([[46, 132], [26, 148], [9, 153]], {w: 1.8});
  f.line(0, 136, 0, 186, 1.8);
  f.line(-34, 166, 34, 166, 1.6);
  // 腰带 + 带扣
  f.line(-77, 192, 77, 192, 3.2);
  f.line(-76, 204, 76, 204, 2.8);
  f.circle(0, 198, 8, {w: 2.2});
  // 皮条裙（6 条 U 形皮条 + 铆钉）
  for (const u of [-58, -35, -12, 11, 34, 57]) {
    f.poly([[u - 10.5, 207], [u + 10.5, 207], [u + 10.5, 250], [u + 7, 265], [u - 7, 265], [u - 10.5, 250]], {closed: true, w: 2.6});
    f.dot(u, 245, 3.2);
  }
  // 下摆内衬
  f.curve([[-44, 278], [-20, 288], [20, 288], [44, 278]], {w: 2.6});
  // 头
  face(f, {smile: 0.2});
  curlyCap(f, {bumps: 7, amp: 10});
  beardCurls(f, {bumps: 4});
  // 双臂：伸向两侧牵手
  armTo(pen, [412, 298], [CLASP_L[0] + 8, CLASP_L[1] + 2], {spread: 13, handR: 10.5});
  armTo(pen, [588, 298], [CLASP_R[0] - 8, CLASP_R[1] + 2], {spread: 13, handR: 10.5});
  // 短剑：握在右手（观者左），剑尖斜指右下
  const hx = 322, hy = 322, tx = 408, ty = 448;
  const dx = tx - hx, dy = ty - hy, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  pen.line(hx - ux * 18, hy - uy * 18, hx + ux * 2, hy + uy * 2, {w: 7, color: RED});          // 红握柄（从拳后伸出）
  pen.line(hx + ux * 9 + nx * 18, hy + uy * 9 + ny * 18, hx + ux * 9 - nx * 18, hy + uy * 9 - ny * 18, 3.4); // 护手
  const bx = hx + ux * 13, by = hy + uy * 13, mx = hx + ux * (L * .34), my = hy + uy * (L * .34);
  pen.poly([[bx + nx * 5, by + ny * 5], [mx + nx * 9, my + ny * 9], [tx, ty], [mx - nx * 9, my - ny * 9], [bx - nx * 5, by - ny * 5]], {closed: true, w: 2.6});
  pen.line(hx + ux * 20, hy + uy * 20, tx - ux * 9, ty - uy * 9, 1.1);
}

// ── 底部 4 节点时间线（当前 = 第 2 节点，填红）+ 说明 ────────────────────────────
timeline(pen, [185, 385, 600, 805], 538, {active: 1, color: RED, r: 13});
pen.label("An official three-man alliance divided power.", 500, 596, 23, {anchor: "middle"});

const art = pen.result();
const target = new URL("../../public/rome/art-s.mjs", import.meta.url);
await writeArtFile(target, "ART_S", {S02: art}, {merge: true});
const s = artStats(art);
console.log(`S02: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
