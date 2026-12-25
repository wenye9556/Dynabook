// 打磨轮 · Key 与接口地址绑定（审计 server-04）、服务端回收站（walk-05）、保存版本号校验（评审 A2 的服务端一半）、
// 标题按语言截断（lang-21）。
// 真起服务的用例照 test/red-lines.test.mjs 的写法——临时数据目录 + vault 副本 + 随机端口，不碰真实 data/ 与 5178。
// 回收站的保留期要造「31 天前删的」条目：那几条在进程内直接调 lib/trash.mjs，并把时间当参数传进去
// （进程内的数据目录同样指到临时目录，必须在导入 lib/ 之前定好）。
import assert from "node:assert/strict";
import test, { after } from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 临时目录都记下来，跑完好收走（不在系统临时目录里留一串文件夹）
const scratch = [];
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); scratch.push(d); return d; };
after(() => { for (const d of scratch) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 技术细节：原始报错、堆栈、字段名都不该出现在回给界面的提示里
const TECH = /Invalid URL|TypeError|RangeError|URIError|Error:|\bat [\w.]+:\d+|ECONN|EADDR|undefined|ENOENT|EBUSY|busy or locked/;
const DAY = 24 * 60 * 60 * 1000;

// ---------- 进程内用例的环境（必须在导入 lib/ 之前）----------
const PROC_DATA = tmp("dynabook-polish-st-data-");
process.env.DYNA_DATA_DIR = PROC_DATA;
process.env.DYNA_VAULT_DIR = path.join(PROC_DATA, "vault");
for (const k of ["MINIMAX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DEEPSEEK_API_KEY", "DYNA_API_KEY", "DYNA_WIFI_ADDRESS"]) delete process.env[k];

// ---------- 子进程服务 ----------
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
function copyVault() {
  const d = tmp("dynabook-polish-st-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}
function spawnServer({ port, dataDir, vaultDir, env = {} }) {
  const child = spawn(process.execPath, ["server.mjs", "--mock"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_API_KEY: "", DYNA_LAN: "", DYNA_WIFI_ADDRESS: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.log = "";
  child.stdout.on("data", (d) => { child.log += d.toString(); });
  child.stderr.on("data", (d) => { child.log += d.toString(); });
  return child;
}
function waitReady(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error("服务没有按时启动：" + child.log)); }, 15000);
    const check = () => { if (child.log.includes("已启动")) { clearTimeout(timer); resolve(); } };
    child.stdout.on("data", check); child.stderr.on("data", check);
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error(`服务在启动途中就退出了（${code}）：${child.log}`)); });
    check();
  });
}
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}
async function call(base, method, urlPath, body) {
  const res = await fetch(base + urlPath, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f) : null);

// 起一个干净的服务（临时数据目录 + vault 副本 + 随机端口），用完停掉；env 可以往子里塞环境变量（「Key 来自环境变量」那条要用）
async function withServer(fn, { dataDir = tmp("dynabook-polish-st-"), env = {} } = {}) {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir, vaultDir: copyVault(), env });
  await waitReady(child);
  try { await fn({ dataDir, base }); } finally { await stopServer(child); }
}
const nbFileOf = (dataDir, id) => path.join(dataDir, "notebooks", `${id}.json`);
const trashFileOf = (dataDir, entry, suffix = ".json") => path.join(dataDir, "trash", entry + suffix);

// ======================================================================
// 一、保存版本号（PUT /api/notebooks/:id 可选带 rev）
// ======================================================================
test("保存版本号：带较旧 rev 的保存回 409 并带 code，笔记本文件逐字节不变；带较新或相同 rev 的照常保存，rev 记进笔记本", async () => withServer(async ({ dataDir, base }) => {
  const nb = (await call(base, "POST", "/api/notebooks", { purpose: "版本号", lang: "zh" })).data;
  const file = nbFileOf(dataDir, nb.id);
  assert.equal(Object.hasOwn(nb, "rev"), false, "新建的笔记本还没有版本号");

  assert.equal((await call(base, "PUT", `/api/notebooks/${nb.id}`, { rev: 5, title: "第 5 版" })).status, 200, "第一次带版本号：照常保存");
  assert.equal((await call(base, "GET", `/api/notebooks/${nb.id}`)).data.rev, 5, "rev 存进了笔记本，读取时带得回");
  const v5 = read(file);

  for (const body of [{ rev: 3, title: "旧内容" }, { rev: 4, pages: [{ items: [] }], log: [] }]) {
    const r = await call(base, "PUT", `/api/notebooks/${nb.id}`, body);
    assert.equal(r.status, 409, `rev=${body.rev} 比已存的旧：应回 409（实际 ${r.status} ${JSON.stringify(r.data)}）`);
    assert.equal(r.data.code, "stale_save");
    assert.doesNotMatch(String(r.data.error), TECH, "回给界面的是人话");
    assert.equal(read(file).equals(v5), true, "被拒的保存不改动笔记本文件（逐字节不变）");
  }
  const kept = (await call(base, "GET", `/api/notebooks/${nb.id}`)).data;
  assert.deepEqual([kept.title, kept.rev, kept.pages.length], ["第 5 版", 5, 1], "书上还是第 5 版的内容（没被旧的那份盖掉，页也没被清空）");

  assert.equal((await call(base, "PUT", `/api/notebooks/${nb.id}`, { rev: 5, title: "第 5 版（重发）" })).status, 200, "相同的 rev（同一份重发）不算旧");
  assert.equal((await call(base, "PUT", `/api/notebooks/${nb.id}`, { rev: 6, title: "第 6 版" })).status, 200, "较新的 rev 照常保存");
  const v6 = (await call(base, "GET", `/api/notebooks/${nb.id}`)).data;
  assert.deepEqual([v6.title, v6.rev], ["第 6 版", 6]);
}));

