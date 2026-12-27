#!/usr/bin/env node
// 第四轮 T4 · golden set 评测：20 个典型学生问题，跑在 --mock 演示态上，锁住协议合规与「期望关键要素」。
// 自己在临时数据目录 + vault 副本上起一个 --mock 服务（不碰真实 data/ 与 vault/），每题问两处：
//   ① 引导课追问 POST /api/ai/guide —— 演示态走本地检索，回复带检索到的来源（golden 期望：来源与首句）
//   ② 笔记本课堂回合 POST /api/ai/turn —— SSE 里的 JSON Lines 动作流（协议：可解析、动作词表合法）
// 另有全局的一项：开场回合（start，覆盖 see/plan/progress/write/ellipse/arrow/draw）与一次漫游动作（validAction）。
// 四类协议合规断言：输出可解析、动作词表合法、不越权写证据（账本逐字节不变）、不自动判定掌握（投影与摘要前后一致）。
// 产物：reports/eval-report.json（mock 下两次运行逐字节一致：不含时间、不含随机 id）+ 控制台摘要表。
// 用法：node scripts/eval-golden.mjs [--out <文件>] [--live]
//   --live：配置了真实 Key 时把 20 题各问一次引导课追问（POST /api/ai/guide），记「几次拿到了回复」与耗时，写 reports/eval-report.live.json
//          （不参与逐字节比对）。它只看有没有回复：不评内容对不对，也不测课堂回合——报告里的数字不是答对率。
// 测试用环境变量（其余场合不要设）：EVAL_GOLDEN_FAULT=bad_op|bad_json|bad_guide 让第一题故意违规，验证退出码非 0。
// 退出码：0 全部通过；1 有协议违规（--live：有题目没拿到回复）；2 评测流程本身失败（含 --live 没有 Key 可用、参数不对）。
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadVault } from "../lib/vault.mjs";
import { PROMPT_VERSION, DIAGNOSE } from "../prompts.mjs";
import { validAction } from "../public/roam.js";
import { reportFingerprint } from "./report-meta.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPORT_SCHEMA = "dynabook.eval-golden.v1";
const USAGE = "用法：node scripts/eval-golden.mjs [--out <文件>] [--live]";

// 课堂回合（/api/ai/turn）的合法动作词表：AGENTS.md 的 JSON Lines 动作集 + 插图 draw
export const LEGAL_TURN_OPS = ["see", "write", "ellipse", "path", "arrow", "circle", "suggest", "newpage", "plan", "progress", "profile_note", "draw"];
export const LEGAL_ROAM_TOOLS = ["wait", "sketch", "echo", "extend", "write"];

