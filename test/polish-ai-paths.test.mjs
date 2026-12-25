// 打磨轮 · routes/ai.mjs + lib/ai-client.mjs 的回归测试：
//   server-05  自定义接口只提供 Anthropic 协议（根地址以 /anthropic 结尾）时，自由实验室 / 自由探索改走同一地址的 Anthropic 协议；
//   server-07  反思、插画显式超时 + 不重试；反思不随连接断开取消；
//   server-17  课堂整轮没有文字时如实报错；
//   learn-12   学习地图进课堂上下文（没有状态时与改动前逐字节一致）；
//   learn-13a  合上空笔记本不调反思、档案不变；
//   T9         引导课 / 课堂回合 / 插画回给界面的文字跟笔记本语言。
// 真起服务的用例：临时数据目录 + vault 副本 + 随机端口 + 本机假模型（两种协议都接，剧本可切），不联网，不碰 5178 与真实的 data/、vault/。
// 进程内的用例：导入 lib/ 之前先把数据目录指到临时目录（lib/config.mjs 在导入时读环境变量）。
import assert from "node:assert/strict";
import test, { describe, before, after } from "node:test";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const load = (p) => import(pathToFileURL(path.join(ROOT, p)).href);
const rm = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} };
// vault 用临时副本（与既有测试同一写法）：只复制官方卡片，不碰真实 vault 的运行时文件
function copyVault() {
  const d = tmp("dynabook-paths-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}

const PROBE = { dataDir: tmp("dynabook-paths-probe-"), vaultDir: copyVault() };
process.env.DYNA_DATA_DIR = PROBE.dataDir; process.env.DYNA_VAULT_DIR = PROBE.vaultDir;
delete process.env.DEEPSEEK_API_KEY; delete process.env.DYNA_API_KEY;

const { ERR, SYSTEM, REFLECT, ILLUSTRATOR } = await load("prompts.mjs");
const { studioPrompt, parseScene } = await load("studio.mjs");
const { discoverPrompt, synthesisPrompt, auditPrompt } = await load("discovery.mjs");
const { buildTurnContext, readLearningMap } = await load("lib/ai-client.mjs");
const { appendEvidence, readProjected } = await load("lib/evidence.mjs");
const { deriveMastery } = await load("lib/mastery.mjs");
const { loadVault } = await load("lib/vault.mjs");

// ---------- 假模型 ----------
const SCENE_CODE = "ctx.line(50,50,950,50);\nctx.dot(500,300);";
const SCENE = JSON.stringify({ title: "自由落体", caption: "松手，看它越落越快。", action: "build" }) + "\n" + SCENE_CODE;
const SCRIPT = {
  scene: SCENE,
  turn: '{"op":"see","text":"开场"}\n{"op":"write","text":"你好","x":100,"y":100,"w":400,"size":34}\n',
  draw: '{"op":"frame","w":400,"h":300}\n{"op":"path","d":"M10 10 L90 90"}\n',
  reflect: JSON.stringify({ profile: "新档案：对落体好奇，能用自己的话说出「越落越快」。", changes: ["合上《测试笔记本》：能说出越落越快。"] }),
  synthesis: JSON.stringify({ text: "影子随着太阳位置改变。" }),
  audit: JSON.stringify({ issue: "" }),
};
function inspect(seen) {
  const b = seen.body || {};
  // 系统提示词：Anthropic 协议在 system（字符串或块数组），对话协议在 messages[0].content
  const system = Array.isArray(b.system) ? b.system.map((x) => x.text).join("") : b.system ?? (seen.isMessages ? undefined : b.messages?.[0]?.content);
  const user = seen.isMessages ? b.messages?.[0]?.content : b.messages?.[1]?.content;
  const firstText = typeof user === "string" ? user : (user || []).find((x) => x.type === "text")?.text || "";
  let context = null; try { context = JSON.parse(firstText); } catch {}
  const kind = system === ILLUSTRATOR ? "draw" : [REFLECT.zh, REFLECT.en].includes(system) ? "reflect"
    : system === synthesisPrompt ? "synthesis" : system === auditPrompt ? "audit"
      : [SYSTEM.zh, SYSTEM.en].includes(system) ? "turn" : [studioPrompt, discoverPrompt].includes(system) ? "scene" : "other";
  return { kind, system, user, firstText, context, isMessages: seen.isMessages, stream: b.stream === true };
}
async function respond(res, info, mode) {
  if (res.destroyed) return;
  // blank-profile 剧本：反思回一个「空白」档案（只有空格和换行），改动说明照常给
  const text = mode === "empty" ? "" : mode === "blank-profile" && info.kind === "reflect" ? JSON.stringify({ profile: ["  ", " ", ""].join(String.fromCharCode(10)), changes: ["合上《测试笔记本》：这次说得清楚。"] }) : SCRIPT[info.kind] || '{"text":"ok"}';
  const cut = mode === "cut";
  if (!info.stream) {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(info.isMessages
      ? { id: "msg_fake", type: "message", role: "assistant", model: "fake-model", content: text ? [{ type: "text", text }] : [], stop_reason: cut ? "max_tokens" : "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } }
      : { id: "cmpl_fake", object: "chat.completion", model: "fake-model", choices: [{ index: 0, finish_reason: cut ? "length" : "stop", message: { role: "assistant", content: text } }], usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } }));
  }
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const lines = text.split("\n"), chunks = lines.map((l, i) => l + (i < lines.length - 1 ? "\n" : "")).filter(Boolean);
  // slow-drip 剧本（Anthropic 协议的流）：第一个字立刻给，之后每 10 个字符一段、每段前等 350 毫秒——
  // 用来验证插画「首字到了之后就不再受超时上限约束」
  const pieces = mode === "slow-drip" ? text.match(/[\s\S]{1,10}/g) || [] : chunks;
  const pace = (i) => mode === "slow-drip" && i < pieces.length - 1 ? 350 : 40;
  if (info.isMessages) {
    const ev = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
    ev("message_start", { message: { id: "msg_fake", type: "message", role: "assistant", model: "fake-model", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    for (let i = 0; i < pieces.length; i++) { ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: pieces[i] } }); await wait(pace(i)); }
    ev("content_block_stop", { index: 0 });
    ev("message_delta", { delta: { stop_reason: cut ? "max_tokens" : "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
    ev("message_stop", {});
    return res.end();
  }
  for (const c of chunks) { res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: c }, finish_reason: null }] })}\n\n`); await wait(40); }
  res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: cut ? "length" : "stop" }] })}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}
// 假服务商：/v1/messages（Anthropic 协议）与 /v1/chat/completions（OpenAI 对话协议）都接，地址带不带 /anthropic 前缀都行。
// 路径里有 /anthropic 的按「只提供 Anthropic 协议」处理：对话接口一律 404（真实服务商就是这样，server-05 的现场）。
// 剧本经 POST /__mode 切换：ok / empty（没有任何文字）/ cut（没说完就到上限）/ hang（永不响应）/ hold（等 /__release 放行）/ http-401|403|404|429|500。
async function startFakeModel() {
  const seen = [];
  let mode = "ok";
  const held = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    if (req.url === "/__mode") { mode = JSON.parse(raw || "{}").mode || "ok"; res.end("ok"); return; }
    if (req.url === "/__release") { for (const f of held.splice(0)) f(); res.end("ok"); return; }
    let body = null; try { body = JSON.parse(raw); } catch {}
    const isMessages = /\/v1\/messages$/.test(req.url), isChat = /\/v1\/chat\/completions$/.test(req.url);
    seen.push({ url: req.url, mode, body, isMessages, isChat, auth: req.headers.authorization || req.headers["x-api-key"] || "" });
    const info = inspect(seen.at(-1));
    const anthropicOnly = /\/anthropic\//.test(req.url);
    if (!isMessages && !(isChat && !anthropicOnly)) { res.statusCode = 404; return res.end(JSON.stringify({ error: { type: "not_found_error", message: "Not Found" } })); }
    if (mode === "hold") { held.push(() => respond(res, info, "ok")); return; }
    if (mode === "hang") return;   // 接受请求但永不响应
    if (/^http-\d+$/.test(mode)) { res.statusCode = Number(mode.slice(5)); return res.end(JSON.stringify({ error: { type: "api_error", message: "upstream crashed at http://db.internal:5432" } })); }
    respond(res, info, mode).catch(() => {});
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  return {
    base: `http://127.0.0.1:${port}`, seen,
    set: (m) => fetch(`http://127.0.0.1:${port}/__mode`, { method: "POST", body: JSON.stringify({ mode: m }) }).then(() => {}),
    release: () => fetch(`http://127.0.0.1:${port}/__release`, { method: "POST" }).then(() => {}),
    of: (kind) => seen.map(inspect).filter((d) => d.kind === kind),
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
const fake = await startFakeModel();

