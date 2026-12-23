// scripts/art-src/s05.mjs
// S05 · 长期压力 · 土地与财富（CAUSE 1 - Social & Economic Inequality）
// 运行：node scripts/art-src/s05.mjs  → 合并写入 public/rome/art-s.mjs 的 S05 条目
//
// 构图对照 public/rome/S05.png：
//   顶部两个圆角牌 "Wealthy Landowners" / "Small Farmers"，中间粗箭头向下 + "economic pressure"
//   左：山坡上的两层别墅（山花、拱窗、台阶、侧翼）、伞松、麦茬、三捆大麦束（土黄麦穗）、
//       叉腰站立的富人（束腰衣、凉鞋）、鸡
//   右：枯树、低头垂肩的小农（束腰衣、凉鞋）、茅草顶小屋（门、窗、排线茅草）、
//       一块干裂抬升的田地（侧面排线、土黄裂纹）
//   底部说明 "CAUSE 1 - Social & Economic Inequality"
// 配色：墨色 #181818 + 土黄 #9a6a1f（标题说明、麦穗、裂纹）。
import {createPen, writeArtFile, artStats, PALETTE} from "../ink-svg.mjs";
import {frame, roundRect, face, tunicBody} from "./s-parts.mjs";

const OCHRE = PALETTE.ochre;
const pen = createPen({title: "CAUSE 1 · 土地与财富（Social & Economic Inequality）", colors: [PALETTE.ink, OCHRE]});

// ── 顶部两块圆角牌 + 中央向下粗箭头 ────────────────────────────────────────────
roundRect(pen, 80, 16, 320, 52, 25, {w: 2.8});
pen.label("Wealthy Landowners", 240, 50, 21, {anchor: "middle"});
roundRect(pen, 620, 16, 300, 52, 25, {w: 2.8});
pen.label("Small Farmers", 770, 50, 21, {anchor: "middle"});
pen.line(500, 76, 500, 160, 8);
pen.line(468, 150, 500, 228, 7.5);
pen.line(532, 150, 500, 228, 7.5);
pen.label("economic pressure", 514, 122, 17, {anchor: "start"});

// 小图元：V 形草茬 / 麦茬（单笔）
function vmark(x, y, o = {}) {
  pen.poly([[x - 6, y], [x, y - 11], [x + 6, y]], {w: 2, ...o});
}

// ── 左半幅：富人的大地产 ───────────────────────────────────────────────────────
pen.curve([[30, 392], [104, 350], [196, 328], [282, 330], [340, 350], [372, 366]], {w: 3.2});   // 山坡线
pen.line(34, 486, 480, 486, 2.6);                                                              // 前景地面

// 别墅：山花 + 两层 + 拱窗/拱门 + 侧翼 + 台阶
pen.poly([[181, 156], [255, 114], [329, 156]], {w: 3.2});
pen.circle(255, 138, 8, {w: 2.2});
pen.line(173, 156, 337, 156, 3.4);
pen.line(187, 163, 187, 210, 3);
pen.line(323, 163, 323, 210, 3);
for (const x of [222, 288]) pen.poly([[x - 7, 203], [x - 7, 187], [x - 3, 179], [x + 3, 179], [x + 7, 187], [x + 7, 203]], {w: 2.2});
pen.line(170, 210, 340, 210, 3.4);
pen.line(162, 216, 162, 294, 3.4);
pen.line(348, 216, 348, 294, 3.4);
for (const x of [204, 306]) pen.poly([[x - 8, 288], [x - 8, 258], [x - 3, 248], [x + 3, 248], [x + 8, 258], [x + 8, 288]], {w: 2.4});
pen.poly([[243, 294], [243, 252], [250, 241], [261, 241], [268, 252], [268, 294]], {w: 2.8});
pen.poly([[118, 206], [146, 186], [170, 206]], {w: 2.8});
pen.line(124, 206, 124, 292, 3);
pen.line(124, 238, 166, 238, 2);
pen.line(156, 298, 354, 298, 3);
pen.line(140, 312, 372, 314, 3.2);

// 一棵伞松：波浪圆冠 + 冠内一笔 + 树干
{
  const f = frame(pen, 70, 244, 1, 1);
  f.curls(0, 0, 36, 0, 360, 6, 8, {w: 2.8});
  f.curve([[-15, 6], [-3, -8], [11, -18]], {w: 1.6});
  pen.line(70, 270, 72, 346, 3);
}

// 坡上的麦茬小标记
for (const [x, y] of [[104, 366], [150, 352], [190, 370], [300, 358], [300, 392]]) vmark(x, y);

// 三捆大麦束（2 茎 + 束带 + 4 麦穗 + 底）
function sheaf(x, baseY, h) {
  const top = baseY - h, ny = baseY - h * .42;
  for (const k of [-.1, .1]) pen.curve([[x + k * h * .6, baseY], [x + k * h * .95, ny + h * .12], [x + k * h * 1.5, top + h * .1]], {w: 2.1});
  pen.ellipse(x, ny, h * .145, h * .06, {w: 2.4});
  for (const [k, dy] of [[-.1, -.03], [0, -.08], [.1, -.03]]) {
    pen.line(x + k * h * 1.15, top + h * .16, x + k * h * 1.7, top + h * .1 + dy * h, 2.6, {color: OCHRE});
  }
  pen.line(x - h * .16, baseY, x + h * .16, baseY, 2.2);
}
sheaf(86, 484, 94);
sheaf(160, 486, 106);
sheaf(236, 486, 90);

