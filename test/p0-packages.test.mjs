import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_VAULT_DIR, loadVault, validateVault, computeVaultVersion } from "../lib/vault.mjs";
import { appendEvidence, appendReviewEvidence, readProjected } from "../lib/evidence.mjs";
import {
  listNotes, createNote, updateNote, deleteNote, notesGraph,
  proposeFromNote, listProposals, approveProposal, rejectProposal, readProposals,
} from "../lib/notes.mjs";
import { importAssignmentPack, recordReview, listAssignments } from "../lib/assignments.mjs";
import { exportReportData } from "../lib/report.mjs";
import {
  validateReportPackage, validateAssignmentPack, isUnsafeText, byteLength, PACKAGE_MAX_BYTES,
  SCHEMA_REPORT, SCHEMA_ASSIGNMENT_PACK,
} from "../public/p0-validate.js";

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function tmpVaultCopy() {
  const d = tmp("dynabook-vaultcopy-");
  fs.cpSync(path.join(DEFAULT_VAULT_DIR, "concepts"), path.join(d, "concepts"), { recursive: true });
  fs.cpSync(path.join(DEFAULT_VAULT_DIR, "_meta"), path.join(d, "_meta"), { recursive: true });
  return d;
}

function assignmentPack(overrides = {}) {
  return {
    schemaVersion: SCHEMA_ASSIGNMENT_PACK,
    exportedAt: "2026-12-22T08:00:00.000Z",
    teacherName: "李老师",
    assignments: [{
      id: "asg_test_1",
      title: "解释分散 ≠ 溶解",
      createdBy: { role: "teacher", name: "李老师" },
      conceptIds: ["chem.solubility.dispersion_vs_dissolution"],
      taskType: "explain",
      prompt: "用自己的话解释：为什么搅拌后看不到油层，不等于油溶解了？",
      successCriteria: "提到静置后重新分层，并区分分散与溶解。",
      dueAt: "2026-12-24T12:00:00.000Z",
      status: "assigned",
    }],
    ...overrides,
  };
}

test("personal notes: CRUD, link validation and XSS rejection; personal nodes stay in personal layer", () => {
  const dataDir = tmp("dynabook-notes-");
  const opts = { dataDir };
  const n = createNote({ title: "我的乳化剂笔记", subject: "chemistry", content: "洗洁精能让油滴不容易聚并。", links: ["chem.solubility.emulsification"] }, opts);
  assert.match(n.id, /^note_[a-f0-9]{8}$/);
  assert.equal(n.layer, "personal");
  assert.equal(listNotes(opts).length, 1);
  const g = notesGraph(listNotes(opts));
  assert.equal(g.nodes[0].id, "note:" + n.id);
  assert.equal(g.edges[0].to, "chem.solubility.emulsification");
  assert.equal(g.edges[0].type, "personal_link");

  const u = updateNote(n.id, { content: "洗洁精帮助油污分散，但仍然是分散，不是溶解。" }, opts);
  assert.ok(u.content.includes("分散"));
  assert.throws(() => createNote({ title: "坏链接", subject: "chemistry", content: "x", links: ["no.such.node"] }, opts), (e) => e.status === 400);
  assert.throws(() => createNote({ title: "<script>alert(1)</script>", subject: "chemistry", content: "x", links: [] }, opts), (e) => e.status === 400);
  assert.throws(() => createNote({ title: "坏内容", subject: "chemistry", content: "<img src=x onerror=alert(1)>", links: [] }, opts), (e) => e.status === 400);
  deleteNote(n.id, opts);
  assert.equal(listNotes(opts).length, 0);
});

