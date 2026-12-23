// 「连不上服务」的兜底（修地图页「加载失败：Failed to fetch」）。四件事：
//   ① P0 页面共用的 api()：连不上时只读请求自动重试两次，仍连不上才报错，报的是学习者语言（中英都给）；
//   ② errMsg() / loadFailedBox()：浏览器与代码的原始报错不进界面，失败处给一句人话加「重试」；
//   ③ 服务端 readBody：请求体远超上限时读完再回 413，客户端拿得到那句人话（原先超限较多时连接直接被掐断）；
//   ④ 页面源码里不再有把 e.message 直接显示出来的写法。
// 起服务的用例照 test/red-lines.test.mjs 的写法——临时数据目录 + vault 副本 + 随机端口，不碰真实 data/ 与 vault/。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { api, errMsg, loadFailedBox } from "../public/p0-ui.js";
import { STR, setLang } from "../public/i18n-p0.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const realFetch = globalThis.fetch;
const withFetch = (impl, fn) => { globalThis.fetch = impl; return fn().finally(() => { globalThis.fetch = realFetch; }); };
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
const refuse = () => new TypeError("Failed to fetch");
const offlineZh = (e) => e.offline === true && e.message === STR.zh["err.offline"] && !/fetch|network|error/i.test(e.message);

test("api: 连不上时只读请求自动重试两次，仍连不上才报一句人话（中英都给，带下一步）", async () => {
  setLang("zh");
  let n = 0;
  await withFetch(() => { n++; return Promise.reject(refuse()); }, async () => {
    await assert.rejects(api("/api/graph"), offlineZh);
  });
  assert.equal(n, 3, "一共试了 3 次（1 次 + 重试 2 次）");
  assert.match(STR.zh["err.offline"], /启动Dynabook\.bat/, "中文写明下一步：先双击启动文件");
  setLang("en"); n = 0;
  await withFetch(() => { n++; return Promise.reject(refuse()); }, async () => {
    await assert.rejects(api("/api/graph"), (e) => e.offline === true && e.message === STR.en["err.offline"]);
  });
  assert.equal(n, 3);
  assert.equal(/[\u4e00-\u9fff]/.test(STR.en["err.offline"]), false, "英文界面的这句话不含中文");
  setLang("zh");
});

test("api: 瞬断一次感觉不到；会改数据的请求、HTTP 报错、调用方取消都不重试", async () => {
  let n = 0;
  await withFetch(() => (++n === 1 ? Promise.reject(refuse()) : Promise.resolve(json(200, { ok: 1, nodes: [] }))), async () => {
    assert.deepEqual(await api("/api/graph"), { ok: 1, nodes: [] });
  });
  assert.equal(n, 2, "第一次连不上，重试一次就成功");
  n = 0;
  await withFetch(() => { n++; return Promise.reject(refuse()); }, async () => {
    await assert.rejects(api("/api/evidence/confirm", { method: "POST", body: { a: 1 } }), offlineZh);
  });
  assert.equal(n, 1, "POST 不重试（不知道上一次有没有生效）");
  n = 0;
  await withFetch(() => { n++; return Promise.resolve(json(500, { error: "boom" })); }, async () => {
    await assert.rejects(api("/api/graph"), (e) => e.message === STR.zh["err.requestFailed"] && e.status === 500 && !e.offline);
  });
  assert.equal(n, 1, "服务端明确报错不属于连不上，不重试");
  n = 0;
  await withFetch(() => { n++; return Promise.reject(new DOMException("The user aborted a request.", "AbortError")); }, async () => {
    await assert.rejects(api("/api/graph", { signal: new AbortController().signal }), (e) => e.name === "AbortError");
  });
  assert.equal(n, 1, "调用方自己取消的不归这里管");
});

test("api: 响应读到一半断了算连不上（只读请求会重试）；读完了但不是 JSON 照旧当空内容", async () => {
  let n = 0;
  const broken = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"ok":')); c.error(new TypeError("network error")); } }), { status: 200 });
  await withFetch(() => (++n === 1 ? Promise.resolve(broken()) : Promise.resolve(json(200, { ok: true }))), async () => {
    assert.deepEqual(await api("/api/graph"), { ok: true });
  });
  assert.equal(n, 2);
  await withFetch(() => Promise.resolve(new Response("not json", { status: 200 })), async () => {
    assert.equal(await api("/api/graph"), null);
  });
});

test("errMsg: 页面自己的报错原样用；浏览器 / 代码原始报错换成人话，原文进 console", () => {
  setLang("zh");
  assert.equal(errMsg(new Error("文件太大，无法导入。")), "文件太大，无法导入。");
  const warnings = [], orig = console.warn;
  console.warn = (...a) => warnings.push(a.map(String).join(" "));
  try {
    const raws = [new TypeError("Failed to fetch"), new DOMException("The user aborted a request.", "AbortError"), new SyntaxError("Unexpected token <"), "Failed to fetch"];
    for (const raw of raws) assert.equal(errMsg(raw), STR.zh["err.unexpected"]);
    assert.equal(warnings.length, raws.length, "每条原始报错都进了 console");
    assert.ok(warnings.some((w) => w.includes("Failed to fetch")));
  } finally { console.warn = orig; }
  assert.doesNotMatch(STR.zh["err.unexpected"] + STR.en["err.unexpected"], /fetch|TypeError|aborted|Cannot/i);
});