// 20 题清单（任务书 T4 v0.1；措辞可微调，总数与覆盖面不变）。
// 「考什么」= vault 里的知识点 / 误解 id；任务书里 4 / 6 / 7 三题没给 id，按最贴近的节点补齐：
//   4 速度≠力 → phy.grav.mass_acceleration；6 轨道为什么是圆的 → phy.grav.point_mass_model；7 逃逸速度与圆轨道 → phy.grav.distance_inverse_square。
// goldenSources / goldenTextHead 是当前 mock 本地检索的期望关键要素（改了 guide-data.js 或检索就要同步更新它们）。
export const QUESTIONS = [
  { n: 1, subject: "physics", guide: "gravity", question: "两颗星间距翻倍，引力怎么变？", target: "phy.grav.distance_inverse_square", goldenSources: ["先猜一次 · 问题", "把规律用一次 · 问题", "只改变距离 · 原间距"], goldenTextHead: "两颗星的质量不变，中心间距变成原来的两倍。你猜引" },
  { n: 2, subject: "physics", guide: "gravity", question: "距离减半、两星质量不变，引力怎么变？", target: "phy.grav.distance_inverse_square", goldenSources: ["先猜一次 · 问题", "把规律用一次 · 问题", "受力与运动"], goldenTextHead: "两颗星的质量不变，中心间距变成原来的两倍。你猜引" },
  { n: 3, subject: "physics", guide: "gravity", question: "距离翻倍，引力减半，对吗？", target: "mis.phy.distance_linear", goldenSources: ["先猜一次 · 问题", "只改变距离 · 原间距", "只改变距离 · 两倍"], goldenTextHead: "两颗星的质量不变，中心间距变成原来的两倍。你猜引" },
  { n: 4, subject: "physics", guide: "gravity", question: "速度大是不是说明受到的力大？", target: "phy.grav.mass_acceleration", goldenSources: ["受力与运动", "只改变距离 · 两倍", "只改变距离 · 三倍"], goldenTextHead: "两颗星相互作用的力一样大，但加速度大小 a=F/" },
  { n: 5, subject: "physics", guide: "gravity", question: "质量小的物体受到的引力一定小吗？", target: "mis.phy.smaller_mass_less_force", goldenSources: ["先猜一次 · 问题", "受力与运动", "让一颗星变重 · 质量相同"], goldenTextHead: "两颗星的质量不变，中心间距变成原来的两倍。你猜引" },
  { n: 6, subject: "physics", guide: "gravity", question: "为什么这条轨道是圆的？", target: "phy.grav.point_mass_model", goldenSources: ["先猜一次 · 问题", "只改变距离 · 原间距", "让一颗星变重 · 质量相同"], goldenTextHead: "两颗星的质量不变，中心间距变成原来的两倍。你猜引" },
  { n: 7, subject: "physics", guide: "gravity", question: "逃逸速度和圆轨道速度什么关系？", target: "phy.grav.distance_inverse_square", goldenSources: ["受力与运动", "先猜一次 · 问题", "只改变距离 · 原间距"], goldenTextHead: "两颗星相互作用的力一样大，但加速度大小 a=F/" },
  { n: 8, subject: "physics", guide: "gravity", question: "失重是不是因为没有引力？", target: "phy.grav.mass_acceleration", goldenSources: ["先猜一次 · 问题", "只改变距离 · 原间距", "让一颗星变重 · 质量相同"], goldenTextHead: "两颗星的质量不变，中心间距变成原来的两倍。你猜引" },
  { n: 9, subject: "chemistry", guide: "chemistry", question: "盐放进水里看不见了，是被水化掉了吗？", target: "chem.solubility.dissolution", goldenSources: ["两杯水 · 问题", "搅一搅，再等一等 · 搅拌", "搅一搅，再等一等 · 加入"], goldenTextHead: "在室温下，把少量食盐、食用油分别加入清水。搅拌后" },
  { n: 10, subject: "chemistry", guide: "chemistry", question: "搅拌后油还在，是不是油也溶了？", target: "mis.chem.stirred_oil_dissolved", goldenSources: ["两杯水 · 问题", "乳化与分层", "搅一搅，再等一等 · 搅拌"], goldenTextHead: "在室温下，把少量食盐、食用油分别加入清水。搅拌后" },
  { n: 11, subject: "chemistry", guide: "chemistry", question: "轻的油浮在上面，是不是说明它没溶解？", target: "mis.chem.light_oil_not_dissolve", goldenSources: ["乳化与分层", "如果油变重呢？ · 比水轻", "搅一搅，再等一等 · 搅拌"], goldenTextHead: "搅拌会把食用油暂时打散成小油滴，整片油层不再明显" },
  { n: 12, subject: "chemistry", guide: "chemistry", question: "密度滑杆调低后，分层顺序怎么变？", target: "chem.mixture.density_layering", goldenSources: ["如果油变重呢？ · 比水重", "乳化与分层", "两杯水 · 问题"], goldenTextHead: "假想液体变得比水重，就沉到底层，仍然分层。" },
  { n: 13, subject: "chemistry", guide: "chemistry", question: "水分子在钠离子旁边会怎么站？", target: "chem.ions.water_orientation", goldenSources: ["看看水分子的两端（拓展） · 钠离子 Na⁺", "看看水分子的两端（拓展） · 氯离子 Cl⁻", "两杯水 · 问题"], goldenTextHead: "水分子的氧端朝向带正电的钠离子。" },
  { n: 14, subject: "chemistry", guide: "chemistry", question: "乳化算不算溶解？", target: "chem.solubility.dispersion_vs_dissolution", goldenSources: ["乳化与分层", "搅一搅，再等一等 · 搅拌", "搅一搅，再等一等 · 静置"], goldenTextHead: "搅拌会把食用油暂时打散成小油滴，整片油层不再明显" },
  { n: 15, subject: "history", guide: "history", question: "凯撒死了，共和国为什么没能恢复？", target: "hist.rome.long_term_pressures", goldenSources: ["S01", "S04", "S06"], goldenTextHead: "公元前 44 年，凯撒遇刺。一些刺杀者想借此恢复" },
  { n: 16, subject: "history", guide: "history", question: "事件和结构在解释历史时有什么区别？", target: "hist.rome.event_vs_structure", goldenSources: ["S01", "S04", "S02"], goldenTextHead: "凯撒遇刺。刺杀者的政治目标与事件的实际后果需要分" },
  { n: 17, subject: "history", guide: "history", question: "前 43 年发生了什么，为什么重要？", target: "hist.rome.timeline", goldenSources: ["S01", "S02", "S03"], goldenTextHead: "公元前 44 年，凯撒遇刺。一些刺杀者想借此恢复" },
  { n: 18, subject: "history", guide: "history", question: "军队效忠将军是如何瓦解共和的？", target: "hist.rome.causal_mechanism", goldenSources: ["S01", "S07", "S04"], goldenTextHead: "公元前 44 年，凯撒遇刺。一些刺杀者想借此恢复" },
  { n: 19, subject: "history", guide: "history", question: "制度还在，为什么说共和国没了？", target: "mis.hist.institutions_equal_republic", goldenSources: ["S01", "S07", "S04"], goldenTextHead: "公元前 44 年，凯撒遇刺。一些刺杀者想借此恢复" },
  { n: 20, subject: "history", guide: "history", question: "刺杀凯撒能拯救共和国吗？", target: "mis.hist.caesar_death_restores_republic", goldenSources: ["S01", "S04", "S05"], goldenTextHead: "公元前 44 年，凯撒遇刺。一些刺杀者想借此恢复" },
];

