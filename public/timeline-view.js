// 学习轨迹（证据时间线 + 掌握度迷你趋势线）：纯 DOM / SVG，无图表库。
// 数据由调用方从 /api/export/report（evidence）与 /api/mastery/history（history）取来后传入。
import { h, sourceText, outcomeText } from "./p0-ui.js";
import { t } from "./i18n-p0.js";

const SVG_NS = "http://www.w3.org/2000/svg";
function s(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    node.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === undefined || c === null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

const pad2 = (n) => String(n).padStart(2, "0");
function localDayKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// 只保留有意义的作答 / 复习 / 确认事件：confirmed + suggested，过滤纯浏览（exposure）。
export function timelineEvents(evidence = []) {
  return (Array.isArray(evidence) ? evidence : [])
    .filter((e) => e && (e.status === "confirmed" || e.status === "suggested") && e.sourceType !== "exposure")
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function groupByDay(events = []) {
  const map = new Map();
  for (const e of events) {
    const key = localDayKey(e.createdAt) || "—";
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return [...map.entries()]
    .map(([date, items]) => ({ date, items }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// 日期 → 天数（按日历算，不看时刻）：横轴按日期的真实间隔排点；认不出的日期返回 NaN
function dayNumber(dateStr) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(dateStr || ""));
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
  const t = new Date(dateStr).getTime();
  return Number.isNaN(t) ? NaN : Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000);
}

function trendPoints(history = [], fallbackTotal = 17) {
  const rows = [];
  for (const hEntry of Array.isArray(history) ? history : []) {
    if (!hEntry || typeof hEntry.date !== "string") continue;
    const c = hEntry.summary?.concepts;
    const day = dayNumber(hEntry.date);
    if (!c || !Number.isFinite(day)) continue;
    const total = Number(c.total) > 0 ? Number(c.total) : fallbackTotal;
    rows.push({
      date: hEntry.date,
      day,
      total,
      explored: Number(c.explored) || 0,
      mastered: Number(c.mastered) || 0,
    });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

function buildTrend(rows) {
  const W = 720, H = 196;
  const padL = 40, padR = 24, padT = 18, padB = 36;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const yMax = Math.max(1, ...rows.map((r) => Math.max(r.total, r.explored, r.mastered)));
  // 横轴按日期的先后与间隔排点（断了两周就看得出断了，不再按下标等距）；只有一个日期时点落在正中
  const first = rows[0].day, span = rows[rows.length - 1].day - first;
  const xOf = (r) => (span > 0 ? padL + (plotW * (r.day - first)) / span : padL + plotW / 2);
  const yOf = (v) => padT + plotH * (1 - Math.min(v, yMax) / yMax);

  const svg = s("svg", { class: "tl-chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": t("tl.trendAria"), preserveAspectRatio: "xMidYMid meet" });
  // 网格与 y 轴刻度
  for (const v of [0, Math.round(yMax / 2), yMax]) {
    const y = yOf(v);
    svg.append(s("line", { class: "tl-grid", x1: padL, y1: y, x2: W - padR, y2: y }));
    svg.append(s("text", { class: "tl-axis", x: padL - 8, y: y + 4, "text-anchor": "end" }, v));
  }
  // x 轴日期标签：首尾都标，中间的只在离上一个标签够远时才标（点不再等距，不能按下标取）
  const minGap = plotW / 6;
  const ticks = [{ x: xOf(rows[0]), date: rows[0].date }];
  for (const r of rows.slice(1, -1)) {
    const x = xOf(r);
    if (x - ticks[ticks.length - 1].x >= minGap) ticks.push({ x, date: r.date });
  }
  if (rows.length > 1) {
    const end = { x: xOf(rows[rows.length - 1]), date: rows[rows.length - 1].date };
    while (end.x - ticks[ticks.length - 1].x < minGap) ticks.pop();
    ticks.push(end);
  }
  for (const tk of ticks) {
    svg.append(s("text", { class: "tl-axis", x: tk.x, y: H - 12, "text-anchor": "middle" }, tk.date.slice(5)));
  }

  const series = [
    { key: "explored", cls: "tl-line-explored", dotCls: "tl-dot-explored" },
    { key: "mastered", cls: "tl-line-mastered", dotCls: "tl-dot-mastered" },
  ];
  for (const sr of series) {
    const pts = rows.map((r) => `${xOf(r)},${yOf(r[sr.key])}`).join(" ");
    if (rows.length > 1) {
      svg.append(s("polyline", { class: `tl-line ${sr.cls}`, points: pts, fill: "none" }));
    }
  }

  const tip = h("p", { class: "tl-tip", role: "status", "aria-live": "polite" }, t("tl.hint"));
  const showTip = (r) => { tip.textContent = t("tl.pointTip", r.date, r.explored, r.total, r.mastered); };
  const attach = (node, r) => {
    const show = () => showTip(r);
    node.addEventListener("pointerenter", show);
    node.addEventListener("focus", show);
    node.addEventListener("click", show);
    node.addEventListener("pointerleave", () => { if (document.activeElement !== node) tip.textContent = t("tl.hint"); });
  };

  rows.forEach((r) => {
    for (const sr of series) {
      const g = s("g", {
        class: `tl-point ${sr.dotCls}`, tabindex: "0", role: "button",
        "aria-label": t("tl.pointTip", r.date, r.explored, r.total, r.mastered),
        "data-date": r.date,
      });
      g.append(s("circle", { class: "tl-point-hit", cx: xOf(r), cy: yOf(r[sr.key]), r: 15 }));
      g.append(s("circle", { class: "tl-point-dot", cx: xOf(r), cy: yOf(r[sr.key]), r: 5 }));
      g.append(s("title", {}, t("tl.pointTip", r.date, r.explored, r.total, r.mastered)));
      attach(g, r);
      svg.append(g);
    }
  });

  const legend = h("div", { class: "tl-legend" },
    h("span", { class: "tl-legend-item" }, h("span", { class: "tl-swatch tl-swatch-explored" }), t("tl.trendExplored")),
    h("span", { class: "tl-legend-item" }, h("span", { class: "tl-swatch tl-swatch-mastered" }), t("tl.trendMastered")),
  );
  return h("div", { class: "tl-trend-body" },
    h("div", { class: "tl-chart-wrap" }, svg),
    tip,
    legend,
  );
}

/**
 * @param {HTMLElement} container
 * @param {{evidence?:Array, nodes?:Array, history?:Array, states?:Object, onSelect?:(id:string)=>void, onRefresh?:()=>void}} data
 */
export function renderTimeline(container, data = {}) {
  const evidence = timelineEvents(data.evidence);
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  const titleOf = new Map(nodes.map((n) => [n.id, n.title]));
  const historyRows = trendPoints(data.history, Math.max(1, nodes.filter((n) => n.type === "concept").length));

  const header = h("div", { class: "tl-head" },
    h("div", {},
      h("h2", {}, t("tl.title")),
      h("p", { class: "panel-sub" }, t("tl.sub")),
    ),
    data.onRefresh ? h("button", { class: "btn small", type: "button", onclick: data.onRefresh }, t("tl.refresh")) : null,
  );

  const trend = h("section", { class: "tl-trend", "aria-label": t("tl.trendTitle") },
    h("h3", { class: "tl-section-title" }, t("tl.trendTitle")),
    historyRows.length ? buildTrend(historyRows) : h("div", { class: "empty" }, t("tl.empty")),
  );

  let body;
  if (!evidence.length) {
    body = h("div", { class: "empty tl-empty" }, t("tl.empty"));
  } else {
    const days = groupByDay(evidence);
    body = h("div", { class: "tl-days", role: "list" },
      ...days.map((d) => h("article", { class: "tl-day", role: "listitem" },
        h("div", { class: "tl-day-mark", "aria-hidden": "true" }, h("span", { class: "tl-day-dot" })),
        h("header", { class: "tl-day-head" },
          h("time", { class: "tl-day-date", datetime: d.date }, d.date),
          h("span", { class: "tl-day-count" }, t("tl.dayCount", d.items.length)),
        ),
        h("div", { class: "tl-day-events" },
          ...d.items.map((e) => {
            const suggested = e.status === "suggested";
            const nodeTitle = titleOf.get(e.conceptId) || e.conceptId;
            return h("button", { class: `tl-event${suggested ? " pending" : ""}`, type: "button", onclick: () => data.onSelect && data.onSelect(e.conceptId) },
              h("span", { class: "tl-event-top" },
                h("span", { class: "tl-event-title" }, nodeTitle),
                suggested ? h("span", { class: "mini-tag pending" }, t("tag.pending")) : null,
              ),
              h("span", { class: "tl-event-badges" },
                h("span", { class: "chip plain" }, outcomeText(e)),
                h("span", { class: "tl-event-source" }, sourceText(e)),
              ),
              e.quote ? h("span", { class: "tl-event-quote" }, e.quote) : null,
            );
          }),
        ),
      )),
    );
  }

  container.replaceChildren(
    header,
    trend,
    h("section", { class: "tl-events" },
      h("div", { class: "tl-events-head" },
        h("h3", { class: "tl-section-title" }, t("tl.title")),
        evidence.length ? h("span", { class: "tl-note" }, t("tl.filterNote")) : null,
      ),
      body,
    ),
  );
}
