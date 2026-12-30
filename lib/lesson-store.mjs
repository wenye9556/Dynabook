import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { httpError } from './http.mjs';
import { coursePages, idOK, validPages } from '../public/lesson-gravity.js';
import { lessonBeats } from '../public/lesson-cards.js';
const known = s => s && ((s.subject==='gravity' && s.scriptVersion==='r1') || !!lessonBeats(s));

export function rejectLesson(status=409) {
  throw httpError(status,'请重新打开这本共笔课。 / Reopen this shared lesson.','lesson_conflict');
}
export function createLesson(nb, body) {
  const spec = body.lessonSpec;
  if (body.mode || body.guide || body.journey || body.dialogueLesson || !idOK(spec?.createId) ||
      !known(spec)) rejectLesson(400);
  nb.rev = 0;
  nb.dialogueLesson = {v:1, subject:spec.subject, scriptVersion:spec.scriptVersion, createId:spec.createId, sessionId:randomUUID()};
  nb.pages = coursePages(spec,()=>randomUUID());
  return nb;
}
export function supported(book) {
  const l = book.dialogueLesson;
  return l?.v===1 && known(l) && !book.mode && idOK(l.sessionId);
}
// 在同一同步临界区校验、组装并由调用方立即写盘。控制字段和识别请求不能通过扩展偷偷落盘。
export function lessonSave(old, body) {
  if (!supported(old) || !idOK(body?.saveId) || !Number.isSafeInteger(body.expectedRev) ||
      !Number.isSafeInteger(body.rev) || body.rev!==body.expectedRev+1 || body.sessionId!==old.dialogueLesson.sessionId ||
      Object.keys(body).some(k=>!['sessionId','expectedRev','rev','saveId','pages','pageIndex'].includes(k))) rejectLesson();
  const {pages,pageIndex,saveId,rev} = body;
  if (old.saveId===saveId) {
    if (old.rev!==rev || old.pageIndex!==pageIndex || !isDeepStrictEqual(old.pages,pages)) rejectLesson();
    return old;
  }
  if (old.rev!==body.expectedRev) rejectLesson();
  if (!validPages(pages,old.dialogueLesson) || !Number.isInteger(pageIndex) || !pages[pageIndex]) rejectLesson(400);
  const next = {...old, pages, pageIndex, saveId, rev, updatedAt:new Date().toISOString()};
  if (Buffer.byteLength(JSON.stringify(next),'utf8') > 4*1024*1024) rejectLesson(413);
  return next;
}
