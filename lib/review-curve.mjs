// 复习间隔旁路对比（HS-8，只读）：把现有调度（lib/mastery.mjs 的 REVIEW_INTERVAL_DAYS：0/1/2/7/14 天）
// 与候选间隔 1/3/7/15/30 天按掌握状态一一对应，比较同一时刻两条曲线的到期分布。
// 只算不改：不写账本、不改掌握度、不改复习队列；现有调度一个字符不动。
import { REVIEW_INTERVAL_DAYS } from "./mastery.mjs";

// 候选间隔与状态的对应是本对比的假设（按状态顺序一一对应），不是校准结果
export const CANDIDATE_INTERVAL_DAYS = Object.freeze({ misconception: 1, insufficient: 3, emerging: 7, secure: 15, transfer: 30 });
export const CURVES = Object.freeze({
  current: { label: "现有 0/1/2/7/14", intervals: REVIEW_INTERVAL_DAYS },
  candidate: { label: "候选 1/3/7/15/30", intervals: CANDIDATE_INTERVAL_DAYS },
});
export const BUCKETS = Object.freeze(["overdue", "today", "week", "later", "none"]);

const DAY = 86400000;
const startOfUtcDay = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
const validIso = (iso) => typeof iso === "string" && Number.isFinite(Date.parse(iso));

// 现有到期时间 = 最近一次计分证据时间 + 现有间隔（lib/mastery.mjs）。据此反推基准时间，再按候选间隔得到候选到期时间。
export function dueForCurve(state, dueAtCurrent) {
  const a = REVIEW_INTERVAL_DAYS[state], b = CANDIDATE_INTERVAL_DAYS[state];
  if (!validIso(dueAtCurrent) || a === undefined || b === undefined) return { current: null, candidate: null };
  const base = Date.parse(dueAtCurrent) - a * DAY;
  return { current: dueAtCurrent, candidate: new Date(base + b * DAY).toISOString() };
}

// 按 UTC 日分桶：已逾期 / 今天到期 / 7 天内到期 / 更晚 / 无排期
export function classifyDue(dueIso, now) {
  if (!validIso(dueIso)) return "none";
  const d = startOfUtcDay(new Date(dueIso)), n = startOfUtcDay(now instanceof Date ? now : new Date(now));
  if (d < n) return "overdue";
  if (d === n) return "today";
  if (d < n + 7 * DAY) return "week";
  return "later";
}

// states：deriveMastery 返回的 states 值（nodeId / state / dueAt，可带 title、type）。输出只含 id、状态与时间，不含证据原文。
export function compareReviewCurves(states, { now } = {}) {
  const t = now instanceof Date ? now : new Date(now);
  const nodes = [...states]
    .sort((x, y) => (x.nodeId < y.nodeId ? -1 : x.nodeId > y.nodeId ? 1 : 0))
    .map((s) => {
      const due = dueForCurve(s.state, s.dueAt);
      return {
        nodeId: s.nodeId, title: s.title || "", type: s.type || "", state: s.state,
        dueCurrent: due.current, dueCandidate: due.candidate,
        bucketCurrent: classifyDue(due.current, t), bucketCandidate: classifyDue(due.candidate, t),
      };
    });
  const empty = () => Object.fromEntries(BUCKETS.map((b) => [b, 0]));
  const buckets = { current: empty(), candidate: empty() };
  const next7Days = { current: Array(7).fill(0), candidate: Array(7).fill(0) };
  const shifts = [];
  for (const n of nodes) {
    buckets.current[n.bucketCurrent]++;
    buckets.candidate[n.bucketCandidate]++;
    for (const k of ["current", "candidate"]) {
      const iso = k === "current" ? n.dueCurrent : n.dueCandidate;
      if (!validIso(iso)) continue;
      const offset = (startOfUtcDay(new Date(iso)) - startOfUtcDay(t)) / DAY;
      if (offset >= 0 && offset < 7) next7Days[k][offset]++;
    }
    if (validIso(n.dueCurrent) && validIso(n.dueCandidate)) shifts.push((Date.parse(n.dueCandidate) - Date.parse(n.dueCurrent)) / DAY);
  }
  shifts.sort((a, b) => a - b);
  const dueNow = (b) => b.overdue + b.today;
  return {
    asOf: t.toISOString(),
    curves: CURVES,
    nodes, buckets, next7Days,
    totals: {
      nodes: nodes.length,
      scheduledCurrent: nodes.length - buckets.current.none,
      scheduledCandidate: nodes.length - buckets.candidate.none,
      dueNowCurrent: dueNow(buckets.current),
      dueNowCandidate: dueNow(buckets.candidate),
      withinWeekCurrent: dueNow(buckets.current) + buckets.current.week,
      withinWeekCandidate: dueNow(buckets.candidate) + buckets.candidate.week,
    },
    shiftDays: {
      min: shifts.length ? shifts[0] : null,
      median: shifts.length ? shifts[Math.floor(shifts.length / 2)] : null,
      max: shifts.length ? shifts.at(-1) : null,
    },
  };
}
