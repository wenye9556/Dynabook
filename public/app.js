// Dynabook 前端：书架 / 画板 / AI 指令执行器
import { t, setLang, getLang, applyI18n, readPreferredLang, rememberLang } from "./i18n.js";
import {guides,matchGuide,courseFor} from "./guide-data.js";
import {lessonShelf,mountPaper} from './paper-session.js';
let paperSession = null;
import {logInteraction, flushInteraction} from './interaction-log.js';
import {echo, extend, glyphRuns, localAction, place, repeats, validAction} from "./roam.js";
const W = 1200, H = 1600;                 // 一页纸的逻辑尺寸
const IDLE_MS = 1200;                     // 停笔多久后自动回应（汉字笔间停顿常在 0.3–1s：再短会在字没写完时发请求；落笔时 clearTimeout 会取消它）
const FONT_ZH = 'KaiTi, STKaiti, "楷体", "Kaiti SC", serif';
const FONT_EN = '"Segoe Print", "Ink Free", "Comic Sans MS", "Chalkboard SE", cursive';   // 圆润、偏卡通的手写体
const hasCJK = (s) => /[　-鿿＀-￯]/.test(s);
const fontFor = (text) => (hasCJK(text) ? FONT_ZH : FONT_EN);
// 墨水屏模式：存在这台设备的 localStorage 里（电脑和电纸本各自设置）
let EINK = localStorage.getItem("dyna.eink") === "1" || /[?&]eink=1/.test(location.search);
// 「不演动画」的两种模式：墨水屏，或系统开了「减少动态效果」（front1-18）。这两种模式下一笔直接呈现终态（animateItem / moveObject 里判断）；
// 过渡与装饰性动画由 style.css 关掉。正常模式完全不变。
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const still = () => EINK || reduceMotion.matches;
const COLORS = { user: "#c62f28", ai: "#1b1b1b", ghost: "rgba(110,110,110,.8)", lasso: "#e07b00" };
// AI 可用的点缀色：柔和的墨水色，墨水屏上也能分出深浅
const PALETTE = { ink: "#1f3a8a", black: "#2a2a2a", red: "#c8423b", orange: "#d9822b", yellow: "#e9b949", green: "#3f8f5a", brown: "#8a5a3c", sky: "#4a90c8", purple: "#7a4fa0", gray: "#8a8a8a", pink: "#e07a9a" };
const colorOf = (name) => PALETTE[String(name || "").toLowerCase()] || null;
const SNAP = { userOld: "#000000", userNew: "#e00000", ai: "#1f4fd0", ghost: "#a8a8a8", lasso: "#ff8c00" };

const $ = (s) => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 10);

// ---------------- 状态 ----------------
let cfg = { hasKey: false };
let nb = null;                 // 当前笔记本
let tool = "pen";
let live = null;               // 正在书写的笔画
let erasing = null;            // 正在擦除时被擦掉的元素
let penSeen = false;           // 用过手写笔后忽略手指触摸（防误触）
let activePointer = null;
let activeType = null;         // 正在写的这一笔来自什么输入（mouse / pen / touch）；双击复位缩放只认鼠标（front1-05）
let lastPenAt = -1e9;          // 最近一次手写笔事件（悬停 / 落笔 / 移动 / 抬笔）的时刻：这之后的一小段时间里，落在纸上的手指一概当作手掌
const PEN_GUARD_MS = 1200;
let busy = false;              // AI 回合进行中
let idleTimer = null;
let turnAbort = null, turnTimedOut = false, turnUserStopped = false, lastTurnTrigger = null;   // HS-4：课堂回合可取消/超时/重试
let switchToReplayRequested = false;   // HS-7：点「看演示回放」时中止真实请求并切回放
let liveTurn = null;           // 当前回合（回合代次，见下方「回合代次」）；null = 没有进行中的回合
const DRAW_OPS = new Set(["write", "ellipse", "path", "arrow", "circle", "suggest", "move", "draw", "newpage"]);
let pendingLasso = null;
let curTurn = 0;               // 当前 AI 回合的编号（同一回合画的东西互相可以重叠，比如图上的标注）
let drawing = 0;               // 后台正在画的插图数
let scale = 1, dpr = 1;
let zoom = 1, panX = 0, panY = 0;   // 画布缩放（1–3x）与平移，transform-origin: 0 0
let device = "desktop";             // desktop | tablet | phone（按 viewport 宽度，写到 <html>/<body> 的 data-device）
let sideOpen = false;               // 平板 / 手机上侧栏抽屉是否展开
const history = new Map();     // pageIndex -> {undo:[], redo:[]}

const canvas = $("#paper");
const ctx = canvas.getContext("2d");
const base = document.createElement("canvas");   // 已定稿内容的缓存层
const bctx = base.getContext("2d");
const mctx = document.createElement("canvas").getContext("2d"); // 量字用

const page = () => nb.pages[nb.pageIndex];
// 交互事件日志：只记过程（触发 / 读回 / 接受 / 圈问），不存手写图像，不进证据账本。
const ix = (kind, data = {}) => { if (nb) logInteraction(kind, { notebookId: nb.id, pageId: page()?.id || "p" + nb.pageIndex, ...data }); };

// ---------------- API ----------------
// 红线 11：把技术性错误映射成学习者语言；原始 message 只进 console
function friendlyError(raw) {
  const s = String(raw || "");
  console.warn("[error]", s);
  if (/failed to fetch|fetch failed|networkerror|load failed|ERR_/i.test(s)) return t("offlineHint");   // 连不上服务（没启动 / 瞬断）：与 api 的 catch 同一句
  // 换了接口地址却没带新的 Key（服务端 400，code baseurl_needs_key）：要排在下一条「Key」之前——服务端的英文原话里也有 “API key”。
  // 服务端那句是按配置语言给的，这里按界面语言重说一遍，并带上下一步
  if (/换了接口地址|endpoint address changed|baseurl_needs_key/i.test(s)) return t("errBaseURLChanged");
  if (/没有配置|没有 Key|还没有填 Key|no key|api key|apikey/i.test(s)) return t("errNeedKey");
  if (/笔记本不存在|notebook not found|noNotebook/i.test(s)) return t("errNoNotebook");
  if (/请求太大|内容太多|too large|too big/i.test(s)) return t("errTooLarge");
  if (/超时|timeout|timed out/i.test(s)) return t("errTimeout");
  return t("failGeneric");
}
// 已经是学习者语言、可以原样显示的报错（user 标记）
const userError = (message) => Object.assign(new Error(message), { user: true });
// 要显示给学习者的那句话：api() 与页面自己翻译过的（user 标记）原样用；其余（浏览器原始报错、代码缺陷）走 friendlyError
const shown = (e) => (e && e.user ? e.message : friendlyError(e?.message || e));
async function api(path, opts = {}) {
  let res;
  try { res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts, body: opts.body && JSON.stringify(opts.body) }); }
  catch { throw userError(t("offlineHint")); }   // 连不上服务（服务没启动）：给人看得懂的一句话，而不是「Failed to fetch」
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw userError(friendlyError(data.error || res.statusText));
  return data;
}

// ---------------- 文字排版 ----------------
const layoutCache = new WeakMap();
function layoutText(it) {
  const key = `${it.text}|${it.size}|${it.w}|${it.x}|${it.y}`;
  const c = layoutCache.get(it);
  if (c && c.key === key) return c;
  mctx.font = `${it.size}px ${fontFor(it.text)}`;
  const lh = it.size * 1.4, maxW = it.w || 500;
  const lines = [];
  let cur = { chars: [], xs: [], width: 0 };
  const push = () => { lines.push(cur); cur = { chars: [], xs: [], width: 0 }; };
  // 按"词"换行：英文单词（连同后面的空格）不拆开，汉字逐字可断
  // 中文标点不放在行首：把"字+后面的标点"当成一个整体
  const tokens = it.text.match(/\n|[A-Za-z0-9'’.,;:!?()\-–—"“”%+=/²³·^]+[，。！？；：、）」』”…]*\s*|\s+|[^\s][，。！？；：、）」』”…—]*/g) || [];
  for (const tok of tokens) {
    if (tok === "\n") { push(); continue; }
    const chars = [...tok];
    const widths = chars.map((ch) => mctx.measureText(ch).width);
    const tw = widths.reduce((a, b) => a + b, 0);
    if (cur.width + tw > maxW && cur.chars.length) {
      push();
      if (/^\s+$/.test(tok)) continue;   // 行首不留空格
    }
    chars.forEach((ch, i) => {
      if (cur.width + widths[i] > maxW && cur.chars.length && tw > maxW) push();  // 超长单词才硬断
      cur.chars.push(ch); cur.xs.push(cur.width); cur.width += widths[i];
    });
  }
  push();
  lines.forEach((l, i) => (l.y = it.y + i * lh));
  const out = { key, lines, lh, bbox: [it.x, it.y, Math.max(...lines.map((l) => l.width), 1), lines.length * lh] };
  layoutCache.set(it, out);
  return out;
}

// ---------------- 绘制 ----------------
function bboxOf(it) {
  if (it.t === "text") return layoutText(it).bbox;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of it.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1 - x0, y1 - y0];
}
function unionBox(boxes) {
  if (!boxes.length) return null;
  const x0 = Math.min(...boxes.map((b) => b[0])), y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[0] + b[2])), y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0].map(Math.round);
}

function itemColor(it, snap) {
  if (snap) {
    if (it.ghost) return SNAP.ghost;
    if (it.kind === "lasso") return SNAP.lasso;
    if (it.who === "ai") return SNAP.ai;
    return it.created > ((roaming() ? page().seenAt : nb.lastSeenAt) || 0) ? SNAP.userNew : SNAP.userOld;
  }
  if (it.ghost) return COLORS.ghost;
  if (it.kind === "lasso") return COLORS.lasso;
  if (it.who === "ai") return COLORS.ai;   // 纯黑白：模型给的颜色一律忽略
  return EINK ? "#000000" : COLORS.user;   // 黑白屏上红色只是灰：改成纯黑，靠加粗区分
}

function drawItem(c, it, snap = false) {
  if (!it.off && !it.faint) return drawItemRaw(c, it, snap);
  c.save();
  if (it.off) c.translate(it.off[0], it.off[1]);
  if (it.faint) c.globalAlpha = EINK ? 0.45 : 0.3;
  try { drawItemRaw(c, it, snap); } finally { c.restore(); }
}
function drawItemRaw(c, it, snap) {
  const color = itemColor(it, snap);
  if (it.t === "text") return drawText(c, it, color);
  if (it.t === "fill") return drawFill(c, it, color, snap);
  if (it.t === "hold") { if (!snap) drawHold(c, it); return; }
  const pts = it.pts;
  const n = it.prog === undefined ? pts.length : Math.min(pts.length, Math.floor(it.prog) + 1);
  if (!(n > 0)) return;   // 画到 0 个点（含动画进度还没走到正数的那一帧）就什么都不画；定稿态不受影响
  c.save();
  c.strokeStyle = color; c.fillStyle = color; c.lineCap = "round"; c.lineJoin = "round";
  if (it.ghost || it.kind === "lasso") {
    c.setLineDash(it.kind === "lasso" ? [12, 9] : [9, 7]);
    c.lineWidth = it.w;
    c.beginPath(); c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.stroke(); c.restore(); return;
  }
  if (n === 1) { c.beginPath(); c.arc(pts[0][0], pts[0][1], it.w * 0.6, 0, Math.PI * 2); c.fill(); c.restore(); return; }
  const wk = EINK && it.who === "user" ? 1.5 : 1;
  const width = (p) => wk * it.w * (0.45 + (p ?? 0.5) * 1.1);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let prev = pts[0];
  for (let i = 1; i < n; i++) {
    const p0 = pts[i - 1], p1 = pts[i], m = mid(p0, p1);
    c.beginPath();
    c.lineWidth = width((p0[2] + p1[2]) / 2);
    c.moveTo(prev[0], prev[1]);
    c.quadraticCurveTo(p0[0], p0[1], m[0], m[1]);
    c.stroke();
    prev = m;
  }
  const last = pts[n - 1];
  c.beginPath(); c.moveTo(prev[0], prev[1]); c.lineTo(last[0], last[1]); c.stroke();
  c.restore();
}

// 插图占位：淡铅笔虚线框 + 一行小字
function drawHold(c, it) {
  const [[x0, y0], [x1, y1]] = it.pts;
  c.save();
  c.strokeStyle = "rgba(120,120,120,.45)"; c.setLineDash([6, 8]); c.lineWidth = 1.5;
  c.strokeRect(x0, y0, x1 - x0, y1 - y0);
  c.fillStyle = "rgba(110,110,110,.7)"; c.font = `26px ${FONT_EN}`; c.textBaseline = "middle"; c.textAlign = "center";
  c.fillText("✎ " + t("sketching"), (x0 + x1) / 2, (y0 + y1) / 2);
  c.restore();
}

// 淡彩 / 实心填色：多边形（可多块），动画时慢慢"晕开"
function drawFill(c, it, color, snap) {
  const total = it.pts.length;
  const f = it.prog === undefined ? 1 : Math.min(1, it.prog / total);
  c.save();
  c.globalAlpha = (it.solid ? 0.9 : snap ? 0.25 : 0.32) * f * (it.ghost ? 0.5 : 1);
  c.fillStyle = color;
  c.beginPath();
  for (const poly of it.polys) { c.moveTo(poly[0][0], poly[0][1]); for (const p of poly) c.lineTo(p[0], p[1]); c.closePath(); }
  c.fill("evenodd");
  c.restore();
}

// 每个字固定的小抖动（由元素 id 和字序决定，重画时不变）：轻微旋转、上下浮动、大小变化，手写感更强
function jitter(seed, i) {
  let h = 2166136261;
  for (const ch of seed + ":" + i) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const r = (k) => (((h >>> (k * 5)) & 1023) / 1023) * 2 - 1;  // [-1, 1]
  return { rot: r(0) * 0.11, dy: r(1), sc: 1 + r(2) * 0.08 };
}

function drawText(c, it, color) {
  const L = layoutText(it);
  c.save();
  const cjk = hasCJK(it.text);
  c.font = `${it.size}px ${fontFor(it.text)}`; c.fillStyle = color; c.textBaseline = "top";
  // 英文手写体再描一圈细边，像马克笔写的，更粗、更卡通
  c.strokeStyle = color; c.lineWidth = cjk ? 0 : Math.max(0.6, it.size * 0.035); c.lineJoin = "round";
  if (it.ghost) c.globalAlpha = 0.75;
  let remain = it.prog === undefined ? Infinity : it.prog;
  let n = 0;
  const glyph = (ch, x, y, cw) => {
    const j = jitter(it.id, n);
    c.save();
    c.translate(x + cw / 2, y + it.size / 2 + j.dy * it.size * (cjk ? 0.05 : 0.08));
    c.rotate(j.rot * (cjk ? 0.6 : 1)); c.scale(j.sc, j.sc);
    c.fillText(ch, -cw / 2, -it.size / 2);
    if (c.lineWidth) c.strokeText(ch, -cw / 2, -it.size / 2);
    c.restore();
  };
  for (const line of L.lines) {
    for (let i = 0; i < line.chars.length; i++, n++) {
      if (remain <= 0) { c.restore(); return; }
      const x = it.x + line.xs[i];
      const cw = (line.xs[i + 1] ?? line.width) - line.xs[i];
      if (remain >= 1) glyph(line.chars[i], x, line.y, cw);
      else { // 正在写的这个字：从左往右"写"出来
        c.save(); c.beginPath(); c.rect(x - 4, line.y - 6, cw * remain + 4, L.lh + 8); c.clip();
        glyph(line.chars[i], x, line.y, cw); c.restore();
      }
      remain -= 1;
    }
  }
  c.restore();
}

function drawPaper(c) {
  c.fillStyle = "#fbfaf6"; c.fillRect(0, 0, W, H);
  c.strokeStyle = "#ebe6d8"; c.lineWidth = 1;
  for (let y = 120; y < H - 40; y += 60) { c.beginPath(); c.moveTo(50, y); c.lineTo(W - 50, y); c.stroke(); }
}

function renderBase() {
  bctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  drawPaper(bctx);
  paperSession?.paint(bctx);
  drawWriteHint(bctx);
  for (const it of page().items) if (it.prog === undefined && !it.moving && !draft?.animating?.has(it)) drawItem(bctx, it);
  present();
}
// M2 自由纸：空白页首次落笔前，在纸面下方给一句淡色占位（有墨就消失，不碰任何已有内容）
function drawWriteHint(c) {
  if (paperSession || !nb || roaming() || page().items.length) return;
  c.save();
  c.fillStyle = COLORS.ghost;
  c.font = `42px ${fontFor(t("writeHereHint"))}`;
  c.textAlign = "center";
  c.fillText(t("writeHereHint"), W / 2, 1500);
  c.restore();
}
// 墨水屏刷新慢：AI 动画最多约 8 帧/秒，最后一帧一定补上；学习者正在落笔时不限速
let lastPresent = 0, presentTail = null;
function present() {
  if (EINK && !live) {
    const now = performance.now();
    clearTimeout(presentTail);
    if (now - lastPresent < 120) { presentTail = setTimeout(() => { if (nb) presentNow(); }, 125); return; }
    lastPresent = now;
  }
  presentNow();
}
function presentNow() {
  lastPresent = performance.now();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(base, 0, 0);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  if (draft?.animating) paintDraft();
  for (const it of page().items) if (it.prog !== undefined || it.moving) drawItem(ctx, it);
  if (live) drawItem(ctx, live);
}
let presentQueued = false;
function requestPresent() {
  if (presentQueued) return;
  presentQueued = true;
  requestAnimationFrame(() => { presentQueued = false; if (nb) present(); });
}

function resize() {
  if (!nb) return;
  const stage = $("#stage");
  // 电脑：沿用按可用宽度缩放；平板/手机：宽高同时约束，竖屏时整页纸面自适应满屏
  // 电脑、平板、手机都按可用宽高同时约束：整页纸都在屏幕内（M2 一张纸），需要细看时再用缩放
  const fitH = (stage.clientHeight - 32) / H;
  scale = Math.max(0.2, Math.min((stage.clientWidth - 32) / W, fitH, 1.1));   // clientWidth/Height 已扣除常驻的滚动条
  dpr = window.devicePixelRatio || 1;
  canvas.style.width = W * scale + "px"; canvas.style.height = H * scale + "px";
  canvas.width = base.width = Math.round(W * scale * dpr);
  canvas.height = base.height = Math.round(H * scale * dpr);
  renderBase();
  zoom = clampZoom(zoom);
  if (zoom === 1) panX = panY = 0; else clampPan();
  applyZoom();
  requestAnimationFrame(syncToolbarOverflow);   // 纸面尺寸定了，工具栏有没有溢出也定了（翻开笔记本、转屏、改窗口大小都会走到这里）
}

// ---------------- 工具栏溢出提示（front1-20 / walk-13）----------------
// 平板的竖条（上下可滚）与手机的底条（左右可滚）都藏着滚动条：还有按钮没露出来时，末端贴一枚箭头提示（.tb-edge，样式在 style.css），
// 滚到头就收起。电脑端工具栏自动换行、不溢出，提示整个不显示。滚动、窗口尺寸变化（见 resize）、工具栏里按钮的显隐都会重算
const toolbar = $("#toolbar");
function syncToolbarOverflow() {
  const vertical = getComputedStyle(toolbar).flexDirection.startsWith("column");
  const more = vertical ? toolbar.scrollTop + toolbar.clientHeight < toolbar.scrollHeight - 1 : toolbar.scrollLeft + toolbar.clientWidth < toolbar.scrollWidth - 1;
  toolbar.toggleAttribute("data-more-end", more);
}
toolbar.addEventListener("scroll", syncToolbarOverflow, { passive: true });
new MutationObserver(syncToolbarOverflow).observe(toolbar, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });

// ---------------- 三端（data-device） ----------------
const deviceOf = () => { const w = window.innerWidth; return w <= 768 ? "phone" : w < 1280 ? "tablet" : "desktop"; };
function applyDevice() {
  const d = deviceOf();
  const changed = d !== device;
  device = d;
  document.documentElement.dataset.device = device;
  document.body.dataset.device = device;
  if (device === "desktop" && sideOpen) setSide(false);
  syncStageNotice();   // 电脑 ↔ 平板 / 手机之间切换：提示条只在没有常驻状态栏时出现
  syncTurnBar();
  if (changed && nb) { zoom = clampZoom(zoom); if (zoom === 1) { panX = panY = 0; } }
}
let resizeTimer = 0;
window.addEventListener("resize", () => {
  applyDevice();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (nb) resize(); }, 80);   // 旋转 / 地址栏收起等连续 resize 时合并重算
});

// 侧栏抽屉（平板从右侧滑出，手机从底部上滑；电脑端侧栏常驻，按钮隐藏）
function setSide(open) {
  sideOpen = !paperSession && Boolean(open) && device !== "desktop";
  $("#side").classList.toggle("open", sideOpen);
  $("#sideMask").classList.toggle("hidden", !sideOpen);
  $("#btnSide").setAttribute("aria-expanded", String(sideOpen));
  document.body.classList.toggle("side-open", sideOpen);
  syncStageNotice();   // 抽屉开 / 关，主画面提示条跟着让位或回来（front1-04）
}
$("#btnSide").onclick = () => setSide(!sideOpen);
$("#btnSideClose").onclick = () => setSide(false);
$("#sideMask").onclick = () => setSide(false);
$("#btnHand").onclick = () => {
  const lefty = document.body.classList.toggle("lefty");
  try { localStorage.setItem("dyna.leftHand", lefty ? "1" : "0"); } catch {}
};
if (localStorage.getItem("dyna.leftHand") === "1") document.body.classList.add("lefty");
// 右缘左滑呼出抽屉 / 抽屉上右滑或下滑收起（只在抽屉模式下、且不从画布上起手）
let edgeSwipe = null, sideSwipe = null;
$("#notebook").addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "touch" || device === "desktop" || sideOpen || e.target === canvas) return;
  if (e.clientX >= window.innerWidth - 44) edgeSwipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
}, true);
$("#notebook").addEventListener("pointermove", (e) => {
  if (!edgeSwipe || e.pointerId !== edgeSwipe.id) return;
  const dx = e.clientX - edgeSwipe.x, dy = e.clientY - edgeSwipe.y;
  if (dx < -48 && Math.abs(dx) > Math.abs(dy) * 1.5) { edgeSwipe = null; setSide(true); }
  else if (Math.abs(dy) > 48) edgeSwipe = null;
}, true);
for (const t of ["pointerup", "pointercancel"]) $("#notebook").addEventListener(t, (e) => { if (edgeSwipe?.id === e.pointerId) edgeSwipe = null; }, true);
$("#side").addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "touch" || device === "desktop") return;
  if (e.target.closest("button,a,input,textarea,select,label,summary")) { sideSwipe = null; return; }
  sideSwipe = { id: e.pointerId, x: e.clientX, y: e.clientY };
});
$("#side").addEventListener("pointermove", (e) => {
  if (!sideSwipe || e.pointerId !== sideSwipe.id) return;
  const dx = e.clientX - sideSwipe.x, dy = e.clientY - sideSwipe.y;
  if ((dx > 56 && Math.abs(dx) > Math.abs(dy)) || (device === "phone" && dy > 70 && Math.abs(dy) > Math.abs(dx))) { sideSwipe = null; setSide(false); }
});
for (const t of ["pointerup", "pointercancel"]) $("#side").addEventListener(t, () => { sideSwipe = null; });

