// 测试数据汇总（M7）：按测试者代号统计笔记本 / 回收站 / 交互事件，方便收集朋友测试的数据。
// 用法：node scripts/collect-report.mjs [--json] [--detail] [--data <dir>]
// 只读，不写任何文件。测试者代号来自局域网登录页填的名字（服务端写进笔记本与 interaction.jsonl 的 tester 字段）；
// 没填代号的归到「未填代号」。本机主人（localhost）自己建的也没有 tester，同样归到这一栏。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const asJson = args.includes("--json");
const detail = args.includes("--detail");
const dataDir = path.resolve(opt("--data") || process.env.DYNA_DATA_DIR || path.join(ROOT, "data"));
const UNTAGGED = "(未填代号)";

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const listJson = (dir) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith(".json") && !f.endsWith(".meta.json")); } catch { return []; } };
const written = (nb) => (nb?.pages || []).filter((p) => (p?.items || []).length > 0 || Object.values(p?.words || {}).some((v) => String(v || "").trim())).length;

const rows = new Map();
const row = (tester) => {
  const key = tester || UNTAGGED;
  if (!rows.has(key)) rows.set(key, { tester: key, active: 0, trash: 0, pages: 0, writtenPages: 0, events: 0, kinds: {}, notebooks: [], lastAt: "" });
  return rows.get(key);
};
const touch = (r, at) => { if (at && String(at) > r.lastAt) r.lastAt = String(at); };

const nbDir = path.join(dataDir, "notebooks");
for (const f of listJson(nbDir)) {
  const nb = readJson(path.join(nbDir, f));
  if (!nb || typeof nb !== "object") continue;
  const r = row(typeof nb.tester === "string" ? nb.tester : "");
  r.active += 1;
  r.pages += (nb.pages || []).length;
  r.writtenPages += written(nb);
  touch(r, nb.updatedAt || nb.createdAt);
  r.notebooks.push({ id: nb.id, title: nb.title || "", status: "active", pages: (nb.pages || []).length, writtenPages: written(nb), updatedAt: nb.updatedAt || nb.createdAt || "", kind: nb.dialogueLesson ? `lesson:${nb.dialogueLesson.subject}:${nb.dialogueLesson.scriptVersion}` : nb.mode || "free" });
}
const trashDir = path.join(dataDir, "trash");
for (const f of listJson(trashDir)) {
  const nb = readJson(path.join(trashDir, f));
  if (!nb || typeof nb !== "object") continue;
  const r = row(typeof nb.tester === "string" ? nb.tester : "");
  r.trash += 1;
  touch(r, nb.updatedAt || nb.createdAt);
  r.notebooks.push({ id: nb.id, title: nb.title || "", status: "trash", pages: (nb.pages || []).length, writtenPages: written(nb), updatedAt: nb.updatedAt || nb.createdAt || "", kind: nb.dialogueLesson ? `lesson:${nb.dialogueLesson.subject}:${nb.dialogueLesson.scriptVersion}` : nb.mode || "free" });
}
const ixFile = path.join(dataDir, "learners", "local", "interaction.jsonl");
if (fs.existsSync(ixFile)) {
  for (const line of fs.readFileSync(ixFile, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== "object" || !e.kind) continue;
    const r = row(typeof e.tester === "string" ? e.tester : "");
    r.events += 1;
    r.kinds[e.kind] = (r.kinds[e.kind] || 0) + 1;
    touch(r, e.at);
  }
}

const out = [...rows.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
if (asJson) {
  console.log(JSON.stringify({ dataDir, testers: out }, null, 2));
} else {
  console.log("数据目录：" + dataDir);
  if (!out.length) { console.log("还没有测试数据。"); process.exit(0); }
  console.log("");
  const pad = (s, n) => { const w = [...String(s)].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? 2 : 1), 0); return String(s) + " ".repeat(Math.max(1, n - w)); };
  console.log(pad("测试者", 16) + pad("活跃本", 8) + pad("回收站", 8) + pad("手写页/总页", 14) + pad("交互事件", 10) + "最后活动");
  for (const r of out) {
    console.log(pad(r.tester, 16) + pad(r.active, 8) + pad(r.trash, 8) + pad(`${r.writtenPages}/${r.pages}`, 14) + pad(r.events, 10) + (r.lastAt || "-"));
  }
  if (detail) {
    for (const r of out) {
      console.log("\n[" + r.tester + "]");
      for (const n of r.notebooks) console.log(`  ${n.status === "active" ? "书架" : "回收站"}  ${n.kind.padEnd(18)}  ${n.writtenPages}/${n.pages} 页  ${n.title}  (${n.updatedAt})`);
      console.log("  事件：" + Object.entries(r.kinds).map(([k, v]) => `${k}=${v}`).join(" ") || "  （无）");
    }
  }
}
