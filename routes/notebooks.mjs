// 路由 · notebooks：笔记本列表 / 新建 / 读取 / 保存 / 删除 / 回收站（列表 / 恢复 / 彻底删除，逻辑在 lib/trash.mjs）。
import fs from "node:fs";
import {createLesson, lessonSave, rejectLesson} from '../lib/lesson-store.mjs';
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
import { trashAdd, trashList, trashRestore, trashRemove } from "../lib/trash.mjs";
import { testerOf } from "../lib/lan.mjs";

// 新建笔记本时「目的」的上限：宽松，但要有个头——它每回合都进模型上下文，不设上限的话 1MB 也会原样入库
const PURPOSE_MAX = 300;

// 服务端自己的提示（中英各一句，语言取配置里的界面语言）。ERR 表在冻结件 prompts.mjs 里，本轮不动它，新文案先放在这里
const MSG = {
  staleSave: { zh: "这一份比已经保存的旧，没有覆盖。", en: "This copy is older than what's already saved, so it wasn't used." },
  badRev: { zh: "这次保存带的版本号不对，笔记没有改动。刷新页面再试。", en: "This save's version number isn't valid, so the notebook wasn't changed. Refresh the page and try again." },
};
const say = (lang, key) => MSG[key][lang];

// 新建 / 保存时，这三项都得是文字（留空可以）：送来数字、列表这类不是文字的东西，回 400 并指出是哪一项（server-15 的小项）。
// 以前新建时它们让程序自己的错冒成 500，保存时则原样存进去，之后书架上就乱了
const FIELDS = { title: ["标题", "title"], motivation: ["为什么想学", "why you want to learn"], depth: ["想学到多深", "how deep to go"] };
const isText = (v) => v === undefined || v === null || typeof v === "string";
const notText = (k, lang, act) => lang === "en"
  ? httpError(400, `One of the notebook's details (${FIELDS[k][1]}) isn't text, so the notebook wasn't ${act.en[0]}. ${act.en[1]}`)
  : httpError(400, `笔记的「${FIELDS[k][0]}」不是一段文字，这次没有${act.zh[0]}。${act.zh[1]}`);
const CREATED = { zh: ["新建", "请回到新建那一页重填。"], en: ["created", "Go back to the new-notebook page and enter it again."] };
const SAVED = { zh: ["保存", "请刷新页面再试。"], en: ["saved", "Refresh the page and try again."] };

// 没给标题时，标题取「目的」的开头。上限看文字本身（lang-21）：汉字 / 假名字信息密度高，取 24 个字；拉丁字母一类取 48 个字符。
// 尽量断在词与词的空隙上（空格，或标点之后）；合适的断点离上限太远、或者根本断不开，就硬截。按码点数，不把一个字符切成两半。
const CJK = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u;
const GAP = /[\s，。？！、；：,.?!;:…—]/u;
const DANGLING = /[\s，。？！、；：,.?!;:…—]+$/u;
function titleFrom(text) {
  const cps = [...text];
  const limit = cps.slice(0, 24).some((c) => CJK.test(c)) ? 24 : 48;
  if (cps.length <= limit) return text;
  let cut = limit;
  // 第 limit 个字符落在词中间（它和它后面一个都不是空隙）才需要往前找断点；断点至少要留到上限的三分之二，否则硬截
  if (!GAP.test(cps[limit - 1]) && !GAP.test(cps[limit])) {
    for (let i = limit - 1; i >= Math.floor(limit * 2 / 3); i--) {
      if (GAP.test(cps[i])) { cut = /\s/u.test(cps[i]) ? i : i + 1; break; }   // 空格不带进标题；标点带进去，收尾时再去掉悬着的
    }
  }
  return cps.slice(0, cut).join("").replace(DANGLING, "");
}

