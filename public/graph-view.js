// 共享 SVG 学习地图：固定三列（教学视图，默认）+ Obsidian 风格力导向自由网络（自由网络视图）。
// 单学科筛选时改用单列紧凑布局（较窄 viewBox，便于平板竖屏阅读）；平板/手机可配合 bindGraphZoom 捏合缩放与拖动平移。
// 自由网络的布局算法与纯函数（forceLayout / edgeStyleOf / nodeRadiusOf）也在本文件，便于 node --test 直接单测。
import { t } from "./i18n-p0.js";
import { nodeInView } from "./p0-ui.js";

const NS = "http://www.w3.org/2000/svg";
const SUBJECT_ORDER = ["physics", "chemistry", "history"];
const STATE_KEYS = new Set(["unseen", "insufficient", "emerging", "secure", "transfer", "misconception"]);
const ORDER = {
  physics: ["phy.grav.point_mass_model", "phy.grav.mass_product", "phy.grav.distance_inverse_square", "phy.grav.interaction_pair", "phy.grav.mass_acceleration", "phy.grav.joint_change"],
  chemistry: ["chem.solubility.dissolution", "chem.solubility.emulsification", "chem.mixture.density_layering", "chem.solubility.dispersion_vs_dissolution", "chem.ions.water_orientation"],
  history: ["hist.rome.timeline", "hist.rome.long_term_pressures", "hist.rome.event_vs_structure", "hist.rome.causal_mechanism", "hist.rome.form_vs_power", "hist.rome.evidence_interpretation"],
};
const MIS_ORDER = {
  physics: ["mis.phy.distance_linear", "mis.phy.smaller_mass_less_force"],
  chemistry: ["mis.chem.stirred_oil_dissolved", "mis.chem.light_oil_not_dissolve"],
  history: ["mis.hist.caesar_death_restores_republic", "mis.hist.institutions_equal_republic"],
};

function el(tag, attrs = {}) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    node.setAttribute(k, String(v));
  }
  return node;
}

function txt(tag, attrs, text) {
  const node = el(tag, attrs);
  node.textContent = text;
  return node;
}

// 字宽（单位：一个中文字 = 100，即 15px）。中日文与全角标点每个字算 100；拉丁字母、数字、空格与半角标点取页面字体栈里
// 微软雅黑 600 字重的实测字宽，向上取整到整数（在页面上逐字符量得：大写 57–108、小写 30–99、空格 30、省略号 97）。
// 实测「拉丁字符一律算半个字」会把带大写字母的英文低估约 15%，标题压到「!」角标上；别的平台的字体通常更窄，
// 估得偏宽只会多截一点，不会撑出去。没量过的符号按 80 估。
const WIDE_CHAR = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const LATIN_WIDTH = Object.assign(Object.create(null), {
  A: 76, B: 69, C: 66, D: 80, E: 58, F: 57, G: 78, H: 83, I: 35, J: 46, K: 70, L: 56, M: 104, N: 86,
  O: 83, P: 67, Q: 83, R: 71, S: 61, T: 65, U: 79, V: 73, W: 109, X: 71, Y: 66, Z: 66,
  a: 59, b: 68, c: 53, d: 68, e: 59, f: 42, g: 68, h: 66, i: 31, j: 33, k: 61, l: 31, m: 99, n: 66, o: 67,
  p: 68, q: 68, r: 43, s: 50, t: 43, u: 66, v: 59, w: 86, x: 60, y: 59, z: 53,
  0: 63, 1: 63, 2: 63, 3: 63, 4: 63, 5: 63, 6: 63, 7: 63, 8: 63, 9: 63,
  " ": 31, ",": 30, ".": 30, ":": 30, ";": 30, "!": 36, "?": 49, "(": 40, ")": 40, "-": 45, "/": 48, "'": 32,
  "=": 77, "≠": 77, "+": 77, "·": 45, "…": 97, "–": 55, "—": 109, "‘": 101, "’": 94, "“": 101, "”": 101,
});
const charWidth = (ch) => (WIDE_CHAR.test(ch) ? 100 : LATIN_WIDTH[ch] ?? 80);
// 一段文字的字宽（单位同上）
export function textWidth(text) {
  let w = 0;
  for (const ch of String(text ?? "")) w += charWidth(ch);
  return w;
}
// 「误解：」「Misconception: 」是卡片上误解的非颜色标记（红线 7）。
const TITLE_PREFIX = /^(误解：|Misconception: )/;

// 按字宽截到 max 个字宽以内。原先按字符数截：英文误解标题 "Misconception: …" 的前缀正好 14 个字符，在卡片上被截成只剩前缀。
// 现在截断后的宽度不超过 max 个中文字——概念 / 误解卡宽度是写死的（252 / 420），不会被撑出去；纯中文的截断结果与原先逐字相同。
// 拉丁文在词边界断开（后退不超过已保留部分的四成），省略号前不留空格、不挂在单独的连接符上；
// 前缀原样保留，也不会被截成只剩前缀：前缀之后的第一个词一定留着（放得进预算的话），前缀自己的那个空格不算词边界。
export function truncate(text, max) {
  const s = String(text ?? "");
  const chars = Array.from(s);
  const widths = chars.map(charWidth);
  const budget = Math.round(max * 100);
  if (widths.reduce((a, b) => a + b, 0) <= budget) return s;
  const room = budget - 100;   // 给「…」留一个字宽（与原先「max − 1 个字符 + …」同一口径）
  let keep = chars.length, w = 0;
  for (let i = 0; i < chars.length; i++) {
    if (w + widths[i] > room) { keep = i; break; }
    w += widths[i];
  }
  const bodyStart = (TITLE_PREFIX.exec(s) || [""])[0].length;
  const sp = s.lastIndexOf(" ", keep - 1);
  // 词边界留得下的正文太短（只剩「The」这种没有信息量的词）时，改为按宽度截，多露出一点内容
  const atWord = sp >= bodyStart && sp >= Math.ceil(keep * 0.6) && s.slice(bodyStart, sp).trim().length >= 6;
  let head = s.slice(0, atWord ? sp : keep).replace(/\s+$/, "");
  // 结尾不挂在单独的连接符上（「… = dissolved」里的等号）：再去掉它
  const bare = head.replace(/(?:^|\s)[=≠+·:,–—-]\s*$/, "");
  if (bare.length > bodyStart) head = bare;
  return head + "…";
}

function sortByOrder(nodes, order) {
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...nodes].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999) || a.title.localeCompare(b.title, "zh"));
}

