// 共享 SVG 学习地图：固定三列 + 跨学科方法带 + 误解 + 个人笔记层；不做力导向/缩放。
const NS = "http://www.w3.org/2000/svg";
const SUBJECT_ORDER = ["physics", "chemistry", "history"];
const SUBJECT_LABEL = { physics: "物理", chemistry: "化学", history: "历史", cross: "跨学科" };
const TYPE_LABEL = { concept: "概念", method: "方法", misconception: "误解", note: "个人笔记" };
const FALLBACK_STATE_LABEL = {
  unseen: "未接触", insufficient: "证据不足", emerging: "初步理解",
  secure: "基本掌握", transfer: "可迁移", misconception: "有误解待修复",
};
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
 * @param {{activeId?:string|null, subject?:string, stateFilter?:string, now?:Date, onSelect?:(id:string)=>void}} options
 */
export function renderGraph(container, data, options = {}) {
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  const edges = Array.isArray(data.edges) ? data.edges : [];
  const states = data.states || {};
  const notes = Array.isArray(data.personalNotes) ? data.personalNotes : [];
  const activeId = options.activeId || null;
  const subjectFilter = options.subject || "all";
  const stateFilter = options.stateFilter || "all";
  const now = options.now ? new Date(options.now) : new Date();
  const onSelect = typeof options.onSelect === "function" ? options.onSelect : () => {};

  const official = new Map(nodes.map((n) => [n.id, n]));
  const methods = nodes.filter((n) => n.type === "method");
  const visibleSubjects = subjectFilter === "all" ? SUBJECT_ORDER : subjectFilter === "cross" ? [] : [subjectFilter];

  const colX = visibleSubjects.length === 1 ? { [visibleSubjects[0]]: 620 }
    : visibleSubjects.length === 2 ? { [visibleSubjects[0]]: 360, [visibleSubjects[1]]: 880 }
      : { physics: 200, chemistry: 620, history: 1040 };

  const W = 1240;
  const pos = new Map();
  const methodSlots = [50, 348, 646, 944];
  methods.forEach((m, i) => {
    pos.set(m.id, { x: methodSlots[i] ?? 50, y: 66, w: 246, h: 50, kind: "method" });
  });

  const subjectBlocks = [];
  let maxBottom = 132;
  for (const subj of visibleSubjects) {
    const concepts = sortByOrder(nodes.filter((n) => n.type === "concept" && n.subject === subj), ORDER[subj] || []);
    const mis = sortByOrder(nodes.filter((n) => n.type === "misconception" && n.subject === subj), MIS_ORDER[subj] || []);
    const cx = colX[subj];
    const x = cx - 126;
    let y = 188;
    for (const n of concepts) {
      pos.set(n.id, { x, y, w: 252, h: 58, kind: "concept" });
      y += 80;
    }
    const conceptsBottom = concepts.length ? y - 80 + 58 : 188;
    const misHeaderY = conceptsBottom + 34;
    let my = misHeaderY + 16;
    for (const m of mis) {
      pos.set(m.id, { x, y: my, w: 252, h: 54, kind: "misconception" });
      my += 70;
    }
    const blockBottom = mis.length ? my - 70 + 54 : conceptsBottom;
    maxBottom = Math.max(maxBottom, blockBottom);
    subjectBlocks.push({ subject: subj, cx, x, concepts, mis, misHeaderY, blockBottom, stage: concepts[0]?.stage || "" });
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
    const row = Math.floor(i / 2);
    const col = i % 2;
    const rowCount = Math.min(2, visibleNotes.length - row * 2);
    const w = 500, h = 64;
    const startX = rowCount === 1 ? (W - w) / 2 : 105;
    const x = startX + col * (w + 30);
    const y = notesStartY + row * 84;
    pos.set("note:" + n.id, { x, y, w, h, kind: "note" });
    notesBottom = Math.max(notesBottom, y + h);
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
    "aria-label": "Dynabook 学习地图", class: "gv-svg", preserveAspectRatio: "xMidYMin meet",
  });
  svg.append(txt("title", {}, "Dynabook 学习地图"));
  svg.append(txt("desc", {}, "按物理、化学、历史三列展示知识点，顶部是跨学科方法，下方是常见误解和个人笔记。点击节点查看证据。"));

  const defs = el("defs");
  const marker = el("marker", { id: "gv-arrow", viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse" });
  marker.append(el("path", { d: "M2 1L8 5L2 9", fill: "none", stroke: "context-stroke", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round" }));
  defs.append(marker);
  svg.append(defs);

  // 方法带背景
  if (methods.length && pos.has(methods[0].id)) {
    const g = el("g", { class: "gv-method-band" });
    g.append(el("rect", { x: 24, y: 44, width: W - 48, height: 88, rx: 18, fill: "var(--paper-2)", stroke: "var(--line)", "stroke-width": 1, "stroke-dasharray": "2 5" }));
    g.append(txt("text", { x: 46, y: 36, class: "gv-band-label" }, "跨学科方法"));
    g.append(txt("text", { x: W - 46, y: 36, class: "gv-band-hint", "text-anchor": "end" }, "虚线连接 = 方法迁移，不是内容等同"));
    svg.append(g);
  }

  // 学科标题
  for (const b of subjectBlocks) {
    const g = el("g", { class: "gv-subject-head" });
    g.append(txt("text", { x: b.x, y: 164, class: "gv-subject-title" }, SUBJECT_LABEL[b.subject] || b.subject));
    if (b.stage) g.append(txt("text", { x: b.x + 44, y: 164, class: "gv-subject-stage" }, b.stage));
    g.append(txt("text", { x: b.x + 252, y: 164, class: "gv-subject-count", "text-anchor": "end" }, `${b.concepts.length} 个概念`));
    g.append(el("line", { x1: b.x, y1: 174, x2: b.x + 252, y2: 174, stroke: "var(--line)", "stroke-width": 1 }));
    svg.append(g);
    if (b.mis.length) {
      svg.append(txt("text", { x: b.x, y: b.misHeaderY, class: "gv-mis-head" }, "常见误解 · 点击查看如何修复"));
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
    const g = el("g", {
      class: cls.join(" "), tabindex: "0", role: "button",
      "aria-label": `${TYPE_LABEL[n.type] || n.type}：${n.title}，${st === "method" ? "跨学科方法" : st === "personal" ? "个人笔记" : (states[n.id]?.label || FALLBACK_STATE_LABEL[st] || st)}`,
      "data-node-id": n.id,
    });
    const { x, y, w, h } = p;
    g.append(el("rect", { class: "gv-card", x, y, width: w, height: h, rx: p.kind === "method" ? 25 : 11 }));
    if (p.kind === "method") {
      g.append(txt("text", { x: x + w / 2, y: y + h / 2 + 1, "text-anchor": "middle", "dominant-baseline": "central", class: "gv-title gv-title-method" }, truncate(n.title, 12)));
    } else if (p.kind === "note") {
      g.append(txt("text", { x: x + 20, y: y + 25, class: "gv-title gv-title-note" }, truncate(n.title, 20)));
      g.append(txt("text", { x: x + 20, y: y + 45, class: "gv-state-text" }, "个人笔记 · 我的"));
      g.append(el("circle", { cx: x + w - 20, cy: y + 20, r: 5, class: "gv-note-dot" }));
    } else {
      const stateLabel = states[n.id]?.label || FALLBACK_STATE_LABEL[st] || st;
      let sub = stateLabel;
      if (p.kind === "misconception" && st === "secure") sub = "已修复";
      if (p.kind === "concept" && st === "misconception") {
        const cnt = states[n.id]?.resolutionCount || 0;
        if (cnt > 0) sub = `有误解待修复 · 已纠正 ${cnt} 次`;
      } else if (p.kind === "concept" && (states[n.id]?.pendingCount || 0) > 0) {
        sub = `${stateLabel} · 待确认 ${states[n.id].pendingCount}`;
      } else if (p.kind === "concept" && (states[n.id]?.evidenceCount || 0) > 0 && st !== "unseen") {
        sub = `${stateLabel} · ${states[n.id].evidenceCount} 条证据`;
      }
      g.append(txt("text", { x: x + 16, y: y + 23, class: "gv-title" }, truncate(n.title, 14)));
      g.append(txt("text", { x: x + 16, y: y + 44, class: "gv-state-text" }, truncate(sub, 19)));
      if (p.kind === "misconception" && st === "misconception") {
        const badge = el("g", { class: "gv-badge" });
        badge.append(el("circle", { cx: x + w - 18, cy: y + 18, r: 7 }));
        badge.append(txt("text", { x: x + w - 18, y: y + 18.5, "text-anchor": "middle", "dominant-baseline": "central" }, "!"));
        g.append(badge);
      }
    }
    if (n.summary) g.append(txt("title", {}, `${n.title}\n${n.summary}`));
    g.addEventListener("click", () => onSelect(n.id));
    g.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onSelect(n.id); }
    });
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
    g.append(txt("text", { x: 46, y: personalLabelY, class: "gv-band-label" }, "我的笔记 · 个人层"));
    g.append(txt("text", { x: W - 46, y: personalLabelY, class: "gv-band-hint", "text-anchor": "end" }, "不参与官方掌握度；可提议收录到官方知识库"));
    svg.append(g);
    for (const n of visibleNotes) addNode(allNodes.get("note:" + n.id));
  }
  svg.append(nodeLayer);

  if (!pos.size) {
    const p = document.createElement("p");
    p.className = "gv-empty";
    p.textContent = "当前筛选下没有可展示的节点。";
    container.replaceChildren(p);
    return;
  }
  container.replaceChildren(svg);
}

export function subjectLabel(s) {
  return SUBJECT_LABEL[s] || s;
}
export function typeLabel(t) {
  return TYPE_LABEL[t] || t;
}