test("保存版本号：不带 rev 的保存与原先一致——照常成功、响应形状不变、不写入 rev、已有的 rev 原样保留", async () => withServer(async ({ dataDir, base }) => {
  const nb = (await call(base, "POST", "/api/notebooks", { purpose: "不带版本号", lang: "zh" })).data;
  const file = nbFileOf(dataDir, nb.id);
  const first = await call(base, "PUT", `/api/notebooks/${nb.id}`, { title: "甲" });
  assert.equal(first.status, 200);
  assert.deepEqual(Object.keys(first.data).sort(), ["ok", "updatedAt"], "响应形状不变");
  let book = (await call(base, "GET", `/api/notebooks/${nb.id}`)).data;
  assert.equal(book.title, "甲");
  assert.equal(Object.hasOwn(book, "rev"), false, "不带 rev 就不写入 rev");

  assert.equal((await call(base, "PUT", `/api/notebooks/${nb.id}`, { rev: 9, title: "乙" })).status, 200);
  assert.equal((await call(base, "PUT", `/api/notebooks/${nb.id}`, { title: "丙" })).status, 200, "不带 rev 的保存照常成功");
  book = (await call(base, "GET", `/api/notebooks/${nb.id}`)).data;
  assert.deepEqual([book.title, book.rev], ["丙", 9], "已有的 rev 原样保留，不做比较");
  assert.equal(JSON.parse(read(file)).rev, 9);
}));

test("保存版本号：rev 不是整数（文字 / 小数 / null / 布尔）回 400 的人话并带 code，笔记本文件不变", async () => withServer(async ({ dataDir, base }) => {
  const nb = (await call(base, "POST", "/api/notebooks", { purpose: "版本号不对", lang: "zh" })).data;
  const file = nbFileOf(dataDir, nb.id), was = read(file);
  for (const rev of ["5", 1.5, null, true]) {
    const r = await call(base, "PUT", `/api/notebooks/${nb.id}`, { rev, title: "不该存进去" });
    assert.equal(r.status, 400, `rev=${JSON.stringify(rev)} 应回 400（实际 ${r.status} ${JSON.stringify(r.data)}）`);
    assert.equal(r.data.code, "bad_rev");
    assert.doesNotMatch(String(r.data.error), TECH);
    assert.equal(read(file).equals(was), true, "笔记本文件逐字节不变");
  }
  const en = await (async () => { await call(base, "POST", "/api/config", { lang: "en" }); return call(base, "PUT", `/api/notebooks/${nb.id}`, { rev: "5" }); })();
  assert.equal(en.status, 400);
  assert.equal(en.data.error, "This save's version number isn't valid, so the notebook wasn't changed. Refresh the page and try again.", "英文界面下提示是英文");
}));

// ======================================================================
// 二、Key 与接口地址绑定（POST /api/config）
// ======================================================================
test("设置：换到别的主机而不带 Key 时回 400 并带 code，地址与 Key 都不变（配置文件逐字节不变），同请求里夹带的别的改动也不生效", async () => withServer(async ({ dataDir, base }) => {
  const configFile = path.join(dataDir, "config.json"), KEY = "sk-test-relay-key-0001";
  const saved = await call(base, "POST", "/api/config", { provider: "custom", apiKey: KEY, baseURL: "https://relay.invalid/v1/", model: "relay-model-x" });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const was = read(configFile);
  assert.equal(was.toString("utf8").includes(KEY), true, "前提：Key 已经存进配置");

  const r = await call(base, "POST", "/api/config", { provider: "custom", baseURL: "https://attacker.invalid/anthropic", lang: "zh", speed: "deep" });
  assert.equal(r.status, 400, `只改地址到别的主机：应回 400（实际 ${r.status} ${JSON.stringify(r.data)}）`);
  assert.equal(r.data.code, "baseurl_needs_key");
  assert.equal(r.data.error, "换了接口地址，请重新填写 Key");
  assert.equal(read(configFile).equals(was), true, "配置文件一字不动");
  const cfg = (await call(base, "GET", "/api/config")).data;
  assert.equal(cfg.providers.custom.baseURL, "https://relay.invalid", "地址还是原来的");
  assert.equal(cfg.providers.custom.hasKey, true, "Key 还在");
  assert.equal(cfg.speed, "fast", "同一请求里夹带的其他改动也不生效");
}));

