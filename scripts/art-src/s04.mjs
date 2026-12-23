// scripts/art-src/s04.mjs
// S04 · 公元前 27 年 奥古斯都与元首制（27 BCE - Augustus and the Principate）
// 运行：node scripts/art-src/s04.mjs  → 合并写入 public/rome/art-s.mjs 的 S04 条目
//
// 构图对照 public/rome/S04.png：
//   顶部标题 → 中央屋大维（月桂冠、托加袍，右手叉腰、左手竖起食指）→ 右上对话气泡 "I am Augustus."
//   → 背景两根高大凹槽柱 + 左侧一根矮断柱 + 右侧标旗杆（旗幡）
//   → 底部 4 节点时间线（末节点填色，表示抵达 27 BCE）→ 说明 "Republican institutions remained, but power was his."
// 配色：墨色 #181818 + 土黄 #9a6a1f（标题、月桂叶、托加袍圆点、当前时间线节点）。
import {createPen, writeArtFile, artStats, PALETTE} from "../ink-svg.mjs";
import {frame, face, laurel, togaBody, armLimb, column, timeline, W_OUT} from "./s-parts.mjs";

const OCHRE = PALETTE.ochre;
const pen = createPen({title: "27 BCE · 奥古斯都与元首制（Augustus and the Principate）"});

// ── 标题 ───────────────────────────────────────────────────────────────────────
pen.label("27 BCE - Augustus and the Principate", 500, 46, 31, {anchor: "middle", color: OCHRE});

// ── 背景建筑：两根高大凹槽柱 + 左侧矮断柱 + 右侧标旗 ────────────────────────────
column(pen, 322, 150, 470, {ww: 24, flutes: 2});
column(pen, 682, 162, 482, {ww: 24, flutes: 2});
{
  const x = 186, top = 382, bot = 502, ww = 22;
  pen.line(x - ww, top + 8, x - ww * .9, bot - 12, 3.4);
  pen.line(x + ww, top + 2, x + ww * .9, bot - 12, 3.4);
  pen.poly([[x - ww, top + 8], [x - ww * .4, top - 4], [x + ww * .15, top + 8], [x + ww * .6, top], [x + ww, top + 2]], {w: 2.8});
  pen.line(x - 2, top + 16, x, bot - 16, 1.3);
  pen.line(x - ww * .9, bot - 12, x + ww * .9, bot - 12, 2.4);
  pen.line(x - ww * 1.05, bot - 6, x + ww * 1.05, bot - 6, 2.4);
  pen.line(x - ww * 1.1, bot, x + ww * 1.1, bot, 3.4);
}
{
  const x = 868;
  pen.line(x, 230, x + 2, 508, 3.4);
  pen.dot(x, 224, 5.5);
  pen.curve([[x - 12, 242], [x, 228], [x + 12, 242]], {w: 2.4});
  pen.line(x - 4, 254, x + 86, 251, 2.8);
  pen.curve([[x + 2, 256], [x + 86, 253], [x + 81, 292], [x + 88, 330], [x + 46, 324], [x + 4, 330]], {closed: true, w: 2.6});
}

// ── 对话气泡 ───────────────────────────────────────────────────────────────────
pen.ellipse(592, 106, 94, 38, {w: 3});
pen.poly([[548, 138], [530, 170], [572, 142]], {w: 3});
pen.label("I am Augustus.", 592, 114, 20, {anchor: "middle"});

// ── 中央：屋大维（月桂冠、托加袍、叉腰、举指）──────────────────────────────────
{
  const f = frame(pen, 500, 206, 1, 1.12);
  togaBody(f, {hem: 214, drape: 3});
  // 袍上点缀圆点（土黄）
  for (const [u, v] of [[-34, 112], [-8, 96], [22, 124], [-12, 156], [26, 168], [-30, 190], [4, 196]]) f.dot(u, v, 3.2, {color: OCHRE});
  // 脚：露出袍摆的两只凉鞋
  pen.curve([[459, 444], [462, 462], [458, 470]], {w: 3.2});
  pen.ellipse(472, 472, 20, 8.5, {w: 2.6});
  pen.line(583, 444, 582, 464, 3.2);
  pen.ellipse(568, 473, 20, 8.5, {w: 2.6});
  // 头 + 月桂冠（土黄叶片）
  face(f, {smile: 1});
  laurel(f, {color: OCHRE, leaves: 10});
  // 右臂叉腰（观者左）：肩 → 外张的肘 → 按在腰上的手
  armLimb(pen, [424, 276], [384, 328], [430, 366], {spread: 10});
  // 左臂上举、食指朝天（观者右）
  armLimb(pen, [570, 288], [612, 262], [598, 198], {spread: 10});
  pen.line(599, 190, 596, 164, 3.4);
}

// ── 底部 4 节点时间线（末节点填土黄 = 当前）+ 说明 ─────────────────────────────
timeline(pen, [255, 390, 525, 665], 542, {active: 3, color: OCHRE, r: 13});
pen.label("Republican institutions remained, but power was his.", 500, 598, 22, {anchor: "middle"});

const art = pen.result();
const target = new URL("../../public/rome/art-s.mjs", import.meta.url);
await writeArtFile(target, "ART_S", {S04: art}, {merge: true});
const s = artStats(art);
console.log(`S04: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
