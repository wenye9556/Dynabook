// scripts/ink-svg.mjs
// ─────────────────────────────────────────────────────────────────────────────
// 构建期「手绘矢量」工具：把手工描点的图形烘焙成带手抖（wobble）的 SVG path 数据。
//
// 依据 docs/改造计划.md 3.2（手绘笔触规范）与 1.4（不可破坏契约）：
//   · 抖动公式与 public/inkpen.js 完全一致（沿每条弦的法线方向偏移）：
//       wobble = (sin(i*5 + j*.51) + .48*sin(j*.91)) * sin(f*π) * .85
//     i = 弦序号、j = 弦内采样点序号、f = j/steps；短线步长更密、长线略疏。
//   · 抖动只在这里算一次并写进 path 坐标；运行时（public/rome/art-render.js）是纯静态数组，
//     不再做任何抖动运算，也不依赖 inkpen.js / Worker。
//
// 快速上手（新图作者照抄即可，完整示例见 scripts/art-src/s01.mjs）：
//
//   import {createPen, writeArtFile, INK, RED} from "../ink-svg.mjs";
//
//   const pen = createPen({title: "凯撒遇刺"});                 // viewBox 默认 "0 0 1000 620"
//   pen.line(100, 500, 900, 500, 3);                           // 直线（默认墨色 #181818、线宽 3）
//   pen.poly([[100,100],[140,80],[180,100]], {w: 3});          // 折线（顶点处抖动为 0）
//   pen.poly([[100,100],[140,80],[180,100]], {closed: true, w: 2}); // 闭合多边形
//   pen.rect(300, 300, 120, 80, {w: 2});                       // 矩形（= closed poly）
//   pen.curve([[100,200],[260,140],[420,230]], {w: 3});        // 过点的平滑曲线（Catmull-Rom）
//   pen.circle(500, 310, 60, {w: 4});                          // 圆轮廓（轮廓 3–4.5）
//   pen.circle(500, 310, 60, {w: 2, fill: true});              // 先铺实心（小尺寸用胶囊近似）再描边
//   pen.ellipse(700, 200, 34, 16, {rot: -20, w: 2});           // 椭圆（rot 单位：度）
//   pen.arc(500, 310, 80, 200, 340, {w: 2});                   // 圆弧（角度单位：度，0°=右、90°=下）
//   pen.hatch([[300,300],[420,300],[420,380],[300,380]], {angle: 60, gap: 9, w: 1.1}); // 矩形内平行排线（阴影/填充专用）
//   pen.dot(196, 530, 12, {color: RED});                       // 实心圆点（点缀）
//   pen.label("44 BCE - Caesar's Assassination", 500, 48, 36, {anchor: "middle", color: RED});
//                                                              // 文字：不进 strokes，进 labels
//   const art = pen.result();                                  // → {meta, strokes, labels}
//   await writeArtFile("../public/rome/art-s.mjs", "ART_S", {S01: art}, {merge: true});
//
// 约定（写图前请读完）：
//   · 颜色：默认 INK = #181818；每张图 ≤2 色，result() 会检查、超了直接抛错。点缀色从 PALETTE 取（红/土黄/青绿/青灰）。
//   · 线宽：轮廓 3–4.5 / 内部结构 1.5–2.5 / 纹理·排线 1–1.2（与插画师规范一致）。
//   · 字号：大标题 32–38、小标题/标注 24–28、注释 20–22；英文用标签字体（Segoe Print 回退 KaiTi）。
//   · 阴影只用 hatch（gap 6–14）或小面积 dot/实心，不用渐变、不用大面积色块。
//   · strokes 统一三元素 [pathData, width, color]；pathData 只含绝对坐标 M/L/Q/C/Z（渲染器不解析其它命令）。
//   · dot() 用「极短线段 + 圆头 + 线宽 2r」表示实心圆，仍是一个普通 stroke，渲染器无需特例。
//   · 坐标系 y 向下（与 SVG/canvas 一致）；所有角度参数一律用「度」。
//   · writeArtFile(..., {merge:true}) 会读回已有模块并合并条目（保留其他 Agent 写的图），
//     所以每个 art-src 脚本都可以重复运行而不覆盖别人的条目。
// ─────────────────────────────────────────────────────────────────────────────
import {existsSync} from "node:fs";
import {mkdir, writeFile} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {pathToFileURL, fileURLToPath} from "node:url";