function curve(x1, y1, x2, y2, bend = 0.5) {
  const dy = (y2 - y1) * bend;
  return `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
}

// ---------------- 自由网络（T2）：边型映射 / 节点半径 / 确定性力导向布局 ----------------
// 四种关系线型是颜色之外的第二通道（墨水屏依赖它）：先修=实线+箭头、易混=红色短虚线、跨学科=虚线、目标=点线。
export const EDGE_STYLE = {
  prerequisite: { cls: "prerequisite", dash: "", arrow: true, color: "line", ideal: 155, opacity: 0.62 },
  confusable: { cls: "confusable", dash: "3 4", arrow: false, color: "red", ideal: 112, opacity: 0.5 },
  cross: { cls: "cross", dash: "7 6", arrow: true, color: "teal", ideal: 240, opacity: 0.55 },
  targets: { cls: "targets", dash: "1 5", arrow: true, color: "red", ideal: 148, opacity: 0.5 },
  personal_link: { cls: "personal_link", dash: "5 4", arrow: false, color: "blue", ideal: 150, opacity: 0.55 },
};
export function edgeStyleOf(type) { return EDGE_STYLE[type] || EDGE_STYLE.prerequisite; }

// 节点半径 = 基础值 + 证据数加权（上限 29）
export function nodeRadiusOf(node, state) {
  const base = node?.type === "method" ? 17 : node?.type === "note" ? 13 : 15;
  const ev = Math.min(7, Math.max(0, Number(state?.evidenceCount) || 0));
  return Math.min(29, base + ev * 2);
}

// 稳定哈希 → [0,1)：初始位置完全确定，刷新页面 / 测试重跑结果一致
function hash01(str) {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}

const FORCE = { repulsion: 7600, spring: 0.018, center: 0.0012, anchor: 0.0015, damping: 0.85, decay: 0.985 };

// 初始位置：按学科扇形散布（方法靠中心、笔记在外圈），避免首帧堆叠
function initialPlacement(list, W, H, margin) {
  const cx = W / 2, cy = H / 2;
  const sectors = { physics: -Math.PI / 2, chemistry: Math.PI / 6, history: Math.PI * 5 / 6, cross: Math.PI / 2 };
  const groups = new Map();
  for (const n of list) {
    const key = n.type === "method" ? "__method" : n.type === "note" ? "__note" : (sectors[n.subject] !== undefined ? n.subject : "cross");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }
  for (const [key, arr] of groups) {
    arr.forEach((n, i) => {
      const jitter = hash01(n.id);
      let ang, rad;
      if (key === "__method") {
        ang = (i / Math.max(1, arr.length)) * Math.PI * 2 + 0.35;
        rad = 46 + jitter * 26;
      } else if (key === "__note") {
        ang = (i / Math.max(1, arr.length)) * Math.PI * 2 + 0.9;
        rad = Math.min(W, H) * 0.42 + jitter * 36;
      } else {
        const m = arr.length;
        ang = sectors[key] + (i - (m - 1) / 2) * 0.24;
        rad = 190 + (i % 2) * 92 + jitter * 40;
      }
      n.x = Math.max(margin + n.r, Math.min(W - margin - n.r, cx + Math.cos(ang) * rad));
      n.y = Math.max(margin + n.r, Math.min(H - margin - n.r, cy + Math.sin(ang) * rad));
    });
  }
}

function makeSimulation(items, links, options = {}) {
  const W = options.width ?? 1000, H = options.height ?? 720;
  const margin = options.margin ?? 52, gap = options.gap ?? 8;
  const cx = W / 2, cy = H / 2;
  const maxSteps = options.steps ?? 320;
  const list = items.map((n) => ({ ...n, r: Number(n.radius) || 15 }));
  initialPlacement(list, W, H, margin);
  const byId = new Map(list.map((n) => [n.id, n]));
  const st = list.map((n) => ({ ...n, vx: 0, vy: 0, ix: n.x, iy: n.y, pinned: false }));
  const index = new Map(st.map((n, i) => [n.id, i]));
  const edgeIdx = [];
  for (const e of links || []) {
    if (!index.has(e.from) || !index.has(e.to) || e.from === e.to) continue;
    const style = edgeStyleOf(e.type);
    edgeIdx.push({ a: index.get(e.from), b: index.get(e.to), ideal: style.ideal });
  }
  let alpha = 1, iterations = 0, kinetic = 0, done = false;

  const clampNode = (a) => {
    a.x = Math.max(margin + a.r, Math.min(W - margin - a.r, a.x));
    a.y = Math.max(margin + a.r, Math.min(H - margin - a.r, a.y));
  };
  const collide = (passes = 1) => {
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 0; i < st.length; i++) {
        for (let j = i + 1; j < st.length; j++) {
          const a = st[i], b = st[j];
          let dx = b.x - a.x, dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          const minD = a.r + b.r + gap;
          if (d >= minD) continue;
          if (d < 0.01) { dx = hash01(a.id + b.id) - 0.5 || 0.5; dy = hash01(b.id + a.id) - 0.5 || 0.5; d = Math.hypot(dx, dy) || 1; }
          const push = (minD - d) / 2, ux = dx / d, uy = dy / d;
          if (!a.pinned) { a.x -= ux * push; a.y -= uy * push; }
          if (!b.pinned) { b.x += ux * push; b.y += uy * push; }
        }
      }
      for (const a of st) if (!a.pinned) clampNode(a);
    }
  };
  function step() {
    if (done) return;
    const n = st.length;
    const fx = new Float64Array(n), fy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = st[i];
      for (let j = i + 1; j < n; j++) {
        const b = st[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = (hash01(a.id + b.id) - 0.5) || 0.5; dy = (hash01(b.id + a.id) - 0.5) || 0.5; d2 = dx * dx + dy * dy; }
        const d = Math.sqrt(d2);
        const f = (FORCE.repulsion / d2) * alpha, ux = dx / d, uy = dy / d;
        fx[i] -= ux * f; fy[i] -= uy * f;
        fx[j] += ux * f; fy[j] += uy * f;
      }
    }
    for (const l of edgeIdx) {
      const a = st[l.a], b = st[l.b];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 0.01;
      const f = FORCE.spring * (d - l.ideal) * alpha, ux = dx / d, uy = dy / d;
      fx[l.a] += ux * f; fy[l.a] += uy * f;
      fx[l.b] -= ux * f; fy[l.b] -= uy * f;
    }
    for (let i = 0; i < n; i++) {
      const a = st[i];
      if (a.pinned) { a.vx = 0; a.vy = 0; continue; }
      fx[i] += (cx - a.x) * FORCE.center * alpha + (a.ix - a.x) * FORCE.anchor * alpha;
      fy[i] += (cy - a.y) * FORCE.center * alpha + (a.iy - a.y) * FORCE.anchor * alpha;
      a.vx = (a.vx + fx[i]) * FORCE.damping;
      a.vy = (a.vy + fy[i]) * FORCE.damping;
      a.x += a.vx; a.y += a.vy;
    }
    collide(1);
    iterations++;
    kinetic = 0;
    for (const a of st) kinetic += a.vx * a.vx + a.vy * a.vy;
    alpha *= FORCE.decay;
    if (iterations >= maxSteps || alpha < 0.01 || (iterations > 12 && kinetic < 0.01 * Math.max(1, n))) {
      collide(10);
      done = true;
    }
  }
  function run() { while (!done) step(); }
  return {
    state: st, byId, step, run,
    collide,   // 只做碰撞推开、不算力：复用上一次位置时靠它保住间距
    get done() { return done; },
    get alpha() { return alpha; },
    get iterations() { return iterations; },
    get kinetic() { return kinetic; },
    bounds: { W, H, margin, gap },
  };
}

/**
 * 纯函数力导向布局（确定性、可单测）：返回 { positions, iterations, kinetic, converged }。
 * positions: { [id]: { x, y, r } }。
 */
export function forceLayout(items, edges, options = {}) {
  const sim = makeSimulation(items, edges, options);
  sim.run();
  const positions = {};
  for (const a of sim.state) positions[a.id] = { x: Math.round(a.x * 100) / 100, y: Math.round(a.y * 100) / 100, r: a.r };
  return { positions, iterations: sim.iterations, kinetic: sim.kinetic, converged: sim.done };
}

/**
 * 复用上一次布局的位置（纯函数、确定性、可单测）：返回 { [id]: { x, y, r } }。
 * 坐标照旧；半径跟随最新数据（证据数变了半径才会变）；半径变大后靠得太近的节点对沿连线推开，仍保持「半径和 + 间距」；
 * 钉住的节点不动；上次没有的节点先放在画布中央。
 */
export function reusePositions(prev, items, pinned = new Set(), options = {}) {
  const sim = makeSimulation(items, [], options);
  const { W, H } = sim.bounds;
  for (const a of sim.state) {
    const p = prev[a.id];
    a.x = p ? p.x : W / 2;
    a.y = p ? p.y : H / 2;
    a.pinned = pinned.has(a.id);
  }
  sim.collide(10);
  const positions = {};
  for (const a of sim.state) positions[a.id] = { x: a.x, y: a.y, r: a.r };
  return positions;
}

/** @param {HTMLElement} container
 * @param {{nodes:Array, edges:Array, states:Object, personalNotes?:Array}} data
 * @param {{activeId?:string|null, subject?:string, stateFilter?:string, now?:Date, onSelect?:(id:string)=>void, readOnly?:boolean}} options
 */
export function renderGraph(container, data, options = {}) {
  container._gvLast = { data, options };
  const mode = options.mode || graphModeOf();
  if (mode === "free") {
    container.classList.add("gv-free");
    renderFreeGraph(container, data, options);
    return;
  }
  container.classList.remove("gv-free");
  if (container._gvFree?.raf) cancelAnimationFrame(container._gvFree.raf);
  if (container._gvFree?.escCleanup) container._gvFree.escCleanup();
  container._gvFree = null;
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  const edges = Array.isArray(data.edges) ? data.edges : [];
  const states = data.states || {};
  const notes = Array.isArray(data.personalNotes) ? data.personalNotes : [];
  const activeId = options.activeId || null;
  const subjectFilter = options.subject || "all";
  const stateFilter = options.stateFilter || "all";
  const readOnly = !!options.readOnly;
  const now = options.now ? new Date(options.now) : new Date();
  const onSelect = typeof options.onSelect === "function" ? options.onSelect : () => {};

  const official = new Map(nodes.map((n) => [n.id, n]));
  const methods = nodes.filter((n) => n.type === "method");
  const visibleSubjects = subjectFilter === "all" ? SUBJECT_ORDER : subjectFilter === "cross" ? [] : [subjectFilter];
  const single = visibleSubjects.length === 1;

  const colX = visibleSubjects.length === 1 ? { [visibleSubjects[0]]: single ? 380 : 620 }
    : visibleSubjects.length === 2 ? { [visibleSubjects[0]]: 360, [visibleSubjects[1]]: 880 }
      : { physics: 200, chemistry: 620, history: 1040 };

  const W = single ? 760 : 1240;
  const pos = new Map();
  // 单学科紧凑布局：方法排成 2×2 顶部带；三列布局沿用原槽位。
  const methodSlots = single
    ? [{ x: 32, y: 68, w: 330, h: 48 }, { x: 398, y: 68, w: 330, h: 48 }, { x: 32, y: 128, w: 330, h: 48 }, { x: 398, y: 128, w: 330, h: 48 }]
    : [{ x: 50, y: 66, w: 246, h: 50 }, { x: 348, y: 66, w: 246, h: 50 }, { x: 646, y: 66, w: 246, h: 50 }, { x: 944, y: 66, w: 246, h: 50 }];
  methods.forEach((m, i) => {
    const slot = methodSlots[i];
    if (slot) pos.set(m.id, { ...slot, kind: "method" });
  });

  const subjectBlocks = [];
  let maxBottom = single ? 250 : 132;
  for (const subj of visibleSubjects) {
    const concepts = sortByOrder(nodes.filter((n) => n.type === "concept" && n.subject === subj), ORDER[subj] || []);
    const mis = sortByOrder(nodes.filter((n) => n.type === "misconception" && n.subject === subj), MIS_ORDER[subj] || []);
    const cx = colX[subj];
    const cardW = single ? 420 : 252;
    const cardH = single ? 62 : 58;
    const step = single ? 84 : 80;
    const x = cx - cardW / 2;
    const startY = single ? 250 : 188;
    let y = startY;
    for (const n of concepts) {
      pos.set(n.id, { x, y, w: cardW, h: cardH, kind: "concept" });
      y += step;
    }
    const conceptsBottom = concepts.length ? y - step + cardH : startY;
    const misHeaderY = conceptsBottom + 34;
    const misH = single ? 58 : 54;
    const misStep = single ? 74 : 70;
    let my = misHeaderY + 16;
    for (const m of mis) {
      pos.set(m.id, { x, y: my, w: cardW, h: misH, kind: "misconception" });
      my += misStep;
    }
    const blockBottom = mis.length ? my - misStep + misH : conceptsBottom;
    maxBottom = Math.max(maxBottom, blockBottom);
    subjectBlocks.push({ subject: subj, cx, x, w: cardW, concepts, mis, misHeaderY, blockBottom, stage: concepts[0]?.stage || "" });
  }

  // 个人笔记层：按学科筛选时，只展示学科匹配或链接到当前可见概念的笔记。
  const visibleNotes = subjectFilter === "cross" ? [] : notes.filter((n) => {
    if (subjectFilter === "all") return true;
    if (n.subject === subjectFilter) return true;
    return (n.links || []).some((id) => pos.has(id));
  });
  const personalLabelY = maxBottom + 46;
  const notesStartY = personalLabelY + 18;
  let notesBottom = maxBottom;
  visibleNotes.forEach((n, i) => {
    if (single) {
      const w = 560, h = 64;
      const x = (W - w) / 2;
      const y = notesStartY + i * 80;
      pos.set("note:" + n.id, { x, y, w, h, kind: "note" });
      notesBottom = Math.max(notesBottom, y + h);
    } else {
      const row = Math.floor(i / 2);
      const col = i % 2;
      const rowCount = Math.min(2, visibleNotes.length - row * 2);
      const w = 500, h = 64;
      const startX = rowCount === 1 ? (W - w) / 2 : 105;
      const x = startX + col * (w + 30);
      const y = notesStartY + row * 84;
      pos.set("note:" + n.id, { x, y, w, h, kind: "note" });
      notesBottom = Math.max(notesBottom, y + h);
    }
  });
  const H = Math.max(360, (visibleNotes.length ? notesBottom : maxBottom) + 44);

  // 所有可渲染节点（含个人笔记）与状态
  const allNodes = new Map(official);
  for (const n of visibleNotes) {
    allNodes.set("note:" + n.id, {
      id: "note:" + n.id, noteId: n.id, type: "note", title: n.title, subject: n.subject || "cross",
      summary: String(n.content || "").slice(0, 120), body: n.content || "", links: n.links || [], layer: "personal",
    });
  }

  function stateOf(id) {
    const n = allNodes.get(id);
    if (!n) return "unseen";
    if (n.type === "method") return "method";
    if (n.type === "note") return "personal";
    return states[id]?.state || "unseen";
  }
  function stateName(id, st) {
    if (STATE_KEYS.has(st)) return t(`state.${st}`);
    return states[id]?.label || st;
  }
  function stateShort(st) {
    if (!STATE_KEYS.has(st)) return st;
    const k = `state.short.${st}`;
    const v = t(k);
    return v === k ? t(`state.${st}`) : v;
  }
  function matchesFilter(id) {
    if (stateFilter === "all") return true;
    const st = stateOf(id);
    if (stateFilter === "attention") return ["misconception", "insufficient", "emerging"].includes(st);
    if (stateFilter === "mastered") return ["secure", "transfer"].includes(st);
    if (stateFilter === "due") {
      const s = states[id];
      if (st === "misconception") return true;
      return !!(s?.dueAt && new Date(s.dueAt) <= now);
    }
    return true;
  }

  // 渲染边
  const renderedEdges = [];
  for (const e of edges) {
    if (!pos.has(e.from) || !pos.has(e.to)) continue;
    if (!allNodes.has(e.from) || !allNodes.has(e.to)) continue;
    renderedEdges.push(e);
  }
  const touching = new Set();
  const neighbors = new Set();
  if (activeId) {
    for (const e of renderedEdges) {
      if (e.from === activeId || e.to === activeId) {
        touching.add(e.id || `${e.from}->${e.to}:${e.type}`);
        neighbors.add(e.from);
        neighbors.add(e.to);
      }
    }
  }

  const dimNode = new Set();
  for (const id of pos.keys()) {
    const stateDim = !matchesFilter(id);
    const activeDim = !!activeId && id !== activeId && !neighbors.has(id);
    if (stateDim || activeDim) dimNode.add(id);
  }

  const svg = el("svg", {
    viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img",
    "aria-label": t("gv.aria"), class: readOnly ? "gv-svg gv-readonly" : "gv-svg", preserveAspectRatio: "xMidYMin meet",
  });
  svg.append(txt("title", {}, t("gv.aria")));
  svg.append(txt("desc", {}, t("gv.ariaDesc")));

  const defs = el("defs");
  const marker = el("marker", { id: "gv-arrow", viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse" });
  marker.append(el("path", { d: "M2 1L8 5L2 9", fill: "none", stroke: "context-stroke", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round" }));
  defs.append(marker);
  svg.append(defs);

  // 方法带背景
  if (methods.length && pos.has(methods[0].id)) {
    const g = el("g", { class: "gv-method-band" });
    if (single) {
      g.append(el("rect", { x: 16, y: 44, width: W - 32, height: 148, rx: 18, fill: "var(--paper-2)", stroke: "var(--line)", "stroke-width": 1, "stroke-dasharray": "2 5" }));
      g.append(txt("text", { x: 32, y: 34, class: "gv-band-label" }, t("gv.bandLabel")));
      g.append(txt("text", { x: W - 32, y: 34, class: "gv-band-hint", "text-anchor": "end" }, t("gv.bandHint")));
    } else {
      g.append(el("rect", { x: 24, y: 44, width: W - 48, height: 88, rx: 18, fill: "var(--paper-2)", stroke: "var(--line)", "stroke-width": 1, "stroke-dasharray": "2 5" }));
      g.append(txt("text", { x: 46, y: 36, class: "gv-band-label" }, t("gv.bandLabel")));
      g.append(txt("text", { x: W - 46, y: 36, class: "gv-band-hint", "text-anchor": "end" }, t("gv.bandHint")));
    }
    svg.append(g);
  }

  // 学科标题
  const stageHeads = [];
  for (const b of subjectBlocks) {
    const headY = single ? 220 : 164;
    const lineY = headY + 10;
    const g = el("g", { class: "gv-subject-head" });
    g.append(txt("text", { x: b.x, y: headY, class: "gv-subject-title" }, subjectLabel(b.subject)));
    // 学段标签按界面语言取：英文界面是卡片上的英文，没有英文的卡退回中文
    if (b.stage) g.append(txt("text", { x: b.x + (single ? 54 : 44), y: headY, class: "gv-subject-stage" }, nodeInView(b.concepts[0]).stage));
    g.append(txt("text", { x: b.x + b.w, y: headY, class: "gv-subject-count", "text-anchor": "end" }, t("gv.conceptCount", b.concepts.length)));
    g.append(el("line", { x1: b.x, y1: lineY, x2: b.x + b.w, y2: lineY, stroke: "var(--line)", "stroke-width": 1 }));
    svg.append(g);
    // 学段标签跟在学科名后面：学科名不一定是两个汉字（英文界面是 Physics / Chemistry），按实际宽度排，免得压在一起。
    // svg 挂进页面之前量不到宽度，所以先记下，最后统一排（placeStageLabels）。
    if (b.stage) stageHeads.push({ g, minX: b.x + (single ? 54 : 44), afterTitle: b.x + 8 });
    if (b.mis.length) {
      svg.append(txt("text", { x: b.x, y: b.misHeaderY, class: "gv-mis-head" }, t("gv.misHead")));
    }
  }

  // 边
  const edgeLayer = el("g", { class: "gv-edges" });
  for (const e of renderedEdges) {
    const a = pos.get(e.from), b = pos.get(e.to);
    const key = e.id || `${e.from}->${e.to}:${e.type}`;
    const ax = a.x + a.w / 2, bx = b.x + b.w / 2;
    let d;
    if (e.type === "cross") {
      // 概念顶部 → 方法底部
      d = curve(ax, a.y, bx, b.y + b.h, 0.45);
    } else if (e.type === "personal_link") {
      // 笔记顶部 → 概念底部
      d = curve(ax, a.y, bx, b.y + b.h, 0.45);
    } else if (e.type === "targets" || e.type === "confusable") {
      // 误解与概念：从下方节点的顶部连到上方节点的底部
      const lower = a.y >= b.y ? a : b;
      const upper = a.y >= b.y ? b : a;
      d = curve(lower.x + lower.w / 2, lower.y, upper.x + upper.w / 2, upper.y + upper.h, 0.45);
    } else {
      // prerequisite：先修底部 → 后继顶部
      d = curve(ax, a.y + a.h, bx, b.y, 0.45);
    }
    const cls = ["gv-edge", `gv-edge-${e.type}`];
    if (activeId) cls.push(touching.has(key) ? "gv-edge-active" : "gv-edge-dim");
    else if (dimNode.has(e.from) || dimNode.has(e.to)) cls.push("gv-edge-dim");
    const path = el("path", {
      d, class: cls.join(" "), fill: "none",
      "marker-end": e.type === "confusable" ? undefined : "url(#gv-arrow)",
      "data-edge": key,
    });
    if (e.rationale) path.append(txt("title", {}, e.rationale));
    edgeLayer.append(path);
  }
  svg.append(edgeLayer);

  // 节点
  const nodeLayer = el("g", { class: "gv-nodes" });
  function addNode(n) {
    const p = pos.get(n.id);
    if (!p) return;
    const st = stateOf(n.id);
    const dim = dimNode.has(n.id);
    const cls = ["gv-node", `gv-node-${p.kind}`, `gv-state-${st}`];
    if (activeId === n.id) cls.push("active");
    if (dim) cls.push("gv-dim");
    const stLabel = st === "method" ? t("gv.methodState") : st === "personal" ? t("gv.personalState") : stateName(n.id, st);
    const view = nodeInView(n);   // 卡片上的标题与摘要按界面语言取：英文界面取卡片上的英文，没有英文的卡与个人笔记退回中文
    const nodeAttrs = {
      class: cls.join(" "),
      "aria-label": t("gv.nodeAria", typeLabel(n.type), view.title, stLabel),
      "data-node-id": n.id,
    };
    if (!readOnly) {
      nodeAttrs.tabindex = "0";
      nodeAttrs.role = "button";
    }
    const g = el("g", nodeAttrs);
    const { x, y, w, h } = p;
    g.append(el("rect", { class: "gv-card", x, y, width: w, height: h, rx: p.kind === "method" ? 25 : 11 }));
    if (p.kind === "method") {
      // 方法卡的预算：全部学科视图里胶囊宽 246px，放得下 14 个字宽（原先按字符数给 12，中文标题最长 6 个字，显示不变）
      g.append(txt("text", { x: x + w / 2, y: y + h / 2 + 1, "text-anchor": "middle", "dominant-baseline": "central", class: "gv-title gv-title-method" }, truncate(view.title, single ? 18 : 14)));
    } else if (p.kind === "note") {
      g.append(txt("text", { x: x + 20, y: y + 25, class: "gv-title gv-title-note" }, truncate(view.title, single ? 30 : 20)));
      g.append(txt("text", { x: x + 20, y: y + 45, class: "gv-state-text" }, t("gv.noteMine")));
      g.append(el("circle", { cx: x + w - 20, cy: y + 20, r: 5, class: "gv-note-dot" }));
    } else {
      const stateLabel = stateShort(st);
      let sub = stateLabel;
      if (p.kind === "misconception" && st === "secure") sub = t("gv.fixed");
      if (p.kind === "concept" && st === "misconception") {
        const cnt = states[n.id]?.resolutionCount || 0;
        if (cnt > 0) sub = t("gv.misResolved", cnt);
      } else if (p.kind === "concept" && (states[n.id]?.pendingCount || 0) > 0) {
        sub = `${stateLabel}${t("gv.pendingSuffix", states[n.id].pendingCount)}`;
      } else if (p.kind === "concept" && (states[n.id]?.evidenceCount || 0) > 0 && st !== "unseen") {
        sub = `${stateLabel}${t("gv.evidenceSuffix", states[n.id].evidenceCount)}`;
      }
      const titleY = y + (h - 58) / 2 + 23;
      g.append(txt("text", { x: x + 16, y: titleY, class: "gv-title" }, truncate(view.title, single ? 26 : 14)));
      g.append(txt("text", { x: x + 16, y: titleY + 21, class: "gv-state-text" }, truncate(sub, single ? 38 : 26)));
      if (p.kind === "misconception" && st === "misconception") {
        const badge = el("g", { class: "gv-badge" });
        badge.append(el("circle", { cx: x + w - 18, cy: y + 18, r: 7 }));
        badge.append(txt("text", { x: x + w - 18, y: y + 18.5, "text-anchor": "middle", "dominant-baseline": "central" }, "!"));
        g.append(badge);
      }
    }
    if (n.summary) g.append(txt("title", {}, `${view.title}\n${view.summary}`));
    if (!readOnly) {
      g.addEventListener("click", () => onSelect(n.id));
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onSelect(n.id); }
      });
    }
    nodeLayer.append(g);
  }
  // 方法、学科概念/误解、个人笔记
  for (const m of methods) addNode(m);
  for (const b of subjectBlocks) {
    for (const n of b.concepts) addNode(n);
    for (const m of b.mis) addNode(m);
  }
  if (visibleNotes.length) {
    const g = el("g", { class: "gv-personal-head" });
    g.append(txt("text", { x: single ? 100 : 46, y: personalLabelY, class: "gv-band-label" }, t("gv.personalLabel")));
    g.append(txt("text", { x: W - (single ? 100 : 46), y: personalLabelY, class: "gv-band-hint", "text-anchor": "end" }, t("gv.personalHint")));
    svg.append(g);
    for (const n of visibleNotes) addNode(allNodes.get("note:" + n.id));
  }
  svg.append(nodeLayer);

  if (!pos.size) {
    const p = document.createElement("p");
    p.className = "gv-empty";
    p.textContent = t("gv.empty");
    container.replaceChildren(p);
    return;
  }
  container.replaceChildren(svg);
  placeStageLabels(stageHeads);
}

// 学段标签排在学科名后面（见 renderGraph 的学科标题）：x = max(原来的固定偏移, 学科名实际宽度 + 间距)。
// 中文界面学科名是两个汉字，量出来与固定偏移一致，位置不变；量不到宽度（未渲染 / 测试桩）就保持原样。
function placeStageLabels(list) {
  for (const { g, minX, afterTitle } of list) {
    if (!g || typeof g.querySelector !== "function") continue;
    const titleEl = g.querySelector(".gv-subject-title"), stageEl = g.querySelector(".gv-subject-stage");
    const width = titleEl && stageEl && typeof titleEl.getComputedTextLength === "function" ? titleEl.getComputedTextLength() : 0;
    if (width) stageEl.setAttribute("x", String(Math.max(minX, afterTitle + Math.ceil(width))));
  }
}

// ---------------- 自由网络视图（T2）：Obsidian 风格力导向布局 ----------------
function renderFreeGraph(container, data, options = {}) {
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  const edges = Array.isArray(data.edges) ? data.edges : [];
  const states = data.states || {};
  const notes = Array.isArray(data.personalNotes) ? data.personalNotes : [];
  const activeId = options.activeId || null;
  const subjectFilter = options.subject || "all";
  const stateFilter = options.stateFilter || "all";
  const readOnly = !!options.readOnly;
  const now = options.now ? new Date(options.now) : new Date();
  const onSelect = typeof options.onSelect === "function" ? options.onSelect : () => {};

  const visibleSubjects = subjectFilter === "all" ? SUBJECT_ORDER : subjectFilter === "cross" ? [] : [subjectFilter];
  const visibleOfficial = new Set();
  for (const n of nodes) {
    if (n.type === "method") visibleOfficial.add(n.id);
    else if (visibleSubjects.includes(n.subject)) visibleOfficial.add(n.id);
  }
  const visibleNotes = subjectFilter === "cross" ? [] : notes.filter((n) => {
    if (subjectFilter === "all") return true;
    if (n.subject === subjectFilter) return true;
    return (n.links || []).some((id) => visibleOfficial.has(id));
  });
  const allNodes = new Map();
  for (const n of nodes) if (visibleOfficial.has(n.id)) allNodes.set(n.id, n);
  for (const n of visibleNotes) {
    allNodes.set("note:" + n.id, {
      id: "note:" + n.id, noteId: n.id, type: "note", title: n.title, subject: n.subject || "cross",
      summary: String(n.content || "").slice(0, 120), body: n.content || "", links: n.links || [], layer: "personal",
    });
  }
  if (!allNodes.size) {
    const p = document.createElement("p");
    p.className = "gv-empty";
    p.textContent = t("gv.empty");
    container.replaceChildren(p);
    return;
  }

  const stateOf = (id) => {
    const n = allNodes.get(id);
    if (!n) return "unseen";
    if (n.type === "method") return "method";
    if (n.type === "note") return "personal";
    return states[id]?.state || "unseen";
  };
  const stateName = (id, st) => {
    if (STATE_KEYS.has(st)) return t(`state.${st}`);
    return states[id]?.label || st;
  };
  const stateShort = (st) => {
    if (!STATE_KEYS.has(st)) return st;
    const k = `state.short.${st}`;
    const v = t(k);
    return v === k ? t(`state.${st}`) : v;
  };
  const matchesFilter = (id) => {
    if (stateFilter === "all") return true;
    const st = stateOf(id);
    if (stateFilter === "attention") return ["misconception", "insufficient", "emerging"].includes(st);
    if (stateFilter === "mastered") return ["secure", "transfer"].includes(st);
    if (stateFilter === "due") {
      const s = states[id];
      if (st === "misconception") return true;
      return !!(s?.dueAt && new Date(s.dueAt) <= now);
    }
    return true;
  };

  const renderedEdges = edges.filter((e) => allNodes.has(e.from) && allNodes.has(e.to));
  const neighbors = new Map();
  for (const e of renderedEdges) {
    if (!neighbors.has(e.from)) neighbors.set(e.from, new Set());
    if (!neighbors.has(e.to)) neighbors.set(e.to, new Set());
    neighbors.get(e.from).add(e.to);
    neighbors.get(e.to).add(e.from);
  }
  const items = [...allNodes.values()].map((n) => ({ id: n.id, type: n.type, subject: n.subject || "cross", radius: nodeRadiusOf(n, states[n.id]) }));
  const narrow = typeof matchMedia === "function" && matchMedia("(max-width: 768px)").matches;
  const W = narrow ? 680 : 1000, H = narrow ? 820 : 720;
  const sig = `${W}x${H}|` + items.map((n) => n.id).sort().join("|") + "::" + renderedEdges.map((e) => e.id || `${e.from}->${e.to}:${e.type}`).sort().join("|");
  const forceRelayout = !!(options.forceRelayout || container._gvRelayout);
  container._gvRelayout = false;
  const old = container._gvFree;
  const reuse = !!(old && old.sig === sig && !forceRelayout);
  if (old?.raf) cancelAnimationFrame(old.raf);
  if (old?.escCleanup) old.escCleanup();
  const pinned = reuse ? old.pinned : new Set();
  let localRoot = reuse ? old.localRoot : null;
  let hoverId = null;
  let suppressClick = false;

  if (!container.classList.contains("zoomable")) bindGraphZoom(container);

  const svg = el("svg", {
    viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img",
    "aria-label": t("gv.freeAria"), class: readOnly ? "gv-svg gv-free-svg gv-readonly" : "gv-svg gv-free-svg",
    preserveAspectRatio: "xMidYMid meet",
  });
  svg.append(txt("title", {}, t("gv.freeAria")));
  svg.append(txt("desc", {}, t("gv.freeDesc")));
  const defs = el("defs");
  const marker = el("marker", { id: "gv-farrow", viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse" });
  marker.append(el("path", { d: "M2 1L8 5L2 9", fill: "none", stroke: "context-stroke", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round" }));
  defs.append(marker);
  svg.append(defs);
  const edgeLayer = el("g", { class: "gv-fedges" });
  const nodeLayer = el("g", { class: "gv-fnodes" });
  svg.append(edgeLayer, nodeLayer);

  let positions;
  let sim = null;
  if (reuse) {
    positions = reusePositions(old.pos, items, pinned, { width: W, height: H });   // 坐标照旧；半径跟随最新数据，挤到的推开
  } else {
    sim = makeSimulation(items, renderedEdges, { width: W, height: H });
    positions = {};
    for (const a of sim.state) positions[a.id] = { x: a.x, y: a.y, r: a.r };
  }
  const cache = { sig, pos: positions, pinned, localRoot, hoverId: null, raf: 0, escCleanup: null };
  container._gvFree = cache;

  const edgeEls = new Map();
  for (const e of renderedEdges) {
    const style = edgeStyleOf(e.type);
    const key = e.id || `${e.from}->${e.to}:${e.type}`;
    const path = el("path", { d: "", class: `gv-fedge gv-fedge-${style.cls}`, "data-edge": key, "marker-end": style.arrow ? "url(#gv-farrow)" : undefined });
    if (e.rationale) path.append(txt("title", {}, e.rationale));
    edgeLayer.append(path);
    edgeEls.set(key, { el: path, e });
  }

  const dimByFilter = new Set();
  for (const id of allNodes.keys()) if (!matchesFilter(id)) dimByFilter.add(id);

  function edgeD(e) {
    const a = positions[e.from], b = positions[e.to];
    if (!a || !b) return "";
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.01) return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} L ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    const ux = dx / d, uy = dy / d;
    const ra = (positions[e.from]?.r ?? 15) + 2, rb = (positions[e.to]?.r ?? 15) + 2;
    const sx = a.x + ux * ra, sy = a.y + uy * ra, ex = b.x - ux * rb, ey = b.y - uy * rb;
    return `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  }

  const nodeEls = new Map();
  for (const n of allNodes.values()) {
    const p = positions[n.id];
    if (!p) continue;
    const st = stateOf(n.id);
    const stLabel = st === "method" ? t("gv.methodState") : st === "personal" ? t("gv.personalState") : stateName(n.id, st);
    const cls = ["gv-fnode", `gv-fnode-${n.type}`, `gv-fstate-${st}`];
    if (n.type === "misconception") cls.push("gv-fmis");
    if (activeId === n.id) cls.push("active");
    const view = nodeInView(n);   // 标签按界面语言取（同教学视图的卡片）
    const attrs = { class: cls.join(" "), "data-node-id": n.id, "aria-label": t("gv.nodeAria", typeLabel(n.type), view.title, stLabel), transform: `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})` };
    if (!readOnly) { attrs.tabindex = "0"; attrs.role = "button"; }
    const g = el("g", attrs);
    g.append(el("circle", { class: "gv-fcircle", r: p.r }));
    const label = txt("text", { class: "gv-flabel", y: p.r + 15, "text-anchor": "middle" }, truncate(view.title, 13));
    g.append(label);
    if (n.summary) g.append(txt("title", {}, `${view.title}\n${view.summary}`));
    nodeLayer.append(g);
    nodeEls.set(n.id, { el: g, n, label, r: p.r });
  }

  function applyHighlight() {
    const focus = hoverId || localRoot || activeId;
    const near = focus ? new Set([focus, ...(neighbors.get(focus) || [])]) : null;
    for (const [id, { el: g }] of nodeEls) {
      const dim = dimByFilter.has(id) || (near && !near.has(id));
      g.classList.toggle("gv-fdim", !!dim);
      g.classList.toggle("active", id === activeId);
      g.classList.toggle("gv-flocal", !!localRoot && id === localRoot);
    }
    for (const [, { el: path, e }] of edgeEls) {
      const touches = !!focus && (e.from === focus || e.to === focus);
      const dim = dimByFilter.has(e.from) || dimByFilter.has(e.to) || (!!focus && !touches);
      path.classList.toggle("gv-fedge-active", touches);
      path.classList.toggle("gv-fedge-dim", dim);
    }
  }
  function drawPositions() {
    for (const [id, { el: g, label }] of nodeEls) {
      const p = positions[id];
      if (!p) continue;
      g.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
      label.setAttribute("y", String((p.r ?? 15) + 15));
    }
    for (const [, { el: path, e }] of edgeEls) path.setAttribute("d", edgeD(e));
  }

  let clickTimer = null;
  const toggleLocal = (id) => {
    localRoot = localRoot === id ? null : id;
    cache.localRoot = localRoot;
    applyHighlight();
  };
  const startDrag = (ev, id) => {
    if (readOnly) return;
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    ev.stopPropagation();
    const p = positions[id];
    if (!p) return;
    const g = ev.currentTarget;
    const rect = svg.getBoundingClientRect();
    const k = rect.width ? W / rect.width : 1;
    const drag = { sx: ev.clientX, sy: ev.clientY, ox: p.x, oy: p.y, moved: false };
    try { g.setPointerCapture(ev.pointerId); } catch {}
    const move = (e2) => {
      const dx = (e2.clientX - drag.sx) * k, dy = (e2.clientY - drag.sy) * k;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
      if (!drag.moved) return;
      p.x = Math.max(20, Math.min(W - 20, drag.ox + dx));
      p.y = Math.max(20, Math.min(H - 20, drag.oy + dy));
      pinned.add(id);
      const s = sim?.byId.get(id);
      if (s) { s.x = p.x; s.y = p.y; s.pinned = true; }
      drawPositions();
    };
    const up = () => {
      try { g.releasePointerCapture(ev.pointerId); } catch {}
      g.removeEventListener("pointermove", move);
      g.removeEventListener("pointerup", up);
      g.removeEventListener("pointercancel", up);
      if (drag.moved) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 140); }
    };
    g.addEventListener("pointermove", move);
    g.addEventListener("pointerup", up);
    g.addEventListener("pointercancel", up);
  };

  for (const [id, { el: g }] of nodeEls) {
    g.addEventListener("pointerenter", () => { hoverId = id; applyHighlight(); });
    g.addEventListener("pointerleave", () => { if (hoverId === id) { hoverId = null; applyHighlight(); } });
    if (!readOnly) {
      g.addEventListener("pointerdown", (ev) => startDrag(ev, id));
      g.addEventListener("focus", () => { hoverId = id; applyHighlight(); });
      g.addEventListener("blur", () => { if (hoverId === id) { hoverId = null; applyHighlight(); } });
      g.addEventListener("click", (ev) => {
        if (suppressClick) return;
        ev.stopPropagation();
        if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; return; }
        clickTimer = setTimeout(() => { clickTimer = null; onSelect(id); }, 230);
      });
      g.addEventListener("dblclick", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
        toggleLocal(id);
      });
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onSelect(id); }
      });
    }
  }

  const onKey = (ev) => {
    if (ev.key !== "Escape" || !localRoot) return;
    if (document.querySelector("dialog[open]")) return;
    if (document.querySelector("#nodeDrawer:not(.hidden)")) return;
    localRoot = null;
    cache.localRoot = null;
    applyHighlight();
  };
  document.addEventListener("keydown", onKey);
  cache.escCleanup = () => document.removeEventListener("keydown", onKey);

  const hint = document.createElement("p");
  hint.className = "gv-free-hint";
  hint.textContent = t("gv.freeHint");
  container.replaceChildren(hint, svg);
  applyHighlight();
  syncGraphModeUI();

  if (reuse) { drawPositions(); return; }
  const eink = typeof document !== "undefined" && document.body.classList.contains("eink");
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (eink || reduce || options.instant) {
    sim.run();
    for (const a of sim.state) positions[a.id] = { x: a.x, y: a.y, r: a.r };
    drawPositions();
    applyHighlight();
    return;
  }
  drawPositions();
  let frames = 0;
  const tick = () => {
    if (container._gvFree !== cache) return;
    for (let k = 0; k < 3 && !sim.done; k++) sim.step();
    for (const a of sim.state) positions[a.id] = { x: a.x, y: a.y, r: a.r };
    drawPositions();
    if (!sim.done && frames++ < 600) cache.raf = requestAnimationFrame(tick);
    else { cache.raf = 0; applyHighlight(); }
  };
  cache.raf = requestAnimationFrame(tick);
}

