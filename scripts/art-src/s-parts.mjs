// scripts/art-src/s-parts.mjs
// S02–S09（历史课正文分镜）共用的手绘矢量模板。风格基准：scripts/art-src/s01.mjs。
// 只提供「局部坐标框 + 人物/建筑/符号」小模板，不做 I/O；抖动/排线/标签由 scripts/ink-svg.mjs 烘焙。
//
// 约定（docs/改造计划.md 3.2）：轮廓 3–4.5 / 内部结构 1.5–2.5 / 纹理·排线 1–1.2；
// 每图 ≤2 色（INK + 一个点缀色）；阴影只用排线（hatch）与小面积 dot，不用大面积色块。
import {INK, RED, PALETTE} from "../ink-svg.mjs";

export {INK, RED};
export const W_OUT = 4, W_MID = 2.2, W_FINE = 1.1;

// ── 局部坐标框 ─────────────────────────────────────────────────────────────────
// 原点在 (cx,cy)（通常取人物头心）；+u 为面朝方向（dir=-1 左右镜像），+v 向下；rot 为整框旋转（度）。
// 基准比例 s=1 时，人物头半径按 40 设计。角度在镜像/旋转后自动换算。
export function frame(pen, cx, cy, dir = 1, s = 1, rot = 0) {
  const cr = Math.cos(rot * Math.PI / 180), sr = Math.sin(rot * Math.PI / 180);
  const at = (u, v) => {
    const x = dir * u * s, y = v * s;
    return [cx + x * cr - y * sr, cy + x * sr + y * cr];
  };
  const ang = a => (dir === 1 ? a : 180 - a) + rot;
  const f = {
    pen, cx, cy, dir, s, rot, at,
    line(u1, v1, u2, v2, w, o) { const a = at(u1, v1), b = at(u2, v2); pen.line(a[0], a[1], b[0], b[1], w, o); },
    poly(pts, o) { pen.poly(pts.map(([u, v]) => at(u, v)), o); },
    curve(pts, o) { pen.curve(pts.map(([u, v]) => at(u, v)), o); },
    circle(u, v, r, o) { const a = at(u, v); pen.circle(a[0], a[1], r * s, o); },
    ellipse(u, v, rx, ry, o = {}) { const a = at(u, v); pen.ellipse(a[0], a[1], rx * s, ry * s, {...o, rot: ang(o.rot || 0)}); },
    arc(u, v, r, a0, a1, o) { const a = at(u, v); pen.arc(a[0], a[1], r * s, ang(a0), ang(a1), o); },
    dot(u, v, r, o) { const a = at(u, v); pen.dot(a[0], a[1], r * s, o); },
    hatch(pts, o = {}) {
      const base = o.angle ?? 45;
      pen.hatch(pts.map(([u, v]) => at(u, v)), {...o, angle: dir === 1 ? base + rot : 180 - base + rot});
    },
    // 卷发/卷须：半径 r 的圆弧上向外鼓起 bumps 个波浪（取样加密以保留圆润卷曲）
    curls(u, v, r, a0, a1, bumps, amp, o = {}) {
      const n = Math.max(12, Math.round(bumps * 2.7)), pts = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n, a = (a0 + (a1 - a0) * t) * Math.PI / 180;
        const rr = r + amp * (.25 + .75 * Math.pow(Math.abs(Math.sin(Math.PI * bumps * t)), .7));
        pts.push([u + rr * Math.cos(a), v + rr * Math.sin(a)]);
      }
      f.poly(pts, {w: 2.8, ...o});
    }
  };
  return f;
}