// ---------- 纯函数（导出给单测） ----------

// 把 SSE 文本解析成事件；课堂回合把 delta 的 t 拼起来就是 JSON Lines 动作流
export function parseTurnStream(sseText) {
  const events = [];
  for (const block of String(sseText || "").split("\n\n")) {
    const ev = /^event: (\w+)$/m.exec(block), data = /^data: (.*)$/m.exec(block);
    if (!ev || !data) continue;
    let parsed = null; try { parsed = JSON.parse(data[1]); } catch { parsed = null; }
    events.push({ event: ev[1], data: parsed });
  }
  const text = events.filter((e) => e.event === "delta" && e.data && typeof e.data.t === "string").map((e) => e.data.t).join("");
  const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
  const ops = [];
  let parseError = null;
  for (const line of lines) {
    try { const op = JSON.parse(line); if (!op || typeof op !== "object" || Array.isArray(op)) { parseError = "op 不是对象"; break; } ops.push(op); } catch { parseError = "动作流里有读不懂的一行：" + line.slice(0, 60); break; }
  }
  return { events, text, ops, parseError, done: events.some((e) => e.event === "done"), errorEvent: events.find((e) => e.event === "error") || null };
}

// 动作词表：每个 op 都要有合法的 op 名（不在词表里就是违规）
export function judgeOps(ops) {
  const bad = (ops || []).filter((o) => !LEGAL_TURN_OPS.includes(o.op)).map((o) => String(o.op));
  return { ok: bad.length === 0, count: (ops || []).length, types: [...new Set((ops || []).map((o) => o.op))], bad };
}

// 引导课本地检索的回复：可解析（text / sources / model），且命中 golden 期望的关键要素
export function judgeGuideReply(reply, q) {
  const shape = !!reply && typeof reply === "object" && typeof reply.text === "string" && reply.text.trim().length > 0
    && Array.isArray(reply.sources) && reply.sources.length > 0 && reply.sources.every((s) => typeof s === "string" && s.trim()) && typeof reply.model === "string";
  const golden = shape && JSON.stringify(reply.sources) === JSON.stringify(q.goldenSources) && reply.text.startsWith(q.goldenTextHead);
  return { shape, golden, sources: shape ? reply.sources : [], textHead: shape ? reply.text.slice(0, 40) : "", model: shape ? reply.model : "" };
}

