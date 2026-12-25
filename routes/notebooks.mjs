// 路由 · notebooks：笔记本列表 / 新建 / 读取 / 保存 / 删除。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  NB_DIR, nbFile, readJson, writeJson, loadNotebook, loadConfig, langOf, isMock,
} from "../lib/store.mjs";
import { sendJson, readBody, httpError } from "../lib/http.mjs";
import { ERR } from "../prompts.mjs";
import { guides, courseFor } from "../public/guide-data.js";
import { scheduleGuideSync } from "../lib/guide-sync.mjs";
import { ensureInkWorker } from "../lib/ai-client.mjs";

// 新建笔记本时「目的」的上限：宽松，但要有个头——它每回合都进模型上下文，不设上限的话 1MB 也会原样入库
const PURPOSE_MAX = 300;

export async function handleNotebooks(req, res, url, p, m) {
  if (p === "/api/notebooks" && m === "GET") {
    const list = fs.readdirSync(NB_DIR).filter((f) => f.endsWith(".json")).map((f) => {
      const nb = readJson(path.join(NB_DIR, f), null);
      // guide：引导课本是哪一门（书架据此画科目封面）；非引导本为 null
      return nb && { id: nb.id, title: nb.title, purpose: nb.purpose, lang: langOf(nb.lang), createdAt: nb.createdAt, updatedAt: nb.updatedAt, pages: nb.pages?.length || 0, plan: nb.plan, mode: nb.mode || null, guide: nb.mode === "guide" ? nb.guide || null : null, thumbnail: nb.thumbnail || null };
    }).filter(Boolean).sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    sendJson(res, 200, list);
    return true;
  }
  if (p === "/api/notebooks" && m === "POST") {
    const body = await readBody(req);
    const lang = langOf(body.lang || loadConfig().lang);
    // 目的必须是文字（数字 / 数组 / 对象一律按「还没写」处理，不再抛出程序自己的错）
    if (typeof body.purpose !== "string" || !body.purpose.trim()) throw httpError(400, ERR[lang].noPurpose);
    const purpose = body.purpose.trim().slice(0, PURPOSE_MAX);   // 过长截断，不报错
    const now = new Date().toISOString();
    const nb = {
      id: crypto.randomUUID(),
      ...(body.mode==="discovery"?{mode:"discovery"}:{}),
      ...(body.mode === "roam" ? { mode: "roam" } : {}),
      ...(Object.hasOwn(guides,body.guide)?{mode:"guide",guide:body.guide,title:courseFor(body.guide,lang).title}:{}),
      title: body.title?.trim() || purpose.slice(0, 24),
      purpose,
      motivation: body.motivation?.trim() || "",
      depth: body.depth || "",
      lang,
      createdAt: now, updatedAt: now,
      plan: null, pages: [{ items: [] }], log: [], profileNotes: [], pageIndex: 0,
    };
    writeJson(nbFile(nb.id), nb);
    sendJson(res, 200, nb);
    return true;
  }

  let mm;
  if ((mm = p.match(/^\/api\/notebooks\/([a-z0-9-]+)$/i))) {
    if (m === "GET") {
      const book = loadNotebook(mm[1]);
      if (book.mode === "roam" && !isMock() && process.platform === "win32" && process.env.DYNA_WINDOWS_INK !== "0") {
        ensureInkWorker();
      }
      sendJson(res, 200, book);
      return true;
    }
    if (m === "PUT") {
      const body = await readBody(req);
      const old = loadNotebook(mm[1]);
      const nb = { ...old, ...body, id: old.id, createdAt: old.createdAt, updatedAt: new Date().toISOString() };
      writeJson(nbFile(nb.id), nb);
      // P0：引导课保存后异步同步证据，不阻塞/不拖慢保存；读取图谱/报告前会 drain 兜底。
      if (nb.mode === "guide" && nb.journey) scheduleGuideSync(nb);
      sendJson(res, 200, { ok: true, updatedAt: nb.updatedAt });
      return true;
    }
    if (m === "DELETE") {
      fs.rmSync(nbFile(mm[1]), { force: true });
      sendJson(res, 200, { ok: true });
      return true;
    }
  }
  return false;
}
