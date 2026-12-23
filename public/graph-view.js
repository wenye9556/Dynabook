// 共享 SVG 学习地图：固定三列 + 跨学科方法带 + 误解 + 个人笔记层；不做力导向。
// 单学科筛选时改用单列紧凑布局（较窄 viewBox，便于平板竖屏阅读）；平板/手机可配合 bindGraphZoom 捏合缩放与拖动平移。
import { t } from "./i18n-p0.js";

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

function truncate(text, max) {
  const s = String(text ?? "");
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function sortByOrder(nodes, order) {
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...nodes].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999) || a.title.localeCompare(b.title, "zh"));
}

function curve(x1, y1, x2, y2, bend = 0.5) {
  const dy = (y2 - y1) * bend;
  return `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
}

/**
 * @param {HTMLElement} container
 * @param {{nodes:Array, edges:Array, states:Object, personalNotes?:Array}} data
 * @param {{activeId?:string|null, subject?:string, stateFilter?:string, now?:Date, onSelect?:(id:string)=>void, readOnly?:boolean}} options
 */
export function renderGraph(container, data, options = {}) {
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
  for (const b of subjectBlocks) {
    const headY = single ? 220 : 164;
    const lineY = headY + 10;
    const g = el("g", { class: "gv-subject-head" });
    g.append(txt("text", { x: b.x, y: headY, class: "gv-subject-title" }, subjectLabel(b.subject)));
    if (b.stage) g.append(txt("text", { x: b.x + (single ? 54 : 44), y: headY, class: "gv-subject-stage" }, b.stage));
    g.append(txt("text", { x: b.x + b.w, y: headY, class: "gv-subject-count", "text-anchor": "end" }, t("gv.conceptCount", b.concepts.length)));
    g.append(el("line", { x1: b.x, y1: lineY, x2: b.x + b.w, y2: lineY, stroke: "var(--line)", "stroke-width": 1 }));
    svg.append(g);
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
    const nodeAttrs = {
      class: cls.join(" "),
      "aria-label": t("gv.nodeAria", typeLabel(n.type), n.title, stLabel),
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
      g.append(txt("text", { x: x + w / 2, y: y + h / 2 + 1, "text-anchor": "middle", "dominant-baseline": "central", class: "gv-title gv-title-method" }, truncate(n.title, single ? 18 : 12)));
    } else if (p.kind === "note") {
      g.append(txt("text", { x: x + 20, y: y + 25, class: "gv-title gv-title-note" }, truncate(n.title, single ? 30 : 20)));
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
      g.append(txt("text", { x: x + 16, y: titleY, class: "gv-title" }, truncate(n.title, single ? 26 : 14)));
      g.append(txt("text", { x: x + 16, y: titleY + 21, class: "gv-state-text" }, truncate(sub, single ? 38 : 26)));
      if (p.kind === "misconception" && st === "misconception") {
        const badge = el("g", { class: "gv-badge" });
        badge.append(el("circle", { cx: x + w - 18, cy: y + 18, r: 7 }));
        badge.append(txt("text", { x: x + w - 18, y: y + 18.5, "text-anchor": "middle", "dominant-baseline": "central" }, "!"));
        g.append(badge);
      }
    }
    if (n.summary) g.append(txt("title", {}, `${n.title}\n${n.summary}`));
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
}

/**
 * 图谱缩放 / 平移（Pointer Events，零依赖）。
 * - 单指/鼠标拖动平移；双指捏合缩放（以两指中点为锚）；Ctrl+滚轮（触控板捏合）缩放。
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
    if (!ev.ctrlKey) return;
    ev.preventDefault();
    zoomAt(ev.clientX, ev.clientY, Math.exp(-ev.deltaY * 0.0025));
  }, { passive: false });

  return { reset, zoomBy, zoomIn: () => zoomBy(1.25), zoomOut: () => zoomBy(0.8), get state() { return { ...state }; }, apply };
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