// ---------- 真起服务 ----------
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
async function boot({ anthropic = false, args = [] } = {}) {
  const dataDir = tmp("dynabook-paths-data-"), vaultDir = copyVault();
  if (!args.includes("--mock")) {
    fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({
      provider: "custom", effort: "low", speed: "fast", lang: "zh",
      keys: { custom: "test-key" }, models: { custom: "fake-model" }, baseURLs: { custom: fake.base + (anthropic ? "/anthropic" : "") },
    }));
  }
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  let out = "";   // 服务端控制台输出：断言失败时附在报错里，方便看现场
  // 三个超时都注成 1 秒：用例里用「挂起的假模型」验证超时，不用真等 90 / 360 秒
  const child = await new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ["server.mjs", ...args], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir, DYNA_STUDIO_TIMEOUT_MS: "1000", DYNA_REFLECT_TIMEOUT_MS: "1000", DYNA_DRAW_TIMEOUT_MS: "1000" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => { c.kill(); reject(new Error("server start timeout: " + out)); }, 15000);
    const onData = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(c); } };
    c.stdout.on("data", onData); c.stderr.on("data", onData);
    c.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); } });
  });
  return {
    base, dataDir, vaultDir, log: () => out,
    stop: async () => {
      child.kill(); await wait(250);
      try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
      rm(dataDir); rm(vaultDir);
    },
  };
}
async function call(base, urlPath, body, { headers = {}, signal } = {}) {
  const res = await fetch(base + urlPath, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: signal || AbortSignal.timeout(30000) });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  return { status: res.status, text, data };
}
const getJson = async (base, urlPath) => (await fetch(base + urlPath, { signal: AbortSignal.timeout(15000) })).json();
const put = (base, urlPath, body) => fetch(base + urlPath, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) }).then((r) => r.json());
const ndjson = (text) => text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
function sse(text) {
  const blocks = text.split("\n\n").filter(Boolean).map((b) => ({ ev: /^event: (.*)$/m.exec(b)?.[1], data: /^data: (.*)$/m.exec(b)?.[1] || "" }));
  return { deltas: blocks.filter((b) => b.ev === "delta").map((b) => JSON.parse(b.data).t).join(""), errors: blocks.filter((b) => b.ev === "error").map((b) => JSON.parse(b.data).message), done: blocks.some((b) => b.ev === "done") };
}
async function waitFor(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error("waitFor 超时"); await wait(50); }
}
const newNotebook = (base, body) => call(base, "/api/notebooks", body).then((r) => r.data);

// 文案（与服务端一致的字面量；这里锁的是「回给界面的是哪一句」）
const SLOW = { zh: "等得太久了，请再试一次。", en: "That took too long. Please try again." };
const INCOMPLETE = { zh: "这次没有写出完整的场景，请再试一次。", en: "The scene didn’t finish this time. Please try again." };
const GUIDE_503 = { zh: "模型未能回复，可重试。笔记和本地小结已经保留。", en: "The AI deskmate couldn’t answer this time. Try again — your notes and the local summary are saved." };
const TECH = /https?:\/\/|db\.internal|\b5\d\d\b|sk-leaked|abort|Abort|TypeError/i;
const DISCOVERY = { engine: "discovery", language: "Chinese", opening: "影子的方向", motivation: "", depth: "", history: [] };

// ======================================================================
// learn-12 · 上下文（进程内）
// ======================================================================
// 改动前的课堂上下文（HS-5 之后、learn-12 之前的样本，逐字节锁住）
const OLD_ZH = ["【学习者档案】","初二，喜欢先提问","","【本笔记本】","目的: 月亮为什么不会掉下来","动机: 好奇","期望深度: 理解","","【学习路径】","引力入门","● n1 看开场 (done)","◐ n2 试建议墨迹 (doing)","","【最近的交流记录】（旧→新）","笔记本写: 你好","笔记本看到学习者: 学习者画了一个圈","","【当前页面】第 2 页 / 共 2 页","元素","","【这一回合】","学习者用橙色虚线圈住了区域 [1,2,3,4]，在问这块内容（附近可能写了问题）。请针对被圈的内容回应。"];
const NB = { lang: "zh", purpose: "月亮为什么不会掉下来", motivation: "好奇", depth: "理解", plan: { title: "引力入门", nodes: [{ id: "n1", name: "看开场", status: "done" }, { id: "n2", name: "试建议墨迹", status: "doing" }] }, log: [{ who: "ai", text: "你好" }, { who: "see", text: "学习者画了一个圈" }], pages: [{ items: [] }, { items: [] }] };
const BODY = { pageIndex: 1, trigger: "lasso", lasso: [1, 2, 3, 4], elements: "元素" };
const MAP = { misconceptions: ["质量小的星受力更小"], weak: ["质量与距离同时变化", "因果机制"], tasks: ["复习：凯撒与共和国"] };
const MAP_ROW = /^(?:仍在的误解：|还比较薄弱的概念：|待办任务：|Active misconceptions: |Weaker concepts: |Open tasks: )/;
function stripMap(text) {
  const lines = text.split("\n"), i = lines.findIndex((l) => /^(?:【学习地图】|\[Learning map\])/.test(l));
  if (i < 0) return text;
  let j = i + 1;
  while (MAP_ROW.test(lines[j] || "")) j++;
  return [...lines.slice(0, i), ...lines.slice(j)].join("\n");
}

test("learn-12 · 上下文：没有学习地图时与改动前逐字节一致（新学习者、空账本）", () => {
  assert.equal(buildTurnContext(NB, { text: "初二，喜欢先提问" }, BODY), OLD_ZH.join("\n"));
  for (const empty of [undefined, null, {}, { misconceptions: [], weak: [], tasks: [] }, { misconceptions: [""], weak: [null], tasks: [42] }]) {
    assert.equal(buildTurnContext(NB, { text: "初二，喜欢先提问" }, BODY, empty), OLD_ZH.join("\n"), "空地图不追加任何行：" + JSON.stringify(empty));
  }
  const fresh = tmp("dynabook-paths-empty-");
  try { assert.equal(readLearningMap({ dataDir: fresh, vaultDir: PROBE.vaultDir }), null, "空账本、没有任务：没有地图"); } finally { rm(fresh); }
});

