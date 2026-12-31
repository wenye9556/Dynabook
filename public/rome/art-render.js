// public/rome/art-render.js
// 历史课矢量图渲染层（浏览器端 ESM，零依赖；顶层不访问 location/document，可被 Node 直接 import 做自检）。
// 数据来自 ./art.js：path 坐标在构建期（scripts/ink-svg.mjs）已烘焙好手抖，这里只做纯渲染。
//
// 对外接口：
//   artEnabled()                          ?romeart=0 时返回 false（旧位图回退开关）
//   hasArt(id)                            该 id 是否有矢量数据
//   artSVG(id, {animate})                 → SVG 字符串（role="img" + aria-label；animate 时 path 处于未落笔状态）
//   mountArt(container, id, {animate, onDone})
//                                         → {replay(), cancel(), el}；重复调用会取消旧动画并替换内容
//   drawArt(ctx, id, {x,y,w,h,progress,alpha})
//                                         Canvas 2D 按进度（0–1，按总笔长加权）绘制，供 timeline/stage 等叠图
//   artSlotHTML(id, alt)                  → `<span class="art-slot" data-art="…" role="img" aria-label="…"></span>`
//   hydrateArt(root=document, {animate})  挂载 root 内所有 [data-art] 占位（幂等，可重复调用）
import {getArt} from "./art.js";

const INK = "#181818";
const SVG_FONT = "var(--font-hand,'Segoe Print',KaiTi,STKaiti,cursive)";
const CANVAS_FONT = '"Segoe Print", KaiTi, STKaiti, "Kaiti SC", cursive';
const STYLE_ID = "art-render-style";
// 运行时只注入这一小段样式（不依赖各页 CSS 改造）。
const STYLE_TEXT = ".art-slot,.art-box{display:block;width:100%}.art-slot>svg,.art-box>svg{display:block;width:100%;height:auto}.art-box[hidden],.art-slot[hidden]{display:none}";
const DURATION = 2500; // 落笔动画总时长（ms），约 2.2–3 秒

