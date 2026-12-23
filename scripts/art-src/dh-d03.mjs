// scripts/art-src/dh-d03.mjs
// D03 · 军权个人化（Personal Loyalty ↔ Republican Loyalty，长期压力之一）
// 运行：node scripts/art-src/dh-d03.mjs  （合并写入 public/rome/art-dh.mjs 的 D03）
//
// 构图对照 public/rome/D03.png：
//   左半 "Personal Loyalty"：高处站立的将领（盔 + 红披风 + 胸甲 + 短裙甲），脚下两簇士兵（圆盾、长矛）抬头望向他，
//   红箭头从士兵簇指向将领；底部标签 "Personal / Military Power" 与 "Loyalty to Generals"（长红箭头直指将领）。
//   右半 "Republican Loyalty"：山顶式神庙（共和制度）在上，一队背对观者的士兵持矛朝向神庙；
//   神庙与士兵之间是红（向下）/墨（向上）交替的往复箭头；底部标签 "Republican Institutions"。
// 配色：墨色 + 红（将领披风、士兵圆盾、指向将领的箭头、神庙向下的箭头）。
import {INK, RED, makeFrame, sideHead, galea, legionary, legionaryBack, temple, arrow, emit, newPen} from "./dh-kit.mjs";

const pen = newPen("Personal Loyalty vs Republican Loyalty");
const T = {anchor: "middle"};

// ── 标题 ─────────────────────────────────────────────────────────────────────
pen.label("Personal Loyalty", 246, 42, 36, T);
pen.label("Republican Loyalty", 792, 42, 36, T);

// ── 左半：将领（盔 + 红披风 + 胸甲 + 裙甲 + 凉鞋，居高临下）────────────────────────
{
  const f = makeFrame(pen, 252, 110, 1, .88);
  // 红披风（身后垂下）
  f.curve([[-18, 44], [-48, 62], [-66, 104], [-73, 156], [-70, 206], [-52, 214]], {w: 3.6, color: RED});
  f.curve([[-52, 214], [-22, 219], [10, 216]], {w: 3.4, color: RED});
  // 双腿 + 凉鞋
  f.curve([[-28, 152], [-30, 184], [-28, 214]], {w: 3.3});
  f.curve([[10, 152], [12, 184], [14, 214]], {w: 3.3});
  f.curve([[-48, 218], [-38, 224], [-14, 224]], {w: 2.8});
  f.curve([[2, 220], [12, 225], [36, 222]], {w: 2.8});
  // 胸甲：背 → 腰，胸 → 腰
  f.curve([[-14, 44], [-36, 52], [-45, 78], [-41, 108], [-36, 128]], {w: 3.5});
  f.curve([[12, 44], [32, 54], [41, 80], [37, 108], [34, 128]], {w: 3.5});
  f.curve([[-38, 128], [0, 132], [36, 126]], {w: 2.6});                       // 腰带
  f.arc(4, 78, 17, 205, 335, {w: 2.2});                                       // 胸甲上的胸肌弧
  f.curve([[-24, 100], [0, 106], [24, 100]], {w: 2});                         // 腹甲弧
  // 裙甲
  f.curve([[-38, 130], [-42, 150], [-10, 157], [20, 155], [38, 148], [36, 128]], {w: 3.3});
  f.line(-14, 141, -15, 155, 1.8); f.line(14, 141, 15, 155, 1.8);
  // 叉腰的前臂
  f.curve([[32, 56], [48, 84], [52, 110], [42, 122]], {w: 3.3});
  f.dot(42, 124, 8);
  // 头：无须，坚毅；盔
  sideHead(f, {hair: "none", beard: "none", mood: "stern", w: 3.4, mini: true});
  galea(f, {w: 3.6});
}

// ── 左半：两簇士兵（朝右，面向将领）────────────────────────────────────────────
const L = s => (x, y) => makeFrame(pen, x, y, s, .65);
// 左簇：后排先画（只露盔与矛），前排压上
legionary(L(1)(152, 322), {top: true});
legionary(L(1)(86, 354), {});
legionary(L(1)(138, 358), {});
// 右簇（镜像：朝左）
legionary(L(-1)(358, 322), {top: true});
legionary(L(-1)(424, 358), {});
legionary(L(-1)(372, 354), {});

// ── 左半：指向将领的红箭头 + 底部标签 ────────────────────────────────────────────
arrow(pen, 118, 262, 192, 180, {w: 3.6, color: RED, head: 17, spread: 24});
arrow(pen, 180, 292, 222, 228, {w: 3.6, color: RED, head: 17, spread: 24});
arrow(pen, 390, 262, 314, 180, {w: 3.6, color: RED, head: 17, spread: 24});
arrow(pen, 328, 292, 286, 228, {w: 3.6, color: RED, head: 17, spread: 24});
arrow(pen, 272, 518, 256, 334, {w: 3.8, color: RED, head: 18, spread: 24});      // 自下而上的长箭头：忠诚归于将领
arrow(pen, 72, 520, 60, 442, {w: 3.4, color: RED, head: 15, spread: 24});        // 左下小箭头：个人军权
pen.label("Personal", 26, 548, 21);
pen.label("Military Power", 26, 574, 21);
pen.label("Loyalty to Generals", 330, 572, 21, T);

// ── 右半：神庙（共和制度）──────────────────────────────────────────────────────
temple(pen, 650, 70, 288, 222, {cols: 5, w: 3, margin: 30, colW: 15, flute: false, entLine: false});

// ── 右半：背对观者、面向神庙的士兵队列 ──────────────────────────────────────────
legionaryBack(makeFrame(pen, 696, 394, 1, .66), {});
legionaryBack(makeFrame(pen, 784, 390, 1, .66), {});
legionaryBack(makeFrame(pen, 872, 394, 1, .66), {});

// ── 右半：神庙 ↔ 士兵的往复箭头（红 = 向下压向士兵，墨 = 向上归于制度）────────────
arrow(pen, 724, 296, 700, 336, {w: 3.2, color: RED, head: 15, spread: 25});
arrow(pen, 756, 334, 782, 296, {w: 3.2, color: INK, head: 15, spread: 25});
arrow(pen, 816, 296, 790, 336, {w: 3.2, color: RED, head: 15, spread: 25});
arrow(pen, 848, 334, 874, 296, {w: 3.2, color: INK, head: 15, spread: 25});
arrow(pen, 888, 296, 912, 336, {w: 3.2, color: RED, head: 15, spread: 25});
pen.label("Republican Institutions", 792, 568, 24, T);

// ── 产出 ─────────────────────────────────────────────────────────────────────
await emit("D03", pen.result());
