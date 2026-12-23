// scripts/art-src/dh-d01.mjs
// D01 · 罗马共和国的三个机构（Roman Republic — Senate / Consuls / Popular Assemblies）
// 运行：node scripts/art-src/dh-d01.mjs  （合并写入 public/rome/art-dh.mjs 的 D01）
//
// 构图对照 public/rome/D01.png：
//   顶部标题 "Roman Republic" + 三支箭头分指三栏 → 左栏 Senate（石凳上一排坐着的卷发卷须元老）
//   → 中栏 Consuls（两位站立的执政官：左持长矛、红袍斜披；右戴齿冠、白袍按胸）→ 右栏 Popular Assemblies（站立的公民群）
//   → 右下角一根爱奥尼柱。配色：墨色 + 红（左执政官的红袍缘与两位公民的袍缘，提示共和国里的不同力量）。
import {INK, RED, makeFrame, sideHead, seatedSenator, togaBody, leanToga, sandals, limb, leaf, ionicColumn, arrow, emit, newPen} from "./dh-kit.mjs";

const pen = newPen("Roman Republic · Senate, Consuls and Popular Assemblies");
const T = {anchor: "middle"};

// ── 标题与三支分支箭头 ────────────────────────────────────────────────────────
pen.label("Roman Republic", 500, 48, 38, T);
arrow(pen, 404, 66, 232, 112, {w: 3, head: 14, spread: 22});
arrow(pen, 500, 68, 500, 112, {w: 3, head: 14, spread: 22});
arrow(pen, 596, 66, 768, 112, {w: 3, head: 14, spread: 22});

// ── 三栏标题 ─────────────────────────────────────────────────────────────────
pen.label("Senate", 210, 150, 30, T);
pen.label("Political Influence", 210, 180, 20, T);
pen.label("Consuls", 500, 150, 30, T);
pen.label("Executive Authority", 500, 180, 20, T);
pen.label("Popular Assemblies", 792, 150, 30, T);
pen.label("Citizens' Participation", 792, 180, 20, T);

// ── 左栏：元老院（石凳左端 + 三位坐姿元老）──────────────────────────────────────
// 石凳左端：只露最先一段的方石凳（其余被元老们遮住），侧面加几笔排线
pen.poly([[42, 450], [112, 450], [112, 484], [42, 486]], {closed: true, w: 3.2});
pen.hatch([[48, 456], [76, 456], [76, 482], [48, 483]], {angle: 62, gap: 10, w: 1.1});
// 坐姿元老：从右往左画（左前右后，形成向右退远的队列）
for(const [x, y, s, hair, beard] of [[274, 306, .82, "short", "full"], [204, 308, .86, "curly", "full"], [118, 310, .88, "curly", "full"]]){
  seatedSenator(makeFrame(pen, x, y, 1, s), {hair, beard});
}

// ── 中栏：两位执政官 ─────────────────────────────────────────────────────────
// 左执政官：短发短须 + 冠带，红袍斜披，右手扶一根长矛
{
  const cx = 434, cy = 268, f = makeFrame(pen, cx, cy, 1, .97);
  togaBody(f, {h: 212, w: 3.6, color: RED, folds: 1, neck: false});
  sandals(f, 218);
  sideHead(f, {hair: "short", beard: "full", w: 3.4, mini: true});
  f.arc(0, 0, 40, 266, 358, {w: 2.4});                                               // 冠带
  // 长矛 + 握矛的手（局部坐标 u=-60）
  f.line(-60, -44, -60, 226, 3.4);
  leaf(f, -60, -44, 270, 26, 5.2, {w: 2.4});
  limb(pen, cx - 46, cy + 58, cx - 60, cy + 92, {spread: 8, handR: 9});
}
// 右执政官：无须，戴齿冠（王冠的暗示），一手按在胸前袍褶上
{
  const cx = 570, cy = 266, f = makeFrame(pen, cx, cy, 1, .97);
  togaBody(f, {h: 214, w: 3.6, folds: 1, neck: false});
  sandals(f, 220, {spread: 20});
  sideHead(f, {hair: "short", beard: "none", w: 3.4, mini: true});
  f.poly([[-32, -36], [-27, -55], [-17, -41], [-8, -61], [0, -44], [8, -63], [17, -41], [27, -57], [32, -36]], {w: 2.6}); // 齿冠
  f.arc(0, 0, 41, 206, 334, {w: 2.4});
  limb(pen, cx + 40, cy + 66, cx + 16, cy + 96, {spread: 8, handR: 9});
}

// ── 右栏：公民大会（四位站立的公民，全部面向画面中心）──────────────────────────
const citizens = [
  [886, 289, .86, -1, "short", "short", null],
  [826, 286, .88, -1, "tousled", "none", null],
  [766, 288, .88, -1, "curly", "full", RED],
  [704, 285, .88, -1, "short", "full", null]
];
for(const [x, y, s, dir, hair, beard, color] of citizens){
  const f = makeFrame(pen, x, y, dir, s);
  leanToga(f, {h: 206, w: 3.5, color});
  sideHead(f, {hair, beard, w: 3.3, mini: true});
}

// ── 右下角：爱奥尼柱（呼应原图右下角的柱式）────────────────────────────────────
ionicColumn(pen, 928, 520, 34, 82);

// ── 产出 ─────────────────────────────────────────────────────────────────────
await emit("D01", pen.result());
