// 学习者模型：从 confirmed 证据派生掌握状态、误解状态与复习队列（纯函数，可回放）。
export const STATE_LABELS = {
  unseen: "未接触",
  insufficient: "证据不足",
  emerging: "初步理解",
  secure: "基本掌握",
  transfer: "可迁移",
  misconception: "有误解待修复",
};

export const STATE_ORDER = ["misconception", "insufficient", "emerging", "secure", "transfer", "unseen"];

export const OUTCOME_VALUE = {
  correct: 1.0,
  corrected: 0.55,
  partial: 0.5,
  incorrect: 0.15,
  resolved: 1.0,
};

export const SOURCE_STRENGTH = {
  guide_step: 1.0,
  reflection: 0.75,
  review_self: 0.55,
  teacher_confirm: 0.65,
  exposure: 0.1,
};

export const INDEPENDENCE_FACTOR = {
  independent: 1.0,
  after_feedback: 0.8,
  self_report: 0.8,
  teacher_review: 1.0,
  not_applicable: 0.5,
};

export const REVIEW_INTERVAL_DAYS = {
  misconception: 0,
  insufficient: 1,
  emerging: 2,
  secure: 7,
  transfer: 14,
};

const DAY = 86400000;
const HALF_LIFE_DAYS = 21;
const CONFIDENCE_SCALE = 2.2;

function nodeMap(nodes) {
  return nodes instanceof Map ? nodes : new Map((nodes || []).map((n) => [n.id, n]));
}

function utcDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function daysBetween(now, iso) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 0;
  return Math.max(0, (now.getTime() - t) / DAY);
}

function round(n, digits = 3) {
  const p = 10 ** digits;
  return Math.round(n * p) / p;
}

/**
 * 计算所有官方节点的掌握状态。
 * @param {Array|Map} nodes 官方节点
 * @param {Array} evidence 已投影的证据（带最终 status: confirmed|suggested|rejected|superseded）
 * @param {{now?: Date}} opts
 */
