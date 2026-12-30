// 服务进程防崩与健壮性（打磨第一批）：每条用例对应审计里的一项——
//   server-01（一行畸形请求让进程退出）、server-12（静态文件读流出错没人接）、server-14（局域网口令门）、
//   server-16（视频后缀区间）、tooling-07（服务商名取到原型）、tooling-08（端口被占）。
// 真起服务的用例照 test/red-lines.test.mjs 的写法——临时数据目录 + vault 副本 + 随机端口，不碰真实 data/ 与 5178。
// 进程内直接调 lib/ 的用例：数据目录指到临时目录、打开局域网模式，都必须在导入 lib/ 之前。
import assert from "node:assert/strict";
import test, { after } from "node:test";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 临时目录都记下来，跑完好收走（不在系统临时目录里留一串文件夹）
const scratch = [];
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); scratch.push(d); return d; };
after(() => { for (const d of scratch) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 技术细节：原始报错、堆栈、字段名都不该出现在回给界面 / 打印给使用者的话里
const TECH = /Invalid URL|TypeError|RangeError|URIError|Error:|\bat [\w.]+:\d+|ECONN|EADDR|undefined|byte length|Unhandled|EBUSY|ENOENT|busy or locked/;

// ---------- 进程内用例的环境（必须在导入 lib/ 之前） ----------
const DATA = tmp("dynabook-guard-data-");
process.env.DYNA_DATA_DIR = DATA;
process.env.DYNA_VAULT_DIR = path.join(DATA, "vault");
process.env.DYNA_LAN = "1";   // 进程内的口令门用例要它；下面起子进程时单独清掉
for (const k of ["MINIMAX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DEEPSEEK_API_KEY", "DYNA_API_KEY", "DYNA_WIFI_ADDRESS"]) delete process.env[k];

const httpLib = await import("../lib/http.mjs");
const { sendFile } = httpLib;
const lan = await import("../lib/lan.mjs");
const store = await import("../lib/store.mjs");

// ---------- 子进程服务 ----------
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
function copyVault() {
  const d = tmp("dynabook-guard-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}
function childEnv(port, dataDir, vaultDir) {
  return { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_API_KEY: "", DYNA_LAN: "", DYNA_WIFI_ADDRESS: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir };
}
function spawnServer({ port, dataDir, vaultDir, nodeArgs = [], scriptArgs = [], env = {} }) {
  const child = spawn(process.execPath, [...nodeArgs, "server.mjs", "--mock", ...scriptArgs], { cwd: ROOT, env: { ...childEnv(port, dataDir, vaultDir), ...env }, stdio: ["ignore", "pipe", "pipe"] });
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
const waitExit = (child, ms = 15000) => new Promise((resolve, reject) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode);
  const timer = setTimeout(() => { child.kill(); reject(new Error("服务没有按时退出：" + child.log)); }, ms);
  child.on("exit", (code) => { clearTimeout(timer); resolve(code); });
});
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}

// 畸形的请求行 / Host 头用 fetch 发不出去，只能自己写 socket。回整份响应（状态行 + 头 + 正文）；
// 响应头是 ASCII、正文是 UTF-8，整份按 UTF-8 解码后两边都能直接用正则看（HTTP/1.1 下正文可能带分块编码的长度行）
function rawRequest(port, payload, timeout = 3000) {
  return new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => s.write(payload));
    const chunks = [];
    s.on("data", (d) => { chunks.push(d); });
    s.on("error", () => {});
    s.setTimeout(timeout, () => s.destroy());
    s.on("close", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}
const statusLine = (res) => res.split("\r\n")[0] || "（没有响应）";
const responseBody = (res) => res.split("\r\n\r\n").slice(1).join("\r\n\r\n");
const alive = async (base) => (await fetch(base + "/api/config", { signal: AbortSignal.timeout(5000) })).status;

// ---------- server-01：一行畸形请求就能让进程退出 ----------
test("server-01：Host 头畸形时回 400 的一句人话，服务不退出，下一个请求照常", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault() });
  await waitReady(child);
  try {
    for (const host of ["a b", "[::1", "a%zzb", ":"]) {
      const res = await rawRequest(port, `GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
      assert.match(statusLine(res), /^HTTP\/1\.1 400\b/, `Host: ${host} 应回 400`);
      const body = responseBody(res);
      assert.match(body, /地址/, `Host: ${host} 的 400 正文要说明是地址不对（实际：${body}）`);
      assert.doesNotMatch(body, TECH, `Host: ${host} 的 400 正文要是人话，不带原始报错（实际：${body}）`);
      assert.match(res, /^X-Content-Type-Options: nosniff\r?$/mi, "错误响应同样带安全头");
      assert.equal(await alive(base), 200, `Host: ${host} 之后服务仍要在线（进程退出码：${child.exitCode}）\n${child.log}`);
    }
  } finally { await stopServer(child); }
});

test("server-01：请求目标是 //[ 时回 400 且服务仍在线；不带 Host 的 HTTP/1.0 请求照常能用", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault() });
  await waitReady(child);
  try {
    const res = await rawRequest(port, `GET //[ HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`);
    assert.match(statusLine(res), /^HTTP\/1\.1 400\b/, "请求目标 //[ 应回 400");
    assert.doesNotMatch(responseBody(res), TECH, "400 正文要是人话，不带原始报错");
    assert.equal(await alive(base), 200, `//[ 之后服务仍要在线（进程退出码：${child.exitCode}）\n${child.log}`);
    // 老协议的请求不带 Host（解析时主机名是空的）：过去一直能用，不能因为解析挪了位置而变坏
    const old = await rawRequest(port, "GET /api/config HTTP/1.0\r\n\r\n");
    assert.match(statusLine(old), /^HTTP\/1\.[01] 200\b/, "不带 Host 的 HTTP/1.0 请求照常响应");
    assert.match(old, /"provider":"minimax"/);
    assert.equal((await fetch(base + "/index.html")).status, 200, "静态页照常");
  } finally { await stopServer(child); }
});

// ---------- tooling-07：服务商名走原型链 ----------
test("tooling-07：服务商名不是表里真有的那几个时回 400，配置一个字都不动，界面读到的还是原来的服务商", async () => {
  const dataDir = tmp("dynabook-guard-cfg-");
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir, vaultDir: copyVault() });
  await waitReady(child);
  try {
    const configFile = path.join(dataDir, "config.json");
    const snapshot = () => (fs.existsSync(configFile) ? fs.readFileSync(configFile, "utf8") : null);
    const get = async () => (await fetch(base + "/api/config")).json();
    const before = await get(), was = snapshot();
    assert.equal(before.provider, "minimax");
    assert.equal(before.hasKey, false);
    for (const provider of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", ["custom"], 5]) {
      const res = await fetch(base + "/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, lang: "en", apiKey: "sk-guard-fake-key" }) });
      assert.equal(res.status, 400, `provider = ${JSON.stringify(provider)} 应回 400（实际 ${res.status}）`);
      const err = await res.json();
      assert.doesNotMatch(String(err.error), TECH, "回给界面的是人话");
    }
    assert.equal(snapshot(), was, "这些请求不能改动配置文件");
    const after = await get();
    assert.equal(after.provider, before.provider, "服务商没被换掉");
    assert.equal(after.hasKey, false, "不能显示成「已配 Key」");
    assert.equal(after.lang, "zh", "同一请求里夹带的其他改动也不能生效");
    assert.deepEqual(Object.keys(after.providers).sort(), ["anthropic", "custom", "minimax"]);
    // 对照：表里真有的服务商照常能选、能存
    const ok = await fetch(base + "/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "anthropic" }) });
    assert.equal(ok.status, 200);
    assert.equal((await get()).provider, "anthropic");
  } finally { await stopServer(child); }
});

test("tooling-07：配置文件里已经写着原型上的名字时，读取时落回默认服务商，不再算成「已配 Key」", () => {
  assert.ok(store.CONFIG_FILE.startsWith(DATA), "这条用例只读写临时数据目录");
  const file = store.CONFIG_FILE;
  const was = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  try {
    for (const provider of ["constructor", "__proto__", "toString", ["custom"], null]) {
      fs.writeFileSync(file, JSON.stringify({ provider, keys: {}, models: {}, baseURLs: {} }));
      const cfg = store.loadConfig();
      assert.equal(cfg.provider, "minimax", `配置里的 provider = ${JSON.stringify(provider)} 应回落到默认服务商`);
      assert.equal(store.hasCredentials(cfg), false, "不能把原型上的东西当成 Key");
    }
  } finally { if (was === null) fs.rmSync(file, { force: true }); else fs.writeFileSync(file, was); }
});

// ---------- server-16：后缀区间 ----------
test("server-16：视频的后缀区间（bytes=-100）返回结尾 100 字节，不是开头", async () => {
  const file = path.join(tmp("dynabook-guard-vid-"), "clip.mp4");
  const content = Buffer.alloc(1000);
  for (let i = 0; i < content.length; i++) content[i] = i % 251;   // 首尾内容不同，取错段落一眼能看出来
  fs.writeFileSync(file, content);
  const srv = http.createServer((req, res) => sendFile(req, res, file, "no-cache"));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const get = async (range) => {
      const res = await fetch(base + "/clip.mp4", { headers: range ? { Range: range } : {} });
      return { status: res.status, range: res.headers.get("content-range"), body: Buffer.from(await res.arrayBuffer()) };
    };
    const tail = await get("bytes=-100");
    assert.equal(tail.status, 206);
    assert.equal(tail.range, "bytes 900-999/1000", "后缀区间指最后 100 字节");
    assert.deepEqual(tail.body, content.subarray(900), "正文是结尾 100 字节");
    assert.deepEqual((await get("bytes=-5000")).body, content, "要的后缀比文件还长：整个文件");
    // 原有行为不回归：从某处到结尾、从开头的定长区间、越界
    const rest = await get("bytes=900-");
    assert.equal(rest.range, "bytes 900-999/1000"); assert.deepEqual(rest.body, content.subarray(900));
    const head = await get("bytes=0-99");
    assert.equal(head.range, "bytes 0-99/1000"); assert.deepEqual(head.body, content.subarray(0, 100));
    assert.equal((await get("bytes=-0")).status, 416, "后缀长度是 0：没法满足");
    assert.equal((await get("bytes=1000-")).status, 416);
  } finally { srv.close(); }
});

