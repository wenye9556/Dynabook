// 复习任务：导入老师任务包、完成任务并追加复习证据。
import { resolveOpts, assignmentsFile, readJson, writeJsonAtomic, fail } from "./config.mjs";
import { loadVault, DEFAULT_VAULT_DIR } from "./vault.mjs";
import { validateAssignmentPack } from "../public/p0-validate.js";
import { appendReviewEvidence } from "./evidence.mjs";

export function listAssignments(opts = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  const data = readJson(assignmentsFile(dataDir, learnerId), { version: 1, assignments: [] });
  return Array.isArray(data.assignments) ? data.assignments : [];
}

function saveAssignments(assignments, opts = {}) {
  const { dataDir, learnerId } = resolveOpts(opts);
  writeJsonAtomic(assignmentsFile(dataDir, learnerId), { version: 1, assignments });
}

export function importAssignmentPack(pkg, opts = {}) {
  const vault = loadVault(opts.vaultDir || DEFAULT_VAULT_DIR);
  const check = validateAssignmentPack(pkg, new Set(vault.byId.keys()));
  if (!check.ok) throw fail(400, check.errors.join("；"));
  const assignments = listAssignments(opts);
  const existing = new Set(assignments.map((a) => a.id));
  let imported = 0, skipped = 0;
  for (const a of check.assignments) {
    if (existing.has(a.id)) { skipped++; continue; }
    existing.add(a.id);
    assignments.push(a);
    imported++;
  }
  if (imported) saveAssignments(assignments, opts);
  return { imported, skipped, assignments };
}

export function recordReview({ nodeId, assignmentId = null, prompt = "", response, selfRating }, opts = {}) {
  const vault = loadVault(opts.vaultDir || DEFAULT_VAULT_DIR);
  const node = vault.byId.get(nodeId);
  if (!node) throw fail(404, "复习节点不存在");
  if (typeof response !== "string" || response.trim().length < 2) throw fail(400, "请先写下你的回忆或解释");
  if (response.length > 2000) throw fail(400, "回答过长（最多 2000 字）");
  if (!["not_yet", "getting_there", "explain"].includes(selfRating)) throw fail(400, "请选择掌握程度");
  const assignments = listAssignments(opts);
  let assignment = null;
  if (assignmentId) {
    assignment = assignments.find((a) => a.id === assignmentId);
    if (!assignment) throw fail(404, "任务不存在");
    if (assignment.status === "completed") throw fail(409, "这个任务已经完成过了", "review_already_done");
    if (!(assignment.conceptIds || []).includes(nodeId)) throw fail(400, "任务不包含这个知识点", "task_not_on_node");
  }
  const event = appendReviewEvidence({ node, assignmentId: assignment ? assignment.id : null, prompt, response, selfRating }, opts);
  if (!event) throw fail(409, "这条复习已经记录过了", "review_duplicate");
  if (assignment) {
    assignment.status = "completed";
    assignment.completedAt = new Date().toISOString();
    assignment.resultEvidenceIds = [...(assignment.resultEvidenceIds || []), event.id];
    saveAssignments(assignments, opts);
  }
  return { evidence: event, assignment };
}