// ── 通用图元 ───────────────────────────────────────────────────────────────────
// 圆角矩形：四角各取 0°/45°/90° 三点折线（手绘折线感 + 体积可控）：标题牌 / 结论框
export function roundRect(pen, x, y, w, h, r, o = {}) {
  const rr = Math.min(r, w / 2, h / 2), pts = [];
  const corner = (cx, cy, a0) => {
    for (const da of [0, 45, 90]) {
      const a = (a0 + da) * Math.PI / 180;
      pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
    }
  };
  corner(x + w - rr, y + rr, -90);
  corner(x + w - rr, y + h - rr, 0);
  corner(x + rr, y + h - rr, 90);
  corner(x + rr, y + rr, 180);
  pen.poly(pts, {closed: true, w: o.w ?? 2.8, color: o.color});
}
// 直线箭头：箭杆 + 两笔箭头（共 3 条 stroke）
export function arrow(pen, x1, y1, x2, y2, {w = 3, color = INK, head = 15, spread = 24} = {}) {
  const a = spread * Math.PI / 180, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
  const c = Math.cos(a), s = Math.sin(a);
  pen.line(x1, y1, x2, y2, w, {color});
  pen.line(x2, y2, x2 - head * (ux * c - uy * s), y2 - head * (uy * c + ux * s), w, {color});
  pen.line(x2, y2, x2 - head * (ux * c + uy * s), y2 - head * (uy * c - ux * s), w, {color});
}
// 手绘箭头（略弯的箭杆 + 开口箭镞），用于 S06/S08 的指向
export function arrowCurve(pen, pts, {w = 2.6, color = INK, head = 13, spread = 26} = {}) {
  pen.curve(pts, {w, color});
  const [x2, y2] = pts.at(-1), [x1, y1] = pts.at(-2);
  const a = spread * Math.PI / 180, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
  const c = Math.cos(a), s = Math.sin(a);
  pen.line(x2, y2, x2 - head * (ux * c - uy * s), y2 - head * (uy * c + ux * s), w, {color});
  pen.line(x2, y2, x2 - head * (ux * c + uy * s), y2 - head * (uy * c - ux * s), w, {color});
}
// 底部时间线：xs 为节点横坐标；active 为当前节点序号（填点缀色），未激活为空心圆
export function timeline(pen, xs, y, {active = -1, color = RED, r = 13, w = 2.5, extend = 44} = {}) {
  const gap = 4;
  pen.line(xs[0] - r - extend, y, xs[0] - r - gap, y, w);
  for (let i = 0; i + 1 < xs.length; i++) pen.line(xs[i] + r + gap, y, xs[i + 1] - r - gap, y, w);
  pen.line(xs.at(-1) + r + gap, y, xs.at(-1) + r + extend, y, w);
  xs.forEach((x, i) => {
    if (i === active) {
      pen.dot(x, y, r - 2, {color});
      pen.circle(x, y, r, {w: 2.4});
    } else {
      pen.circle(x, y, r - 1, {w: 2.4});
    }
  });
}