// ---------------- 画布缩放 / 平移 ----------------
const clampZoom = (z) => Math.max(1, Math.min(3, z));
function applyZoom() {
  canvas.style.transform = zoom === 1 ? "" : `translate(${panX}px, ${panY}px) scale(${zoom})`;
  document.body.classList.toggle("zoomed", zoom !== 1);
  $("#btnZoomReset").textContent = Math.round(zoom * 100) + "%";
}
function clampPan() {
  const stage = $("#stage").getBoundingClientRect(), r = canvas.getBoundingClientRect();
  const oL = r.left - panX, oT = r.top - panY;     // 未变换时的布局位置（transform-origin: 0 0）
  const w = W * scale * zoom, h = H * scale * zoom, keep = 72;   // 纸面至少留 72px 在可视区里
  panX = Math.min(stage.right - keep - oL, Math.max(stage.left + keep - oL - w, panX));
  panY = Math.min(stage.bottom - keep - oT, Math.max(stage.top + keep - oT - h, panY));
}
function setZoom(z, cx, cy) {
  if (!nb) return;
  z = clampZoom(z);
  const r = canvas.getBoundingClientRect(), oL = r.left - panX, oT = r.top - panY;
  if (z <= 1.001) { zoom = 1; panX = panY = 0; }
  else {
    const ax = (cx - oL - panX) / zoom, ay = (cy - oT - panY) / zoom;   // 屏幕锚点下的纸面位置（缩放前）
    zoom = z; panX = cx - oL - ax * z; panY = cy - oT - ay * z;
    clampPan();
  }
  applyZoom();
}
function resetZoom() { zoom = 1; panX = panY = 0; applyZoom(); }
const zoomMid = () => { const r = $("#stage").getBoundingClientRect(); return [r.left + r.width / 2, r.top + Math.min(r.height / 2, window.innerHeight / 2)]; };
$("#btnZoomIn").onclick = () => { const [x, y] = zoomMid(); setZoom(zoom * 1.25, x, y); };
$("#btnZoomOut").onclick = () => { const [x, y] = zoomMid(); setZoom(zoom / 1.25, x, y); };
$("#btnZoomReset").onclick = resetZoom;
// 双击画布复位缩放只认鼠标（front1-05）：放大后用笔 / 手指写两个挨得近的点（两点水、冒号、省略号）会被浏览器判成双击，缩放就跳回 100%、平移也没了
canvas.addEventListener("dblclick", (e) => {
  if ((e.pointerType || activeType) !== "mouse") return;
  if (nb && zoom !== 1) { e.preventDefault(); resetZoom(); }
});
canvas.addEventListener("wheel", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !nb) return;
  e.preventDefault();
  setZoom(zoom * (e.deltaY < 0 ? 1.12 : 0.89), e.clientX, e.clientY);
}, { passive: false });

// ---------------- 撤销 / 重做（按操作记录，不会误撤 AI 的回应） ----------------
function hist() {
  if (!history.has(nb.pageIndex)) history.set(nb.pageIndex, { undo: [], redo: [] });
  return history.get(nb.pageIndex);
}
function applyChange(ch, reverse) {
  if (roaming()) clearRoam();
  const rm = reverse ? ch.added : ch.removed, add = reverse ? ch.removed : ch.added;
  const ids = new Set(rm.map((i) => i.id));
  page().items = page().items.filter((i) => !ids.has(i.id)).concat(add);
}
function commitChange(removed, added) {
  const ch = { removed, added };
  applyChange(ch, false);
  const h = hist(); h.undo.push(ch); h.redo = [];
  afterChange();
}
function undo() { const h = hist(), ch = h.undo.pop(); if (!ch) return; applyChange(ch, true); h.redo.push(ch); afterChange(); ix("revision", { action: "undo" }); }
function redo() { const h = hist(), ch = h.redo.pop(); if (!ch) return; applyChange(ch, false); h.undo.push(ch); afterChange(); ix("revision", { action: "redo" }); }
function afterChange() { changeSeq++; renderBase(); updateGhostBar(); scheduleSave(); syncTurnBar(); }   // 学习者的改动：先记一笔「有没存的内容」，离开前的兜底保存据此判断

// ---------------- 输入 ----------------
function toLogical(e) {
  const r = canvas.getBoundingClientRect();
  const p = e.pointerType === "pen" ? e.pressure : 0.5;
  return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H, p || 0.5];
}

// 触控：单指写字；两指落下立刻丢弃未完成的笔画（不提交），进入捏合缩放 + 双指平移；
// 见过笔（penSeen）后单指不再写字（防手掌误触），但双指捏合照常可用（front1-06）；
// 手写笔正在用 / 刚用过的这一小段时间里（lastPenAt），落在纸上的手指一概当作手掌：不写、也不进捏合——
// 握笔写字时手掌跟着落屏，不能因此打断笔画、把画面缩放跳走。pinch / zoom=1 时行为与原来完全一致。
const touches = new Map();
let pinch = null, blockTouch = false;
function cancelStroke() {
  clearTimeout(idleTimer);
  if (live) { live = null; requestPresent(); }                       // 未完成的笔画直接丢弃
  if (erasing) { page().items.push(...erasing); erasing = null; renderBase(); }   // 橡皮擦到一半：放回原处
  activePointer = null;   // 指针捕获留给仍在屏幕上的手指，抬起时在 onPointerUp 里按触摸记录忽略
  document.body.classList.remove("pen-down");
}
function pinchStart() {
  cancelStroke();
  const [a, b] = [...touches.values()];
  const r = canvas.getBoundingClientRect(), oL = r.left - panX, oT = r.top - panY;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  pinch = { d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), z0: zoom, oL, oT,
    ax: (mx - oL - panX) / zoom, ay: (my - oT - panY) / zoom };     // 初始中点下的纸面位置跟着两指中点走
}
function pinchMove() {
  const [a, b] = [...touches.values()];
  if (!a || !b) return;
  const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const z = clampZoom(pinch.z0 * d / pinch.d0);
  if (z <= 1.001) { zoom = 1; panX = panY = 0; }
  else { zoom = z; panX = mx - pinch.oL - pinch.ax * z; panY = my - pinch.oT - pinch.ay * z; clampPan(); }
  applyZoom();
}

canvas.addEventListener("pointerdown", (e) => {
  if (paperSession && !paperSession.canWrite()) return;
  if (e.pointerType === "touch") {
    if (performance.now() - lastPenAt < PEN_GUARD_MS) return;   // 笔正在用 / 刚用过：手掌一概不认
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      for (const id of touches.keys()) { try { canvas.setPointerCapture(id); } catch {} }
      pinchStart();
      return;
    }
    if (pinch || blockTouch || penSeen) return;   // penSeen：单指不写（防误触）；第二根手指落下时上面已经进入捏合
  }
  if (pinch) return;
  if (e.pointerType === "pen") {
    lastPenAt = performance.now();
    penSeen = true;
    // 手掌先于笔落屏（每次打开页面后的第一笔最容易这样）：手掌被当成了正在写的一笔，笔反而写不进。取消那一笔，由笔接管（front1-07）
    if (activePointer !== null && activeType === "touch") cancelStroke();
    // 已经搭在纸上的手指从此不算数：它留在触摸记录里的话，笔一拿开、手掌再多出一个接触点就会被当成双指捏合，画面跳走。
    // 捏合只认笔拿开之后新落下的两根手指（front1-06）
    touches.clear();
  }
  if (activePointer !== null) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  activePointer = e.pointerId;
  activeType = e.pointerType;
  canvas.setPointerCapture(e.pointerId);
  if (roaming()) clearRoam();
  clearTimeout(idleTimer);
  const pt = toLogical(e);
  document.body.classList.add("pen-down");
  paperSession?.start();
  if (!paperSession && (tool === "eraser" || e.buttons === 32)) { erasing = []; eraseAt(pt); return; }
  live = { id: uid(), t: "stroke", who: "user", pts: [pt], w: tool === "lasso" ? 3 : 3.2, kind: tool === "lasso" ? "lasso" : "ink", created: Date.now() };
  requestPresent();
});

canvas.addEventListener("pointermove", (e) => {
  if (e.pointerType === "pen") lastPenAt = performance.now();   // 悬停也算：笔还在纸面上方，手指仍当手掌
  if (e.pointerType === "touch" && touches.has(e.pointerId)) {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch) { pinchMove(); return; }
    if (blockTouch) return;
  }
  if (pinch) return;
  if (e.pointerId !== activePointer) return;
  if (!live && !erasing) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of evs.length ? evs : [e]) {
    const pt = toLogical(ev);
    if (erasing) { eraseAt(pt); continue; }
    const last = live.pts[live.pts.length - 1];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 1.2) live.pts.push(pt);
  }
  requestPresent();
});

function onPointerUp(e) {
  if (e.pointerType === "pen") lastPenAt = performance.now();
  if (e.pointerType === "touch" && touches.has(e.pointerId)) {
    touches.delete(e.pointerId);
    if (pinch) { pinch = null; blockTouch = touches.size > 0; return; }   // 捏合结束：剩下那根手指不再续画
    if (blockTouch) { if (!touches.size) blockTouch = false; return; }
  }
  endStroke(e);
}
function endStroke(e) {
  if (e?.pointerId != null && e.pointerId !== activePointer) return;
  activePointer = null;
  document.body.classList.remove("pen-down");
  if (erasing) {
    if (erasing.length) {
      const removed = erasing; erasing = null;
      const h = hist(); h.undo.push({ removed, added: [] }); h.redo = [];
      updateGhostBar(); changeSeq++; scheduleSave(); sendSave();
      ix("revision", { action: "erase", strokes: removed.length });
    }
    erasing = null; return;
  }
  if (!live) return;
  const s = live; live = null;
  if (paperSession) { paperSession.add(s, { pointerType: activeType }); return; }
  if (s.kind === "lasso") {
    const b = bboxOf(s);
    if (b[2] < 20 || b[3] < 20) { requestPresent(); return; }
    if (!roaming()) { commitChange([], [s]); sendSave(); }
    else requestPresent();
    pendingLasso = b.map(Math.round);
    setTool("pen");
    ix("lasso");
    syncTurnBar();
    armIdle(roaming() ? 250 : 1200);
    return;
  }
  // 抬笔就存，不等 800ms 防抖（front1-03）：只发内容、不重画缩略图，所以很便宜；缩略图照旧由防抖的那一次刷新。
  // 这样抬笔后马上刷新 / 关页也不会丢这一笔，离开前的兜底保存只是第二道保险
  commitChange([], [s]);
  ix("ink_burst", { strokes: 1, pointerType: activeType });
  sendSave();
  armIdle(roaming() ? 1050 : IDLE_MS);
}
canvas.addEventListener("pointerup", onPointerUp);
canvas.addEventListener("pointercancel", onPointerUp);
canvas.addEventListener("lostpointercapture", onPointerUp);   // 松手事件丢了也能收笔
window.addEventListener("blur", endStroke);

function eraseAt([x, y]) {
  const r = 16 / Math.max(scale * zoom, 0.5);
  const hit = page().items.filter((it) => {
    if (it.prog !== undefined || it.t === "hold") return false;
    if (it.t === "text") { const [bx, by, bw, bh] = bboxOf(it); return x >= bx && x <= bx + bw && y >= by && y <= by + bh; }
    return it.pts.some((p) => Math.abs(p[0] - x) < r && Math.abs(p[1] - y) < r);
  });
  if (!hit.length) return;
  const ids = new Set(hit.map((i) => i.id));
  page().items = page().items.filter((i) => !ids.has(i.id));
  erasing.push(...hit);
  renderBase();
}

function setTool(t) {
  tool = t;
  document.querySelectorAll(".tool").forEach((b) => b.classList.toggle("active", b.dataset.tool === t));
  canvas.style.cursor = t === "eraser" ? "cell" : "crosshair";
}
document.querySelectorAll(".tool").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
$("#btnUndo").onclick = undo;
$("#btnRedo").onclick = redo;

document.addEventListener("keydown", (e) => {
  if (!nb || $("#notebook").classList.contains("hidden")) return;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || document.querySelector("dialog[open]")) return;
  if (paperSession) {
    if ((e.ctrlKey || e.metaKey) && ['z','y'].includes(e.key.toLowerCase())) {
      e.preventDefault(); paperSession.undo(e.shiftKey || e.key.toLowerCase()==='y');
    }
    if (e.key==='Escape') paperSession.stop();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
  else if (e.key === "p") setTool("pen");
  else if (e.key === "e") setTool("eraser");
  else if (e.key === "l") setTool("lasso");
  else if (e.key === " ") { e.preventDefault(); askNow(); }
});

// ---------------- 自动回应 ----------------
function hasNewUserInk() {
  if (roaming()) return page().items.some(i => i.who === "user" && i.created > (page().seenAt || 0));
  return nb.pages.some((p) => p.items.some((it) => it.who === "user" && it.created > (nb.lastSeenAt || 0)));
}
function armIdle(ms) {
  clearTimeout(idleTimer);
  if (paperSession) return;
  if (!$("#autoReply").checked && !pendingLasso) return;
  idleTimer = setTimeout(() => {
    if (live) return;
    if (busy) return armIdle(1500);
    if (pendingLasso) aiTurn("lasso");
    else if (hasNewUserInk()) aiTurn("idle");
  }, ms);
}
// AI 还在写时点「问笔记本」/ 按空格：和「合上笔记本」一样给一句提示，不再悄悄丢掉（front1-19）
const askNow = () => { if (busy) return toast(t("busyWait")); aiTurn("ask"); };
$("#btnAsk").onclick = askNow;
$("#btnStop").onclick = () => { turnUserStopped = true; turnAbort?.abort(); };
$("#btnReplay").onclick = () => { if (!busy) return; switchToReplayRequested = true; turnAbort?.abort(); };
$("#btnReplayExit").onclick = () => {
  if (!nb) return;
  nb.replay = false; hideReplayWarn(); nb.lastSeenAt = Date.now(); scheduleSave();
  setStatus(cfg.mock ? t("stMock") : cfg.hasKey ? t("stReady") : t("stNoKey"));   // 演示模式 / 没填 Key 都是说明，不是出错：不用出错色（front1-25）
};

// ---------------- 给 AI 看的东西 ----------------
function snapshot(lasso) {
  const S = 0.6, c = document.createElement("canvas");
  c.width = W * S; c.height = H * S;
  const g = c.getContext("2d");
  g.scale(S, S);
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
  g.strokeStyle = "#dde4ee"; g.lineWidth = 1.5;
  g.fillStyle = "#8fa0b8"; g.font = "20px sans-serif";
  for (let x = 0; x <= W; x += 100) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); if (x) g.fillText(x, x + 3, 18); }
  for (let y = 0; y <= H; y += 100) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); if (y) g.fillText(y, 3, y - 4); }
  for (const it of page().items) drawItem(g, { ...it, prog: undefined }, true);
  if (lasso) { g.strokeStyle = SNAP.lasso; g.setLineDash([10, 8]); g.lineWidth = 3; g.strokeRect(...lasso); }
  return c.toDataURL("image/jpeg", 0.85);
}

// 两个矩形 [x,y,w,h] 是否重叠（带间距 m）
function overlaps(a, b, m = 0) {
  return a[0] < b[0] + b[2] + m && b[0] < a[0] + a[2] + m && a[1] < b[1] + b[3] + m && b[1] < a[1] + a[3] + m;
}

// 把学习者的笔画按位置聚成"一团一团"（相互靠近的算同一个东西）
function clusterStrokes(strokes, gap = 40) {
  const groups = strokes.map((s) => ({ box: bboxOf(s), items: [s] }));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      if (overlaps(groups[i].box, groups[j].box, gap)) {
        groups[i] = { box: unionBox([groups[i].box, groups[j].box]), items: groups[i].items.concat(groups[j].items) };
        groups.splice(j, 1); merged = true; break outer;
      }
    }
  }
  return groups;
}

// 给模型的页面元素清单：AI 画的每个"对象"一行（带标签），学习者的笔迹按团列出
function describeElements() {
  const items = page().items;
  const L = MSG[nb.lang === "en" ? "en" : "zh"];
  if (!items.length) return L.blank;
  const out = [];
  const box = (b) => JSON.stringify(b.map(Math.round));
  // AI 的对象（同一个指令画出的笔画共享 oid）
  const objs = new Map();
  for (const it of items) {
    if (it.who !== "ai") continue;
    const k = it.oid || (it.t === "text" || it.t === "hold" ? it.id : "legacy-drawing");
    if (!objs.has(k)) objs.set(k, []);
    objs.get(k).push(it);
  }
  for (const group of [...objs.values()].slice(-30)) {
    const first = group[0], b = unionBox(group.map(bboxOf));
    const tag = first.ghost ? L.ghostTag : "";
    if (first.t === "hold") out.push(`- ${L.holdTag}「${first.label}」${L.at} ${box(unionBox(group.map(bboxOf)))}`);
    else if (first.t === "text") out.push(`- ${tag}${L.yourText}「${first.text.replace(/\n/g, " ").slice(0, 40)}」${L.at} ${box(b)}`);
    else out.push(`- ${tag}${L.yourDrawing}${first.label ? `「${first.label}」` : ""}${first.name ? ` id=${first.name} center=[${Math.round(b[0] + b[2] / 2)},${Math.round(b[1] + b[3] / 2)}]` : ""} ${L.at} ${box(b)}`);
  }
  const seen = nb.lastSeenAt || 0;
  const ink = items.filter((i) => i.who === "user" && i.kind === "ink");
  const pg = page();
  for (const g of clusterStrokes(ink).slice(-30)) {
    const isNew = g.items.some((s) => s.created > seen);
    out.push(`- ${isNew ? L.newInk : L.oldInk}（${g.items.length} ${L.strokes}）${L.at} ${box(g.box)}`);
    // 笔画少的一团多半是画的图：逐笔列出，并给每笔一个 id（u1、u2…），箭头可以直接指向它
    // 空线 / 下划线（扁平的一笔）无论在哪一团里都单独列出：学习者留的空位，要把答案写在它上面
    const isFlat = (st) => { const b = bboxOf(st); return b[3] < 16 && b[2] > 50; };
    if (g.items.length > 8) for (const st of g.items.filter(isFlat)) {
      if (!st.uref) st.uref = "u" + (pg.inkSeq = (pg.inkSeq || 0) + 1);
      out.push(`  · id=${st.uref} ${L.blankLine} ${L.at} ${box(bboxOf(st))}`);
    }
    if (g.items.length <= 8) for (const st of g.items) {
      if (!st.uref) st.uref = "u" + (pg.inkSeq = (pg.inkSeq || 0) + 1);
      const b = bboxOf(st), p0 = st.pts[0], p1 = st.pts[st.pts.length - 1];
      const closed = Math.hypot(p0[0] - p1[0], p0[1] - p1[1]) < 0.3 * Math.hypot(b[2], b[3]) && b[2] > 20 && b[3] > 20;
      out.push(`  · id=${st.uref} ${closed ? L.loop : isFlat(st) ? L.blankLine : L.line} center=[${Math.round(b[0] + b[2] / 2)},${Math.round(b[1] + b[3] / 2)}] ${L.at} ${box(b)}`);
    }
  }
  const all = unionBox(items.map(bboxOf));
  if (all) out.push(L.lowest(Math.round(all[1] + all[3])));
  return out.join("\n");
}

// 给一块 [x,y,w,h] 找不和已有内容重叠的位置（先同一列上下找，再试别的列）
function findSpot(box, pg, skip) {
  const obstacles = pg.items.filter((i) => i !== skip && i.kind !== "lasso").map(bboxOf);
  const [x0, y0, w, h] = box;
  const ok = (x, y) => y >= 20 && y + h <= H - 20 && x >= 20 && x + w <= W - 20 && !obstacles.some((o) => overlaps([x, y, w, h], o, 14));
  if (ok(x0, y0)) return [x0, y0];
  for (let d = 16; d <= H; d += 16) { if (ok(x0, y0 + d)) return [x0, y0 + d]; if (ok(x0, y0 - d)) return [x0, y0 - d]; }
  for (const x of [60, W - 60 - w, (W - w) / 2]) for (let y = 80; y <= H - h; y += 16) if (ok(x, y)) return [x, y];
  return null;
}

// 写字前找空位：和页面上已有内容（含学习者笔迹）重叠就挪到最近的空白处
function placeText(it, pg) {
  // 小字号的标注（≤28）可以贴着本回合自己画的图写；正文仍然要避开所有线条；别的文字、学习者笔迹、之前的内容都要避开
  // 扁平的笔画（下划线、留空的横线）也不算：字就是要写在线上的，比如帮学习者补完公式的空位
  const flat = (i) => i.t === "stroke" && bboxOf(i)[3] < 14 && bboxOf(i)[2] > 40;
  const own = (i) => it.size <= 28 && i.who === "ai" && i.t === "stroke" && i.turn === it.turn;
  const obstacles = pg.items.filter((i) => i.id !== it.id && i.kind !== "lasso" && !flat(i) && !own(i)).map(bboxOf);
  // 标注可以贴着本回合的图，但不能压在线条上：按实际笔画的点判断，而不是外框
  const ownPts = pg.items.filter((i) => i.id !== it.id && own(i)).flatMap((i) => i.pts);
  const fits = () => {
    const b = bboxOf(it), m = 4;
    return b[1] >= 20 && b[1] + b[3] <= H - 20 && b[0] + b[2] <= W - 20 && !obstacles.some((o) => overlaps(b, o, 12)) &&
      !ownPts.some(([x, y]) => x > b[0] - m && x < b[0] + b[2] + m && y > b[1] - m && y < b[1] + b[3] + m);
  };
  if (fits()) return;
  const x0 = it.x, y0 = it.y, w0 = it.w;
  const tries = [];
  // 先在同一列找：优先往下（保持阅读顺序），往上的代价算 3 倍
  const col = [];
  for (let d = 16; d <= H; d += 16) col.push([d, [x0, y0 + d]], [d * 3, [x0, y0 - d]]);
  col.sort((p, q) => p[0] - q[0]).forEach(([, t]) => tries.push(t));
  for (let y = 80; y <= H; y += 16) tries.push([60, y]);                        // 再试左边距那一列
  for (const [x, y] of tries) {
    if (y < 20 || y > H - 40) continue;
    it.x = x; it.y = y; it.w = Math.max(it.size * 2, Math.min(w0, W - x - 30));
    if (fits()) return;
  }
  it.x = x0; it.y = y0; it.w = w0;   // 整页都满了：保持原位
}

// 发给模型的固定说明文字（随笔记本语言）
const MSG = {
  zh: {
    blank: "（空白页）", at: "范围", yourText: "你写的文字", yourDrawing: "你画的图形", ghostTag: "[建议墨迹] ",
    newInk: "学习者新写画的笔迹（截图中红色）", oldInk: "学习者之前的笔迹", strokes: "笔", loop: "封闭图形", line: "线条", blankLine: "空线/下划线（可能是留给答案的空位）",
    lowest: (y) => `- 已占用内容最低到 y≈${y}，其下方为空白`,
    suggested: "（给出建议墨迹）", drew: (s) => `（画了一幅图：${s}）`, holdTag: "正在画的插图（还没画完，位置已占用）", accepted: "学习者接受了建议墨迹", moved: (s) => `（让「${s}」动了起来，路上留下了残影）`, dismissed: "学习者忽略了建议墨迹",
  },
  en: {
    blank: "(blank page)", at: "box", yourText: "Your text", yourDrawing: "Your drawing", ghostTag: "[suggestion] ",
    newInk: "Learner's NEW ink (red in the screenshot)", oldInk: "Learner's earlier ink", strokes: "strokes", loop: "closed shape", line: "line", blankLine: "blank line / underline (maybe a gap left for the answer)",
    lowest: (y) => `- Content reaches down to y≈${y}; everything below is blank`,
    suggested: "(offered suggestion ink) ", drew: (s) => `(drew a picture: ${s})`, holdTag: "Illustration being drawn (not finished; space reserved)", accepted: "Learner accepted the suggestion ink", moved: (s) => `(animated "${s}", leaving a faint trail)`, dismissed: "Learner dismissed the suggestion ink",
  },
};
const M = () => MSG[nb?.lang === "en" ? "en" : "zh"];

