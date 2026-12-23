// scripts/art-src/dh-d02.mjs
// D02 · 社会不平等（Wealthy Landowners ↔ Small Farmers，长期压力之一）
// 运行：node scripts/art-src/dh-d02.mjs  （合并写入 public/rome/art-dh.mjs 的 D02）
//
// 构图对照 public/rome/D02.png：
//   中缝竖线一分为二：左 "Wealthy Landowners"（自信的大地主：卷发、白袍红缘、一手按胸一手叉腰；
//   身后是神庙、两棵橄榄树、麦束板车、双耳陶罐，脚边是断开的镣铐）；右 "Small Farmers"
//   （发愁的小农：乱发、束腰短衣、肩扛锄头、手提布袋，脚边同样有断镣；身后是红顶茅屋与犁过的田垄）
//   中缝处 "Economic Pressure" + 一支下弯的红箭头指向小农 → 底部两条说明线 + "Wealth Concentration" / "Social Inequality"。
// 配色：墨色 + 红（地主袍缘、小农腰带、茅屋屋顶、中缝的压力箭头）。
import {INK, RED, makeFrame, sideHead, togaBody, limb, arrowCurve, emit, newPen} from "./dh-kit.mjs";

const pen = newPen("Wealthy Landowners vs Small Farmers · Economic Pressure");
const T = {anchor: "middle"};

// ── 标题、中缝、底部说明 ─────────────────────────────────────────────────────
pen.label("Wealthy Landowners", 250, 58, 36, T);
pen.label("Small Farmers", 750, 58, 36, T);
pen.line(500, 38, 500, 556, 2.4);                                           // 中缝
pen.line(62, 562, 442, 562, 2.4);                                           // 左说明线
pen.line(558, 562, 938, 562, 2.4);                                          // 右说明线
pen.label("Wealth Concentration", 252, 602, 30, T);
pen.label("Social Inequality", 750, 602, 30, T);

// ── 地面线 ───────────────────────────────────────────────────────────────────
pen.line(40, 480, 474, 480, 3);
pen.line(544, 480, 960, 480, 3);

// ── 左panel 背景：神庙（山花 + 檐部 + 3 柱 + 台基）──────────────────────────────
{
  const x = 374, y = 148, w = 106, h = 282, ped = 64, ent = 27, stp = 22, top = y + ped + ent, bot = y + h - stp;
  pen.poly([[x, y + ped], [x + w / 2, y], [x + w, y + ped]], {closed: true, w: 3});
  pen.poly([[x + 12, y + ped - 6], [x + w / 2, y + 23], [x + w - 12, y + ped - 6]], {w: 1.8});
  pen.rect(x - 3, y + ped, w + 6, ent, {w: 2.6});
  for(const cx of [x + 15, x + w / 2, x + w - 15]){
    pen.line(cx - 6, top + 5, cx - 6, bot - 1, 3);                         // 柱左缘
    pen.line(cx + 6, top + 5, cx + 6, bot - 1, 3);                         // 柱右缘
    pen.line(cx - 11, top + 5, cx + 11, top + 5, 2.6);                     // 柱头
  }
  pen.line(x - 2, bot, x + w + 2, bot, 3.2);
  pen.line(x - 8, bot + stp / 2, x + w + 8, bot + stp / 2, 3);
  pen.line(x - 14, y + h, x + w + 14, y + h, 3);
}

// ── 左panel 背景：两棵橄榄树（圆冠 + 叶丛纹理 + 双线树干）────────────────────────
function oliveTree(pen, x, y, rx, ry, {trunk = 62, inner = true} = {}){
  const cy = y - trunk - ry * .78;
  pen.ellipse(x, cy, rx, ry, {w: 3});                                        // 树冠
  if(inner){
    pen.curve([[x - rx * .55, cy + ry * .15], [x - rx * .15, cy - ry * .25], [x + rx * .35, cy + ry * .1]], {w: 1.9});
    pen.curve([[x - rx * .25, cy + ry * .5], [x + rx * .1, cy + ry * .3], [x + rx * .5, cy + ry * .45]], {w: 1.8});
  }
  pen.curve([[x - 10, y], [x - 4, y - trunk * .5], [x - 7, cy + ry * .8]], {w: 2.8});   // 树干左
  pen.curve([[x + 9, y], [x + 5, y - trunk * .55], [x + 8, cy + ry * .8]], {w: 2.8});   // 树干右
}
oliveTree(pen, 82, 446, 56, 46, {trunk: 70});
oliveTree(pen, 190, 382, 34, 26, {trunk: 44, inner: false});