// ── 人物头部模板（局部坐标：头心 (0,0)，基准头半径 r=40；f 的 s 负责缩放）──────────────
// 圆头 + 眼睛（圆眼珠 + 瞳孔）+ 鼻 + 嘴；smile>0 上扬、<0 下撇；brows 为眉；look 为瞳孔偏移
export function face(f, {r = 40, smile = 1, brows = false, look = 0, w = 3.2} = {}) {
  f.circle(0, 0, r, {w});
  const ex = r * .32, ey = -r * .1, er = r * .13;
  f.circle(-ex, ey, er, {w: 2});
  f.circle(ex, ey, er, {w: 2});
  f.dot(-ex + look, ey + er * .25, er * .52);
  f.dot(ex + look, ey + er * .25, er * .52);
  if (brows) {
    f.line(-ex - er * 1.7, ey - er * 3.1, -ex + er * 1.4, ey - er * 2.4, 2.1);
    f.line(ex + er * 1.7, ey - er * 3.1, ex - er * 1.4, ey - er * 2.4, 2.1);
  }
  f.curve([[-r * .05, ey + er * 1.4], [-r * .13, r * .2], [-r * .02, r * .3], [r * .11, r * .27]], {w: 1.9});
  const my = r * .5, mw = r * .3;
  f.curve([[-mw, my - smile * r * .07], [0, my + smile * r * .12], [mw, my - smile * r * .07]], {w: 2.1});
}
// 短卷发（头顶一圈卷曲 + 额前碎发）
export function curlyCap(f, {r = 40, bumps = 7, amp = 9.5, color, w = 3} = {}) {
  f.curls(0, 0, r * 1.1, 158, 382, bumps, amp, {w, color});
  f.curls(0, -r * .05, r * .92, 205, 335, bumps - 2, amp * .5, {w: 2.2, color});
}
// 波卷须/络腮胡（下巴 → 两腮）
export function beardCurls(f, {r = 40, bumps = 4, color, w = 2.8} = {}) {
  f.curls(0, r * .2, r * .86, 34, 146, bumps, r * .44, {w: w + .2, color});
}
// 月桂冠（冠带 + 一圈叶片，叶片可填点缀色）
export function laurel(f, {r = 40, color = RED, leaves = 9, w = 2.2} = {}) {
  f.arc(0, 0, r * 1.14, 196, 344, {w: 2.2});
  for (let i = 0; i < leaves; i++) {
    const a = 200 + i * (140 / (leaves - 1)), rad = a * Math.PI / 180;
    const bx = r * 1.13 * Math.cos(rad), by = r * 1.13 * Math.sin(rad);
    const d = (270 + (a - 270) * .62 + (i % 2 ? 9 : -9)) * Math.PI / 180;
    const dx = Math.cos(d), dy = Math.sin(d), len = r * (i % 2 ? .32 : .4), half = r * .085;
    const px = -dy * half, py = dx * half;
    f.poly([[bx, by], [bx + dx * len * .42 + px, by + dy * len * .42 + py], [bx + dx * len, by + dy * len],
            [bx + dx * len * .42 - px, by + dy * len * .42 - py]], {closed: true, w: 2, color});
  }
}
// 罗马头盔（galea）：盔顶 + 眉带 + 护颊；crest 为盔缨（可填点缀色）
export function helmet(f, {r = 40, crest = true, color, w = 3.4} = {}) {
  f.curve([[-r * 1.1, -r * .08], [-r * 1.02, -r * .64], [-r * .56, -r * 1.04], [0, -r * 1.14], [r * .56, -r * 1.04], [r * 1.02, -r * .64], [r * 1.1, -r * .08]], {w});
  f.line(-r * 1.1, -r * .08, r * 1.1, -r * .08, 2.6);
  f.curve([[-r * 1.1, -r * .08], [-r * 1.06, r * .32], [-r * .88, r * .64], [-r * .56, r * .52], [-r * .46, r * .2]], {w: 2.4});
  f.curve([[r * 1.1, -r * .08], [r * 1.06, r * .32], [r * .88, r * .64], [r * .56, r * .52], [r * .46, r * .2]], {w: 2.4});
  if (crest) {
    const cc = color || INK;
    f.curve([[-r * .96, -r * .78], [-r * .6, -r * 1.42], [0, -r * 1.64], [r * .6, -r * 1.42], [r * .96, -r * .78]], {w: 3, color: cc});
    f.curve([[-r * .9, -r * .66], [-r * .5, -r * 1.16], [0, -r * 1.26], [r * .5, -r * 1.16], [r * .9, -r * .66]], {w: 2.2, color: cc});
    for (const t of [-.62, -.22, .22, .62]) {
      const ax = t * r, ay = -r * (1.26 - .58 * Math.abs(t) * 1.3) - r * .06;
      const bx = t * r * 1.03, by = -r * (1.62 - .82 * Math.abs(t) * 1.4);
      f.line(ax, ay, bx, by, 1.7, {color: cc});
    }
  }
}