test("设置：同一主机只是写法不同（带不带 /v1、末尾斜杠、大小写、默认端口、别的路径）不算换地址，照常保存", async () => withServer(async ({ base }) => {
  assert.equal((await call(base, "POST", "/api/config", { provider: "custom", apiKey: "sk-test-relay-key-0001", baseURL: "https://relay.invalid/v1/", model: "relay-model-x" })).status, 200);
  for (const baseURL of ["https://relay.invalid", "https://relay.invalid/v1", "https://relay.invalid/", "https://RELAY.invalid/v1/", "https://relay.invalid:443/v1", "https://relay.invalid/another-path"]) {
    const r = await call(base, "POST", "/api/config", { provider: "custom", baseURL, model: "relay-model-x" });
    assert.equal(r.status, 200, `${baseURL} 应照常保存（实际 ${r.status} ${JSON.stringify(r.data)}）`);
  }
  const cfg = (await call(base, "GET", "/api/config")).data;
  assert.equal(cfg.providers.custom.baseURL, "https://relay.invalid/another-path");
  assert.equal(cfg.providers.custom.hasKey, true);
}));

test("设置：带了新的 Key 就可以换主机；没存过 Key 的服务商改地址不拦；换服务商后给新服务商填 Key 照常；不带地址的请求永远不拦", async () => withServer(async ({ base }) => {
  assert.equal((await call(base, "POST", "/api/config", { provider: "custom", apiKey: "sk-test-relay-key-0001", baseURL: "https://relay.invalid", model: "relay-model-x" })).status, 200);
  const get = async () => (await call(base, "GET", "/api/config")).data;

  // 带了新的 Key：换到别的主机照常
  assert.equal((await call(base, "POST", "/api/config", { provider: "custom", baseURL: "https://attacker.invalid", apiKey: "sk-new-key-0002" })).status, 200);
  assert.equal((await get()).providers.custom.baseURL, "https://attacker.invalid");

  // 换到 minimax：它还没存过 Key，改地址不拦
  assert.equal((await call(base, "POST", "/api/config", { provider: "minimax", baseURL: "https://elsewhere.invalid/anthropic" })).status, 200);
  // 给新服务商填 Key 照常
  assert.equal((await call(base, "POST", "/api/config", { provider: "minimax", apiKey: "sk-mini-0003" })).status, 200);
  assert.equal((await get()).providers.minimax.hasKey, true);
  // 现在 minimax 存着 Key（登记在 elsewhere.invalid）：只把地址改回官方主机，同样要重新填 Key
  const back = await call(base, "POST", "/api/config", { provider: "minimax", baseURL: "https://api.minimax.io/anthropic" });
  assert.equal(back.status, 400);
  assert.equal(back.data.code, "baseurl_needs_key");
  assert.equal((await get()).providers.minimax.baseURL, "https://elsewhere.invalid/anthropic");
  // 不带地址的请求（只改别的设置）永远不拦
  assert.equal((await call(base, "POST", "/api/config", { provider: "minimax", effort: "high", lang: "en" })).status, 200);
  // 重新填 Key 后照常
  assert.equal((await call(base, "POST", "/api/config", { provider: "minimax", baseURL: "https://api.minimax.io/anthropic", apiKey: "sk-mini-0004" })).status, 200);
  assert.equal((await get()).providers.minimax.baseURL, "https://api.minimax.io/anthropic");
}));

test("设置：清空地址等于换回默认主机，同样要重新填 Key；旧格式（顶层的 apiKey）存过的 Key 也算；英文界面下的提示是英文", async () => {
  await withServer(async ({ dataDir, base }) => {
    const configFile = path.join(dataDir, "config.json");
    fs.writeFileSync(configFile, JSON.stringify({ provider: "anthropic", apiKey: "sk-legacy-0001", effort: "low", speed: "fast", lang: "zh" }));
    const was = read(configFile);
    const r = await call(base, "POST", "/api/config", { provider: "anthropic", baseURL: "https://relay.invalid" });
    assert.equal(r.status, 400, "旧格式里存的 Key 也绑在它原来的主机上");
    assert.equal(r.data.code, "baseurl_needs_key");
    assert.equal(read(configFile).equals(was), true, "配置文件一字不动");
    assert.equal((await call(base, "POST", "/api/config", { provider: "anthropic", baseURL: "https://relay.invalid", apiKey: "sk-anthropic-0002" })).status, 200, "带新 Key 照常");
    // 清空地址：从 relay.invalid 回到官方主机
    const cleared = await call(base, "POST", "/api/config", { provider: "anthropic", baseURL: "" });
    assert.equal(cleared.status, 400, "清空地址也是换主机");
    assert.equal(cleared.data.code, "baseurl_needs_key");
    assert.equal((await call(base, "POST", "/api/config", { provider: "anthropic", baseURL: "", apiKey: "sk-anthropic-0003" })).status, 200, "带新 Key 照常");
    assert.equal((await call(base, "GET", "/api/config")).data.providers.anthropic.baseURL, "");
  });
  await withServer(async ({ base }) => {
    assert.equal((await call(base, "POST", "/api/config", { provider: "custom", apiKey: "sk-test-relay-key-0001", baseURL: "https://relay.invalid", model: "relay-model-x" })).status, 200);
    const r = await call(base, "POST", "/api/config", { provider: "custom", baseURL: "https://attacker.invalid", lang: "en" });
    assert.equal(r.status, 400);
    assert.equal(r.data.code, "baseurl_needs_key");
    assert.equal(r.data.error, "The endpoint address changed. Please enter the API key again.", "英文界面下提示是英文");
    assert.equal((await call(base, "GET", "/api/config")).data.lang, "zh", "被拒的请求里夹带的语言切换也不生效");
  });
});

