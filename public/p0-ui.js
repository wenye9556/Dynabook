import { t, getLang, STR } from "./i18n-p0.js";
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

// 取数据统一走这里，两层兜底（红线 11）：
//   ① 连不上服务——服务没启动，或连接瞬断。装成应用后服务没启动时页面本身还能从缓存里打开，但取数据必然失败。
//      只读请求（GET / HEAD）自动重试两次，瞬断时使用者感觉不到；会改数据的请求不重试（不知道上一次有没有生效）。
//   ② 报错永远是学习者语言：浏览器原始的「Failed to fetch」不进界面，换成「先把 Dynabook 打开再重来」。
const RETRY_DELAYS = [150, 400];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function offlineError(url, cause) {
  console.warn("[api] 连不上服务：", url, cause?.message || cause || "");
  return Object.assign(new Error(t("err.offline")), { offline: true });
}

export async function api(url, options = {}) {
  const opts = { ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } };
  if (opts.body && typeof opts.body !== "string") opts.body = JSON.stringify(opts.body);
  const readonly = !opts.method || /^(GET|HEAD)$/i.test(opts.method);
  for (let attempt = 0; ; attempt++) {
    const retry = readonly && attempt < RETRY_DELAYS.length;
    let res;
    try { res = await fetch(url, opts); }
    catch (e) {
      if (e?.name === "AbortError" || e?.name === "TimeoutError") throw e;   // 调用方自己取消 / 自己限时，不归这里管
      if (!retry) throw offlineError(url, e);
      await sleep(RETRY_DELAYS[attempt]);
      continue;
    }
    let text;
    // 先整个读成文字：读到一半断了属于「连不上」（重试）；读完了但不是 JSON 才算内容不对（不重试，照旧当空内容）
    try { text = await res.text(); }
    catch (e) {
      if (!retry) throw offlineError(url, e);
      await sleep(RETRY_DELAYS[attempt]);
      continue;
    }
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      console.warn("[api]", url, res.status, data?.error || "");
      const e = new Error(t("err.requestFailed"));
      e.status = res.status;
      // 服务端给可操作的 4xx 配了码（如 proposal_stale「提案已过期」）：原样带出，由 codeMessage() 按码翻译成当前语言。
      // 原话不进界面——有些原话是工程味且只有中文（红线 11）；5xx 一律不带码，照旧是通用句
      e.serverCode = res.status >= 400 && res.status < 500 && typeof data?.code === "string" ? data.code : null;
      throw e;
    }
    return data;
  }
}

// 给学习者看的一句话：api() 与页面自己抛出的报错（普通 Error）原样用；浏览器 / 代码的原始报错（TypeError、DOMException 等）
// 换成一句人话，原文进 console——界面上不许出现「Failed to fetch」「Cannot read properties of …」这类话。
export function errMsg(e) {
  if (e instanceof Error && e.constructor === Error) return e.message;
  console.warn("[ui] 原始报错：", e);
  return t("err.unexpected");
}

// 服务端带码的可操作报错（如提案过期、复习已记过）：按「码」查字典，给当前语言的一句话；字典里没有这个码就返回 null，
// 由调用方照旧走 errMsg()。显示处统一写成 codeMessage(e) || errMsg(e)。
export function codeMessage(e) {
  const code = e?.serverCode;
  if (typeof code !== "string" || !code) return null;
  const key = `err.code.${code}`;
  return Object.prototype.hasOwnProperty.call(STR[getLang()], key) ? t(key) : null;
}

