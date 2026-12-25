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
  // 课堂自评：学生点了「把这次作答记下来」才入账的自评，分量与复习自评相同（同样是自述，不能单独达到“基本掌握”）
  classroom_self: 0.55,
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

// 误解「两次间隔纠正」里，两次之间至少要隔多久（20 小时）。
export const MISCONCEPTION_SPACING_MS = 20 * 60 * 60 * 1000;

// 哪些独立性算「不是学生自己说的」：引导课作答（系统判对错）与老师确认。
// 复习自评、课堂自评、最终解释的独立性都是 self_report——同属「学生自述」这一种来源，彼此不算第二种来源。
const NOT_SELF_REPORT = new Set(["independent", "after_feedback", "teacher_review"]);

function nodeMap(nodes) {
  return nodes instanceof Map ? nodes : new Map((nodes || []).map((n) => [n.id, n]));
}

/**
 * 证据所在的本地日期（服务端所在机器的时区），形如 2026-12-24。
 * 规则里的「不同日期」都按它算：学习者就在这台机器上用，日期边界跟着他的日历走，而不是跟着 UTC 走。
 */
export function localDateKey(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * 数一数误解触发之后的纠正证据里，有几次「算数的」间隔纠正。
 * 口径（2026-12-25 主人拍板，tmp/polish/DECISIONS.md ①）：第一次纠正总算数；之后每一条，要与「上一次算数的纠正」
 * 相隔至少 20 小时、并且不在同一个本地日期，才算是下一次。两个条件缺一不可——
 *   只看时长：同一天凌晨 0:30 与晚上 20:30 正好相隔 20 小时，却只是同一天里的两次复习；
 *   只看日期：前一夜 23:30 与当天 0:30 只隔 1 小时。
 * 原先的口径只看「是不是两个不同的 UTC 日期」：北京时间早上 7:30 与 8:30 落在两个 UTC 日，相隔 1 小时也算两次；
 * 而前一天晚上到第二天早上这种真正隔了一夜的复习，反而可能落在同一个 UTC 日里不算。
 * 每次都与「上一次算数的」比、而不是与上一条比：中间夹着一次没隔够的重复提交，不该把后面那次合格的纠正也作废。
 * 这样数下来，纠正里只要存在互相满足间隔的一对，就一定数得到。
 * @param {Array} resolutions 触发之后、已按时间排好的纠正证据（outcome = resolved）
 * @returns {{count: number, spaced: boolean}} count：算数的纠正次数；spaced：是否已有两次（误解据此解除）
 */
export function countSpacedResolutions(resolutions) {
  let count = 0;
  let last = null;
  for (const e of resolutions || []) {
    const t = new Date(e.createdAt).getTime();
    if (Number.isNaN(t)) continue;
    const day = localDateKey(t);
    if (!last || (t - last.t >= MISCONCEPTION_SPACING_MS && day !== last.day)) {
      count++;
      last = { t, day };
    }
  }
  return { count, spaced: count >= 2 };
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
    // 两次间隔纠正的口径见 countSpacedResolutions（相隔 ≥ 20 小时且不在同一个本地日期）；老师确认一次即可。
    const { count: spacedCount, spaced } = countSpacedResolutions(resolutions);
    const active = triggered.length > 0 && !(teacherResolved || spaced);
    const resolved = triggered.length > 0 && !active;
    misInfo.set(n.id, {
      active,
      resolved,
      triggeredCount: triggered.length,
      resolutionCount: spacedCount,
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
    // 「可迁移」还要有广度（2026-12-25 主人拍板，DECISIONS ②）：计分证据落在两个及以上本地日期，或有两种及以上「非自述」来源。
    // 分数与置信度再高，靠同一天反复自评堆出来的也不算——原先一道选择题加三次自评（可以只写「。。」）当天就是「可迁移」。
    const evidenceDays = new Set(scorable.map((e) => localDateKey(e.createdAt)).filter(Boolean));
    const independentSources = new Set(scorable.filter((e) => NOT_SELF_REPORT.has(e.independence)).map((e) => e.sourceType));
    const hasBreadth = evidenceDays.size >= 2 || independentSources.size >= 2;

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
      // 自评（复习 / 课堂）/ 教师确认 / 开放解释建议不能单独达到“基本掌握”
      state = "emerging";
    } else if (score >= 0.88 && confidence >= 0.65 && hasIndependentCorrect && hasBreadth) {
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