export function deriveMastery(nodes, evidence = [], { now = new Date() } = {}) {
  const map = nodeMap(nodes);
  const byNode = new Map();
  for (const e of evidence) {
    if (!e || !e.conceptId) continue;
    if (!byNode.has(e.conceptId)) byNode.set(e.conceptId, []);
    byNode.get(e.conceptId).push(e);
  }

  // 误解 → 概念 的关联（targets + confusable_with 双向）
  const misconceptionsByNode = new Map();
  const addMisLink = (conceptId, misId) => {
    if (!map.has(conceptId) || !map.has(misId)) return;
    if (!misconceptionsByNode.has(conceptId)) misconceptionsByNode.set(conceptId, new Set());
    misconceptionsByNode.get(conceptId).add(misId);
  };
  for (const n of map.values()) {
    if (n.type === "misconception") {
      for (const t of n.targets || []) addMisLink(t, n.id);
    } else {
      for (const c of n.confusable_with || []) if (map.get(c)?.type === "misconception") addMisLink(n.id, c);
    }
  }

  // 先算误解自身状态。只看“最近一次触发之后”的纠正证据，避免触发前的旧复习把新误解直接洗白。
  const misInfo = new Map();
  for (const n of map.values()) {
    if (n.type !== "misconception") continue;
    const evs = (byNode.get(n.id) || [])
      .filter((e) => e.status === "confirmed")
      .map((e, i) => ({ e, i }))
      .sort((a, b) => String(a.e.createdAt).localeCompare(String(b.e.createdAt)) || a.i - b.i)
      .map((x) => x.e);
    const triggered = evs.filter((e) => e.outcome === "triggered");
    let lastTrigger = -1;
    evs.forEach((e, i) => { if (e.outcome === "triggered") lastTrigger = i; });
    const resolutions = lastTrigger >= 0 ? evs.slice(lastTrigger + 1).filter((e) => e.outcome === "resolved") : [];
    const teacherResolved = resolutions.some((e) => e.sourceType === "teacher_confirm");
    const dates = new Set(resolutions.map((e) => utcDate(e.createdAt)).filter(Boolean));
    const active = triggered.length > 0 && !(teacherResolved || dates.size >= 2);
    const resolved = triggered.length > 0 && !active;
    misInfo.set(n.id, {
      active,
      resolved,
      triggeredCount: triggered.length,
      resolutionCount: dates.size,
      resolvedBy: resolved ? (teacherResolved ? "teacher" : "spaced_review") : null,
    });
  }

  const states = {};
  for (const n of map.values()) {
    const all = (byNode.get(n.id) || []).filter((e) => e.status !== "rejected" && e.status !== "superseded");
    const confirmed = all.filter((e) => e.status === "confirmed");
    const pending = all.filter((e) => e.status === "suggested");
    const scorable = confirmed.filter((e) => e.sourceType !== "exposure" && OUTCOME_VALUE[e.outcome] !== undefined && e.outcome !== "triggered" && e.outcome !== "resolved");
    const exposures = confirmed.filter((e) => e.sourceType === "exposure");
    const mis = misInfo.get(n.id);

    let sumW = 0, sumVW = 0;
    for (const e of scorable) {
      const value = OUTCOME_VALUE[e.outcome];
      const strength = SOURCE_STRENGTH[e.sourceType] ?? 0.3;
      const indep = INDEPENDENCE_FACTOR[e.independence] ?? 0.6;
      const decay = 0.5 ** (daysBetween(now, e.createdAt) / HALF_LIFE_DAYS);
      const w = strength * indep * decay;
      sumW += w;
      sumVW += value * w;
    }
    const score = sumW > 0 ? sumVW / sumW : 0;
    const confidence = 1 - Math.exp(-sumW / CONFIDENCE_SCALE);
    const hasPerformance = scorable.some((e) => e.sourceType === "guide_step" && ["correct", "corrected"].includes(e.outcome));
    const hasIndependentCorrect = scorable.some((e) => e.sourceType === "guide_step" && e.outcome === "correct" && e.independence === "independent");

    const activeMis = [];
    for (const misId of misconceptionsByNode.get(n.id) || []) {
      if (misInfo.get(misId)?.active) activeMis.push(misId);
    }
    const activeMisResolutionCount = activeMis.reduce((sum, misId) => sum + (misInfo.get(misId)?.resolutionCount || 0), 0);

    let state;
    if (n.type === "misconception") {
      if (mis?.active) state = "misconception";
      else if (mis?.resolved) state = "secure";
      else if (scorable.length === 0 && pending.length === 0 && exposures.length === 0) state = "unseen";
      else if (confidence < 0.3) state = "insufficient";
      else if (score < 0.7 || confidence < 0.45) state = "emerging";
      else state = "secure";
    } else if (activeMis.length > 0) {
      state = "misconception";
    } else if (scorable.length === 0) {
      state = pending.length > 0 || exposures.length > 0 ? "insufficient" : "unseen";
    } else if (confidence < 0.3) {
      state = "insufficient";
    } else if (score < 0.7 || confidence < 0.45) {
      state = "emerging";
    } else if (!hasPerformance) {
      // 自评 / 教师确认 / 开放解释建议不能单独达到“基本掌握”
      state = "emerging";
    } else if (score >= 0.88 && confidence >= 0.65 && hasIndependentCorrect) {
      state = "transfer";
    } else {
      state = "secure";
    }

    const lastEvidenceAt = confirmed.length
      ? confirmed.map((e) => e.createdAt).filter(Boolean).sort().at(-1) || null
      : null;
    const lastScorableAt = scorable.length
      ? scorable.map((e) => e.createdAt).filter(Boolean).sort().at(-1) || null
      : null;
    // 误解节点的“证据数”包含 triggered / resolved 等状态证据；概念节点只统计计分证据。
    const counted = n.type === "misconception"
      ? confirmed.filter((e) => e.sourceType !== "exposure")
      : scorable;
    const interval = REVIEW_INTERVAL_DAYS[state];
    const dueAt = state !== "unseen" && interval !== undefined && lastScorableAt
      ? new Date(new Date(lastScorableAt).getTime() + interval * DAY).toISOString()
      : null;

    states[n.id] = {
      nodeId: n.id,
      state,
      label: STATE_LABELS[state],
      score: round(score),
      confidence: round(confidence),
      evidenceCount: counted.length,
      confirmedCount: confirmed.length,
      exposureCount: exposures.length,
      pendingCount: pending.length,
      activeMisconception: state === "misconception",
      activeMisconceptionIds: activeMis,
      resolutionCount: n.type === "misconception" ? (mis?.resolutionCount ?? 0) : activeMisResolutionCount,
      resolvedBy: mis?.resolvedBy ?? null,
      lastEvidenceAt,
      dueAt,
      evidenceIds: counted.map((e) => e.id),
      pendingEvidenceIds: pending.map((e) => e.id),
    };
  }

  const byState = Object.fromEntries(STATE_ORDER.map((s) => [s, 0]));
  for (const s of Object.values(states)) byState[s.state] += 1;
  const concepts = [...map.values()].filter((n) => n.type === "concept");
  const explored = concepts.filter((n) => {
    const st = states[n.id];
    return st.evidenceCount > 0 || st.exposureCount > 0 || st.pendingCount > 0;
  }).length;
  const mastered = concepts.filter((n) => ["secure", "transfer"].includes(states[n.id].state)).length;
  const needsRepair = concepts.filter((n) => states[n.id].state === "misconception").length;
  const pendingCount = Object.values(states).reduce((a, s) => a + s.pendingCount, 0);
  const dueCount = Object.values(states).filter((s) => s.dueAt && new Date(s.dueAt) <= now && s.state !== "unseen").length;

  return {
    generatedAt: now.toISOString(),
    states,
    summary: {
      totalNodes: map.size,
      byState,
      concepts: { total: concepts.length, explored, mastered, needsRepair, pendingCount },
      dueCount,
    },
  };
}