// ---------- server-12：静态文件读流出错 ----------
test("server-12：文件在读之前消失，读流的错误有人接——不冒成未捕获异常，服务接着响应；客户端传到一半断开也一样", async () => {
  const dir = tmp("dynabook-guard-static-");
  const gone = path.join(dir, "gone.js"), kept = path.join(dir, "kept.js"), big = path.join(dir, "big.bin");
  fs.writeFileSync(gone, "module.exports = 1"); fs.writeFileSync(kept, "module.exports = 2");
  fs.writeFileSync(big, Buffer.alloc(8 * 1024 * 1024, 1));
  // 真实服务里没有兜底时，未捕获的异常会让进程直接退出；这里先用监听器把它接住，再看有没有冒出来
  const uncaught = [], onUncaught = (e) => uncaught.push(e);
  process.on("uncaughtException", onUncaught);
  const srv = http.createServer((req, res) => sendFile(req, res, { "/gone.js": gone, "/kept.js": kept, "/big.bin": big }[req.url], "no-cache"));
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port, base = `http://127.0.0.1:${port}`;
  const realStat = fs.stat;
  try {
    // 让文件在 stat 成功之后、打开之前消失——相当于更新仓库 / 同步盘替换文件的那一瞬
    fs.stat = (p, cb) => realStat(p, (err, st) => { if (p === gone) fs.rmSync(gone, { force: true }); cb(err, st); });
    const first = await rawRequest(port, "GET /gone.js HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
    assert.deepEqual(uncaught.map((e) => e.code || e.message), [], "读流的错误冒成了未捕获异常——真实服务里进程会直接退出");
    assert.match(statusLine(first), /^HTTP\/1\.1 200\b/, "响应头已经发出去了，这次只能把响应结束掉");
    // 客户端传到一半断开：读流被销毁（不占着文件），服务不报错
    await new Promise((resolve) => {
      const s = net.connect(port, "127.0.0.1", () => s.write("GET /big.bin HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"));
      s.once("data", () => s.destroy());
      s.on("error", () => {});
      s.on("close", resolve);
    });
    await wait(200);
    assert.deepEqual(uncaught.map((e) => e.code || e.message), [], "客户端断开不该冒出未捕获的异常");
    const next = await fetch(base + "/kept.js", { signal: AbortSignal.timeout(5000) });
    assert.equal(next.status, 200);
    assert.equal(await next.text(), "module.exports = 2", "服务还在，下一个文件照常");
  } finally { fs.stat = realStat; process.off("uncaughtException", onUncaught); srv.close(); }
});

test("server-12：读流出错时的两种收尾——没发响应头回 500 的一句人话（原因只进 console），发了就只结束响应；连接断开时销毁读流", async () => {
  const fakeRes = (headersSent) => {
    const r = { headersSent, status: null, body: "", ended: 0, handlers: {}, writeHead(s, h) { r.status = s; r.headers = h; }, end(b) { r.ended++; r.body += b ?? ""; }, on(ev, fn) { r.handlers[ev] = fn; } };
    return r;
  };
  const failing = () => { const s = new Readable({ read() {} }); s.pipe = () => s; return s; };   // 不真往响应里写
  const logged = [], origErr = console.error;
  console.error = (...a) => logged.push(a.map((x) => (x instanceof Error ? x.code || x.message : String(x))).join(" "));
  try {
    const pipe = httpLib.pipeStream;
    assert.equal(typeof pipe, "function", "lib/http.mjs 要有一个把读流接到响应上的小函数（带 error 处理）");
    // ① 还没发响应头：回 500 的一句人话
    const r1 = fakeRes(false), s1 = failing(); pipe(s1, r1);
    s1.emit("error", Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }));
    assert.equal(r1.status, 500);
    assert.match(r1.body, /读不出来/, "回一句人话");
    assert.doesNotMatch(r1.body, TECH, "不带原始报错");
    assert.match(logged.join("\n"), /EBUSY/, "原因记进 console");
    // ② 响应头已经发出去了：只结束响应，不再写响应头
    const r2 = fakeRes(true), s2 = failing(); pipe(s2, r2);
    s2.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" }));
    assert.equal(r2.status, null, "没有再写响应头");
    assert.equal(r2.ended, 1, "把响应结束掉");
    // ③ 客户端断开：读流被销毁，不占着文件
    const r3 = fakeRes(true), s3 = failing(); let destroyed = false; s3.destroy = () => { destroyed = true; }; pipe(s3, r3);
    r3.handlers.close();
    assert.equal(destroyed, true, "连接断开时要销毁读流");
  } finally { console.error = origErr; }
});

