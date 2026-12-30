// 路由 · interaction：交互事件日志（只追加，与证据账本物理分离；不改变掌握度 / 证据语义）。
import { sendJson, readBody, bodyObject, httpError } from "../lib/http.mjs";
import { appendInteractions, readInteractions, INTERACTION_KINDS } from "../lib/interaction.mjs";
import { testerOf } from "../lib/lan.mjs";

export async function handleInteraction(req, res, url, p, m) {
  if (p === "/api/interaction" && m === "POST") {
    const body = bodyObject(await readBody(req, 16 * 1024));
    const events = Array.isArray(body.events) ? body.events : body.event ? [body.event] : null;
    if (!events) throw httpError(400, "没有要记录的事件");
    const count = appendInteractions(events, { tester: testerOf(req) });
    sendJson(res, 200, { ok: true, count });
    return true;
  }
  if (p === "/api/interaction" && m === "GET") {
    const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get("limit")) || 200));
    const notebookId = url.searchParams.get("notebookId") || undefined;
    sendJson(res, 200, { ok: true, kinds: INTERACTION_KINDS, events: readInteractions({ tester: testerOf(req) }, { limit, notebookId }) });
    return true;
  }
  return false;
}
