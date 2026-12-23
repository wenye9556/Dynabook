// scripts/art-src/dh-kit.mjs
// D/H 系列（D01–D05、H01–H03、H05、H06）共用的手绘矢量工具与人物/建筑模板。
// 风格基准：scripts/art-src/s01.mjs；抖动/排线/标签由 scripts/ink-svg.mjs 在构建期烘焙。
//
// 约定（docs/改造计划.md 3.2）：轮廓 3–4.5 / 内部结构 1.5–2.5 / 纹理·排线 1–1.2；
// 每图 ≤2 色（INK + 一个点缀色，本系列统一用 RED 表示“压力 / 冲突 / 军权 / 反叛”这类教学重点）；
// 阴影只用 pen.hatch（gap 8–14）与小面积 dot，不用渐变与大面积色块。
import {createPen, writeArtFile, artStats, INK, RED, PALETTE} from "../ink-svg.mjs";
import {fileURLToPath} from "node:url";

export {INK, RED, PALETTE, artStats, writeArtFile};
export const W_OUT = 4, W_MID = 2.2, W_FINE = 1.1;

// ── 局部坐标框（与 s01.mjs 同构）：原点在人物头心，+u 为面朝方向，+v 向下，dir=-1 左右镜像 ──
export function makeFrame(pen, cx, cy, dir = 1, s = 1){
  const at = (u, v) => [cx + dir * u * s, cy + v * s];
  const ang = a => dir === 1 ? a : 180 - a;
  const f = {
    pen, cx, cy, dir, s, at,
    line(u1, v1, u2, v2, w, o){ const a = at(u1, v1), b = at(u2, v2); pen.line(a[0], a[1], b[0], b[1], w, o); },
    poly(pts, o){ pen.poly(pts.map(([u, v]) => at(u, v)), o); },
    curve(pts, o){ pen.curve(pts.map(([u, v]) => at(u, v)), o); },
    circle(u, v, r, o){ const a = at(u, v); pen.circle(a[0], a[1], r * s, o); },
    ellipse(u, v, rx, ry, o = {}){ const a = at(u, v); pen.ellipse(a[0], a[1], rx * s, ry * s, {...o, rot: ang(o.rot || 0)}); },
    arc(u, v, r, a0, a1, o){ const a = at(u, v); pen.arc(a[0], a[1], r * s, ang(a0), ang(a1), o); },
    dot(u, v, r, o){ const a = at(u, v); pen.dot(a[0], a[1], r * s, o); },
    hatch(pts, o){ pen.hatch(pts.map(([u, v]) => at(u, v)), o); },
    // 卷发/卷须：半径 r 的圆弧上向外鼓起 bumps 个波浪
    curls(u, v, r, a0, a1, bumps, amp, o = {}){
      const n = Math.max(8, Math.round(bumps * 2.6)), pts = [];
      for(let i = 0; i <= n; i++){
        const t = i / n, a = (a0 + (a1 - a0) * t) * Math.PI / 180;
        const rr = r + amp * Math.pow(Math.abs(Math.sin(Math.PI * bumps * t)), .8);
        pts.push([u + rr * Math.cos(a), v + rr * Math.sin(a)]);
      }
      f.poly(pts, {w: 2.8, ...o});
    }
  };
  return f;
}