// ---------- tooling-08：端口被占 ----------
test("tooling-08：端口已被占用时说一句人话再退出（退出码 1），不吐堆栈；端口值本身不对时也一样", async () => {
  // 先用测试里的一个空服务占住随机端口，再用同一端口起 Dynabook
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(0, "127.0.0.1", r));
  const port = blocker.address().port;
  try {
    const busy = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault() });
    assert.equal(await waitExit(busy), 1, "端口被占：退出码要是 1");
    assert.match(busy.log, /^Dynabook 没能启动：.*占用/m, "要说人话：端口被占用，另一个窗口里可能已经开着一份\n" + busy.log);
    assert.ok(busy.log.includes("localhost:" + port), "给出下一步：先打开这个地址看看\n" + busy.log);
    assert.doesNotMatch(busy.log, TECH, "不吐原始报错和堆栈\n" + busy.log);
    assert.doesNotMatch(busy.log, /已启动/, "没有起来就不能打印「已启动」");
  } finally { await new Promise((r) => blocker.close(r)); }
  const bad = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault(), env: { PORT: "abc" } });
  assert.equal(await waitExit(bad), 1, "端口值不对：退出码要是 1");
  assert.match(bad.log, /^Dynabook 没能启动：.*PORT 的值不对/m, "端口值不对也要说人话\n" + bad.log);
  assert.doesNotMatch(bad.log, TECH, "不吐原始报错和堆栈\n" + bad.log);
});