// ---------------- 流式读取 ----------------
// 读 SSE 流，把 delta 拼成一行一行交给 onLine
async function readLines(res, onLine) {
  if (!res.ok || !res.body) {
    // 404、而且服务端说的是「笔记本不存在」：说清楚是这本本子不在了，而不是「连不上 Dynabook」（walk-04）
    const err = res.status === 404 ? (await res.json().catch(() => ({})))?.error || "" : "";
    throw userError(/笔记本不存在|notebook not found|noNotebook/i.test(err) ? t("errNoNotebook") : t("stNoServer", res.status));
  }
  const reader = res.body.getReader(), dec = new TextDecoder();
  let sse = "", buf = "", failed = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    sse += dec.decode(value, { stream: true });
    let k;
    while ((k = sse.indexOf("\n\n")) >= 0) {
      const block = sse.slice(0, k); sse = sse.slice(k + 2);
      const ev = /^event: (.*)$/m.exec(block)?.[1];
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] || "{}");
      if (ev === "delta") {
        buf += data.t;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
      } else if (ev === "error") failed = data.message;
    }
  }
  onLine(buf);
  return failed;
}
// ---------------- 回合输出的解析（learn-09）----------------
// 约定是模型一行一个动作（JSON Lines）。但配了弱一点的自定义接口时，它会把动作流包起来：整段是一个数组（单行或多行）、
// 每个对象结尾带逗号、外面包一层 {"ops":[…]}、一个动作拆成多行缩进。以前只认「以 { 开头、单独一行能解析」的行，
// 遇到这些形态整轮一个动作都取不出来，界面却照常「轮到你了」。这里按「取出一层完整的 {…} / […]」来读：
// 能安全容错的就容错，某一行坏了只跳过它，后面的照常。协议不变，每个动作画出来是什么也不变。
// 去掉 ] / } 前面的尾逗号（字符串里的逗号不动）
function stripTrailingCommas(s) {
  let out = "", str = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (str) { out += c; if (c === "\\" && i + 1 < s.length) out += s[++i]; else if (c === '"') str = false; continue; }
    if (c === '"') { str = true; out += c; continue; }
    if (c === ",") { let j = i + 1; while (j < s.length && /\s/.test(s[j])) j++; if (s[j] === "}" || s[j] === "]") continue; }
    out += c;
  }
  return out;
}
const isOpObject = (x) => Boolean(x) && typeof x === "object" && !Array.isArray(x);
// 一段完整的 JSON 文本 → 里面的动作：数组取元素；包着一层对象（没有 op）时取其中第一个数组字段；解析不了返回 null
function opsFromJson(text) {
  let v;
  try { v = JSON.parse(stripTrailingCommas(text)); } catch { return null; }
  if (Array.isArray(v)) return v.filter(isOpObject);
  if (!isOpObject(v)) return [];
  if (typeof v.op === "string") return [v];
  const arr = Object.values(v).find((x) => Array.isArray(x));
  return arr ? arr.filter(isOpObject) : [];
}
// 整段解析不了时：把里面一个个闭合的 {…} 挑出来各自解析（外层坏掉、对象之间少逗号、末尾截断，都不影响里面的动作）
function salvageOps(text) {
  const out = [];
  let depth = 0, str = false, esc = false, start = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (str) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') { str = true; continue; }
    if (c === "{" || c === "[") { if (c === "{" && depth === 0) start = i; depth++; continue; }
    if (c !== "}" && c !== "]") continue;
    depth = Math.max(0, depth - 1);
    if (c === "}" && depth === 0 && start >= 0) { const got = opsFromJson(text.slice(start, i + 1)); if (got && got.length) out.push(...got); start = -1; }
  }
  return out;
}
// 单行 → 一个动作（容尾逗号）；不是动作返回 null。插画师的流和调试接口也用它
const parseOp = (line) => {
  const s = line.trim().replace(/^```(json)?/, "").trim();
  if (!s.startsWith("{")) return null;
  const ops = opsFromJson(s);
  return ops && ops.length === 1 ? ops[0] : null;
};
// 像不像 JSON 的开头：{ 后面紧跟 " 或 }；[ 后面紧跟 { [ " ]（或者这一行到此为止，下一行再继续）——
// 说明文字里的括号（「集合 {1,2,3}」）不会被当成一帧。只剩括号和逗号的残片（收尾的 ] 、尾逗号）不算内容，不报警
const looksJson = (s) => /^{\s*(?:"|}|$)/.test(s) || /^\[\s*(?:[{\["\]]|$)/.test(s);
const bare = (s) => !s || /^[{[\]},\s]*$/.test(s);
// 流式解析器：喂一行、吐出这一行里已经完整的动作（readLines 一行一行给，动作一到就能画，不用等整轮说完）。
// 一「帧」= 顶层的完整 JSON：一个对象 {…}，或一个数组 […]。数组这一帧里每闭合一个 {…} 就立刻切出来（多行数组也能边收边画）；
// 对象这一帧等它闭合再解析（包着一层 {"ops":[…]} 的取里面的动作数组）。
// 某一行坏在字符串中间（JSON 的字符串不能跨行）：这一帧直接丢弃，下一行重新开始，后面的动作照常。
function opStream() {
  let buf = "", pos = 0, depth = 0, str = false, esc = false;
  const reset = () => { buf = ""; pos = 0; depth = 0; str = false; esc = false; };
  const warn = (text) => console.warn("无法解析的行", String(text).slice(0, 200));
  const take = (text, ops) => { if (bare(text)) return; const got = opsFromJson(text); const list = got && got.length ? got : salvageOps(text); if (list.length) ops.push(...list); else warn(text); };
  const drain = () => {
    const ops = [];
    for (;;) {
      let closed = false, rest = "", obj = -1;
      for (let i = pos; i < buf.length; i++) {
        const c = buf[i];
        if (str) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') str = false; continue; }
        if (c === '"') { str = true; continue; }
        if (c === "{" || c === "[") { if (c === "{" && depth === 1 && buf[0] === "[") obj = i; depth++; continue; }
        if (c !== "}" && c !== "]") continue;
        depth--;
        if (c === "}" && depth === 1 && obj >= 0) {            // 数组里的一个动作闭合了：切出来，接着读这一帧余下的部分
          take(buf.slice(obj, i + 1), ops);
          buf = "[" + buf.slice(i + 1); pos = 0; i = 0; obj = -1;
          continue;
        }
        if (depth === 0) { closed = true; rest = buf.slice(i + 1); break; }
      }
      if (!closed) {
        if (str) { warn(buf); reset(); }                       // 一行读完还在字符串里：这一帧坏了，丢弃
        else if (buf.length > 200000) { warn(buf.slice(0, 200)); reset(); }
        else pos = buf.length;
        return ops;
      }
      take(buf.slice(0, buf.length - rest.length), ops);       // 整帧闭合
      reset();
      rest = rest.trim();                                       // 同一行里还跟着下一帧的话接着读
      const b = rest.search(/[{[]/);
      if (b < 0) { if (!bare(rest)) warn(rest); return ops; }
      if (!looksJson(rest.slice(b))) { warn(rest); return ops; }
      buf = rest.slice(b); pos = 0;
    }
  };
  const push = (line) => {
    if (buf) {
      // 开着的是一帧对象、而这一行自己就是一个完整的动作，并且开着的那一帧已经不像 JSON 了（坏在一个值中间，比如被截断的
      // `…"text":坏了的一行`）：那一帧坏了，丢掉它，从这一行重新开始。不然它会把这一轮后面的动作全都吞掉。
      // 正常的多行缩进不会出现这种组合：续行都以 "键" 开头，上一行结尾总是 { [ , : " 或数字
      const s = line.trim();
      if (buf[0] === "{" && s.startsWith("{") && !str && !/[{[,:\"\d]\s*$/.test(buf) && parseOp(s)) { warn(buf); reset(); return push(line); }
      buf += "\n" + line;
    } else {
      const s = line.trim().replace(/^```(json)?/, "").trim();
      const b = s.search(/[{[]/);
      if (b < 0) { if (!bare(s)) warn(line); return []; }    // 说明文字 / 空行 / 围栏 / 只剩收尾符号
      if (!looksJson(s.slice(b))) { warn(line); return []; }
      buf = s.slice(b);
    }
    return drain();
  };
  return {
    push,
    end() { const ops = buf ? salvageOps(buf) : []; reset(); return ops; },   // 流结束时还开着的帧：里面已经闭合的动作照常取出，其余丢弃
  };
}
// 一整段文本 → 全部动作（调试接口用；流里的用法见 aiTurn）
function parseOps(text) {
  const feed = opStream(), ops = [];
  for (const line of String(text).split("\n")) ops.push(...feed.push(line));
  ops.push(...feed.end());
  return ops;
}

// 插画师：teacher 输出 draw 指令后立刻开始请求（和老师的输出并行），执行到它时边收边画
function startIllustration(op, me) {
  const q = [], wake = [];
  const st = { done: false, error: null };
  const push = (x) => { q.push(x); wake.splice(0).forEach((r) => r()); };
  const w = Math.max(80, Math.min(W - 40, Number(op.w) || 500)), h = Math.max(80, Math.min(H - 40, Number(op.h) || 400));
  const ctl = new AbortController();
  const timer = setTimeout(() => { if (!q.length && !st.got) { st.error = t("drawSlow"); ctl.abort(); } }, 90000);   // 90 秒还没第一笔就放弃
  // 记进「这本笔记本里还在画的插画」：停止 / 离开时要掐掉请求、撤掉纸上的占位框（见 cancelTurn）；
  // stopped 置真后，已经收进来、还没画的那几笔也不再画（只掐请求的话它们还会接着起动画——A1）。
  // 回传一结束也先不摘：插画师回得比画得快，缓冲里还有没画的几笔，这时回书架 / 合上同样要能把它们停掉（画完由 paintIllustration 摘）
  const entry = { turn: me, pg: null, hold: null, stopped: false, painting: false, stop: () => { entry.stopped = true; ctl.abort(); if (entry.pg) entry.pg.items = entry.pg.items.filter((i) => i !== entry.hold); } };
  ills.add(entry);
  const feed = opStream(), got = (o) => { st.got = true; push(o); };   // 插画师的输出同样用容错解析（learn-09）
  fetch("/api/ai/draw", { method: "POST", signal: ctl.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notebookId: nb.id, subject: String(op.subject || op.label || ""), w, h }) })
    .then((res) => readLines(res, (line) => { for (const o of feed.push(line)) got(o); }).then((err) => { for (const o of feed.end()) got(o); return err; }))
    .then((err) => { st.error ||= err; }, (e) => { st.error ||= shown(e); })
    .finally(() => { clearTimeout(timer); st.done = true; if (!entry.painting) ills.delete(entry); wake.splice(0).forEach((r) => r()); });
  return {
    w, h, st, entry,
    async next() {
      for (;;) {
        if (q.length) return q.shift();
        if (st.done) return null;
        await new Promise((r) => wake.push(r));
      }
    },
  };
}

async function paintIllustration(ill, target, hold, x, y, label, me) {
  drawing++;
  if (ill.entry) { ill.entry.painting = true; ills.add(ill.entry); }   // 从现在起到画完，这幅插画都算「还在画」：离开 / 停止时要停得掉（回传早一步结束时它已被摘掉，这里重新记上）
  const oid = uid();
  let k = 1, n = 0;   // 插画师可以声明自己的画框（frame），按比例缩放进盒子
  // 后台插画不受「换了一回合」影响：只看还在这本笔记本里、这一回合不是被「停止」掐的、这幅插画自己没被停掉（回书架 / 合上时连早先回合留下的也一起停，A1）
  const ok = () => !me || (me.here() && !ill.entry?.stopped);
  try {
    for (let sub; (sub = await ill.next()); ) {
      if (!ok()) break;
      if (sub.op === "frame") { k = Math.min(ill.w / (Number(sub.w) || ill.w), ill.h / (Number(sub.h) || ill.h)); continue; }
      if (sub.op !== "path" || !sub.d) continue;
      for (const it of opToItems({ ...sub, width: (Number(sub.width) || 3) * k }, false)) {
        if (!ok()) break;
        const mv = (p) => { p[0] = x + p[0] * k; p[1] = y + p[1] * k; };
        (it.polys || [it.pts]).forEach((poly) => poly.forEach(mv));
        if (it.polys) it.pts = it.polys.flat();
        it.oid = oid; it.label = label;
        await animateItem(it, target, it.w < 1.5 ? 5 : 1.8, ok);
        n++;
      }
    }
  } finally {
    target.items = target.items.filter((i) => i !== hold);
    drawing--;
    if (ill.entry) ills.delete(ill.entry);   // 画完了才从「还在画的插画」里摘掉
    const here = nb && nb.pages.includes(target);   // 还在这本笔记本里
    if (here) renderBase();
    // 已经离开，或者这一回合是被「停止」掐掉的：不再动状态栏、不再存盘（收尾在 cancelTurn / backToShelf 里做过了）
    if (!here || !ok()) return;
    scheduleSave();
    if (ill.st.error || !n) {
      // 演示回放里的插画本来就不去请求模型（回放不读字）：画不出来只记一笔，不拿「插图没画出来」去盖掉回放的说明（walk-10）
      if (nb.replay) console.warn("回放里的插画没有画出来", ill.st.error || "(空)");
      else setStatus(t("drawFailed", ill.st.error || "?"), "err");
    } else if (!busy && !drawing) setStatus(t("stYourTurn"));
  }
}

// ---------------- AI 回合 ----------------
// Render the actual strokes again, without grid lines, compression or nearby answers.
function focusImage(group, [x,y,w,h]) {
  const c = document.createElement("canvas");
  const k = Math.min(2, 1280/(w+56), 900/(h+56));
  const runs = group.length >= 4 && group.every(i => i.t === "stroke")
    ? glyphRuns(group.map(bboxOf)) : [];
  c.width = Math.ceil((w+56)*k);
  c.height = Math.ceil((h+56)*k);
  const g = c.getContext("2d");
  g.fillStyle = "white";
  g.fillRect(0,0,c.width,c.height);
  g.save();
  g.scale(k,k);
  g.translate(28-x,28-y);
  for (const it of group) drawItem(g,{...it, created:0, who:"user", prog:undefined},true);
  g.restore();
  // Downsample long strokes while preserving both pen endpoints.
  const ink = runs.length && group.length <= 160 ? {
    groups: runs.length <= 24 ? runs.map(r => r.indices) : [],
    strokes: group.map(({pts}) => {
      const n = Math.min(200,pts.length);
      return Array.from({length:n}, (_,i) => {
        const [px,py] = pts[Math.round(i*(pts.length-1)/Math.max(1,n-1))];
        return [Math.round(px*12),Math.round(py*12)];
      }).flat();
    })
  } : null;
  return { image:c.toDataURL("image/png"), ink };
}

const roaming = () => nb?.mode === "roam";
let roamRequest, draft;
function clearRoam() {
  roamRequest?.abort();
  const animating = draft?.animating;
  roamRequest = draft = pendingLasso = null;
  clearTimeout(idleTimer);
  updateGhostBar();
  setStatus(t("free"));
  $("#readingForm").classList.add("hidden");
  if (animating) renderBase();
  else present();
}

function finishDraft(keep) {
  if (!draft) return;
  const { items, event } = draft;
  if (!keep) event.decision = "dismissed";
  clearRoam();
  if (!keep) commitChange(items, []);
}

function makeDraft(action, focus, strokes, occupied) {
  const gid = uid();
  if (action.tool === "extend") {
    const pts = extend(strokes.at(-1),action.shape,action.side,occupied);
    if (!pts) return null;
    return [{ ...strokeItem(pts,3.6,true,gid), oid:gid }];
  }
  let items;
  if (action.tool === "write") {
    items = [makeText({ text:action.text.trim(), size:31, x:40, y:40, w:action.text.length>24 ? 560 : 390 }, true, gid)];
  } else {
    const lines = action.tool === "echo" ? echo(strokes, focus, action.transform) : action.lines;
    const span = Math.max(focus[2],focus[3]);
    const scale = action.tool === "echo" ? Math.min(300,span)*(action.transform === "shrink" ? .55 : 1)
      : Math.max(145,Math.min(270,span));
    items = lines.map(line => strokeItem(line.map(([x,y]) => [x*scale/100,y*scale/100,.5]), 3.6, true, gid));
  }
  const [x,y,w,h] = unionBox(items.map(bboxOf));
  const pos = place(focus,w,h,action.side,occupied);
  if (!pos) return null;
  const dx = pos[0]-x, dy = pos[1]-y;
  for (const it of items) {
    it.oid = gid;
    if (it.t === "text") { it.x += dx; it.y += dy; }
    else it.pts = it.pts.map(([a,b,p]) => [a+dx,b+dy,p]);
  }
  return items;
}

async function requestRoam(body, signal, onStage) {
  const res = await fetch("/api/ai/roam", { method:"POST", signal,
    headers:{"Content-Type":"application/json","Accept":"application/x-ndjson"},body:JSON.stringify(body) });
  if (!res.ok) { const data = await res.json().catch(() => ({})); throw userError(friendlyError(data.error || res.statusText)); }
  if (!res.body || !res.headers.get("content-type")?.includes("ndjson")) return res.json();
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const {value,done} = await reader.read();
    if (done) throw userError(t("failGeneric"));
    buffer += decoder.decode(value,{stream:true});
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      const packet = JSON.parse(line);
      if (!packet.stage) return packet;
      if (!signal.aborted) onStage(packet.stage);
    }
  }
}

async function roamTurn(trigger, selection = pendingLasso, correction) {
  if (live || erasing) return;
  const previous = ["remix","correct"].includes(trigger) ? draft : null;
  clearRoam();
  const pg = page();
  const all = pg.items.filter(i => i.kind !== "lasso" && !previous?.items.includes(i));
  const ink = all.filter(i => i.who === "user");
  const selected = selection ? all.filter(i => overlaps(selection,bboxOf(i),1)) : null;
  const fresh = ink.filter(it => it.created > (pg.seenAt || 0));
  const group = previous?.group ?? selected ?? (fresh.length ? fresh : ink.length
    ? clusterStrokes(ink.slice(-160),65).find(g => g.items.includes(ink.at(-1))).items
    : all.filter(i => i.oid === all.at(-1)?.oid));
  const focus = unionBox(group.map(bboxOf)) || selection || [600,390,0,0];
  const strokes = group.filter(i => i.t === "stroke").sort((a,b) => a.created-b.created);
  const canEcho = strokes.length > 0 && strokes.length === group.length && Math.max(focus[2],focus[3]) > 14;
  const recent = (pg.roamLog ||= []);
  const request = roamRequest = new AbortController();
  const started = Date.now();
  let action, reason = "api", replayed = false, demoReplay = false;
  const useFlash = $("#flashText").checked;
  // 没配 Key 时走本地接画；演示态（cfg.mock）例外——照常请求，让服务端回放「一笔灵感 + 一句回应」（漫游是手机上的主推入口，不能一句话都没有）
  const local = !all.length || trigger === "spark" || (!cfg.mock && !useFlash && !cfg.hasKey);
  if (!local) {
    let stage = "readingInk";
    const progress = () => setStatus(`${t(stage === "readingInk" ? "readingInk" : stage === "flash" ? "answering" : stage)} ${Math.floor((Date.now()-started)/1000)}s`, "busy");   // 读笔迹阶段也写明在做什么，而不是只有秒数（front1-25）
    progress();
    const timer = setInterval(progress,EINK ? 5000 : 1000);
    request.signal.addEventListener("abort", () => clearInterval(timer), {once:true});
    try {
      const result = await requestRoam({ notebookId:nb.id, image:snapshot(selection), flashVision:useFlash,
        detail:group.length ? focusImage(group,focus) : null, focus, trigger, canEcho, recent, correction },
        request.signal, mode => { stage = mode === "text" ? "answering" : "stLooking"; progress(); });
      if (validAction(result.action,trigger,canEcho)) {
        action = result.action;
        demoReplay = cfg.mock || /^mock$/i.test(result.model||"");
        replayed = true;
      } else reason = result.reason || "invalid";
    } catch (e) {
      if (!request.signal.aborted) console.warn("roam",e);
    } finally { clearInterval(timer); }
  }
  if (request.signal.aborted) return;
  roamRequest = null;
  if (previous) {
    draft = previous;
    showReplyControls();
  }
  // 演示态下服务端没有这个触发的回放（reason "demo"）时退回本地接画，不报错
  if (!local && !action && !(cfg.mock && reason === "demo")) return setStatus(t("roamFailure",reason),"err");
  pg.seenAt = started;
  scheduleSave();
  if (action?.tool === "wait") return setStatus(t("free"));
  if (trigger === "remix" && action && repeats(action,recent.at(-1))) return setStatus(t("roamFailure","repeat"),"err");
  action ||= localAction(focus,canEcho,recent.at(-1)?.tool);
  const occupied = all.map(bboxOf);
  let items = makeDraft(action, focus, strokes, occupied);
  if (!items && action.tool === "extend" && local) {
    action = localAction(focus,false);
    items = makeDraft(action,focus,strokes,occupied);
  }
  if (!items) return setStatus(t("noRoom"));
  const event = { tool:action.tool, side:action.side, text:action.tool === "write" ? action.text : undefined,
    transform:action.tool === "echo" ? action.transform : undefined,
    shape:action.tool === "extend" ? action.shape : undefined,
    lines:action.tool === "sketch" ? action.lines.map(line => line.map(p => p.map(Math.round))) : undefined,
    reading:correction || (typeof action.reading === "string" ? action.reading.slice(0,240) : ""),
    decision:"kept" };
  if (previous) previous.event.decision = trigger;
  recent.push(event);
  if (recent.length > 6) recent.shift();
  for (const item of items) item.ghost = false;
  commitChange(previous?.items || [],items);
  // 不演动画（墨水屏 / 减少动态效果）：接的这一笔直接呈现终态，不走下面 700ms 的逐笔动画（front1-18）
  const instant = still();
  draft = { items, event, selection, group, start:performance.now(), animating:instant ? null : new Set(items) };
  showReplyControls();
  // 回放是瞬时完成的：不足 0.1 秒就不显示秒数，免得写出「已回应 0.0s」（walk-29）
  const secs = (Date.now()-started)/1000;
  setStatus(local || !replayed ? t("local") : (demoReplay ? t("demoTag") + " · " : "") + t("preview") + (secs < 0.1 ? "" : " " + secs.toFixed(1) + "s"));
  if (instant) return;
  const current = draft;
  function frame() {
    if (draft !== current) return;
    if (performance.now()-current.start >= 700) {
      current.animating = null;
      renderBase();
    } else {
      present();
      requestAnimationFrame(frame);
    }
  }
  renderBase();
  frame();
}

function showReplyControls() {
  updateGhostBar();
  $("#readingForm").classList.toggle("hidden", !draft.event.reading);
  $("#readingInput").value = draft.event.reading;
}
$("#readingForm").onsubmit = e => {
  e.preventDefault();
  const correction = $("#readingInput").value.trim();
  if (draft && correction) roamTurn("correct",draft.selection,correction);
};

function paintDraft() {
  const { items, start } = draft;
  const n = Math.min(1,(performance.now()-start)/700)*items.length;
  items.forEach((it,i) => {
    if (i >= n) return;
    const length = it.t === "text" ? [...it.text].length : it.pts.length;
    drawItem(ctx, n >= i+1 ? it : { ...it, prog: (n-i)*length });
  });
}

$("#btnRemix").onclick = () => roamTurn("remix", draft?.selection);
$("#btnSpark").onclick = () => roamTurn("spark", null);
$("#autoReply").onchange = () => {
  if (roaming() && !$("#autoReply").checked && !draft) clearRoam();
};


function showReplayWarn(noKey = false, why = "") {
  // 没配 Key 时横幅改说「去设置」（front1-13）：原来的「模型恢复后可点回到真实」把人引向干等，真正的原因和下一步都没说
  const text = $("#replayWarn span"), key = noKey ? "replayWarnNoKey" : "replayWarn";
  if (why && !noKey) {
    // 模型出错后自动切过来的（walk-10）：原因要留着——Key 不对、等得太久……不然填错 Key 的人永远不知道问题出在 Key 上。
    // 原因记在 data-i18n-arg 里：切换语言时这一句跟着重新生成，不留旧语言的残句
    text.dataset.i18n = "replayWarnWhy"; text.dataset.i18nArg = why;
    text.textContent = t("replayWarnWhy", why);
  } else { text.dataset.i18n = key; delete text.dataset.i18nArg; text.textContent = t(key); }
  $("#btnReplaySettings").classList.toggle("hidden", !noKey);
  $("#replayWarn").classList.remove("hidden");
}
function hideReplayWarn() { $("#replayWarn").classList.add("hidden"); }

// ---------------- 回合代次（front1-01 / front1-02）----------------
// 每一回合开始时领一个代次号。之后每一步——执行一个动作、动画的每一帧——都先问「这一回合还作数吗」。
// 不作数的三种情形：① 点了「停止」；② 离开了这本笔记本（回书架 / 打开别的本）；③ 已经开始新的回合。
// 作废之后：排队中的动作直接丢弃，正在画的那一笔立刻定稿，不再往纸面和交流记录里写任何东西。
// 以前只靠一个全局的 nb：回书架后马上打开另一本，上一本没画完的动作就接着画进了新本，还跟着存了盘。
let turnGen = 0;
const anims = new Set();     // 这本笔记本里正在画的动画 / 等待，每个是一个 finish()：能让它立刻到最终状态
const ills = new Set();      // 这本笔记本里还在后台画的插画：{ turn, pg, hold, stop }
function beginTurn() {
  const me = { gen: ++turnGen, nb, start: Date.now(), stopped: false };
  me.alive = () => me.gen === turnGen && nb === me.nb;      // 执行动作用：还是当前回合，而且还在同一本笔记本
  me.here = () => !me.stopped && nb === me.nb;              // 后台插画用：只要还在这本笔记本里就接着画（换了回合不算离开）
  return me;
}
const gone = (me) => Boolean(me) && !me.alive();
// 作废回合 me（点「停止」、回书架、切到回放共用）。silent：不动状态栏和 busy（切回放：紧接着就开始放回放）；leave：连别的回合留下的后台插画也一起停
function cancelTurn(me, { silent = false, leave = false } = {}) {
  if (me && !me.alive()) return;
  // 换代次号。me 为空（回传早已结束、liveTurn 已清空，只剩后台插画或排队动作还在画）时也要换：
  // 不然「回书架」之后的存盘期间它们仍算作数，接着往纸上画（评审 A1）
  turnGen++;
  if (me) { me.stopped = true; if (liveTurn === me) liveTurn = null; }
  for (const finish of [...anims]) finish();                // 正在画的那一笔立刻定稿（finish 会把自己从 anims 里摘掉）
  for (const ill of [...ills]) if (leave || (me && ill.turn === me)) ill.stop();
  if (me) { turnAbort = null; $("#btnStop").classList.add("hidden"); $("#btnReplay").classList.add("hidden"); }
  if (!silent || leave) busy = false;
  if (silent || !me || !nb) return;
  nb.lastSeenAt = me.start;
  // 和以前一样：停了还能「再试一次」。停下来是学习者自己的操作，不是出错，不用出错色（front1-25）
  setStatus(t("stStopped"), "", { label: t("retry"), run: () => aiTurn(lastTurnTrigger || "ask") });
  renderBase(); scheduleSave();
}
// 「停止」/「看演示回放」/ 回书架都靠 abort 这一嗓子：一发出就作废这一回合、停下正在画的动画。
// 超时也走 abort，但那时已经收到的动作照常画完，所以只认学习者主动的这两种
function watchAbort(me, ctl) {
  turnAbort = ctl;
  ctl.signal.addEventListener("abort", () => { if (turnUserStopped || switchToReplayRequested) cancelTurn(me, { silent: switchToReplayRequested }); }, { once: true });
}
// 能被「停止」提前结束的等待（翻页后的那一小段停顿）
const pause = (ms) => new Promise((r) => { const fin = () => { clearTimeout(timer); anims.delete(fin); r(); }; const timer = setTimeout(fin, ms); anims.add(fin); });

