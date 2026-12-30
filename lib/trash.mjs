// 回收站：删掉的笔记本不直接消失，先整本挪到这里，保留期内可以恢复（打磨轮 · walk-05）。
// 背景：以前「最近删除」的副本存在浏览器本地存储里，大笔记本存不下就被永久删除，确认框却写着可恢复。
// 这里只管笔记本自己的那一个文件：证据账本、掌握度快照、档案都是只追加 / 独立的，删除与恢复一概不碰。
// 目录与文件（都在 data/trash/ 下；备份导出不读这个目录）：
//   <删除时刻的毫秒>-<笔记本 id>.json        笔记本文件原样挪进来，内容一个字节不动
//   <删除时刻的毫秒>-<笔记本 id>.meta.json    另记一条：笔记本 id、原标题、删除时间、大小——列表只读这一份，不用打开大文件
// 条目 id = 上面的文件名去掉扩展名：只含数字、字母、连字符（笔记本 id 那一段与 lib/store.mjs 的 nbFile 同一条规则），
// 同一本笔记删两次就是两条不同的条目。
// 保留期 30 天：每次访问回收站（列表 / 恢复 / 彻底删除）先清掉超过保留期的条目；清理失败只记 console，不影响这次请求。
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, replaceFile, writeJsonAtomic } from "./config.mjs";
import { httpError } from "./http.mjs";
import { nbFile, loadConfig, readJson } from "./store.mjs";

export const TRASH_DIR = path.join(DATA_DIR, "trash");
export const TRASH_KEEP_DAYS = 30;
const KEEP_MS = TRASH_KEEP_DAYS * 24 * 60 * 60 * 1000;
const META = ".meta.json";
// 条目名：<删除时刻的毫秒>-<笔记本 id>；回收站里的文件 = 条目名 + .json（原文）或 + .meta.json（记录）
const ENTRY_RE = /^(\d{1,15})-([a-z0-9-]+)$/i;
const FILE_RE = /^(\d{1,15})-([a-z0-9-]+)(\.meta)?\.json$/i;

// 回给界面的提示（中英各一句，语言取配置里的界面语言）。ERR 表在冻结件 prompts.mjs 里，本轮不动它，新文案先放在这里
const MSG = {
  badId: { zh: "这条记录的地址不对，请刷新「最近删除」再试。", en: "This item's address isn't valid. Refresh Recently deleted and try again." },
  missing: { zh: "回收站里没有这一条了，可能已经恢复或被清理。请刷新「最近删除」再看。", en: "This item is no longer in Recently deleted. It may have been restored or cleaned up. Refresh Recently deleted and check again." },
  restoreConflict: { zh: "书架上已经有这本笔记了，不能再恢复一次。想用回收站里的这一份替换它，请先删掉书架上的那一本。", en: "This notebook is already back on the shelf, so it can't be restored again. To replace it with this copy, delete the one on the shelf first." },
  moveFailed: { zh: "这次没能把笔记移进回收站，所以没有删除。请稍后再试。", en: "The notebook couldn't be moved to Recently deleted this time, so it wasn't deleted. Please try again later." },
  restoreFailed: { zh: "这次没能把笔记放回书架，它还在回收站里。请稍后再试。", en: "The notebook couldn't be put back on the shelf this time. It's still in Recently deleted. Please try again later." },
  removeFailed: { zh: "这次没能彻底删除这一条。请稍后再试。", en: "This item couldn't be deleted for good this time. Please try again later." },
};
const say = (key) => (loadConfig().lang === "en" ? MSG[key].en : MSG[key].zh);

const contentFile = (entry) => path.join(TRASH_DIR, entry + ".json");
const metaFile = (entry) => path.join(TRASH_DIR, entry + META);

// 条目 id 的形状校验：它会被拼进文件路径，所以与笔记本 id 同样只认数字、字母、连字符
function checked(entry) {
  const m = typeof entry === "string" ? ENTRY_RE.exec(entry) : null;
  if (!m) throw httpError(400, say("badId"));
  return { entry, stamp: Number(m[1]), notebookId: m[2] };
}