// ---------- 进程级兜底：开始服务之后没接住的异常不让进程退出；启动阶段的错误照常退出 ----------
test("兜底：开始服务之后没接住的异常只记进 console、进程不退出；启动阶段的错误仍然是退出码 1", async () => {
  // 测试钩子（只在临时目录里）：给服务加两个地址——照常处理请求，然后在下一轮事件循环里抛一个没人接的异常 / 拒绝。
  // 另外可用环境变量让「打印启动横幅」那一行自己抛错，用来检查启动阶段的错误不会被兜底接住
  const hook = path.join(tmp("dynabook-guard-hook-"), "hook.mjs");
  fs.writeFileSync(hook, `import http from "node:http";
const create = http.createServer;
http.createServer = (...a) => {
  const handler = a[a.length - 1];
  a[a.length - 1] = (req, res) => {
    if (req.url === "/_boom") setImmediate(() => { throw new Error("boom-uncaught"); });
    if (req.url === "/_reject") Promise.reject(new Error("reject-unhandled"));
    return handler(req, res);
  };
  return create(...a);
};
if (process.env.GUARD_TEST_HOOK === "banner") {
  const log = console.log;
  console.log = (...a) => { if (typeof a[0] === "string" && a[0].startsWith("Dynabook 已启动")) throw new Error("banner-throws"); return log(...a); };
}
`);
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const hookArgs = ["--import", pathToFileURL(hook).href];
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault(), nodeArgs: hookArgs });
  await waitReady(child);
  try {
    for (const p of ["/_boom", "/_reject"]) { try { await (await fetch(base + p, { signal: AbortSignal.timeout(5000) })).arrayBuffer(); } catch {} }
    for (let i = 0; i < 50 && child.exitCode === null && !(/boom-uncaught/.test(child.log) && /reject-unhandled/.test(child.log)); i++) await wait(100);
    assert.equal(child.exitCode, null, `没接住的异常不该让进程退出（实际退出码 ${child.exitCode}）\n${child.log}`);
    assert.match(child.log, /boom-uncaught/, "异常记进了 console");
    assert.match(child.log, /reject-unhandled/, "拒绝记进了 console");
    assert.equal(await alive(base), 200, "出错之后服务仍要在线");
  } finally { await stopServer(child); }
  // 启动阶段的错误不归兜底管：照常报错退出，退出码 1（双击启动脚本时窗口才能说明失败）
  const wifi = spawnServer({ port: await freePort(), dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault(), scriptArgs: ["--lan"], env: { DYNA_WIFI_ADDRESS: "1.2.3.4" } });
  assert.equal(await waitExit(wifi), 1, "启动配置不对：仍然是退出码 1");
  assert.doesNotMatch(wifi.log, /已启动/);
  // 兜底装早了会把启动横幅里的错误也接住，进程以退出码 0 安静地失败——所以横幅那一行出错时必须是退出码 1
  const banner = spawnServer({ port: await freePort(), dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault(), nodeArgs: hookArgs, env: { GUARD_TEST_HOOK: "banner" } });
  assert.equal(await waitExit(banner), 1, `启动横幅里出错：仍然是退出码 1（不是被兜底接住后不退出，也不是退出码 0）\n${banner.log}`);
  assert.match(banner.log, /banner-throws/);
});