// ── 基础图元 ──────────────────────────────────────────────────────────────────
// 圆角矩形（闭合平滑曲线），用于对话框/标签牌/画框
export function roundRect(pen, x, y, w, h, r, o = {}){
  const rr = Math.min(r, w / 2, h / 2);
  pen.curve([[x + rr, y], [x + w - rr, y], [x + w, y + rr], [x + w, y + h - rr], [x + w - rr, y + h], [x + rr, y + h], [x, y + h - rr], [x, y + rr]],
    {closed: true, w: o.w ?? 2.6, color: o.color});
}
// 箭头：直线 + 两笔箭头（一条折线，顶点处不抖）
export function arrowHead(pen, x1, y1, x2, y2, {w = 3, color = INK, head = 15, spread = 25} = {}){
  const a = spread * Math.PI / 180, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
  const c = Math.cos(a), s = Math.sin(a);
  pen.poly([[x2 - head * (ux * c - uy * s), y2 - head * (ux * s + uy * c)], [x2, y2], [x2 - head * (ux * c + uy * s), y2 - head * (-ux * s + uy * c)]], {w, color});
}
export function arrow(pen, x1, y1, x2, y2, o = {}){
  pen.line(x1, y1, x2, y2, {w: o.w ?? 3, color: o.color});
  arrowHead(pen, x1, y1, x2, y2, o);
}
export function arrowCurve(pen, pts, o = {}){
  pen.curve(pts, {w: o.w ?? 3, color: o.color});
  const n = pts.length;
  arrowHead(pen, pts[n - 2][0], pts[n - 2][1], pts[n - 1][0], pts[n - 1][1], o);
}
// 叶（起点 u,v、方向角 a 度、长 len、半宽 half）
export function leaf(f, u, v, a, len, half, o = {}){
  const r = a * Math.PI / 180, dx = Math.cos(r), dy = Math.sin(r), px = -dy, py = dx;
  f.poly([[u, v], [u + dx * len * .5 + px * half, v + dy * len * .5 + py * half], [u + dx * len, v + dy * len], [u + dx * len * .5 - px * half, v + dy * len * .5 - py * half]],
    {closed: true, w: o.w ?? 1.9, color: o.color});
}
// 月桂冠：冠带 + 10 片叶
export function wreath(f, r, {w = 2.2, n = 9, len = 19, half = 4.6, a0 = 198, a1 = 342, color} = {}){
  f.arc(0, 0, r, a0, a1, {w, color});
  for(let i = 0; i < n; i++){
    const a = a0 + 7 + (a1 - a0 - 14) * i / (n - 1), rad = a * Math.PI / 180;
    const d = 270 + (a - 270) * .62;
    leaf(f, (r + 2) * Math.cos(rad), (r + 2) * Math.sin(rad), d, i % 2 ? len : len * 1.22, half, {w: 1.9, color});
  }
}
// 扇贝边椭圆（云、树冠、灌木）：页面坐标
export function scallop(pen, cx, cy, rx, ry, bumps, amp = .12, o = {}){
  const n = Math.max(16, Math.round(bumps * 9)), pts = [];
  for(let i = 0; i <= n; i++){
    const t = i / n, a = (-90 + 360 * t) * Math.PI / 180;
    const k = 1 + amp * Math.pow(Math.abs(Math.sin(Math.PI * bumps * t)), .75);
    pts.push([cx + rx * k * Math.cos(a), cy + ry * k * Math.sin(a)]);
  }
  pts.pop();
  pen.poly(pts, {closed: true, w: 3, ...o});
}

// ── 人物模板 ──────────────────────────────────────────────────────────────────
// 3/4 侧面头像（朝 +u；原点=头心，基准半径 40）。发须先画、侧脸轮廓后压。
// hair: curly | short | tousled | bald | wreath ; beard: full | short | none ; mood: calm | stern | worried | smile
export function sideHead(f, {hair = "curly", beard = "full", w = 3, mood = "calm", mini = false} = {}){
  if(hair === "none"){ /* 戴盔者不画头发 */ }
  else if(hair === "curly"){ f.curls(0, 0, 45, 120, 342, 7, 7.5, {w}); if(!mini) f.curls(0, 0, 36, 156, 300, 4, 5, {w: 2}); }
  else if(hair === "short"){ f.curls(0, 0, 44, 122, 340, 5, 3.4, {w}); if(!mini) f.arc(0, 0, 35, 190, 320, {w: 2}); }
  else if(hair === "tousled"){ f.curls(0, 0, 45, 122, 344, 9, 4.6, {w}); if(!mini) f.arc(0, 0, 36, 180, 320, {w: 2}); }
  else if(hair === "bald"){ f.arc(-36, 4, 9, 110, 250, {w: 2.4}); f.arc(-30, -16, 12, 150, 250, {w: 2.2}); }
  else if(hair === "wreath"){ f.arc(0, 0, 38, 200, 340, {w: 2.4}); f.curls(0, 0, 43, 120, 350, 5, 3.2, {w: 2.6}); }
  if(beard === "full"){ f.curls(0, 0, 40, 26, 134, 4, 8, {w}); if(!mini) f.curls(0, 0, 37, 4, 26, 2, 4, {w: 2.1}); }
  else if(beard === "short"){ f.curls(0, 0, 39, 30, 128, 3, 3.6, {w: 2.3}); }
  // 侧脸轮廓：额 → 眉骨 → 鼻梁 → 鼻尖 → 上唇 → 下唇 → 下巴
  f.poly([[25, -28], [35, -17], [39, -7], [51, -3], [50, 4], [37, 6], [39, 12], [26, 15]], {w: Math.max(2.4, w - .5)});
  f.dot(21, -10, 3.2);
  if(mood === "worried"){ f.line(8, -16, 32, -23, 2.4); f.line(25, 19, 36, 17, 2.2); }
  else if(mood === "stern"){ f.line(8, -23, 32, -14, 2.5); f.line(24, 15, 36, 15, 2.2); }
  else if(mood === "smile"){ f.line(8, -20, 32, -17, 2.4); f.line(26, 13, 36, 9, 2.2); }
  else { f.line(8, -20, 32, -18, 2.4); f.line(24, 16, 35, 15, 2.2); }
}