test("Librarian flow: propose from note, duplicate/stale/repeat review guards, approve publishes valid node, reject works", () => {
  const dataDir = tmp("dynabook-lib-");
  const vaultDir = tmpVaultCopy();
  const opts = { dataDir, vaultDir };
  const note = createNote({ title: "乳化剂", subject: "chemistry", content: "洗洁精中的乳化剂能让油污以小油滴分散在水中，不易重新聚并。", links: ["chem.solubility.emulsification"] }, opts);
  const p = proposeFromNote(note.id, { rationale: "课上延伸到生活里的乳化剂。" }, opts);
  assert.equal(p.status, "pending");
  assert.equal(p.kind, "new_node");
  assert.equal(p.baseVaultVersion, computeVaultVersion(vaultDir));
  assert.ok(p.payload.id.startsWith("user.chemistry.note_"));
  assert.throws(() => proposeFromNote(note.id, {}, opts), (e) => e.status === 409);
  assert.equal(listProposals(opts).filter((x) => x.status === "pending").length, 1);

  // 通过 p1
  const approved = approveProposal(p.id, { reviewer: "王老师", note: "可以收录，补充 rubric 后再用。" }, opts);
  assert.equal(approved.status, "approved");
  assert.match(approved.publishedPath, /^concepts\/chemistry\/user\.chemistry\.note_[a-f0-9]+\.md$/);
  assert.ok(fs.existsSync(path.join(vaultDir, approved.publishedPath)));
  assert.equal(validateVault(vaultDir).ok, true);
  const vault = loadVault(vaultDir);
  assert.ok(vault.byId.has(approved.payload.id));
  assert.throws(() => approveProposal(p.id, { reviewer: "王老师" }, opts), (e) => e.status === 409);

  // 过期：知识库在提案后发生变化
  const note2 = createNote({ title: "另一条笔记", subject: "physics", content: "质量小的星加速度更大。", links: ["phy.grav.mass_acceleration"] }, opts);
  const p2 = proposeFromNote(note2.id, {}, opts);
  const touch = path.join(vaultDir, "concepts", "physics", "phy.grav.mass_acceleration.md");
  fs.appendFileSync(touch, "\n", "utf8");
  assert.throws(() => approveProposal(p2.id, { reviewer: "teacher" }, opts), (e) => e.status === 409);

  // 拒绝另一条（先基于最新版本重新生成）
  const note3 = createNote({ title: "不收录的笔记", subject: "history", content: "随便写写。", links: ["hist.rome.timeline"] }, opts);
  const p3 = proposeFromNote(note3.id, {}, opts);
  const rejected = rejectProposal(p3.id, { reviewer: "王老师", note: "内容不足，暂不收录。" }, opts);
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.publishedPath, null);
  assert.throws(() => rejectProposal(p3.id, { reviewer: "王老师" }, opts), (e) => e.status === 409);

  // 路径越界：手改 proposals.json 的 id
  // 新建一个待审提案用于篡改测试
  const note4 = createNote({ title: "路径测试", subject: "physics", content: "路径测试内容，用于检查白名单。", links: ["phy.grav.point_mass_model"] }, opts);
  const p4 = proposeFromNote(note4.id, {}, opts);
  const all = readProposals(opts);
  const target = all.find((x) => x.id === p4.id);
  target.payload.id = "../../evil";
  fs.mkdirSync(path.join(vaultDir, "_staging"), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, "_staging", "proposals.json"), JSON.stringify({ version: 1, proposals: all }), "utf8");
  assert.throws(() => approveProposal(p4.id, { reviewer: "teacher" }, opts), (e) => e.status === 400);
  assert.equal(fs.existsSync(path.join(vaultDir, "..", "evil.md")), false);
});

test("assignment pack: validation rejects bad schema, unknown concept, unsafe HTML, duplicate IDs; import is idempotent", () => {
  const dataDir = tmp("dynabook-asg-");
  const opts = { dataDir };
  const vault = loadVault();
  const ids = new Set(vault.byId.keys());
  assert.equal(validateAssignmentPack(assignmentPack(), ids).ok, true);
  assert.equal(validateAssignmentPack(assignmentPack({ schemaVersion: "bad" }), ids).ok, false);
  assert.equal(validateAssignmentPack(assignmentPack({ assignments: [{ ...assignmentPack().assignments[0], conceptIds: ["no.such.id"] }] }), ids).ok, false);
  assert.equal(validateAssignmentPack(assignmentPack({ assignments: [{ ...assignmentPack().assignments[0], prompt: "<script>alert(1)</script>" }] }), ids).ok, false);
  assert.equal(validateAssignmentPack(assignmentPack({ assignments: [assignmentPack().assignments[0], assignmentPack().assignments[0]] }), ids).ok, false);
  const r1 = importAssignmentPack(assignmentPack(), opts);
  assert.equal(r1.imported, 1);
  const r2 = importAssignmentPack(assignmentPack(), opts);
  assert.equal(r2.imported, 0);
  assert.equal(r2.skipped, 1);
  assert.equal(listAssignments(opts).length, 1);
  assert.throws(() => importAssignmentPack(assignmentPack({ assignments: [{ ...assignmentPack().assignments[0], id: "asg_bad", conceptIds: ["no.such"] }] }), opts), (e) => e.status === 400);
});

test("review submission completes assignment, records review_self evidence, blocks duplicate completion and wrong node", () => {
  const dataDir = tmp("dynabook-review-");
  const opts = { dataDir };
  importAssignmentPack(assignmentPack(), opts);
  assert.throws(() => recordReview({ nodeId: "phy.grav.interaction_pair", assignmentId: "asg_test_1", prompt: "x", response: "解释", selfRating: "explain" }, opts), (e) => e.status === 400);
  const r = recordReview({
    nodeId: "chem.solubility.dispersion_vs_dissolution", assignmentId: "asg_test_1",
    prompt: "解释", response: "搅拌只是把油打散成小油滴，静置后还会重新分层，所以不是溶解。", selfRating: "explain",
  }, opts);
  assert.equal(r.evidence.sourceType, "review_self");
  assert.equal(r.evidence.outcome, "correct");
  assert.equal(r.assignment.status, "completed");
  assert.ok(r.assignment.resultEvidenceIds.includes(r.evidence.id));
  assert.throws(() => recordReview({ nodeId: "chem.solubility.dispersion_vs_dissolution", assignmentId: "asg_test_1", prompt: "x", response: "再答一次", selfRating: "explain" }, opts), (e) => e.status === 409);
  assert.equal(readProjected(opts).items.filter((e) => e.sourceType === "review_self").length, 1);
});