// ---------- server-14：局域网口令门 ----------
test("server-14：多字节口令、畸形表单一律回「口令不对」并计入节流，不回原始报错；正确的口令照常放行", async () => {
  assert.equal(lan.LAN, true, "进程内用例要打开局域网模式");
  assert.ok(store.CONFIG_FILE.startsWith(DATA), "这条用例只读写临时数据目录");
  const fakeReq = ({ ip, cookie, chunks = [], fail = false }) => ({ socket: { remoteAddress: ip }, headers: cookie ? { cookie } : {}, method: "POST", async *[Symbol.asyncIterator]() { for (const c of chunks) yield Buffer.from(c); if (fail) throw new Error("aborted"); } });
  const fakeRes = () => { const r = { status: null, body: "", writeHead(s, h) { r.status = s; r.headers = h; }, end(b) { r.body += b ?? ""; } }; return r; };
  const login = async (ip, body, fail = false) => {
    const res = fakeRes();
    const ok = await lan.lanGate(fakeReq({ ip, chunks: body ? [body] : [], fail }), res, new URL("http://host/__login"));
    return { ok, status: res.status, text: res.body, headers: res.headers };
  };
  const code = lan.lanCode();
  assert.match(code, /^\d{6}$/);
  const form = (s) => "code=" + encodeURIComponent(s);
  const wrongCode = (code[0] === "9" ? "8" : "9") + code.slice(1);   // 一定不对的 6 位数字
  // ① 多字节、位数不对的口令（审计里让比较函数抛错的那几种）与空表单：每次都是登录页 +「口令不对」
  const ip = "192.168.50.1";
  for (const body of [form("１２３４５６"), form("中文中文中"), form("12345ﬁ"), "code=%E0%A4%A", ""]) {
    const r = await login(ip, body);
    assert.equal(r.status, 200, `表单体 ${JSON.stringify(body)} 应回登录页，而不是抛错`);
    assert.match(r.text, /口令不对 \/ Wrong passcode/);
    assert.doesNotMatch(r.text, TECH, "不回原始报错");
  }
  // ② 这五次都计入了节流：第六次看到的是「错误次数太多」
  const sixth = await login(ip, form(wrongCode));
  assert.match(sixth.text, /错误次数太多/, "不合法的输入不能绕过计数");
  assert.doesNotMatch(sixth.text, /口令不对/);
  // ③ 其他畸形的表单体同样按「口令不对」处理（不足 5 次，不锁）
  for (const body of ["code=12345", "code=1234567", form(code.slice(0, 5)), "code=" + wrongCode + "&code=" + code]) {
    const r = await login("192.168.50.2", body);
    assert.equal(r.status, 200); assert.match(r.text, /口令不对 \/ Wrong passcode/);
  }
  // ④ 表单体没读完（连接断了）：不抛错
  const cut = await login("192.168.50.3", "code=123", true);
  assert.equal(cut.status, 200); assert.match(cut.text, /口令不对 \/ Wrong passcode/);
  // ⑤ cookie 里是多字节字符：按没登录处理，回 401
  const res = fakeRes();
  assert.equal(await lan.lanGate(fakeReq({ ip: "192.168.50.4", cookie: "dyna_lan=" + "中".repeat(40) }), res, new URL("http://host/api/config")), false);
  assert.equal(res.status, 401); assert.match(res.body, /需要访问口令 \/ passcode required/);
  // ⑥ 正确的口令照常放行（前后带空格也算对）
  for (const [ipOk, value] of [["192.168.50.5", code], ["192.168.50.6", " " + code + " "]]) {
    const r = await login(ipOk, form(value));
    assert.equal(r.status, 303, "正确的口令：跳转进站");
    assert.match(r.headers["Set-Cookie"], /^dyna_lan=/);
  }
});

// ================= 第二阶段：请求入口加固（server-02 / 03）、统一错误出口与报错码（T7）、静态路径与笔记本的输入缺口 =================
const JSONH = { "Content-Type": "application/json" };
const fakeRes = (headersSent = false) => { const r = { headersSent, status: null, body: "", writeHead(s) { r.status = s; }, end(b) { r.body += b ?? ""; } }; return r; };
const post = (base, p, body, headers = {}) => fetch(base + p, { method: "POST", headers: { ...JSONH, ...headers }, body: JSON.stringify(body) });
const json = async (res) => ({ status: res.status, headers: res.headers, data: await res.json() });

// ---------- server-02：别的网页发来的写操作 ----------
test("server-02：别的网页发来的写操作回 403 且没有副作用（Origin: null 也拒）；同源与不带 Origin 的写照常；局域网登录表单不受影响", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault() });
  await waitReady(child);
  try {
    assert.equal((await post(base, "/api/profile", { text: "原来的档案" })).status, 200);
    for (const origin of ["https://evil.example", "null", "http://127.0.0.1:1"]) {
      const headers = { Origin: origin, "Content-Type": "text/plain" };   // 浏览器的「简单请求」不触发预检，是别的网页最省事的写法
      for (const [method, p, body] of [["POST", "/api/profile", { text: "被改写的档案" }], ["PUT", "/api/notebooks/zz", { pages: [] }], ["DELETE", "/api/notebooks/zz", null]]) {
        const r = await json(await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined }));
        assert.equal(r.status, 403, `${method} ${p}（Origin: ${origin}）应该是 403（实际 ${r.status}）`);
        assert.match(String(r.data.error), /没有执行/, "回一句人话");
        assert.doesNotMatch(String(r.data.error), TECH);
        assert.equal(r.headers.get("x-content-type-options"), "nosniff", "拒绝的响应同样带安全头");
      }
    }
    assert.equal((await (await fetch(base + "/api/profile")).json()).text, "原来的档案", "被拒的写不能生效");
    for (const headers of [{ Origin: base }, {}]) {
      const r = await post(base, "/api/profile", { text: "自己页面的档案" }, headers);
      assert.equal(r.status, 200, `Origin: ${headers.Origin || "（不带）"} 的写请求应该照常（实际 ${r.status}）`);
    }
    assert.equal((await (await fetch(base + "/api/profile")).json()).text, "自己页面的档案");
    assert.equal((await fetch(base + "/api/config", { headers: { Origin: "https://evil.example" } })).status, 200, "读请求不受影响（读取由浏览器同源策略与 Host 校验挡）");
    // 局域网口令门的登录表单：平板 / 电纸本用 IP 或 .local 主机名打开，来源与 Host 相同，照常通过
    const write = (host, origin) => httpLib.foreignOriginWrite({ method: "POST", headers: { host, origin } });
    assert.equal(write("192.168.1.5:" + port, "http://192.168.1.5:" + port), false);
    assert.equal(write("Dynabook.local:" + port, "http://dynabook.local:" + port), false);
    assert.equal(write("192.168.1.5:" + port, "https://evil.example"), true, "别处的网页往局域网地址发写请求：拒");
    assert.equal(httpLib.foreignOriginWrite({ method: "GET", headers: { host: "x", origin: "null" } }), false, "读请求不查");
    // 顺序写死在 handler 里：Host 校验在一切路由之前；来源校验在口令门之后（局域网登录表单的 POST 由口令门自己应答，轮不到它）、路由之前
    const src = fs.readFileSync(path.join(ROOT, "server.mjs"), "utf8"), at = (s) => src.indexOf(s);
    const localAt = at("const local = isLocal(req) && !isTunnel(req);"), hostAt = at("if (foreignHost(req, local))");
    assert.ok(localAt > 0 && localAt < hostAt && hostAt < at("handlePair(req, res, url"), "先算本机 / 隧道，再做 Host 校验（在路由之前）");
    assert.ok(at("await lanGate(req, res, url, local)") < at("if (foreignOriginWrite(req))") && at("if (foreignOriginWrite(req))") < at("await handleApi(req, res, url)"), "来源校验要在口令门之后、路由之前");
  } finally { await stopServer(child); }
});

