// P0 页面共用的小工具：安全 DOM 构造（只用 textContent）、API、下载、日期、状态标签。
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "disabled" || k === "checked" || k === "selected" || k === "hidden") node[k] = Boolean(v);
    else node.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === undefined || c === null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export async function api(url, options = {}) {
  const opts = { ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } };
  if (opts.body && typeof opts.body !== "string") opts.body = JSON.stringify(opts.body);
  const res = await fetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const e = new Error(data?.error || `请求失败（${res.status}）`);
    e.status = res.status;
    throw e;
  }
  return data;
}

export function randomId(prefix = "id_") {
  try {
    if (globalThis.crypto?.randomUUID) return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  } catch {}
  const bytes = new Uint8Array(6);
  try {
    if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return prefix + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function fmtDate(iso, withTime = false) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = (n) => String(n).padStart(2, "0");
  const base = `${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${base} ${p(d.getHours())}:${p(d.getMinutes())}` : base;
}

export function downloadJson(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function readFileJson(file, maxBytes) {
  if (!file) throw new Error("没有选择文件");
  if (file.size > maxBytes) throw new Error(`文件过大（上限 ${Math.round(maxBytes / 1024 / 1024)} MB）`);
  let text;
  try { text = await file.text(); } catch { throw new Error("无法读取文件"); }
  try { return JSON.parse(text); } catch { throw new Error("文件不是有效的 JSON"); }
}

let toastTimer = null;
export function toast(message, kind = "info", ms = 3200) {
  let el = document.getElementById("toast");
  if (!el) { el = h("div", { id: "toast", class: "p0-toast" }); document.body.append(el); }
  el.textContent = message;
  el.className = `p0-toast ${kind}`;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), ms);
}

export const STATE_LABELS = {
  unseen: "未接触", insufficient: "证据不足", emerging: "初步理解",
  secure: "基本掌握", transfer: "可迁移", misconception: "有误解待修复",
};
export const STATE_SHORT = {
  unseen: "未接触", insufficient: "证据不足", emerging: "初步理解",
  secure: "基本掌握", transfer: "可迁移", misconception: "待修复",
};
export const SOURCE_LABELS = {
  guide_step: "引导课作答", exposure: "探索记录", reflection: "最终解释",
  review_self: "自主复习", teacher_confirm: "老师确认",
};
export const OUTCOME_LABELS = {
  correct: "首次答对", corrected: "修正后答对", partial: "部分正确", incorrect: "未答对",
  observed: "先猜一次", triggered: "触发误解", resolved: "纠正证据",
};
export const SUBJECT_LABELS = { physics: "物理", chemistry: "化学", history: "历史", cross: "跨学科" };
export const TYPE_LABELS = { concept: "概念", method: "跨学科方法", misconception: "常见误解", note: "个人笔记" };
export const TASK_LABELS = { explain: "解释", compare: "对比", experiment: "实验", quiz: "小测" };

export function stateChip(state, label) {
  return h("span", { class: `chip state-chip state-${state || "unseen"}` }, h("span", { class: "chip-dot" }), label || STATE_LABELS[state] || state || "未接触");
}

export function outcomeText(e) {
  if (!e) return "";
  if (e.sourceType === "review_self") return { correct: "自评：能讲清楚", resolved: "自评：能讲清楚", partial: "自评：有点思路", incorrect: "自评：还不稳" }[e.outcome] || "自评";
  if (e.sourceType === "reflection") return { correct: "建议：正确", partial: "建议：部分正确", incorrect: "建议：未答对" }[e.outcome] || "建议";
  if (e.sourceType === "teacher_confirm") return { correct: "老师确认：已掌握", resolved: "老师确认：已纠正" }[e.outcome] || "老师确认";
  return OUTCOME_LABELS[e.outcome] || e.outcome;
}

export function sourceText(e) {
  const src = SOURCE_LABELS[e.sourceType] || e.sourceType;
  const step = e.sourceRef?.step;
  if (e.sourceType === "guide_step" && typeof step === "number") return `${src} · 第 ${step + 1} 步`;
  if (e.sourceType === "exposure" && typeof step === "number") return `${src} · 第 ${step + 1} 步`;
  if (e.sourceType === "reflection") return "最终解释 · 待确认建议";
  return src;
}

export function initEink() {
  const params = new URLSearchParams(location.search);
  let on = params.get("eink") === "1" || localStorage.getItem("dyna.eink") === "1";
  if (params.get("eink") === "0") on = false;
  const apply = () => document.body.classList.toggle("eink", on);
  apply();
  return {
    get on() { return on; },
    toggle() { on = !on; localStorage.setItem("dyna.eink", on ? "1" : "0"); apply(); return on; },
  };
}

export function openDialog(dialog) {
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}
export function closeDialog(dialog) {
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

export function scorePercent(v) {
  return Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100);
}