test("设置：Key 来自环境变量时（不在配置文件里）改地址不受这条限制，环境变量里的 Key 照常算已配", async () => withServer(async ({ dataDir, base }) => {
  const r = await call(base, "POST", "/api/config", { provider: "minimax", baseURL: "https://elsewhere.invalid/anthropic" });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cfg = (await call(base, "GET", "/api/config")).data;
  assert.equal(cfg.providers.minimax.baseURL, "https://elsewhere.invalid/anthropic");
  assert.equal(cfg.providers.minimax.hasKey, true, "环境变量里的 Key 照常算已配");
  assert.equal(fs.existsSync(path.join(dataDir, "config.json")), true);
  assert.equal(read(path.join(dataDir, "config.json")).toString("utf8").includes("sk-from-env"), false, "环境变量里的 Key 不落进配置文件");
}, { env: { MINIMAX_API_KEY: "sk-from-env-0001" } }));

// ======================================================================
// 三、服务端回收站
// ======================================================================
test("回收站：删除的笔记本整本挪进回收站（内容逐字节不变，另记原标题与删除时间），证据 / 掌握度快照 / 档案逐字节不变", async () => withServer(async ({ dataDir, base }) => {
  // 一本大笔记本：比浏览器本地存储放得下的还大——walk-05 里被永久删除的就是这种
  const nb = (await call(base, "POST", "/api/notebooks", { purpose: "一本大笔记本", lang: "zh" })).data;
  assert.equal((await call(base, "PUT", `/api/notebooks/${nb.id}`, { pages: [{ items: [{ t: "text", text: "x".repeat(6 * 1024 * 1024) }] }] })).status, 200);
  const file = nbFileOf(dataDir, nb.id), bytes = read(file);
  assert.ok(bytes.length > 5 * 1024 * 1024, `前提：这是一本大笔记本（实际 ${bytes.length} 字节）`);
  // 只追加 / 独立的三样：删除不得触碰
  const learner = path.join(dataDir, "learners", "local");
  fs.mkdirSync(learner, { recursive: true });
  const guarded = [path.join(learner, "evidence.jsonl"), path.join(learner, "mastery-history.json"), path.join(dataDir, "profile.json")];
  fs.writeFileSync(guarded[0], '{"kind":"evidence","id":"ev-1","notebookId":"nb-1","at":"2026-12-01T00:00:00.000Z"}\n');
  fs.writeFileSync(guarded[1], JSON.stringify({ version: 1, days: { "2026-12-19": {} } }, null, 2));
  fs.writeFileSync(guarded[2], JSON.stringify({ text: "本机档案", history: [], updatedAt: "2026-12-19T08:00:00.000Z" }, null, 2));
  const before = guarded.map(read);

  const t0 = Date.now();
  assert.deepEqual(await call(base, "DELETE", `/api/notebooks/${nb.id}`), { status: 200, data: { ok: true } });
  assert.equal(fs.existsSync(file), false, "书架上没有了");
  assert.equal((await call(base, "GET", `/api/notebooks/${nb.id}`)).status, 404);
  assert.equal((await call(base, "GET", "/api/notebooks")).data.some((b) => b.id === nb.id), false, "书架列表里也没有了");

  const trashDir = path.join(dataDir, "trash");
  const names = fs.readdirSync(trashDir).sort();
  assert.equal(names.length, 2, `回收站里一个条目两个文件：笔记本原文 + 一条记录（实际 ${names.join(", ")}）`);
  const content = names.find((n) => !n.endsWith(".meta.json"));
  assert.match(content, /^\d+-[a-z0-9-]+\.json$/i, "文件名 = 删除时刻 + 笔记本 id，只有安全字符");
  assert.equal(read(path.join(trashDir, content)).equals(bytes), true, "回收站里的内容与删除前逐字节一致");
  const meta = JSON.parse(read(path.join(trashDir, content.replace(/\.json$/, ".meta.json"))));
  assert.deepEqual([meta.notebookId, meta.title, meta.size], [nb.id, nb.title, bytes.length], "另记笔记本 id、原标题、大小");
  assert.ok(Math.abs(Date.parse(meta.deletedAt) - t0) < 60000, "删除时间");
  assert.deepEqual(guarded.map(read), before, "证据 / 掌握度快照 / 档案逐字节不变");
  assert.deepEqual(fs.readdirSync(learner), ["evidence.jsonl", "mastery-history.json"], "学习者目录里没有多出文件");
}));