// ---------- server-03：回环连接上的 Host 校验 ----------
test("server-03：回环连接上 Host 不是本机地址回 403（防域名重绑定）；localhost / 127.x / [::1] 与不带 Host 的老协议请求照常；非回环连接不查 Host", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault() });
  await waitReady(child);
  try {
    const get = (p, host) => rawRequest(port, `GET ${p} ${host ? "HTTP/1.1\r\nHost: " + host : "HTTP/1.0"}\r\nConnection: close\r\n\r\n`);
    for (const host of [`evil.example:${port}`, "evil.example", `notebook.localhost:${port}`, `127.1:${port}`, `localhost.evil.example:${port}`]) {
      for (const p of ["/api/data/export", "/"]) {
        const res = await get(p, host);
        assert.match(statusLine(res), /^HTTP\/1\.1 403\b/, `Host: ${host} 的 ${p} 应回 403（实际：${statusLine(res)}）`);
        assert.match(responseBody(res), new RegExp("localhost:" + port), "提示用本机地址打开");
        assert.ok(!/dynabook-backup|<!doctype|<html/i.test(res), "读不到备份，也拿不到页面");
      }
    }
    for (const host of [`localhost:${port}`, "LOCALHOST", `127.0.0.1:${port}`, `127.0.0.2:${port}`, `[::1]:${port}`, `[::ffff:127.0.0.1]:${port}`]) {
      assert.match(statusLine(await get("/api/config", host)), /^HTTP\/1\.1 200\b/, `Host: ${host} 应该照常`);
    }
    assert.match(statusLine(await get("/api/config", null)), /^HTTP\/1\.[01] 200\b/, "不带 Host 的老协议请求放行");
    const write = await rawRequest(port, `POST /api/profile HTTP/1.1\r\nHost: evil.example:${port}\r\nContent-Type: application/json\r\nContent-Length: 18\r\nConnection: close\r\n\r\n{"text":"hacked!"}`);
    assert.match(statusLine(write), /^HTTP\/1\.1 403\b/, "写请求同样被拒");
    assert.notEqual((await (await fetch(base + "/api/profile")).json()).text, "hacked!");
    // 非回环连接（局域网里的平板、电纸本）不查 Host：IP、.local 主机名、随便什么都放行（连接地址在这里伪造不了，只能单测这一步）
    for (const host of ["192.168.1.5:" + port, "Dynabook.local:" + port, "notebook.home:" + port, "evil.example:" + port]) assert.equal(httpLib.foreignHost({ headers: { host } }, false), false, `非回环连接的 Host: ${host}`);
    assert.equal(httpLib.foreignHost({ headers: { host: "evil.example:" + port } }, true), true, "回环连接上的外站 Host：拒");
    assert.equal(httpLib.foreignHost({ headers: { host: "evil.example:" + port } }), true, "不传连接类型按回环算：宁可多查");
    assert.equal(httpLib.foreignHost({ headers: {} }, true), false, "不带 Host 的老协议请求放行");
  } finally { await stopServer(child); }
});

// ---------- 统一错误出口：意外异常不外泄原始报错 ----------
test("sendError：处理请求时的意外异常，界面只拿到一句人话；原始报错只进 console", async () => {
  // 测试钩子（只在临时目录里）：让某一个地址在查文件时抛出「程序自己的错」，相当于路由里出了 bug
  const hook = path.join(tmp("dynabook-guard-hook-"), "hook.mjs");
  fs.writeFileSync(hook, `import fs from "node:fs";
const stat = fs.stat;
fs.stat = (p, cb) => { if (String(p).includes("__throw__")) throw new TypeError("leak-marker: Cannot read properties of undefined (reading 'x')"); return stat(p, cb); };
`);
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault(), nodeArgs: ["--import", pathToFileURL(hook).href] });
  await waitReady(child);
  try {
    const res = await fetch(base + "/__throw__.js");
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.doesNotMatch(text, /leak-marker|Cannot read properties|undefined/, `不外泄原始报错（实际：${text}）`);
    assert.match(text, /刷新页面/, "回一句人话");
    assert.match(child.log, /leak-marker/, "原始报错进了 console");
    assert.equal((await fetch(base + "/index.html")).status, 200, "服务照常");
  } finally { await stopServer(child); }
});