// 取数据失败时的占位框：一句话加一个「重试」。连不上服务时那句话本身已经说明了下一步（先打开 Dynabook），不再套「加载失败：」
export function loadFailedBox(prefixKey, e, retry) {
  return h("div", { class: "empty load-failed" },
    h("div", {}, e?.offline ? e.message : t(prefixKey, errMsg(e))),
    h("button", { class: "btn ghost small", type: "button", onclick: retry }, t("common.retry")),
  );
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
// classroom_self：课堂里学生点了「把这次作答记下来」才入账的自评（2026-12-25 起有了生产者，标签必须跟上有，否则证据行直接显示内部名称）
export const SOURCE_LABELS = liveLabels(["guide_step", "exposure", "reflection", "review_self", "classroom_self", "teacher_confirm"], "source");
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

// 自评证据（复习 / 课堂）记下的结果有时与学生选的档位对不上：回答是「不知道」时，不管选哪一档都按最低档记（lib/evidence.mjs 的
// selfRatingOutcome），学生选的档位留在 sourceRef.selfRating。这时把两样都如实写出来，免得学生以为自己选的档位被改了。
const SELF_RATING_OUTCOME = { explain: "correct", getting_there: "partial", not_yet: "incorrect" };
function selfOutcomeText(e) {
  const chosen = e.sourceRef?.selfRating;
  if (chosen !== "not_yet" && SELF_RATING_OUTCOME[chosen] && e.outcome === "incorrect") {
    return t("outcome.self.dontKnow", t(`review.rating.${chosen}`), t("outcome.self.incorrect"));
  }
  return localized("outcome.self", e.outcome, "outcome.self.default");
}

export function outcomeText(e) {
  if (!e) return "";
  // 课堂自评与复习自评是同一种自述（能讲清楚 / 有点思路 / 还不稳），说法相同
  if (e.sourceType === "review_self" || e.sourceType === "classroom_self") return selfOutcomeText(e);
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

// ---------- 知识库节点在界面上的说法（中英） ----------
// 知识库节点自带英文字段（title_en / summary_en / stage_en / rubric_en / body_en / linkRefs_en）。界面语言为 en 时取英文；
// 空的或根本没有的退回中文——提案收录的新卡（user. 开头）没有英文，旧学习包里也没有这些字段。中文界面一律中文。
// 返回挑好的六个说法（新对象），不改传入的节点；map / teacher / graph-view 共用。
const rubricUsable = (list) => Array.isArray(list) && list.length > 0
  && list.every((r) => r && typeof r.criterion === "string" && r.criterion.trim());
export function nodeInView(node, lang = getLang()) {
  const n = node || {};
  const en = lang === "en";
  const text = (v, base) => (en && typeof v === "string" && v.trim() ? v : typeof base === "string" ? base : "");
  const list = (v, base) => (en && Array.isArray(v) && v.length ? v : Array.isArray(base) ? base : []);
  return {
    title: text(n.title_en, n.title),
    summary: text(n.summary_en, n.summary),
    stage: text(n.stage_en, n.stage),
    rubric: en && rubricUsable(n.rubric_en) ? n.rubric_en : Array.isArray(n.rubric) ? n.rubric : [],
    body: text(n.body_en, n.body),
    linkRefs: list(n.linkRefs_en, n.linkRefs),
  };
}

// ---------- 今日复习：来源、任务类型、理由 ----------
// 服务端的复习队列里带着拼好的中文理由和内部任务类型（lib/mastery.mjs，冻结件，不改它）。界面不显示它们，
// 而是用条目里的结构化字段（来源、任务类型、知识点、节点状态）按当前语言在这里重新拼。
const REVIEW_TASK_KEYS = { explain: "review.task.explain", compare: "review.task.compare", experiment: "review.task.experiment", quiz: "review.task.quiz" };
const REVIEW_REASON_KEYS = { insufficient: "review.reason.insufficient", emerging: "review.reason.emerging", secure: "review.reason.secure", transfer: "review.reason.transfer" };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const textOf = (key, ...args) => (key && has(STR[getLang()], key) ? t(key, ...args) : "");

// 任务的来源：AI 同桌生成的任务 createdBy.role 是 "system"；老师（及家长）布置的、没写来源的旧学习包，都说「老师布置」
export function assignmentSource(a) {
  return a?.createdBy?.role === "system" ? "deskmate" : "teacher";
}

// 学习者能懂的任务类型名；不认识的类型退回「复习」
export function reviewTaskText(taskType) {
  return textOf(has(REVIEW_TASK_KEYS, taskType) ? REVIEW_TASK_KEYS[taskType] : null) || t("review.taskFallback");
}

// 一条复习条目在界面上的说法：{ source: "teacher" | "deskmate" | "system", task, reason }
export function reviewItemView(item, graph = {}) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const nodeOf = (id) => nodes.find((n) => n?.id === id) || null;
  const a = item?.kind === "assignment" ? item.assignment : null;
  if (a) {
    const names = (Array.isArray(a.conceptIds) ? a.conceptIds : []).map(nodeOf).filter(Boolean).map((n) => nodeInView(n).title);
    return {
      source: assignmentSource(a), task: reviewTaskText(a.taskType),
      reason: names.length ? t("review.forNode", names.join(t("list.comma"))) : "",
    };
  }
  // 系统建议：与 buildReviewQueue 的几种情况一一对应（误解待修复；到期的证据不足 / 初步理解 / 基本掌握 / 可迁移）
  const node = nodeOf(item?.nodeId);
  const st = (graph.states || {})[item?.nodeId] || {};
  const key = node?.type === "misconception"
    ? (st.resolutionCount > 0 ? "review.reason.misPartly" : "review.reason.misNew")
    : (has(REVIEW_REASON_KEYS, st.state) ? REVIEW_REASON_KEYS[st.state] : null);
  return { source: "system", task: "", reason: textOf(key, st.resolutionCount) };
}

// 今日复习的小标题：服务端的 counts 把老师与 AI 同桌的任务合在一起，这里按来源拆开；清单被截断、看不全时只报总数，不猜
export function reviewSubLine(queue) {
  const counts = queue?.counts || {};
  const assigned = (Array.isArray(queue?.items) ? queue.items : []).filter((i) => i?.kind === "assignment" && i.assignment);
  if (!counts.assignments) return t("map.reviewSubDefault");
  const sys = counts.recommendations || 0;
  if (assigned.length !== counts.assignments) return t("map.reviewSubTasks", counts.assignments, sys);
  const desk = assigned.filter((i) => assignmentSource(i.assignment) === "deskmate").length;
  return t("map.reviewSubSplit", assigned.length - desk, desk, sys);
}

// 诊断步骤行里的耗时（占位值，句架仍是 diag.stepsTotal）：不足 1 秒——演示回放常常一瞬间就完——不给「0」，给「不到 1」。
// 这两个字跟界面语言走；等字典可以动的时候再收成词条。
export function diagElapsedValue(elapsedMs) {
  if (elapsedMs < 1000) return getLang() === "en" ? "under 1" : "不到 1";
  return Math.round(elapsedMs / 1000);
}