test("learn-12 · 上下文：有学习地图时在画像之后插入一段，旧行顺序与内容不变，中英标签各一套", () => {
  const plain = buildTurnContext(NB, { text: "P", age: "初二" }, BODY);
  const withMap = buildTurnContext(NB, { text: "P", age: "初二" }, BODY, MAP);
  assert.equal(stripMap(withMap), plain, "去掉新段后与旧上下文逐字节一致");
  const i = withMap.indexOf("【学习者画像】"), j = withMap.indexOf("【学习地图】"), k = withMap.indexOf("【本笔记本】");
  assert.ok(0 <= i && i < j && j < k, "位置：画像之后、【本笔记本】之前");
  // 抬头（评审 A2）：只在相关时参考、不据此评价学习者、不宣布掌握、节点是否完成看学习者的实际表现
  assert.match(withMap, /^【学习地图】[^\n]*仅供参考：只在和当前问题有关时参考；不要据此评价学习者；不要仅凭它宣布掌握或把路径节点标成 done[^\n]*实际表现判断）$/m);
  assert.match(withMap, /^仍在的误解：质量小的星受力更小$/m);
  assert.match(withMap, /^还比较薄弱的概念：质量与距离同时变化；因果机制$/m);
  assert.match(withMap, /^待办任务：复习：凯撒与共和国$/m);
  // 只出现非空的行；只有一类时也只有那一行
  const onlyTasks = buildTurnContext(NB, { text: "P" }, BODY, { tasks: ["复习：凯撒与共和国"] });
  assert.match(onlyTasks, /^待办任务：复习：凯撒与共和国$/m);
  assert.doesNotMatch(onlyTasks, /仍在的误解|还比较薄弱的概念/);
  // 英文笔记本用英文标签（名称来自知识库，原样带出）
  const en = buildTurnContext({ ...NB, lang: "en" }, { text: "Grade 8" }, { pageIndex: 0, trigger: "start", elements: "（空白页）" }, MAP);
  assert.match(en, /^\[Learning map\][^\n]*for reference only: use it only when relevant to the question at hand; don't judge the learner by it; don't declare mastery or mark path nodes done[^\n]*$/m);
  assert.match(en, /^Active misconceptions: 质量小的星受力更小$/m);
  assert.match(en, /^Weaker concepts: 质量与距离同时变化; 因果机制$/m);
  assert.match(en, /^Open tasks: 复习：凯撒与共和国$/m);
  assert.doesNotMatch(en, /仍在的误解|还比较薄弱|待办任务|【/);
});

test("learn-12 · 上下文：地图一段有上限（每类最多 4 条、整段不超过约 600 字）", () => {
  const long = (k) => Array.from({ length: 9 }, (_, i) => k + i + "很长的名字".repeat(10));
  const out = buildTurnContext(NB, { text: "P" }, BODY, { misconceptions: long("误"), weak: long("弱"), tasks: long("任") });
  const lines = out.split("\n"), i = lines.findIndex((l) => l.startsWith("【学习地图】"));
  let j = i + 1;
  while (MAP_ROW.test(lines[j] || "")) j++;
  const section = lines.slice(i, j);
  assert.equal(section.length, 4, "抬头 + 三行");
  for (const row of section.slice(1)) {
    const items = row.slice(row.indexOf("：") + 1).split("；");
    assert.equal(items.length, 4, "每类最多 4 条：" + row.slice(0, 12));
    assert.ok(items.every((x) => x.length <= 30), "每条都截断过");
  }
  assert.ok(section.join("\n").length <= 600, "整段不超过约 600 字（实际 " + section.join("\n").length + "）");
  const en = buildTurnContext({ ...NB, lang: "en" }, { text: "P" }, BODY, { misconceptions: long("m"), weak: long("w"), tasks: long("t") });
  const enLines = en.split("\n"), a = enLines.findIndex((l) => l.startsWith("[Learning map]"));
  let b = a + 1;
  while (MAP_ROW.test(enLines[b] || "")) b++;
  assert.ok(enLines.slice(a, b).join("\n").length <= 700, "英文整段也受控（实际 " + enLines.slice(a, b).join("\n").length + "）");
});

// 账本样本：一条仍在的误解、一条已被老师解除的误解、两个薄弱概念（初步理解 / 证据不足）、一个只是「看见过」的概念、
// 一个只有「待确认建议」的概念（评审 A3：不算薄弱），外加一个待办任务和一个已完成任务
function seedLedger(dataDir, vaultDir) {
  const at = (d) => `2026-12-${d}T08:00:00.000Z`;
  const ev = (dedupeKey, conceptId, sourceType, outcome, independence, day, extra = {}) => ({ dedupeKey, conceptId, sourceType, outcome, independence, strength: 1, confidence: 1, status: "confirmed", createdAt: at(day), ...extra });
  appendEvidence([
    ev("t|1", "mis.phy.smaller_mass_less_force", "guide_step", "triggered", "independent", "20"),
    ev("t|2", "mis.phy.distance_linear", "guide_step", "triggered", "independent", "10"),
    ev("t|3", "mis.phy.distance_linear", "teacher_confirm", "resolved", "teacher_review", "11"),
    ev("t|4", "phy.grav.joint_change", "guide_step", "partial", "independent", "20"),
    ev("t|5", "hist.rome.causal_mechanism", "review_self", "incorrect", "self_report", "24", { strength: 0.55, confidence: 0.6 }),
    ev("t|6", "chem.solubility.emulsification", "exposure", "observed", "not_applicable", "24", { strength: 0.1 }),
    ev("t|7", "hist.rome.event_vs_structure", "reflection", "incorrect", "self_report", "23", { status: "suggested" }),
  ], { dataDir, vaultDir });
  fs.mkdirSync(path.join(dataDir, "learners", "local"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "learners", "local", "assignments.json"), JSON.stringify({ version: 1, assignments: [
    { id: "a1", title: "复习：凯撒与共和国", conceptIds: ["hist.rome.form_vs_power"], status: "assigned", taskType: "review" },
    { id: "a2", title: "已经完成的任务", conceptIds: ["hist.rome.timeline"], status: "completed", taskType: "review" },
  ] }));
  return path.join(dataDir, "learners", "local");
}