// HS-7：只读回放（不写证据、不 seed、不改演示态）。ops 由 /api/demo/replay 返回，复用现有执行器逐笔画出。
// 返回 true = 剧本放完了；false = 中途停止或已经离开这本笔记本。why：模型出错后自动切过来时的原因，写进横幅（walk-10）
async function runReplay(trigger, lasso = null, why = "") {
  const book = nb;
  const res = await fetch("/api/demo/replay", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ notebookId: book.id, trigger, lasso, lang: book.lang }),
  });
  if (!res.ok) throw userError(t("replayFail"));
  const data = await res.json();
  const ops = Array.isArray(data.ops) ? data.ops : [];
  if (nb !== book) return false;   // 取剧本的工夫已经离开了这本笔记本
  nb.replay = true; showReplayWarn(!cfg.mock && !cfg.hasKey, why);
  curTurn = Date.now();
  const me = liveTurn = beginTurn();   // 新代次：切回放之前真实回合还没画完的动作从此作废，不会和剧本一起往纸上画
  watchAbort(me, new AbortController());
  try {
    for (const op of ops) {
      if (gone(me)) return false;
      try { await execOp(op, me); autosave(); } catch (e) { console.warn("replay op failed", op, e); }
    }
    if (!me.alive()) return false;
    renderBase(); scheduleSave();
    return true;
  } finally {
    if (me.alive()) turnAbort = null;
    if (liveTurn === me) liveTurn = null;
  }
}

async function replayTurn(trigger) {
  if (busy || !nb) return;
  const book = nb, t0 = Date.now();
  busy = true; clearTimeout(idleTimer); lastTurnTrigger = trigger;
  turnTimedOut = false; turnUserStopped = false; switchToReplayRequested = false;
  ix("ai_turn_start", { trigger, replay: true });
  const lasso = trigger === "lasso" ? pendingLasso : null;
  pendingLasso = null;
  let done = false;
  try { done = await runReplay(trigger, lasso); if (done) setStatus(t("stReplay")); }
  catch (e) { if (nb === book) setStatus(shown(e), "err", { label: t("retry"), run: () => replayTurn(trigger) }); }
  finally { if (nb === book) { busy = false; ix("ai_turn_end", { trigger, replay: true, totalMs: Date.now() - t0 }); } }   // 中途离开的话 busy 已经在 cancelTurn 里复位，这里不能再碰（可能已经开着别的本）
}

async function aiTurn(trigger) {
  if (paperSession || busy || !nb || nbGone) return;   // 本子已经不在了：问也没用，状态栏已经说明了（walk-04）
  if (roaming()) return roamTurn(trigger);
  if (nb.replay) return replayTurn(trigger);   // 已在回放兜底：继续放剧本，直到点「回到真实」
  busy = true;
  clearTimeout(idleTimer);
  lastTurnTrigger = trigger;
  turnTimedOut = false; turnUserStopped = false; switchToReplayRequested = false;
  ix("ai_turn_start", { trigger, replay: false });
  if (trigger === "ask") ix("ask");
  const me = liveTurn = beginTurn();
  const ctl = new AbortController();
  watchAbort(me, ctl);
  const turnTimer = setTimeout(() => { turnTimedOut = true; ctl.abort(); }, 75000);
  $("#btnStop").classList.remove("hidden");
  $("#btnReplay").classList.add("hidden");
  const lasso = trigger === "lasso" ? pendingLasso : null;
  pendingLasso = null;
  const turnStart = Date.now();
  curTurn = turnStart;
  setStatus(trigger === "start" ? t("stOpening") : t("stLooking"), "busy");
  let gotDraw = false, drawn = 0;   // drawn：这一轮一共取出了几个可画的动作——一个都没有不能当作成功（walk-27）
  // 8s 仍无首个可绘动作：给「看演示回放」按钮（不自动切，真实响应迟到仍照常画）
  const slowTimer = setTimeout(() => { if (!gotDraw && !turnTimedOut && !turnUserStopped && nb) $("#btnReplay").classList.remove("hidden"); }, 8000);
  let chain = Promise.resolve();
  // 每个动作执行前先问这一回合还作数吗：作废（停止 / 离开 / 切回放）之后排队中的动作直接跳过。
  // 执行完一个动作看一眼要不要增量存盘（front1-03）
  const enqueue = (op) => { chain = chain.then(async () => { if (gone(me)) return; await execOp(op, me); autosave(); }).catch((e) => console.warn("op failed", op, e)); };
  // 容错解析（learn-09）：模型把动作流包成数组 / 对象、带尾逗号、拆成多行缩进时照样逐个取出动作，坏行跳过
  const feed = opStream();
  const emit = (op) => {
    if (gone(me)) return;
    if (DRAW_OPS.has(op.op)) drawn++;
    if (!gotDraw && DRAW_OPS.has(op.op)) { gotDraw = true; clearTimeout(slowTimer); $("#btnReplay").classList.add("hidden"); }
    if (op.op === "draw") op._ill = startIllustration(op, me);
    enqueue(op);
  };
  const handleLine = (line) => { for (const op of feed.push(line)) emit(op); };
  let failed = null, needReplay = false;
  try {
    const image = snapshot(lasso);
    const elements = describeElements();
    await saveNow();
    if (gone(me)) return;
    if (!nbGone) {   // 保存时发现本子已经不在了：不再请求（接口只会回「笔记本不存在」），收尾在下面
      const res = await fetch("/api/ai/turn", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
        body: JSON.stringify({ notebookId: nb.id, pageIndex: nb.pageIndex, trigger, lasso, image, elements }),
      });
      failed = await readLines(res, handleLine);
      for (const op of feed.end()) emit(op);
    }
    await chain;
    if (failed) needReplay = !turnUserStopped;
    // 流正常结束、学习者也没有停，却一个可画的动作都没有（答非所问 / 输出不成形）：按失败处理，不能当作成功（walk-27）
    else if (!drawn && !turnUserStopped && !turnTimedOut) failed = t("errNoOps");
  } catch (e) {
    if (switchToReplayRequested) { failed = null; needReplay = true; }
    else { failed = turnUserStopped ? t("stStopped") : turnTimedOut ? t("errTimeout") : shown(e); needReplay = !turnUserStopped; }
  } finally {
    clearTimeout(turnTimer); clearTimeout(slowTimer);
    if (me.alive()) { turnAbort = null; $("#btnStop").classList.add("hidden"); $("#btnReplay").classList.add("hidden"); }
    if (liveTurn === me) liveTurn = null;
    ix("ai_turn_end", { trigger, totalMs: Date.now() - turnStart, replay: false });
  }
  // 笔记本在别处被删了：这一回合到此为止，状态栏换成「已经不在了」的说明和回书架的路（walk-04）
  if (nbGone && nb === me.nb) { busy = false; notebookGone(); return; }
  // 已停止 / 已离开这本笔记本：收尾（状态栏、busy、存盘）在 cancelTurn 里做过了，这里什么都不再碰
  if (nb !== me.nb || (!me.alive() && !needReplay)) { if (!me.stopped) busy = false; return; }
  nb.lastSeenAt = turnStart;
  busy = false;
  if (needReplay) {
    busy = true;
    try { if (await runReplay(trigger, lasso, failed)) setStatus(t("stReplay")); }   // failed 是原因：横幅里留着（walk-10）
    catch (e) { if (nb === me.nb) setStatus(shown(e), "err", { label: t("retry"), run: () => aiTurn(trigger) }); }
    finally { if (nb === me.nb) busy = false; }
    return;
  }
  if (failed) setStatus(failed, "err", { label: t("retry"), run: () => aiTurn(lastTurnTrigger || "ask") });
  else setStatus(drawing ? t("stDrawing") : t("stYourTurn"));
  renderBase();
  scheduleSave();
  if (hasNewUserInk()) armIdle(IDLE_MS);
}

let lastErrToast = null;
let saveFailShown = false;   // 状态栏此刻显示的是「保存没成功」的提示（再试一次 / 仍然回书架）：一旦存上就撤掉（见 saveOk）
// action / more：挂在状态栏后面的按钮（最多两个，比如「再试一次」「仍然回书架」）
function setStatus(text, cls = "", action = null, more = null) {
  const el = $("#status");
  el.textContent = text; el.className = "status " + cls;
  saveFailShown = false;
  for (const a of [action, more]) if (a && a.label && typeof a.run === "function") {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn"; b.textContent = a.label; b.onclick = a.run;
    el.append(b);
  }
  // 平板 / 手机上状态栏在收起的抽屉里（front1-04）：出错时主画面上再弹一条提示，立刻看得见。电脑端状态栏常驻，不重复弹；
  // 同一句连着报两次（比如两幅插画都没画出来）只弹一次
  if (cls === "err" && device !== "desktop") { if (lastErrToast !== text) toast(text, 6000); lastErrToast = text; } else lastErrToast = null;
  syncTurnBar();
}

// ---------------- 主画面提示条（front1-04）----------------
// 平板 / 手机上，状态栏和「停止」「看演示回放」都在收起的抽屉里：出错、可停止、可重试时，学习者只看到纸不动了。
// 这里把状态栏的文字和按钮镜像到主画面的一条小条上；抽屉打开时让位（抽屉里就是原文）。电脑端状态栏常驻，整条不显示。
// 它是状态栏的镜子：状态栏或两颗按钮一变（文字 / 样式 / 按钮）就重新同步，所以每条已有路径都自动跟着变，不用在各处手工调用。
const stageNotice = $("#stageNotice");
function syncStageNotice() {
  const st = $("#status"), stop = $("#btnStop"), replay = $("#btnReplay"), acts = [...st.querySelectorAll(".btn")];
  const err = st.classList.contains("err");
  const show = Boolean(nb) && device !== "desktop" && !sideOpen && (err || acts.length || !stop.classList.contains("hidden") || !replay.classList.contains("hidden"));
  stageNotice.classList.toggle("hidden", !show);
  if (!show) { stageNotice.replaceChildren(); return; }
  const btn = (label, run, cls = "btn") => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = label; b.onclick = run; return b; };
  const text = [...st.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("");
  const more = btn(err ? "!" : "☰", () => setSide(true), "btn sn-more");   // 打开抽屉看全文
  more.setAttribute("aria-label", t("noticeOpen")); more.title = t("noticeOpen");
  const span = document.createElement("span"); span.className = "sn-text"; span.textContent = text; span.title = text;
  stageNotice.replaceChildren(more, span);
  stageNotice.classList.toggle("err", err);
  if (!stop.classList.contains("hidden")) stageNotice.append(btn(t("stop"), () => stop.click()));
  if (!replay.classList.contains("hidden")) stageNotice.append(btn(t("replayBtn"), () => replay.click()));
  for (const a of acts) stageNotice.append(btn(a.textContent, () => a.click()));
}
for (const el of [$("#status"), $("#btnStop"), $("#btnReplay")]) new MutationObserver(syncStageNotice).observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["class"] });

// ---------------- 轮次条（M0 / M2）----------------
// 常显「现在轮到谁」+「现在做什么」：该你写 / 正在看你的字 / 边讲边画 / 这一页写完了。
// 自由纸多一个「写好了」按钮（默认不自动回应，学生自己结束这一拍）；共笔课仍由自己的按钮推进。
const turnBar = $("#turnBar"), turnPhaseEl = $("#turnPhase"), turnTaskEl = $("#turnTask"), btnDone = $("#btnDone");
function turnPhase() {
  if (paperSession) return paperSession.phase?.() || "write";
  if (busy) return drawing ? "draw" : "read";
  return "write";
}
function turnTaskText() {
  if (paperSession || !nb) return "";
  if (roaming()) return t("turnTaskRoam");
  if (busy) return t("turnTaskBusy");
  return hasNewUserInk() ? t("turnTaskReady") : t("turnTaskFirst");
}
function syncTurnBar() {
  if (!turnBar) return;
  if (!nb || $("#notebook").classList.contains("hidden")) { turnBar.hidden = true; return; }
  const phase = turnPhase();
  turnBar.hidden = false;
  turnBar.dataset.phase = phase;
  if (turnPhaseEl) turnPhaseEl.textContent = t({ write: "turnWrite", read: "turnRead", draw: "turnDraw", done: "turnDone" }[phase] || "turnWrite");
  if (turnTaskEl) turnTaskEl.textContent = turnTaskText();
  if (btnDone) {
    const show = !paperSession && !roaming();
    btnDone.hidden = !show;
    btnDone.disabled = !show || busy || !hasNewUserInk();
  }
}
if (btnDone) btnDone.onclick = () => {
  if (busy) return toast(t("busyWait"));
  if (!hasNewUserInk()) return;
  clearTimeout(idleTimer);
  aiTurn("ask");
};

// ---------------- 指令执行 ----------------
const clampX = (x) => Math.max(10, Math.min(W - 10, Number(x) || 0));
const clampY = (y) => Math.max(10, Math.min(H - 10, Number(y) || 0));

function makeText(op, ghost, gid) {
  const size = Math.max(16, Math.min(80, Number(op.size) || 34));
  const x = clampX(op.x ?? 80), y = clampY(op.y ?? 80);
  let w = Math.max(size * 2, Math.min(W - x - 30, Number(op.w) || 500));
  // 模型按自己估的字宽定 w，手写字体往往更宽：只差一点就换行的短句，放宽成一行（模型是按一行来安排后面的位置的）
  const text = String(op.text ?? "");
  if (!text.includes("\n")) {
    mctx.font = `${size}px ${fontFor(text)}`;
    const nat = mctx.measureText(text).width * 1.06 + 4;
    if (nat > w && nat <= w * 1.4) w = Math.min(W - x - 30, nat);
  }
  return { id: uid(), t: "text", who: "ai", text, x, y, w, size, ghost, gid, color: op.color, turn: curTurn, created: Date.now() };
}

// 把 SVG path 采样成点序列；遇到 M 跳转就断开成多笔
const sampler = $("#samplerPath");
function samplePath(d, step = 3) {
  sampler.setAttribute("d", d);
  let len;
  try { len = sampler.getTotalLength(); } catch { return []; }
  if (!len || !isFinite(len) || len > 40000) return [];
  const subs = [];
  let cur = [], prev = null;
  for (let s = 0; s <= len + 0.01; s += step) {
    const p = sampler.getPointAtLength(Math.min(s, len));
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) > step * 3) { if (cur.length) subs.push(cur); cur = []; }
    cur.push([p.x, p.y]);
    prev = p;
  }
  if (cur.length) subs.push(cur);
  return subs;
}

// 把一条"完美"的线变成手画的线：沿法线方向的低频轻微抖动 + 起笔渐粗、收笔渐细
function humanize(pts, amp = 1) {
  const n = pts.length;
  if (n < 3) return pts.map(([x, y]) => [x, y, 0.5]);
  let L = 0; const acc = [0];
  for (let i = 1; i < n; i++) { L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); acc.push(L); }
  const A = amp * Math.min(1.8, 0.4 + L / 260);
  const l1 = 70 + Math.random() * 60, l2 = 23 + Math.random() * 14, f1 = Math.random() * 6.28, f2 = Math.random() * 6.28;
  const base = 0.5 + Math.random() * 0.12;
  return pts.map(([x, y], i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], dl = Math.hypot(dx, dy) || 1;
    const s = acc[i];
    const off = A * (0.75 * Math.sin(s / l1 + f1) + 0.25 * Math.sin(s / l2 + f2));
    const ramp = Math.min(1, s / 16, (L - s) / 22);
    const p = 0.18 + (base + 0.08 * Math.sin(s / 40) - 0.18) * Math.max(0, ramp);
    return [x - (dy / dl) * off, y + (dx / dl) * off, p];
  });
}

function strokeItem(pts, w, ghost, gid, color) {
  return { id: uid(), t: "stroke", who: "ai", kind: "ink", pts, w, ghost, gid, color, turn: curTurn, created: Date.now() };
}

function strokesFromPath(d, width, ghost, gid, color, dashed) {
  const w = Math.max(0.8, Math.min(12, Number(width) || 3));
  const subs = samplePath(d);
  return (dashed ? subs.flatMap((p) => dashify(p)) : subs).map((pts) => strokeItem(humanize(pts), w, ghost, gid, color));
}

// 排线阴影：在闭合区域内画一组斜线（每条单独一笔，略带抖动），像铅笔素描的阴影
function hatchStrokes(polys, angle = 45, gap = 9, ghost, gid, color) {
  const rad = (angle * Math.PI) / 180, ca = Math.cos(rad), sa = Math.sin(rad);
  const rot = ([x, y]) => [x * ca + y * sa, -x * sa + y * ca];      // 转到"排线方向是水平"的坐标系
  const inv = ([u, v]) => [u * ca - v * sa, u * sa + v * ca];
  const rp = polys.map((p) => p.map(rot));
  const vs = rp.flat().map((p) => p[1]);
  const v0 = Math.min(...vs), v1 = Math.max(...vs);
  const out = [];
  gap = Math.max(5, Math.min(30, Number(gap) || 9));
  for (let v = v0 + gap / 2; v < v1; v += gap) {
    const xs = [];
    for (const poly of rp) for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      if ((p[1] <= v) !== (q[1] <= v)) xs.push(p[0] + ((v - p[1]) / (q[1] - p[1])) * (q[0] - p[0]));
    }
    xs.sort((m, n) => m - n);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const ua = xs[i] + 2, ub = xs[i + 1] - 2;
      if (ub - ua < 4) continue;
      const seg = [];
      for (let u = ua; u <= ub; u += 4) seg.push(inv([u, v + (Math.random() - 0.5) * 1.2]));
      seg.push(inv([ub, v]));
      out.push(strokeItem(humanize(seg, 0.4), 1.3, ghost, gid, color));
    }
  }
  return out.slice(0, 220);
}

const ellipseD = (op) => { const cx = +op.cx || 0, cy = +op.cy || 0, rx = +(op.rx ?? op.r) || 40, ry = +(op.ry ?? op.r) || rx; return `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`; };
function fillItems(op, ghost, gid) {
  const polys = samplePath(String(op.d), 6).filter((p) => p.length >= 3);
  if (!polys.length) return [];
  const color = op.fillColor || op.color;
  if (op.fill === "hatch") return hatchStrokes(polys, op.angle ?? 45, op.gap, ghost, gid, color);
  if (op.fill === "solid") {
    return [{ id: uid(), t: "fill", who: "ai", kind: "ink", polys, pts: polys.flat(), solid: op.fill === "solid", ghost, gid, turn: curTurn, color: color || (op.fill === "wash" ? "sky" : "ink"), created: Date.now() }];
  }
  return [];
}