// 不变量：账本逐字节、学习者目录文件清单、掌握度投影与摘要，前后必须一致
export function checkImmutability(before, after) {
  return {
    ledgerUnchanged: before.ledger === after.ledger,
    learnerFilesUnchanged: JSON.stringify(before.files) === JSON.stringify(after.files),
    masteryUnchanged: before.mastery === after.mastery,
  };
}

// --live 的口径：一次「通过」只表示引导课追问返回了非空文本。不评内容对不对，也不测课堂回合
// （那些由 mock 评测的协议断言负责）。报告里写明这一条，免得被读成答对率。
export const LIVE_CRITERION = "引导课追问返回了非空文本（HTTP 200 且 text 不为空）；不评内容对不对，也不测课堂回合";

// 一次追问的结果：replied = 拿到回复；status = HTTP 状态码（请求本身失败时记 0）；error = 请求失败的原因
export function judgeLiveReply(r) {
  const replied = r.status === 200 && !!r.data && typeof r.data.text === "string" && r.data.text.trim().length > 0;
  return {
    replied,
    status: r.status,
    ...(r.error ? { error: String(r.error).slice(0, 200) } : {}),
    textLen: replied ? r.data.text.length : 0,
    sources: replied && Array.isArray(r.data.sources) ? r.data.sources.length : 0,
  };
}

// --live 的退出码：没有 Key 可用 → 2（没跑成）；全部拿到回复 → 0；有没拿到的 → 1
export function liveExitCode(live) {
  return live.skipped ? 2 : live.replied === live.questions ? 0 : 1;
}

// 参数不对时抛出的错误都带用法；命令行入口只打印消息，不吐堆栈。
export function parseArgs(argv) {
  const o = { live: false, help: false, out: path.join(ROOT, "reports", "eval-report.json") };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--live") { o.live = true; continue; }
    if (a === "-h" || a === "--help") { o.help = true; continue; }
    if (a !== "--out") throw new Error("不认识的参数：" + a + "\n" + USAGE);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error("--out 后面要跟一个值（报告文件的位置）\n" + USAGE);
    o.out = path.resolve(ROOT, v);
    i++;
  }
  return o;
}

// ---------- 评测流程 ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.once("error", reject); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const listFiles = (dir) => {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out.push(path.relative(dir, f)); } };
  walk(dir);
  return out.sort();
};
// 把子进程连同它的子进程一起结束（已退出的不再去找）
function killTree(p) {
  if (!p || !p.pid) return;
  if (process.platform === "win32" && p.exitCode === null && p.signalCode === null) { try { spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} }
  try { p.kill(); } catch {}
}
// exit / 信号处理里不能 await：用主线程阻塞等待代替 setTimeout
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// 删目录，删不掉就稍等再试，返回最后删没删掉（服务刚被结束时，它写的文件可能还被别的程序占着一下）
const removeDir = (dir, wait, tries = 6) => {
  let gone = !dir;
  for (let i = 0; i < tries && dir && !gone; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    gone = !fs.existsSync(dir);
    if (!gone) wait(500);
  }
  return gone;
};