test("learn-12 · 学习地图：只读账本得出仍在的误解 / 薄弱概念 / 待办任务，账本与任务文件逐字节不变", () => {
  const dataDir = tmp("dynabook-paths-ledger-"), dir = seedLedger(dataDir, PROBE.vaultDir);
  try {
    const ledger = fs.readFileSync(path.join(dir, "evidence.jsonl")), assignments = fs.readFileSync(path.join(dir, "assignments.json"));
    const map = readLearningMap({ dataDir, vaultDir: PROBE.vaultDir, now: "2026-12-25T12:00:00.000Z" });
    // 打磨轮 DECISIONS.md §3-①：误解节点 mis.phy.smaller_mass_less_force 的标题已由「质量小的星受力更小」改成方向中性的「两颗星受到的引力不相等」，这里同步的是新标题
    assert.deepEqual(map, { misconceptions: ["两颗星受到的引力不相等"], weak: ["因果机制", "质量与距离同时变化"], tasks: ["复习：凯撒与共和国"] });
    assert.ok(fs.readFileSync(path.join(dir, "evidence.jsonl")).equals(ledger), "账本只读");
    assert.ok(fs.readFileSync(path.join(dir, "assignments.json")).equals(assignments), "任务清单只读");
    const ctx = buildTurnContext(NB, { text: "P" }, BODY, map);
    // 打磨轮 DECISIONS.md §3-①：同上，节点标题已改
    assert.match(ctx, /^仍在的误解：两颗星受到的引力不相等$/m);
    assert.doesNotMatch(ctx, /距离翻倍|引力减半/, "已解除的误解不出现");
    assert.doesNotMatch(ctx, /搅拌、乳化与静置/, "只是看见过、没有任何作答证据的概念不算薄弱");
    // 评审 A3：只有「待确认建议」、没有任何已确认作答证据的概念不算薄弱
    const vault = loadVault(PROBE.vaultDir);
    const pendingOnly = deriveMastery(vault.nodes, readProjected({ dataDir, vaultDir: PROBE.vaultDir }).items, { now: new Date("2026-12-25T12:00:00.000Z") }).states["hist.rome.event_vs_structure"];
    assert.deepEqual([pendingOnly.state, pendingOnly.evidenceCount, pendingOnly.pendingCount], ["insufficient", 0, 1], "样本符合：状态是「证据不足」，已确认的作答证据 0 条、待确认建议 1 条");
    assert.doesNotMatch(ctx, new RegExp(vault.byId.get("hist.rome.event_vs_structure").title), "只有待确认建议的概念不列为薄弱");
    assert.doesNotMatch(ctx, /引力与质量乘积成正比|相互作用力等大反向|质量与加速度/, "被误解压住的概念由误解本身代表，不重复列");
    assert.match(ctx, /^还比较薄弱的概念：因果机制；质量与距离同时变化$/m);
    assert.match(ctx, /^待办任务：复习：凯撒与共和国$/m);
    assert.doesNotMatch(ctx, /已经完成的任务/);
  } finally { rm(dataDir); }
  // 没有待办任务的那一类不出现：只有误解与薄弱概念
  const noTasks = tmp("dynabook-paths-ledger-"); const dir2 = seedLedger(noTasks, PROBE.vaultDir);
  try {
    fs.writeFileSync(path.join(dir2, "assignments.json"), JSON.stringify({ version: 1, assignments: [] }));
    // 打磨轮 DECISIONS.md §3-①：同上，节点标题已改成方向中性的新标题
    assert.deepEqual(readLearningMap({ dataDir: noTasks, vaultDir: PROBE.vaultDir, now: "2026-12-25T12:00:00.000Z" }), { misconceptions: ["两颗星受到的引力不相等"], weak: ["因果机制", "质量与距离同时变化"], tasks: [] });
  } finally { rm(noTasks); }
});

test("learn-12 · 学习地图：读账本出错时静默跳过（返回空），上下文照常生成", () => {
  const broken = tmp("dynabook-paths-broken-");
  try {
    // 账本文件的位置被占成了一个目录：读取必然抛错
    const ledger = path.join(broken, "learners", "local", "evidence.jsonl");
    fs.mkdirSync(ledger, { recursive: true });
    const map = readLearningMap({ dataDir: broken, vaultDir: PROBE.vaultDir });
    assert.equal(map, null, "出错时不抛，返回空");
    assert.equal(buildTurnContext(NB, { text: "P" }, BODY, map), buildTurnContext(NB, { text: "P" }, BODY));
    // 知识库目录不存在：同样不抛
    assert.equal(readLearningMap({ dataDir: broken, vaultDir: path.join(broken, "no-vault") }), null);
  } finally { rm(broken); }
});

test("learn-12 · 学习地图：知识库卡片没变时不再重新解析（只按修改时间与大小判断）；卡片变了才重读", () => {
  // 用自己的知识库副本：前面的用例已经把共用副本的解析结果缓存起来了，这里要从「第一次读」开始验证
  const dataDir = tmp("dynabook-paths-cache-"), vaultDir = copyVault();
  try {
    seedLedger(dataDir, vaultDir);
    const card = path.join(vaultDir, "concepts", "physics", "mis.phy.smaller_mass_less_force.md");
    // 探针：数一数读了几个知识库卡片文件
    const realRead = fs.readFileSync, vaultRoot = path.resolve(vaultDir);
    let reads = 0;
    fs.readFileSync = function (p, ...rest) { if (typeof p === "string" && p.endsWith(".md") && path.resolve(p).startsWith(vaultRoot)) reads++; return realRead.call(fs, p, ...rest); };
    let first, second, third, fourth, afterFirst, afterSecond, afterThird;
    try {
      first = readLearningMap({ dataDir, vaultDir });
      afterFirst = reads;
      second = readLearningMap({ dataDir, vaultDir });
      afterSecond = reads;
      const later = new Date(Date.now() + 5000);
      fs.utimesSync(card, later, later);   // 只改修改时间：也算变了
      third = readLearningMap({ dataDir, vaultDir });
      afterThird = reads;
      // 打磨轮 DECISIONS.md §3-①：同上，节点标题已改；把现在的标题换掉，验证「内容变了才重读」
      fs.writeFileSync(card, fs.readFileSync(card, "utf8").replace("误解：两颗星受到的引力不相等", "误解：改过的标题"));   // 改内容
      fourth = readLearningMap({ dataDir, vaultDir });
    } finally { fs.readFileSync = realRead; }
    assert.ok(afterFirst > 0, "第一次要读卡片");
    assert.equal(afterSecond, afterFirst, "卡片没变：第二次一个卡片文件都没读");
    assert.deepEqual(second, first, "结果不变");
    assert.ok(afterThird > afterSecond, "修改时间变了：重读");
    assert.deepEqual(third, first);
    assert.deepEqual(fourth.misconceptions, ["改过的标题"], "内容变了：用的是新内容");
  } finally { rm(dataDir); rm(vaultDir); }
});