test("回收站：列表给出条目 id、原标题、删除时间、大小（后删的在前）；恢复后笔记本回到书架，内容与删除前逐字节一致，条目消失", async () => withServer(async ({ dataDir, base }) => {
  const a = (await call(base, "POST", "/api/notebooks", { purpose: "甲本", lang: "zh" })).data;
  const b = (await call(base, "POST", "/api/notebooks", { purpose: "乙本", lang: "zh" })).data;
  assert.equal((await call(base, "PUT", `/api/notebooks/${b.id}`, { title: "乙本改过的标题" })).status, 200);
  const bytes = { [a.id]: read(nbFileOf(dataDir, a.id)), [b.id]: read(nbFileOf(dataDir, b.id)) };
  assert.equal((await call(base, "DELETE", `/api/notebooks/${a.id}`)).status, 200);
  assert.equal((await call(base, "DELETE", `/api/notebooks/${b.id}`)).status, 200);

  const r = await call(base, "GET", "/api/trash");
  assert.equal(r.status, 200, `列表接口应可用（实际 ${r.status} ${JSON.stringify(r.data)}）`);
  assert.ok(Array.isArray(r.data), "列表是个数组");
  assert.deepEqual(r.data.map((x) => x.notebookId), [b.id, a.id], "后删的在前");
  for (const x of r.data) {
    assert.match(x.id, /^\d+-[a-z0-9-]+$/i, "条目 id 只含安全字符");
    assert.deepEqual(Object.keys(x).sort(), ["deletedAt", "id", "notebookId", "size", "title"]);
    assert.equal(typeof x.title, "string");
    assert.ok(Number.isFinite(Date.parse(x.deletedAt)), "删除时间");
    assert.equal(typeof x.size, "number");
  }
  assert.equal(r.data[0].title, "乙本改过的标题", "删除那一刻的标题");
  assert.deepEqual(r.data.map((x) => x.size), [bytes[b.id].length, bytes[a.id].length]);

  const back = await call(base, "POST", `/api/trash/${r.data[1].id}/restore`);
  assert.deepEqual(back, { status: 200, data: { ok: true, notebookId: a.id } }, "恢复：回笔记本 id");
  assert.equal(read(nbFileOf(dataDir, a.id)).equals(bytes[a.id]), true, "恢复回来的内容与删除前逐字节一致");
  assert.equal(fs.existsSync(trashFileOf(dataDir, r.data[1].id)), false, "回收站里的那一份已移走");
  assert.equal(fs.existsSync(trashFileOf(dataDir, r.data[1].id, ".meta.json")), false, "记录一并清掉");
  const book = (await call(base, "GET", `/api/notebooks/${a.id}`)).data;
  assert.equal(book.title, "甲本");
  assert.equal((await call(base, "GET", "/api/notebooks")).data.some((x) => x.id === a.id), true, "书架列表里又有了");
  assert.deepEqual((await call(base, "GET", "/api/trash")).data.map((x) => x.id), [r.data[0].id], "列表里只剩没恢复的那条");
}));