export const VIEWBOX = "0 0 1000 620";
// 与 docs/改造计划.md 3.1 的语义色一致；每张图最多取 2 个。
export const PALETTE = Object.freeze({
  ink: "#181818",   // 默认笔色（= --ink-draw）
  red: "#b4553f",   // 红点缀（陶土红，接近 --red）
  ochre: "#9a6a1f", // 土黄
  teal: "#2f6b5e",  // 青绿
  grey: "#6f6a60"   // 青灰
});
export const INK = PALETTE.ink;
export const RED = PALETTE.red;
const TAU = Math.PI * 2;

const r1 = n => Math.round(n * 10) / 10;   // 线宽 / 字号 / 标签坐标：保留 1 位小数
// path 坐标取整：1000×620 画布上 1px 精度足够（手抖仍是 ±1px 级折线），
// 相比保留 1 位小数可省约 25% 体积，使 19 张图合计稳在 400KB 预算内（实测约 320KB）。
const num = n => { const v = Math.round(n); return Object.is(v, -0) ? "0" : String(v); };

// 每段弦的采样步长：短线更密（≤24px 段 5.2px 一步），长线略疏（≥160px 段 12.6px 一步）。
// 步长决定抖动波的疏密（公式里的 j 按步计），同时直接决定 path 体积。
function stepFor(d) {
  return d < 24 ? 5.2 : d < 70 ? 7.5 : d < 160 ? 9.8 : 12.6;
}

// 对折线逐弦烘焙手抖。返回新的点列（[x,y]）。closed=true 时末尾回到起点。
// 公式与 inkpen.js 的 poly() 一致，仅步长随弦长自适应。
export function wobblePolyline(points, {closed = false, amp = 1} = {}) {
  const src = points.map(([x, y]) => [x, y]);
  if (closed) src.push([src[0][0], src[0][1]]);
  if (src.length < 2) return src;
  const out = [[src[0][0], src[0][1]]];
  for (let i = 1; i < src.length; i++) {
    const [a, b] = src[i - 1], [x, y] = src[i];
    const dx = x - a, dy = y - b, d = Math.hypot(dx, dy);
    if (d < 1e-6) continue;
    const steps = Math.max(2, Math.min(180, Math.ceil(d / stepFor(d))));
    for (let j = 1; j <= steps; j++) {
      const f = j / steps;
      const w = (Math.sin(i * 5 + j * .51) + .48 * Math.sin(j * .91)) * Math.sin(f * Math.PI) * .85 * amp;
      out.push([a + dx * f - w * dy / d, b + dy * f + w * dx / d]);
    }
  }
  return out;
}

// 点列 → 紧凑 SVG path（仅 M/L/Z 绝对坐标；相邻重复点/重复闭合点自动去重）。
function toPath(points, closed = false) {
  const pts = [];
  for (const [x, y] of points) {
    const sx = num(x), sy = num(y), p = pts[pts.length - 1];
    if (p && p[0] === sx && p[1] === sy) continue;
    pts.push([sx, sy]);
  }
  if (closed && pts.length > 2) {
    const a = pts[0], b = pts[pts.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) pts.pop();
  }
  if (pts.length < 2) return "";
  let d = "M" + pts[0][0] + " " + pts[0][1];
  for (let i = 1; i < pts.length; i++) d += "L" + pts[i][0] + " " + pts[i][1];
  return closed ? d + "Z" : d;
}

