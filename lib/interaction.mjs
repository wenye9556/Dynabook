// 交互事件日志：只追加，与证据账本（evidence.jsonl）物理分离；不存手写图像，学生原话最多 40 字。
// 用途：算「学生写了几次 / AI 读了几次 / 读回被改了几次 / 首次落笔多久」这类过程指标（见 docs/改造计划-7.md M0）。
// 它不改变任何掌握度或证据语义：账本规则仍只在 lib/evidence.mjs / lib/mastery.mjs 里。
import fs from "node:fs";
import path from "node:path";
import { resolveOpts, learnerDir, ensureDir, fail } from "./config.mjs";

export const INTERACTION_KINDS = [
  "ink_burst", "type", "read_request", "read_result", "reading_confirm", "reading_correct",
  "reveal", "hint", "ai_turn_start", "ai_turn_end", "accept", "dismiss", "lasso", "ask", "compare", "step", "revision",
];
const KINDS = new Set(INTERACTION_KINDS);
const TEXT_FIELDS = { notebookId: 80, pageId: 80, slot: 16, step: 16, origin: 16, intent: 32, trigger: 16, pointerType: 16, quote: 40, action: 16 };
const NUM_FIELDS = ["strokes", "chars", "firstStrokeMs", "totalMs", "level"];

export function interactionFile(dataDir, learnerId) {
  return path.join(learnerDir(dataDir, learnerId), "interaction.jsonl");
}

// 单条事件：只留白名单字段；多余字段丢掉（不把整页截图或自由文本顺手写进来）。
export function normalizeInteraction(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw fail(400, "事件格式不对");
  if (!KINDS.has(raw.kind)) throw fail(400, "不认识的事件类型");
  const out = { kind: raw.kind, at: new Date(now).toISOString() };
  for (const [key, max] of Object.entries(TEXT_FIELDS)) {
    if (raw[key] === undefined || raw[key] === null) continue;
    if (typeof raw[key] !== "string") throw fail(400, "事件字段不合法");
    const value = raw[key].trim();
    if (value) out[key] = value.slice(0, max);
  }
  for (const key of NUM_FIELDS) {
    if (raw[key] === undefined || raw[key] === null) continue;
    if (typeof raw[key] !== "number" || !Number.isFinite(raw[key]) || raw[key] < 0 || raw[key] > 1e9) throw fail(400, "事件数字不合法");
    out[key] = Math.round(raw[key]);
  }
  if (raw.replay !== undefined) {
    if (typeof raw.replay !== "boolean") throw fail(400, "事件字段不合法");
    out.replay = raw.replay;
  }
  if (raw.changed !== undefined) {
    if (typeof raw.changed !== "boolean") throw fail(400, "事件字段不合法");
    out.changed = raw.changed;
  }
  if (raw.at !== undefined) {
    const d = typeof raw.at === "number" ? new Date(raw.at) : new Date(String(raw.at));
    if (!Number.isNaN(d.getTime())) out.at = d.toISOString();
  }
  return out;
}

// 追加前先看最后一个字节：半行结尾时补一个换行，避免下一条粘在半行后面（与证据账本同一做法）。
// 补的只是末尾一个字节，已有字节一个不动——日志仍然只追加。
function appendLines(file, lines) {
  ensureDir(path.dirname(file));
  let pad = "";
  let fd = null;
  try {
    fd = fs.openSync(file, "r");
    const { size } = fs.fstatSync(fd);
    if (size > 0) {
      const last = Buffer.alloc(1);
      fs.readSync(fd, last, 0, 1, size - 1);
      if (last[0] !== 0x0a) pad = "\n";
    }
  } catch (e) {
    if (e?.code !== "ENOENT") throw e;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  fs.appendFileSync(file, pad + lines.join("\n") + "\n", "utf8");
}

export function appendInteractions(events, opts = {}, now = Date.now()) {
  if (!Array.isArray(events) || !events.length) throw fail(400, "没有要记录的事件");
  if (events.length > 60) throw fail(400, "一次记录的事件太多");
  // 测试者代号由服务端从局域网登录 cookie 取（见 lib/lan.mjs），客户端送来的字段不会写进来。
  const tester = typeof opts.tester === "string" ? opts.tester.trim().slice(0, 24) : "";
  const rows = events.map((e) => {
    const ev = normalizeInteraction(e, now);
    if (tester) ev.tester = tester;
    return JSON.stringify(ev);
  });
  const { dataDir, learnerId } = resolveOpts(opts);
  appendLines(interactionFile(dataDir, learnerId), rows);
  return rows.length;
}

export function readInteractions(opts = {}, { limit = 200, notebookId } = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  const tester = typeof opts.tester === "string" && opts.tester ? opts.tester : "";
  const file = interactionFile(dataDir, learnerId);
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e === "object" && KINDS.has(e.kind) && (!notebookId || e.notebookId === notebookId) && (!tester || e.tester === tester)) out.push(e);
    } catch {
      // 单行损坏不影响其余事件
    }
  }
  return out.slice(-Math.max(1, Math.min(1000, Number(limit) || 200)));
}
