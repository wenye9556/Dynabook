#!/usr/bin/env node
// 复习间隔旁路对比（HS-8）：只读账本，算出「现有 0/1/2/7/14 天」与「候选 1/3/7/15/30 天」两条曲线在同一时刻的到期分布，
// 写 reports/review-curve-compare.json 与 .md。不改掌握度、不改复习队列、不写任何学习数据。
// 产物确定：默认不读系统时钟——「截至时刻」取账本里最新一条证据的时间；要别的时间点用 --now 指定。
// 用法：node scripts/review-curve-compare.mjs [--now 2026-12-22T10:00:00Z] [--out reports] [--data-dir <dir>] [--vault-dir <dir>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, DATA_DIR } from "../lib/config.mjs";
import { DEFAULT_VAULT_DIR, loadVault } from "../lib/vault.mjs";
import { readProjected } from "../lib/evidence.mjs";
import { deriveMastery, STATE_LABELS } from "../lib/mastery.mjs";
import { compareReviewCurves, BUCKETS } from "../lib/review-curve.mjs";
import { reportFingerprint } from "./report-meta.mjs";

const FALLBACK_AS_OF = "1970-01-01T00:00:00.000Z";
const STATE_ORDER = ["misconception", "insufficient", "emerging", "secure", "transfer", "unseen"];
const SOURCE_LABELS = { guide_step: "引导课作答", exposure: "接触", reflection: "解释", review_self: "复习", teacher_confirm: "教师确认" };
const BUCKET_LABELS = { overdue: "已逾期", today: "今天到期", week: "7 天内到期", later: "更晚", none: "无排期" };
const countBy = (rows, key) => Object.fromEntries(Object.entries(rows.reduce((m, r) => (m[r[key]] = (m[r[key]] || 0) + 1, m), {})).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const day = (iso) => (iso ? String(iso).slice(0, 10) : "—");

export function buildReport({ dataDir = DATA_DIR, vaultDir = DEFAULT_VAULT_DIR, now } = {}) {
  const vault = loadVault(vaultDir);
  const items = readProjected({ dataDir, vaultDir }).items;
  const latest = items.map((e) => e.createdAt).filter(Boolean).sort().at(-1);
  const asOf = now ? new Date(now) : latest ? new Date(latest) : new Date(FALLBACK_AS_OF);
  if (Number.isNaN(asOf.getTime())) throw new Error("--now 不是有效的时间：" + now);
  const mastery = deriveMastery(vault.nodes, items, { now: asOf });
  const states = Object.values(mastery.states).map((s) => ({ ...s, title: vault.byId.get(s.nodeId)?.title || "", type: vault.byId.get(s.nodeId)?.type || "" }));
  const cmp = compareReviewCurves(states, { now: asOf });
  const byState = {};
  for (const s of Object.values(mastery.states)) byState[s.state] = (byState[s.state] || 0) + 1;
  return {
    fingerprint: reportFingerprint(ROOT),
    asOf: cmp.asOf,
    sample: {
      evidence: items.length,
      bySource: countBy(items, "sourceType"),
      nodes: mastery.summary.totalNodes,
      withEvidence: Object.values(mastery.states).filter((s) => s.evidenceCount > 0 || s.pendingCount > 0).length,
      byState: Object.fromEntries(STATE_ORDER.filter((s) => byState[s]).map((s) => [s, byState[s]])),
    },
    curves: cmp.curves,
    totals: cmp.totals,
    shiftDays: cmp.shiftDays,
    buckets: cmp.buckets,
    next7Days: cmp.next7Days,
    nodes: cmp.nodes.map((n) => ({
      nodeId: n.nodeId, title: n.title, type: n.type, state: n.state, stateLabel: STATE_LABELS[n.state] || n.state,
      dueCurrent: n.dueCurrent, dueCandidate: n.dueCandidate, bucketCurrent: n.bucketCurrent, bucketCandidate: n.bucketCandidate,
    })),
  };
}

export function renderMarkdown(r) {
  const s = r.sample, t = r.totals;
  const sources = Object.entries(s.bySource).map(([k, v]) => `${SOURCE_LABELS[k] || k} ${v}`).join(" · ");
  const pct = (n) => (t.nodes ? Math.round((n / t.nodes) * 100) + "%" : "—");
  const L = [];
  L.push("# 复习间隔旁路对比（HS-8）", "");
  L.push("> 只读重放，**不改调度**。现有规则（`lib/mastery.mjs`，0/1/2/7/14 天）一个字符没动，今日复习照旧。这里只回答一个问题：如果把间隔换成 1/3/7/15/30 天，同一时刻的到期分布会怎么变。", "");
  L.push(`- 数据：本机证据账本 **${s.evidence} 条**（${sources || "空"}），有证据或待确认建议的节点 **${s.withEvidence} / ${s.nodes}**`);
  L.push(`- 截至：**${day(r.asOf)}**（账本里最新一条证据的时间；\`--now\` 可改）`);
  L.push("- 复跑：`node scripts/review-curve-compare.mjs`（同样输入两次产物逐字相同）", "");
  L.push("## 一句话", "");
  L.push(`在截至这一天，候选曲线把「现在就到期」的节点从 **${t.dueNowCurrent}** 个变成 **${t.dueNowCandidate}** 个，7 天内要复习的从 **${t.withinWeekCurrent}** 个变成 **${t.withinWeekCandidate}** 个；有排期的 ${t.scheduledCurrent} 个节点里，到期时间整体推后最少 ${r.shiftDays.min ?? "—"} 天、中位 ${r.shiftDays.median ?? "—"} 天、最多 ${r.shiftDays.max ?? "—"} 天。`, "");
  L.push("## 口径与假设", "");
  L.push("| 掌握状态 | 现有间隔（天） | 候选间隔（天） |", "|---|---|---|");
  for (const st of STATE_ORDER.slice(0, 5)) L.push(`| ${STATE_LABELS[st]} | ${r.curves.current.intervals[st]} | ${r.curves.candidate.intervals[st]} |`);
  L.push("", "- 到期时间 = 最近一次计分证据的时间 + 该状态的间隔（与现有实现一致）；按 UTC 日分桶。", "- 「接触」类证据不计分，不产生到期时间；「未接触」的节点无排期。", "");
  L.push("## 到期分布（截至这一天）", "");
  L.push("| | " + BUCKETS.map((b) => BUCKET_LABELS[b]).join(" | ") + " | 占比（有排期） |", "|" + Array(BUCKETS.length + 2).fill("---").join("|") + "|");
  for (const k of ["current", "candidate"]) L.push(`| ${r.curves[k].label} | ` + BUCKETS.map((b) => String(r.buckets[k][b])).join(" | ") + ` | ${pct(t.nodes - r.buckets[k].none)} |`);
  L.push("", "## 未来 7 天每天到期数（第 0 天 = 截至那一天）", "");
  L.push("| | " + r.next7Days.current.map((_, i) => `第 ${i} 天`).join(" | ") + " |", "|" + Array(r.next7Days.current.length + 2).fill("---").join("|") + "|");
  for (const k of ["current", "candidate"]) L.push(`| ${r.curves[k].label} | ` + r.next7Days[k].join(" | ") + " |");
  L.push("", "## 逐节点（只列 id、状态与日期）", "");
  L.push("| 节点 | 状态 | 现有到期 | 候选到期 | 推后（天） |", "|---|---|---|---|---|");
  for (const n of r.nodes) {
    const shift = n.dueCurrent && n.dueCandidate ? (Date.parse(n.dueCandidate) - Date.parse(n.dueCurrent)) / 86400000 : "—";
    L.push(`| ${n.nodeId} | ${n.stateLabel} | ${day(n.dueCurrent)} | ${day(n.dueCandidate)} | ${shift} |`);
  }
  L.push("", "## 这份对比没有回答的", "");
  L.push(`- 样本很小：${s.evidence} 条证据、${s.withEvidence} 个节点、一个学习者。分布数字随「截至」时间变，不能当成两种曲线谁更好的证据。`);
  L.push("- 候选间隔与状态的对应是本报告的假设（按状态顺序一一对应），不是校准结果。");
  L.push("- 没有比较记忆保持率，也没有实现 FSRS。要不要换、换成什么，由主人拍板（`docs/改造计划-5.md` G2-6）。", "");
  return L.join("\n");
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--now") o.now = argv[++i];
    else if (a === "--out") o.out = argv[++i];
    else if (a === "--data-dir") o.dataDir = argv[++i];
    else if (a === "--vault-dir") o.vaultDir = argv[++i];
    else if (a === "-h" || a === "--help") o.help = true;
    else throw new Error("不认识的参数：" + a);
  }
  return o;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) {
    console.log("用法：node scripts/review-curve-compare.mjs [--now <ISO 时间>] [--out <目录>] [--data-dir <目录>] [--vault-dir <目录>]");
    process.exit(0);
  }
  const report = buildReport({ dataDir: a.dataDir, vaultDir: a.vaultDir, now: a.now });
  const out = path.resolve(a.out || path.join(ROOT, "reports"));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "review-curve-compare.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(out, "review-curve-compare.md"), renderMarkdown(report), "utf8");
  console.log(`复习曲线对比：证据 ${report.sample.evidence} 条，节点 ${report.sample.withEvidence}/${report.sample.nodes}；截至 ${day(report.asOf)}`);
  console.log(`现在就到期：现有 ${report.totals.dueNowCurrent} → 候选 ${report.totals.dueNowCandidate}；7 天内：${report.totals.withinWeekCurrent} → ${report.totals.withinWeekCandidate}`);
  console.log(`已写入 ${path.join(out, "review-curve-compare.json")} 与 .md`);
}