test("sendError（单测）：意外异常回一句人话（中英各有）、不带 code；带 status 的提示照旧，有 code 一并带上；已发响应头时只结束", () => {
  const logged = [], origErr = console.error;
  console.error = (...a) => logged.push(a.map((x) => (x instanceof Error ? x.message : String(x))).join(" "));
  try {
    const r1 = fakeRes();
    httpLib.sendError(r1, new TypeError("boom sk-secret-123 http://10.0.0.1/x"));
    assert.equal(r1.status, 500);
    assert.deepEqual(JSON.parse(r1.body), { error: "出了点问题，请刷新页面再试" }, "不带 status 的异常：只回一句人话");
    assert.match(logged.join("\n"), /boom sk-secret-123/, "原始报错进了 console");
    const r1en = fakeRes();
    httpLib.sendError(r1en, new TypeError("boom"), "en");
    assert.doesNotMatch(JSON.parse(r1en.body).error, /[\u4e00-\u9fff]/, "英文界面拿到英文那句");
    const r1sys = fakeRes();
    httpLib.sendError(r1sys, Object.assign(new Error("ENOENT: no such file, open 'C:/private/x'"), { code: "ENOENT" }));
    assert.deepEqual(JSON.parse(r1sys.body), { error: "出了点问题，请刷新页面再试" }, "系统自带错误的 code 与路径也不带出去");
    const r2 = fakeRes();
    httpLib.sendError(r2, httpLib.httpError(409, "提案已经审核过，不能重复审核", "proposal_reviewed"));
    assert.equal(r2.status, 409);
    assert.deepEqual(JSON.parse(r2.body), { error: "提案已经审核过，不能重复审核", code: "proposal_reviewed" }, "带 status 的文案照旧，code 透传");
    const r3 = fakeRes();
    httpLib.sendError(r3, httpLib.httpError(503, "稍后再试"));
    assert.deepEqual([r3.status, JSON.parse(r3.body)], [503, { error: "稍后再试" }], "没有给 code 的提示不多出字段");
    const r4 = fakeRes(true);
    httpLib.sendError(r4, new Error("boom"));
    assert.deepEqual([r4.status, r4.body], [null, ""], "响应头已经发出去了：只结束响应");
  } finally { console.error = origErr; }
});

// ---------- T7：五处可以处理的报错各带一个 code ----------
test("T7：提案重复审核 / 提案过期 / 任务已完成 / 任务不含该知识点 / 复习重复，各带一个 code，原文案不变", async () => {
  const dataDir = tmp("dynabook-guard-srv-"), vaultDir = copyVault();
  // 提案文件由测试直接写进 vault 副本：一条已审核、一条基于旧版本知识库的待审核
  fs.mkdirSync(path.join(vaultDir, "_staging"));
  fs.writeFileSync(path.join(vaultDir, "_staging", "proposals.json"), JSON.stringify({ version: 1, proposals: [
    { id: "guard_reviewed", status: "approved", baseVaultVersion: "whatever" },
    { id: "guard_stale", status: "pending", baseVaultVersion: "an-old-version" },
  ] }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir, vaultDir });
  await waitReady(child);
  const expect = async (code, status, message, r) => {
    assert.equal(r.status, status, `${code}：状态码`);
    assert.equal(r.data.code, code, `${code}：响应要带 code`);
    assert.equal(r.data.error, message, `${code}：原文案不变`);
  };
  try {
    await expect("proposal_reviewed", 409, "提案已经审核过，不能重复审核", await json(await post(base, "/api/librarian/proposals/guard_reviewed/approve", {})));
    await expect("proposal_stale", 409, "知识库已更新，提案已过期，请学生重新生成提案", await json(await post(base, "/api/librarian/proposals/guard_stale/approve", {})));
    // 任务：导入任务包 → 往别的知识点交 → 正常交 → 再交；再把任务状态拨回去交一次，撞上已有的那条复习
    const { SCHEMA_ASSIGNMENT_PACK } = await import("../public/p0-validate.js");
    assert.equal((await post(base, "/api/assignments/import", {
      schemaVersion: SCHEMA_ASSIGNMENT_PACK, exportedAt: new Date().toISOString(), teacherName: "李老师",
      assignments: [{ id: "asg_guard_1", title: "解释分散 ≠ 溶解", createdBy: { role: "teacher", name: "李老师" }, conceptIds: ["chem.solubility.dispersion_vs_dissolution"], taskType: "explain", prompt: "为什么搅拌后看不到油层不等于溶解？", successCriteria: "提到静置后重新分层。", dueAt: null, status: "assigned" }],
    })).status, 200);
    const answer = { nodeId: "chem.solubility.dispersion_vs_dissolution", assignmentId: "asg_guard_1", response: "搅拌只是把油打散成小油滴，静置后会重新分层，所以不是溶解。", selfRating: "explain" };
    await expect("task_not_on_node", 400, "任务不包含这个知识点", await json(await post(base, "/api/review/submit", { ...answer, nodeId: "phy.grav.interaction_pair" })));
    assert.equal((await post(base, "/api/review/submit", answer)).status, 200, "对照：正常交得上");
    await expect("review_already_done", 409, "这个任务已经完成过了", await json(await post(base, "/api/review/submit", { ...answer, response: "再答一次" })));
    const file = path.join(dataDir, "learners", "local", "assignments.json");
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    saved.assignments.find((a) => a.id === "asg_guard_1").status = "assigned";
    fs.writeFileSync(file, JSON.stringify(saved));
    await expect("review_duplicate", 409, "这条复习已经记录过了", await json(await post(base, "/api/review/submit", answer)));
  } finally { await stopServer(child); }
});

