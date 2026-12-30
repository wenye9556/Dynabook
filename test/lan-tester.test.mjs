// 局域网测试收集（M7）：登录页可选「测试者代号」→ cookie → 笔记本 / 交互事件打标签；
// 同一台服务器上不同测试者只看见自己书架上的本子与回收站；本机主人（没有 tester cookie）看全部。
// 真起服务的用例照 test/polish-settings-trash.test.mjs：临时数据目录 + vault 副本 + 随机端口，不碰真实 data/。
import assert from "node:assert/strict";
import test, { after } from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scratch = [];
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); scratch.push(d); return d; };
after(() => { for (const d of scratch) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 进程内用例的环境（必须在动态导入 lib/ 之前）
const PROC_DATA = tmp("dynabook-lan-tester-");
process.env.DYNA_DATA_DIR = PROC_DATA;
process.env.DYNA_VAULT_DIR = path.join(PROC_DATA, "vault");
process.env.DYNA_LAN = "1";
for (const k of ["MINIMAX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DEEPSEEK_API_KEY", "DYNA_API_KEY", "DYNA_WIFI_ADDRESS"]) delete process.env[k];

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
function copyVault() {
  const d = tmp("dynabook-lan-vault-");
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
async function call(base, method, urlPath, body, cookie) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + urlPath, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
async function withServer(fn) {
  const dataDir = tmp("dynabook-lan-srv-");
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir, vaultDir: copyVault() });
  await waitReady(child);
  try { await fn({ dataDir, base }); } finally { await stopServer(child); }
}

test("M7 测试者代号：清理规则只留字母数字汉字空格下划线连字符，最多 24 字", async () => {
  const { cleanTester, testerOf } = await import("../lib/lan.mjs");
  assert.equal(cleanTester("小明_01"), "小明_01");
  assert.equal(cleanTester("  <b>张三</b> "), "b张三b");
  assert.equal(cleanTester("a/b\\c?d"), "abcd");
  assert.equal(cleanTester("x".repeat(40)).length, 24);
  assert.equal(cleanTester(undefined), "");
  assert.equal(testerOf({ headers: { cookie: "dyna_lan=abc; dyna_tester=" + encodeURIComponent("小明") } }), "小明");
  assert.equal(testerOf({ headers: {} }), "");
});

test("M7 局域网登录页：填代号才多发一个 dyna_tester cookie，口令错 / 没填代号时行为不变", async () => {
  const lan = await import("../lib/lan.mjs");
  assert.equal(lan.LAN, true);
  const fakeReq = (ip, body) => ({ socket: { remoteAddress: ip }, headers: { cookie: "" }, method: "POST", async *[Symbol.asyncIterator]() { yield Buffer.from(body); } });
  const fakeRes = () => { const r = { status: null, body: "", writeHead(s, h) { r.status = s; r.headers = h; }, end(b) { r.body += b ?? ""; } }; return r; };
  const code = lan.lanCode();
  // 没填代号：Set-Cookie 仍是单个字符串（与旧行为一致）
  const r1 = fakeRes();
  assert.equal(await lan.lanGate(fakeReq("192.168.9.1", "code=" + code), r1, new URL("http://host/__login")), false);
  assert.equal(r1.status, 303);
  assert.equal(typeof r1.headers["Set-Cookie"], "string");
  assert.match(r1.headers["Set-Cookie"], /^dyna_lan=/);
  // 填了代号：两个 cookie，代号进 dyna_tester
  const r2 = fakeRes();
  assert.equal(await lan.lanGate(fakeReq("192.168.9.2", "code=" + code + "&tester=" + encodeURIComponent("小红")), r2, new URL("http://host/__login")), false);
  assert.equal(r2.status, 303);
  assert.ok(Array.isArray(r2.headers["Set-Cookie"]));
  assert.match(r2.headers["Set-Cookie"][0], /^dyna_lan=/);
  assert.match(r2.headers["Set-Cookie"][1], /^dyna_tester=/);
  assert.equal(lan.testerOf({ headers: { cookie: r2.headers["Set-Cookie"][1].split(";")[0] } }), "小红");
  // 登录页有可选的代号输入框
  const page = fakeRes();
  assert.equal(await lan.lanGate({ socket: { remoteAddress: "192.168.9.3" }, headers: {}, method: "GET" }, page, new URL("http://host/")), false);
  assert.match(page.body, /name="tester"/);
});

test("M7 打标签与隔离：笔记本 / 交互事件带 tester；不同测试者只看自己的书架与回收站；本机主人看全部", async () => {
  await withServer(async ({ dataDir, base }) => {
    const alice = "dyna_tester=" + encodeURIComponent("alice"), bob = "dyna_tester=" + encodeURIComponent("bob");
    const a = (await call(base, "POST", "/api/notebooks", { purpose: "甲的本子", lang: "zh" }, alice)).data;
    const b = (await call(base, "POST", "/api/notebooks", { purpose: "乙的本子", lang: "zh" }, bob)).data;
    assert.equal(a.tester, "alice");
    assert.equal(b.tester, "bob");
    // 落盘也有 tester
    const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, "notebooks", a.id + ".json"), "utf8"));
    assert.equal(onDisk.tester, "alice");
    // 书架：各自只看自己的；本机主人看全部
    assert.deepEqual((await call(base, "GET", "/api/notebooks", undefined, alice)).data.map((x) => x.id), [a.id]);
    assert.deepEqual((await call(base, "GET", "/api/notebooks", undefined, bob)).data.map((x) => x.id), [b.id]);
    assert.equal((await call(base, "GET", "/api/notebooks")).data.length, 2);
    // 单本：别人的读 / 改 / 删都按不存在处理
    assert.equal((await call(base, "GET", "/api/notebooks/" + a.id, undefined, bob)).status, 404);
    assert.equal((await call(base, "PUT", "/api/notebooks/" + a.id, { title: "被乙改了" }, bob)).status, 404);
    assert.equal((await call(base, "DELETE", "/api/notebooks/" + a.id, undefined, bob)).status, 404);
    assert.equal((await call(base, "GET", "/api/notebooks/" + a.id, undefined, alice)).data.title, "甲的本子");
    // 保存不会把 tester 冲掉
    assert.equal((await call(base, "PUT", "/api/notebooks/" + a.id, { title: "甲改了标题", tester: "bob" }, alice)).status, 200);
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "notebooks", a.id + ".json"), "utf8"));
    assert.equal(saved.tester, "alice");
    assert.equal(saved.title, "甲改了标题");
    // 交互事件：写入带 tester；查询按 tester 过滤
    assert.equal((await call(base, "POST", "/api/interaction", { events: [{ kind: "type", chars: 3 }, { kind: "ink_burst", strokes: 1, pointerType: "mouse" }] }, alice)).status, 200);
    const raw = fs.readFileSync(path.join(dataDir, "learners", "local", "interaction.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(raw.length, 2);
    assert.ok(raw.every((e) => e.tester === "alice"));
    assert.equal((await call(base, "GET", "/api/interaction", undefined, alice)).data.events.length, 2);
    assert.equal((await call(base, "GET", "/api/interaction", undefined, bob)).data.events.length, 0);
    assert.equal((await call(base, "GET", "/api/interaction")).data.events.length, 2, "本机主人看全部");
    // 回收站：各自只看自己删的；恢复 / 彻底删除别人的条目按不存在处理
    const lesson = (await call(base, "POST", "/api/notebooks", { purpose: "甲的历史课", lang: "zh", lessonSpec: { subject: "history", scriptVersion: "r3", createId: "a1b2c3d4" } }, alice)).data;
    assert.equal(lesson.tester, "alice");
    assert.equal((await call(base, "GET", `/api/notebooks/${lesson.id}?lessonReader=1`, undefined, alice)).status, 200);
    assert.equal((await call(base, "GET", `/api/notebooks/${lesson.id}?lessonReader=1`, undefined, bob)).status, 404, "别人的共笔课也看不见");
    assert.equal((await call(base, "DELETE", "/api/notebooks/" + lesson.id, undefined, alice)).status, 200);
    assert.equal((await call(base, "DELETE", "/api/notebooks/" + a.id, undefined, alice)).status, 200);
    const trashA = (await call(base, "GET", "/api/trash", undefined, alice)).data;
    assert.equal(trashA.length, 2);
    assert.deepEqual(Object.keys(trashA[0]).sort(), ["deletedAt", "id", "notebookId", "size", "title"], "列表字段形状不变");
    assert.deepEqual((await call(base, "GET", "/api/trash", undefined, bob)).data, []);
    assert.equal((await call(base, "GET", "/api/trash")).data.length, 2);
    assert.equal((await call(base, "POST", `/api/trash/${trashA[0].id}/restore`, {}, bob)).status, 404);
    assert.equal((await call(base, "DELETE", `/api/trash/${trashA[0].id}`, undefined, bob)).status, 404);
    assert.equal((await call(base, "POST", `/api/trash/${trashA[0].id}/restore`, {}, alice)).status, 200);
    assert.equal((await call(base, "GET", "/api/notebooks/" + a.id, undefined, alice)).data.tester, "alice");
  });
});