test("回收站：书架上已有同 id 的笔记本时恢复回 409 并带 code，两边都不动；彻底删除一条后条目消失；不存在的条目回 404 的人话", async () => withServer(async ({ dataDir, base }) => {
  const a = (await call(base, "POST", "/api/notebooks", { purpose: "甲", lang: "zh" })).data;
  const b = (await call(base, "POST", "/api/notebooks", { purpose: "乙", lang: "zh" })).data;
  const fileA = nbFileOf(dataDir, a.id), bytesA = read(fileA);
  assert.equal((await call(base, "DELETE", `/api/notebooks/${a.id}`)).status, 200);
  assert.equal((await call(base, "DELETE", `/api/notebooks/${b.id}`)).status, 200);
  const list = (await call(base, "GET", "/api/trash")).data;
  const itemA = list.find((x) => x.notebookId === a.id), itemB = list.find((x) => x.notebookId === b.id);

  // 冲突：书架上又出现了一本同 id 的（比如从备份导入了）
  fs.writeFileSync(fileA, JSON.stringify({ id: a.id, title: "导入的那本", pages: [{ items: [] }], log: [] }, null, 2));
  const conflict = await call(base, "POST", `/api/trash/${itemA.id}/restore`);
  assert.equal(conflict.status, 409, `应回 409（实际 ${conflict.status} ${JSON.stringify(conflict.data)}）`);
  assert.equal(conflict.data.code, "restore_conflict");
  assert.equal(conflict.data.error, "书架上已经有这本笔记了，不能再恢复一次。想用回收站里的这一份替换它，请先删掉书架上的那一本。");
  assert.equal(read(fileA).includes("导入的那本"), true, "书架上那本没被覆盖");
  assert.equal(read(trashFileOf(dataDir, itemA.id)).equals(bytesA), true, "回收站里的那一份也没丢");
  // 英文界面：提示是英文
  await call(base, "POST", "/api/config", { lang: "en" });
  const en = await call(base, "POST", `/api/trash/${itemA.id}/restore`);
  assert.equal(en.status, 409);
  assert.equal(en.data.code, "restore_conflict");
  assert.equal(en.data.error, "This notebook is already back on the shelf, so it can't be restored again. To replace it with this copy, delete the one on the shelf first.");
  await call(base, "POST", "/api/config", { lang: "zh" });

  // 彻底删除另一条
  assert.deepEqual(await call(base, "DELETE", `/api/trash/${itemB.id}`), { status: 200, data: { ok: true } });
  assert.equal(fs.existsSync(trashFileOf(dataDir, itemB.id)), false, "笔记本原文删掉了");
  assert.equal(fs.existsSync(trashFileOf(dataDir, itemB.id, ".meta.json")), false, "记录也删掉了");
  assert.deepEqual((await call(base, "GET", "/api/trash")).data.map((x) => x.id), [itemA.id]);
  assert.equal(fs.existsSync(nbFileOf(dataDir, b.id)), false, "彻底删除不会把它放回书架");

  // 不存在的条目
  for (const [method, url] of [["POST", "/api/trash/1700000000000-nothing/restore"], ["DELETE", "/api/trash/1700000000000-nothing"]]) {
    const r = await call(base, method, url);
    assert.equal(r.status, 404, `${method} ${url} 应回 404（实际 ${r.status}）`);
    assert.doesNotMatch(String(r.data.error), TECH);
  }

  // 同一本笔记删两次 = 回收站里两条（条目 id 各不相同）：先恢复的那条回书架之后，另一条再恢复就冲突
  assert.equal((await call(base, "DELETE", `/api/notebooks/${a.id}`)).status, 200, "书架上那本删掉，进回收站成了新的一条");
  const two = (await call(base, "GET", "/api/trash")).data.map((x) => x.id);
  assert.equal(two.length, 2);
  assert.equal(new Set(two).size, 2, "两条的条目 id 不同");
  assert.deepEqual(await call(base, "POST", `/api/trash/${itemA.id}/restore`), { status: 200, data: { ok: true, notebookId: a.id } });
  assert.equal(read(fileA).equals(bytesA), true, "恢复的是当初删的那一份");
  assert.equal((await call(base, "POST", `/api/trash/${two[0]}/restore`)).status, 409, "另一条与书架上这本冲突");
  assert.deepEqual((await call(base, "GET", "/api/trash")).data.map((x) => x.id), [two[0]]);
}));

test("回收站：删除不存在的笔记本 id 仍回 200 {ok:true}，回收站里不多出条目；还没有回收站时列表是空数组", async () => withServer(async ({ dataDir, base }) => {
  assert.deepEqual(await call(base, "GET", "/api/trash"), { status: 200, data: [] });
  assert.deepEqual(await call(base, "DELETE", "/api/notebooks/no-such-notebook"), { status: 200, data: { ok: true } });
  assert.deepEqual(await call(base, "DELETE", "/api/notebooks/no-such-notebook"), { status: 200, data: { ok: true } });
  assert.deepEqual(await call(base, "GET", "/api/trash"), { status: 200, data: [] });
  assert.equal(fs.existsSync(path.join(dataDir, "trash")), false, "没有东西可放时不必建回收站目录");
}));

test("回收站：路径穿越的条目 id 回 400 的人话，回收站外的文件不受影响", async () => withServer(async ({ dataDir, base }) => {
  const configFile = path.join(dataDir, "config.json"), profileFile = path.join(dataDir, "profile.json");
  fs.writeFileSync(configFile, JSON.stringify({ provider: "minimax", lang: "zh", keys: {}, models: {}, baseURLs: {} }));
  fs.writeFileSync(profileFile, JSON.stringify({ text: "档案", history: [] }));
  const was = [read(configFile), read(profileFile)];
  for (const bad of ["..%2F..%2Fconfig.json", "..%5C..%5Cconfig.json", "..%2Fprofile", "%2e%2e%2fconfig", "x.y", "a%20b", "%00"]) {
    for (const [method, suffix] of [["DELETE", ""], ["POST", "/restore"]]) {
      const r = await call(base, method, `/api/trash/${bad}${suffix}`);
      assert.equal(r.status, 400, `${method} /api/trash/${bad}${suffix} 应回 400（实际 ${r.status}）`);
      assert.doesNotMatch(String(r.data.error), TECH);
    }
  }
  assert.deepEqual([read(configFile), read(profileFile)], was, "回收站外的文件一个字节没动");
  assert.equal(fs.existsSync(path.join(dataDir, "trash")), false, "被拒的请求不建回收站目录");
  // 笔记本那条路照旧：带分隔符 / 点的 id 进不了路由，同样删不到别的文件
  for (const bad of ["..%2F..%2Fconfig", "..%5C..%5Cconfig", "config.json"]) {
    const r = await call(base, "DELETE", `/api/notebooks/${bad}`);
    assert.ok(r.status >= 400, `${bad} 不该当成成功（实际 ${r.status}）`);
  }
  assert.deepEqual([read(configFile), read(profileFile)], was);
}));