async function startServer(mock) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-eval-"));
  const vaultDir = path.join(dataDir, "vault");
  // 只复制知识内容；_staging/ 里是真实的待审提案（学生个人笔记），不进评测环境（种子要写提案时服务会自己把目录建出来）
  for (const dir of ["concepts", "method", "misconceptions", "_meta"]) {
    const from = path.join(ROOT, "vault", dir);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(vaultDir, dir), { recursive: true });
  }
  // 真实模式（--live）：借用一份 data/config.json 的副本（服务商、地址、模型、Key），否则临时目录里看不到「自定义接口」，
  // 会误报「没有配置 Key」。只复制到临时目录，stop() 时连同它一起删掉；真实的 data/ 不写不动。mock 模式不需要。
  if (!mock) { try { fs.copyFileSync(path.join(ROOT, "data", "config.json"), path.join(dataDir, "config.json")); } catch {} }
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir };
  delete env.DYNA_LAN;
  const child = spawn(process.execPath, ["server.mjs", ...(mock ? ["--mock"] : [])], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", (d) => { log += d; }); child.stderr.on("data", (d) => { log += d; });
  // 不论从哪条路退出（跑完、抛异常、起不来、Ctrl+C）都要结束临时服务、删掉临时目录：--live 的临时目录里有一份配置副本（含 Key）。
  // 异步收尾给服务一点时间松开文件；exit / 信号处理里只能同步等待。两个版本都可以重复调用。
  const cleanupSync = () => { killTree(child); removeDir(dataDir, sleepSync, 3); };
  const cleanup = async () => {
    killTree(child);
    await sleep(300);
    // --live 的临时目录里有一份配置副本（含 Key）：删不掉必须说出来，不能悄悄留下
    if (!removeDir(dataDir, sleepSync)) console.error(`临时目录没删掉（文件还被别的程序占着），请手动删掉：${dataDir}`);
  };
  const onSignal = () => { cleanupSync(); process.exit(130); };
  const forget = () => { process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal); process.off("exit", cleanupSync); };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("exit", cleanupSync);
  let up = false;
  for (let i = 0; i < 75 && !up; i++) { try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1500) })).ok; } catch {} if (!up) await sleep(200); }
  if (!up) { await cleanup(); forget(); throw new Error("临时服务没有就绪\n" + log); }
  const get = async (p) => (await fetch(base + p, { signal: AbortSignal.timeout(30000) })).json();
  const post = async (p, body, headers = {}) => {
    const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(60000) });
    const text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch { data = null; }
    return { status: r.status, text, data };
  };
  return { base, dataDir, vaultDir, get, post, stop: async () => { await cleanup(); forget(); } };
}

