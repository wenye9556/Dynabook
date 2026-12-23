// scripts/art-src/s01.mjs
// S01 · 凯撒在元老院会议上遇刺（44 BCE - Caesar's Assassination）—— 历史课矢量手绘样张
// 运行：node scripts/art-src/s01.mjs
// 输出：合并写入 public/rome/art-s.mjs 的 S01 条目（merge 模式，保留其他 Agent 的条目）
//
// 构图对照 public/rome/S01.png：
//   顶部红色手写标题 → 中上对话气泡 "Ides of March" → 中央头戴月桂、身披托加袍的凯撒
//   → 周围 6 位卷发卷须的元老持匕首 → 两处小声嘀咕的小气泡
//   → 底部 5 节点时间线（首节点填红）+ 说明 "The conspirators hoped to restore the Republic."
// 配色：墨色 #181818 + 少量红 #b4553f（标题、匕首握柄、首个时间线节点）。
import {createPen, writeArtFile, artStats, INK, RED} from "../ink-svg.mjs";

const pen = createPen({title: "44 BCE · 凯撒在元老院会议上遇刺（Caesar's Assassination）"});

// 线宽体系（docs/改造计划.md 3.2）：轮廓 3–4.5 / 内部结构 1.5–2.5 / 纹理·排线 1–1.2
const W_OUT = 4, W_MID = 2.2, W_FINE = 1.1;