// 正面头像（原点=脸心，约 84 宽 × 96 高）。用于胸像、肖像与后世画像。
// hair: curly | short | tousled | balding | combover | wreath ; beard: none | short | full ; mood: calm | stern | worried
export function frontHead(f, o = {}){
  const {w = 3.4, hair = "curly", beard = "none", mood = "calm", age = false, gaze = 0, hw = 1, lean = false} = o;
  // 脸廓（hw 控制脸宽比例）
  f.curve([[0, -46], [24 * hw, -42], [37 * hw, -25], [40 * hw, -2], [36 * hw, 20], [26 * hw, 37], [10 * hw, 46], [0, 47], [-10 * hw, 46], [-26 * hw, 37], [-36 * hw, 20], [-40 * hw, -2], [-37 * hw, -25], [-24 * hw, -42]], {closed: true, w});
  // 耳
  f.arc(-40 * hw, 2, 9, 80, 280, {w: 2.4});
  f.arc(40 * hw, 2, 9, -100, 100, {w: 2.4});
  // 眉
  const browIn = mood === "worried" ? -21 : mood === "stern" ? -13 : -17, browOut = mood === "worried" ? -12 : mood === "stern" ? -21 : -15;
  f.line(-8, browIn, -28, browOut, 2.6); f.line(8, browIn, 28, browOut, 2.6);
  // 眼（上/下眼睑 + 瞳）
  for(const sx of [-1, 1]){
    f.arc(sx * 17, -5, 10, 200, 340, {w: 2.2});
    if(!lean) f.arc(sx * 17, -5, 10, 22, 158, {w: 1.7});
    f.dot(sx * 17 + gaze, -4, 3.3);
  }
  // 鼻
  f.curve([[-4, -8], [-6, 6], [-11, 16], [-7, 21], [0, 22], [7, 21], [11, 16], [5, 8]], {w: 2.3});
  // 口
  if(mood === "worried"){ f.curve([[-12, 34], [-5, 31], [0, 33], [5, 31], [12, 34]], {w: 2.3}); }
  else if(mood === "stern"){ f.line(-12, 32, 12, 32, 2.4); }
  else { f.curve([[-12, 31], [0, 33], [12, 31]], {w: 2.3}); }
  if(age){
    f.arc(0, -22, 20, 212, 328, {w: 1.5}); f.arc(0, -28, 27, 218, 322, {w: 1.5});
    f.curve([[-14, 18], [-18, 25], [-16, 33]], {w: 1.6}); f.curve([[14, 18], [18, 25], [16, 33]], {w: 1.6});
  }
  // 发
  if(hair === "curly"){ f.curls(0, -6, 46, 152, 388, 7, 7.5, {w}); f.curls(0, -8, 36, 196, 344, 4, 4, {w: 2}); }
  else if(hair === "short"){ f.curls(0, -6, 46, 154, 386, 5, 3.4, {w}); f.curls(0, -8, 36, 198, 342, 4, 2.6, {w: 2}); }
  else if(hair === "tousled"){ f.curls(0, -6, 47, 148, 392, 9, 5.5, {w}); f.arc(0, -8, 36, 200, 340, {w: 2}); }
  else if(hair === "balding"){
    f.arc(-39, -8, 13, 110, 250, {w: 2.8}); f.arc(39, -8, 13, -70, 70, {w: 2.8});
    f.arc(-30, -36, 12, 170, 250, {w: 2.2}); f.arc(26, -40, 10, 280, 350, {w: 2.2});
  }
  else if(hair === "combover"){
    f.arc(-39, -6, 12, 100, 245, {w: 2.8}); f.arc(39, -6, 12, -65, 80, {w: 2.8});
    f.curls(2, -12, 36, 204, 336, 6, 4.2, {w: 2.5});
    f.curls(-4, -4, 30, 214, 326, 5, 3.2, {w: 2.1});
  }
  else if(hair === "wreath"){ f.curls(0, -6, 42, 156, 384, 5, 3.2, {w: 2.8}); wreath(f, 47, {a0: 196, a1: 344}); }
  // 须
  if(beard === "full"){ f.curls(0, 8, 45, 22, 158, 4, 8, {w}); f.arc(0, 8, 32, 38, 142, {w: 1.8}); }
  else if(beard === "short"){ f.curls(0, 8, 43, 28, 152, 4, 3.8, {w: 2.6}); }
}