// 回收站里的全部文件。不是回收站自己写的文件（使用者手动放进去的）不看；还没有回收站目录 = 空的
function scan() {
  let names;
  try { names = fs.readdirSync(TRASH_DIR); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  const out = [];
  for (const name of names) {
    const m = FILE_RE.exec(name);
    if (m) out.push({ entry: `${m[1]}-${m[2]}`, stamp: Number(m[1]), notebookId: m[2], meta: Boolean(m[3]) });
  }
  return out;
}

// 删掉一个条目的两个文件；删不掉只记 console，回 false
function removeFiles(entry) {
  let ok = true;
  for (const file of [contentFile(entry), metaFile(entry)]) {
    try { fs.rmSync(file, { force: true }); }
    catch (e) { ok = false; console.warn("[trash] 回收站条目没删掉（下次访问回收站再试）：", path.basename(file), e); }
  }
  return ok;
}

// 清掉超过保留期的条目。age 以条目名里的删除时刻为准（记录文件损坏 / 缺失也清得掉）
function sweep(now) {
  const entries = new Map();
  for (const f of scan()) {
    const e = entries.get(f.entry) || { entry: f.entry, stamp: f.stamp, content: false, meta: false };
    if (f.meta) e.meta = true; else e.content = true;
    entries.set(f.entry, e);
  }
  for (const e of entries.values()) {
    // 过期的；或只剩记录、没有原文的（写完记录、挪文件之前中断了——那时笔记本还在书架上，这条记录没有用）
    if (now.getTime() - e.stamp > KEEP_MS || (e.meta && !e.content)) removeFiles(e.entry);
  }
}

// 把一本笔记本挪进回收站，回条目 id。文件本来就不在时回 null、什么都不做（删除接口对不存在的 id 照旧回「成功」）
export function trashAdd(id, { now = new Date() } = {}) {
  const src = nbFile(id);   // 笔记本 id 的形状在这里校验（路径穿越防护，与其它笔记本接口同一条规则）
  if (!fs.existsSync(src)) return null;
  fs.mkdirSync(TRASH_DIR, { recursive: true });
  // 同一毫秒里同一本又删一次（恢复后马上再删）：往后挪 1 毫秒，保证条目名不撞
  let stamp = Math.trunc(now.getTime()), entry;
  for (;; stamp++) { entry = `${stamp}-${id}`; if (!fs.existsSync(contentFile(entry)) && !fs.existsSync(metaFile(entry))) break; }
  const nb = readJson(src, null);
  try {
    // 先写记录、再挪文件：两步之间中断，最多留下一条没有原文的记录（下次访问回收站时清掉），笔记本本身还在书架上
    writeJsonAtomic(metaFile(entry), { notebookId: id, title: typeof nb?.title === "string" ? nb.title : "", deletedAt: new Date(stamp).toISOString(), size: fs.statSync(src).size, ...(typeof nb?.tester === "string" && nb.tester ? { tester: nb.tester } : {}) });
    // 挪文件 = 改名；文件被别的进程占着时的重试与「退一步复制」见 lib/config.mjs 的 replaceFile
    replaceFile(src, contentFile(entry));
  } catch (e) {
    console.error("[trash] 没能把笔记挪进回收站，笔记本没有删除：", e);
    removeFiles(entry);
    throw httpError(500, say("moveFailed"));
  }
  if (fs.existsSync(src)) {
    // 退一步是「复制成功、原文件没删成」：书架与回收站各一份。按没删成处理，回收站那份撤掉
    console.error("[trash] 笔记本文件复制进了回收站，但原位置那一份没删掉，笔记本没有删除：", src);
    removeFiles(entry);
    throw httpError(500, say("moveFailed"));
  }
  return entry;
}

// 回收站列表：[{ id, notebookId, title, deletedAt, size }]，后删的在前
// tester 非空时只列这个测试者删的本子（meta.tester 对不上就不列）；不传 / 空串 = 本机主人视角，看全部。
export function trashList({ now = new Date(), tester = "" } = {}) {
  sweep(now);
  const out = [];
  for (const f of scan()) {
    if (f.meta) continue;
    const meta = readJson(metaFile(f.entry), null);
    if (tester && meta?.tester !== tester) continue;
    out.push({
      id: f.entry,
      notebookId: typeof meta?.notebookId === "string" ? meta.notebookId : f.notebookId,
      title: typeof meta?.title === "string" ? meta.title : "",
      deletedAt: typeof meta?.deletedAt === "string" ? meta.deletedAt : new Date(f.stamp).toISOString(),
      size: fs.statSync(contentFile(f.entry)).size,
    });
  }
  return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

// 恢复一条：笔记按原来的 id 回到书架，内容与删除前一致。书架上已经有同 id 的笔记本时不覆盖，回 409
export function trashRestore(entry, { now = new Date(), tester = "" } = {}) {
  const e = checked(entry);
  sweep(now);
  const src = contentFile(e.entry);
  if (!fs.existsSync(src)) throw httpError(404, say("missing"));
  const meta = readJson(metaFile(e.entry), null);
  if (tester && meta?.tester !== tester) throw httpError(404, say("missing"));
  const notebookId = typeof meta?.notebookId === "string" ? meta.notebookId : e.notebookId;
  const dest = nbFile(notebookId);   // 笔记本 id 再过一遍形状校验
  if (fs.existsSync(dest)) throw httpError(409, say("restoreConflict"), "restore_conflict");
  try { replaceFile(src, dest); }
  catch (err) { console.error("[trash] 没能把笔记放回书架（它还在回收站里）：", err); throw httpError(500, say("restoreFailed")); }
  if (fs.existsSync(src)) console.warn("[trash] 笔记本已放回书架，但回收站里的那一份没删掉（可在「最近删除」里彻底删除）：", e.entry);
  try { fs.rmSync(metaFile(e.entry), { force: true }); } catch {}
  return notebookId;
}

// 彻底删除一条（只动回收站里的两个文件）
export function trashRemove(entry, { now = new Date(), tester = "" } = {}) {
  const e = checked(entry);
  sweep(now);
  if (!fs.existsSync(contentFile(e.entry)) && !fs.existsSync(metaFile(e.entry))) throw httpError(404, say("missing"));
  if (tester) {
    const meta = readJson(metaFile(e.entry), null);
    if (meta?.tester !== tester) throw httpError(404, say("missing"));
  }
  if (!removeFiles(e.entry)) throw httpError(500, say("removeFailed"));
}