// ======================================================================
// A · 自定义接口的根地址以 /anthropic 结尾（只提供 Anthropic 协议）
// ======================================================================
describe("server-05 · 根地址以 /anthropic 结尾的自定义接口", () => {
  let S;
  before(async () => { S = await boot({ anthropic: true }); });
  after(async () => { await S.stop(); });

  test("自由实验室可用：流式首行仍是草稿提示，请求体是 Anthropic 协议形状", async () => {
    await fake.set("ok");
    const body = { phase: "create", request: "画一个自由落体", language: "Chinese", ink: [] };
    const r = await call(S.base, "/api/ai/studio", body, { headers: { Accept: "application/x-ndjson" } });
    assert.equal(r.status, 200, r.text.slice(0, 200));
    const lines = ndjson(r.text);
    assert.deepEqual(lines[0], { draft: true, title: "自由落体", caption: "松手，看它越落越快。" }, "流式第一行是草稿");
    assert.equal(lines.length, 2);
    assert.equal(lines[1].action, "build");
    assert.equal(lines[1].code, parseScene(SCENE, { phase: "create" }).code, "场景解析与对话协议那条路一致");
    assert.equal(lines[1].title, "自由落体");
    assert.equal(lines[1].model, "Custom");
    const sent = fake.of("scene").at(-1);
    assert.ok(sent.isMessages, "发到了 Anthropic 协议的地址");
    const raw = fake.seen.at(-1);
    assert.equal(raw.url, "/anthropic/v1/messages");
    assert.equal(fake.seen.filter((s) => s.url.includes("chat/completions")).length, 0, "没有再去拼对话接口");
    assert.equal(raw.auth.includes("test-key"), true, "同一把 Key");
    const b = raw.body;
    assert.equal(b.model, "fake-model");
    assert.equal(b.max_tokens, 6500);
    assert.equal(b.stream, true);
    assert.equal(b.system, studioPrompt);
    assert.equal(b.messages.length, 1);
    assert.equal(b.messages[0].role, "user");
    assert.ok(Array.isArray(b.messages[0].content) && b.messages[0].content[0].type === "text");
    for (const k of ["thinking", "output_config", "betas", "fallbacks", "response_format", "tools"]) assert.equal(k in b, false, `不带 ${k}`);
  });

  test("非流式：返回 200 且场景可解析；带图片时转成 Anthropic 的 base64 图片块", async () => {
    await fake.set("ok");
    const image = "data:image/jpeg;base64,/9j/4AAQ";
    const r = await call(S.base, "/api/ai/studio", { phase: "create", request: "看这张图", language: "Chinese", image, ink: [] });
    assert.equal(r.status, 200, r.text.slice(0, 200));
    assert.equal(r.data.action, "build");
    assert.equal(r.data.code, SCENE_CODE);
    assert.equal(r.data.model, "Custom");
    const content = fake.seen.at(-1).body.messages[0].content;
    assert.equal(content.filter((x) => x.type === "image_url").length, 0, "没有对话协议的图片块");
    assert.deepEqual(content.filter((x) => x.type === "image"), [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "/9j/4AAQ" } }]);
    assert.equal(content.filter((x) => x.type === "text").length, 2, "上下文 + 最新问题两段文字都在");
  });

  test("失败各有一句（中英）：Key 不对 / 找不到模型 / 问得太快 / 服务商故障 / 没写完；出错不重试；超时回「等得太久」", async () => {
    const cases = [["http-401", "badKey"], ["http-404", "modelNotFound"], ["http-429", "rate"], ["http-500", "api"]];
    for (const lang of ["zh", "en"]) {
      for (const [mode, key] of cases) {
        await fake.set(mode);
        const n0 = fake.seen.length;
        const r = await call(S.base, "/api/ai/studio", { phase: "create", request: "画一个自由落体", language: lang === "en" ? "English" : "Chinese" });
        assert.equal(r.status, 502, `${mode} · ${lang}`);
        assert.equal(r.data.error, ERR[lang][key], `自由实验室 · ${mode} · ${lang}`);
        assert.doesNotMatch(r.data.error, TECH);
        assert.equal(fake.seen.length - n0, 1, `${mode}：只向模型发了一次，不重试`);
      }
      await fake.set("cut");
      const cut = await call(S.base, "/api/ai/studio", { phase: "create", request: "画一个自由落体", language: lang === "en" ? "English" : "Chinese" });
      assert.equal(cut.status, 422);
      assert.equal(cut.data.error, INCOMPLETE[lang]);
    }
    await fake.set("empty");
    const empty = await call(S.base, "/api/ai/studio", { phase: "create", request: "画一个自由落体", language: "Chinese" });
    assert.equal(empty.status, 422);
    assert.equal(empty.data.error, INCOMPLETE.zh, "一个字都没写也按「没写完」");
    await fake.set("hang");
    for (const lang of ["zh", "en"]) {
      const t0 = Date.now();
      const r = await call(S.base, "/api/ai/studio", { phase: "create", request: "画一个自由落体", language: lang === "en" ? "English" : "Chinese" }, { headers: { Accept: "application/x-ndjson" } });
      const elapsed = Date.now() - t0;
      assert.equal(r.status, 200, "流式已发响应头");
      assert.deepEqual(ndjson(r.text), [{ error: SLOW[lang] }], "流式超时也回人话");
      assert.ok(elapsed >= 900 && elapsed < 6000, "约 1 秒超时（实测 " + elapsed + "ms）");
    }
    await fake.set("ok");
  });

  test("自由探索：生成 / 复查（audit）/ 整理发现（synthesis）都可用，后两个相位不受影响", async () => {
    await fake.set("ok");
    let n0 = fake.seen.length;
    const create = await call(S.base, "/api/ai/studio", { ...DISCOVERY, request: "影子为什么朝北", phase: "create" });
    assert.equal(create.status, 200, create.text.slice(0, 200));
    assert.equal(create.data.action, "build");
    assert.equal(create.data.model, "Custom");
    assert.equal(fake.seen.length - n0, 1);
    assert.equal(fake.seen.at(-1).url, "/anthropic/v1/messages", "生成相位改走 Anthropic 协议（原先拼对话接口，必然失败）");
    assert.equal(fake.seen.at(-1).body.system.startsWith("You are a creative learning notebook."), true, "给模型的内容不变");
    const audit = await call(S.base, "/api/ai/studio", { ...DISCOVERY, request: "影子为什么朝北", phase: "audit", caption: "影子朝北", principle: "太阳在南边", probe: [10, 10, 20, 20], test: {} });
    assert.equal(audit.status, 200, audit.text.slice(0, 200));
    assert.deepEqual(audit.data, { issue: "" });
    const synthesis = await call(S.base, "/api/ai/studio", { ...DISCOVERY, request: "影子为什么朝北", phase: "synthesis", active: "影子朝北" });
    assert.equal(synthesis.status, 200, synthesis.text.slice(0, 200));
    assert.deepEqual(synthesis.data, { text: "影子随着太阳位置改变。" });
    const last = fake.seen.slice(-2);
    for (const s of last) {
      assert.equal(s.url, "/anthropic/v1/messages");
      assert.equal(s.body.stream, undefined, "复查 / 整理发现仍是非流式");
      assert.equal(s.body.max_tokens, 1800, "沿用「快速」通道的请求形状");
    }
    assert.equal(last[0].body.system, auditPrompt);
    assert.equal(last[1].body.system, synthesisPrompt);
  });
});