// 半身胸像轮廓（头心为原点、基准半径 40；h 为断口处的 v）。返回可供后续加衣褶的肩宽。
export function bustOutline(f, {h = 150, w = 3.8, spread = 74} = {}){
  f.curve([[-11, 38], [-30, 44], [-spread * .78, 62], [-spread, 96], [-spread * 1.01, h - 36], [-spread * .82, h - 11], [-spread * .38, h + 3], [0, h + 5],
    [spread * .38, h + 3], [spread * .82, h - 11], [spread * 1.01, h - 36], [spread, 96], [spread * .78, 62], [30, 44], [11, 38]], {closed: true, w});
}

// 坐姿元老（局部坐标：头心原点，基准半径 40，朝 +u）：卷发卷须 + 托加袍 + 露出的膝与凉鞋（精简为 3 笔身体）
export function seatedSenator(f, {hair = "curly", beard = "full", color, w = 3.4, mini = true} = {}){
  sideHead(f, {hair, beard, w: 3, mini});
  f.curve([[-16, 46], [-40, 56], [-54, 86], [-56, 124], [-52, 152], [-20, 161], [14, 161], [42, 154]], {w});              // 背 → 下摆
  f.curve([[12, 48], [42, 58], [66, 76], [86, 98], [87, 112], [70, 122], [74, 146], [66, 164], [50, 172], [22, 174]], {w}); // 胸 → 膝 → 小腿 → 脚
  f.curve([[-34, 66], [-4, 82], [28, 94], [56, 106]], {w: 2.1, color});                                                  // 披在腿上的袍缘
}

// 精简立姿托加袍（群像用：背 + 下摆 + 前缘 + 斜披袍缘，共 4 笔）
export function leanToga(f, {h = 205, w = 3.5, color} = {}){
  f.curve([[-14, 46], [-40, 56], [-54, 84], [-56, 130], [-52, h]], {w});
  f.curve([[-52, h], [-18, h + 6], [16, h + 6], [46, h]], {w: w - .3});
  f.curve([[14, 46], [38, 58], [50, 88], [50, 138], [46, h]], {w});
  f.curve([[-34, 62], [-8, 98], [18, 130], [44, 150]], {w: 2.2, color});
}