export async function handleNotebooks(req, res, url, p, m) {
  if (p === "/api/notebooks" && m === "GET") {
    const tester = testerOf(req);
    const list = fs.readdirSync(NB_DIR).filter((f) => f.endsWith(".json")).map((f) => {
      const nb = readJson(path.join(NB_DIR, f), null);
      if (!nb || (tester && nb.tester !== tester)) return null;
      // guide：引导课本是哪一门（书架据此画科目封面）；非引导本为 null
      return nb && { id: nb.id, ...(nb.dialogueLesson ? {
        sharedLesson:true, lessonSubject:nb.dialogueLesson.subject, lessonVersion:nb.dialogueLesson.scriptVersion,
        writtenPages:Array.isArray(nb.pages)?nb.pages.filter(pg=>pg?.items?.length || Object.values(pg?.words || {}).some(Boolean)).length:0,
      } : {}), title: nb.title, purpose: nb.purpose, lang: langOf(nb.lang), createdAt: nb.createdAt, updatedAt: nb.updatedAt, pages: nb.pages?.length || 0, plan: nb.plan, mode: nb.mode || null, guide: nb.mode === "guide" ? nb.guide || null : null, thumbnail: nb.thumbnail || null };
    }).filter(Boolean).sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    sendJson(res, 200, list);
    return true;
  }
  if (p === "/api/notebooks" && m === "POST") {
    const body = await readBody(req);
    const lang = langOf(body.lang || loadConfig().lang);
    // 目的必须是文字（数字 / 数组 / 对象一律按「还没写」处理，不再抛出程序自己的错）
    if (typeof body.purpose !== "string" || !body.purpose.trim()) throw httpError(400, ERR[lang].noPurpose);
    for (const k of Object.keys(FIELDS)) if (!isText(body[k])) throw notText(k, lang, CREATED);
    const purpose = body.purpose.trim().slice(0, PURPOSE_MAX);   // 过长截断，不报错
    const tester = testerOf(req);
    const now = new Date().toISOString();
    const nb = {
      id: crypto.randomUUID(),
      ...(tester ? { tester } : {}),
      ...(body.mode==="discovery"?{mode:"discovery"}:{}),
      ...(body.mode === "roam" ? { mode: "roam" } : {}),
      ...(Object.hasOwn(guides,body.guide)?{mode:"guide",guide:body.guide,title:courseFor(body.guide,lang).title}:{}),
      title: body.title?.trim() || titleFrom(purpose),
      purpose,
      motivation: body.motivation?.trim() || "",
      depth: body.depth || "",
      lang,
      createdAt: now, updatedAt: now,
      plan: null, pages: [{ items: [] }], log: [], profileNotes: [], pageIndex: 0,
    };
    if (Object.hasOwn(body,'lessonSpec')) {
      createLesson(nb,body);
      for (const file of fs.readdirSync(NB_DIR).filter(f=>f.endsWith('.json'))) {
        const prior = readJson(path.join(NB_DIR,file),null);
        if (prior?.dialogueLesson?.createId !== body.lessonSpec.createId) continue;
        if (prior.purpose!==purpose || prior.lang!==lang || prior.dialogueLesson.subject!==body.lessonSpec.subject ||
            prior.dialogueLesson.scriptVersion!==body.lessonSpec.scriptVersion) rejectLesson();
        sendJson(res,200,prior);
        return true;
      }
    }
    if (Object.hasOwn(body,'dialogueLesson')) rejectLesson(400);
    writeJson(nbFile(nb.id), nb);
    sendJson(res, 200, nb);
    return true;
  }

  let mm;
  if ((mm = p.match(/^\/api\/notebooks\/([a-z0-9-]+)$/i))) {
    const tester = testerOf(req);
    const owned = (book) => {
      if (tester && book.tester !== tester) throw httpError(404, ERR[loadConfig().lang].noNotebook);
      return book;
    };
    if (m === "GET") {
      const book = owned(loadNotebook(mm[1]));
      if (book.dialogueLesson && url.searchParams.get('lessonReader')!=='1') rejectLesson();
      if (book.mode === "roam" && !isMock() && process.platform === "win32" && process.env.DYNA_WINDOWS_INK !== "0") {
        ensureInkWorker();
      }
      sendJson(res, 200, book);
      return true;
    }
    if (m === "PUT") {
      const body = await readBody(req);
      const old = owned(loadNotebook(mm[1]));
      if (old.dialogueLesson) {
        const next = lessonSave(old,body);
        if (next!==old) writeJson(nbFile(old.id),next);
        sendJson(res,200,{ok:true, rev:next.rev, saveId:next.saveId, updatedAt:next.updatedAt});
        return true;
      }
      if (body && ('dialogueLesson' in Object(body) || body.sessionId && body.saveId)) rejectLesson();
      const lang = loadConfig().lang;
      // 与书上已有的相同就放行：那是早先存进去的旧数据原样送回来，拦下的话这本笔记就再也存不了
      for (const k of Object.keys(FIELDS)) {
        const v = body?.[k];
        if (!isText(v) && JSON.stringify(v) !== JSON.stringify(old[k])) throw notText(k, lang, SAVED);
      }
      // 保存版本号（评审 A2 的服务端一半）：请求体可以带一个只增不减的整数 rev。带了、又比书上已有的旧 → 这是一份「后到的旧内容」
      // （离开前的兜底保存可能比更早排队的保存先到），回 409、不覆盖；相同或更新的照常保存，rev 随请求体一起存进笔记本。
      // 不带 rev 的请求行为与原先完全一致（后写者赢）。版本号只用来拒绝旧保存，不参与任何学习上的判断。
      // 从读出旧内容到写盘之间没有 await：检查与写入在同一段同步代码里完成，别的请求插不进来。
      const rev = body?.rev;
      if (rev !== undefined) {
        if (!Number.isSafeInteger(rev)) throw httpError(400, say(lang, "badRev"), "bad_rev");
        if (Number.isSafeInteger(old?.rev) && rev < old.rev) throw httpError(409, say(lang, "staleSave"), "stale_save");
      }
      const nb = { ...old, ...body, id: old.id, createdAt: old.createdAt, updatedAt: new Date().toISOString() };
      if (old.tester) nb.tester = old.tester; else delete nb.tester;
      writeJson(nbFile(nb.id), nb);
      // P0：引导课保存后异步同步证据，不阻塞/不拖慢保存；读取图谱/报告前会 drain 兜底。
      if (nb.mode === "guide" && nb.journey) scheduleGuideSync(nb);
      sendJson(res, 200, { ok: true, updatedAt: nb.updatedAt });
      return true;
    }
    if (m === "DELETE") {
      // 不直接删文件：整本挪进回收站，保留期内可以恢复（walk-05，见 lib/trash.mjs）。
      // 文件本来就不在时什么都不做——与原先一样回「成功」，回收站里也不多出条目
      if (tester && fs.existsSync(nbFile(mm[1]))) owned(loadNotebook(mm[1]));
      trashAdd(mm[1]);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  // ---------- 回收站（逻辑与文件布局见 lib/trash.mjs）----------
  if (p === "/api/trash" && m === "GET") {
    sendJson(res, 200, trashList({ tester: testerOf(req) }));
    return true;
  }
  let tm;
  // 条目 id 先用宽松的样子接住路由，再由 lib/trash.mjs 按只含数字、字母、连字符的规则校验：带分隔符、点、编码字符的一律 400
  if ((tm = p.match(/^\/api\/trash\/([^/]+)\/restore$/)) && m === "POST") {
    await readBody(req);
    const notebookId = trashRestore(tm[1], { tester: testerOf(req) });
    sendJson(res, 200, { ok: true, notebookId });
    return true;
  }
  if ((tm = p.match(/^\/api\/trash\/([^/]+)$/)) && m === "DELETE") {
    trashRemove(tm[1], { tester: testerOf(req) });
    sendJson(res, 200, { ok: true });
    return true;
  }
  return false;
}