test("M8 公网隧道：只放行 DYNA_PUBLIC_HOST，且强制口令门；HTTPS 来源写请求放行；CF 来源 IP 用于节流", async () => {
  const lan = await import("../lib/lan.mjs");
  const httpLib = await import("../lib/http.mjs");
  const old = process.env.DYNA_PUBLIC_HOST;
  process.env.DYNA_PUBLIC_HOST = "demo.trycloudflare.com";
  try {
    const req = (host, ip = "127.0.0.1", extra = {}) => ({ socket: { remoteAddress: ip }, headers: { host, ...extra }, method: "GET" });
    assert.equal(lan.isTunnel(req("demo.trycloudflare.com")), true);
    assert.equal(lan.isTunnel(req("DEMO.trycloudflare.com:443")), true);
    assert.equal(lan.isTunnel(req("evil.example")), false);
    // 隧道请求从回环进来也不按本机放行：没 cookie 回 401
    const r1 = { status: null, body: "", writeHead(s) { this.status = s; }, end(b) { this.body += b ?? ""; } };
    assert.equal(await lan.lanGate(req("demo.trycloudflare.com"), r1, new URL("http://demo.trycloudflare.com/api/config")), false);
    assert.equal(r1.status, 401);
    // 正常本机请求照常放行
    const r2 = { status: null, body: "", writeHead(s) { this.status = s; }, end(b) { this.body += b ?? ""; } };
    assert.equal(await lan.lanGate(req("localhost:5179"), r2, new URL("http://localhost:5179/api/config")), true);
    // https 来源：同 Host 放行，别的主机拒绝；http 来源仍放行
    assert.equal(httpLib.foreignOriginWrite({ method: "POST", headers: { host: "demo.trycloudflare.com", origin: "https://demo.trycloudflare.com" } }), false);
    assert.equal(httpLib.foreignOriginWrite({ method: "POST", headers: { host: "demo.trycloudflare.com", origin: "http://demo.trycloudflare.com" } }), false);
    assert.equal(httpLib.foreignOriginWrite({ method: "POST", headers: { host: "demo.trycloudflare.com", origin: "https://evil.example" } }), true);
    // CF-Connecting-IP 只在隧道域名下才信
    assert.equal(lan.clientIp(req("demo.trycloudflare.com", "127.0.0.1", { "cf-connecting-ip": "203.0.113.9" })), "203.0.113.9");
    assert.equal(lan.clientIp(req("localhost:5179", "127.0.0.1", { "cf-connecting-ip": "203.0.113.9" })), "127.0.0.1");
  } finally {
    if (old === undefined) delete process.env.DYNA_PUBLIC_HOST; else process.env.DYNA_PUBLIC_HOST = old;
  }
});