// 立姿托加袍身体（局部坐标：头心原点，基准半径 40，朝 +u；下摆 v=h）。返回脚边可继续加凉鞋/手臂。
export function togaBody(f, {h = 205, w = 3.5, color, foldColor, drape = true, folds = 2, neck = true} = {}){
  f.curve([[-12, 44], [-36, 52], [-52, 76], [-56, 120], [-52, h]], {w});                       // 肩 → 背 → 下摆
  f.curve([[12, 44], [36, 56], [49, 86], [50, 134], [46, h]], {w});                            // 颈前 → 胸 → 前缘
  f.curve([[-52, h], [-24, h + 6], [8, h + 7], [46, h]], {w: w - .3});                         // 下摆
  if(neck) f.curve([[-11, 46], [-2, 60], [6, 58], [12, 46]], {w: 2});                          // 领口
  if(drape) f.curve([[-36, 60], [-12, 98], [14, 134], [44, 154]], {w: 2.2, color});            // 斜披的袍缘
  if(folds > 0) f.curve([[-28, 116], [-24, 146], [-22, h - 2]], {w: 1.8, color: foldColor});   // 竖褶
  if(folds > 1) f.curve([[4, 108], [8, 142], [6, h - 2]], {w: 1.8, color: foldColor});
}
// 手臂（页面坐标）：肩 shoulder → 手 hand，两条袖线 + 手（椭圆）
export function limb(pen, sx, sy, hx, hy, {spread = 8, w = 3, handR = 8, color, handColor} = {}){
  const dx = hx - sx, dy = hy - sy, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
  pen.line(sx + nx * spread, sy + ny * spread, hx + nx * spread * .62, hy + ny * spread * .62, {w, color});
  pen.line(sx - nx * spread, sy - ny * spread, hx - nx * spread * .62, hy - ny * spread * .62, {w, color});
  pen.ellipse(hx, hy, handR, handR * .82, {rot: Math.atan2(dy, dx) * 180 / Math.PI, w: 2.4, color: handColor ?? color});
}
// 脚与凉鞋（两条短弧）
export function sandals(f, v, {color, spread = 22} = {}){
  f.curve([[-spread, v], [-spread + 4, v + 6], [0, v + 7]], {w: 2.6, color});
  f.curve([[8, v + 2], [16, v + 7], [spread + 4, v + 6]], {w: 2.6, color});
}

// 演说者（局部：头心原点，基准 r=40，朝 +u）：头 + 长袍 3 笔 + 斜披袍缘 + 袍下露出的脚 + 前举的手（arm: raise|high|open|none）
export function orator(f, {hair = "short", beard = "none", mood = "calm", color, arm = "raise", w = 3.2, mini = true, drape = true, sandal = true} = {}){
  sideHead(f, {hair, beard, mood, w, mini});
  f.curve([[-12, 44], [-38, 54], [-52, 84], [-55, 130], [-51, 208]], {w});              // 肩 → 背 → 下摆
  f.curve([[-51, 208], [-18, 216], [14, 215], [44, 205]], {w: w - .3});                 // 下摆
  f.curve([[14, 46], [38, 58], [46, 92], [46, 140], [44, 205]], {w});                   // 颈前 → 胸 → 前缘
  if(drape) f.curve([[-34, 64], [-6, 110], [26, 148]], {w: 2.2, color});                // 斜披的袍缘
  if(sandal) f.curve([[-26, 211], [-14, 218], [8, 216]], {w: 2.6});                     // 袍下露出的脚
  if(arm === "raise"){ f.curve([[40, 66], [62, 78], [82, 50]], {w: 4}); f.dot(84, 45, 6.5); }       // 屈肘举手
  else if(arm === "high"){ f.curve([[40, 66], [62, 62], [72, 26]], {w: 4}); f.dot(73, 21, 6.5); }    // 高举
  else if(arm === "open"){ f.curve([[40, 70], [64, 82], [88, 70]], {w: 4}); f.dot(91, 68, 6.5); }    // 摊手
  else if(arm === "point"){ f.curve([[40, 68], [58, 66], [72, 46]], {w: 4}); f.dot(74, 42, 6.5); }   // 短促一指
}