// ======================================================================
// B · 普通地址（对话接口）与课堂回合
// ======================================================================
describe("server-05 / learn-12 / learn-13a / server-17 / T9 · 普通地址与课堂回合", () => {
  let S;
  before(async () => { S = await boot(); });
  after(async () => { await S.stop(); });

  test("不以 /anthropic 结尾：自由实验室仍走对话接口（既有行为不变）", async () => {
    await fake.set("ok");
    const body = { phase: "create", request: "画一个自由落体", language: "Chinese", ink: [] };
    const r = await call(S.base, "/api/ai/studio", body, { headers: { Accept: "application/x-ndjson" } });
    assert.equal(r.status, 200, r.text.slice(0, 200));
    const lines = ndjson(r.text);
    assert.deepEqual(lines[0], { draft: true, title: "自由落体", caption: "松手，看它越落越快。" });
    assert.equal(lines[1].action, "build");
    assert.equal(lines[1].code, SCENE_CODE);
    const raw = fake.seen.at(-1);
    assert.equal(raw.url, "/v1/chat/completions");
    assert.equal(raw.auth, "Bearer test-key");
    assert.deepEqual(raw.body.thinking, { type: "disabled" });
    assert.equal(raw.body.max_tokens, 6500);
    assert.equal(raw.body.stream, true);
    assert.equal(raw.body.messages[0].content, studioPrompt);
    await call(S.base, "/api/ai/studio", { ...body, image: "data:image/jpeg;base64,/9j/4AAQ" });
    const content = fake.seen.at(-1).body.messages[1].content;
    assert.deepEqual(content.find((x) => x.type === "image_url"), { type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/4AAQ" } }, "图片仍是对话协议的 image_url");
    for (const [mode, key] of [["http-401", "badKey"], ["http-404", "modelNotFound"], ["http-429", "rate"], ["http-500", "api"]]) {
      await fake.set(mode);
      const e = await call(S.base, "/api/ai/studio", body);
      assert.equal(e.status, 502);
      assert.equal(e.data.error, ERR.zh[key]);
    }
    await fake.set("ok");
    const disc = await call(S.base, "/api/ai/studio", { ...DISCOVERY, request: "影子为什么朝北", phase: "create" });
    assert.equal(disc.status, 200, disc.text.slice(0, 200));
    assert.equal(disc.data.action, "build", "自由探索的生成相位可用");
    assert.equal(fake.seen.at(-1).url, "/v1/chat/completions");
    const audit = await call(S.base, "/api/ai/studio", { ...DISCOVERY, request: "影子为什么朝北", phase: "audit", caption: "影子朝北", principle: "太阳在南边", probe: [10, 10, 20, 20], test: {} });
    assert.deepEqual(audit.data, { issue: "" });
    assert.equal(fake.seen.at(-1).url, "/v1/chat/completions");
    assert.deepEqual(fake.seen.at(-1).body.response_format, { type: "json_object" });
    const synthesis = await call(S.base, "/api/ai/studio", { ...DISCOVERY, request: "影子为什么朝北", phase: "synthesis", active: "影子朝北" });
    assert.deepEqual(synthesis.data, { text: "影子随着太阳位置改变。" });
    assert.equal(fake.seen.at(-1).url, "/v1/chat/completions");
  });

  test("learn-13a：合上空笔记本不调模型、档案文件逐字节不变；有交流 / 有计划时照常反思", async () => {
    await fake.set("ok");
    await call(S.base, "/api/profile", { text: "原来的档案" });
    const file = path.join(S.dataDir, "profile.json"), before = fs.readFileSync(file);
    const empty = await newNotebook(S.base, { purpose: "刚建的本子", lang: "zh" });
    let n0 = fake.of("reflect").length;
    const r = await call(S.base, `/api/notebooks/${empty.id}/reflect`, {});
    assert.equal(r.status, 200, r.text.slice(0, 200));
    assert.equal(r.data.ok, true);
    assert.deepEqual(r.data.changes, []);
    assert.equal(r.data.skipped, true, "如实说明这次跳过了");
    assert.equal(r.data.profile.text, "原来的档案", "回的是原档案");
    assert.equal(fake.of("reflect").length - n0, 0, "模型一次都没被调用");
    assert.ok(fs.readFileSync(file).equals(before), "档案文件逐字节不变");
    // 页面上只有笔迹、还没有计划：仍照常反思（模型调用 1 次）
    const ink = await newNotebook(S.base, { purpose: "画了点东西", lang: "zh" });
    await put(S.base, `/api/notebooks/${ink.id}`, { pages: [{ items: [{ type: "ink", id: "i1" }] }] });
    n0 = fake.of("reflect").length;
    const rInk = await call(S.base, `/api/notebooks/${ink.id}/reflect`, {});
    assert.equal(rInk.data.skipped, undefined);
    assert.equal(fake.of("reflect").length - n0, 1);
    // 有交流记录：照常更新
    const talked = await newNotebook(S.base, { purpose: "聊过的本子", title: "测试笔记本", lang: "zh" });
    await put(S.base, `/api/notebooks/${talked.id}`, { log: [{ who: "ai", text: "你好" }, { who: "see", text: "学习者写了问题" }] });
    n0 = fake.of("reflect").length;
    const r2 = await call(S.base, `/api/notebooks/${talked.id}/reflect`, {});
    assert.equal(r2.status, 200);
    assert.equal(r2.data.ok, true);
    assert.equal(r2.data.skipped, undefined);
    assert.deepEqual(r2.data.changes, ["合上《测试笔记本》：能说出越落越快。"]);
    assert.equal(fake.of("reflect").length - n0, 1);
    const after = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(after.text, "新档案：对落体好奇，能用自己的话说出「越落越快」。");
    assert.equal(after.history.at(-1).notebook, "测试笔记本");
  });

  test("learn-12（服务端）：课堂回合的上下文带学习地图；新学习者逐字节不变；读账本出错不影响回合；账本不被改写", async () => {
    await fake.set("ok");
    const nb = await newNotebook(S.base, { purpose: "月亮为什么不会掉下来", lang: "zh" });
    const turnBody = { notebookId: nb.id, pageIndex: 0, trigger: "start", lasso: null, elements: "（空白页）" };
    const firstText = () => fake.of("turn").at(-1).firstText;
    // 新学习者：没有账本 → 上下文与没有地图时逐字节一致
    let r = await call(S.base, "/api/ai/turn", turnBody);
    assert.equal(r.status, 200);
    assert.match(sse(r.text).deltas, /"op":"write"/);
    const book = await getJson(S.base, `/api/notebooks/${nb.id}`), profile = await getJson(S.base, "/api/profile");
    assert.equal(firstText(), buildTurnContext(book, profile, turnBody));
    assert.doesNotMatch(firstText(), /学习地图/);
    // 账本读不出来（文件位置被目录占住）：回合照常完成，上下文没有地图那一段
    const ledger = path.join(S.dataDir, "learners", "local", "evidence.jsonl");
    fs.mkdirSync(ledger, { recursive: true });
    r = await call(S.base, "/api/ai/turn", turnBody);
    assert.equal(r.status, 200);
    assert.match(sse(r.text).deltas, /"op":"see"/);
    assert.equal(sse(r.text).errors.length, 0);
    assert.doesNotMatch(firstText(), /学习地图/);
    // 有账本：地图进上下文，位置在画像之后、【本笔记本】之前；回合前后账本逐字节不变
    fs.rmdirSync(ledger);
    const dir = seedLedger(S.dataDir, S.vaultDir), before = fs.readFileSync(path.join(dir, "evidence.jsonl"));
    r = await call(S.base, "/api/ai/turn", { ...turnBody, trigger: "ask" });
    assert.equal(r.status, 200);
    const text = firstText();
    assert.match(text, /^【学习地图】/m);
    // 打磨轮 DECISIONS.md §3-①：同上，节点标题已改成方向中性的新标题
    assert.match(text, /^仍在的误解：两颗星受到的引力不相等$/m);
    assert.match(text, /^还比较薄弱的概念：因果机制；质量与距离同时变化$/m);
    assert.match(text, /^待办任务：复习：凯撒与共和国$/m);
    assert.ok(text.indexOf("【学习者档案】") < text.indexOf("【学习地图】") && text.indexOf("【学习地图】") < text.indexOf("【本笔记本】"));
    assert.equal(stripMap(text), buildTurnContext(book, profile, { ...turnBody, trigger: "ask" }), "去掉地图后与旧上下文逐字节一致");
    assert.ok(fs.readFileSync(path.join(dir, "evidence.jsonl")).equals(before), "回合不写账本");
    const enBook = await newNotebook(S.base, { purpose: "Why does the Moon stay up", lang: "en" });
    await call(S.base, "/api/ai/turn", { notebookId: enBook.id, pageIndex: 0, trigger: "start", lasso: null, elements: "(blank page)" });
    assert.match(firstText(), /^\[Learning map\]/m);
    // 打磨轮 DECISIONS.md §3-①：同上，节点标题已改（名称来自知识库，原样带出）
    assert.match(firstText(), /^Active misconceptions: 两颗星受到的引力不相等$/m);
    assert.match(firstText(), /^Weaker concepts: 因果机制; 质量与距离同时变化$/m);
    assert.match(firstText(), /^Open tasks: 复习：凯撒与共和国$/m);
  });

  test("server-17 + T9：课堂整轮没有文字时如实报错（跟笔记本语言），不当作成功；有文字时照常 done", async () => {
    await fake.set("ok");
    const zh = await newNotebook(S.base, { purpose: "空回合", lang: "zh" }), en = await newNotebook(S.base, { purpose: "Empty turn", lang: "en" });
    await fake.set("empty");
    for (const [nb, lang] of [[zh, "zh"], [en, "en"]]) {
      const r = await call(S.base, "/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger: "start", lasso: null, elements: "（空白页）" });
      const out = sse(r.text);
      assert.equal(out.deltas, "");
      assert.deepEqual(out.errors, [ERR[lang].empty], `没有任何文字 → error（${lang}）`);
      assert.doesNotMatch(out.errors[0], TECH);
    }
    await fake.set("ok");
    const ok = sse((await call(S.base, "/api/ai/turn", { notebookId: zh.id, pageIndex: 0, trigger: "ask", lasso: null, elements: "（空白页）" })).text);
    assert.match(ok.deltas, /"op":"see"/);
    assert.deepEqual(ok.errors, []);
    assert.equal(ok.done, true);
  });

  test("T9：插画空输出的提示跟笔记本语言；引导课「模型未能回复」跟笔记本语言", async () => {
    await fake.set("empty");
    const nb = await newNotebook(S.base, { purpose: "Empty draw", lang: "zh" });
    const zhDraw = sse((await call(S.base, "/api/ai/draw", { notebookId: nb.id, subject: "月亮", w: 400, h: 300 })).text);
    assert.deepEqual(zhDraw.errors, [ERR.zh.empty]);
    await put(S.base, `/api/notebooks/${nb.id}`, { lang: "en" });
    const enDraw = sse((await call(S.base, "/api/ai/draw", { notebookId: nb.id, subject: "月亮", w: 400, h: 300 })).text);
    assert.deepEqual(enDraw.errors, [ERR.en.empty], "英文笔记本给英文那句");
    await fake.set("http-500");
    for (const lang of ["zh", "en"]) {
      const g = await call(S.base, "/api/notebooks", { purpose: lang === "en" ? "universal gravitation" : "万有引力", guide: "gravity", lang });
      assert.equal(g.status, 200);
      const r = await call(S.base, "/api/ai/guide", { id: g.data.id, question: "为什么", step: 1, finish: false });
      assert.equal(r.status, 503);
      assert.equal(r.data.error, GUIDE_503[lang], `引导课 · ${lang}`);
      assert.doesNotMatch(r.data.error, TECH);
    }
    await fake.set("ok");
  });
});

// ======================================================================
// C · 反思与插画的超时 / 重试（server-07）
// ======================================================================
describe("server-07 · 反思与插画：显式超时、出错不重试", () => {
  let S;
  before(async () => { S = await boot(); });
  after(async () => { await S.stop(); });

  test("反思：服务商 500 → 回人话且只打 1 次；模型挂起 → 约 1 秒超时并回人话（中英）；失败时档案不动", async () => {
    await call(S.base, "/api/profile", { text: "原来的档案" });
    const file = path.join(S.dataDir, "profile.json"), before = fs.readFileSync(file);
    const nbOf = async (lang) => {
      const nb = await newNotebook(S.base, { purpose: "反思测试", lang });
      await put(S.base, `/api/notebooks/${nb.id}`, { log: [{ who: "ai", text: "你好" }, { who: "see", text: "学习者写了问题" }] });
      return nb;
    };
    for (const lang of ["zh", "en"]) {
      const nb = await nbOf(lang);
      await fake.set("http-500");
      let n0 = fake.of("reflect").length;
      const e = await call(S.base, `/api/notebooks/${nb.id}/reflect`, {});
      assert.equal(e.status, 500);
      assert.equal(e.data.error, ERR[lang].api, `反思 · 服务商故障 · ${lang}`);
      assert.doesNotMatch(e.data.error, TECH);
      assert.equal(fake.of("reflect").length - n0, 1, "出错只打 1 次（SDK 默认会连打 3 次）");
      await fake.set("hang");
      n0 = fake.of("reflect").length;
      const t0 = Date.now();
      const r = await call(S.base, `/api/notebooks/${nb.id}/reflect`, {});
      const elapsed = Date.now() - t0;
      assert.equal(r.status, 500);
      assert.equal(r.data.error, ERR[lang].timeout, `反思 · 超时 · ${lang}`);
      assert.doesNotMatch(r.data.error, TECH);
      assert.equal(fake.of("reflect").length - n0, 1, "超时不重试");
      assert.ok(elapsed >= 900 && elapsed < 6000, "约 1 秒超时，不会挂住（实测 " + elapsed + "ms）");
    }
    assert.ok(fs.readFileSync(file).equals(before), "失败时档案不动");
  });

  test("learn-13a 第②道护栏：模型回空白档案时不覆盖已有档案——原文不变，改动与历史照常记，响应带 keptProfile（中英）", async () => {
    await call(S.base, "/api/profile", { text: "学习者自己写的档案" });
    const file = path.join(S.dataDir, "profile.json"), own = JSON.parse(fs.readFileSync(file, "utf8")).text;
    for (const lang of ["zh", "en"]) {
      const nb = await newNotebook(S.base, { purpose: "空白档案测试", title: "测试笔记本", lang });
      await put(S.base, `/api/notebooks/${nb.id}`, { log: [{ who: "ai", text: "你好" }, { who: "see", text: "学习者写了问题" }] });
      const historyBefore = JSON.parse(fs.readFileSync(file, "utf8")).history.length;
      await fake.set("blank-profile");
      const r = await call(S.base, `/api/notebooks/${nb.id}/reflect`, {});
      assert.equal(r.status, 200, r.text.slice(0, 200));
      assert.equal(r.data.ok, true);
      assert.equal(r.data.keptProfile, true, `${lang}：如实说明这次没有采用模型给的档案`);
      assert.equal(r.data.profile.text, own, `${lang}：回给界面的是原文`);
      assert.deepEqual(r.data.changes, ["合上《测试笔记本》：这次说得清楚。"], "改动照常记");
      const after = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.equal(after.text, own, `${lang}：档案文件的 text 逐字节不变`);
      assert.equal(after.history.length, historyBefore + 1, "历史照常追加");
      assert.deepEqual(after.history.at(-1).changes, ["合上《测试笔记本》：这次说得清楚。"]);
    }
    // 对照：模型给了像样的档案时照常采用，响应里没有 keptProfile
    await fake.set("ok");
    const nb = await newNotebook(S.base, { purpose: "正常档案测试", title: "测试笔记本", lang: "zh" });
    await put(S.base, `/api/notebooks/${nb.id}`, { log: [{ who: "ai", text: "你好" }] });
    const ok = await call(S.base, `/api/notebooks/${nb.id}/reflect`, {});
    assert.equal(ok.data.keptProfile, undefined);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).text, "新档案：对落体好奇，能用自己的话说出「越落越快」。");
  });

  test("反思：不随连接断开取消——学习者离开后档案照常更新", async () => {
    await call(S.base, "/api/profile", { text: "离开前的档案" });
    const historyBefore = (await getJson(S.base, "/api/profile")).history.length;   // 前面的用例已经记过历史，这里只看「多了一条」
    const nb = await newNotebook(S.base, { purpose: "离开测试", title: "离开测试", lang: "zh" });
    await put(S.base, `/api/notebooks/${nb.id}`, { log: [{ who: "ai", text: "你好" }, { who: "see", text: "学习者写了问题" }] });
    await fake.set("hold");
    const n0 = fake.of("reflect").length;
    const ctl = new AbortController();
    const pending = call(S.base, `/api/notebooks/${nb.id}/reflect`, {}, { signal: ctl.signal }).catch((e) => e);
    await waitFor(() => fake.of("reflect").length === n0 + 1, 15000);   // 模型已收到请求、还没回
    ctl.abort();   // 学习者关掉了页面
    await wait(200);
    await fake.release();   // 模型这时才回话
    await pending;
    // 通过接口查看档案：服务端写档案是「写 .tmp 再改名覆盖」，别的进程恰好在那一刻读这个文件会让改名失败（Windows 上实测会），
    // 所以这里不从测试进程直接读文件，也不在它可能正在写的时候读
    let after = null;
    await waitFor(async () => { after = await getJson(S.base, "/api/profile"); return after?.history?.length === historyBefore + 1; });
    assert.equal(after.text, "新档案：对落体好奇，能用自己的话说出「越落越快」。", "连接断了档案仍写入了");
    assert.equal(after.history.at(-1).notebook, "离开测试");
  });

  test("插画：服务商 500 → 回人话且只打 1 次；模型挂起 → 约 1 秒超时并回人话；正常时照常 done", async () => {
    const nb = await newNotebook(S.base, { purpose: "插画测试", lang: "zh" });
    const draw = () => call(S.base, "/api/ai/draw", { notebookId: nb.id, subject: "月亮", w: 400, h: 300 });
    await fake.set("http-500");
    let n0 = fake.of("draw").length;
    let out = sse((await draw()).text);
    assert.deepEqual(out.errors, [ERR.zh.api], "插画 · 服务商故障");
    assert.doesNotMatch(out.errors[0], TECH);
    assert.equal(fake.of("draw").length - n0, 1, "出错只打 1 次（SDK 默认会连打 3 次）");
    await fake.set("hang");
    n0 = fake.of("draw").length;
    const t0 = Date.now();
    out = sse((await draw()).text);
    const elapsed = Date.now() - t0;
    assert.deepEqual(out.errors, [ERR.zh.timeout], "插画 · 超时");
    assert.doesNotMatch(out.errors[0], TECH);
    assert.equal(out.deltas, "");
    assert.equal(fake.of("draw").length - n0, 1, "超时不重试");
    assert.ok(elapsed >= 900 && elapsed < 6000, "约 1 秒超时（实测 " + elapsed + "ms）");
    await fake.set("ok");
    out = sse((await draw()).text);
    assert.match(out.deltas, /"op":"path"/);
    assert.deepEqual(out.errors, []);
    assert.equal(out.done, true);
  });

  test("插画：模型先出第一个字、再慢慢吐（总时长超过超时上限）——不会被截断，照常拿到完整输出", async () => {
    const nb = await newNotebook(S.base, { purpose: "慢吐测试", lang: "zh" });
    await fake.set("slow-drip");
    const t0 = Date.now();
    const out = sse((await call(S.base, "/api/ai/draw", { notebookId: nb.id, subject: "月亮", w: 400, h: 300 })).text);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed > 1500, `模型确实吐了超过 1 秒的上限（实测 ${elapsed}ms）`);
    assert.deepEqual(out.errors, [], "没有在 1 秒处被截断");
    assert.equal(out.deltas.replace(/\n$/, ""), SCRIPT.draw.trim(), "拿到的是完整输出");
    assert.equal(out.done, true);
    await fake.set("ok");
  });
});