/**
 * 图谱缩放 / 平移（Pointer Events，零依赖）。
 * - 单指/鼠标拖动平移；双指捏合缩放（以两指中点为锚）；Ctrl+滚轮（触控板捏合）缩放；自由网络视图下普通滚轮也缩放。
 * - CSS 容器设置 touch-action: pan-y：单指竖向仍是页面滚动，双指才进入缩放。
 * - 拖动结束后吞掉紧随其后的 click，避免误触节点。
 * @param {HTMLElement} container
 * @param {{minScale?:number, maxScale?:number, onChange?:(s:{scale:number,x:number,y:number})=>void}} options
 */
export function bindGraphZoom(container, options = {}) {
  if (!container) return null;
  const minScale = options.minScale ?? 0.7;
  const maxScale = options.maxScale ?? 3;
  const state = { scale: 1, x: 0, y: 0 };
  const pointers = new Map();
  let gesture = null;
  let moved = false;
  let suppressClick = false;

  container.classList.add("zoomable");
  const clampScale = (s) => Math.min(maxScale, Math.max(minScale, s));
  const svgOf = () => container.querySelector("svg.gv-svg");
  const apply = () => {
    const svg = svgOf();
    if (svg) {
      svg.style.transformOrigin = "0 0";
      svg.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`;
    }
    // 标签藏不藏，按屏幕上的实际字号算：手机上整张图缩进屏宽时标签只有 6px 左右、相互压住，
    // 和桌面上缩小到 72% 以下一样先藏起来，放大到看得清再出现。容器不可见时不动（宽度为 0 算不出比例）
    const vbWidth = svg?.viewBox?.baseVal?.width;
    if (!vbWidth || container.clientWidth > 0) {
      const fit = vbWidth ? container.clientWidth / vbWidth : 1;
      container.classList.toggle("gv-labels-hidden", state.scale * fit < 0.72);
    }
    if (typeof options.onChange === "function") options.onChange({ ...state });
  };
  const reset = () => { state.scale = 1; state.x = 0; state.y = 0; apply(); };
  const zoomAt = (clientX, clientY, factor) => {
    const svg = svgOf();
    if (!svg) return;
    const rect = container.getBoundingClientRect();
    const px = clientX - rect.left, py = clientY - rect.top;
    const next = clampScale(state.scale * factor);
    if (next === state.scale) return;
    const k = next / state.scale;
    state.x = px - (px - state.x) * k;
    state.y = py - (py - state.y) * k;
    state.scale = next;
    apply();
  };
  const zoomBy = (factor) => {
    const rect = container.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  };

  container.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    if (!svgOf()) return;
    if (ev.target && typeof ev.target.closest === "function" && ev.target.closest(".gv-fnode")) return;   // 自由网络：拖节点 = 钉住该点，不平移画布
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 1) {
      gesture = { type: "pan", startX: ev.clientX, startY: ev.clientY, baseX: state.x, baseY: state.y, moved: false };
      try { container.setPointerCapture(ev.pointerId); } catch {}
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      gesture = { type: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y), midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2, baseScale: state.scale, baseX: state.x, baseY: state.y };
    }
  });
  container.addEventListener("pointermove", (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (!gesture) return;
    if (gesture.type === "pan" && pointers.size === 1) {
      const dx = ev.clientX - gesture.startX, dy = ev.clientY - gesture.startY;
      if (!gesture.moved && Math.abs(dx) + Math.abs(dy) > 6) { gesture.moved = true; moved = true; container.classList.add("dragging"); }
      if (gesture.moved) { state.x = gesture.baseX + dx; state.y = gesture.baseY + dy; apply(); }
    } else if (gesture.type === "pinch" && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
      const rect = container.getBoundingClientRect();
      const ratio = gesture.dist ? dist / gesture.dist : 1;
      const nextScale = clampScale(gesture.baseScale * ratio);
      const k = nextScale / gesture.baseScale;
      const px = gesture.midX - rect.left, py = gesture.midY - rect.top;
      state.x = px - (px - gesture.baseX) * k + (midX - gesture.midX);
      state.y = py - (py - gesture.baseY) * k + (midY - gesture.midY);
      state.scale = nextScale;
      moved = true;
      apply();
    }
  });
  const endPointer = (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.delete(ev.pointerId);
    try { container.releasePointerCapture(ev.pointerId); } catch {}
    if (pointers.size === 0) {
      if (moved) {
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 80);
        moved = false;
      }
      gesture = null;
      container.classList.remove("dragging");
    } else if (pointers.size === 1) {
      const [p] = [...pointers.values()];
      gesture = { type: "pan", startX: p.x, startY: p.y, baseX: state.x, baseY: state.y, moved: false };
    }
  };
  container.addEventListener("pointerup", endPointer);
  container.addEventListener("pointercancel", endPointer);
  container.addEventListener("click", (ev) => {
    if (suppressClick) { ev.stopPropagation(); ev.preventDefault(); suppressClick = false; }
  }, true);
  container.addEventListener("wheel", (ev) => {
    if (!ev.ctrlKey && !container.classList.contains("gv-free")) return;
    ev.preventDefault();
    zoomAt(ev.clientX, ev.clientY, Math.exp(-ev.deltaY * 0.0025));
  }, { passive: false });

  // 窗口尺寸变了（转屏、拖窗口）→ 容器宽度变 → 实际字号变，重算一次标签藏不藏。每个容器只绑定一次缩放，所以监听不会叠加
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("resize", apply);

  const api = { reset, zoomBy, zoomIn: () => zoomBy(1.25), zoomOut: () => zoomBy(0.8), get state() { return { ...state }; }, apply };
  container._gvZoom = api;
  return api;
}

export function subjectLabel(s) {
  const k = `subject.${s}`;
  const v = t(k);
  return v === k ? s : v;
}
export function typeLabel(type) {
  const k = `gv.type.${type}`;
  const v = t(k);
  return v === k ? type : v;
}

// ---------------- 视图切换：教学视图（默认）/ 自由网络，选择记在 localStorage ----------------
const GRAPH_MODE_KEY = "dyna.graphMode";

export function graphModeOf() {
  try {
    if (typeof location !== "undefined") {
      const forced = new URLSearchParams(location.search).get("graph");
      if (forced === "free" || forced === "teaching") return forced;
    }
    return localStorage.getItem(GRAPH_MODE_KEY) === "free" ? "free" : "teaching";
  } catch { return "teaching"; }
}

export function syncGraphModeUI() {
  if (typeof document === "undefined") return;
  const mode = graphModeOf();
  document.querySelectorAll("[data-graph-mode]").forEach((btn) => {
    const on = btn.dataset.graphMode === mode;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", String(on));
  });
  document.querySelectorAll("[data-graph-relayout], #btnRelayout").forEach((btn) => { btn.hidden = mode !== "free"; });
  const narrow = typeof matchMedia === "function" && matchMedia("(max-width: 768px)").matches;
  document.querySelectorAll(".graph-canvas").forEach((c) => {
    c.classList.toggle("gv-free", mode === "free");
    if (c.id === "graphCanvas") {
      const panel = c.closest(".map-panel");
      if (panel) {
        panel.classList.toggle("graph-open", narrow && mode === "free");
        panel.classList.toggle("gv-free-panel", mode === "free");
      }
    }
  });
}

function setGraphMode(mode) {
  const next = mode === "free" ? "free" : "teaching";
  try { localStorage.setItem(GRAPH_MODE_KEY, next); } catch {}
  syncGraphModeUI();
  if (typeof document === "undefined") return;
  for (const container of document.querySelectorAll(".graph-canvas")) {
    const last = container._gvLast;
    if (!last) continue;
    if (next === "teaching" && container._gvFree) {
      if (container._gvFree.raf) cancelAnimationFrame(container._gvFree.raf);
      if (container._gvFree.escCleanup) container._gvFree.escCleanup();
      container._gvFree = null;
    }
    renderGraph(container, last.data, last.options);
    container._gvZoom?.reset();
  }
}

function initGraphModeControls() {
  if (typeof document === "undefined") return;
  document.querySelectorAll("[data-graph-mode]").forEach((btn) => {
    if (btn._gvBound) return;
    btn._gvBound = true;
    btn.addEventListener("click", () => setGraphMode(btn.dataset.graphMode));
  });
  document.querySelectorAll("[data-graph-relayout], #btnRelayout").forEach((btn) => {
    if (btn._gvBound) return;
    btn._gvBound = true;
    btn.addEventListener("click", () => {
      const scope = btn.closest(".panel") || document;
      const container = scope.querySelector(".graph-canvas");
      if (!container || !container._gvLast) return;
      if (container._gvFree?.raf) cancelAnimationFrame(container._gvFree.raf);
      if (container._gvFree?.escCleanup) container._gvFree.escCleanup();
      container._gvFree = null;
      container._gvRelayout = true;
      renderGraph(container, container._gvLast.data, container._gvLast.options);
      container._gvZoom?.reset();
    });
  });
  syncGraphModeUI();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initGraphModeControls);
  else initGraphModeControls();
}
