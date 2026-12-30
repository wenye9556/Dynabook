// 路由 · p0：学习地图、证据、复习、任务包、报告、个人笔记与 Librarian 提案。
import { sendJson, readBody, bodyObject, decodeParam, httpError } from "../lib/http.mjs";
import { syncAllGuideNotebooksNow } from "../lib/guide-sync.mjs";
import { getGraphData, getNodeDetailData, getReviewQueueData, confirmMisconceptionFixed, recordClassroomSelf } from "../lib/service.mjs";
import { confirmEvidence } from "../lib/evidence.mjs";
import {
  listNotes, createNote, updateNote, deleteNote,
  listProposals, proposeFromNote, approveProposal, rejectProposal,
} from "../lib/notes.mjs";
import { importAssignmentPack, recordReview } from "../lib/assignments.mjs";
import { exportReportData } from "../lib/report.mjs";
import { listMasteryHistory } from "../lib/mastery-history.mjs";
import { runDiagnose } from "../lib/agent-diagnose.mjs";
import { loadConfig, hasCredentials, isMock, loadNotebook } from "../lib/store.mjs";
import { nodeId as lessonNode } from '../public/lesson-gravity.js';
import { rejectLesson } from '../lib/lesson-store.mjs';
import { PACKAGE_MAX_BYTES } from "../public/p0-validate.js";