// ── 手臂与躯干 ─────────────────────────────────────────────────────────────────
// 前臂：从袍口 shoulder 伸向握拳的手 hand（页面坐标）；两条袖线 + 袖口 + 手
export function armTo(pen, shoulder, hand, {spread = 12, w = 3.2, handR = 9, color} = {}) {
  const [sx, sy] = shoulder, [hx, hy] = hand;
  const dx = hx - sx, dy = hy - sy, L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
  const ex = hx - ux * 5, ey = hy - uy * 5;
  pen.line(sx + nx * spread, sy + ny * spread, ex + nx * 3, ey + ny * 3, w, {color});
  pen.line(sx - nx * spread, sy - ny * spread, ex - nx * 3, ey - ny * 3, w, {color});
  pen.line(sx + nx * spread, sy + ny * spread, sx - nx * spread, sy - ny * spread, w - .4, {color});
  pen.ellipse(hx, hy, handR, handR * .8, {rot: Math.atan2(uy, ux) * 180 / Math.PI, w: 2.3, color});
}
// 悬垂的手臂（上臂 + 前臂两段，仅两条袖线 + 手）
export function armLimb(pen, s, e, h, {w = 3.2, spread = 11} = {}) {
  const seg = (a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L * spread, ny = dx / L * spread;
    pen.line(a[0] + nx, a[1] + ny, b[0] + nx, b[1] + ny, w);
    pen.line(a[0] - nx, a[1] - ny, b[0] - nx, b[1] - ny, w);
  };
  seg(s, e); seg(e, h);
  pen.ellipse(h[0], h[1], 8.5, 7, {w: 2.3});
}
// 正面站立的托加袍躯干（局部坐标：v=36 起于颈下，垂到 v=hem）。返回下摆高度。
export function togaBody(f, {hem = 196, drape = 2, w = 3.6, belt = false} = {}) {
  const N = 36, Sx = 72;
  f.curve([[-18, N], [-38, N + 5], [-55, N + 22], [-66, N + 60], [-Sx + 2, N + 112], [-Sx - 2, hem - 44], [-Sx + 2, hem]], {w});   // 左肩 → 左侧身 → 下摆
  f.curve([[18, N], [38, N + 5], [55, N + 22], [66, N + 60], [Sx - 2, N + 112], [Sx + 2, hem - 44], [Sx - 2, hem]], {w});        // 右
  f.curve([[-Sx + 2, hem], [-36, hem + 8], [0, hem + 10], [36, hem + 8], [Sx - 2, hem]], {w: 3.4});                               // 下摆
  f.curve([[-22, N + 4], [0, N + 26], [22, N + 4]], {w: 2.3});                                                                   // 领口
  // 斜披褶：从右肩（观者左）斜向对侧腰与下摆
  f.curve([[-48, N + 22], [-20, N + 60], [12, N + 104], [36, hem - 26], [40, hem + 2]], {w: 2.3});
  if (drape >= 2) f.curve([[-56, N + 38], [-30, N + 82], [-6, N + 118], [12, hem - 30], [14, hem + 4]], {w: 1.9});
  if (drape >= 3) f.curve([[-38, N + 52], [-14, N + 88], [24, N + 132], [58, N + 170], [70, hem - 6]], {w: 1.9});
  // 竖向衣褶
  f.curve([[-28, N + 68], [-22, hem - 70], [-20, hem + 6]], {w: 1.8});
  f.curve([[6, hem - 70], [8, hem - 32], [10, hem + 8]], {w: 1.8});
  if (belt) { f.line(-72, N + 128, 72, N + 128, 2.8); f.line(-72, N + 138, 72, N + 138, 2.4); }
  return hem;
}
// 短束腰衣（tunic/平民/士兵内衬）正面躯干：肩 → 侧 → 下摆，hem 为下摆局部 v
export function tunicBody(f, {hem = 170, w = 3.4, folds = 2, sleeveless = true} = {}) {
  const N = 34;
  f.curve([[-18, N], [-44, N + 8], [-58, N + 34], [-62, N + 76], [-66, hem - 30], [-62, hem]], {w});
  f.curve([[18, N], [44, N + 8], [58, N + 34], [62, N + 76], [66, hem - 30], [62, hem]], {w});
  f.curve([[-62, hem], [-30, hem + 7], [0, hem + 8], [30, hem + 7], [62, hem]], {w: 3.2});
  f.curve([[-20, N + 4], [0, N + 20], [20, N + 4]], {w: 2.2});
  for (let i = 0; i < folds; i++) {
    const u = -34 + i * 34;
    f.curve([[u, N + 64], [u + 2, (N + hem) / 2 + 20], [u - 1, hem + 2]], {w: 1.8});
  }
  if (!sleeveless) { f.line(-58, N + 30, -84, N + 62, 3.2); f.line(58, N + 30, 84, N + 62, 3.2); }
}
// 盾牌（圆盾 parma / 椭圆盾）：中心 (u,v)，半径 r；内圈 + 盾脐 + 可选排线
export function roundShield(f, u, v, r, {w = 3.4, boss = true, hatch = false, color} = {}) {
  f.ellipse(u, v, r * .86, r, {w, color});
  if (boss) { f.circle(u, v, r * .22, {w: 2.3, color}); f.dot(u, v, r * .09, {color}); }
  if (hatch) f.hatch([[u - r * .62, v - r * .5], [u + r * .3, v - r * .64], [u + r * .62, v + r * .2], [u - r * .2, v + r * .56]], {angle: 55, gap: 9, w: 1.1});
}
// 长方形弧面盾（scutum）：中心 (u,v)，w×h；中线 + 圆脐 + 四角弧形
export function scutum(f, u, v, w, h, {col = false} = {}) {
  f.poly([[u - w * .42, v - h / 2], [u + w * .42, v - h / 2], [u + w / 2, v - h * .2], [u + w / 2, v + h * .2], [u + w * .42, v + h / 2],
          [u - w * .42, v + h / 2], [u - w / 2, v + h * .2], [u - w / 2, v - h * .2]], {closed: true, w: 3.4});
  f.line(u, v - h * .46, u, v + h * .46, 2.2);
  f.ellipse(u, v, w * .2, h * .2, {w: 2.4});
  f.dot(u, v, w * .06);
  if (col) { f.line(u - w * .34, v - h * .3, u - w * .34, v + h * .3, 1.6); f.line(u + w * .34, v - h * .3, u + w * .34, v + h * .3, 1.6); }
}
// 古典柱（多立克/爱奥尼简写）：柱头（横线 + 涡卷）→ 柱身（两竖线 + 竖槽）→ 柱础
export function column(pen, x, top, bottom, {w = 3.4, ww = 24, flutes = 2, volute = true, base = true} = {}) {
  pen.line(x - ww * 1.18, top, x + ww * 1.18, top, w);
  pen.line(x - ww, top + 10, x + ww, top + 10, 2.6);
  if (volute) {
    pen.arc(x - ww * 1.08, top + 6, 7, 0, 360, {w: 2.1});
    pen.arc(x + ww * 1.08, top + 6, 7, 0, 360, {w: 2.1});
  }
  pen.line(x - ww, top + 12, x - ww * .9, bottom - 12, w);
  pen.line(x + ww, top + 12, x + ww * .9, bottom - 12, w);
  for (let i = 1; i <= flutes; i++) {
    const fx = x - ww + (2 * ww) * i / (flutes + 1), lean = (i - (flutes + 1) / 2) * 1.4;
    pen.curve([[fx, top + 24], [fx + lean, (top + bottom) / 2], [fx, bottom - 22]], {w: 1.3});
  }
  if (base) {
    pen.line(x - ww * .9, bottom - 12, x + ww * .9, bottom - 12, 2.4);
    pen.line(x - ww * 1.06, bottom - 6, x + ww * 1.06, bottom - 6, 2.4);
    pen.line(x - ww * 1.12, bottom, x + ww * 1.12, bottom, w);
  }
}
// 古典山花建筑（神庙/元老院正立面）：cx 中心，baseY 台基底线，w 总宽，h 檐口到台基高度
export function templeFront(pen, cx, baseY, W, H, {cols = 4, steps = 2, pediment = true, w = 3.2, ww = 12, wwc = 9, flutes = 0} = {}) {
  const top = baseY - H, pw = W / 2, eh = top + H * .3;
  if (pediment) pen.poly([[cx - pw * 1.08, eh], [cx, eh - H * .3], [cx + pw * 1.08, eh]], {w});
  else pen.line(cx - pw, eh, cx + pw, eh, w);
  pen.line(cx - pw, eh, cx + pw, eh, w);
  pen.line(cx - pw, eh + 10, cx + pw, eh + 10, 2.6);
  const top2 = eh + 12, bot = baseY - steps * 10;
  for (let i = 0; i < cols; i++) column(pen, cx - pw + 26 + (W - 52) * i / (cols - 1), top2, bot, {w: 3, ww: wwc, flutes, volute: false, base: false});
  for (let i = 0; i < steps; i++) pen.line(cx - pw * (1 + .06 * (i + 1)), baseY - i * 10, cx + pw * (1 + .06 * (i + 1)), baseY - i * 10, 2.8);
}
// 手绘火柴小叉（草丛/树枝）：(x,y) 基部，len 长度，n 条分叉角度
export function tuft(pen, x, y, len, n = 3, o = {}) {
  for (let i = 0; i < n; i++) {
    const a = (-90 + (i - (n - 1) / 2) * 24 + (i % 2 ? 6 : -6)) * Math.PI / 180;
    pen.line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, o.w ?? 2, {color: o.color});
  }
}
// 小麦束/麦穗（S05）：茎束 + 顶部麦穗点
export function sheaf(pen, x, yBase, h, {color = INK, w = 2.6, heads = 7} = {}) {
  const topY = yBase - h, nx = x, ny = yBase - h * .42;
  for (let i = 0; i < 5; i++) {
    const dx = (i - 2) * h * .09;
    pen.curve([[x + dx * .3, yBase], [x + dx * .8, ny + h * .14], [x + dx * 1.5, topY + h * .08]], {w: 2, color});
  }
  pen.line(nx - h * .13, ny, nx + h * .13, ny - 2, w);                                   // 束腰
  pen.ellipse(nx, ny, h * .14, h * .055, {w: 2.2, color});
  for (let i = 0; i < heads; i++) {
    const dx = (i - (heads - 1) / 2) * h * .075, ty = topY + Math.abs(i - (heads - 1) / 2) * h * .07;
    pen.line(nx + dx * 1.2, topY + h * .1, nx + dx * 1.6, ty - h * .06, 1.9, {color});
    pen.dot(nx + dx * 1.6, ty - h * .09, h * .03, {color});
  }
  pen.line(x - h * .16, yBase, x + h * .16, yBase, 2, {color});
}

