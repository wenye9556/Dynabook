// scripts/art-src/s09.mjs
// S09 · 结果：从共和国到元首制（OUTCOME - From Republic to Principate）
// 运行：node scripts/art-src/s09.mjs  → 合并写入 public/rome/art-s.mjs 的 S09 条目
//（内容审计 2026-12-23：原标题 "FINAL OUTCOME" 与箭头标注 "became" 带决定论意味，与课程「结局并非注定」的口径不一致，改为 "OUTCOME" / "led to"。）
//
// 构图对照 public/rome/S09.png：
//   左上红字 "OUTCOME" → 顶部圆角牌 "The Republic"
//   → 共和神庙正立面（山花 + 圆饰 + 四柱 + 横幅 + 横幅内三名元老 + 台基 + 散落石块）
//   → 向下粗箭头 → 右侧虚线弧形箭头 + 红字 "led to"
//   → 立像：月桂冠、举手指天、托加袍、另一手持剑下指，立于带排线的方基座（两侧小枝）
//   → 底部圆角牌 "The Principate" → 右侧红字 "From Republic / to Principate"
// 配色：墨色 #181818 + 红 #b4553f（标题/说明文字、虚线箭头、led to）。
import {createPen, writeArtFile, artStats, INK, RED} from "../ink-svg.mjs";
import {frame, roundRect, face, laurel, togaBody} from "./s-parts.mjs";

const pen = createPen({title: "OUTCOME · 从共和国到元首制（From Republic to Principate）"});

// ── 文字与顶部/底部圆角牌 ──────────────────────────────────────────────────────
pen.label("OUTCOME", 54, 52, 26, {anchor: "start", color: RED});
roundRect(pen, 392, 18, 216, 50, 20, {w: 3});
pen.label("The Republic", 500, 52, 22, {anchor: "middle"});
roundRect(pen, 392, 560, 216, 44, 20, {w: 3});
pen.label("The Principate", 500, 589, 22, {anchor: "middle"});
pen.label("From Republic", 770, 270, 24, {anchor: "start", color: RED});
pen.label("to Principate", 770, 310, 24, {anchor: "start", color: RED});

// ── 共和神庙正立面 ─────────────────────────────────────────────────────────────
pen.poly([[336, 128], [500, 86], [664, 128]], {w: 3.4});
pen.circle(500, 110, 11, {w: 2.4});
pen.line(328, 128, 672, 128, 3.4);
for (const x of [352, 440, 560, 648]) {
  pen.line(x - 7, 138, x - 6, 204, 3);
  pen.line(x + 7, 138, x + 6, 204, 3);
}
pen.poly([[388, 154], [500, 151], [612, 154], [610, 182], [500, 180], [390, 182]], {closed: true, w: 2.8}); // 横幅
for (const x of [452, 500, 548]) {                                                                        // 横幅下的三名元老
  pen.circle(x, 185, 5.5, {w: 2.2});
  pen.arc(x, 188, 10, 25, 155, {w: 2.4});
}
pen.line(320, 206, 680, 206, 3);
pen.line(310, 216, 690, 216, 2.8);
pen.line(300, 228, 700, 228, 3.4);
for (const [x, y, r] of [[286, 238, 4.5], [318, 243, 4], [370, 240, 3.5], [640, 241, 4], [690, 240, 4.5], [718, 236, 3.5]]) pen.dot(x, y, r);

// ── 中央向下粗箭头 + 右侧虚线弧形箭头（became）──────────────────────────────────
pen.line(500, 242, 500, 286, 5);
pen.line(484, 276, 500, 298, 5);
pen.line(516, 276, 500, 298, 5);
{
  // 二次贝塞尔 P0(558,250) P1(646,300) P2(596,386)，按 5 段虚线与一段实心箭头的节奏绘制
  const P0 = [558, 250], P1 = [646, 300], P2 = [596, 386];
  const at = t => [(1 - t) * (1 - t) * P0[0] + 2 * (1 - t) * t * P1[0] + t * t * P2[0], (1 - t) * (1 - t) * P0[1] + 2 * (1 - t) * t * P1[1] + t * t * P2[1]];
  for (const [a, b] of [[0, .13], [.2, .34], [.41, .55], [.62, .76], [.83, 1]]) {
    pen.curve([at(a), at((a + b) / 2), at(b)], {w: 3, color: RED});
  }
  pen.line(596, 386, 590, 368, 3.4, {color: RED});
  pen.line(596, 386, 612, 372, 3.4, {color: RED});
}
pen.label("led to", 632, 304, 19, {anchor: "start", color: RED});

// ── 立像：月桂冠 + 举手指天 + 托加袍 + 持剑下指 ─────────────────────────────────
{
  const f = frame(pen, 500, 360, 1, 0.62);
  togaBody(f, {hem: 178, drape: 2});
  face(f, {smile: 1});
  laurel(f, {color: null, leaves: 9});
  // 举起的右臂（观者左）+ 上指的手指
  pen.poly([[478, 392], [456, 356], [448, 324]], {w: 3.2});
  pen.line(448, 324, 443, 300, 3.2);
  pen.dot(449, 322, 4.5);
  // 左臂（观者右）垂下握剑，剑尖下指
  pen.poly([[526, 394], [544, 424], [550, 436]], {w: 3.2});
  pen.dot(552, 438, 4.5);
  pen.line(550, 438, 590, 478, 3.6);
  pen.line(538, 444, 564, 424, 3.2);
}

// ── 方基座（带排线）+ 两侧小枝 ─────────────────────────────────────────────────
pen.line(460, 470, 540, 470, 3.4);
pen.line(454, 480, 546, 480, 3);
pen.line(466, 480, 466, 538, 3.4);
pen.line(534, 480, 534, 538, 3.4);
pen.line(458, 538, 542, 538, 3.2);
pen.line(450, 546, 550, 546, 3.4);
pen.hatch([[474, 488], [526, 488], [526, 532], [474, 532]], {angle: 75, gap: 14, w: 1.2});
// 两侧小枝（月桂/橄榄枝意象）
for (const sgn of [-1, 1]) {
  const bx = 500 + sgn * 62;
  pen.curve([[bx, 544], [bx + sgn * 4, 512], [bx + sgn * 2, 474], [bx - sgn * 2, 460]], {w: 2.6});
  pen.line(bx + sgn * 3, 524, bx + sgn * 16, 512, 2.2);
  pen.line(bx + sgn * 2, 502, bx - sgn * 8, 488, 2.2);
  pen.line(bx + sgn * 1, 486, bx + sgn * 12, 474, 2.2);
}

const art = pen.result();
const target = new URL("../../public/rome/art-s.mjs", import.meta.url);
await writeArtFile(target, "ART_S", {S09: art}, {merge: true});
const s = artStats(art);
console.log(`S09: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