// ── 左panel 中景：麦束板车 ────────────────────────────────────────────────────
{
  for(const [bx, tx, by] of [[82, 50, 348], [116, 124, 352]]){               // 两捆麦束
    pen.curve([[bx, 392], [bx - 4, by + 18], [tx, by]], {w: 2.6});
    pen.curve([[bx + 8, 392], [bx + 6, by + 18], [tx + 16, by + 4]], {w: 2.6});
    pen.curve([[tx - 12, by + 8], [tx, by - 8], [tx + 10, by + 2]], {w: 2.4});
    pen.line(tx + 2, by + 2, tx - 6, by - 5, 2); pen.line(tx + 4, by + 2, tx + 10, by - 6, 2);
  }
  pen.poly([[44, 392], [150, 392], [140, 436], [56, 436]], {closed: true, w: 3});     // 车厢
  pen.line(52, 412, 144, 412, 1.6);
  pen.circle(82, 454, 24, {w: 3.2}); pen.dot(82, 454, 4);                   // 大车轮
  pen.line(82, 432, 82, 476, 1.8); pen.line(62, 464, 102, 444, 1.8);
  pen.circle(142, 450, 18, {w: 3}); pen.dot(142, 450, 3.4);                 // 小车轮
  pen.line(142, 430, 142, 452, 1.6); pen.line(126, 456, 158, 446, 1.6);
}

// ── 左panel 前景：双耳陶罐（在板车与地主之间）──────────────────────────────────
{
  pen.curve([[178, 410], [168, 424], [170, 444], [186, 458], [204, 462], [222, 458], [238, 444], [240, 424], [230, 410], [218, 400], [214, 386], [194, 386], [190, 400]], {closed: true, w: 3.2});
  pen.line(186, 380, 222, 380, 3.4);                                         // 罐口沿
  pen.arc(177, 414, 11, 100, 285, {w: 2.5});                                 // 左耳
  pen.arc(231, 414, 11, -105, 80, {w: 2.5});                                 // 右耳
  pen.curve([[176, 432], [204, 438], [232, 432]], {w: 1.8});                 // 罐腹纹
  pen.curve([[184, 449], [204, 453], [224, 449]], {w: 1.5});
}

// ── 左panel 主体：大地主（卷发、白袍红缘、一手按胸、一手叉腰，自信微笑）──────────────
{
  const cx = 306, cy = 198, s = 1.08, f = makeFrame(pen, cx, cy, 1, s);
  togaBody(f, {h: 246, w: 3.6, color: RED});
  f.curve([[-24, 252], [-17, 259], [2, 260]], {w: 2.8});                    // 凉鞋
  f.curve([[10, 254], [19, 260], [40, 258]], {w: 2.8});
  sideHead(f, {hair: "curly", beard: "none", mood: "smile", w: 3.4, mini: true});
  limb(pen, cx + 32 * s, cy + 66 * s, cx + 10 * s, cy + 104 * s, {spread: 9, handR: 10});   // 按胸的手
  limb(pen, cx - 40 * s, cy + 68 * s, cx - 60 * s, cy + 118 * s, {spread: 9, handR: 10});   // 叉腰的手
}
// 断开的镣铐（左右脚边各一副）
function shackles(pen, x, y, {w = 2.6} = {}){
  pen.ellipse(x, y, 13, 10, {rot: -12, w});
  pen.ellipse(x + 13, y + 6, 6.5, 4.4, {rot: -28, w: w - .4});
  pen.ellipse(x - 20, y + 10, 7, 4.4, {rot: 24, w: w - .4});
  pen.line(x - 12, y + 8, x - 6, y + 8, w - .4);
}
shackles(pen, 448, 466);

