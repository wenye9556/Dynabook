// 共享画布绘图工具（M6 可视化升级）：只用 tokens.css 的变量取色，文件内不写颜色字面值。
// 供互动卡（activity.js）与共笔课示意图（course-art.js / lesson-art.js）共用，保证两边笔触、卡片、标签一致。

export function palette() {
  const s = getComputedStyle(document.body);
  const g = (k) => s.getPropertyValue(k).trim();
  return {
    paper: g("--paper"), paper2: g("--paper-2"), paper3: g("--paper-3"),
    ink: g("--ink"), soft: g("--ink-soft"), muted: g("--muted"),
    line: g("--line"), lineStrong: g("--line-strong"), accent: g("--accent"),
    red: g("--red"), green: g("--green"), amber: g("--amber"), teal: g("--teal"), blue: g("--blue"),
    user: g("--ink-user"), ai: g("--ink-ai"), white: g("--white"),
  };
}

export const HAND = "KaiTi, 'Segoe Print', 'Ink Free', serif";
export const SANS = "'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', system-ui, sans-serif";
export const handFont = (size) => `${size}px ${HAND}`;
export const sansFont = (size) => `${size}px ${SANS}`;

export function roundPath(c, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, w, h, rr);
  else {
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }
}

// 圆角面板：fill 先画（可带透明度），再描边。
export function panel(c, x, y, w, h, { fill, stroke, lw = 2, r = 14, alpha = 1, dash } = {}) {
  c.save();
  roundPath(c, x, y, w, h, r);
  if (fill) {
    c.globalAlpha = alpha;
    c.fillStyle = fill;
    c.fill();
    c.globalAlpha = 1;
  }
  if (stroke) {
    c.strokeStyle = stroke; c.lineWidth = lw;
    if (dash) c.setLineDash(dash);
    c.stroke();
  }
  c.restore();
}

export function text(c, str, x, y, size, color, { maxW = 1100, align = "left", baseline = "alphabetic", font = HAND } = {}) {
  c.save();
  c.fillStyle = color;
  c.font = `${size}px ${font}`;
  c.textAlign = align;
  c.textBaseline = baseline;
  c.fillText(String(str ?? ""), x, y, maxW);
  c.restore();
}

// 按字 / 词折行；返回下一行基线。超出行数时末行加省略号（只截显示，不改原文）。
export function wrap(c, str, x, y, maxW, lineH, size, color, maxLines = 3, { font = HAND, align = "left" } = {}) {
  c.save();
  c.fillStyle = color;
  c.font = `${size}px ${font}`;
  c.textAlign = align;
  c.textBaseline = "alphabetic";
  const tokens = String(str || "").match(/[A-Za-z0-9'’.,;:!?()\-]+|\s+|[\s\S]/gu) || [];
  const lines = [];
  let cur = "";
  for (const t of tokens) {
    if (c.measureText(cur + t).width > maxW && cur.trim()) { lines.push(cur); cur = t.trimStart(); }
    else cur += t;
  }
  if (cur.trim()) lines.push(cur);
  const use = lines.slice(0, maxLines);
  if (lines.length > maxLines && use.length) use[use.length - 1] = use[use.length - 1].slice(0, -1) + "…";
  use.forEach((ln, i) => c.fillText(ln, x, y + i * lineH, maxW));
  c.restore();
  return y + Math.max(1, use.length) * lineH;
}

// 胶囊标签：y 是上边；返回 { w, h }。文字居中，底色可填可描。
export function pill(c, label, x, y, { size = 26, fg, bg, stroke, lw = 2, padX = 16, padY = 8, font = HAND, maxW } = {}) {
  const str = String(label ?? "");
  c.save();
  c.font = `${size}px ${font}`;
  const tw = Math.min(c.measureText(str).width, maxW || 1e9);
  const w = tw + padX * 2, h = size + padY * 2;
  roundPath(c, x, y, w, h, h / 2);
  if (bg) { c.fillStyle = bg; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
  c.fillStyle = fg;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(str, x + w / 2, y + h / 2 + 1, maxW || 1e9);
  c.restore();
  return { w, h };
}

export function pillWidth(c, label, size = 26, padX = 16, font = HAND) {
  c.save(); c.font = `${size}px ${font}`;
  const w = c.measureText(String(label ?? "")).width + padX * 2;
  c.restore();
  return w;
}

export function line(c, x1, y1, x2, y2, color, lw = 3, dash) {
  c.save();
  c.strokeStyle = color; c.lineWidth = lw; c.lineCap = "round";
  if (dash) c.setLineDash(dash);
  c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
  c.restore();
}

export function polyline(c, pts, color, lw = 4, { dash, close = false } = {}) {
  if (!pts || pts.length < 2) return;
  c.save();
  c.strokeStyle = color; c.lineWidth = lw; c.lineCap = "round"; c.lineJoin = "round";
  if (dash) c.setLineDash(dash);
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  if (close) c.closePath();
  c.stroke();
  c.restore();
}

export function arrow(c, x1, y1, x2, y2, color, lw = 4, head = 15) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  line(c, x1, y1, x2, y2, color, lw);
  c.save();
  c.strokeStyle = color; c.lineWidth = lw; c.lineCap = "round";
  c.beginPath();
  c.moveTo(x2, y2); c.lineTo(x2 - head * Math.cos(a - 0.42), y2 - head * Math.sin(a - 0.42));
  c.moveTo(x2, y2); c.lineTo(x2 - head * Math.cos(a + 0.42), y2 - head * Math.sin(a + 0.42));
  c.stroke();
  c.restore();
}

export function dot(c, x, y, r, color, { fill = true, lw = 3 } = {}) {
  c.save();
  c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI);
  if (fill) { c.fillStyle = color; c.fill(); }
  else { c.strokeStyle = color; c.lineWidth = lw; c.stroke(); }
  c.restore();
}

export function circle(c, x, y, r, { fill, fillAlpha = 1, stroke, lw = 3, dash } = {}) {
  c.save();
  c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI);
  if (fill) { c.globalAlpha = fillAlpha; c.fillStyle = fill; c.fill(); c.globalAlpha = 1; }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; if (dash) c.setLineDash(dash); c.stroke(); }
  c.restore();
}

// 科目强调色：H 历史 / C 化学 / P 物理 / 其它回落到主墨蓝。
export function accentOf(beat) {
  const p = palette();
  const k = String(beat || "")[0];
  return k === "H" ? p.amber : k === "C" ? p.teal : k === "P" ? p.blue : p.accent;
}

// 小标题胶囊：左对齐，固定在 (x,y)。
export function eyebrow(c, label, x, y, accent, paper) {
  return pill(c, label, x, y, { size: 26, fg: paper, bg: accent, padX: 16, padY: 7 });
}