export function createPen({title = "", viewBox = VIEWBOX, colors, amp = 1} = {}) {
  const strokes = [], labels = [];
  const norm = v => typeof v === "number" ? {w: v} : v && typeof v === "object" ? {...v} : {};

  function traced(points, o = {}) {
    const closed = !!o.closed;
    const pts = wobblePolyline(points, {closed, amp: o.amp ?? amp});
    stroke(pts, o, closed);
  }
  function stroke(points, o = {}, closed = false) {
    const w = o.w ?? 3, color = o.color || INK;
    if (!(w > 0)) throw new Error("[ink-svg] stroke width must be > 0 (got " + w + ")");
    const d = toPath(points, closed);
    if (d) strokes.push([d, r1(w), color]);
  }
  // 实心胶囊：极短线段 + 圆头 + 线宽。点与手柄这类小面积实心都走它，渲染器保持 fill=none 的统一结构。
  // 圆点用「已取整的起点 + 0.1px」保证线段始终非零长（SVG 圆头成点；Canvas 采样器也能画出来）。
  function capsule(x0, y0, x1, y1, width, color) {
    if (Math.hypot(x1 - x0, y1 - y0) < .05) {
      const sx = num(x0), sy = num(y0), ex = num(Number(sx) + .1);
      strokes.push(["M" + sx + " " + sy + "L" + ex + " " + sy, r1(width), color]);
    } else {
      const d = toPath([[x0, y0], [x1, y1]]);
      if (d) strokes.push([d, r1(width), color]);
    }
  }

  // 直线：line(x1,y1,x2,y2,w[,opts]) 或 line(x1,y1,x2,y2,{w,color})
  function line(x1, y1, x2, y2, w = 3, extra = {}) {
    const o = typeof w === "object" ? w : {...extra, w};
    traced([[x1, y1], [x2, y2]], o);
  }
  // 折线 / 多边形：poly([[x,y],...], {closed,w,color})
  function poly(points, o = {}) {
    traced(points, norm(o));
  }
  // 矩形
  function rect(x, y, width, height, o = {}) {
    poly([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], {...norm(o), closed: true});
  }
  // 过控制点的平滑曲线（Catmull-Rom，过每个给定点）；closed=true 为闭合曲线。
  function curve(points, o = {}) {
    o = norm(o);
    const closed = !!o.closed;
    const P = points.map(([x, y]) => [x, y]);
    if (P.length < 3) { traced(P, o); return; }
    const n = P.length;
    const at = i => closed ? P[((i % n) + n) % n] : P[Math.max(0, Math.min(n - 1, i))];
    const out = [];
    const spans = closed ? n : n - 1;
    for (let i = 0; i < spans; i++) {
      const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const chords = Math.max(1, Math.min(16, Math.round(len / 30)));
      for (let k = 0; k < chords; k++) {
        const t = k / chords, t2 = t * t, t3 = t2 * t;
        const c = (a, b, d, e) => .5 * ((2 * b) + (-a + d) * t + (2 * a - 5 * b + 4 * d - e) * t2 + (-a + 3 * b - 3 * d + e) * t3);
        out.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    if (!closed) out.push(P[n - 1]);
    traced(out, {...o, closed});
  }
  // 沿椭圆弧取点（角度：度；rot：度）。radiusWobble 为半径相对摆动（inkpen 的圆弧半径起伏）。
  function sweep(cx, cy, rx, ry, rot, a0, a1, n, radiusWobble) {
    const r = rot * Math.PI / 180, cr = Math.cos(r), sr = Math.sin(r), pts = [];
    for (let i = 0; i <= n; i++) {
      const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
      let x = rx * Math.cos(a), y = ry * Math.sin(a);
      if (radiusWobble) { const k = 1 + radiusWobble * Math.sin(5 * a + .2); x *= k; y *= k; }
      pts.push([cx + x * cr - y * sr, cy + x * sr + y * cr]);
    }
    return pts;
  }
  // 圆：circle(cx,cy,r,{w,color,fill})
  function circle(cx, cy, r, o = {}) {
    o = norm(o);
    const w = o.w ?? 3, color = o.color || INK;
    if (o.fill) capsule(cx, cy, cx, cy, 2 * Math.max(.5, r - w * .35), color);
    const n = Math.max(10, Math.min(64, Math.round(TAU * r / 28)));
    const pts = sweep(cx, cy, r, r, 0, 0, 360, n, Math.min(.85, r / 45) / r);
    pts.pop();
    traced(pts, {w, color, closed: true, amp: o.amp});
  }
  // 椭圆：ellipse(cx,cy,rx,ry,{rot,w,color,fill})；rot 单位：度
  function ellipse(cx, cy, rx, ry, o = {}) {
    o = norm(o);
    const w = o.w ?? 3, color = o.color || INK, rot = o.rot || 0;
    if (o.fill) {
      const major = Math.max(rx, ry), minor = Math.min(rx, ry);
      const dir = (rot + (rx >= ry ? 0 : 90)) * Math.PI / 180, h = Math.max(0, major - minor);
      const hx = Math.cos(dir) * h, hy = Math.sin(dir) * h;
      capsule(cx - hx, cy - hy, cx + hx, cy + hy, Math.max(1, 2 * minor - w * .5), color);
    }
    const per = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
    const n = Math.max(10, Math.min(72, Math.round(per / 30)));
    const pts = sweep(cx, cy, rx, ry, rot, 0, 360, n, 0);
    pts.pop();
    traced(pts, {w, color, closed: true, amp: o.amp});
  }
  // 圆弧：arc(cx,cy,r,a0,a1,{w,color})；角度：度，0°=右、90°=下（同 canvas/SVG 屏幕坐标）
  function arc(cx, cy, r, a0, a1, o = {}) {
    o = norm(o);
    const w = o.w ?? 3, color = o.color || INK;
    const L = Math.abs(a1 - a0) * Math.PI / 180 * r;
    const n = Math.max(2, Math.min(72, Math.round(L / 30)));
    const pts = sweep(cx, cy, r, r, 0, a0, a1, n, Math.min(.85, r / 45) / r);
    traced(pts, {w, color, amp: o.amp});
  }
  // 多边形内平行排线（阴影专用）：hatch(polygon,{angle=45,gap=9,w=1.1,color})
  // angle：排线方向（度，0=水平）；gap：行距（建议 6–14）。
  function hatch(polygon, o = {}) {
    o = norm(o);
    const pts = polygon.map(([x, y]) => [x, y]);
    if (pts.length < 3) return;
    const angle = (o.angle ?? 45) * Math.PI / 180, gap = o.gap ?? 9, w = o.w ?? 1.1, color = o.color || INK;
    if (!(gap > .5)) throw new Error("[ink-svg] hatch gap must be > 0.5");
    const dx = Math.cos(angle), dy = Math.sin(angle), nx = -dy, ny = dx;
    const P = pts.map(([x, y]) => x * nx + y * ny), A = pts.map(([x, y]) => x * dx + y * dy);
    const lo = Math.min(...P), hi = Math.max(...P);
    if (hi - lo < .5) return;
    // 由几何决定的确定性伪随机：同一图形重复生成排线位置一致，抖动端点略有长短/参差。
    let seed = ((Math.round(lo * 7 + hi * 13 + angle * 97 + gap * 31 + pts.length * 17) ^ 0x9e3779b9) >>> 0);
    const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const K = pts.length;
    let off = lo + gap * (.35 + rnd() * .35);
    while (off < hi) {
      const hits = [];
      for (let k = 0; k < K; k++) {
        const k2 = (k + 1) % K, p1 = P[k], p2 = P[k2];
        if ((p1 <= off && p2 > off) || (p2 <= off && p1 > off)) {
          const t = (off - p1) / (p2 - p1);
          hits.push(A[k] + (A[k2] - A[k]) * t);
        }
      }
      hits.sort((a, b) => a - b);
      for (let k = 0; k + 1 < hits.length; k += 2) {
        const s0 = hits[k], s1 = hits[k + 1];
        const trim = Math.min(2.5, (s1 - s0) * .16);
        const a = s0 + trim + rnd() * 1.2, b = s1 - trim - rnd() * 1.2;
        if (b - a < 2) continue;
        line(a * dx + off * nx, a * dy + off * ny, b * dx + off * nx, b * dy + off * ny, w, {color, amp: o.amp});
      }
      off += gap * (.8 + rnd() * .4);
    }
  }
  // 实心圆点：dot(x,y,r[,{color}|color])
  function dot(x, y, r = 4, o = {}) {
    const color = typeof o === "string" ? o : (o?.color || INK);
    capsule(x, y, x, y, 2 * r, color);
  }
  // 文字标签（不进 strokes）：label(text,x,y,size,{anchor:"start"|"middle"|"end",color})
  function label(value, x, y, size = 24, o = {}) {
    const opt = typeof o === "string" ? {anchor: o} : (o || {});
    const anchor = opt.anchor || "start";
    if (!["start", "middle", "end"].includes(anchor)) throw new Error("[ink-svg] label anchor must be start|middle|end");
    const l = {text: String(value), x: r1(x), y: r1(y), size: r1(size), anchor, color: opt.color || INK};
    if (opt.weight) l.weight = opt.weight;
    labels.push(l);
  }
  // 产出规范化的 {meta, strokes, labels}
  function result() {
    const used = [];
    for (const s of strokes) if (!used.includes(s[2])) used.push(s[2]);
    for (const l of labels) if (!used.includes(l.color)) used.push(l.color);
    const palette = colors || used;
    if (colors) {
      const extra = used.filter(c => !colors.includes(c));
      if (extra.length) throw new Error(`[ink-svg] ${title || "art"}: colors [${used.join(", ")}] not in declared [${colors.join(", ")}]`);
    }
    if (palette.length > 2) throw new Error(`[ink-svg] ${title || "art"}: uses ${palette.length} colors (${palette.join(", ")}); house style allows at most 2`);
    if (strokes.length > 200) throw new Error(`[ink-svg] ${title || "art"}: ${strokes.length} strokes; budget is <= 200 per image`);
    return {meta: {title, viewBox, colors: palette}, strokes, labels};
  }
  return {line, poly, rect, curve, circle, ellipse, arc, hatch, dot, label, result, count: () => strokes.length};
}

// ── 序列化 ────────────────────────────────────────────────────────────────────
const DEFAULT_HEADER = [
  "// 本文件由 scripts/art-src/*.mjs 调用 scripts/ink-svg.mjs 生成，请勿手工编辑。",
  "// 结构：{ [id]: { meta:{title,viewBox,colors}, strokes:[[pathData,width,color],...], labels:[{text,x,y,size,anchor,color}] } }",
  "// pathData 只含绝对坐标的 M/L/Q/C/Z；手抖抖动已在构建期烘焙进坐标。渲染见 public/rome/art-render.js。"
];

function metaSrc(meta = {}) {
  const parts = [`title:${JSON.stringify(meta.title || "")}`, `viewBox:${JSON.stringify(meta.viewBox || VIEWBOX)}`];
  if (meta.colors) parts.push(`colors:[${meta.colors.map(c => JSON.stringify(c)).join(", ")}]`);
  return "{" + parts.join(", ") + "}";
}

// 把 art 对象序列化为可读的静态 ESM 文本（每条 stroke/label 一行，便于 diff 与目视检查）。
export function serializeArtModule(exportName, data, header) {
  const head = Array.isArray(header) ? header.join("\n") : (header ?? DEFAULT_HEADER.join("\n"));
  const lines = [head, "", `export const ${exportName} = {`];
  for (const key of Object.keys(data).sort()) {
    const art = data[key] || {};
    lines.push(`  ${key}: {`);
    lines.push(`    meta: ${metaSrc(art.meta)},`);
    lines.push(`    strokes: [`);
    // 默认墨色省略第三项（渲染器按 #181818 处理），点缀色仍写全 [d,w,color]，显著减小体积。
    for (const s of art.strokes || []) lines.push(`      ${JSON.stringify(s[2] && s[2] !== INK ? s : [s[0], s[1] ?? 3])},`);
    lines.push(`    ],`);
    lines.push(`    labels: [`);
    for (const l of art.labels || []) lines.push(`      ${JSON.stringify(l)},`);
    lines.push(`    ],`);
    lines.push(`  },`);
  }
  lines.push("};", "");
  return lines.join("\n");
}

// 写 art 数据文件。merge=true 时先读回已有模块并合并（保留其它 Agent 已写入的条目）。
export async function writeArtFile(file, exportName, artObject, {merge = false, header} = {}) {
  const target = file instanceof URL ? fileURLToPath(file) : resolve(file);
  let data = {...artObject};
  if (merge && existsSync(target)) {
    try {
      const prev = await import(pathToFileURL(target).href + "?t=" + Date.now());
      data = {...(prev[exportName] || {}), ...artObject};
    } catch { /* 旧文件不可读则按全新文件覆盖 */ }
  }
  const text = serializeArtModule(exportName, data, header);
  await mkdir(dirname(target), {recursive: true});
  await writeFile(target, text, "utf8");
  return text;
}

// 统计单张图（供生成脚本打印 / 自查体积与笔数）。
export function artStats(art) {
  const strokes = art.strokes || [], labels = art.labels || [];
  const colors = [];
  for (const s of strokes) if (s[2] && !colors.includes(s[2])) colors.push(s[2]);
  for (const l of labels) if (l.color && !colors.includes(l.color)) colors.push(l.color);
  const bytes = Buffer.byteLength(JSON.stringify({meta: art.meta, strokes, labels}), "utf8");
  return {strokes: strokes.length, labels: labels.length, colors, bytes};
}

// 命令行：node scripts/ink-svg.mjs stats public/rome/art-s.mjs [ART_S]
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [cmd, file, exportName] = process.argv.slice(2);
  if (cmd === "stats" && file) {
    const mod = await import(pathToFileURL(resolve(file)).href + "?t=" + Date.now());
    for (const [name, value] of Object.entries(mod)) {
      if (typeof value !== "object" || !value) continue;
      if (exportName && name !== exportName) continue;
      for (const [key, art] of Object.entries(value)) {
        const s = artStats(art);
        console.log(`${name}.${key}: strokes=${s.strokes} labels=${s.labels} colors=${s.colors.join(",")} bytes=${s.bytes}`);
      }
    }
  } else {
    console.log("usage: node scripts/ink-svg.mjs stats <art-module.mjs> [exportName]");
  }
}