// ── 军团兵模板（头心为原点、基准半径 40，朝 +u）──────────────────────────────────
// 罗马头盔：盔体折线 + 盔顶脊（扇贝弧）
export function galea(f, {crest = true, w = 3.2} = {}){
  f.poly([[-41, 8], [-47, -8], [-41, -28], [-24, -41], [0, -46], [22, -41], [38, -28], [44, -8], [41, 8]], {w});
  if(crest) f.arc(0, -43, 17, 186, 354, {w: 3});
}
// 军团兵（3/4 侧）：盔 + 侧脸 + 短甲裙（背 → 下摆）+ 双腿 + 圆盾（RED）+ 长矛。
// top=true 时只画后排的盔、肩线与长矛（人数暗示）。
export function legionary(f, {shield = true, spear = true, top = false, shieldColor = RED, w = 3.2} = {}){
  if(top){
    f.poly([[-40, 52], [-14, 44], [12, 44], [38, 54]], {w});                   // 后排只露肩线
    galea(f, {w});
    if(spear){ f.line(54, -60, 54, 172, 2.6); leaf(f, 54, -60, 270, 22, 4.8, {w: 2.2}); }
    return;
  }
  f.poly([[29, 6], [42, 13], [30, 19], [26, 26], [8, 31]], {w: 2.6});           // 侧脸：鼻 → 唇 → 下巴
  f.dot(18, 1, 2.9);
  galea(f, {w});
  f.curve([[-10, 44], [-34, 52], [-46, 72], [-48, 100], [-52, 124], [-36, 133], [-12, 137], [4, 134]], {w});  // 背 → 甲裙下摆
  f.curve([[10, 44], [30, 54], [38, 70]], {w});                                 // 前肩（到盾沿为止）
  f.line(-24, 135, -28, 172, 2.8);                                              // 双腿
  f.line(8, 137, 8, 172, 2.8);
  if(shield){ f.circle(4, 96, 33, {w: 3.4, color: shieldColor}); f.dot(4, 96, 5, shieldColor); }
  if(spear){ f.line(54, -62, 54, 172, 2.6); leaf(f, 54, -62, 270, 22, 4.8, {w: 2.2}); }
}
// 军团兵（背面，朝远离观者方向）：盔 + 背部披风整块轮廓 + 双腿 + 长矛。top=true 时只画盔、肩弧与矛。
export function legionaryBack(f, {spear = true, top = false, w = 3.2} = {}){
  if(top){
    f.curve([[-36, 60], [-20, 48], [0, 46], [20, 48], [36, 60]], {w});
    galea(f, {w});
    if(spear){ f.line(-54, -58, -54, 172, 2.6); leaf(f, -54, -58, 270, 22, 4.8, {w: 2.2}); }
    return;
  }
  galea(f, {w});
  f.curve([[0, 46], [32, 52], [47, 74], [51, 104], [49, 130], [20, 136], [-12, 136], [-44, 130], [-48, 104], [-44, 74], [-30, 52]], {closed: true, w});
  f.line(-24, 135, -27, 172, 2.8);
  f.line(12, 135, 12, 172, 2.8);
  if(spear){ f.line(-56, -58, -56, 172, 2.6); leaf(f, -56, -58, 270, 22, 4.8, {w: 2.2}); }
}

