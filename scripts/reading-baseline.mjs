#!/usr/bin/env node
// M5 · 真实模型读义基线（需显式 --live，会花少量额度）：隔离临时数据目录 + 部署方预算环境变量，跑几条共笔课读义请求。
// 不读写真实 data/：只把 data/config.json 复制到临时目录（不打印、不写进报告），用完删除。
// 用法：node scripts/reading-baseline.mjs --live [--out reports/reading-baseline.json]
// 记录：每次的时延（ms）、返回 quote / intent / taskId、是否与预期一致；失败如实记 status / error。
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const live = args.includes("--live");
const outArg = args.indexOf("--out");
const OUT = outArg >= 0 ? path.resolve(ROOT, args[outArg + 1]) : path.join(ROOT, "reports", "reading-baseline.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer(); srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

const FIXTURES = [
  { subject: "history", text: "马上恢复", expect: "a" },
  { subject: "history", text: "将领仍掌权", expect: "b" },
  { subject: "chemistry", text: "油会浮上来，因为更轻", expect: "a" },
  { subject: "gravity", text: "绕行时没有引力才不落地", expect: "a" },
  { subject: "gravity", text: "引力还在，只是方向变了", expect: "b" },
];

if (!live) {
  console.log("未带 --live：只打印用法，不发起任何模型调用。\n用法：node scripts/reading-baseline.mjs --live [--out reports/reading-baseline.json]");
  process.exit(0);
}
const cfgFile = path.join(ROOT, "data", "config.json");
if (!fs.existsSync(cfgFile)) { console.error("没有 data/config.json：先配置一个可用的模型接口。"); process.exit(1); }

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-reading-baseline-"));
const vaultDir = path.join(dataDir, "vault");
fs.cpSync(path.join(ROOT, "vault", "concepts"), path.join(vaultDir, "concepts"), { recursive: true });
fs.cpSync(path.join(ROOT, "vault", "_meta"), path.join(vaultDir, "_meta"), { recursive: true });
fs.copyFileSync(cfgFile, path.join(dataDir, "config.json"));
const port = await freePort(), base = `http://127.0.0.1:${port}`;
const env = { ...process.env, PORT: String(port), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir, DYNA_LESSON_BATCH: "baseline-" + Date.now(), DYNA_LESSON_COST: "1", DYNA_LESSON_DAY: "100", DYNA_LESSON_TOTAL: "100" };
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "MINIMAX_API_KEY", "DEEPSEEK_API_KEY", "DYNA_API_KEY"]) delete env[k];
const child = spawn(process.execPath, ["server.mjs"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
const stop = async () => {
  try { child.kill(); } catch {}
  await sleep(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  for (let i = 0; i < 6; i++) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} if (!fs.existsSync(dataDir)) break; await sleep(300); }
};
const api = async (p, opts = {}) => {
  const r = await fetch(base + p, { headers: { "Content-Type": "application/json" }, ...opts, body: opts.body && JSON.stringify(opts.body) });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, data: d };
};

const results = [];
let summary = null;
try {
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1000) })).ok; } catch {} if (!up) await sleep(200); }
  if (!up) throw new Error("临时服务没有就绪：" + log.slice(0, 300));
  const caps = (await api("/api/lesson-capabilities")).data;
  if (!caps.online) throw new Error("在线读义未启用（检查 config.json 是否有凭据、预算环境变量是否生效）");
  for (const [i, fx] of FIXTURES.entries()) {
    const created = await api("/api/notebooks", { method: "POST", body: { lang: "zh", purpose: "读义基线 " + (i + 1), lessonSpec: { subject: fx.subject, scriptVersion: "r3", createId: "base-" + i } } });
    if (created.status !== 200) { results.push({ ...fx, error: "建本 " + created.status }); continue; }
    const book = created.data;
    const at = fx.subject === "gravity" ? 1 : 0;   // 物理 P1 是发射门控拍，读义基线用参照页 P2
    const pages = structuredClone(book.pages);
    const p = pages[at];
    p.step = "reason";
    p.items.push({ id: "m1", t: "stroke", who: "user", kind: "ink", created: 1, w: 5, slot: "reason", pts: [[100, 100, 0.5], [160, 100, 0.5]] });
    p.words.reason = fx.text;
    const saved = await api("/api/notebooks/" + book.id, { method: "PUT", body: { sessionId: book.dialogueLesson.sessionId, expectedRev: book.rev, rev: book.rev + 1, saveId: "s" + i, pages, pageIndex: at } });
    if (saved.status !== 200) { results.push({ ...fx, error: "保存 " + saved.status }); continue; }
    const body = { v: 1, kind: "text", text: fx.text, consent: true, lang: "zh", turnId: "t" + i, notebookId: book.id, rev: saved.data.rev, pageId: p.id, sessionId: book.dialogueLesson.sessionId, refs: [p.items[0].id] };
    let r, ms, tries = 0;
    for (;;) {
      const t0 = Date.now();
      r = await api("/api/ai/lesson-turn", { method: "POST", body: { ...body, turnId: "t" + i + "r" + tries } });
      ms = Date.now() - t0; tries++;
      if (r.status !== 503 || tries >= 3) break;
      await sleep(15000);   // 免费档会限速：503 时等一会儿重试，最多三次
    }
    const cand = r.data?.candidate;
    results.push({ ...fx, ms, tries, status: r.status, candidate: cand ? { quote: cand.quote, intent: cand.intent, taskId: cand.taskId, origin: cand.origin } : null, ok: Boolean(cand && cand.intent === fx.expect), error: r.status === 200 ? undefined : JSON.stringify(r.data).slice(0, 160) });
    if (i < FIXTURES.length - 1) await sleep(8000);   // 慢一点，避开免费档速率限制
    console.log(`${i + 1}/${FIXTURES.length} ${fx.subject} "${fx.text}" -> ${r.status} ${ms}ms ${cand ? cand.intent + " (" + cand.taskId + ")" : "no candidate"}${cand && cand.intent === fx.expect ? " ✓" : " ✗"}`);
  }
  const done = results.filter((r) => r.status === 200);
  const okCount = done.filter((r) => r.ok).length;
  const msList = done.map((r) => r.ms).sort((a, b) => a - b);
  summary = { total: results.length, responded: done.length, matched: okCount, p50ms: msList[Math.floor((msList.length - 1) * 0.5)] ?? null, maxMs: msList.at(-1) ?? null };
  console.log("摘要", JSON.stringify(summary));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), model: "configured-provider", summary, results }, null, 2));
  console.log("已写入", path.relative(ROOT, OUT));
} catch (e) {
  console.error("基线失败：", e.message);
  process.exitCode = 1;
} finally {
  await stop();
}