// ── 局部坐标框 ─────────────────────────────────────────────────────────────────
// 把「朝凯撒方向为 +u、向下为 +v」的局部坐标映射到页面；dir=-1 时自动左右镜像（角度同步镜像）。
// 所有 senator* 模板都以头心为原点、以 r=40 为基准设计，s 负责缩放。
function frame(cx, cy, dir = 1, s = 1){
  const at = (u, v) => [cx + dir * u * s, cy + v * s];
  const ang = a => dir === 1 ? a : 180 - a;
  const f = {
    s, at,
    line(u1, v1, u2, v2, w, o){ const a = at(u1, v1), b = at(u2, v2); pen.line(a[0], a[1], b[0], b[1], w, o); },
    poly(pts, o){ pen.poly(pts.map(([u, v]) => at(u, v)), o); },
    curve(pts, o){ pen.curve(pts.map(([u, v]) => at(u, v)), o); },
    circle(u, v, r, o){ const a = at(u, v); pen.circle(a[0], a[1], r * s, o); },
    ellipse(u, v, rx, ry, o = {}){ const a = at(u, v); pen.ellipse(a[0], a[1], rx * s, ry * s, {...o, rot: ang(o.rot || 0)}); },
    arc(u, v, r, a0, a1, o){ const a = at(u, v); pen.arc(a[0], a[1], r * s, ang(a0), ang(a1), o); },
    dot(u, v, r, o){ const a = at(u, v); pen.dot(a[0], a[1], r * s, o); },
    // 局部坐标里的卷发/卷须：半径 r 的圆弧上鼓起 bumps 个向外鼓起的波浪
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
const page = frame(0, 0, 1, 1);   // 页面绝对坐标的透传框

// ── 元老模板（局部坐标：头心 (0,0)，基准半径 40）───────────────────────────────
function senatorHead(f, {hair = 3, beard = 2.8} = {}){
  f.curls(0, 0, 46, 118, 345, 7, 9, {w: hair});           // 外层卷发：后颈 → 头顶 → 前额上方
  f.curls(0, 0, 38, 150, 305, 5, 6, {w: 2.3});             // 内层卷发纹理
  f.curls(0, 0, 40, 30, 130, 4, 8.5, {w: beard});          // 卷须：下巴 → 腮 → 耳下
  f.poly([[26, -27], [36, -16], [40, -7], [52, -2], [51, 4], [38, 7], [40, 13], [28, 16]], {w: 3}); // 侧脸：额 → 鼻梁 → 鼻尖 → 人中
  f.dot(22, -10, 3.4);                                     // 眼
  f.line(8, -22, 34, -13, 2.6);                            // 怒眉（内低外高）
  f.line(24, 16, 36, 13, 2.2);                             // 嘴
  f.curls(0, 0, 38, 2, 28, 2, 4, {w: 2.2});                // 髭
}

// 肩与托加袍：h 为袍底局部 v（控制露出的身体长度，默认 190）
function senatorBust(f, {h = 190} = {}){
  f.curve([[-12, 40], [-38, 46], [-62, 68], [-72, 104], [-74, h]], {w: 3.6});                    // 后肩 → 背 → 下摆左端
  f.curve([[-74, h], [-44, h + 8], [-6, h + 11], [22, h + 8], [38, h + 2]], {w: 3.4});            // 下摆（微垂）
  f.curve([[10, 42], [26, 54], [36, 80]], {w: 3.4});                                              // 颈前 → 胸 → 腋下
  f.curve([[38, 96], [39.5, (96 + h) / 2], [38, h + 2]], {w: 3.2});                               // 胸腹前缘
  f.curve([[-52, 82], [-32, 98], [-6, 105], [20, 102], [36, 93]], {w: 2.3});                      // 披肩下缘（横过胸前）
  const hem = h + 5;                                                                               // 下摆线大致高度（衣褶下端以此收口）
  f.curve([[-24, 104], [-18, (104 + hem) / 2], [-18, h + 9]], {w: 1.8});                            // 袍褶（竖向）
  f.curve([[8, 102], [15, (102 + hem) / 2], [16, h + 7]], {w: 1.8});
}

// 前臂：从袍口 shoulder 伸向握柄的手 hand（页面坐标）；两条袖线 + 袖口 + 握拳的手
function armTo(pen, shoulder, hand, {spread = 15, w = 3.2, handR = 10} = {}){
  const [sx, sy] = shoulder, [hx, hy] = hand;
  const dx = hx - sx, dy = hy - sy, L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  const ex = hx - ux * 5, ey = hy - uy * 5;
  pen.line(sx + nx * spread, sy + ny * spread, ex + nx * 3, ey + ny * 3, w);
  pen.line(sx - nx * spread, sy - ny * spread, ex - nx * 3, ey - ny * 3, w);
  pen.line(sx + nx * spread, sy + ny * spread, sx - nx * spread, sy - ny * spread, w - .4);
  pen.ellipse(hx, hy, handR, handR * .8, {rot: Math.atan2(uy, ux) * 180 / Math.PI, w: 2.3});
}

// 匕首：握柄（红点缀，粗线胶囊）→ 护手 → 叶形刀身 + 刀身中线。hu,hv 为柄尾，tx,ty 为刀尖（页面坐标）
function dagger(hu, hv, tx, ty, {hw = 11, guard = 17, edge = 5, color = RED} = {}){
  const dx = tx - hu, dy = ty - hv, L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  const g = hw + 1.5;                                                        // 护手位置
  pen.line(hu, hv, hu + ux * hw, hv + uy * hw, {w: 7, color});              // 握柄
  pen.line(hu + ux * g - nx * guard * .5, hv + uy * g - ny * guard * .5,
           hu + ux * g + nx * guard * .5, hv + uy * g + ny * guard * .5, 3.4); // 护手
  const bx = hu + ux * (g + 1.5), by = hv + uy * (g + 1.5);                  // 刀身根部
  const bl = Math.max(12, L - g - 1.5);
  const mx = bx + ux * bl * .28, my = by + uy * bl * .28;                    // 刀身最宽处
  pen.poly([[bx + nx * edge * .8, by + ny * edge * .8], [mx + nx * edge, my + ny * edge],
            [tx, ty], [mx - nx * edge, my - ny * edge], [bx - nx * edge * .8, by - ny * edge * .8]],
           {closed: true, w: 2.6});
  pen.line(bx + ux * 2, by + uy * 2, tx - ux * 5, ty - uy * 5, W_FINE);      // 刀身中线
}
// 以「握拳处 hand」与「刀尖 tip」定位匕首（柄尾自动回推到掌后）
function daggerAt(hx, hy, tx, ty, o = {}){
  const dx = tx - hx, dy = ty - hy, L = Math.hypot(dx, dy) || 1;
  const hw = o.hw ?? 11;
  dagger(hx - dx / L * hw * .45, hy - dy / L * hw * .45, tx, ty, o);
}

// ── 文字标签（先写标题 → 主气泡 → 底部说明）────────────────────────────────────
pen.label("44 BCE - Caesar's Assassination", 500, 46, 34, {anchor: "middle", color: RED});
pen.label("Ides of March", 498, 107, 20, {anchor: "middle"});

// ── 凯撒（画面中央）────────────────────────────────────────────────────────────
function caesar(){
  const cx = 500, cy = 252, r = 58;
  pen.circle(cx, cy, r, {w: 4.2});
  // 月桂冠：冠带 + 12 片叶子（叶尖沿头顶朝外上方）
  pen.arc(cx, cy, 67, 188, 352, {w: 2.2});
  for(let i = 0; i < 10; i++){
    const a = 193 + i * 17.2, rad = a * Math.PI / 180;
    const bx = cx + 65 * Math.cos(rad), by = cy + 65 * Math.sin(rad);
    const d = (270 + (a - 270) * .6) * Math.PI / 180;
    const dx = Math.cos(d), dy = Math.sin(d), len = i % 2 ? 20 : 25, half = 4.6;
    const px = -dy * half, py = dx * half;
    pen.poly([[bx, by], [bx + dx * len * .45 + px, by + dy * len * .45 + py], [bx + dx * len, by + dy * len],
              [bx + dx * len * .45 - px, by + dy * len * .45 - py]], {closed: true, w: 1.9});
  }
  // 额前碎发
  pen.arc(cx, cy, 49, 216, 324, {w: 1.8});
  pen.curve([[452, 224], [446, 236], [449, 246]], {w: 1.8});
  pen.curve([[548, 224], [554, 236], [551, 246]], {w: 1.8});
  // 眉眼（担忧）：小圆眼 + 内高外低的眉
  pen.circle(479, 247, 7, {w: 1.9}); pen.dot(481, 248, 3.2);
  pen.circle(521, 247, 7, {w: 1.9}); pen.dot(519, 248, 3.2);
  pen.line(466, 238, 487, 231, 2.2);
  pen.line(513, 231, 534, 238, 2.2);
  // 鼻
  pen.curve([[498, 236], [495, 247], [492, 257], [499, 262], [508, 260]], {w: 1.9});
  // 张开的嘴（含牙齿）
  pen.ellipse(500, 287, 15, 9, {w: 2.2});
  pen.line(486, 284, 514, 284, 1.3);
  pen.line(495, 279, 495, 284, W_FINE);
  pen.line(505, 279, 505, 284, W_FINE);
  // 颈
  pen.line(487, 308, 485, 326, 2.6);
  pen.line(513, 308, 516, 326, 2.6);
  // 托加袍：肩 → 侧身 → 下摆
  pen.curve([[486, 324], [464, 326], [447, 336], [437, 356]], {w: W_OUT});
  pen.curve([[437, 356], [428, 396], [421, 444], [420, 488]], {w: W_OUT});
  pen.curve([[515, 324], [537, 326], [553, 336], [562, 356]], {w: W_OUT});
  pen.curve([[562, 356], [573, 396], [581, 444], [584, 488]], {w: W_OUT});
  pen.curve([[420, 488], [470, 493], [534, 493], [584, 488]], {w: W_OUT});
  // 领口 + 披褶
  pen.curve([[479, 326], [492, 343], [507, 344], [524, 327]], {w: W_MID});
  pen.curve([[543, 330], [526, 372], [501, 402], [471, 420], [443, 427]], {w: 2.3});
  pen.curve([[560, 358], [539, 401], [511, 430], [478, 447], [449, 453]], {w: 2});
  pen.curve([[452, 452], [443, 470], [438, 488]], {w: 1.8});
  pen.curve([[474, 444], [466, 466], [462, 488]], {w: 1.8});
  pen.curve([[503, 438], [498, 462], [496, 488]], {w: 1.8});
  pen.curve([[534, 436], [539, 464], [544, 488]], {w: 1.8});
  pen.curve([[558, 430], [565, 458], [570, 488]], {w: 1.8});
  // 贴着袍边的左臂与手
  pen.curve([[452, 346], [442, 380], [438, 412], [440, 440]], {w: 1.9});
  pen.ellipse(441, 452, 8, 11, {rot: 8, w: 1.9});
}
caesar();

// ── 6 位元老（左上、右上：只露头与短臂；左中、右中、左下、右下：露肩与托加袍）──────
// 左上
{
  const f = frame(346, 110, 1, .9);
  senatorHead(f);
  page.curve([[308, 66], [286, 62], [270, 82], [258, 118]], {w: 3.4});      // 头后披风
  page.curve([[296, 82], [282, 80], [272, 100]], {w: 1.8});
  armTo(pen, [362, 148], [389, 167], {spread: 9, handR: 8.5});
  daggerAt(389, 167, 430, 206);
}
// 右上（镜像）
{
  const f = frame(654, 110, -1, .9);
  senatorHead(f);
  page.curve([[692, 66], [714, 62], [730, 82], [742, 118]], {w: 3.4});
  page.curve([[704, 82], [718, 80], [728, 100]], {w: 1.8});
  armTo(pen, [638, 148], [611, 167], {spread: 9, handR: 8.5});
  daggerAt(611, 167, 570, 206);
}
// 左中
{
  const f = frame(256, 188, 1, 1);
  senatorBust(f, {h: 110});
  senatorHead(f);
  page.curve([[196, 256], [164, 280], [144, 322], [150, 352], [168, 360]], {w: 3.2});  // 飘向左侧的披风
  page.curve([[190, 286], [164, 310], [158, 336], [168, 348]], {w: 1.8});
  armTo(pen, [294, 264], [368, 252]);
  daggerAt(368, 252, 428, 272);
}
// 右中（镜像）
{
  const f = frame(744, 186, -1, 1);
  senatorBust(f, {h: 108});
  senatorHead(f);
  page.curve([[804, 252], [836, 276], [856, 318], [850, 348], [832, 356]], {w: 3.2});
  page.curve([[810, 282], [836, 306], [842, 332], [832, 344]], {w: 1.8});
  armTo(pen, [706, 262], [632, 252]);
  daggerAt(632, 252, 572, 272);
}
// 左下
{
  const f = frame(270, 372, 1, 1.125);
  senatorBust(f, {h: 106});
  senatorHead(f);
  armTo(pen, [310, 453], [358, 412]);
  daggerAt(358, 412, 418, 374);
}
// 右下（镜像）
{
  const f = frame(730, 372, -1, 1.125);
  senatorBust(f, {h: 106});
  senatorHead(f);
  armTo(pen, [690, 453], [642, 412]);
  daggerAt(642, 412, 582, 374);
}

// ── 对话气泡 ───────────────────────────────────────────────────────────────────
pen.ellipse(498, 100, 82, 33, {w: 3});                   // 顶部主气泡 + 尾尖
pen.poly([[458, 126], [436, 154], [482, 131]], {w: 3});
pen.ellipse(384, 306, 21, 16, {rot: -12, w: W_MID});     // 左侧小声嘀咕
pen.poly([[374, 318], [362, 338], [388, 320]], {w: 2});
pen.ellipse(600, 302, 20, 15, {rot: 10, w: W_MID});      // 右侧小声嘀咕
pen.poly([[610, 313], [622, 333], [596, 317]], {w: 2});

// ── 底部时间线：5 个节点（首节点填红）+ 说明文字 ───────────────────────────────
{
  const y = 532;
  const nodes = [[196, 13, true], [270, 11.5], [344, 11.5], [398, 10.5], [440, 10]];
  const gap = 2;
  pen.line(158, y, nodes[0][0] - nodes[0][1] - gap, y, 2.6);
  for(let i = 0; i + 1 < nodes.length; i++){
    pen.line(nodes[i][0] + nodes[i][1] + gap, y, nodes[i + 1][0] - nodes[i + 1][1] - gap, y, 2.6);
  }
  const last = nodes[nodes.length - 1];
  pen.line(last[0] + last[1] + gap, y, 462, y, 2.6);
  for(const [x, r, filled] of nodes){
    if(filled){ pen.dot(x, y, r - 1.5, {color: RED}); pen.circle(x, y, r, {w: W_MID}); }
    else pen.circle(x, y, r, {w: 2.4});
  }
}
pen.label("The conspirators hoped to restore the Republic.", 500, 594, 24, {anchor: "middle"});

// ── 产出并合并写入 ─────────────────────────────────────────────────────────────
const art = pen.result();
const target = new URL("../../public/rome/art-s.mjs", import.meta.url);
await writeArtFile(target, "ART_S", {S01: art}, {merge: true});
const s = artStats(art);
console.log(`S01: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