// 叉腰站立的富人
{
  const f = frame(pen, 388, 250, 1, 0.74);
  face(f, {smile: 1, look: -1});
  tunicBody(f, {hem: 152, folds: 2});
  pen.poly([[368, 358], [380, 358], [382, 426], [366, 426]], {w: 3});
  pen.poly([[396, 358], [408, 358], [412, 426], [396, 426]], {w: 3});
  pen.ellipse(362, 431, 15, 6, {w: 2.4});
  pen.ellipse(420, 431, 15, 6, {w: 2.4});
  pen.poly([[344, 294], [316, 322], [350, 348]], {w: 3.4});
  pen.dot(354, 350, 5.5);
  pen.poly([[434, 294], [462, 320], [428, 348]], {w: 3.4});
  pen.dot(424, 350, 5.5);
}

// 两只鸡
function chicken(x, y, s = 1) {
  const f = frame(pen, x, y, 1, s);
  f.curve([[-13, 0], [-8, -9], [1, -11], [5, -17], [11, -15], [10, -8], [17, -3], [3, 2]], {closed: true, w: 2.2});
  f.dot(10, -15, 1.9);
  f.line(-3, 2, -4, 10, 1.8);
  f.line(3, 2, 4, 10, 1.8);
}
chicken(300, 412, 1.0);
chicken(448, 442, 1.0);

// ── 右半幅：小农的困境 ─────────────────────────────────────────────────────────
pen.line(556, 486, 974, 486, 2.6);

// 干裂抬升的田地：顶面 + 侧面（排线）+ 土黄裂纹
pen.curve([[520, 392], [542, 368], [606, 360], [684, 364], [718, 384], [712, 420], [678, 444], [598, 450], [536, 436]], {closed: true, w: 2.8});
pen.curve([[520, 394], [520, 426], [542, 468], [600, 480], [682, 476], [716, 452], [714, 422]], {w: 3});
pen.hatch([[528, 414], [552, 444], [598, 456], [678, 452], [708, 434], [710, 450], [678, 472], [600, 474], [546, 464], [528, 432]], {angle: 80, gap: 16, w: 1.2});
for (const pts of [[[576, 394], [590, 404], [580, 416], [596, 426]], [[640, 376], [652, 390], [644, 402]], [[664, 412], [680, 420]], [[554, 408], [570, 416]]]) {
  pen.poly(pts, {w: 1.9, color: OCHRE});
}
vmark(664, 398, {w: 1.8}); vmark(548, 382, {w: 1.8});

// 枯树：主干 + 四根分叉 + 三根细枝
pen.curve([[600, 392], [598, 342], [605, 304], [598, 266]], {w: 3.4});
pen.curve([[600, 316], [578, 290], [564, 264]], {w: 2.6});
pen.curve([[600, 314], [624, 288], [640, 262]], {w: 2.6});
pen.curve([[599, 288], [582, 268], [574, 248]], {w: 2.2});
pen.curve([[603, 292], [618, 272], [624, 250]], {w: 2.2});
pen.line(574, 248, 566, 238, 1.8);
pen.line(624, 250, 632, 240, 1.8);

// 低头垂肩的小农（头略前倾）
{
  const f = frame(pen, 738, 252, 1, 0.74, 7);
  face(f, {smile: -1, brows: true, look: 1});
  tunicBody(f, {hem: 152, folds: 2});
  pen.poly([[720, 360], [732, 360], [736, 430], [720, 430]], {w: 3});
  pen.poly([[746, 360], [758, 360], [764, 430], [748, 430]], {w: 3});
  pen.ellipse(714, 436, 15, 6, {w: 2.4});
  pen.ellipse(764, 436, 15, 6, {w: 2.4});
  pen.poly([[694, 292], [682, 344], [686, 368]], {w: 3.4});
  pen.dot(687, 371, 5.2);
  pen.poly([[784, 292], [798, 342], [794, 366]], {w: 3.4});
  pen.dot(793, 369, 5.2);
}

// 茅草小屋（人字茅草顶 + 排线 + 门 + 窗 + 墙基）
pen.poly([[780, 304], [866, 208], [954, 304]], {w: 3.6});
pen.hatch([[792, 298], [866, 220], [940, 298]], {angle: 108, gap: 15, w: 1.2});
pen.line(796, 304, 796, 386, 3.2);
pen.line(940, 304, 940, 386, 3.2);
pen.line(782, 388, 952, 388, 3);
pen.poly([[848, 388], [848, 330], [856, 318], [880, 318], [888, 330], [888, 388]], {w: 2.8});
pen.line(868, 326, 868, 386, 1.6);
pen.rect(910, 328, 22, 20, {w: 2.2});
pen.line(910, 338, 932, 338, 1.5);
pen.line(921, 328, 921, 348, 1.5);

// 右侧地面的干草短笔
vmark(566, 478, {w: 1.8}); vmark(764, 472, {w: 1.8}); vmark(952, 478, {w: 1.8});

// ── 底部说明 ───────────────────────────────────────────────────────────────────
pen.label("CAUSE 1  -  Social & Economic Inequality", 500, 590, 28, {anchor: "middle", color: OCHRE});

const art = pen.result();
const target = new URL("../../public/rome/art-s.mjs", import.meta.url);
await writeArtFile(target, "ART_S", {S05: art}, {merge: true});
const s = artStats(art);
console.log(`S05: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