const esc = s => String(s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

// ── 回退开关 / 数据查询 ─────────────────────────────────────────────────────────
export function artEnabled(){
  if(typeof location === "undefined") return true;
  try{ return new URLSearchParams(location.search).get("romeart") !== "0"; }catch{ return true; }
}
export function hasArt(id){
  return !!getArt(id);
}

// ── path 采样器：只支持绝对坐标 M/L/Q/C/Z（Q/C 展平成 ≤5px 的折线；同时用于动画计时与 canvas 绘制）──
const pathCache = new Map();
export function flattenPath(d){
  const key = String(d ?? "");
  const hit = pathCache.get(key);
  if(hit) return hit;
  const segs = [];
  let len = 0, cx = 0, cy = 0, sx = 0, sy = 0;
  const lineTo = (x, y) => {
    const l = Math.hypot(x - cx, y - cy);
    if(l > 1e-6){ segs.push([cx, cy, x, y, len, len + l]); len += l; }
    cx = x; cy = y;
  };
  const tokens = (key.match(/[MLQCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [])
    .map(v => /^[MLQCZ]$/i.test(v) ? v.toUpperCase() : Number(v));
  const isNum = v => typeof v === "number" && Number.isFinite(v);
  let i = 0, cmd = "";
  while(i < tokens.length){
    let t = tokens[i];
    if(typeof t === "string"){ cmd = t.toUpperCase(); i++; t = tokens[i]; }
    if(cmd === "Z"){
      if(cx !== sx || cy !== sy) lineTo(sx, sy);
      cx = sx; cy = sy; cmd = ""; continue;
    }
    if(cmd === "M"){
      if(!isNum(t) || !isNum(tokens[i + 1])) break;
      cx = sx = t; cy = sy = tokens[i + 1]; i += 2; cmd = "L"; continue;
    }
    if(cmd === "L"){
      if(!isNum(t) || !isNum(tokens[i + 1])) break;
      lineTo(t, tokens[i + 1]); i += 2; continue;
    }
    if(cmd === "Q"){
      const x1 = t, y1 = tokens[i + 1], x = tokens[i + 2], y = tokens[i + 3];
      if(![x1, y1, x, y].every(isNum)) break;
      i += 4;
      const x0 = cx, y0 = cy;
      const n = Math.max(2, Math.min(32, Math.ceil((Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x - x1, y - y1)) / 5)));
      for(let k = 1; k <= n; k++){
        const u = k / n, v = 1 - u;
        lineTo(v * v * x0 + 2 * v * u * x1 + u * u * x, v * v * y0 + 2 * v * u * y1 + u * u * y);
      }
      continue;
    }
    if(cmd === "C"){
      const x1 = t, y1 = tokens[i + 1], x2 = tokens[i + 2], y2 = tokens[i + 3], x = tokens[i + 4], y = tokens[i + 5];
      if(![x1, y1, x2, y2, x, y].every(isNum)) break;
      i += 6;
      const x0 = cx, y0 = cy;
      const n = Math.max(3, Math.min(48, Math.ceil((Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x - x2, y - y2)) / 5)));
      for(let k = 1; k <= n; k++){
        const u = k / n, v = 1 - u;
        lineTo(v * v * v * x0 + 3 * v * v * u * x1 + 3 * v * u * u * x2 + u * u * u * x,
               v * v * v * y0 + 3 * v * v * u * y1 + 3 * v * u * u * y2 + u * u * u * y);
      }
      continue;
    }
    break; // 未知命令：停止解析（数据由 ink-svg.mjs 生成，不会出现）
  }
  const out = {segs, length: len};
  pathCache.set(key, out);
  return out;
}

function parseViewBox(vb){
  const n = typeof vb === "string" ? vb.trim().split(/[\s,]+/).map(Number) : [];
  if(n.length !== 4 || n.some(v => !Number.isFinite(v)) || n[2] <= 0 || n[3] <= 0) return {x: 0, y: 0, w: 1000, h: 620};
  return {x: n[0], y: n[1], w: n[2], h: n[3]};
}

// 笔顺权重：按真实笔长加权（与 inkpen 的按长度落笔一致）；点/极短笔至少按线宽计，文字按字数×字号计。
function plan(art){
  const items = [];
  for(const s of art.strokes || []){
    const len = flattenPath(s[0]).length, w = s[1] ?? 3;
    items.push({kind: "stroke", weight: Math.max(len, 2 * w, 10)});
  }
  for(const l of art.labels || []){
    items.push({kind: "label", weight: Math.max(30, Array.from(String(l.text ?? "")).length * (l.size || 24) * .45)});
  }
  return items;
}

// ── SVG 字符串 ────────────────────────────────────────────────────────────────
export function artSVG(id, {animate = false} = {}){
  const art = getArt(id);
  if(!art) return "";
  const meta = art.meta || {};
  const strokes = art.strokes || [], labels = art.labels || [];
  let body = "";
  for(const s of strokes){
    const w = s[1] ?? 3, color = s[2] || INK;
    body += `<path d="${esc(s[0])}" fill="none" stroke="${esc(color)}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" pathLength="1"${animate ? ' stroke-dasharray="1 1" stroke-dashoffset="1"' : ""}/>`;
  }
  for(const l of labels){
    const anchor = l.anchor || "start", size = l.size || 24, color = l.color || INK;
    const weight = l.weight ? `;font-weight:${esc(l.weight)}` : "";
    body += `<text x="${l.x}" y="${l.y}" font-size="${size}" text-anchor="${esc(anchor)}" fill="${esc(color)}"${animate ? ' opacity="0"' : ""} style="font-family:${SVG_FONT}${weight}">${esc(l.text ?? "")}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${esc(meta.viewBox || "0 0 1000 620")}" class="art-svg" data-art-id="${esc(id)}" role="img" aria-label="${esc(meta.title || id)}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
}

// ── 样式注入（只注入一次）──────────────────────────────────────────────────────
let styleDone = false;
function ensureStyle(){
  if(styleDone || typeof document === "undefined") return;
  styleDone = true;
  if(document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = STYLE_TEXT;
  document.head.appendChild(style);
}

// ── 挂载 + 逐笔落笔动画 ────────────────────────────────────────────────────────
const mounted = new WeakMap();

export function mountArt(container, id, {animate = true, onDone} = {}){
  if(!container) return null;
  const old = mounted.get(container);
  if(old) old.cancel();   // 重复调用：取消旧动画，随后的 innerHTML 替换旧节点
  const art = getArt(id);
  if(!art){
    container.replaceChildren();
    delete container.dataset.artMounted;
    mounted.delete(container);
    return null;
  }
  ensureStyle();
  container.classList.add("art-slot");
  container.innerHTML = artSVG(id, {animate: true});
  const svg = container.firstElementChild;
  const paths = svg ? Array.from(svg.querySelectorAll("path")) : [];
  const texts = svg ? Array.from(svg.querySelectorAll("text")) : [];
  const items = plan(art);
  const strokeCount = paths.length;
  const total = items.reduce((sum, it) => sum + it.weight, 0) || 1;
  const reduce = (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches)
    || (typeof document !== "undefined" && Boolean(document.body?.classList.contains("eink")));   // 墨水屏：落笔动画直接出终态
  let raf = 0, start = 0, done = false, cancelled = false;

  function apply(drawn){
    let acc = 0;
    for(let i = 0; i < items.length; i++){
      const it = items[i], p = Math.max(0, Math.min(1, (drawn - acc) / it.weight));
      acc += it.weight;
      if(it.kind === "stroke"){
        const el = paths[i];
        if(el) el.style.strokeDashoffset = String(1 - p);
      }else{
        const el = texts[i - strokeCount];
        if(el) el.style.opacity = String(p);
      }
    }
  }
  function revealAll(){
    for(const el of paths) el.style.strokeDashoffset = "0";
    for(const el of texts) el.style.opacity = "1";
  }
  function stopRaf(){
    if(raf){ cancelAnimationFrame(raf); raf = 0; }
  }
  function frame(now){
    raf = 0;
    if(cancelled || done) return;
    if(!start) start = now;
    const t = Math.min(1, (now - start) / DURATION);
    apply(t * total);
    if(t >= 1){
      done = true; revealAll();
      if(typeof onDone === "function") onDone();
      return;
    }
    raf = requestAnimationFrame(frame);
  }
  function play(force){
    stopRaf();
    cancelled = false; done = false; start = 0;
    if(reduce || !force){
      done = true; revealAll();
      if(typeof onDone === "function") onDone();
      return;
    }
    apply(0);
    raf = requestAnimationFrame(frame);
  }

  const handle = {
    el: svg,
    replay(){
      if(!svg || !container.contains(svg)) return false;
      play(true);   // 「重看落笔」：忽略首次的 animate=false，始终重播（减弱动效偏好除外）
      return true;
    },
    cancel(){
      cancelled = true; stopRaf(); done = true; revealAll();
    },
    get playing(){ return !!raf; }
  };
  mounted.set(container, handle);
  container.dataset.artMounted = id;
  play(animate);
  return handle;
}

// ── Canvas 2D 绘制（供 timeline.js 等按进度叠图）────────────────────────────────
export function drawArt(ctx, id, {x = 0, y = 0, w = 1000, h = 620, progress = 1, alpha = 1} = {}){
  const art = getArt(id);
  if(!art || !ctx) return;
  const p = Math.max(0, Math.min(1, progress));
  if(p <= 0 || alpha <= 0) return;
  const strokes = art.strokes || [], labels = art.labels || [];
  const vb = parseViewBox(art.meta?.viewBox);
  const items = plan(art);
  const total = items.reduce((sum, it) => sum + it.weight, 0) || 1;
  const budget = p * total;
  const strokeCount = strokes.length;
  let acc = 0;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / vb.w, h / vb.h);
  ctx.translate(-vb.x, -vb.y);
  ctx.globalAlpha *= alpha;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for(let i = 0; i < items.length && acc < budget; i++){
    const it = items[i], weight = it.weight;
    const frac = Math.max(0, Math.min(1, (budget - acc) / weight));
    if(it.kind === "stroke"){
      const s = strokes[i], sample = flattenPath(s[0]);
      const limit = frac * sample.length;
      if(limit > 0 && sample.segs.length){
        ctx.strokeStyle = s[2] || INK;
        ctx.lineWidth = s[1] ?? 3;
        ctx.beginPath();
        let px = NaN, py = NaN;
        for(const [ax, ay, bx, by, l0, l1] of sample.segs){
          if(l0 >= limit) break;
          const u = Math.min(1, (limit - l0) / (l1 - l0 || 1));
          const tx = ax + (bx - ax) * u, ty = ay + (by - ay) * u;
          if(!(Math.abs(ax - px) < 1e-3 && Math.abs(ay - py) < 1e-3)) ctx.moveTo(ax, ay);
          ctx.lineTo(tx, ty);
          px = tx; py = ty;
          if(u < 1) break;
        }
        ctx.stroke();
      }
    }else{
      const l = labels[i - strokeCount];
      ctx.save();
      ctx.globalAlpha *= frac;
      ctx.font = `${l.weight === "bold" || l.weight === 700 ? "bold " : ""}${l.size || 24}px ${CANVAS_FONT}`;
      ctx.fillStyle = l.color || INK;
      ctx.textAlign = l.anchor === "middle" ? "center" : l.anchor === "end" ? "right" : "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(String(l.text ?? ""), l.x, l.y);
      ctx.restore();
    }
    acc += weight;
  }
  ctx.restore();
}

// ── 占位与批量水合 ─────────────────────────────────────────────────────────────
export function artSlotHTML(id, alt){
  const art = getArt(id);
  const label = alt || art?.meta?.title || id || "";
  return `<span class="art-slot" data-art="${esc(id)}" role="img" aria-label="${esc(label)}"></span>`;
}

export function hydrateArt(root = typeof document !== "undefined" ? document : null, {animate = true} = {}){
  if(!root || typeof root.querySelectorAll !== "function" || !artEnabled()) return 0;
  let n = 0;
  for(const el of root.querySelectorAll("[data-art]")){
    const id = el.dataset.art;
    if(!id || !hasArt(id)) continue;
    if(el.dataset.artMounted === id) continue;   // 幂等：已挂载且图未变则跳过
    mountArt(el, id, {animate});
    n++;
  }
  return n;
}