// 按 id 找页面上已画的对象（中心和外框）
// 同一页上 id 重名时（比如后面又画了一个 ball），用最近画的那一个
function namedItems(name, pg = page()) {
  const its = pg.items.filter((i) => (i.name === name || i.uref === name) && !i.faint);
  if (!its.length) return its;
  const last = its[its.length - 1];
  return last.oid ? its.filter((i) => i.oid === last.oid) : its.filter((i) => i === last);
}
function findNamed(name) {
  const its = namedItems(name);
  if (!its.length) return null;
  const b = unionBox(its.map(bboxOf));
  return { cx: b[0] + b[2] / 2, cy: b[1] + b[3] / 2, rx: b[2] / 2, ry: b[3] / 2 };
}
// 箭头端点：可以是坐标，也可以是对象 id。是 id 时，箭头停在对象的边缘外一点（不戳进去）
function resolveEnds(from, to) {
  const pt = (v) => (Array.isArray(v) ? { x: Number(v[0]) || 0, y: Number(v[1]) || 0 } : null);
  const obj = (v) => (typeof v === "string" ? findNamed(v) : null);
  const A = pt(from), B = pt(to), oa = obj(from), ob = obj(to);
  if ((!A && !oa) || (!B && !ob)) return null;   // 端点找不到（id 写错了）：不画，免得箭头从角落里飞出来
  let a = A || (oa ? { x: oa.cx, y: oa.cy } : { x: 0, y: 0 });
  let b = B || (ob ? { x: ob.cx, y: ob.cy } : { x: 0, y: 0 });
  const edge = (o, p, q) => {   // 从 o 的中心朝 q 方向，走到椭圆边缘外 8
    const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
    const r = 1 / Math.sqrt((ux / (o.rx + 8)) ** 2 + (uy / (o.ry + 8)) ** 2);
    return { x: p.x + ux * r, y: p.y + uy * r };
  };
  const a0 = a, b0 = b;
  if (oa) a = edge(oa, a0, b0);
  if (ob) b = edge(ob, b0, a0);
  return [a, b];
}
// 虚线：把一条线按长度切成一段一段
function dashify(pts, on = 16, off = 11) {
  const out = []; let cur = [], s = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (s % (on + off) < on) cur.push(pts[i]); else if (cur.length) { out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  return out.filter((p) => p.length > 1);
}
// 按关系定位，坐标由程序算：
//   "around":"earth"          圆心放在 earth 的中心（轨道、同心圆）
//   "on":"orbit","at":45      圆心放在 orbit 的轮廓上，45° 方向（0° 向右，90° 向上）
//   "on":"earth","at":90,"outside":true   贴在 earth 外面（例如标出圆周外侧的位置）
function placeByRelation(op) {
  op = { ...op };
  if (typeof op.around === "string") { const c = findNamed(op.around); if (c) { op.cx = c.cx; op.cy = c.cy; } }
  if (typeof op.on === "string") {
    const c = findNamed(op.on);
    if (c) {
      const a = ((Number(op.at) || 0) * Math.PI) / 180, r = Math.max(2, Number(op.rx ?? op.r) || 40);
      const extra = op.outside ? r + 2 : 0;
      op.cx = c.cx + (c.rx + extra) * Math.cos(a); op.cy = c.cy - (c.ry + extra) * Math.sin(a);
    }
  }
  return op;
}

// 让一个对象动起来（学习者画的图形也可以，用 u1 这样的编号）：
//   {"op":"move","id":"ball","to":"ground"}            直线落下，碰到 ground 就停；落体自动越落越快
//   {"op":"move","id":"ball","to":[600,1200]}          移到某点
//   {"op":"move","id":"moon","along":"earth","turns":0.25}  绕 earth 的中心转 1/4 圈（正数逆时针）
//   {"op":"move","id":"ball","path":"M ... "}           沿路径的形状走（从对象当前位置出发）
// 路上按相同的时间间隔留下淡淡的残影（频闪照片），动完留在新位置；紧挨着的短标注跟着一起走
async function moveObject(op, pg, ok) {
  const id = String(op.id || "");
  const its = namedItems(id, pg).filter((i) => i.t !== "hold");
  if (!its.length) return false;
  const b = unionBox(its.map(bboxOf));
  const near = [b[0] - 25, b[1] - 25, b[2] + 50, b[3] + 50];
  const labels = pg.items.filter((i) => i.t === "text" && i.who === "ai" && i.size <= 30 && [...i.text].length <= 20 && overlaps(bboxOf(i), near));
  const c0 = [b[0] + b[2] / 2, b[1] + b[3] / 2], rad = Math.max(b[2], b[3]) / 2;
  const lim = (dx, dy) => [Math.max(20 - b[0], Math.min(W - 20 - b[0] - b[2], dx)), Math.max(20 - b[1], Math.min(H - 20 - b[1] - b[3], dy))];
  let pos, ease = (f) => f;
  if (typeof op.along === "string") {
    const c = findNamed(op.along);
    if (!c) return false;
    const R = Math.hypot(c0[0] - c.cx, c0[1] - c.cy), a0 = Math.atan2(-(c0[1] - c.cy), c0[0] - c.cx);
    const turns = Math.max(-3, Math.min(3, Number(op.turns) || 0.25));
    pos = (f) => { const a = a0 + turns * 2 * Math.PI * f; return [c.cx + R * Math.cos(a) - c0[0], c.cy - R * Math.sin(a) - c0[1]]; };
  } else if (op.path) {
    const P = samplePath(String(op.path), 4).flat();
    if (P.length < 2) return false;
    const acc = [0];
    for (let i = 1; i < P.length; i++) acc.push(acc[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const L = acc[acc.length - 1] || 1;
    pos = (f) => { const d = f * L; let i = acc.findIndex((a) => a >= d); if (i < 1) i = i < 0 ? P.length - 1 : 1; return lim(P[i][0] - P[0][0], P[i][1] - P[0][1]); };
  } else {
    let dir = [0, 1], dist = H - 40 - (b[1] + b[3]);
    if (Array.isArray(op.to)) {
      const t = [Number(op.to[0]) || 0, Number(op.to[1]) || 0];
      dist = Math.hypot(t[0] - c0[0], t[1] - c0[1]);
      dir = dist ? [(t[0] - c0[0]) / dist, (t[1] - c0[1]) / dist] : [0, 1];
    } else if (typeof op.to === "string") {
      const tgt = namedItems(op.to, pg).filter((i) => i.pts);
      if (tgt.length) {
        const tb = unionBox(tgt.map(bboxOf)), flatT = tb[3] < 60 || tb[3] < tb[2] * 0.25;
        const pts = tgt.flatMap((i) => i.pts);
        if (flatT) {
          // 地面这类扁平目标：竖直落到它的高度（取正下方那段的高度；地面没画到正下方也照样落到同一高度）
          const under = pts.filter((p) => Math.abs(p[0] - c0[0]) <= rad);
          const top = Math.min(...(under.length ? under : pts).map((p) => p[1]));
          dist = Math.max(0, top - (b[1] + b[3]) - 2);
        } else {
          const dx = tb[0] + tb[2] / 2 - c0[0], dy = tb[1] + tb[3] / 2 - c0[1], d0 = Math.hypot(dx, dy) || 1;
          dir = [dx / d0, dy / d0];
          const hit = (d) => { const x = c0[0] + dir[0] * d, y = c0[1] + dir[1] * d; return pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < rad + 3); };
          let d = 0;
          while (d < 1600 && hit(d)) d += 3;          // 起点就贴着目标时先离开
          while (d < 1600 && !hit(d + 3)) d += 3;
          dist = d;
        }
      }
    }
    pos = (f) => lim(dir[0] * dist * f, dir[1] * dist * f);
    ease = (f) => f * f;                           // 落体：越落越快
  }
  if (op.fall === true) ease = (f) => f * f; else if (op.fall === false) ease = (f) => f;
  const movers = [...its, ...labels];
  // 走过的总路程：决定默认时长和残影个数（路程短时少留几个，免得叠成一团）
  let travel = 0;
  for (let k = 1; k <= 40; k++) { const a = pos(ease((k - 1) / 40)), c = pos(ease(k / 40)); travel += Math.hypot(c[0] - a[0], c[1] - a[1]); }
  const dur = Math.max(500, Math.min(5000, (Number(op.dur) || (op.along ? 2.5 : 0.5 + Math.sqrt(travel) / 25)) * 1000));
  const fitTrail = Math.max(2, Math.floor(travel / Math.max(20, rad * 1.6)));
  const nTrail = op.trail === false ? 0 : Math.max(0, Math.min(10, fitTrail, Math.round(Number(op.trail) || 5)));
  const trailOid = uid(), tLabel = `${its[0].label || id}·trail`;
  let next = 0;
  const ghostAt = (tf) => {
    const [dx, dy] = pos(ease(tf));
    for (const i of its) if (i.t === "stroke") pg.items.push({ id: uid(), t: "stroke", who: "ai", pts: i.pts.map((p) => [p[0] + dx, p[1] + dy, p[2]]), w: i.w, faint: true, oid: trailOid, label: tLabel, turn: curTurn, created: Date.now() });
  };
  let done = false, guard = 0, settle = () => {};
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    anims.delete(finish);
    while (next < nTrail) ghostAt(next++ / nTrail);
    const [dx, dy] = pos(ease(1));
    for (const i of movers) {
      if (i.t === "text") { i.x += dx; i.y += dy; }
      else { i.pts = i.pts.map((p) => [p[0] + dx, p[1] + dy, p[2]]); if (i.polys) i.polys = i.polys.map((poly) => poly.map((p) => [p[0] + dx, p[1] + dy])); }
      delete i.moving; delete i.off;
    }
    if (nb && page() === pg) renderBase();
    settle();
  };
  // 不演动画（墨水屏 / 减少动态效果）：直接落到终点，残影照留（front1-18）
  if (still()) { finish(); return true; }
  movers.forEach((i) => { i.moving = true; i.off = [0, 0]; });
  renderBase();
  await new Promise((resolve) => {
    settle = resolve;
    const t0 = performance.now();
    anims.add(finish);
    const step = (now) => {
      if (done) return;
      if (ok && !ok()) return finish();   // 回合已停止 / 已离开：直接落到终点
      const f = Math.max(0, Math.min(1, (now - t0) / dur));   // 帧时间戳可能比 t0 还早（见 animateItem）：不让进度倒退
      let added = false;
      while (next < nTrail && next / nTrail <= f) { ghostAt(next++ / nTrail); added = true; }
      if (f >= 1) return finish();
      const off = pos(ease(f));
      movers.forEach((i) => (i.off = off));
      if (nb && page() === pg) added ? renderBase() : present();
      requestAnimationFrame(step);
    };
    guard = setTimeout(finish, dur + 300);
    requestAnimationFrame(step);
  });
  return true;
}

function strokesFromEllipse(op, ghost, gid) {
  const cx = Number(op.cx) || 0, cy = Number(op.cy) || 0, rx = Math.max(2, Number(op.rx ?? op.r) || 40), ry = Math.max(2, Number(op.ry ?? op.r) || rx);
  const pts = [], a0 = -2.2 + Math.random() * 0.6, over = op.dashed ? 0 : 0.18;
  const step = Math.min(0.05, 4 / Math.max(rx, ry));
  for (let t = 0; t <= Math.PI * 2 + over; t += step) {
    const k = 1 + 0.025 * Math.sin(t * 1.5 + a0);   // 手画的圆：不是完美的圆，首尾略错开
    pts.push([cx + rx * k * Math.cos(a0 + t), cy + ry * k * Math.sin(a0 + t)]);
  }
  const w = Math.max(0.8, Math.min(12, Number(op.width) || 3));
  const parts = op.dashed ? dashify(pts) : [pts];
  return parts.map((p) => strokeItem(humanize(p, 0.6), w, ghost, gid));
}

function strokesFromArrow(op, ghost, gid) {
  // 切线箭头：{"from":"moon","tangent":"earth","dir":"ccw","len":150} —— 方向由程序按几何算准
  if (op.tangent && typeof op.from === "string") {
    const m = findNamed(op.from), c = findNamed(String(op.tangent));
    if (!m || !c) return [];
    const rx = m.cx - c.cx, ry = m.cy - c.cy, d = Math.hypot(rx, ry) || 1;
    const s = op.dir === "cw" ? 1 : -1, ux = (-ry / d) * s, uy = (rx / d) * s;   // 屏幕坐标 y 向下：ccw 为逆时针
    const L = Math.max(30, Math.min(600, Number(op.len) || 150)), r0 = Math.max(m.rx, m.ry) + 6;
    op = { ...op, from: [m.cx + ux * r0, m.cy + uy * r0], to: [m.cx + ux * (r0 + L), m.cy + uy * (r0 + L)] };
  }
  const ends = resolveEnds(op.from, op.to);
  if (!ends) return [];
  const [A, B] = ends;
  const x1 = A.x, y1 = A.y, x2 = B.x, y2 = B.y;
  const a = Math.atan2(y2 - y1, x2 - x1), hl = 18;
  const l = [x2 - hl * Math.cos(a - 0.45), y2 - hl * Math.sin(a - 0.45)];
  const r = [x2 - hl * Math.cos(a + 0.45), y2 - hl * Math.sin(a + 0.45)];
  return [
    ...strokesFromPath(`M ${x1} ${y1} L ${x2} ${y2}`, op.width || 3, ghost, gid, op.color, op.dashed),
    ...strokesFromPath(`M ${l[0]} ${l[1]} L ${x2} ${y2} L ${r[0]} ${r[1]}`, op.width || 3, ghost, gid, op.color),
  ];
}
function strokesFromCircle(op, ghost, gid) {
  const cx = op.x + op.w / 2, cy = op.y + op.h / 2, rx = op.w / 2 + 10, ry = op.h / 2 + 10;
  const pts = [], a0 = -2.3;
  for (let t = 0; t <= Math.PI * 2 + 0.35; t += 0.025) {
    const k = 1 + 0.05 * (t / (Math.PI * 2));   // 手绘圈：首尾错开一点
    pts.push([cx + rx * k * Math.cos(a0 + t), cy + ry * k * Math.sin(a0 + t), 0.55]);
  }
  return [strokeItem(pts, op.width || 2.5, ghost, gid, op.color)];
}

// 一笔画完的定稿：回到定稿态、画进底层缓存。正常收尾、「停止」、不演动画三种情况都走这里
function settleItem(it, onPage) {
  delete it.prog;
  changeSeq++;   // 纸上多了一样画完的东西：离开前的兜底保存据此知道还有没存的内容
  try { if (nb && page() === onPage) { drawItem(bctx, it); present(); } } catch (e) { console.warn("绘制失败", e); }
}

function animateItem(it, onPage, speedUp = 1, ok) {
  // 不演动画（墨水屏 / 减少动态效果）：这一笔直接呈现终态（front1-18）
  if (still()) { onPage.items.push(it); settleItem(it, onPage); return Promise.resolve(); }
  return new Promise((resolve) => {
    const total = it.t === "text" ? [...it.text].length : it.pts.length;
    let dur;
    if (it.t === "text") dur = Math.min(total * 75, 6000);
    else if (it.t === "fill") dur = 450;
    else { let L = 0; for (let i = 1; i < it.pts.length; i++) L += Math.hypot(it.pts[i][0] - it.pts[i - 1][0], it.pts[i][1] - it.pts[i - 1][1]); dur = Math.max(120, Math.min(L / 1.1, 2500)); }
    dur /= speedUp;
    it.prog = 0;
    onPage.items.push(it);
    const t0 = performance.now();
    let finished = false;
    // 收尾不依赖动画帧：窗口被遮挡/最小化/节能时浏览器会暂停 requestAnimationFrame，
    // 所以另设一个按时间触发的兜底，到点一定画完并继续下一个动作。
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(guard);
      anims.delete(finish);   // 「停止」/ 离开笔记本时由 cancelTurn 直接调用：这一笔立刻定稿
      settleItem(it, onPage);
      resolve();
    };
    anims.add(finish);
    const guard = setTimeout(finish, dur + 300);
    const step = (now) => {
      if (finished) return;
      if (ok && !ok()) return finish();   // 回合已停止 / 已离开：不再往下画
      try {
        // 帧的时间戳有可能比落笔时记下的 t0 还早：机器忙、主线程落后一整帧时，下一帧的时间戳落在 t0 之前。
        // 这时进度是负数，会去画「第 -n 个点」，整笔被异常提前结束（walk-26）。所以进度夹在 0–1 之间。
        const f = Math.max(0, Math.min(1, (now - t0) / dur));
        if (f >= 1) return finish();
        it.prog = f * total;
        if (nb && page() === onPage) present();
        requestAnimationFrame(step);
      } catch (e) { console.warn("动画出错", e); finish(); }
    };
    requestAnimationFrame(step);
  });
}

function opToItems(op, ghost, gid) {
  let items;
  switch (op.op) {
    case "write": items = op.text ? [makeText(op, ghost, gid)] : []; break;
    case "path":
      if (!op.d) { items = []; break; }
      // 先上色（淡彩/实心/排线），再勾线：轮廓压在颜色上面，更像先铺色后描边的漫画
      items = [...(op.fill ? fillItems(op, ghost, gid) : []), ...(op.outline === false ? [] : strokesFromPath(String(op.d), op.width, ghost, gid, op.color, op.dashed))];
      break;
    case "arrow": items = strokesFromArrow(op, ghost, gid); break;
    case "ellipse": op = placeByRelation(op); items = [...(op.fill ? fillItems({ ...op, d: ellipseD(op) }, ghost, gid) : []), ...strokesFromEllipse(op, ghost, gid)]; break;
    case "circle": items = strokesFromCircle({ x: clampX(op.x), y: clampY(op.y), w: Number(op.w) || 100, h: Number(op.h) || 60, width: op.width, color: op.color }, ghost, gid); break;
    default: items = [];
  }
  // 同一个指令画出的笔画属于同一个"对象"，带上模型给的标签，方便它下回合引用
  const oid = uid(), label = typeof op.label === "string" ? op.label.slice(0, 40) : undefined;
  const name = typeof op.id === "string" ? op.id.slice(0, 30) : undefined;
  for (const it of items) { it.oid = oid; if (label) it.label = label; if (name) it.name = name; }
  return items;
}

// 圈：落在本回合自己写的字上时，按那段字实际排出来的位置重新套圈（模型估的位置常因换行、挪位而偏）；并且不出页面
function fitCircle(op, pg) {
  let box = [Number(op.x) || 0, Number(op.y) || 0, Number(op.w) || 100, Number(op.h) || 60];
  const area = (b) => Math.max(0, b[2]) * Math.max(0, b[3]);
  const inter = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1])];
  let best = null, bestA = 0;
  for (const it of pg.items) {
    if (it.t !== "text" || it.who !== "ai" || it.turn !== curTurn) continue;
    const a = area(inter(box, bboxOf(it)));
    if (a > bestA) { bestA = a; best = it; }
  }
  if (best && bestA > area(box) * 0.15) box = bboxOf(best).slice();
  box[0] = Math.max(20, box[0]); box[1] = Math.max(20, box[1]);
  box[2] = Math.min(box[2], W - 30 - box[0]); box[3] = Math.min(box[3], H - 30 - box[1]);
  return { ...op, x: box[0], y: box[1], w: box[2], h: box[3] };
}

async function drawOpItems(op, target, ghost, gid, speedUp, ok) {
  if (op.op === "circle") op = fitCircle(op, target);
  for (const it of opToItems(op, ghost, gid)) {
    if (ok && !ok()) return;   // 回合已停止 / 已离开：后面几笔不画了
    if (it.t === "text") placeText(it, target);
    await animateItem(it, target, (speedUp || 1) * (it.w < 1.5 ? 4 : 1), ok);
  }
}

// me：这一回合的代次（见「回合代次」）。每一步都先核对「还是同一个回合、同一本笔记本」——
// 核对不过就什么都不写：动作不会落到别的笔记本上，也不会在「停止」之后继续。
async function execOp(op, me) {
  if (!nb || gone(me)) return;
  const ok = me?.alive;
  switch (op.op) {
    case "see":
      if (op.text && !/^(开场|opening)$/i.test(op.text.trim())) { nb.log.push({ who: "see", text: op.text, at: Date.now() }); addSee(op.text); showSee(op.text); ix("read_result", { quote: op.text, trigger: lastTurnTrigger }); }
      setStatus(t("stWriting"), "busy");
      return;
    case "write": case "path": case "arrow": case "circle": case "ellipse": {
      if (op.op === "write" && op.text) nb.log.push({ who: "ai", text: op.text, at: Date.now() });
      await drawOpItems(op, page(), false, undefined, 1, ok);
      return;
    }
    case "draw": {
      const ill = op._ill || startIllustration(op, me);
      const target = page();
      let x = clampX(op.x ?? 80), y = clampY(op.y ?? 200);
      const spot = findSpot([x, y, ill.w, ill.h], target);
      if (spot) [x, y] = spot;
      const subject = String(op.subject || op.label || "");
      nb.log.push({ who: "ai", text: M().drew(subject), at: Date.now() });
      const label = String(op.label || subject).slice(0, 40);
      const hold = { id: uid(), t: "hold", who: "ai", kind: "hold", label, pts: [[x, y], [x + ill.w, y + ill.h]], created: Date.now() };
      target.items.push(hold);
      if (ill.entry) { ill.entry.pg = target; ill.entry.hold = hold; }   // 停止 / 离开时要把这个占位框撤掉
      renderBase();
      paintIllustration(ill, target, hold, x, y, label, me).catch((e) => console.warn("插画出错", e));   // 不等它画完
      return;
    }
    case "suggest": {
      const gid = uid(), target = page();
      const texts = (op.items || []).filter((s) => s.op === "write").map((s) => s.text);
      nb.log.push({ who: "ai", text: M().suggested + texts.join(" "), at: Date.now() });
      for (const sub of op.items || []) await drawOpItems(sub, target, true, gid, 1.6, ok);
      updateGhostBar();
      return;
    }
    case "move": {
      const target = page(), it = target.items.find((i) => i.name === op.id || i.uref === op.id);
      // 移动的动画可能很长：动画结束后再核对此刻还是同一回合同一本，才往交流记录里写（评审 A1）
      if (await moveObject(op, target, ok) && (!me || me.alive())) nb.log.push({ who: "ai", text: M().moved(it?.label || op.id), at: Date.now() });
      return;
    }
    case "newpage":
      nb.pages.push({ items: [] });
      goPage(nb.pages.length - 1);
      await pause(400);
      return;
    case "plan":
      nb.plan = { title: op.title || t("planDefault"), nodes: (op.nodes || []).map((n, i) => ({ id: n.id || "n" + (i + 1), name: n.name || "", status: n.status || "todo" })) };
      renderPlan();
      return;
    case "progress": {
      const n = nb.plan?.nodes.find((x) => x.id === op.id);
      if (n && ["todo", "doing", "done"].includes(op.status)) { n.status = op.status; renderPlan(); }
      return;
    }
    case "profile_note":
      if (op.text) nb.profileNotes.push(op.text);
      return;
  }
}

// ---------------- 建议墨迹 ----------------
function updateGhostBar() {
  const has = nb && page().items.some((i) => i.ghost && i.prog === undefined);
  $("#ghostBar").classList.toggle("hidden", !has && !draft);
}
$("#btnAccept").onclick = () => {
  ix("accept");
  if (roaming()) return finishDraft(true);
  const ghosts = page().items.filter((i) => i.ghost && i.prog === undefined);
  commitChange(ghosts, ghosts.map((g) => ({ ...g, id: uid(), ghost: false })));
  nb.log.push({ who: "sys", text: M().accepted, at: Date.now() });
};
$("#btnDismiss").onclick = () => {
  ix("dismiss");
  if (roaming()) return finishDraft(false);
  const ghosts = page().items.filter((i) => i.ghost && i.prog === undefined);
  commitChange(ghosts, []);
  nb.log.push({ who: "sys", text: M().dismissed, at: Date.now() });
};

// ---------------- 侧栏 / 翻页 ----------------
function renderPlan() {
  const el = $("#planView");
  if (!nb.plan?.nodes?.length) { el.innerHTML = '<p class="muted"></p>'; el.firstChild.textContent = t("planEmpty"); return; }
  const dot = { todo: "○", doing: "◐", done: "●" };
  el.innerHTML = `<div class="plan-title"></div><ol></ol>`;
  el.querySelector(".plan-title").textContent = nb.plan.title;
  const ol = el.querySelector("ol");
  for (const n of nb.plan.nodes) {
    const li = document.createElement("li");
    li.className = n.status;
    li.innerHTML = `<span class="dot">${dot[n.status] || "○"}</span><span></span>`;
    li.lastChild.textContent = n.name;
    ol.appendChild(li);
  }
}
function addSee(text) {
  const ul = $("#seeView");
  const li = document.createElement("li");
  li.textContent = text;
  ul.prepend(li);
  while (ul.children.length > 8) ul.lastChild.remove();
}
// 自由纸的「我读到」上主画面：大字浮层停 4.5 秒（侧栏照旧留档）。只在新回应时弹，重新打开笔记本时不逐条回放。
let seeToastTimer = null;
function showSee(text) {
  const el = $("#seeToast");
  if (!el || !text) return;
  el.textContent = t("seeOnPaper", text);
  el.classList.remove("hidden");
  clearTimeout(seeToastTimer);
  seeToastTimer = setTimeout(() => el.classList.add("hidden"), 4500);
}
function hideSee() { clearTimeout(seeToastTimer); $("#seeToast")?.classList.add("hidden"); }
function goPage(i) {
  if (roaming()) clearRoam();
  nb.pageIndex = Math.max(0, Math.min(nb.pages.length - 1, i));
  $("#pageNo").textContent = `${nb.pageIndex + 1} / ${nb.pages.length}`;
  renderBase(); updateGhostBar(); scheduleSave(); syncTurnBar();
}
$("#btnPrev").onclick = () => goPage(nb.pageIndex - 1);
$("#btnNext").onclick = () => goPage(nb.pageIndex + 1);
$("#btnAddPage").onclick = () => { nb.pages.push({ items: [] }); goPage(nb.pages.length - 1); };