// ── 罗马军团兵（局部坐标：头心 (0,0)，头半径 27；+u 为面向方向，dir=-1 镜像）──────────
// pose: 0 垂手叉腰 / 1 举臂 / 2 前伸 / 3 上指；shield: 0 无 / 1 圆盾 r33 / 2 大圆盾 r40
export function legionary(pen, x, headY, dir, s, {crest = false, crestColor = RED, pose = 0, shield = 0} = {}) {
  const f = frame(pen, x, headY, dir, s);
  f.circle(0, 0, 27, {w: 3});
  f.dot(9, -3, 3.2);
  f.curve([[-29, -1], [-27, -19], [0, -31], [27, -19], [29, -1]], {w: 3.4});
  f.line(-29, -1, 29, -1, 2.8);
  if (crest) f.curve([[-25, -18], [-12, -37], [4, -43], [19, -34], [27, -18]], {w: 4, color: crestColor});
  f.curve([[-10, 30], [-30, 36], [-38, 64], [-35, 104], [-40, 142], [-36, 160], [-14, 165], [14, 165], [36, 160], [40, 142], [35, 104], [38, 64], [30, 36], [10, 30]], {closed: true, w: 3.2});
  f.poly([[-24, 160], [-9, 160], [-11, 206], [-28, 211]], {w: 3});
  f.poly([[9, 160], [24, 160], [28, 211], [12, 206]], {w: 3});
  if (pose === 0) { f.poly([[28, 46], [46, 82], [38, 112]], {w: 3}); f.dot(36, 116, 4.5); }
  else if (pose === 1) { f.poly([[26, 46], [56, 34], [78, 12]], {w: 3}); f.dot(82, 8, 4.5); }
  else if (pose === 2) { f.poly([[28, 46], [54, 66], [72, 58]], {w: 3}); f.dot(76, 56, 4.5); }
  else { f.poly([[24, 44], [40, 2], [48, -24]], {w: 3}); f.line(48, -28, 53, -48, 3.2); f.dot(48, -26, 4.5); }
  if (shield) {
    const r = shield === 2 ? 40 : 33, u = shield === 2 ? 34 : 30, v = shield === 2 ? 118 : 114;
    f.ellipse(u, v, r * .9, r, {w: 3.4});
    f.dot(u, v, r * .2);
  }
}