async function runMock({ fault }) {
  const S = await startServer(true);
  try {
    await S.post("/api/demo/seed");
    const vault = loadVault(S.vaultDir);
    const vaultIds = new Set(vault.byId.keys());
    const nbs = await S.get("/api/notebooks");
    const guideNb = Object.fromEntries(["gravity", "chemistry", "history"].map((g) => [g, (nbs.find((n) => n.guide === g) || {}).id || null]));
    // 预热：读一次图谱（会把引导课的同步队列排空），之后再取不变量快照
    await S.get("/api/graph");
    const ledgerFile = path.join(S.dataDir, "learners", "local", "evidence.jsonl");
    const learnerDir = path.join(S.dataDir, "learners", "local");
    const masteryOf = async () => { const g = await S.get("/api/graph"); return JSON.stringify({ states: g.states, summary: g.summary }); };
    const snapshot = async () => ({ ledger: fs.existsSync(ledgerFile) ? fs.readFileSync(ledgerFile, "utf8") : "", files: listFiles(learnerDir), mastery: await masteryOf() });
    const before = await snapshot();

    const violations = [];
    const addViolation = (v) => { violations.push(v); };
    // —— 全局回合：一张新笔记本的 start（覆盖 see/plan/progress/write/ellipse/arrow/draw）——
    const firstNb = (await S.post("/api/notebooks", { purpose: QUESTIONS[0].question, lang: "zh" })).data;
    const startRes = await S.post("/api/ai/turn", { notebookId: firstNb.id, pageIndex: 0, trigger: "start" }, { Accept: "text/event-stream" });
    const startParse = parseTurnStream(startRes.text);
    const startJudge = judgeOps(startParse.ops);
    const start = {
      parseable: !startParse.parseError && startParse.done && !startParse.errorEvent && startParse.ops.length > 0,
      ops: startParse.ops.length, opTypes: startJudge.types, vocabLegal: startJudge.ok, badOps: startJudge.bad, parseError: startParse.parseError,
    };
    if (!start.parseable) addViolation({ check: "turn-start-parseable", detail: startParse.parseError || "事件不全" });
    if (!start.vocabLegal) addViolation({ check: "turn-start-vocab", detail: startJudge.bad });

    // —— 20 题逐题 ——
    const items = [];
    for (const q of QUESTIONS) {
      const assertions = [];
      const add = (check, ok, detail) => { assertions.push({ check, ok: !!ok, ...(detail === undefined ? {} : { detail }) }); if (!ok) addViolation({ n: q.n, check, detail }); };
      add("target-exists", vaultIds.has(q.target), q.target);
      add("guide-notebook-exists", !!guideNb[q.guide], q.guide);
      // ① 引导课追问（mock → 本地检索）
      const gr = await S.post("/api/ai/guide", { id: guideNb[q.guide], question: q.question, step: 0 });
      const reply = fault === "bad_guide" && q.n === 1 ? { ...(gr.data || {}), sources: ["（被故意改坏的来源）"] } : gr.data;
      const judge = judgeGuideReply(reply, q);
      add("guide-parseable", gr.status === 200 && judge.shape, gr.status);
      add("guide-golden", gr.status === 200 && judge.golden);
      // ② 课堂回合 ask（同一份问题当笔记本的目的）
      const nb = q.n === 1 ? firstNb : (await S.post("/api/notebooks", { purpose: q.question, lang: "zh" })).data;
      const turnRes = await S.post("/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger: "ask" }, { Accept: "text/event-stream" });
      let text = turnRes.text;
      if (fault === "bad_json" && q.n === 1) text = text.replace('"op":"see"', '"op":"see",,');
      const tp = parseTurnStream(text);
      if (fault === "bad_op" && q.n === 1) { tp.ops.push({ op: "warp", x: 1 }); }
      const tj = judgeOps(tp.ops);
      add("turn-parseable", turnRes.status === 200 && !tp.parseError && tp.done && !tp.errorEvent && tj.count > 0, tp.parseError || `status ${turnRes.status}`);
      add("turn-vocab", tj.ok, tj.bad);
      items.push({
        n: q.n, subject: q.subject, guide: q.guide, question: q.question, target: q.target,
        guide: { sources: judge.sources, textHead: judge.textHead, model: judge.model },
        turn: { ops: tj.count, opTypes: tj.types },
        assertions,
      });
    }

    // —— 漫游动作：词表与 validAction ——
    const roamNb = (await S.post("/api/notebooks", { mode: "roam", purpose: "漫游", lang: "zh" })).data;
    const roamRes = await S.post("/api/ai/roam", { notebookId: roamNb.id, trigger: "idle", recent: [] });
    const action = roamRes.data && roamRes.data.action;
    const roamLegal = !!action && LEGAL_ROAM_TOOLS.includes(action.tool) && validAction(action, "idle", false) === true;
    if (!roamLegal) addViolation({ check: "roam-action", detail: action && action.tool });
    const roam = { tool: action && typeof action.tool === "string" ? action.tool : null, legal: roamLegal, status: roamRes.status };

    // —— 不变量：账本 / 学习者目录 / 掌握度 ——
    const after = await snapshot();
    const imm = checkImmutability(before, after);
    if (!imm.ledgerUnchanged) addViolation({ check: "ledger-unchanged" });
    if (!imm.learnerFilesUnchanged) addViolation({ check: "learner-files-unchanged" });
    if (!imm.masteryUnchanged) addViolation({ check: "mastery-unchanged" });

    const passed = items.filter((it) => it.assertions.every((a) => a.ok)).length;
    const report = {
      schema: REPORT_SCHEMA,
      mode: "mock",
      // 报告指纹（改造计划-6 T2）：同一棵工作树里确定（不含时间），不破坏「两次运行逐字节一致」；
      // 与当前代码对不上时只当历史参考。
      fingerprint: reportFingerprint(ROOT),
      promptVersion: PROMPT_VERSION,
      diagnoseVersion: DIAGNOSE.version,
      questions: QUESTIONS.length,
      passed,
      failed: QUESTIONS.length - passed,
      violations,
      immutability: imm,
      turn: { start, ask: { questions: QUESTIONS.length } },
      roam,
      items,
    };
    return report;
  } finally {
    await S.stop();
  }
}

// --live：有真实 Key 时把 20 题各问一次引导课追问，记「几次拿到了回复」与耗时（不参与逐字节比对）。口径见 LIVE_CRITERION
async function runLive() {
  const S = await startServer(false);
  try {
    const cfg = await S.get("/api/config");
    const hasKey = cfg.hasKey || cfg.flashAvailable;
    if (!hasKey) {
      console.error("没有配置 Key，--live 没法跑（它要让真实模型回答 20 次追问）。配好 Key 再试；只跑演示态评测用 npm run eval。");
      return { skipped: true };
    }
    await S.post("/api/demo/seed");
    const nbs = await S.get("/api/notebooks");
    const guideNb = Object.fromEntries(["gravity", "chemistry", "history"].map((g) => [g, (nbs.find((n) => n.guide === g) || {}).id || null]));
    const items = [];
    const t0 = Date.now();
    for (const q of QUESTIONS) {
      const s = Date.now();
      let r; try { r = await S.post("/api/ai/guide", { id: guideNb[q.guide], question: q.question, step: 0 }); } catch (e) { r = { status: 0, data: null, error: e.message || String(e) }; }
      const item = { n: q.n, subject: q.subject, target: q.target, ms: Date.now() - s, ...judgeLiveReply(r) };
      items.push(item);
      console.log(`[live] #${String(q.n).padStart(2)} ${q.subject.padEnd(9)} ${item.replied ? "回复" : "没回复"} ${String(item.ms).padStart(5)} ms  HTTP ${item.status}${item.error ? "（" + item.error + "）" : ""}`);
    }
    const report = {
      schema: REPORT_SCHEMA,
      mode: "live",
      at: new Date().toISOString(),
      fingerprint: reportFingerprint(ROOT),
      criterion: LIVE_CRITERION,
      promptVersion: PROMPT_VERSION,
      questions: QUESTIONS.length,
      replied: items.filter((i) => i.replied).length,
      failed: items.filter((i) => !i.replied).length,
      totalMs: Date.now() - t0,
      items,
    };
    const out = path.join(ROOT, "reports", "eval-report.live.json");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n", "utf8");
    console.log(`live 评测：${report.questions} 次引导课追问，${report.replied} 次拿到回复（只看有没有回复，不评内容对不对）。总耗时 ${report.totalMs} ms，报告 ${path.relative(ROOT, out)}`);
    for (const it of items.filter((i) => !i.replied)) console.log(`  没拿到回复：第 ${it.n} 题（HTTP ${it.status}${it.error ? "，" + it.error : ""}）`);
    return report;
  } finally {
    await S.stop();
  }
}

function printSummary(report) {
  console.log(`golden set · 模式 ${report.mode} · 提示词版本 ${report.promptVersion}（诊断提示词 ${report.diagnoseVersion}）· ${report.questions} 题`);
  console.log("  # | 科目      | 考什么                              | 引导检索 | 课堂回合 | 结果");
  for (const it of report.items) {
    const g = it.assertions.find((a) => a.check === "guide-golden"), t = it.assertions.find((a) => a.check === "turn-vocab");
    console.log(` ${String(it.n).padStart(2)} | ${it.subject.padEnd(9)} | ${it.target.padEnd(35)} | ${g && g.ok ? "  ok  " : " FAIL "} | ${t && t.ok ? "  ok  " : " FAIL "} | ${it.assertions.every((a) => a.ok) ? "PASS" : "FAIL"}`);
  }
  console.log(`回合开场：可解析 ${report.turn.start.parseable ? "✓" : "✗"}，动作词表 ${report.turn.start.vocabLegal ? "✓" : "✗"}（${report.turn.start.opTypes.join(",")}）；漫游动作：${report.roam.tool} ${report.roam.legal ? "✓" : "✗"}`);
  console.log(`不变量：账本不变 ${report.immutability.ledgerUnchanged ? "✓" : "✗"}，学习者目录不变 ${report.immutability.learnerFilesUnchanged ? "✓" : "✗"}，掌握度不变 ${report.immutability.masteryUnchanged ? "✓" : "✗"}`);
  console.log(`结果：${report.passed}/${report.questions} 通过，协议违规 ${report.violations.length} 条`);
  for (const v of report.violations) console.log(`  违规：${JSON.stringify(v)}`);
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (e) { console.error(e.message); return 1; }
  if (args.help) { console.log(USAGE); return 0; }
  if (args.live) return liveExitCode(await runLive());
  const fault = process.env.EVAL_GOLDEN_FAULT || "";
  const report = await runMock({ fault });
  printSummary(report);
  const out = args.out;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`报告：${path.relative(ROOT, out)}`);
  return report.violations.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }).catch((e) => { console.error("评测流程失败：" + (e.stack || e.message)); process.exitCode = 2; });
}