// ---------- 静态路径解码失败 ----------
test("静态路径里的百分号编码残缺时回 400 的学习者语言，不是 500 加原始报错", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault() });
  await waitReady(child);
  try {
    for (const p of ["/%E0%A4%A", "/videos/%E0%A4%A"]) {
      const res = await fetch(base + p);
      assert.equal(res.status, 400, `${p} 应回 400（实际 ${res.status}）`);
      const text = await res.text();
      assert.match(text, /这个地址不对/, "学习者语言");
      assert.doesNotMatch(text, /URI malformed|decodeURIComponent/i, "不外泄原始报错");
    }
  } finally { await stopServer(child); }
});

// ---------- server-15：新建笔记本的两个输入缺口 ----------
test("server-15：新建笔记本时目的不是文字回 400 的学习者语言；目的过长按上限截断，标题与列表照常", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault() });
  await waitReady(child);
  try {
    for (const purpose of [5, ["学物理"], { a: 1 }, true]) {
      const r = await json(await post(base, "/api/notebooks", { purpose, lang: "zh" }));
      assert.equal(r.status, 400, `purpose = ${JSON.stringify(purpose)} 应回 400（实际 ${r.status}）`);
      assert.equal(r.data.error, "请写下这本笔记的目的");
      assert.equal((await (await fetch(base + "/api/notebooks")).json()).length, 0, "不该留下半本笔记本");
    }
    const r = await json(await post(base, "/api/notebooks", { purpose: "长".repeat(5000), lang: "zh" }));
    assert.equal(r.status, 200, "过长不报错");
    assert.ok(r.data.purpose.length <= 300, `目的要按上限截断（实际 ${r.data.purpose.length} 字）`);
    assert.equal(r.data.title.length, 24, "标题照旧取前 24 字");
    const list = await (await fetch(base + "/api/notebooks")).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].title, r.data.title, "列表展示照常");
  } finally { await stopServer(child); }
});

// ---------- 监听出错：启动阶段报错退出，开始服务之后只记录 ----------
test("监听：服务启动之后再出错，只记一句人话和原始错误、进程不退出，之后的请求照常", async () => {
  // 测试钩子（只在临时目录里）：给服务加一个地址——照常处理请求，然后让监听对象自己冒出一个 error（相当于接收连接时出了系统错误）
  const hook = path.join(tmp("dynabook-guard-hook-"), "hook.mjs");
  fs.writeFileSync(hook, `import http from "node:http";
const create = http.createServer;
http.createServer = (...a) => {
  const handler = a[a.length - 1];
  a[a.length - 1] = (req, res) => {
    if (req.url === "/_listen_error") setImmediate(() => { server.emit("error", Object.assign(new Error("emfile-marker: accept EMFILE"), { code: "EMFILE" })); });
    return handler(req, res);
  };
  const server = create(...a);
  return server;
};
`);
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawnServer({ port, dataDir: tmp("dynabook-guard-srv-"), vaultDir: copyVault(), nodeArgs: ["--import", pathToFileURL(hook).href] });
  await waitReady(child);
  try {
    // 进程如果在响应写完之前就退出，这次读取会断掉——不要紧，要看的是它退没退
    try { await (await fetch(base + "/_listen_error")).arrayBuffer(); } catch {}
    for (let i = 0; i < 50 && child.exitCode === null && !/emfile-marker/.test(child.log); i++) await wait(100);
    assert.equal(child.exitCode, null, `开始监听之后再出错不该退出（实际退出码 ${child.exitCode}）\n${child.log}`);
    assert.match(child.log, /服务继续运行/, "记一句人话");
    assert.match(child.log, /emfile-marker/, "原始错误进 console");
    assert.doesNotMatch(child.log, /没能启动/, "不该再说「没能启动」");
    assert.equal(await alive(base), 200, "之后的请求照常");
  } finally { await stopServer(child); }
  // 两个监听（普通监听与 DYNA_WIFI_ADDRESS 的第二个）挂的是同一个处理器；第二个监听要占局域网地址，这里只核对源码
  const src = fs.readFileSync(path.join(ROOT, "server.mjs"), "utf8");
  assert.equal((src.match(/\.on\("error", onListenError\(/g) || []).length, 2, "两个监听都要挂上处理出错的处理器");
});