export async function handleP0(req, res, url, p, m) {
  let mm;
  // ---------- P0：学习地图、证据、复习、任务包与 Librarian ----------
  if (p === "/api/graph" && m === "GET") {
    await syncAllGuideNotebooksNow();
    sendJson(res, 200, getGraphData());
    return true;
  }
  if ((mm = p.match(/^\/api\/graph\/node\/([^/]+)$/)) && m === "GET") {
    await syncAllGuideNotebooksNow();
    sendJson(res, 200, getNodeDetailData(decodeParam(mm[1])));
    return true;
  }
  if (p === "/api/evidence/sync" && m === "POST") {
    const result = await syncAllGuideNotebooksNow();
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }
  if (p === "/api/evidence/confirm" && m === "POST") {
    const body = bodyObject(await readBody(req, 64 * 1024));
    const decision = body.decision === "confirm" || body.decision === "reject" ? body.decision : null;
    if (!decision) throw httpError(400, "decision 必须是 confirm 或 reject");
    const by = body.by === "teacher" ? "teacher" : "learner";
    const result = confirmEvidence(String(body.evidenceId || ""), {
      decision, by, note: typeof body.note === "string" ? body.note.slice(0, 300) : "",
    });
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }
  // ---------- 老师确认误解已纠正（DECISIONS 2，learn-02）：这里只读参数，规则在 lib/service.mjs ----------
  if (p === "/api/misconceptions/confirm-fixed" && m === "POST") {
    const body = bodyObject(await readBody(req, 16 * 1024));
    // 先把引导课本里还没同步的作答补进账本，再判断这个误解是不是待修复
    await syncAllGuideNotebooksNow();
    const result = confirmMisconceptionFixed({
      nodeId: typeof body.nodeId === "string" ? body.nodeId : "",
      by: body.by === undefined || body.by === null ? "teacher" : body.by,
      note: typeof body.note === "string" ? body.note : "",
    });
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }
  // ---------- 课堂自评入账（DECISIONS 2 后半，learn-15）：学生点了「把这次作答记下来」才会发这个请求 ----------
  if (p === "/api/evidence/classroom" && m === "POST") {
    const body = bodyObject(await readBody(req, 16 * 1024));
    // turn：这一回合的标识（界面用回合号），同一回合重复提交只记一条；没传就每次各记一条
    const turn = ["string", "number"].includes(typeof body.turn) && String(body.turn).trim() ? String(body.turn).trim().slice(0, 80) : null;
    if (typeof body.notebookId==='string' && /^[a-z0-9-]+$/i.test(body.notebookId)) {
      let book;
      try { book = loadNotebook(body.notebookId); } catch { /* 原服务负责缺本报错 */ }
      if (book?.dialogueLesson) {
        const pg = book.pages[book.pageIndex];
        if (book.dialogueLesson.scriptVersion!=='r1' || isMock() || process.env.DYNA_LESSON_RECORD!=='1' || pg?.step!=='done' || !pg.record ||
            body.turn!==`cp:${pg.id}` || body.nodeId!==lessonNode || body.note!==pg.record.note ||
            body.selfRating!==pg.record.rating || req.headers['x-lesson-confirm']!=='1') rejectLesson(403);
      }
    }
    const result = recordClassroomSelf({
      notebookId: typeof body.notebookId === "string" ? body.notebookId : "",
      nodeId: typeof body.nodeId === "string" ? body.nodeId : "",
      note: typeof body.note === "string" ? body.note : "",
      selfRating: body.selfRating,
      turn,
    });
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }
  if (p === "/api/review/queue" && m === "GET") {
    await syncAllGuideNotebooksNow();
    sendJson(res, 200, getReviewQueueData());
    return true;
  }
  if (p === "/api/review/submit" && m === "POST") {
    const body = bodyObject(await readBody(req, 64 * 1024));
    const result = recordReview({
      nodeId: String(body.nodeId || ""),
      assignmentId: typeof body.assignmentId === "string" && body.assignmentId ? body.assignmentId : null,
      prompt: typeof body.prompt === "string" ? body.prompt.slice(0, 500) : "",
      response: typeof body.response === "string" ? body.response : "",
      selfRating: body.selfRating,
    });
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }
  if (p === "/api/assignments/import" && m === "POST") {
    const body = bodyObject(await readBody(req, PACKAGE_MAX_BYTES));
    const result = importAssignmentPack(body);
    sendJson(res, 200, { ok: true, imported: result.imported, skipped: result.skipped });
    return true;
  }
  // ---------- 学情诊断（第四轮 T3）：状态机在 lib/agent-diagnose.mjs，这里只读参数、传配置、发结果 ----------
  if (p === "/api/agent/diagnose" && m === "POST") {
    const body = bodyObject(await readBody(req, 64 * 1024));
    const cfg = loadConfig();
    const ac = new AbortController();
    res.on("close", () => { if (!res.writableEnded) ac.abort(); });   // 下游断开就不再等模型
    try {
      // 语言跟随界面：前端把它当前的语言传上来（界面语言可以与配置里的不同），没传就用配置里的
      const lang = body.lang === "en" || body.lang === "zh" ? body.lang : cfg.lang;
      const result = await runDiagnose({ days: body.days, lang, cfg, mock: isMock(), hasKey: hasCredentials(cfg), signal: ac.signal });
      sendJson(res, 200, result);
    } catch (e) {
      if (res.destroyed) return true;
      if (e.detail) console.warn("[diagnose]", e.reason || "failed", e.detail?.message || e.detail);   // 原始报错只进控制台
      sendJson(res, e.status || 500, { ok: false, reason: e.reason || "failed", error: e.message, step: e.step || null, steps: e.steps || [], stepCount: (e.steps || []).length });
    }
    return true;
  }
  if (p === "/api/export/report" && m === "GET") {
    await syncAllGuideNotebooksNow();
    sendJson(res, 200, exportReportData());
    return true;
  }
  if (p === "/api/mastery/history" && m === "GET") {
    // 按日期升序的快照数组：{ history: [{ date, generatedAt, vaultVersion, summary, states }] }
    sendJson(res, 200, { history: listMasteryHistory() });
    return true;
  }
  if (p === "/api/personal-notes" && m === "GET") { sendJson(res, 200, { notes: listNotes() }); return true; }
  if (p === "/api/personal-notes" && m === "POST") {
    const body = bodyObject(await readBody(req, 64 * 1024));
    sendJson(res, 200, { ok: true, note: createNote(body) });
    return true;
  }
  if ((mm = p.match(/^\/api\/personal-notes\/([a-z0-9_]+)\/propose$/i)) && m === "POST") {
    const body = bodyObject(await readBody(req, 64 * 1024));
    sendJson(res, 200, { ok: true, proposal: proposeFromNote(mm[1], body) });
    return true;
  }
  if ((mm = p.match(/^\/api\/personal-notes\/([a-z0-9_]+)$/i))) {
    if (m === "PUT") {
      const body = bodyObject(await readBody(req, 64 * 1024));
      sendJson(res, 200, { ok: true, note: updateNote(mm[1], body) });
      return true;
    }
    if (m === "DELETE") {
      deleteNote(mm[1]);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }
  if (p === "/api/librarian/proposals" && m === "GET") {
    sendJson(res, 200, { proposals: listProposals() });
    return true;
  }
  if ((mm = p.match(/^\/api\/librarian\/proposals\/([a-z0-9_]+)\/(approve|reject)$/i)) && m === "POST") {
    const body = bodyObject(await readBody(req, 64 * 1024));
    const args = { reviewer: typeof body.reviewer === "string" && body.reviewer.trim() ? body.reviewer : "teacher", note: typeof body.note === "string" ? body.note : "" };
    const proposal = mm[2].toLowerCase() === "approve" ? approveProposal(mm[1], args) : rejectProposal(mm[1], args);
    sendJson(res, 200, { ok: true, proposal });
    return true;
  }
  return false;
}
