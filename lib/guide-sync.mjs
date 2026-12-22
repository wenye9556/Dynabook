// 引导课 notebook.journey → 证据账本：幂等、异步入队、可 drain。
import fs from "node:fs";
import path from "node:path";
import { guides, courseFor } from "../public/guide-data.js";
import { loadGuideMap, DEFAULT_GUIDE_MAP_FILE } from "./guide-map.mjs";
import { readLedger, projectLedger, appendEvidence, appendDecision, normalizeText } from "./evidence.mjs";
import { evaluateReflection } from "./mastery.mjs";
import { resolveOpts, notebooksDir } from "./config.mjs";
import { isUnsafeText } from "../public/p0-validate.js";

const MODEL_VERSION = "p0-mastery-v1";

export function syncNotebookEvidence(nb, opts = {}) {
  const empty = { appended: 0, skipped: 0, decisions: 0 };
  if (!nb || nb.mode !== "guide" || !nb.guide || !nb.journey) return empty;
  const baseGuide = guides[nb.guide];
  if (!baseGuide) return empty;
  const lang = nb.lang === "en" ? "en" : "zh";
  const guide = courseFor(nb.guide, lang) || baseGuide;
  const map = opts.guideMap || loadGuideMap(opts.guideMapFile || DEFAULT_GUIDE_MAP_FILE);
  const gm = map.guides?.[nb.guide];
  if (!gm) return empty;

  const { learnerId } = resolveOpts(opts);
  const now = opts.now ? new Date(opts.now).toISOString() : new Date().toISOString();
  const projected = projectLedger(readLedger(opts));
  const existingKeys = new Set(projected.map((e) => e.dedupeKey).filter(Boolean));
  const newEvents = [];
  const supersede = [];
  const keyOf = (...parts) => [learnerId, nb.guide, ...parts].join("|");
  const push = (ev) => {
    if (existingKeys.has(ev.dedupeKey)) return;
    existingKeys.add(ev.dedupeKey);
    newEvents.push(ev);
  };
  const baseRef = { guide: nb.guide, notebookId: nb.id };
  const record = Array.isArray(nb.journey.record) ? nb.journey.record : [];

  for (const sm of gm.steps || []) {
    const i = sm.index;
    const r = record[i];
    if (!r) continue;
    const step = guide.steps[i];
    const baseStep = baseGuide.steps[i];
    const attempts = Array.isArray(r.attempts) ? r.attempts.filter((x) => typeof x === "string") : [];
    const selected = r.selected || step?.choices?.[r.selection] || attempts[0] || "";
    const hasActivity = i === 0 || attempts.length > 0 || (Array.isArray(r.visited) && r.visited.length > 0);
    if (hasActivity) {
      push({
        dedupeKey: keyOf(i, "exposure"),
        conceptId: sm.conceptId,
        sourceType: "exposure",
        sourceRef: { ...baseRef, step: i, kind: i === 0 ? "prediction" : "exploration" },
        outcome: "observed",
        independence: "not_applicable",
        strength: 0.1,
        confidence: 0.2,
        quote: String(selected).slice(0, 200),
        status: "confirmed",
        verification: "auto",
        createdAt: now,
        modelVersion: MODEL_VERSION,
      });
    }
    if (i === 0) continue; // 预测只记 exposure

    const first = attempts[0] || null;
    // 英文笔记本的 attempts 是英文选项文本；用“下标”把本地化选项映射回中文 guide-map。
    const firstIndex = first !== null && step ? step.choices.indexOf(first) : -1;
    const firstCorrect = firstIndex >= 0 && step?.correct !== undefined && firstIndex === step.correct;

    // 只有最终通过才记 performance；attemptIndex 固定为首次作答索引 0，不随后续重试变化。
    if (r.passed === true && first !== null && firstIndex >= 0) {
      push({
        dedupeKey: keyOf(i, "performance", "0", normalizeText(first)),
        conceptId: sm.conceptId,
        sourceType: "guide_step",
        sourceRef: { ...baseRef, lang, step: i, attemptIndex: 0, choiceIndex: firstIndex, attemptsCount: attempts.length, firstAttempt: first },
        outcome: firstCorrect ? "correct" : "corrected",
        independence: firstCorrect ? "independent" : "after_feedback",
        strength: 1,
        confidence: 0.9,
        quote: first,
        status: "confirmed",
        verification: "auto",
        createdAt: now,
        modelVersion: MODEL_VERSION,
      });
    }

    // 首次答错且选项映射到误解 → 触发误解（即使后来通过也保留，等待后续解除）。
    if (first !== null && firstIndex >= 0 && step?.correct !== undefined && !firstCorrect) {
      const zhChoice = baseStep?.choices?.[firstIndex];
      const misId = zhChoice ? sm.choices?.[zhChoice]?.misconceptionId : null;
      if (misId) {
        push({
          dedupeKey: keyOf(i, "misconception", misId, "0", normalizeText(first)),
          conceptId: misId,
          sourceType: "guide_step",
          sourceRef: { ...baseRef, lang, step: i, attemptIndex: 0, choiceIndex: firstIndex, firstAttempt: first, triggersFrom: sm.conceptId },
          outcome: "triggered",
          independence: "independent",
          strength: 1,
          confidence: 0.9,
          quote: first,
          status: "confirmed",
          verification: "auto",
          createdAt: now,
          modelVersion: MODEL_VERSION,
        });
      }
    }
  }

  // 最终解释：只生成待确认建议；不直接计分。新答案会 supersede 旧的 pending 建议。
  const answer = String(nb.journey.answer || "").trim();
  const ref = gm.reflection;
  if (answer && ref?.conceptIds?.length && !isUnsafeText(answer)) {
    const key = keyOf("reflection", normalizeText(answer));
    if (!existingKeys.has(key)) {
      for (const old of projected) {
        if (old.status === "suggested" && old.sourceRef?.guide === nb.guide && old.sourceRef?.step === "reflection" && old.dedupeKey !== key) {
          supersede.push({ evidenceId: old.id, decision: "supersede", by: "system", note: "学生更新了最终解释" });
        }
      }
      const ev = evaluateReflection(answer, ref.suggestion, lang);
      push({
        dedupeKey: key,
        conceptId: ref.conceptIds[0],
        sourceType: "reflection",
        sourceRef: { ...baseRef, step: "reflection", conceptIds: ref.conceptIds },
        outcome: ev.outcome,
        independence: "self_report",
        strength: 0.75,
        confidence: 0.5,
        quote: answer.slice(0, 500),
        status: "suggested",
        verification: "pending",
        suggestion: { text: ev.text, matchedGroups: ev.matchedGroups, totalGroups: ev.totalGroups },
        createdAt: now,
        modelVersion: MODEL_VERSION,
      });
    }
  }

  let decisionsApplied = 0;
  for (const d of supersede) {
    try {
      appendDecision(d, opts);
      decisionsApplied++;
    } catch (e) {
      if (e.status !== 409) throw e;
    }
  }
  let appended = 0;
  let skipped = 0;
  if (newEvents.length) {
    const res = appendEvidence(newEvents, opts);
    appended = res.appended;
    skipped = res.skipped;
  }
  return { appended, skipped, decisions: decisionsApplied };
}