test("回收站：超过 30 天的条目在访问回收站（列表 / 恢复 / 彻底删除）时被清理，30 天内的保留", async () => {
  const trash = await import("../lib/trash.mjs");
  const store = await import("../lib/store.mjs");
  const now = new Date("2026-12-26T10:00:00.000Z");
  const put = (id, title) => store.writeJson(store.nbFile(id), { id, title, pages: [{ items: [] }], log: [] });
  put("nb-old", "31 天前删的"); trash.trashAdd("nb-old", { now: new Date(+now - 31 * DAY) });
  put("nb-edge", "正好 30 天"); trash.trashAdd("nb-edge", { now: new Date(+now - 30 * DAY) });
  put("nb-fresh", "昨天的"); trash.trashAdd("nb-fresh", { now: new Date(+now - 1 * DAY) });
  assert.deepEqual(trash.trashList({ now }).map((x) => x.notebookId), ["nb-fresh", "nb-edge"], "31 天前的清掉；正好 30 天与昨天的留着");
  assert.equal(fs.readdirSync(trash.TRASH_DIR).some((n) => n.includes("nb-old")), false, "过期的条目连记录一起清掉");
  const old = `${+now - 31 * DAY}-nb-old`;
  assert.throws(() => trash.trashRestore(old, { now }), (e) => e.status === 404, "清理之后再恢复：条目已经不在");
  assert.throws(() => trash.trashRemove(old, { now }), (e) => e.status === 404, "清理之后再彻底删除：同样不在");
  assert.equal(fs.existsSync(store.nbFile("nb-old")), false, "清理不会把它放回书架：过期的条目是彻底清掉");

  // 经接口访问同样会清理：这个服务用的是同一个数据目录
  put("nb-old2", "又一条过期的"); trash.trashAdd("nb-old2", { now: new Date(Date.now() - 40 * DAY) });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: PROC_DATA, vaultDir: copyVault() });
  await waitReady(child);
  try {
    const r = await call(base, "GET", "/api/trash");
    assert.equal(r.status, 200);
    assert.equal(r.data.some((x) => x.notebookId === "nb-old2"), false, "过期的条目被顺手清掉，列表里看不到");
    assert.equal(fs.readdirSync(trash.TRASH_DIR).some((n) => n.includes("nb-old2")), false, "文件也没了");
    assert.equal(r.data.some((x) => x.notebookId === "nb-fresh"), true, "保留期内的照常列出");
  } finally { await stopServer(child); }
});

test("回收站：清理过期条目失败不影响这次访问（列表照常返回），原因只进 console", async () => {
  const trash = await import("../lib/trash.mjs");
  const store = await import("../lib/store.mjs");
  const now = new Date();
  const put = (id, title) => store.writeJson(store.nbFile(id), { id, title, pages: [{ items: [] }], log: [] });
  put("nb-stuck", "删不掉的过期条目"); trash.trashAdd("nb-stuck", { now: new Date(+now - 40 * DAY) });
  put("nb-ok", "新的"); trash.trashAdd("nb-ok", { now });
  const realRm = fs.rmSync, realWarn = console.warn;
  let blocked = 0; const warnings = [];
  fs.rmSync = (p, ...rest) => { if (String(p).includes("nb-stuck")) { blocked++; throw Object.assign(new Error("busy-marker"), { code: "EPERM" }); } return realRm(p, ...rest); };
  console.warn = (...a) => { if (String(a[0]).includes("回收站")) warnings.push(a.map(String).join(" ")); else realWarn(...a); };
  try {
    // 进程内的数据目录与上一条用例共用：只看这一条自己放进去的两本
    const list = trash.trashList({ now }).map((x) => x.notebookId).filter((id) => id === "nb-ok" || id === "nb-stuck");
    assert.deepEqual(list, ["nb-ok", "nb-stuck"], "这次访问照常完成；清不掉的那条如实列着");
    assert.ok(blocked >= 2, `确实试着删了（笔记本原文 + 记录各一次，实际 ${blocked} 次）`);
  } finally { fs.rmSync = realRm; console.warn = realWarn; }
  assert.ok(warnings.some((w) => w.includes("busy-marker")), "原因记进 console");
});