// ---------------- 保存 ----------------
let saveTimer = null, savePromise = Promise.resolve();
let changeSeq = 0, savedSeq = 0, leaveSent = -1, lastSaveAt = 0, lastSaveFailed = false;
let flushedSeq = -1, inFlight = null, saveRev = 0, nbGone = false, failStreak = 0, flushTimer = 0, finalSent = false;
//   changeSeq：纸上 / 本子里的内容改到第几次；savedSeq：服务端已经收到第几次（离开前的兜底保存据此判断还有没有没存的）
//   leaveSent：离开前的兜底已经为第几次改动发过请求；lastSaveAt：上一次发出保存的时刻；lastSaveFailed：最近一次保存没成功
//   flushedSeq：离开前的兜底保存发出时内容改到第几次——队列里比它旧的保存一律跳过（评审 A2）；
//   inFlight：正在路上的那一次保存；saveRev：存盘版本号（每次保存 +1）；nbGone：这本本子已经不在服务端；
//   failStreak：连续没存上的次数（回书架 / 合上时的出口据此判定，评审 A3）；finalSent：这一页关掉前的同步保存已经发过
// 存盘用的 JSON 不带动画的中间态（prog / moving / off）和插画占位框（hold）：它们只属于屏幕，写进文件、重新打开就成了坏东西
function serialize() {
  return JSON.stringify(nb, (k, v) => (k === "prog" || k === "moving" || k === "off" ? undefined : k === "items" && Array.isArray(v) ? v.filter((i) => i && i.t !== "hold") : v));
}
// 引导课笔记本不经保存管线，没有缩略图。书架上原本给它一张「暂无预览」的占位——进入演示后第一眼就是三张「暂无预览」，
// 像坏了。改成一张封面：科目小图（这里写死的线稿，不是用户内容）+ 科目名 + 「引导课」。
const COVER_ART = {
  gravity: '<svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="28" cy="44" r="11"/><ellipse cx="28" cy="44" rx="27" ry="14" transform="rotate(-18 28 44)" stroke-dasharray="4 4"/><circle cx="50" cy="33" r="4"/><path d="M53 29 L61 21"/></svg>',
  chemistry: '<svg viewBox="0 0 72 72" aria-hidden="true"><path d="M24 12 V31 L15 55 a5 5 0 0 0 5 7 H52 a5 5 0 0 0 5-7 L48 31 V12 M19 12 H53 M20 44 H52"/><circle cx="61" cy="17" r="3.5"/><circle cx="66" cy="27" r="2.5"/><path d="M28 50 h6 M31 47 v6"/></svg>',
  history: '<svg viewBox="0 0 72 72" aria-hidden="true"><path d="M16 16 H52 M19 23 H49 M24 23 V50 M36 23 V50 M44 23 V50 M18 50 H50 M13 58 H55"/></svg>',
};
const COVER_SUBJECT = { gravity: ["physics", "coverPhysics"], chemistry: ["chemistry", "coverChemistry"], history: ["history", "coverHistory"] };
function guideCover(b) {
  const [subject, nameKey] = COVER_SUBJECT[b.guide] || [];
  const box = document.createElement("span");
  box.className = "book-cover subject-" + subject;
  box.innerHTML = COVER_ART[b.guide];   // 只放这里写死的线稿
  const text = document.createElement("span"); text.className = "cv-text";
  const name = document.createElement("b"); name.className = "cv-name"; name.textContent = t(nameKey);
  const kind = document.createElement("span"); kind.className = "cv-kind"; kind.textContent = t(b.sharedLesson ? 'cpCover' : 'coverGuide') + " · " + b.pages + " " + t("coverPages");
  text.append(name, kind); box.appendChild(text);
  return box;
}
// 书架缩略图：把当前页缩成 240×320 的 JPEG（质量 0.6，约 10–30KB）写进 nb.thumbnail 随保存上传；
// 只给书架看，不参与任何 AI 上下文（snapshot / describeElements 都不读它）。
function makeThumb() {
  try {
    const pg = page();
    if (!pg || !pg.items.length) { delete nb.thumbnail; return; }
    const tw = 240, th = 320, c = document.createElement("canvas");
    c.width = tw; c.height = th;
    const g = c.getContext("2d");
    g.save();
    g.scale(tw / W, th / H);
    drawPaper(g);       // 不透明纸色底 + 横线（避免透明底变成黑图）
    for (const it of pg.items) if (it.prog === undefined && !it.moving) drawItem(g, it);
    g.restore();
    nb.thumbnail = c.toDataURL("image/jpeg", 0.6);
  } catch (e) { console.warn("缩略图生成失败", e); }
}
function saveNow(thumb = true) {
  clearTimeout(saveTimer);
  if (!nb || paperSession) return savePromise;
  if (thumb) makeThumb();
  return sendSave();
}
// 每次保存带一个只增不减的版本号 rev（打开时接着笔记本已有的往后数）：服务端据此拒收「比已存的旧」的保存。
// 离开前的兜底保存不走队列，可能比更早排队的保存先到；没有版本号的话，那份旧的后到就会把新的盖掉（评审 A2 的服务端一半）
function saveBody() { nb.rev = ++saveRev; return serialize(); }
// 把当前这本的内容排进保存队列：一次只发一个、按先后排队，后发的总是更新的那份，不会让旧内容盖掉新内容。
// 不阻塞绘制（请求是异步的；缩略图只在 saveNow() 里重画，抬笔就存和回合中的增量存都不重画）。
function sendSave() {
  if (nbGone || paperSession) return savePromise;   // 本子已经不在了：不再自动保存（walk-04）
  const me = nb, id = me.id, seq = changeSeq, body = saveBody();
  lastSaveAt = Date.now();
  const run = async () => {
    if (seq < flushedSeq) return "skipped";   // 比离开前已经发出的那份旧：再发只会把新的盖掉（评审 A2）
    try {
      const r = await fetch(`/api/notebooks/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body });
      if (r.ok) { if (changeSeq === seq) savedSeq = seq; return "ok"; }
      if (r.status === 404) { console.warn("保存失败", r.status); return "gone"; }
      if (r.status === 409 && (await r.json().catch(() => ({})))?.code === "stale_save") {
        // 服务端说这一版已经旧了（更新的那版先到了）：不算失败。把版本号对齐到服务端现存的，稍后用最新内容再存一次
        try { const cur = await (await fetch(`/api/notebooks/${id}`)).json(); saveRev = Math.max(saveRev, Number(cur?.rev) || 0); } catch {}
        return "stale";
      }
      console.warn("保存失败", r.status);
      return "failed";
    } catch (e) { console.warn("保存失败", e); return "failed"; }
  };
  savePromise = savePromise.then(() => (inFlight = run())).then((result) => {
    if (result === "ok") saveOk();
    else if (result === "gone") notebookGone();
    else if (result === "stale") scheduleSave();
    else if (result !== "skipped" && savedSeq !== seq) saveFailedNotice(me);   // 这一份数据里没有服务端还没收到的改动时，存不上也不必惊动学习者
    return result;
  });
  return savePromise;
}
// 保存没成功不能只进控制台（front1-21）：界面照常能写，下一次改动会自动再试；这里给人话，并在状态栏挂一个「再试一次」
function saveFailedNotice(me) {
  if (nb !== me) return;
  lastSaveFailed = true;
  failStreak++;
  setStatus(t("saveFailed"), "err", { label: t("retry"), run: () => saveNow() });
  saveFailShown = true;
  toast(t("saveFailedHint"), 6000);
}
// 存上了：把状态栏里「保存没成功」的那句和按钮撤掉——包括「仍然回书架」的出口（已经存上了，不该再让学习者以为会丢）
function saveOk() {
  lastSaveFailed = false;
  failStreak = 0;
  if (!saveFailShown) return;
  saveFailShown = false;
  for (const b of $("#status").querySelectorAll(".btn")) b.remove();
  if (!busy) setStatus(t("stYourTurn"));
}
// 保存时发现这本笔记本已经不在了（多半是在另一处被删除）：之后写在这一页上的内容不会保存。
// 停止自动保存、停下进行中的回合，说清楚发生了什么，并给回书架的路（walk-04）
function notebookGone() {
  if (nbGone || !nb) return;
  nbGone = true;
  clearTimeout(saveTimer); clearTimeout(flushTimer);
  cancelTurn(liveTurn, { silent: true });
  busy = false;
  setStatus(t("errNoNotebook") + " " + t("nbGoneHint"), "err", { label: t("backToShelf"), run: () => backToShelf(true) });
  toast(t("errNoNotebook") + " " + t("nbGoneHint"), 7000);
}
// 只是安排一次防抖保存；「内容真的变了」记在 afterChange / autosave / animateItem 里（changeSeq），
// 翻开笔记本、翻页这类不算：它们存不上时本子里并没有学习者没存的内容
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 800); }
// 回合进行中的增量保存（front1-03）：整回合只在结束时存一次的话，中途关页 / 崩溃就全丢。
// 每执行完一个动作看一眼，距上次保存满 2 秒就存一次（不重画缩略图——那是主线程上最贵的一步，会卡住正在画的动画）
function autosave() {
  changeSeq++;
  if (nb && Date.now() - lastSaveAt >= 2000) sendSave();
}
// 回书架 / 合上之前先存盘；本子里确有服务端还没收到的改动、又没存上，就先别走（改动都还在屏幕上，等存上再走）。
// 但不能把人困在笔记本里（评审 A3）：连续两次没存上、或者明摆着离线时，给一个明确的出口——「仍然回书架」，写明后果
async function saveBeforeLeave() {
  const dirty = savedSeq !== changeSeq;
  let r = await saveNow();
  if (r === "stale") r = await saveNow();   // 版本号刚对齐过：再用最新的存一次
  if (r !== "failed" || !dirty) return true;
  toast(t("saveFailedStay"), 6000);
  // 「再试一次」照旧留在第一个（存上了就撤掉整句）；「仍然回书架」是第二个按钮
  if (failStreak >= 2 || !navigator.onLine) {
    setStatus(t("saveFailedExit"), "err", { label: t("retry"), run: () => saveNow() }, { label: t("leaveAnyway"), run: () => backToShelf(true) });
    saveFailShown = true;
  }
  return false;
}
// 离开页面（刷新 / 关标签 / 点页面里的链接 / 切到别的应用）前，把服务端还没收到的改动立刻发出去（front1-03）。
// 实测（无头 Edge 159，每种 5–6 轮）：这里必须两道一起上，而且先 fetch、后同步请求——
//   fetch：关标签、跳到别的页、重载都送得到（重载时浏览器会直接拒绝同步请求）；很快的跳转上多半被掐断；
//   同步请求：专补那种很快的跳转；它只放在 pagehide 里（页面真的要走了），切到后台时不做，免得卡住界面。
//   超过 64KB 的请求体 fetch 带不了 keepalive（会被拒）：再补一道普通 fetch。
//   反过来先发同步请求再发 fetch 的话，重载时 fetch 会跟着丢。
// PUT 同一份内容是幂等的：两道都到了也只是多写一次同样的内容。
// 它不走保存队列，所以和队列里的保存可能乱序（评审 A2）：① 从这一刻起队列里更旧的保存一律跳过；② 页面还活着时（切到后台）
// 先等路上那一次保存落地再发，免得它比这份更晚到；③ 每份都带版本号 rev，服务端据此拒收旧的。
function flushOnLeave(final) {
  if (paperSession) { endStroke(); paperSession.stop(); return; }
  if (!nb || nbGone || savedSeq === changeSeq) return;   // 没有没存的改动：不动已经排好的防抖保存（那一次负责刷新缩略图）
  clearTimeout(saveTimer);
  flushedSeq = Math.max(flushedSeq, changeSeq);
  clearTimeout(flushTimer);
  const send = () => {
    if (finalSent || !nb || nbGone) return;
    const id = nb.id, body = saveBody(), opts = { method: "PUT", headers: { "Content-Type": "application/json" }, body };
    if (leaveSent !== changeSeq) {   // 同一份内容只发一次 fetch：转隐藏时发过，紧接着的 pagehide 就不重发
      leaveSent = changeSeq;
      try { fetch(`/api/notebooks/${id}`, { ...opts, keepalive: true }).catch(() => {}); } catch {}
      if (new Blob([body]).size > 60000) { try { fetch(`/api/notebooks/${id}`, opts).catch(() => {}); } catch {} }
    }
    if (!final || lastSaveFailed || !navigator.onLine) return;   // 上一次就没存上 / 明显离线：同步请求只会在那儿干等
    try { const x = new XMLHttpRequest(); x.open("PUT", `/api/notebooks/${id}`, false); x.setRequestHeader("Content-Type", "application/json"); x.send(body); } catch (e) { console.warn("离开前的保存没发出去", e); }
  };
  if (final) { finalSent = true; send(); return; }   // 页面就要走了：等不了，立刻发最新的
  // 等路上那一次保存最多 800ms：等不到也照发——切到后台后页面随时可能被系统收走，不能一直等
  Promise.race([Promise.resolve(inFlight).catch(() => {}), new Promise((r) => { flushTimer = setTimeout(r, 800); })]).then(send);
}
window.addEventListener("pagehide", () => flushOnLeave(true));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushOnLeave(false); });

// ---------------- 把这次作答记下来（DECISIONS 2 的界面一半，learn-15）----------------
// 只有学生亲手点了入口、选好知识点和自评、再点「记下来」，才会向课堂自评接口发一次请求（入账规则见 lib/evidence.mjs 的 appendClassroomSelf）。
// 课堂回合本身——包括演示回放——不写任何证据（红线 4）；载入、保存、回书架这些既有路径都不碰这一段。
// 记的是一条「课堂自评」：自述分量，不能单独达到「基本掌握」——提示里如实说，并指向地图。
// 知识点只能选知识库里已有的（接口按知识点编号入账）。笔记本自己的学习路径是模型写的几句短话，与知识库没有固定的对应关系，
// 所以只在「进行中」那一步恰好能对上唯一一个知识点时替学生先选好；对不上或有歧义就留空让他自己选——账本只追加，记错了改不回来，不替他猜。
const REC_NOTE_MAX = 500;
const REC_RATING = { not_yet: "recNotYet", getting_there: "recGetting", explain: "recExplain" };
const REC_ERR = { notebook_id_invalid: "recErrNotebook", notebook_not_found: "recErrNotebook", node_not_found: "recErrNode", self_rating_invalid: "recErrRating", note_too_long: "recErrNoteLong", unsafe_text: "recErrNoteUnsafe" };
const REC_SUBJECT = { chemistry: "coverChemistry", cross: "recSubCross", history: "coverHistory", physics: "coverPhysics" };
const REC_KIND = { method: "recKindMethod", misconception: "recKindMis" };
const REC_TYPE_ORDER = { concept: 0, method: 1, misconception: 2 };
let nbOpenedAt = 0;        // 这本笔记本这次打开的时刻（记在 openNotebook 里）
let recSeq = 0;            // 每次打开对话框领一个号：关框之后才回来的旧响应一律丢弃
let recSaving = false;
const recNorm = (s) => String(s || "").toLowerCase().replace(/\s+/g, "");
// 学习路径里「进行中」的一步能对上唯一一个知识点时，返回那个知识点：知识点的标题或别名（至少 4 个字，免得「模型」「机制」这类短词乱对）
// 完整出现在这一步的名字里。对不上、或对上不止一个，返回 null
function pickRecNode(planNodes, nodes) {
  const step = (planNodes || []).find((n) => n?.status === "doing");
  if (!step?.name) return null;
  const name = recNorm(step.name);
  const hit = (nodes || []).filter((n) => [n.title, ...(Array.isArray(n.aliases) ? n.aliases : [])].some((s) => { const v = recNorm(s); return v.length >= 4 && name.includes(v); }));
  return hit.length === 1 ? hit[0].id : null;
}
// 「这次作答」的回合号：这次打开后发生过回合，就用当前回合号；否则用纸上最近一回合留下的号（元素上的 turn 随本子保存，
// 所以重新打开后仍认得「还是那一次作答」，服务端按重复处理，不会把同一次作答记两遍）；纸上从来没有回合，就按这次打开算一个
function recTurn() {
  let last = 0;
  for (const pg of nb.pages || []) for (const it of pg.items || []) if (it?.who === "ai" && Number(it.turn) > last) last = Number(it.turn);
  const cur = Math.max(curTurn >= nbOpenedAt ? curTurn : 0, last);
  return cur > 0 ? String(cur) : `open-${nbOpenedAt}`;
}
const recRating = () => $("#dlgRecord").querySelector("input[name=recRating]:checked")?.value || "";
const recState = (msg, err = false) => { const el = $("#recState"); el.textContent = msg || ""; el.classList.toggle("err", err); };
function syncRecSubmit() {
  $("#recSubmit").disabled = recSaving || $("#recNode").disabled || !$("#recNode").value || !recRating();
}
async function openRecord() {
  if (!nb || paperSession || $("#dlgRecord").open || $("#notebook").classList.contains("hidden")) return;
  const seq = ++recSeq;
  for (const r of $("#dlgRecord").querySelectorAll("input[name=recRating]")) r.checked = false;   // 自评不替学生选
  $("#recNote").value = "";
  recState("");
  $("#recRetry").classList.add("hidden");
  $("#recDoing").classList.add("hidden");
  const sel = $("#recNode");
  sel.replaceChildren(new Option(t("recLoading"), ""));
  sel.disabled = true;
  syncRecSubmit();
  $("#dlgRecord").showModal();
  await loadRecNodes(seq);
}
// 知识点列表：只读自学习地图接口。取不到时说清并给「再试一次」，这期间不能提交
async function loadRecNodes(seq) {
  let data = null, err = "";
  try { data = await api("/api/graph"); }
  catch (e) { err = shown(e); }
  if (seq !== recSeq) return;   // 对话框关了又开过：这是上一次的响应
  if (!data) {
    recState(err, true);
    $("#recNode").replaceChildren(new Option(t("recNodePick"), ""));
    $("#recRetry").classList.remove("hidden");
    syncRecSubmit();
    return;
  }
  renderRecNodes((Array.isArray(data.nodes) ? data.nodes : []).filter((n) => n && typeof n.id === "string" && n.id));
}
function renderRecNodes(nodes) {
  const en = getLang() === "en", sel = $("#recNode");
  const titleOf = (n) => (en && n.title_en) || n.title || n.id;
  sel.replaceChildren();
  const groups = new Map();   // 按学科分组，叫法与地图页一致；组内概念在前、方法居中、常见误解在后
  for (const n of nodes) {
    const key = REC_SUBJECT[n.subject] ? n.subject : "cross";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }
  for (const [key, list] of groups) {
    const g = document.createElement("optgroup");
    g.label = t(REC_SUBJECT[key]);
    for (const n of [...list].sort((a, b) => (REC_TYPE_ORDER[a.type] ?? 0) - (REC_TYPE_ORDER[b.type] ?? 0) || titleOf(a).localeCompare(titleOf(b), en ? "en" : "zh-CN"))) {
      g.append(new Option(titleOf(n) + (REC_KIND[n.type] ? ` · ${t(REC_KIND[n.type])}` : ""), n.id));
    }
    sel.append(g);
  }
  const pick = pickRecNode(nb?.plan?.nodes, nodes);
  if (!pick) sel.prepend(new Option(t("recNodePick"), ""));
  sel.value = pick || "";
  sel.disabled = false;
  const step = (nb?.plan?.nodes || []).find((n) => n?.status === "doing");
  $("#recDoing").classList.toggle("hidden", !step?.name);
  if (step?.name) $("#recDoing").textContent = t("recDoing", step.name);
  syncRecSubmit();
}
// 调课堂自评接口：失败按错误码翻成 i18n.js 里的人话（没有对应码的回落通用句），服务端原话只进控制台；连不上服务与 api() 同一句
async function postRecord(body) {
  let res;
  try { res = await fetch("/api/evidence/classroom", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch { throw userError(t("offlineHint")); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { console.warn("[record] 没有记下来", res.status, data?.code || "", data?.error || ""); throw userError(t(REC_ERR[data?.code] || "recErrGeneric")); }
  return data;
}
async function submitRecord() {
  if (recSaving || !nb || !$("#dlgRecord").open) return;
  const sel = $("#recNode"), nodeId = sel.value, rating = recRating();
  if (sel.disabled) return;
  if (!nodeId) return recState(t("recErrPick"), true);
  if (!REC_RATING[rating]) return recState(t("recErrRating"), true);
  const name = sel.selectedOptions[0]?.textContent || nodeId, book = nb;
  recSaving = true;
  syncRecSubmit();
  $("#recSubmit").textContent = t("recWorking");
  recState("");
  try {
    const r = await postRecord({ notebookId: book.id, nodeId, selfRating: rating, note: $("#recNote").value.trim().slice(0, REC_NOTE_MAX), turn: recTurn() });
    $("#dlgRecord").close(r.duplicate ? "duplicate" : "recorded");
    if (r.duplicate) toast(t("recDup"), 6000);
    else {
      const msg = t("recDone", name, t(REC_RATING[rating]));
      toast(msg, 9000);
      // 状态栏挂一个「去地图看」。它要离开这本笔记本，所以与回书架走同一道门：先存盘，没存上就先别走（saveBeforeLeave 会说清）。
      // 回合进行中、或正显示保存失败的提示时不抢状态栏
      if (nb === book && !busy && !saveFailShown) setStatus(msg, "", { label: t("seeMap"), run: () => saveBeforeLeave().then((ok) => { if (ok) location.href = "map.html?lang=" + getLang(); }) });
    }
  } catch (e) { recState(shown(e), true); }
  finally { recSaving = false; $("#recSubmit").textContent = t("recSubmit"); syncRecSubmit(); }
}
$("#btnRecord").onclick = () => openRecord();
$("#recCancel").onclick = () => $("#dlgRecord").close("cancel");
$("#recSubmit").onclick = () => submitRecord();
$("#dlgRecord form").addEventListener("submit", (e) => e.preventDefault());   // 只有「记下来」那一颗按钮会提交
$("#recNode").addEventListener("change", syncRecSubmit);
for (const r of $("#dlgRecord").querySelectorAll("input[name=recRating]")) r.addEventListener("change", syncRecSubmit);
$("#recRetry").onclick = () => {
  const seq = ++recSeq;
  $("#recRetry").classList.add("hidden");
  recState("");
  $("#recNode").replaceChildren(new Option(t("recLoading"), ""));
  $("#recNode").disabled = true;
  syncRecSubmit();
  loadRecNodes(seq);
};

// ---------------- 书架 ----------------
// 最近删除：以 Dynabook 这边的回收站为准（DECISIONS 4；接口见 routes/notebooks.mjs，文件布局与保留期见 lib/trash.mjs）——
// 删除 = 整本挪进回收站，保留 30 天、不限本数。这里只做列表 / 恢复 / 彻底删除，都走服务端接口，证据账本一律不碰。
// 以前副本存在浏览器本地存储（dyna.trash）：大笔记本存不下就被永久删除、旧的被悄悄挤掉，确认框却写「7 天内可恢复」（walk-05）。
// 现在不再往那里写；以前留下的旧副本只在这台浏览器里、删除后 7 天内有效——仍然列出来、仍然可以恢复，恢复一本就从本地删掉一本。
const TRASH_KEY = "dyna.trash", TRASH_LOCAL_DAYS = 7, TRASH_KEEP_DAYS = 30, DAY_MS = 86400000;
const trashLocale = () => (getLang() === "en" ? "en-US" : "zh-CN");
const daysLeft = (at, days) => Math.max(1, Math.ceil((at + days * DAY_MS - Date.now()) / DAY_MS));
function readTrash() {   // 只读：以前留在本地存储的旧副本（顺带清掉过了 7 天的）
  let arr = [];
  try { arr = JSON.parse(localStorage.getItem(TRASH_KEY) || "[]"); } catch { arr = []; }
  if (!Array.isArray(arr)) arr = [];
  const now = Date.now();
  const kept = arr.filter((x) => x && typeof x.id === "string" && x.nb && typeof x.deletedAt === "number" && now - x.deletedAt < TRASH_LOCAL_DAYS * DAY_MS);
  if (kept.length !== arr.length) dropLocalTrash(kept);
  return kept;
}
function dropLocalTrash(keep = []) { try { localStorage.setItem(TRASH_KEY, JSON.stringify(keep)); } catch {} }
let trashList = null;      // 服务端回收站的列表；null = 还没取到（正在取，或取不到，见 trashErr）
let trashErr = null;       // 列表没取到的原因（已经翻成界面语言）
let trashSeq = 0;
// 取回收站列表。失败不抛：连不上服务回 offlineHint，其它回「列表没有取到」——书架上的条数角标与对话框各有各的说法
async function fetchTrash() {
  let res;
  try { res = await fetch("/api/trash"); }
  catch { return { list: null, err: t("offlineHint") }; }
  if (!res.ok) { console.warn("[trash] 列表没有取到", res.status); return { list: null, err: t("trashListFailed") }; }
  const list = await res.json().catch(() => null);
  if (!Array.isArray(list)) return { list: null, err: t("trashListFailed") };
  return { list: list.filter((x) => x && typeof x.id === "string" && x.id), err: null };
}
const setTrashCount = (n) => { $("#trashCount").textContent = n ? ` (${n})` : ""; };
async function updateTrashCount() {
  const { list } = await fetchTrash();
  if (!list) return;   // 没取到：角标不动，不惊动学习者（打开对话框时会说清）
  setTrashCount(list.length + readTrash().length);
}
// 回收站接口与删除笔记本：失败时按状态码 / 错误码翻成 i18n.js 里的人话（界面语言）。不用服务端那句——它按配置语言给，可能与界面语言不同；
// 认不出的回落通用句。连不上服务与 api() 同一句
async function trashApi(path, opts, fail) {
  let res;
  try { res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts, body: opts.body && JSON.stringify(opts.body) }); }
  catch { throw userError(t("offlineHint")); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = fail(res.status, data);
    if (!msg) return { ok: false, missing: true };   // fail 回空串 = 不算出错（比如这一条已经不在回收站里了）
    console.warn("[trash]", path, res.status, data?.code || "", data?.error || "");
    throw userError(msg);
  }
  return data;
}
// 重新取回收站列表并画出来。after：取到之后留在框里的那句话（刚恢复 / 彻底删除完的结果）
async function loadTrash(after = null) {
  const seq = ++trashSeq;
  const { list, err } = await fetchTrash();
  if (seq !== trashSeq) return;
  trashList = list; trashErr = list ? null : err;
  paintTrash(list ? after : null);
  if (list) setTrashCount(list.length + readTrash().length);
}
// 把回收站画出来：服务端的条目在前（「恢复」「彻底删除」），以前留在浏览器里的旧副本在后（只带「恢复」，贴着标签）。
// 还没取到列表时不显示「没有可恢复的笔记本」；没取到时给出原因和「再试一次」。msg：留在框里的那句话
function paintTrash(msg = null) {
  const ul = $("#trashList"), locale = trashLocale();
  ul.replaceChildren();
  const state = $("#trashState");
  state.textContent = msg?.msg || trashErr || "";
  state.classList.toggle("err", Boolean(msg?.err || (!msg && trashErr)));
  const btn = (label, cls, run) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn " + cls; b.textContent = label; b.onclick = () => run(b); return b; };
  const row = ({ title, deletedAt, days, tag = "", buttons }) => {
    const li = document.createElement("li");
    li.className = tag ? "trash-item local" : "trash-item";
    const info = document.createElement("div");
    info.className = "trash-info";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const meta = document.createElement("span");
    meta.className = "muted";
    meta.textContent = t("deletedMeta", new Date(deletedAt).toLocaleString(locale), daysLeft(deletedAt, days));
    info.append(strong, meta);
    if (tag) { const s = document.createElement("span"); s.className = "trash-tag"; s.textContent = tag; info.append(s); }
    const box = document.createElement("span");
    box.className = "trash-btns";
    for (const b of buttons) box.append(b);
    li.append(info, box);
    ul.append(li);
  };
  for (const it of trashList || []) row({ title: it.title || "", deletedAt: Date.parse(it.deletedAt) || Date.now(), days: TRASH_KEEP_DAYS, buttons: [btn(t("restore"), "btn-restore", (b) => restoreTrash(it, b)), btn(t("purge"), "btn-purge", (b) => purgeTrash(it, b))] });
  const local = readTrash();
  if (local.length) {
    const note = document.createElement("li");
    note.className = "trash-local-note muted";
    note.textContent = t("trashLocalNote");
    ul.append(note);
    for (const it of local) row({ title: it.title || it.nb.title || "", deletedAt: it.deletedAt, days: TRASH_LOCAL_DAYS, tag: t("trashLocalTag"), buttons: [btn(t("restore"), "btn-restore", (b) => restoreLocalTrash(it, b))] });
  }
  $("#trashEmpty").classList.toggle("hidden", !(trashList && !local.length && !trashList.length));
  $("#btnTrashClear").disabled = !(trashList?.length || local.length);
  $("#btnTrashRetry").classList.toggle("hidden", !trashErr);
}
// 恢复（服务端回收站）：笔记本按原来的编号回到书架。书架上已经有同一本时服务端不覆盖（409 restore_conflict），说清怎么办；
// 这一条已经不在回收站里（404）也说清。两种情况列表都会重取一遍
async function restoreTrash(it, btn) {
  if (btn) btn.disabled = true;
  try {
    await trashApi(`/api/trash/${encodeURIComponent(it.id)}/restore`, { method: "POST" }, (status, data) => (status === 409 || data?.code === "restore_conflict" ? t("restoreConflict") : status === 404 ? t("trashGone") : t("trashRestoreFailed")));
    await loadTrash({ msg: t("restored", it.title || "") });
  } catch (e) { await loadTrash({ msg: shown(e), err: true }); }
  loadShelf();   // 书架上可能多了一本
}
// 彻底删除：先问一次（写明无法恢复），确认后才删。删不成（500）留着这一条并说明
async function purgeTrash(it, btn) {
  if (!confirm(t("confirmPurge", it.title || ""))) return;
  if (btn) btn.disabled = true;
  try {
    await trashApi(`/api/trash/${encodeURIComponent(it.id)}`, { method: "DELETE" }, (status) => (status === 404 ? t("trashGone") : t("purgeFailed")));
    await loadTrash({ msg: t("purged", it.title || "") });
  } catch (e) { await loadTrash({ msg: shown(e), err: true }); }
}
// 恢复以前留在浏览器里的旧副本：走数据导入（按原编号）。书架上已经有同一本时导入接口自己会跳过、不覆盖，旧副本也留着
async function restoreLocalTrash(item, btn) {
  if (btn) btn.disabled = true;
  try {
    const r = await api("/api/data/import", { method: "POST", body: { schema: "dynabook-backup", version: 1, notebooks: [item.nb] } });
    if (!r.notebooks?.imported) return paintTrash({ msg: t("restoreSkipped"), err: true });
    dropLocalTrash(readTrash().filter((x) => x.id !== item.id));
    paintTrash({ msg: t("restored", item.title || item.nb.title || "") });
    setTrashCount((trashList || []).length + readTrash().length);
    loadShelf();
  } catch (e) { console.warn("[restore]", e); paintTrash({ msg: t("trashRestoreFailed"), err: true }); }
}
async function deleteNotebook(b, title = b.title) {
  if (!confirm(t("confirmDelete", title))) return;
  try {
    // 整本由服务端挪进回收站（保留 30 天、不限本数）；这里不再往浏览器本地存储留副本
    await trashApi(`/api/notebooks/${b.id}`, { method: "DELETE" }, (status) => (status === 500 ? t("deleteFailed") : t("failGeneric")));
    toast(t("deletedToTrash", title), 6000);
  } catch (e) { toast(shown(e), 6000); }
  loadShelf();
}
$("#sortSel").onchange = () => { localStorage.setItem("dyna.shelfSort", $("#sortSel").value); loadShelf(); };
$("#btnTrash").onclick = () => { trashList = null; trashErr = null; trashSeq++; paintTrash(); $("#dlgTrash").showModal(); loadTrash().catch((e) => console.warn("[trash]", e)); };
$("#btnTrashClose").onclick = () => $("#dlgTrash").close();
$("#btnTrashRetry").onclick = () => { trashErr = null; paintTrash(); loadTrash().catch((e) => console.warn("[trash]", e)); };
$("#btnTrashClear").onclick = async () => {
  const items = trashList || [], local = readTrash();
  if (!items.length && !local.length) return;
  if (!confirm(t("confirmClearTrash"))) return;
  $("#btnTrashClear").disabled = true;
  let failed = 0;
  for (const it of items) {   // 一条一条删（没有「清空」接口）；已经不在了的（404）算删掉
    try { await trashApi(`/api/trash/${encodeURIComponent(it.id)}`, { method: "DELETE" }, (status) => (status === 404 ? "" : t("purgeFailed"))); }
    catch (e) { failed++; console.warn("[trash] 彻底删除没有成功", e); }
  }
  dropLocalTrash([]);
  await loadTrash(failed ? { msg: t("trashPartial"), err: true } : { msg: t("trashCleared") });
};
// 书架「整理」菜单（<details>）：电脑 / 平板常开、内容内联；手机收成弹出菜单——点外部或 Esc 关闭，选中一项后收起。
// 折叠偏好与导航壳无关，壳由 shell.js 监听 <body data-page> 自行装卸（见 openNotebook / backToShelf）。
const shelfMore = $("#shelfMore"), shelfPhone = matchMedia("(max-width: 768px)");
const syncShelfMore = () => { shelfMore.open = !shelfPhone.matches; };
shelfPhone.addEventListener?.("change", syncShelfMore); syncShelfMore();
shelfMore.addEventListener("click", (e) => { if (e.target.closest("#btnTrash") && shelfPhone.matches) shelfMore.open = false; });
shelfMore.addEventListener("change", () => { if (shelfPhone.matches) shelfMore.open = false; });
document.addEventListener("click", (e) => { if (shelfMore.open && shelfPhone.matches && !shelfMore.contains(e.target)) shelfMore.open = false; });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && shelfMore.open && shelfPhone.matches) { shelfMore.open = false; $("#shelfMoreBtn").focus(); } });

// 回架后排序可能改变。旧卡先移出点击区；若断线，仍可恢复这些卡片。
let shelfRequest = 0;
const shelfFallback = document.createDocumentFragment();
// 旧平板未必支持 AbortSignal.timeout。慢连接也要能结束等待并恢复书卡。
async function shelfRead(path) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try { return await api(path, { signal: controller.signal }); }
  finally { clearTimeout(timer); }
}
function finishShelfLoading() {
  $("#books").removeAttribute("aria-busy");
  $("#shelfLoading").classList.add("hidden");
}
async function loadShelf({ returning = false } = {}) {
  const request = ++shelfRequest;
  const books = $("#books");
  if (returning) {
    shelfFallback.append(...books.querySelectorAll(".book:not(.book-new)"));
    books.setAttribute("aria-busy", "true");
    $("#shelfLoading").classList.remove("hidden");
    $("#listWarn").classList.add("hidden");
  }
  // 连不上服务（典型场景：装成应用后忘了先双击「启动Dynabook.bat」）：书架骨架仍能从本机缓存打开，这里不能整条中断——
  // 照常套上界面语言并给一行看得懂的提示；笔记本列表与 AI 暂不可用，服务回来后刷新即恢复。
  let offline = false;
  let config;
  try { config = await shelfRead("/api/config"); }
  catch { offline = true; config = { provider: "minimax", providers: {}, lang: getLang(), mock: false, hasKey: false }; }
  if (request !== shelfRequest) return;
  cfg = config;
  // 界面语言与地图等页面同一套优先级：网址 ?lang > 本设备选过的语言 > 服务端配置。
  // 以前这里只认服务端配置：在地图 / 帮助页切过语言后，回到书架还是旧语言（红线 6：切换语言不得残留）。
  setLang(readPreferredLang(location.search, localStorage) || cfg.lang);
  $("#mockWarnText").dataset.i18n = cfg.mockLocked ? "mockWarn" : "demoWarn";   // --mock 启动（锁死）与运行时演示态的横幅文案不同
  // 手机上运行时演示态换一句短的（.only-narrow）；--mock 锁死时短句整个隐藏，各宽度都显示完整的 --mock 说明
  $("#mockWarnShort").classList.toggle("hidden", !!cfg.mockLocked);
  $("#mockWarnShort").classList.toggle("only-narrow", !cfg.mockLocked);
  $("#mockWarnText").classList.toggle("only-wide", !cfg.mockLocked);
  applyI18n();
  refreshLessonDrafts();
  for (const link of document.querySelectorAll(".lessons a,#openCannon")) link.search="?lang="+getLang();
  $("#mockWarn").classList.toggle("hidden", !cfg.mock);
  $("#btnExitDemo").classList.toggle("hidden", !!cfg.mockLocked);   // --mock 启动时演示态锁死，不给退出
  $("#keyWarn").classList.toggle("hidden", offline || cfg.hasKey || cfg.mock);
  $("#offlineWarn").classList.toggle("hidden", !offline);
  maybeOnboard();   // 首启引导（见下方「演示模式 / 首启引导」）
  // 列表取不到（瞬断 / 服务刚好断了）：不能显示成「没有笔记本」——留一行人话和「再试一次」，已有的书卡先不动（front1-12）。
  // 整个服务连不上时上面那句离线提示已经说明白了，不再叠一句
  const result = await shelfRead("/api/notebooks").catch(() => null);
  const list = Array.isArray(result) ? result : null;
  if (request !== shelfRequest) return;
  finishShelfLoading();
  $("#listWarn").classList.toggle("hidden", offline || Boolean(list));
  if (!list) { books.append(shelfFallback); return; }
  shelfFallback.replaceChildren();
  // 排序：最近更新（默认）/ 创建时间 / 标题，选择记在 localStorage
  const savedSort = localStorage.getItem("dyna.shelfSort");
  const sortKey = ["updated", "created", "title"].includes(savedSort) ? savedSort : "updated";
  $("#sortSel").value = sortKey;
  const sorted = [...list].sort((a, b) => {
    if (sortKey === "title") return String(a.title || "").localeCompare(String(b.title || ""), getLang() === "en" ? "en" : "zh-CN");
    const k = sortKey === "created" ? "createdAt" : "updatedAt";
    return String(b[k] || "").localeCompare(String(a[k] || ""));
  });
  books.querySelectorAll(".book:not(.book-new)").forEach((b) => b.remove());
  for (const b of sorted) {
    // 引导课本的卡片标题按界面语言取课名（与引导课页眉同出 courseFor）：以前用建本时存的标题，界面语言与本子语言不同时点进去对不上。
    // 普通笔记本仍用它自己的标题
    const title = (b.mode === "guide" && b.guide && courseFor(b.guide, getLang() === "en" ? "en" : "zh")?.title) || b.title;
    const el = document.createElement("div");   // 卡片外壳：里面是「打开」「删除」两颗真按钮（walk-12：以前删除叉是按钮里嵌的 span，键盘够不着）
    el.className = "book";
    const done = b.plan?.nodes?.filter((n) => n.status === "done").length || 0, total = b.plan?.nodes?.length || 0;
    el.innerHTML = `<button class="book-open" type="button"><span class="book-thumb" aria-hidden="true"></span><h4></h4><p></p><div class="meta"></div></button><button class="del" type="button"></button>`;
    const th = el.querySelector(".book-thumb");
    if (typeof b.thumbnail === "string" && /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(b.thumbnail)) {
      const img = document.createElement("img");
      img.src = b.thumbnail; img.alt = ""; img.decoding = "async"; img.loading = "lazy";
      th.appendChild(img);
    } else if (b.sharedLesson && Object.hasOwn(COVER_ART,b.lessonSubject)) {
      th.appendChild(guideCover({...b,guide:b.lessonSubject}));
    } else if (b.mode === "guide" && COVER_ART[b.guide]) {
      th.appendChild(guideCover(b));
    } else {
      th.classList.add("empty");
      const ph = document.createElement("span"); ph.textContent = t("blankNotebook"); th.appendChild(ph);
    }
    const del = el.querySelector(".del");
    del.textContent = "×";
    del.title = t("del"); del.setAttribute("aria-label", t("del"));
    del.onclick = () => deleteNotebook(b, title);
    if (title) el.title = title;   // 卡片上的标题可能折不下：悬停能看到全名（walk-31）
    el.querySelector("h4").textContent = title;
    el.querySelector("p").textContent = b.sharedLesson ? t(b.lessonVersion==='stage'?'cpStageHint':'cpResumeHint') : b.purpose;
    const date=new Date(b.updatedAt).toLocaleDateString(getLang() === 'en' ? 'en-US' : 'zh-CN');
    el.querySelector(".meta").textContent = b.sharedLesson ? t('cpWritten',b.writtenPages,b.pages,date) : t('meta',b.pages,done,total,date);
    el.querySelector(".book-open").onclick = () => openNotebook(b.id, b.sharedLesson);
    books.appendChild(el);
  }
  updateTrashCount();   // 「最近删除」上的条数：书卡画完之后再去取——不让这个请求排在列表前面，书架回来时卡片刷新得越快越好
}

// 快速连点两本时，只能由最后一次打开请求接管纸面。
let openRequest = 0;
async function openNotebook(id, sharedLesson = false) {
  if (nb) return;
  const request = ++openRequest;
  let book;
  try { book = await api(`/api/notebooks/${id}` + (sharedLesson ? '?lessonReader=1' : '')); }
  catch (e) {
    if (request !== openRequest) return;
    toast(shown(e), 5000); loadShelf(); return;   // 打不开时给提示并刷新书架（front1-11）
  }
  if (request !== openRequest) return;
  // 进入纸面后，不再让迟到的书架请求改界面语言、设置或卡片。下次回架重新取。
  ++shelfRequest;
  finishShelfLoading();
  cancelTurn(liveTurn, { leave: true, silent: true });   // 保险：换到另一本之前，上一本进行中的回合与后台插画一律作废（front1-01）
  nb = book;
  nbGone = false; failStreak = 0; finalSent = false; saveRev = Number(book.rev) || 0;   // 存盘状态跟着换本：版本号接着这本已有的往后数
  nbOpenedAt = Date.now();   // 这次打开的时刻：「把这次作答记下来」据此认出「这次打开后还没有新回合」（见下方 recTurn）
  if(nb.mode==="discovery"){location.href="discovery.html?id="+encodeURIComponent(id);return}
  if(nb.mode==="guide"){location.href="guide.html?id="+encodeURIComponent(id);return}
  $("#btnStop").classList.add("hidden");
  $("#btnReplay").classList.add("hidden");
  hideReplayWarn();
  pendingLasso = null;
  applyDevice(); setSide(false); resetZoom();
  $("#roamHelp").classList.toggle("hidden", !roaming());
  $("#flashWrap").classList.toggle("hidden", !roaming() || !cfg.flashAvailable || cfg.mock);
  $("#flashText").checked = !!cfg.flashAvailable && localStorage.getItem("dyna.flashVision") === "1";
  $("#flashText").onchange = e => {
    clearRoam();
    localStorage.setItem("dyna.flashVision",e.target.checked ? "1" : "0");
    setStatus(e.target.checked ? t("flashHint") : t("free"));
  };
  $("#notebook").classList.toggle("roaming", roaming());
  $("#btnRemix").classList.toggle("hidden", !roaming());
  $("#btnClose").title = t(roaming() ? "shelfTitle" : "closeNbTitle");
  $("#btnAsk .lbl").textContent = t(roaming() ? "join" : "ask");
  $("#btnAccept").classList.toggle("hidden", roaming());
  $("#btnAccept .lbl").textContent = t("accept");
  $("#btnDismiss .lbl").textContent = t(roaming() ? "drop" : "dismiss");
  $("#btnRemix .lbl").textContent = t("remix");
  nb.log ||= []; nb.profileNotes ||= []; nb.pages ||= [{ items: [] }];
  history.clear();
  hideSee();
  $("#shelf").classList.add("hidden");
  $("#notebook").classList.remove("hidden");
  document.body.dataset.page = "immersive-notebook";   // 进入沉浸态：导航壳卸下（shell.js 监听 data-page）
  if (nb.dialogueLesson) {
    clearTimeout(idleTimer); clearTimeout(saveTimer);
    setTool('pen');
    $('#notebook').classList.add('cp-active');
    $('#cpDock').hidden=$('#cpHeader').hidden=false;
    paperSession=mountPaper(book, {redraw:renderBase,resize,draw:drawItem,colors:COLORS,
      isWriting:()=>activePointer!==null, open:id=>openNotebook(id,true),leave:leaveLesson,onPhase:syncTurnBar});
    resize();
    syncTurnBar();
    return;
  }
  $("#nbTitle").textContent = nb.title;
  // 问月亮、轨道、卫星的笔记本也给出「牛顿大炮」入口：它讲的正是「一直掉却掉不到地上」（演示剧本的 moon 开场就落在这个话题上）
  $("#openCannon").classList.toggle("hidden",roaming() || !/引力|重力|牛顿|月亮|月球|轨道|卫星|gravit|newton|moon|orbit|satellite/i.test(nb.title+" "+nb.purpose));
  if (cfg.mock) $("#nbTitle").insertAdjacentHTML("beforeend", `<span class="mock-tag">${t("mockTag")}</span>`);
  $("#demoTag").classList.toggle("hidden", !cfg.mock);   // 标题里那枚小标签会被标题裁掉，改靠工具栏这枚「演示回放」徽标常驻
  $("#seeView").innerHTML = "";
  nb.log.filter((e) => e.who === "see").slice(-8).forEach((e) => addSee(e.text));
  renderPlan();
  setTool("pen");
  if (nb.replay) showReplayWarn(!cfg.mock && !cfg.hasKey); else hideReplayWarn();
  if (cfg.mock) setStatus(t("stMock"));   // 说明而不是出错：不用出错色（front1-25）
  else setStatus(cfg.hasKey ? t("stReady") : t("stNoKey"));
  resize();
  goPage(nb.pageIndex || 0);
  // 默认不自动开场：空本子打开后先显示「请写」任务句，等学生落笔并点「写好了」。演示 / 回归用 ?autostart=1 打开旧的开场回合。
  if (new URLSearchParams(location.search).get("autostart") === "1" && !roaming() && !nb.log.length && !nb.pages.some((p) => p.items.length)) aiTurn("start");
}

// 回书架。force：学习者点了「仍然回书架」（评审 A3）或本子已经不在了（walk-04）——先尽力再存一次，存不上也放行
function leaveLesson() {
  paperSession.destroy(); paperSession=null;
  $('#notebook').classList.remove('cp-active');
  $('#cpDock').hidden=$('#cpHeader').hidden=true;
  touches.clear();pinch=null;blockTouch=false;
  nb=null;
  hideSee();
  document.body.classList.remove('pen-down','zoomed');
  setSide(false);resetZoom();
  syncTurnBar();
  $('#notebook').classList.add('hidden');$('#shelf').classList.remove('hidden');
  document.body.dataset.page='learn';
  loadShelf({returning:true});
}
window.addEventListener('beforeunload',e=>{if(paperSession?.dirty){e.preventDefault();e.returnValue='';}});
async function backToShelf(force = false) {
  if (paperSession) return;
  if (roaming()) clearRoam();
  clearTimeout(idleTimer);
  // 离开这本笔记本：进行中的回合、后台插画一并作废，正在画的那一笔定稿——然后才存盘、才换界面（front1-01）
  const ctl = turnAbort;
  turnUserStopped = true;
  cancelTurn(liveTurn, { leave: true, silent: true });
  ctl?.abort();   // 掐掉还在回传的请求
  if (force) await Promise.race([saveNow().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);   // 尽力再存一次（最多等 1.5 秒），存不上也不拦
  // 没存上就先别走：改动都还在屏幕上（front1-21）
  else if (!nbGone && !(await saveBeforeLeave())) return;
  $("#btnStop").classList.add("hidden");
  $("#btnReplay").classList.add("hidden");
  hideReplayWarn();
  nb = null;
  hideSee();
  document.body.classList.remove("pen-down", "zoomed");
  setSide(false); resetZoom();
  syncStageNotice();
  syncTurnBar();
  $("#notebook").classList.add("hidden");
  $("#shelf").classList.remove("hidden");
  document.body.dataset.page = "learn";   // 回到书架态：导航壳装回
  loadShelf({ returning: true });
}
$("#btnBack").onclick = () => backToShelf();

$("#btnClose").onclick = async () => {
  if (roaming()) return backToShelf();
  if (busy) return toast(t("busyWait"));
  // 从没写过、也没有任何回合的本子：没什么可反思的，不调接口（省一次模型调用，也免得空内容覆盖档案）
  if (!(nb.log.length || nb.profileNotes.length)) return backToShelf();
  if (!(await saveBeforeLeave())) return;
  setStatus(t("stReflecting"), "busy");
  try {
    const r = await api(`/api/notebooks/${nb.id}/reflect`, { method: "POST" });
    toast(t("profileUpdated") + "\n" + r.changes.map((c) => "· " + c).join("\n"), 7000);
  } catch (e) {
    toast(t("profileFailed") + shown(e), 6000);
  }
  backToShelf();
};

// ---------------- 对话框 ----------------
$("#btnRoam").onclick = async () => {
  try {
    const book = await api("/api/notebooks", { method:"POST",
      body:{ mode:"roam", lang:getLang(), title:t("roam"), purpose:t("roamSub") } });
    await openNotebook(book.id);
  } catch (e) { toast(shown(e)); }
};
const guideMatch=matchGuide;
let guideChosen = false;   // 学习者是不是亲手选过笔记本的类型（walk-07）
$("#guideOffer select").addEventListener("change", () => { guideChosen = true; });
$("#dlgNew [name=purpose]").oninput=e=>{
  const topic=guideMatch(e.target.value);
  $("#guideOffer").classList.toggle("hidden",!e.target.value.trim());
  const en=getLang()==="en";   // 对话框里的选项文字跟界面语言，不再按「目的首字符是不是英文字母」猜（lang-01）
  $("#guideTitle").textContent=topic?(en?"Available · ":"可用资料 · ")+courseFor(topic,en?"en":"zh").title:"";
  const opts=$("#guideOffer select").options;
  opts[0].textContent=en?"Let the AI deskmate design an experiment":"让 AI 同桌现场设计互动";
  opts[1].hidden=!topic;
  // 配套资料没了、而选中的正是「动手探索」：退回默认的「普通笔记本」。以前是悄悄跳到「让 AI 同桌现场设计互动」，
  // 没 Key 的电脑上一路落到报错页（walk-07）。学习者亲手选过的，还要说一声
  if(!topic&&opts[1].selected){opts[2].selected=true;if(guideChosen)toast(t("guideOfferGone"),6000);}
  opts[1].textContent=topic==="gravity"?(en?"Sketch lab · Newton’s cannon":"动手探索 · 牛顿大炮"):(en?"Sketch lab · Explore":"动手探索 · 黑白互动笔记");
  opts[2].textContent=en?"Open notebook":"普通笔记本";
};
$("#btnNew").onclick = async () => {
  $("#guideOffer").classList.add("hidden");
  guideChosen = false;
  let prof;
  try { prof = await api("/api/profile"); } catch (e) { return toast(shown(e), 5000); }   // 连不上服务：给提示，而不是点了没反应（front1-11）
  $("#newProfileWrap").classList.toggle("hidden", Boolean(prof.text?.trim()));
  const f = $("#dlgNew form"); f.reset();
  $("#dlgNew").showModal();
};
$("#dlgNew").addEventListener("close", async () => {
  if ($("#dlgNew").returnValue !== "ok") return;
  const f = new FormData($("#dlgNew form"));
  try {
    const profileText = f.get("profile")?.trim();
    if (profileText) await api("/api/profile", { method: "POST", body: { text: t("profilePrefix") + profileText } });
    const guide=f.get("guide")==="yes"?guideMatch(f.get("purpose")):"";
    const created = await api("/api/notebooks", { method: "POST", body: { mode:f.get("guide")==="agent"?"discovery":undefined, guide, purpose: f.get("purpose"), motivation: f.get("motivation"), depth: f.get("depth"), lang: getLang() } });   // 笔记本语言跟界面语言：中文学生写「AI / F=ma…」开头的目的很常见，不能再因此把整本建成英文（lang-01）
    openNotebook(created.id);
  } catch (e) { toast(shown(e)); }
});

$("#btnProfile").onclick = async () => {
  let prof;
  try { prof = await api("/api/profile"); } catch (e) { return toast(shown(e), 5000); }   // 连不上服务：给提示，而不是点了没反应（front1-11）
  $("#profileText").value = prof.text || "";
  $("#profileAge").value = prof.age || "";
  $("#profilePref").value = prof.preference || "";
  // 历史条目有三种形状（server-06）：齐全的；合上笔记本追加的（没有摘要）；旧版本恢复过的（没有笔记本名与改动）。
  // 有改动就逐条列改动，没有就显示摘要——三种都能打开、都看得懂（以前第三种会让整个对话框打不开）
  $("#profileHistory").innerHTML = (Array.isArray(prof.history) ? prof.history : []).slice().reverse().map((h) => {
    const changes = Array.isArray(h?.changes) ? h.changes.filter((c) => typeof c === "string" && c.trim()) : [];
    const body = changes.length ? changes.map(escapeHtml).join("; ") : escapeHtml(String(h?.summary || "").trim());
    const book = String(h?.notebook || "").trim(), when = new Date(h?.at);
    return `<li>${isNaN(when) ? "" : when.toLocaleString() + " "}${book ? `《${escapeHtml(book)}》` : ""}${body ? (book ? ": " : "") + body : ""}</li>`;
  }).join("") || `<li>${t("none")}</li>`;
  $("#dlgProfile").showModal();
};
$("#dlgProfile").addEventListener("close", async () => {
  if ($("#dlgProfile").returnValue !== "save") return;
  try {
    await api("/api/profile", { method: "POST", body: { text: $("#profileText").value, age: $("#profileAge").value, preference: $("#profilePref").value } });
    toast(t("profileSaved"));
  } catch (e) { toast(t("profileFailed") + shown(e), 6000); }   // 没存上要说一声（front1-11）
});

// ---------------- 设置：数据备份 / 恢复（只调用 /api/data/*，不碰 Key 与模型配置） ----------------
let restoring = false;
$("#btnBackup").onclick = async () => {
  const state = $("#dataState");
  state.textContent = t("backupWorking");
  try {
    const r = await fetch("/api/data/export");
    if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
    const text = await r.text();
    if (JSON.parse(text).schema !== "dynabook-backup") throw new Error("unexpected export");
    const d = new Date(), p2 = (n) => String(n).padStart(2, "0");
    const name = `dynabook-backup-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}.json`;
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = name; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    const msg = t("backupDone", name, Math.max(1, Math.round(new Blob([text]).size / 1024)));
    state.textContent = msg; toast(msg);
  } catch (e) { console.warn("[backup]", e); state.textContent = t("backupFailed"); }
};
$("#btnRestore").onclick = () => { if (restoring) return; $("#restoreFile").value = ""; $("#restoreFile").click(); };
$("#restoreFile").onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file || restoring) return;
  const state = $("#dataState");
  const fail = (msg) => { state.textContent = msg; toast(msg, 5000); };
  if (file.size > 25 * 1024 * 1024) return fail(t("restoreTooBig"));
  state.textContent = t("restoreWorking");
  restoring = true;
  try {
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw Object.assign(new Error(t("restoreBadJson")), { user: true }); }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Object.assign(new Error(t("restoreBadJson")), { user: true });
    if (data.schema !== "dynabook-backup") throw Object.assign(new Error(t("restoreWrong")), { user: true });
    const res = await fetch("/api/data/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(friendlyError(out.error || `${res.status} ${res.statusText}`));
    const msg = t("restoreDone", out.notebooks?.imported || 0, out.evidence?.appended || 0, out.notes?.imported || 0, out.assignments?.imported || 0, out.masteryHistory?.imported || 0, Boolean(out.profile?.imported));
    state.textContent = msg; toast(msg, 6000);
    await loadShelf();     // 恢复后刷新书架（档案下次打开即读到新内容）
  } catch (err) { if (!err.user) console.warn("[restore]", err); fail(err.user ? err.message : t("restoreFailed")); }
  finally { restoring = false; e.target.value = ""; }
};

function fillProviderFields(id) {
  const P = cfg.providers[id], custom = id === "custom";
  // 「自定义接口」的名称跟着界面语言走（服务商表里只有中文名）
  const label = custom ? t("providerCustom") : P.label;
  $("#keyLabel").textContent = t("keyLabel", label);
  $("#keyState").textContent = P.hasKey ? t("keyOk", label) : t("keyMissing", label);
  $("#apiKey").value = "";
  // 模型：其余两家留空用默认；自定义接口没有默认，必填
  $("#modelLabel").dataset.i18n = custom ? "modelCustom" : "model";
  $("#modelLabel").textContent = t(custom ? "modelCustom" : "model");
  $("#modelName").placeholder = custom ? "" : P.defaultModel;
  $("#modelName").value = P.model === P.defaultModel ? "" : P.model;
  $("#baseURLWrap").classList.toggle("hidden", id !== "minimax");
  const region = P.baseURL === MM_URLS.intl ? "intl" : P.baseURL === MM_URLS.cn ? "cn" : "custom";
  $("#mmRegion").value = region;
  $("#baseURL").value = P.baseURL;
  $("#baseURL").classList.toggle("hidden", region !== "custom");
  $("#customURLWrap").classList.toggle("hidden", !custom);
  $("#customNote").classList.toggle("hidden", !custom);
  $("#customBaseURL").value = P.baseURL;
  // 「回应速度」只在服务商另有快模型时才起作用（front1-14 / walk-21）：没有快模型的服务商不给选，换成一句如实的说明，不承诺具体秒数
  const fast = Boolean(P.fastModel);
  $("#speedWrap").classList.toggle("hidden", !fast);
  $("#speedNote").classList.toggle("hidden", fast);
}
const MM_URLS = { intl: "https://api.minimax.io/anthropic", cn: "https://api.minimaxi.com/anthropic" };
$("#mmRegion").onchange = () => {
  const r = $("#mmRegion").value;
  $("#baseURL").classList.toggle("hidden", r !== "custom");
  if (r !== "custom") $("#baseURL").value = MM_URLS[r];
};
const openSettings = async () => {
  try { cfg = await api("/api/config"); }
  catch { return toast(t("offlineHint"), 6000); }   // 连不上服务时设置也读不到：给提示，而不是让点按没有反应
  $("#provider").value = cfg.provider;
  $("#langSel").value = cfg.lang;
  $("#effort").value = cfg.effort;
  $("#speed").value = cfg.speed || "fast";
  $("#eink").checked = EINK;
  fillProviderFields(cfg.provider);
  renderDemoRow();
  $("#settingsState").textContent = "";   // 上次没存上的那句不带到这一次
  $("#dlgSettings").showModal();
}
$("#provider").onchange = () => fillProviderFields($("#provider").value);
$("#btnSettings").onclick = openSettings;
$("#keyWarnLink").onclick = (e) => { e.preventDefault(); openSettings(); };

// ---------------- 演示模式 / 首启引导（第二轮阶段三） ----------------
// 进入演示：服务端只在没有任何 Key 时允许（有 Key 返回 409）。成功后重载书架，横幅与「演示回放」徽标随之出现
async function enterDemo() {
  if (cfg.hasKey) { toast(t("demoHasKey"), 5000); return loadShelf(); }
  try {
    const r = await api("/api/demo/enter", { method: "POST" });
    await loadShelf();
    toast(t(r.firstTime ? "demoEnteredFirst" : "demoEntered"), 6000);
  } catch (e) { toast(t("demoEnterFailed", shown(e)), 5000); }
}
// 退出演示：只关掉演示态；演示数据（三本引导课、示例证据）保留——账本只追加，提示里把这一点说清
async function exitDemo(msgKey = "demoExited") {
  try {
    await api("/api/demo/exit", { method: "POST" });
    await loadShelf();
    toast(t(msgKey), 6000);
    return true;
  } catch (e) { toast(t("demoExitFailed", shown(e)), 5000); }
}
$("#btnExitDemo").onclick = () => exitDemo();
$("#btnTryDemo").onclick = () => enterDemo();
$("#btnDemoExit").onclick = () => { $("#dlgSettings").close(); exitDemo(); };
// 设置里「演示模式」一行：开启 / 未开启；--mock 启动时锁死，不给退出
function renderDemoRow() {
  $("#demoState").textContent = t(cfg.mock ? (cfg.mockLocked ? "demoLocked" : "demoOn") : "demoOff");
  $("#btnDemoExit").classList.toggle("hidden", !cfg.demoActive || !!cfg.mockLocked);
}

// 首启引导：服务端还没有 config.json（firstRun）、没有 Key、且这台浏览器没引导过 → 弹三屏；?onboard=1 强制（截图 / 「重看引导」）
const ONBOARD_KEY = "dyna.onboarded";
let obStep = 0;
function maybeOnboard() {
  // 引导开着的时候书架又重取了一遍（典型：刚在卡片右上角换了语言）：按现在的界面语言把卡片重画，停在原来那一屏，不留半截（红线 6）
  if ($("#dlgOnboard").open) return renderOnboard(obStep);
  const qs = new URLSearchParams(location.search), forced = qs.get("onboard") === "1";
  if (!forced && (!cfg.firstRun || cfg.hasKey || localStorage.getItem(ONBOARD_KEY) === "1")) return;
  if (forced) { qs.delete("onboard"); window.history.replaceState(null, "", location.pathname + qs + location.hash); }   // 只弹这一次，之后的 loadShelf 不再弹（模块里的 history 是撤销记录，所以要写 window.history）
  renderOnboard(0);
  $("#dlgOnboard").showModal();
  $("#obNext").focus();
}
function renderOnboard(i) {
  obStep = i;
  $("#obNum").textContent = `${i + 1} / 3`;
  $("#obTitle").textContent = t(`ob${i + 1}Title`);
  const body = $("#obBody");
  body.replaceChildren();   // 文案一律 textContent，不拼 HTML
  const p = (key, cls) => { const el = document.createElement("p"); el.textContent = t(key); if (cls) el.className = cls; return el; };
  body.append(p(`ob${i + 1}Lead`));
  if (i === 0) {
    body.append($("#obFig").content.cloneNode(true));
    const ul = document.createElement("ul");
    ul.className = "ob-points";
    for (const [j, k] of ["a", "b", "c"].entries()) {
      const li = document.createElement("li");
      const n = document.createElement("span"); n.className = "n"; n.textContent = t(`obNum${j + 1}`);
      const box = document.createElement("div");
      const strong = document.createElement("strong"); strong.textContent = t(`ob1${k}T`);
      const span = document.createElement("span"); span.textContent = t(`ob1${k}D`);
      box.append(strong, span); li.append(n, box); ul.append(li);
    }
    body.append(ul);
    applyI18n(body);
  } else body.append(p(`ob${i + 1}Note`, "ob-note"));
  $("#obBack").classList.toggle("hidden", i === 0);
  const altKey = ["", "ob2ToKey", "ob3Skip"][i];
  $("#obAlt").classList.toggle("hidden", !altKey);
  $("#obAlt").textContent = altKey ? t(altKey) : "";
  $("#obNext").textContent = t(["obNext", "ob2Demo", "ob3Go"][i]);
}
$("#obBack").onclick = () => renderOnboard(Math.max(0, obStep - 1));
$("#obNext").onclick = () => {
  if (obStep === 0) return renderOnboard(1);
  if (obStep === 1) { $("#dlgOnboard").returnValue = "demo"; return $("#dlgOnboard").close(); }   // 进入演示
  $("#dlgOnboard").close();   // 去设置填 Key
  openSettings();
};
$("#obAlt").onclick = () => {
  if (obStep === 1) return renderOnboard(2);   // 想先填 Key
  $("#dlgOnboard").close();                    // 先不用，直接开始
};
$("#obSkip").onclick = () => $("#dlgOnboard").close();
$("#dlgOnboard").addEventListener("close", () => {
  try { localStorage.setItem(ONBOARD_KEY, "1"); } catch {}   // 任何离开方式（含 Esc）都算引导过
  if ($("#dlgOnboard").returnValue === "demo") enterDemo();
});
// 设置存盘：先把配置发给服务，存上了才关设置框。以前点「保存」框就先关了，存不上时那句人话只在提示条里一闪而过，
// 学习者看不清是哪一项要改（典型：换了接口地址却没带新的 Key），也没法当场改输入
let settingsSavedCfg = null, settingsSaving = false;   // settingsSavedCfg：刚存上的那一次服务端回的配置（close 事件里据此判断要不要退出演示态）
$("#dlgSettings").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "save") return;
  // 自定义接口三项必填（Key 以前存过的话可以留空）：没填全不让「保存」，免得存进去一个用不了的配置
  if ($("#provider").value === "custom") {
    const ok = /^https:\/\/\S+$/.test($("#customBaseURL").value.trim()) && $("#modelName").value.trim() && ($("#apiKey").value.trim() || cfg.providers?.custom?.hasKey);
    if (!ok) { e.preventDefault(); toast(t("customIncomplete"), 6000); return; }
  }
  e.preventDefault();   // 不让表单自己关框：存上了在下面关
  if (settingsSaving) return;
  const provider = $("#provider").value;
  const baseURL = (provider === "custom" ? $("#customBaseURL") : $("#baseURL")).value.trim();
  // 接口地址只认 https（front1-22）：以前填了 http 的地址会被服务端悄悄丢掉、回落到默认地址，界面却提示「设置已保存」。
  // 这里存之前就拦下，说清原因；框不关，对着改再点「保存」
  if (provider !== "anthropic" && baseURL && !/^https:\/\/\S+$/.test(baseURL)) {
    $("#settingsState").textContent = t("errBaseURLNotHttps");
    toast(t("errBaseURLNotHttps"), 6000);
    return;
  }
  settingsSaving = true;
  $("#settingsState").textContent = "";
  rememberLang($("#langSel").value);   // 语言下拉选的值同样记到本设备（没存上也记：界面语言照着刚选的切，不留半截，front1-11）
  const saved = await api("/api/config", { method: "POST", body: {
    lang: $("#langSel").value, provider, apiKey: $("#apiKey").value, model: $("#modelName").value.trim(), effort: $("#effort").value, speed: $("#speed").value,
    ...(provider !== "anthropic" ? { baseURL } : {}),
  } }).catch((e) => {
    // 没存上：设置框不关，这句人话写在框里（提示条在对话框后面，看不清），对着改输入再点「保存」；
    // 界面语言照着刚选的切，不留半截（front1-11）
    $("#settingsState").textContent = t("settingsSaveFailed") + shown(e);
    loadShelf();
    toast(shown(e), 6000);
    return null;
  });
  settingsSaving = false;
  if (!saved) return;
  settingsSavedCfg = saved;
  $("#dlgSettings").close("save");
});
// 关框之后的收尾（只有「保存」存上了才做：取消 / Esc 不动任何东西）
$("#dlgSettings").addEventListener("close", () => {
  if ($("#dlgSettings").returnValue !== "save") return;
  setEink($("#eink").checked);
  // 配好 Key 就退出演示态：服务端接下来按 Key 走真实模型（--mock 启动时演示态锁死，不退）
  if (settingsSavedCfg?.hasKey && cfg.demoActive && !cfg.mockLocked) return exitDemo("switchedToReal");
  loadShelf();
  toast(t("settingsSaved"));
});

function setEink(on) {
  EINK = on;
  localStorage.setItem("dyna.eink", on ? "1" : "0");
  document.body.classList.toggle("eink", on);
  if (nb) renderBase();
}
document.body.classList.toggle("eink", EINK);

function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
let toastTimer;
function toast(msg, ms = 3000) {
  const el = $("#toast"); el.textContent = msg; el.classList.remove("hidden");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add("hidden"), ms);
}

// 书架上的一键切换语言（界面语言；新建的笔记本也用这个语言）
$("#btnLang").onclick = async () => {
  const next = getLang() === "en" ? "zh" : "en";
  rememberLang(next);   // 记到本设备，再照旧存给服务端作默认值
  try { await api("/api/config", { method: "POST", body: { lang: next } }); }
  catch (e) { await loadShelf(); return toast(shown(e), 6000); }   // 连不上服务：界面语言照着本设备的选择切过去，并说明没存到服务端（front1-11）
  loadShelf();
};
// 首启引导是模态的，原先进了引导就换不了语言：卡片右上角也给一个，直接用书架上那一颗的做法（同一个键、同一套逻辑）。
// 它最后会让书架重取一遍——maybeOnboard 见引导开着，就按新的界面语言把卡片重画、停在原来那一屏（红线 6）
$("#obLang").onclick = () => $("#btnLang").onclick();
$("#btnListRetry").onclick = () => loadShelf();
$("#btnReplaySettings").onclick = () => openSettings();   // 没配 Key 的横幅里的「去设置」

const refreshLessonDrafts=lessonShelf(id=>openNotebook(id,true),()=>toast(t('offlineHint')));
applyDevice();
loadShelf();

// ---------------- 开发测试接口（地址带 ?dev=1 才开启）：用脚本模拟手写、手绘、圈问 ----------------
if (new URLSearchParams(location.search).has("dev")) {
  // 文字 → 手写笔画：把字渲染出来，细化成骨架，再沿骨架描成一笔一笔
  const textStrokes = (text, x0, y0, size = 40, font = '"Microsoft YaHei", sans-serif') => {
    const R = 2, lines = String(text).split("\n"), out = [];
    lines.forEach((line, li) => {
      const cv = document.createElement("canvas"), g = cv.getContext("2d");
      g.font = `${size * R}px ${font}`;
      const tw = Math.ceil(g.measureText(line).width) + 8, th = Math.ceil(size * R * 1.4);
      cv.width = tw; cv.height = th;
      g.font = `${size * R}px ${font}`; g.textBaseline = "top"; g.fillStyle = "#000"; g.fillText(line, 4, size * R * 0.15);
      const d = g.getImageData(0, 0, tw, th).data, img = new Uint8Array(tw * th);
      for (let i = 0; i < tw * th; i++) img[i] = d[i * 4 + 3] > 110 ? 1 : 0;
      // Zhang-Suen 细化
      const at = (x, y) => (x < 0 || y < 0 || x >= tw || y >= th ? 0 : img[y * tw + x]);
      for (let changed = true; changed; ) {
        changed = false;
        for (const pass of [0, 1]) {
          const del = [];
          for (let y = 1; y < th - 1; y++) for (let x = 1; x < tw - 1; x++) {
            if (!at(x, y)) continue;
            const p = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
            const B = p.reduce((a, b) => a + b, 0);
            let A = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) A++;
            if (B < 2 || B > 6 || A !== 1) continue;
            if (pass === 0 ? p[0] * p[2] * p[4] || p[2] * p[4] * p[6] : p[0] * p[2] * p[6] || p[0] * p[4] * p[6]) continue;
            del.push(y * tw + x);
          }
          if (del.length) { changed = true; for (const i of del) img[i] = 0; }
        }
      }
      // 沿骨架走成折线：先从端点出发，再处理剩下的环
      const N = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
      const nb8 = (x, y) => N.map(([dx, dy]) => [x + dx, y + dy]).filter(([a, b]) => at(a, b));
      const seen = new Uint8Array(tw * th);
      const walk = (x, y) => {
        const pts = [[x, y]]; seen[y * tw + x] = 1;
        for (;;) {
          const nx = nb8(x, y).find(([a, b]) => !seen[b * tw + a]);
          if (!nx) break;
          [x, y] = nx; seen[y * tw + x] = 1; pts.push([x, y]);
        }
        return pts;
      };
      const paths = [];
      for (const ends of [true, false]) for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        if (!at(x, y) || seen[y * tw + x]) continue;
        if (ends && nb8(x, y).length !== 1) continue;
        const p = walk(x, y); if (p.length > 2) paths.push(p);
      }
      // 按书写顺序排：先按字的位置从左到右，同一个字里从上到下；每笔从左/上端起笔
      const cell = size * R * 0.55;
      const box = (p) => { let x = Infinity, y = Infinity; for (const [a, b] of p) { x = Math.min(x, a); y = Math.min(y, b); } return [x, y]; };
      for (const p of paths) { const [a, b] = p[0], [c, d] = p[p.length - 1]; if (c + d * 0.5 < a + b * 0.5) p.reverse(); p.k = box(p); }
      paths.sort((p, q) => Math.floor(p.k[0] / cell) - Math.floor(q.k[0] / cell) || p.k[1] - q.k[1] || p.k[0] - q.k[0]);
      for (const p of paths) {
        const pts = p.filter((_, i) => i % 3 === 0 || i === p.length - 1).map(([px, py]) => [x0 + px / R, y0 + li * size * 1.4 + py / R]);
        out.push(pts);
      }
    });
    return out;
  };
  const userStroke = (pts) => ({ id: uid(), t: "stroke", who: "user", kind: "ink", w: 3.2, created: Date.now(),
    pts: pts.map(([x, y]) => [x + (Math.random() - 0.5) * 0.8, y + (Math.random() - 0.5) * 0.8, 0.5 + Math.random() * 0.1]) });
  const idle = () => new Promise((r) => { const tick = () => (busy ? setTimeout(tick, 300) : r()); tick(); });
  window.dyna = {
    // 手写一段字（学习者的红色新笔迹）
    write(text, x, y, size = 36) { commitChange([], textStrokes(text, x, y, size).map(userStroke)); clearTimeout(idleTimer); },
    // 录演示视频用：和 write / sketch / lasso 一样，但一笔一笔按手写速度画出来
    async inkAnim(strokes, msPerPt = 9) {
      for (const st of strokes) {
        const full = st.pts, step = Math.max(1, Math.ceil(full.length / 40));
        for (let k = 2; k <= full.length + step; k += step) { live = { ...st, pts: full.slice(0, Math.min(k, full.length)) }; requestPresent(); await new Promise((r) => setTimeout(r, msPerPt * step)); }
        live = null; commitChange([], [st]); clearTimeout(idleTimer);
        await new Promise((r) => setTimeout(r, 40));
      }
    },
    handWrite(text, x, y, size = 36) { return this.inkAnim(textStrokes(text, x, y, size).map(userStroke), 4); },
    handSketch(d) { return this.inkAnim(samplePath(d, 3).map((p) => userStroke(humanize(p, 1.2))), 5); },
    async handLasso(x, y, w, h) {
      const pts = []; for (let a = -2.3; a <= Math.PI * 2 - 2.1; a += 0.05) pts.push([x + w / 2 + (w / 2 + 8) * Math.cos(a), y + h / 2 + (h / 2 + 8) * Math.sin(a), 0.5]);
      const st = { id: uid(), t: "stroke", who: "user", kind: "lasso", w: 3, pts, created: Date.now() };
      for (let k = 2; k <= pts.length + 3; k += 3) { live = { ...st, pts: pts.slice(0, Math.min(k, pts.length)) }; requestPresent(); await new Promise((r) => setTimeout(r, 16)); }
      live = null; if (!roaming()) commitChange([], [st]);
      pendingLasso = [x, y, w, h]; aiTurn("lasso"); return "started";
    },
    // 手绘：SVG path，按 M 断成多笔
    sketch(d) { commitChange([], samplePath(d, 3).map((p) => userStroke(humanize(p, 1.2)))); clearTimeout(idleTimer); },
    // 圈问：在 (x,y,w,h) 画一个橙色虚线圈，然后让笔记本回应
    async lasso(x, y, w, h) {
      const pts = []; for (let a = -2.3; a <= Math.PI * 2 - 2.1; a += 0.05) pts.push([x + w / 2 + (w / 2 + 8) * Math.cos(a), y + h / 2 + (h / 2 + 8) * Math.sin(a), 0.5]);
      if (!roaming()) commitChange([], [{ id: uid(), t: "stroke", who: "user", kind: "lasso", w: 3, pts, created: Date.now() }]);
      pendingLasso = [x, y, w, h]; await idle(); await aiTurn("lasso");
    },
    async ask() { clearTimeout(idleTimer); await idle(); await aiTurn("ask"); },
    accept() { $("#btnAccept").click(); }, dismiss() { $("#btnDismiss").click(); },
    newPage() { $("#btnAddPage").click(); },
    // 直接把一段插画师输出（JSON Lines）画到 (x,y,w,h)，用来看画风
    paint(jsonl, x, y, w, h) {
      const ops = jsonl.split("\n").map(parseOp).filter(Boolean);
      const ill = { w, h, st: { done: true }, next: async () => ops.shift() || null };
      const hold = { id: uid(), t: "hold", who: "ai", kind: "hold", label: "test", pts: [[x, y], [x + w, y + h]] };
      page().items.push(hold);
      return paintIllustration(ill, page(), hold, x, y, "test");
    },
    // 把一段老师输出（JSON Lines）在新的一页上重放，用来比较不同模型的画面
    async replay(jsonl) {
      this.newPage();
      for (const op of jsonl.split("\n").map(parseOp).filter(Boolean)) if (op.op !== "plan" && op.op !== "progress") await execOp(op);
      return "done";
    },
    idle,
    elements: () => describeElements(),
    aiStrokes: () => page().items.filter((i) => i.who === "ai" && i.t === "stroke").length,   // 当前页上 AI 的笔画数
    animating: () => page().items.filter((i) => i.prog !== undefined || i.moving).length,    // 还画到一半的元素数
    parseOps,
    log: (n = 12) => nb.log.slice(-n).map((e) => `${e.who}: ${e.text}`).join("\n"),
    status: () => $("#status").textContent,
    busy: () => busy || drawing > 0,
    // 不等回应：发起后立刻返回（脚本里再轮询 busy()）
    go(kind = "ask") { clearTimeout(idleTimer); aiTurn(kind); return "started"; },
    goLasso(x, y, w, h) { this.lasso(x, y, w, h); return "started"; },
    page: () => nb.pageIndex,
  };
}