/**
 * 生成今日复习队列：未完成的老师任务优先，其后是激活误解、到期复习与薄弱概念。
 */
export function buildReviewQueue(nodes, states, assignments = [], { now = new Date(), limit = 6 } = {}) {
  const map = nodeMap(nodes);
  const items = [];
  for (const a of assignments || []) {
    if (!a || a.status === "completed") continue;
    const primary = (a.conceptIds || []).find((id) => map.has(id));
    if (!primary) continue;
    items.push({
      id: `assignment:${a.id}`,
      kind: "assignment",
      nodeId: primary,
      title: a.title || map.get(primary).title,
      reason: `老师布置 · ${a.taskType || "review"}`,
      dueAt: a.dueAt || null,
      priority: 0,
      assignment: a,
    });
  }
  for (const n of map.values()) {
    const st = states?.[n.id];
    if (!st) continue;
    if (n.type === "misconception") {
      if (st.state === "misconception") {
        items.push({
          id: `rec:${n.id}`,
          kind: "recommendation",
          nodeId: n.id,
          title: n.title,
          reason: st.resolutionCount > 0 ? `误解待修复 · 已有 ${st.resolutionCount} 次纠正，还需 1 次间隔复习或老师确认` : "误解待修复 · 先把它和正确概念分开",
          dueAt: st.dueAt,
          priority: 1,
        });
      }
      continue;
    }
    if (st.state === "misconception") continue; // 由具体误解节点代表
    if (st.state === "unseen") continue;
    if (st.dueAt && new Date(st.dueAt) <= now) {
      const reason = st.state === "insufficient" ? "证据不足 · 再做一次小复习"
        : st.state === "emerging" ? "初步理解 · 隔一天再回忆一次"
          : st.state === "secure" ? "到期复习 · 巩固一下"
            : "到期复习 · 试试迁移";
      items.push({ id: `rec:${n.id}`, kind: "recommendation", nodeId: n.id, title: n.title, reason, dueAt: st.dueAt, priority: 2 });
    }
  }
  items.sort((a, b) => a.priority - b.priority || String(a.dueAt || "9999").localeCompare(String(b.dueAt || "9999")) || a.title.localeCompare(b.title, "zh"));
  const limited = items.slice(0, limit);
  return {
    generatedAt: now.toISOString(),
    items: limited,
    counts: { total: items.length, assignments: items.filter((i) => i.kind === "assignment").length, recommendations: items.filter((i) => i.kind === "recommendation").length },
  };
}

/**
 * 按关键词组评估开放解释，只返回建议，不直接计分。
 */
export function evaluateReflection(answer, suggestion, lang = "zh") {
  const text = String(answer || "").trim().toLowerCase();
  const useEn = lang === "en" && Array.isArray(suggestion?.groupsEn) && suggestion.groupsEn.length > 0;
  const groups = (useEn ? suggestion.groupsEn : suggestion?.groups) || [];
  const matched = groups.filter((g) => g.some((k) => text.includes(String(k).toLowerCase())));
  let outcome = "incorrect";
  if (text && groups.length && matched.length === groups.length) outcome = "correct";
  else if (text && matched.length > 0) outcome = "partial";
  return {
    outcome,
    matchedGroups: matched.length,
    totalGroups: groups.length,
    text: (useEn && suggestion.textEn) || suggestion?.text || "已记录你的解释，等待确认。",
  };
}

export function describeEvidence(e) {
  const map = {
    correct: "首次答对", corrected: "修正后答对", partial: "部分正确", incorrect: "未答对",
    observed: "先猜一次", triggered: "触发误解", resolved: "纠正证据",
  };
  return map[e.outcome] || e.outcome;
}
