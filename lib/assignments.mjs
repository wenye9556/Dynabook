// 复习任务：导入老师任务包、完成任务并追加复习证据。
import { resolveOpts, assignmentsFile, readJson, writeJsonAtomic, fail } from "./config.mjs";
import { loadVault, DEFAULT_VAULT_DIR } from "./vault.mjs";
import { validateAssignmentPack } from "../public/p0-validate.js";
import { appendReviewEvidence, reviewAttemptCompletes } from "./evidence.mjs";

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
  // 写了「不知道」或自评「还不稳」的复习不算完成任务（DECISIONS ③）：证据已经如实入账，任务保持未完成、留在今日复习，
  // 学生隔天可以再做。完成的那一次才把证据 id 记到任务上。
  const completes = reviewAttemptCompletes(selfRating, response);
  if (assignment && completes) {
    assignment.status = "completed";
    assignment.completedAt = new Date().toISOString();
    assignment.resultEvidenceIds = [...(assignment.resultEvidenceIds || []), event.id];
    saveAssignments(assignments, opts);
  }
  // taskCompleted：这次提交是否完成了一个任务；notYet：这次是「还不稳 / 不知道」，没有完成任务
  return { evidence: event, assignment, taskCompleted: Boolean(assignment && completes), notYet: !completes };
}