// ── 右panel 主体：发愁的小农（乱发、束腰短衣、肩扛锄头、手提布袋）────────────────────
{
  const cx = 744, cy = 226, f = makeFrame(pen, cx, cy, 1, 1.02);
  f.curve([[-14, 46], [-40, 56], [-52, 86], [-54, 122], [-58, 150], [-28, 160], [8, 161], [40, 154]], {w: 3.5}); // 短衣背+下摆
  f.curve([[12, 46], [36, 58], [48, 90], [48, 150]], {w: 3.4});              // 短衣前缘
  f.curve([[-54, 104], [-4, 112], [46, 106]], {w: 2.6, color: RED});         // 束腰绳带
  f.curve([[-26, 160], [-30, 196], [-28, 226]], {w: 3});                     // 左腿
  f.curve([[18, 160], [22, 196], [18, 228]], {w: 3});                        // 右腿
  f.curve([[-46, 232], [-36, 238], [-12, 238]], {w: 2.8});                   // 凉鞋
  f.curve([[6, 234], [16, 240], [40, 238]], {w: 2.8});
  f.line(-56, -36, 14, 102, 3.4);                                            // 锄头长柄
  f.poly([[-50, -50], [-96, -24], [-88, -8], [-42, -28]], {closed: true, w: 2.8});   // 锄刃
  f.line(-70, -28, -48, -42, 2.4);
  limb(pen, cx - 28, cy + 60, cx - 2, cy + 90, {spread: 8, handR: 9});       // 扶锄的手（握住柄）
  limb(pen, cx + 36, cy + 64, cx + 54, cy + 102, {spread: 8, handR: 9});     // 提袋的手
  f.curve([[46, 106], [36, 126], [40, 148], [56, 160], [72, 156], [82, 138], [78, 118], [66, 106]], {closed: true, w: 3.2}); // 布袋
  f.line(42, 104, 68, 104, 2.6);
  f.curve([[50, 128], [58, 146], [70, 148]], {w: 1.8});
  sideHead(f, {hair: "tousled", beard: "none", mood: "worried", w: 3.4, mini: true});   // 头：乱发、愁眉、撇嘴
}
shackles(pen, 622, 468);

// ── 右panel 背景：红顶茅屋 ────────────────────────────────────────────────────
{
  pen.poly([[852, 356], [950, 356], [950, 452], [852, 452]], {closed: true, w: 3});     // 墙体
  pen.poly([[834, 360], [901, 292], [970, 360]], {closed: true, w: 3.2, color: RED});   // 屋顶
  pen.poly([[886, 402], [910, 402], [910, 452], [886, 452]], {w: 2.6});                 // 门
  pen.rect(922, 386, 14, 14, {w: 2});                                                    // 窗
  pen.hatch([[852, 362], [868, 362], [868, 394], [852, 394]], {angle: 58, gap: 9, w: 1.1}); // 背光墙角
  pen.curve([[834, 454], [848, 448], [860, 454]], {w: 2.2});                             // 墙脚草丛
  pen.curve([[948, 454], [958, 446], [966, 454]], {w: 2.2});
}

// ── 右panel 前景：犁过的田垄 ────────────────────────────────────────────────────
for(const [y, x0, x1] of [[506, 814, 952], [524, 828, 960], [544, 808, 950]]){
  pen.curve([[x0, y], [(x0 + x1) / 2, y - 7], [x1, y + 2]], {w: 3});
}
for(const [x, y] of [[842, 502], [896, 500], [868, 520], [926, 522], [850, 540]]){
  pen.line(x, y, x + 4, y + 12, 1.6);                                       // 垄沟短茬
}

// ── 中缝：压力标签 + 下弯的红箭头（从地主一侧压向小农）──────────────────────────────
pen.label("Economic", 566, 284, 21);
pen.label("Pressure", 566, 310, 21);
arrowCurve(pen, [[512, 240], [524, 312], [556, 392], [584, 452]], {w: 3.4, color: RED, head: 18, spread: 26});

// ── 产出 ─────────────────────────────────────────────────────────────────────
await emit("D02", pen.result());