// ======================================================================
// 四、新建笔记本的标题按语言截断
// ======================================================================
test("标题：没给标题时取「目的」的开头——英文 48 个字符内、断在词边界；中文 24 个字内；断不开就硬截；显式给了标题照旧", async () => withServer(async ({ base }) => {
  const make = async (body) => { const r = await call(base, "POST", "/api/notebooks", body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.title; };
  const en = "Why does salt dissolve but oil stays separate when you mix them together in a bowl?";
  assert.equal(await make({ purpose: en, lang: "en" }), "Why does salt dissolve but oil stays separate", "英文：48 个字符内，断在词边界");
  assert.equal(await make({ purpose: "Why does salt dissolve but oil stays separate?", lang: "en" }), "Why does salt dissolve but oil stays separate?", "没超过上限就一字不动");
  assert.equal(await make({ purpose: "a".repeat(60), lang: "en" }), "a".repeat(48), "断不开就硬截到 48");
  assert.equal(await make({ purpose: "ab " + "x".repeat(60), lang: "en" }), ("ab " + "x".repeat(60)).slice(0, 48), "词边界离上限太远：硬截");
  const zh = "为什么盐会溶解而油不会？把它们混在一起会怎样，谁来解释一下";
  assert.equal(await make({ purpose: zh, lang: "zh" }), "为什么盐会溶解而油不会？把它们混在一起会怎样", "中文：24 个字内，断在标点处");
  assert.equal(await make({ purpose: "长".repeat(50), lang: "zh" }), "长".repeat(24), "中文断不开就硬截到 24");
  assert.equal(await make({ purpose: en, lang: "zh" }), "Why does salt dissolve but oil stays separate", "按文字本身定上限：中文界面下的英文目的也按 48");
  assert.equal(await make({ purpose: zh, lang: "en" }), "为什么盐会溶解而油不会？把它们混在一起会怎样", "英文界面下的中文目的也按 24");
  assert.equal(await make({ purpose: zh, title: "我的标题", lang: "zh" }), "我的标题", "显式给了标题照旧");
}));

// ======================================================================
// 五、server-15 的小项：标题 / 「为什么想学」/「想学到多深」不是文字
// ======================================================================
test("新建 / 保存：标题、「为什么想学」、「想学到多深」不是文字时回 400 的人话并指出是哪一项，不留半截结果；留空照常；书上已有的旧数据不挡保存", async () => withServer(async ({ dataDir, base }) => {
  // 新建：以前这里冒的是程序自己的错（500）
  for (const [body, word] of [[{ title: 5 }, "标题"], [{ motivation: ["好奇"] }, "为什么想学"], [{ depth: {} }, "想学到多深"]]) {
    const r = await call(base, "POST", "/api/notebooks", { purpose: "不是文字", lang: "zh", ...body });
    assert.equal(r.status, 400, `${JSON.stringify(body)} 应回 400（实际 ${r.status} ${JSON.stringify(r.data)}）`);
    assert.ok(String(r.data.error).includes(word), "指出是哪一项");
    assert.doesNotMatch(String(r.data.error), TECH);
    assert.equal((await call(base, "GET", "/api/notebooks")).data.length, 0, "不留半本笔记本");
  }
  // 留空可以：新建那一页没填的可选项，界面送来的就是空
  const ok = await call(base, "POST", "/api/notebooks", { purpose: "留空", title: null, motivation: null, depth: null, lang: "zh" });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual([ok.data.title, ok.data.motivation, ok.data.depth], ["留空", "", ""]);
  const en = await call(base, "POST", "/api/notebooks", { purpose: "x", depth: 3, lang: "en" });
  assert.equal(en.status, 400);
  assert.equal(en.data.error, "One of the notebook's details (how deep to go) isn't text, so the notebook wasn't created. Go back to the new-notebook page and enter it again.");

  // 保存：以前原样存进去，之后书架上就乱了
  const nb = ok.data, file = nbFileOf(dataDir, nb.id), was = read(file);
  for (const [body, word] of [[{ title: 5 }, "标题"], [{ motivation: 7, log: [] }, "为什么想学"], [{ depth: false }, "想学到多深"]]) {
    const r = await call(base, "PUT", `/api/notebooks/${nb.id}`, body);
    assert.equal(r.status, 400, `${JSON.stringify(body)} 应回 400（实际 ${r.status} ${JSON.stringify(r.data)}）`);
    assert.ok(String(r.data.error).includes(word), "指出是哪一项");
    assert.equal(read(file).equals(was), true, "被拒的保存不改动笔记本文件");
  }
  assert.equal((await call(base, "PUT", `/api/notebooks/${nb.id}`, { motivation: null, depth: null })).status, 200, "留空照常");
  await call(base, "POST", "/api/config", { lang: "en" });
  const en2 = await call(base, "PUT", `/api/notebooks/${nb.id}`, { title: ["x"] });
  assert.equal(en2.data.error, "One of the notebook's details (title) isn't text, so the notebook wasn't saved. Refresh the page and try again.");
  await call(base, "POST", "/api/config", { lang: "zh" });
  // 书上已有的旧数据（早先被存成数字的标题）原样送回来时不挡：否则这本笔记就再也存不了
  const legacy = JSON.parse(read(file));
  legacy.title = 5;
  fs.writeFileSync(file, JSON.stringify(legacy, null, 2));
  assert.equal((await call(base, "PUT", `/api/notebooks/${nb.id}`, { title: 5, purpose: "改了目的" })).status, 200, "旧数据原样送回：照常保存");
  assert.equal((await call(base, "GET", `/api/notebooks/${nb.id}`)).data.purpose, "改了目的");
}));
