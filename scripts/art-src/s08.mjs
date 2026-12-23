// scripts/art-src/s08.mjs
// S08 · 内战与政治动荡（CONSEQUENCE - Civil Wars & Political Instability）
// 运行：node scripts/art-src/s08.mjs  → 合并写入 public/rome/art-s.mjs 的 S08 条目
//
// 构图对照 public/rome/S08.png：
//   顶部红色标题 "CONSEQUENCE - Civil Wars & Political Instability" → 三支向下箭头落向战场
//   左：高台（石阶）上的大将（红披风、红盔缨、长方弧盾 scutum）
//   中左：两名士兵（圆盾；一人手持带横饰的长杖）→ 中央：断裂的立柱 + 倒下的柱头涡卷 + 散落碎石与纸卷
//   右：三名士兵混战（两面长方弧盾、长矛上举、一人举剑前刺、披风后扬）
//   底部：向下粗箭头 → 圆角结论框 "Civil Wars & / Political Instability"
// 配色：墨色 #181818 + 红 #b4553f（标题、红披风与盔缨）。
import {createPen, writeArtFile, artStats, INK, RED} from "../ink-svg.mjs";
import {frame, roundRect, legionary, scutum} from "./s-parts.mjs";

const pen = createPen({title: "CONSEQUENCE · 内战与政治动荡（Civil Wars & Political Instability）"});

// ── 顶部标题 + 三支向下箭头 ────────────────────────────────────────────────────
pen.label("CONSEQUENCE  -  Civil Wars & Political Instability", 500, 44, 27, {anchor: "middle", color: RED});
for (const [x, y2] of [[346, 108], [486, 116], [622, 108]]) {
  pen.line(x, 58, x + 1, y2, 3.4);
  pen.line(x - 9, y2 - 12, x + 1, y2, 3.4);
  pen.line(x + 11, y2 - 12, x + 1, y2, 3.4);
}

// ── 左：高台上的大将（红披风在身后）+ 长方弧盾 + 石台 ───────────────────────────
pen.curve([[274, 198], [244, 236], [224, 300], [232, 352], [256, 368]], {w: 3.6, color: RED});
pen.curve([[258, 222], [238, 272], [242, 326]], {w: 2.2, color: RED});
legionary(pen, 288, 168, 1, 0.9, {crest: true, pose: 0});
{
  const f = frame(pen, 330, 300, 1, 1);
  scutum(f, 0, 0, 64, 96);
}
pen.line(250, 372, 336, 372, 3.2);
pen.line(332, 372, 330, 392, 2.6);
pen.line(254, 372, 254, 392, 2.6);

// ── 中左：两名士兵（圆盾；一人手持带横饰的长杖）────────────────────────────────
legionary(pen, 366, 318, 1, 0.72, {pose: 0, shield: 1});
legionary(pen, 428, 312, 1, 0.72, {pose: 2});
pen.line(470, 168, 472, 472, 3.2);
pen.line(456, 192, 486, 190, 2.6);
pen.line(458, 208, 484, 206, 2.6);
pen.dot(471, 175, 5.5);
pen.line(463, 474, 480, 474, 2.4);

// ── 中央：断裂立柱 + 倒地柱头 + 碎石 + 散落纸卷 ─────────────────────────────────
pen.poly([[564, 302], [578, 290], [592, 304], [606, 296], [610, 304]], {w: 3});
pen.line(564, 302, 568, 478, 3.4);
pen.line(608, 300, 612, 478, 3.4);
pen.line(580, 314, 582, 468, 1.4);
pen.line(596, 316, 597, 468, 1.4);
pen.line(558, 480, 620, 480, 3);
pen.line(552, 488, 626, 488, 3.2);
pen.line(496, 456, 548, 454, 3);                                         // 倒地柱头石板
pen.ellipse(522, 442, 19, 11, {rot: -10, w: 2.8});
pen.curve([[508, 444], [518, 434], [532, 438], [526, 450], [518, 444]], {w: 2});
for (const [x, y, r] of [[542, 462, 5], [630, 452, 4.5], [560, 474, 4], [676, 462, 5], [462, 466, 4]]) pen.dot(x, y, r);

// 散落纸卷（倾斜的小四边）
for (const [x, y, w, h, rot] of [[606, 450, 24, 15, -12], [650, 470, 26, 16, 8], [534, 470, 22, 14, 14], [584, 468, 24, 15, -6], [706, 476, 22, 14, 10]]) {
  const f = frame(pen, x, y, 1, 1, rot);
  f.poly([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], {closed: true, w: 2.2});
}
pen.curve([[330, 476], [400, 488], [470, 484], [540, 480], [610, 488], [700, 496], [790, 490]], {w: 2.6});

// ── 右：三名士兵混战（两面长方弧盾 + 长矛 + 前刺的剑 + 披风）────────────────────
legionary(pen, 648, 358, -1, 0.64, {pose: 0});
{
  const f = frame(pen, 634, 432, 1, 1);
  scutum(f, 0, 0, 50, 76);
}
legionary(pen, 724, 350, -1, 0.7, {pose: 1});
{
  const f = frame(pen, 716, 436, 1, 1);
  scutum(f, 0, 0, 54, 80);
}
pen.line(667, 356, 630, 194, 3.2);                                         // 长矛
pen.poly([[630, 196], [623, 174], [639, 184]], {closed: true, w: 2.4});
pen.curve([[820, 304], [854, 314], [880, 338], [866, 358], [834, 350]], {w: 3.4}); // 披风后扬
pen.curve([[828, 322], [850, 334], [864, 344]], {w: 1.8});
legionary(pen, 800, 300, -1, 0.74, {pose: 1});
pen.line(739, 306, 644, 287, 3.6);                                         // 前刺的剑
pen.line(746, 292, 752, 318, 3.2);                                         // 护手

// ── 底部：向下粗箭头 + 结论圆角框 ──────────────────────────────────────────────
pen.line(520, 494, 520, 538, 4.2);
pen.line(503, 526, 520, 548, 4.2);
pen.line(537, 526, 520, 548, 4.2);
roundRect(pen, 368, 550, 306, 54, 20, {w: 3});
pen.label("Civil Wars &", 521, 572, 20, {anchor: "middle"});
pen.label("Political Instability", 521, 594, 20, {anchor: "middle"});

const art = pen.result();
const target = new URL("../../public/rome/art-s.mjs", import.meta.url);
await writeArtFile(target, "ART_S", {S08: art}, {merge: true});
const s = artStats(art);
console.log(`S08: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
