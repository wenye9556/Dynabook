import { t } from "./i18n-p0.js";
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
    console.warn("[api]", url, res.status, data?.error || "");
    const e = new Error(t("err.requestFailed"));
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
  if (!file) throw new Error(t("err.noFile"));
  if (file.size > maxBytes) throw new Error(t("err.fileTooLarge", Math.round(maxBytes / 1024 / 1024)));
  let text;
  try { text = await file.text(); } catch { throw new Error(t("err.readFile")); }
  try { return JSON.parse(text); } catch { throw new Error(t("err.badJson")); }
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

// 枚举标签：用 getter 暴露，读取时跟随当前语言；保持原有对象访问方式（STATE_LABELS.unseen 等）不变。
function liveLabels(keys, prefix) {
  const o = {};
  for (const k of keys) Object.defineProperty(o, k, { enumerable: true, get: () => t(`${prefix}.${k}`) });
  return o;
}
const STATE_KEYS = ["unseen", "insufficient", "emerging", "secure", "transfer", "misconception"];
export const STATE_LABELS = liveLabels(STATE_KEYS, "state");
export const STATE_SHORT = liveLabels(STATE_KEYS, "state.short");
export const SOURCE_LABELS = liveLabels(["guide_step", "exposure", "reflection", "review_self", "teacher_confirm"], "source");
export const OUTCOME_LABELS = liveLabels(["correct", "corrected", "partial", "incorrect", "observed", "triggered", "resolved"], "outcome");
export const SUBJECT_LABELS = liveLabels(["physics", "chemistry", "history", "cross"], "subject");
export const TYPE_LABELS = liveLabels(["concept", "method", "misconception", "note"], "type");
export const TASK_LABELS = liveLabels(["explain", "compare", "experiment", "quiz"], "task");

// 当前语言下的状态名；未知状态回退到传入的 label 或原文。
export function stateText(state, fallback) {
  if (state && STATE_KEYS.includes(state)) return t(`state.${state}`);
  return fallback || state || t("state.unseen");
}

export function stateChip(state, label) {
  const st = state || "unseen";
  const text = stateText(st, label);
  return h("span", { class: `chip state-chip state-${st}` }, h("span", { class: "chip-dot" }), text);
}

function localized(prefix, value, fallbackKey) {
  if (value === undefined || value === null) return t(fallbackKey);
  const key = `${prefix}.${value}`;
  const v = t(key);
  return v === key ? t(fallbackKey) : v;
}

export function outcomeText(e) {
  if (!e) return "";
  if (e.sourceType === "review_self") return localized("outcome.self", e.outcome, "outcome.self.default");
  if (e.sourceType === "reflection") return localized("outcome.reflection", e.outcome, "outcome.reflection.default");
  if (e.sourceType === "teacher_confirm") return localized("outcome.teacher", e.outcome, "outcome.teacher.default");
  return OUTCOME_LABELS[e.outcome] || e.outcome || "";
}

export function sourceText(e) {
  const src = SOURCE_LABELS[e.sourceType] || e.sourceType;
  const step = e.sourceRef?.step;
  if (e.sourceType === "guide_step" && typeof step === "number") return `${src}${t("source.step", step + 1)}`;
  if (e.sourceType === "exposure" && typeof step === "number") return `${src}${t("source.step", step + 1)}`;
  if (e.sourceType === "reflection") return t("source.reflectionPending");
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