// ── 建筑模板 ──────────────────────────────────────────────────────────────────
// 古典神庙正立面（山花 + 檐部 + 柱廊 + 三级台阶）。x,y 左上；w,h 总宽高；cols 列数。
export function temple(pen, x, y, w, h, o = {}){
  const {cols = 4, color = INK, w: lw = 3, stat = false, pedP = .27, entP = .11, stepP = .12, colW, margin, flute = true, entLine = true} = o;
  const ped = h * pedP, ent = h * entP, steps = h * stepP, stepTop = y + h - steps, colTop = y + ped + ent, colH = stepTop - colTop;
  pen.poly([[x, y + ped], [x + w / 2, y], [x + w, y + ped]], {closed: true, w: lw + .2, color});            // 山花外框
  pen.poly([[x + w * .10, y + ped * .82], [x + w / 2, y + ped * .26], [x + w * .90, y + ped * .82]], {w: 1.8, color}); // 山花内框
  pen.rect(x - 3, y + ped - 1, w + 6, ent + 1, {w: lw - .2, color});                                        // 檐部
  if(entLine) pen.line(x + 2, y + ped + ent * .52, x + w - 2, y + ped + ent * .52, 1.7, {color});
  const m = margin ?? w * .10, cw = colW ?? Math.max(8, Math.min(20, w * .062));
  const xs = [];
  for(let i = 0; i < cols; i++) xs.push(cols === 1 ? x + w / 2 : x + m + (w - 2 * m) * i / (cols - 1));
  for(const cx of xs){                                                                                     // 柱：两条竖线 + 柱头柱础 + 柱身竖纹
    pen.line(cx - cw / 2, colTop + 6, cx - cw / 2, stepTop - 2, lw - .5, {color});
    pen.line(cx + cw / 2, colTop + 6, cx + cw / 2, stepTop - 2, lw - .5, {color});
    pen.line(cx - cw * .95, colTop + 5, cx + cw * .95, colTop + 5, 2.4, {color});
    pen.line(cx - cw * .8, stepTop - 2, cx + cw * .8, stepTop - 2, 2.4, {color});
    if(flute && colH > 60) pen.line(cx, colTop + 14, cx, stepTop - 10, 1.1, {color});
  }
  // 台阶（三级，逐级加宽）
  pen.line(x - w * .015, stepTop, x + w * 1.015, stepTop, lw + .2, {color});
  pen.line(x - w * .05, stepTop + steps * .5, x + w * 1.05, stepTop + steps * .5, lw, {color});
  pen.line(x - w * .085, y + h, x + w * 1.085, y + h, lw, {color});
  pen.line(x - w * .015, stepTop, x - w * .085, y + h, lw - .6, {color});
  pen.line(x + w * 1.015, stepTop, x + w * 1.085, y + h, lw - .6, {color});
  if(stat){                                                                                               // 山花顶的小雕像
    const sx = x + w / 2, sy = y;
    pen.line(sx, sy, sx, sy - 22, 3);
    pen.dot(sx, sy - 27, 5); pen.arc(sx, sy - 27, 9, 200, 340, {w: 2.2});
    pen.line(sx - 7, sy - 12, sx + 7, sy - 12, 2.2);
  }
}

// 爱奥尼式短柱（独立装饰柱/底座），x 为中心，y 为柱顶
export function ionicColumn(pen, x, y, w, h, {color = INK} = {}){
  pen.rect(x - w * .62, y, w * 1.24, 10, {w: 2.4, color});                                  // 柱顶板
  pen.arc(x - w * .46, y + 17, 9, 20, 320, {w: 2.6, color}); pen.arc(x + w * .46, y + 17, 9, -140, 160, {w: 2.6, color}); // 涡卷
  pen.line(x - w * .42, y + 18, x - w * .42, y + h - 26, 3, {color});
  pen.line(x + w * .42, y + 18, x + w * .42, y + h - 26, 3, {color});
  pen.line(x - w * .16, y + 28, x - w * .16, y + h - 26, 1.2, {color});
  pen.line(x + w * .16, y + 28, x + w * .16, y + h - 26, 1.2, {color});
  pen.line(x - w * .5, y + h - 26, x + w * .5, y + h - 26, 2.6, {color});                    // 柱础
  pen.line(x - w * .62, y + h - 16, x + w * .62, y + h - 16, 2.4, {color});
  pen.rect(x - w * .78, y + h - 14, w * 1.56, 14, {w: 2.6, color});                          // 底座
}

// ── 输出辅助 ──────────────────────────────────────────────────────────────────
export const TARGET = new URL("../../public/rome/art-dh.mjs", import.meta.url);
// 把单张图合并进 art-dh.mjs 并打印统计（与 s01.mjs 的写法一致）
export async function emit(id, art, extra = {}){
  await writeArtFile(TARGET, "ART_DH", {[id]: art, ...extra}, {merge: true});
  const s = artStats(art);
  console.log(`${id}: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes} ${s.bytes > 28672 ? "⚠ >28KB" : ""}`);
  return art;
}
export function newPen(title, viewBox){ return createPen({title, viewBox}); }