// ======================================================================
// D · 演示模式（--mock）
// ======================================================================
describe("演示模式：空笔记本的反思与引导课文案", () => {
  let S;
  before(async () => { S = await boot({ args: ["--mock"] }); });
  after(async () => { await S.stop(); });

  test("learn-13a（演示回放）：合上空笔记本同样不写档案；有计划时照常有演示记录", async () => {
    const file = path.join(S.dataDir, "profile.json");
    assert.equal(fs.existsSync(file), false, "演示数据目录里还没有档案");
    const empty = await newNotebook(S.base, { purpose: "空本", lang: "zh" });
    const r = await call(S.base, `/api/notebooks/${empty.id}/reflect`, {});
    assert.equal(r.status, 200, r.text.slice(0, 200));
    assert.equal(r.data.ok, true);
    assert.deepEqual(r.data.changes, []);
    assert.equal(r.data.skipped, true);
    assert.equal(fs.existsSync(file), false, "档案文件没有被创建，原样不动");
    const planned = await newNotebook(S.base, { purpose: "有计划", lang: "zh" });
    await put(S.base, `/api/notebooks/${planned.id}`, { plan: { title: "演示路径", nodes: [{ id: "n1", name: "看开场", status: "done" }] } });
    const r2 = await call(S.base, `/api/notebooks/${planned.id}/reflect`, {});
    assert.equal(r2.data.ok, true);
    assert.equal(r2.data.skipped, undefined);
    assert.ok(r2.data.changes.some((c) => c.includes("演示模式")));
    assert.equal(fs.existsSync(file), true, "有内容时照常写档案");
  });

  test("learn-13a 第②道护栏（演示回放）：合上笔记本只在原有档案后追加演示记录，不冲掉学习者写的内容", async () => {
    await call(S.base, "/api/profile", { text: "学习者自己写的档案" });
    const file = path.join(S.dataDir, "profile.json");
    const nb = await newNotebook(S.base, { purpose: "演示下的护栏", title: "演示本", lang: "zh" });
    await put(S.base, `/api/notebooks/${nb.id}`, { log: [{ who: "see", text: "学习者写了问题" }] });
    const r = await call(S.base, `/api/notebooks/${nb.id}/reflect`, {});
    assert.equal(r.status, 200, r.text.slice(0, 200));
    assert.equal(r.data.ok, true);
    assert.equal(r.data.keptProfile, undefined, "没有「没用模型给的档案」这回事：演示回放本来就不调模型");
    const text = JSON.parse(fs.readFileSync(file, "utf8")).text;
    assert.ok(text.startsWith("学习者自己写的档案"), "学习者自己写的内容原样在开头");
    assert.ok(text.includes("## 演示记录"), "演示记录接在后面");
    assert.ok(r.data.changes.length >= 2, "改动照常记");
  });

  test("T9：引导课本地回放的落款与无效页报错跟笔记本语言", async () => {
    const zh = await call(S.base, "/api/notebooks", { purpose: "万有引力", guide: "gravity", lang: "zh" });
    const en = await call(S.base, "/api/notebooks", { purpose: "universal gravitation", guide: "gravity", lang: "en" });
    assert.equal(zh.status, 200); assert.equal(en.status, 200);
    for (const [g, model] of [[zh, "本地资料"], [en, "Local notes"]]) {
      const r = await call(S.base, "/api/ai/guide", { id: g.data.id, question: "为什么", step: 1, finish: false });
      assert.equal(r.status, 200, r.text.slice(0, 200));
      assert.equal(r.data.model, model, "落款跟笔记本语言");
      const bad = await call(S.base, "/api/ai/guide", { id: g.data.id, question: "为什么", step: 99, finish: false });
      assert.equal(bad.status, 400);
      assert.equal(bad.data.error, model === "本地资料" ? "这一页不属于这门课" : "That page isn’t part of this lesson", "无效页报错跟笔记本语言");
    }
  });
});

// 全部用例跑完后才关假模型、清进程内用例的临时目录（顶层 after：在所有顶层与分组用例之后运行）
after(async () => { await fake.close(); rm(PROBE.dataDir); rm(PROBE.vaultDir); });