test("report package: export validates, strips to clean fields, contains parent summary and no private raw logs", () => {
  const dataDir = tmp("dynabook-report-");
  const opts = { dataDir };
  appendEvidence([
    {
      dedupeKey: "local|test|guide|1", conceptId: "phy.grav.distance_inverse_square", sourceType: "guide_step",
      outcome: "correct", independence: "independent", strength: 1, confidence: 0.9, quote: "九分之一",
      status: "confirmed", verification: "auto", createdAt: "2026-12-20T08:00:00.000Z",
    },
    {
      dedupeKey: "local|test|trigger|1", conceptId: "mis.chem.stirred_oil_dissolved", sourceType: "guide_step",
      outcome: "triggered", independence: "independent", strength: 1, confidence: 0.9, quote: "能",
      status: "confirmed", verification: "auto", createdAt: "2026-12-20T08:05:00.000Z",
    },
  ], opts);
  createNote({ title: "我的笔记", subject: "chemistry", content: "油滴会重新聚并。", links: ["chem.solubility.emulsification"] }, opts);
  importAssignmentPack(assignmentPack(), opts);
  const pkg = exportReportData({ dataDir, learnerName: "小测试" }, opts);
  assert.equal(pkg.schemaVersion, SCHEMA_REPORT);
  assert.equal(pkg.learner.name, "小测试");
  assert.equal(pkg.graph.nodes.length, 27);
  assert.ok(pkg.parentSummary.headline.includes("已探索"));
  assert.ok(pkg.parentSummary.focus.some((x) => x.includes("搅拌后看不到油层")));
  assert.ok(pkg.parentSummary.starters.length > 0);
  assert.equal(pkg.personalNotes.length, 1);
  assert.equal(pkg.evidence.length, 2);
  assert.equal(pkg.assignments.length, 1);
  assert.equal(pkg.graph.nodes[0].body, undefined); // 不包含整张知识卡正文
  assert.equal(validateReportPackage(pkg).ok, true);
});

test("normal English text like 'one =' is accepted; unsafe HTML in a review is rejected at write time and does not break report export", () => {
  const dataDir = tmp("dynabook-safe-");
  const opts = { dataDir };
  assert.equal(isUnsafeText("The force on each one = F, so both forces are equal."), false);
  const node = loadVault().byId.get("phy.grav.interaction_pair");
  const e = appendReviewEvidence({ node, response: "The force on each one = F, so both forces are equal.", selfRating: "explain" }, opts);
  assert.ok(e && e.quote.includes("one = F"));
  const pkg = exportReportData({ dataDir }, opts);
  assert.equal(validateReportPackage(pkg).ok, true);
  assert.ok(pkg.evidence.some((x) => x.quote.includes("one = F")));
  assert.throws(() => appendReviewEvidence({ node, response: "<img src=x onerror=alert(1)>", selfRating: "explain" }, opts), (err) => err.status === 400);
  const pkg2 = exportReportData({ dataDir }, opts);
  assert.equal(validateReportPackage(pkg2).ok, true);
  assert.equal(pkg2.evidence.length, pkg.evidence.length);
});

test("report validation rejects unknown nodes, bad schema, unsafe HTML and prototype pollution", () => {
  const base = exportReportData({ dataDir: tmp("dynabook-report2-") }, {});
  assert.equal(validateReportPackage(base).ok, true);
  const badSchema = structuredClone(base); badSchema.schemaVersion = "x";
  assert.equal(validateReportPackage(badSchema).ok, false);
  const unknownNode = structuredClone(base); unknownNode.evidence[0] = { ...unknownNode.evidence[0], conceptId: "no.such" };
  // base 可能没有 evidence，构造一条
  if (!unknownNode.evidence.length) unknownNode.evidence.push({ id: "ev_x", conceptId: "no.such", sourceType: "guide_step", outcome: "correct", status: "confirmed", createdAt: new Date().toISOString() });
  assert.equal(validateReportPackage(unknownNode).ok, false);
  const xss = structuredClone(base); xss.evidence = [{ id: "ev_x", conceptId: xss.graph.nodes[0].id, sourceType: "guide_step", outcome: "correct", status: "confirmed", quote: "<img src=x onerror=alert(1)>", createdAt: new Date().toISOString() }];
  assert.equal(validateReportPackage(xss).ok, false);
  const proto = structuredClone(base);
  proto.graph.nodes[0].__proto__ = { polluted: true };
  assert.equal({}.polluted, undefined);
  assert.equal(validateReportPackage(proto).ok, true);
  assert.equal(isUnsafeText("javascript:alert(1)"), true);
  assert.equal(isUnsafeText("普通文本 < 5"), false);
  assert.ok(byteLength("a".repeat(100)) === 100);
  assert.ok(PACKAGE_MAX_BYTES === 2 * 1024 * 1024);
});
