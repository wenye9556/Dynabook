// 交互事件日志（前端）：只记「什么时候写了 / 读了 / 改了」，不存手写图像；批处理发送，失败静默丢弃，不阻塞纸面。
// 与证据账本无关：本模块只 POST /api/interaction，不碰 /api/evidence/*。
const KINDS = new Set([
  "ink_burst", "type", "read_request", "read_result", "reading_confirm", "reading_correct",
  "reveal", "hint", "ai_turn_start", "ai_turn_end", "accept", "dismiss", "lasso", "ask", "compare", "step", "revision",
]);
const IMMEDIATE = new Set(["read_result", "reading_confirm", "reading_correct", "reveal", "hint", "ai_turn_end", "type", "compare", "revision"]);
const TEXT = { notebookId: 80, pageId: 80, slot: 16, step: 16, origin: 16, intent: 32, trigger: 16, pointerType: 16, quote: 40, action: 16 };
const NUMS = ["strokes", "chars", "firstStrokeMs", "totalMs", "level"];
let queue = [], timer = null;

function clean(kind, data) {
  if (!KINDS.has(kind) || !data || typeof data !== "object") return null;
  const ev = { kind, at: Date.now() };
  for (const [key, max] of Object.entries(TEXT)) {
    if (typeof data[key] === "string" && data[key].trim()) ev[key] = data[key].trim().slice(0, max);
  }
  for (const key of NUMS) if (Number.isFinite(data[key]) && data[key] >= 0) ev[key] = Math.round(data[key]);
  if (typeof data.replay === "boolean") ev.replay = data.replay;
  if (typeof data.changed === "boolean") ev.changed = data.changed;
  return ev;
}

export function logInteraction(kind, data = {}) {
  const ev = clean(kind, data);
  if (!ev) return;
  queue.push(ev);
  if (IMMEDIATE.has(kind) || queue.length >= 16) flushInteraction();
  else if (!timer) timer = setTimeout(() => flushInteraction(), 1200);
}

export function flushInteraction(keepalive = false) {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length) return;
  const events = queue;
  queue = [];
  try {
    fetch("/api/interaction", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events }), keepalive,
    }).catch(() => {});
  } catch {
    // 离线 / 测试环境没有 fetch：丢掉这一小批，不打断书写
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => flushInteraction(true));
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushInteraction(true); });
}
