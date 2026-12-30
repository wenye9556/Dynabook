// M4 · 鼠标路径与修订追踪（初稿→改稿）：不打字也能走完读义，撤销/收笔记 revision 事件，对照显示初稿与改稿。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { INTERACTION_KINDS, normalizeInteraction } from "../lib/interaction.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("M4 修订事件：revision 进入白名单，只收 action 与布尔 changed", () => {
  assert.ok(INTERACTION_KINDS.includes("revision"));
  const undo = normalizeInteraction({ kind: "revision", action: "undo", slot: "reason", notebookId: "nb1", pageId: "p1", at: 1700000000000 });
  assert.equal(undo.action, "undo");
  assert.equal(undo.slot, "reason");
  const fin = normalizeInteraction({ kind: "revision", action: "final", changed: true });
  assert.equal(fin.changed, true);
  const ink = normalizeInteraction({ kind: "revision", action: "final" });
  assert.equal("changed" in ink, false, "只有图形后笔时不猜「改了没有」");
  assert.throws(() => normalizeInteraction({ kind: "revision", action: "final", changed: "yes" }), "changed 必须是布尔");
  const dropped = normalizeInteraction({ kind: "revision", action: "final", image: "data:image/png;base64,AAAA", quote: "x".repeat(99) });
  assert.equal("image" in dropped, false, "不存图像");
  assert.equal(dropped.quote.length, 40, "引用最多 40 字");
  assert.throws(() => normalizeInteraction({ kind: "rewrite" }), "不认识的事件类型仍被拒");
});

test("M4 鼠标路径：共笔课有「我来标意思」选路对话框，读义失败提示指向它", () => {
  const session = read("public/paper-session.js");
  assert.match(session, /function chooseMeaning\(\)/);
  assert.match(session, /act\('cpManual',L\('我来标意思','I’ll label it'\),chooseMeaning\)/);
  assert.match(session, /cpPick-'\+k/, "按路给出可点的选项（鼠标可选）");
  assert.match(session, /cpManualWrite/, "都不对时仍可自己写");
  assert.match(session, /origin:'manual',intent:k,quote:v/, "按图选路记为本人标义");
  assert.match(session, /点「我来标意思」选一个最接近的意思/, "本机识别失败时的提示指向鼠标路径");
  assert.doesNotMatch(session, /自己标意思/, "旧文案不再出现");
  const i18n = read("public/i18n.js");
  assert.ok(i18n.includes("turnWrite") && i18n.includes("turnDone"), "轮次条文案仍在");
});

test("M4 修订追踪：撤销/重做与收笔都记 revision，对照标明初稿与改稿", () => {
  const session = read("public/paper-session.js");
  assert.match(session, /ix\('revision',\{slot:item\?\.slot,action:redo\?'redo':'undo'\}\)/, "撤销/重做记 revision");
  assert.match(session, /ix\('revision',\{slot:'explain',action:'final',changed:norm\(p\.reading\?\.quote\)!==norm\(p\.words\.explain\)\}\)/, "打字后笔时记「改了没有」");
  assert.match(session, /ix\('revision',\{slot:'explain',action:'final'\}\)/, "只有图形后笔时不猜");
  assert.match(session, /L\('初稿','First draft'\)/, "对照对话框标明初稿");
  assert.match(session, /L\('改稿','Revised'\)/, "对照对话框标明改稿");
  assert.match(session, /engine\.taskText\(p,getLang\(\)\)/, "初稿与改稿之间仍显示当拍的取证任务");
  const log = read("public/interaction-log.js");
  assert.match(log, /"revision"/, "前端日志认识 revision");
  assert.match(log, /typeof data\.changed === "boolean"/, "前端日志保留布尔 changed");
});

test("M4 前端日志：revision 立即发送且只带白名单字段", async () => {
  const posts = [];
  globalThis.fetch = async (url, init) => { posts.push({ url, body: JSON.parse(init.body) }); return { ok: true }; };
  const mod = await import("../public/interaction-log.js?m4=" + Date.now());
  mod.logInteraction("revision", { notebookId: "nb1", pageId: "p1", slot: "reason", action: "undo", changed: true, image: "data:image/png;base64,AA", quote: "字".repeat(60) });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(posts.length, 1, "revision 属即时事件，不用等批处理");
  const ev = posts[0].body.events[0];
  assert.equal(posts[0].url, "/api/interaction");
  assert.equal(ev.kind, "revision");
  assert.equal(ev.action, "undo");
  assert.equal(ev.changed, true);
  assert.equal("image" in ev, false);
  assert.equal(ev.quote.length, 40);
});