export function syncAllGuideNotebooks(opts = {}) {
  const { dataDir } = resolveOpts(opts);
  const dir = notebooksDir(dataDir);
  const totals = { notebooks: 0, appended: 0, skipped: 0, decisions: 0 };
  if (!fs.existsSync(dir)) return totals;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    let nb;
    try { nb = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { continue; }
    if (!nb || nb.mode !== "guide") continue;
    totals.notebooks++;
    try {
      const r = syncNotebookEvidence(nb, opts);
      totals.appended += r.appended;
      totals.skipped += r.skipped;
      totals.decisions += r.decisions;
    } catch (e) {
      console.error("[guide-sync] 同步失败：", nb.id, e?.message || e);
    }
  }
  return totals;
}

// ---------- 异步队列：PUT 后不阻塞保存；读取前 drain ----------
let chain = Promise.resolve();
const scheduled = new Map();
let timer = null;

function enqueue(task) {
  const run = chain.then(task, task);
  chain = run.then(() => {}, (e) => { console.error("[guide-sync]", e?.message || e); });
  return run;
}

function flushScheduled() {
  if (timer) { clearTimeout(timer); timer = null; }
  const entries = [...scheduled.values()];
  scheduled.clear();
  for (const { nb, opts } of entries) {
    enqueue(() => syncNotebookEvidence(nb, opts)).catch(() => {});
  }
}

export function scheduleGuideSync(nb, opts = {}) {
  if (!nb?.id) return;
  scheduled.set(nb.id, { nb, opts });
  if (timer) clearTimeout(timer);
  timer = setTimeout(flushScheduled, 30);
  timer.unref?.();
}

export async function drainGuideSync() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (scheduled.size) {
    const entries = [...scheduled.values()];
    scheduled.clear();
    for (const { nb, opts } of entries) {
      enqueue(() => syncNotebookEvidence(nb, opts)).catch(() => {});
    }
  }
  await chain;
}

export async function syncAllGuideNotebooksNow(opts = {}) {
  await drainGuideSync();
  return enqueue(() => syncAllGuideNotebooks(opts));
}