test("loadFailedBox: 一句话加「重试」；连不上时那句话不套「加载失败：」，点重试会重新取", () => {
  // 最小的假 DOM：只记录标签、类名、子节点与文字，够看出「显示了什么」
  const document = {
    createElement: (tag) => ({
      tag, children: [], className: "", attrs: {}, text: "", nodeType: 1,
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(ev, fn) { this.on = fn; },
      append(...xs) { this.children.push(...xs); },
      set textContent(v) { this.text = v; },
      get textContent() { return this.text + this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); },
    }),
    createTextNode: (s) => s,
    documentElement: {},
  };
  globalThis.document = document;
  try {
    setLang("zh");
    let retried = 0;
    const box = loadFailedBox("map.loadFailed", Object.assign(new Error(STR.zh["err.offline"]), { offline: true }), () => { retried++; });
    assert.equal(box.className, "empty load-failed");
    assert.equal(box.children[0].textContent, STR.zh["err.offline"], "连不上：直接说下一步，不套「加载失败：」");
    const btn = box.children[1];
    assert.equal(btn.tag, "button");
    assert.equal(btn.textContent, STR.zh["common.retry"]);
    assert.equal(btn.attrs.type, "button");
    btn.on();
    assert.equal(retried, 1);
    const box2 = loadFailedBox("map.loadFailed", new TypeError("Cannot read properties of null (reading 'nodes')"));
    assert.equal(box2.children[0].textContent, STR.zh["map.loadFailed"](STR.zh["err.unexpected"]), "其它失败：一句话是人话，浏览器原始报错不出现");
    setLang("en");
    const box3 = loadFailedBox("map.loadFailed", Object.assign(new Error(STR.en["err.offline"]), { offline: true }), () => {});
    assert.equal(box3.children[0].textContent, STR.en["err.offline"]);
    assert.equal(box3.children[1].textContent, STR.en["common.retry"]);
  } finally { delete globalThis.document; setLang("zh"); }
});

test("页面源码：不再把浏览器原始报错直接显示出来（地图 / 教师 / 笔记本 / 引导课 / 自由实验室）", () => {
  const src = (f) => fs.readFileSync(path.join(PUBLIC, f), "utf8");
  const withoutLogs = (s) => s.replace(/console\.(warn|error|log|info)\([^;]*?\);?/g, "");   // 写进 console 的不算「显示出来」
  for (const f of ["map.js", "teacher.js"]) assert.doesNotMatch(withoutLogs(src(f)), /\.message\b/, `${f}：除 console 之外不许再直接用 .message`);
  const app = src("app.js"), guide = src("guide.js");
  assert.doesNotMatch(app, /toast\((?:t\("[A-Za-z]+",\s*)?\w+\.message/, "app.js：toast 里不许直接放 e.message");
  assert.doesNotMatch(app, /failed = [a-z]\.message/, "app.js：状态栏里不许直接放 catch 到的 e.message（服务端随流给的人话 failed = data.message 不在此列）");
  assert.doesNotMatch(guide, /error\s*=\s*\w+\.message/, "guide.js：提示条里不许直接放 e.message");
  // 连不上服务这句话三处页面各有一份（笔记本页、引导课、自由实验室），地图 / 教师端走 i18n-p0 的 err.offline
  assert.match(app, /failed to fetch\|fetch failed/i);
  assert.match(src("studio.js"), /failed to fetch/i);
  assert.match(guide, /instanceof TypeError/);
  for (const k of ["err.offline", "err.unexpected", "common.retry", "diag.errNetwork"]) assert.ok(STR.zh[k] && STR.en[k], `${k} 中英都给`);
});

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("server start timeout: " + out)); }, 10000);
    const onData = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(child); } };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); } });
  });
}
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}
const post = (base, urlPath, body) => fetch(base + urlPath, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(30000) })
  .then(async (r) => ({ status: r.status, data: await r.json() }), (e) => ({ status: 0, failure: e }));

test("服务端：请求体远超上限时回 413 那句人话，而不是掐断连接；上限没有放松，服务照常", async () => {
  const dataDir = tmp("dynabook-oversize-"), vaultDir = tmp("dynabook-oversize-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = await startServer(port, dataDir, vaultDir);
  try {
    // 上限 64KB 的端点；2MB 在修复前是 ECONNRESET（浏览器里显示成 Failed to fetch）
    const big = await post(base, "/api/evidence/confirm", JSON.stringify({ evidenceId: "e1", decision: "confirm", note: "p".repeat(2 * 1024 * 1024) }));
    assert.equal(big.status, 413, "客户端应收到 413 本身：" + JSON.stringify(big).slice(0, 200));
    assert.equal(big.data.error, "一次发来的内容太多了");
    assert.doesNotMatch(big.data.error, /\d{3}|bytes|limit|payload|413/i, "人话里不带技术细节");
    const justOver = await post(base, "/api/evidence/confirm", JSON.stringify({ evidenceId: "e1", decision: "confirm", note: "p".repeat(70 * 1024) }));
    assert.equal(justOver.status, 413, "刚超限同样拒绝");
    // 没超限的照常走业务校验（这里的证据 id 不存在，所以是 404；关键是没被当成超限）
    const under = await post(base, "/api/evidence/confirm", JSON.stringify({ evidenceId: "e1", decision: "confirm", note: "p".repeat(60 * 1024) }));
    assert.equal(under.status, 404, "没超限的照常处理");
    assert.notEqual(under.data?.error, "一次发来的内容太多了");
    assert.equal((await fetch(base + "/api/config")).status, 200, "服务还在");
  } finally {
    await stopServer(child);
    for (const d of [dataDir, vaultDir]) fs.rmSync(d, { recursive: true, force: true });
  }
});
