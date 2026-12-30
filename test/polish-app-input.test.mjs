// 打磨轮（课堂页第二批）：输入手感、墨水屏与「减少动态效果」、平板 / 手机上的出错提示。
//   front1-05 放大后快速点两下不再被当成双击；front1-06 用过手写笔之后双指缩放仍可用（单指防误触保留）；
//   front1-07 手掌先于笔落屏时由笔接管；front1-08 墨水屏下忙碌圆点不闪；front1-18 减少动态效果 / 墨水屏下过渡关掉、落笔直接呈现终态；
//   front1-04 平板 / 手机上出错、可停止、可重试时主画面有可见提示；walk-07 新建对话框不改学习者显式选过的项；
//   walk-04 笔记本在别处被删后停止自动保存并给回书架的路；server-06（界面一半）「关于我」的历史条目三种形状都能打开；
//   learn-09 / walk-27 回合输出容错解析、整轮没有可画的动作时给人话和「再试一次」；walk-10 切到演示回放后保留原因；
//   walk-26 排线填充不再触发「动画出错」；walk-29 / walk-31 / walk-32 / front1-25 四个小项。
// 浏览器级用例：隔离服务（临时数据目录 + vault 副本 + 随机端口；演示回放用 --mock，真实回合用本地假模型）+ 无头 Edge
// （同时只 1 个，用完即关），一个实例里连续做多步断言。写法照 test/polish-app-lifecycle.test.mjs。
// 不读真实 data/，不调真实模型，不碰 5178。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { STR } from "../public/i18n.js";
import { ERR } from "../prompts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer(); srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});
const EDGE_CANDIDATES = [process.env.EDGE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].filter(Boolean);
const edgeExe = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
const SKIP = edgeExe ? false : "本机没有 Edge（可设 EDGE_PATH）";
async function rmRetry(dir) {
  for (let i = 0; i < 6; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch {} await sleep(300); }
}
// 进程退出时的兜底收尾：测试中途抛错、超时、被看门狗打断时，也要把临时服务、浏览器、临时目录清掉，不留残留（同步的，退出钩子里跑得了）
const LEFTOVERS = [];
process.once("exit", () => { for (const x of LEFTOVERS.splice(0)) { try { x(); } catch {} } });
const killTree = (pid) => { if (process.platform === "win32") { try { spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch {} } };

// ---------------- 隔离服务 / 本地假模型 / 无头浏览器 ----------------
async function startServer({ mock = false, fakePort = 0 } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polish-in-"));
  const vaultDir = path.join(dataDir, "vault");
  fs.cpSync(path.join(ROOT, "vault"), vaultDir, { recursive: true });
  if (fakePort) fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({
    provider: "custom", effort: "low", speed: "fast", lang: "zh",
    keys: { custom: "test-key" }, models: { custom: "fake-model" }, baseURLs: { custom: `http://127.0.0.1:${fakePort}` },
  }));
  const env = { ...process.env, DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir };
  for (const k of ["DYNA_LAN", "MINIMAX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DEEPSEEK_API_KEY", "DYNA_API_KEY", "DYNA_TURN_TIMEOUT_MS", "PORT"]) delete env[k];
  const port = await freePort(); env.PORT = String(port);
  const child = spawn(process.execPath, ["server.mjs", ...(mock ? ["--mock"] : [])], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  const cleanup = () => { try { child.kill(); } catch {} killTree(child.pid); try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} };
  LEFTOVERS.push(cleanup);
  let out = ""; child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1500) })).ok; } catch {} if (!up) await sleep(200); }
  if (!up) { cleanup(); await rmRetry(dataDir); throw new Error("临时服务没有在 20 秒内就绪：" + out.slice(0, 300)); }
  const stop = async () => {
    try { child.kill(); } catch {} await sleep(250);
    killTree(child.pid);
    const i = LEFTOVERS.indexOf(cleanup); if (i >= 0) LEFTOVERS.splice(i, 1);
    await rmRetry(dataDir);
  };
  const api = async (p, opts = {}) => {
    const r = await fetch(base + p, { headers: { "Content-Type": "application/json" }, ...opts, body: opts.body && JSON.stringify(opts.body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(p + " -> " + r.status + " " + (d.error || ""));
    return d;
  };
  return { base, stop, api, child, get log() { return out; } };
}

// 本地假模型：照 Anthropic 流式协议回一段文本。mode 决定这一轮回什么
let fakeMode = "array";
const FAKE_ARRAY = [{ op: "write", text: "你好呀", x: 100, y: 150, w: 400, size: 34 }, { op: "path", d: "M 100 260 L 420 262", width: 3 }];
async function startFakeModel() {
  const srv = http.createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    if (fakeMode === "unauthorized") { res.writeHead(401, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } })); }
    // 插画师的请求（系统提示里自称 illustrator）：回 24 笔路径。老师回得比画得快，正好用来走到「回传结束、插画还在画」那一段
    const text = fakeMode === "prose" ? "好的，我来给你讲讲月亮为什么不会掉下来。"
      : /illustrator/i.test(body) ? Array.from({ length: 24 }, (_, i) => JSON.stringify({ op: "path", d: `M ${20 + i * 6} ${30 + i * 4} L ${300 - i * 4} ${60 + i * 9}`, width: 2.5 })).join("\n")
      : fakeMode === "draw" ? JSON.stringify({ op: "draw", subject: "地球", label: "地球", x: 80, y: 200, w: 500, h: 400 })   // 单行、约定格式：这一段和解析无关，修复前后都走得通
      : fakeMode === "see" ? JSON.stringify({ op: "see", text: "我看到你写了一个问号" }) + "\n" + JSON.stringify({ op: "write", text: "好", x: 100, y: 150, w: 200, size: 34 })
      : JSON.stringify(FAKE_ARRAY);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const ev = (n, d) => res.write(`event: ${n}\ndata: ${JSON.stringify(d)}\n\n`);
    ev("message_start", { type: "message_start", message: { id: "msg_fake", type: "message", role: "assistant", model: "fake", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });
    ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
    ev("content_block_stop", { type: "content_block_stop", index: 0 });
    ev("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
    ev("message_stop", { type: "message_stop" });
    res.end();
  });
  const port = await freePort();
  await new Promise((r) => srv.listen(port, "127.0.0.1", r));
  return { port, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); }) };   // 先掐掉空闲连接，不然进程会一直等它们
}

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.seq = 1; this.pending = new Map(); this.handlers = new Map(); }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error("CDP 连接失败"));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id);
          msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
        } else if (msg.method) (this.handlers.get(msg.method) || []).forEach((fn) => fn(msg.params));
      };
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("CDP 超时：" + method)); }, 30000);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { clearTimeout(timer); reject(e); }
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

async function startBrowser() {
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polish-in-edge-"));
  const proc = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--remote-debugging-port=" + port, "--user-data-dir=" + profile, "--window-size=1440,900", "about:blank"], { stdio: "ignore" });
  const cleanup = () => { try { proc.kill(); } catch {} killTree(proc.pid); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} };
  LEFTOVERS.push(cleanup);
  const debug = "http://127.0.0.1:" + port;
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(debug + "/json/version", { signal: AbortSignal.timeout(1000) })).ok; } catch {} if (!up) await sleep(200); }
  if (!up) { cleanup(); await sleep(300); await rmRetry(profile); throw new Error("Edge 调试端口未就绪"); }
  const stop = async () => {
    try { proc.kill(); } catch {}
    killTree(proc.pid);
    const i = LEFTOVERS.indexOf(cleanup); if (i >= 0) LEFTOVERS.splice(i, 1);
    await sleep(300);
    await rmRetry(profile);
  };
  return { debug, stop };
}

async function newPage(browser) {
  const target = await (await fetch(browser.debug + "/json/new?about:blank", { method: "PUT" })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl); await cdp.ready();
  const page = { cdp, target, errors: [], warns: [], fail: null, hold: null, held: [], reqs: [] };
  cdp.on("Runtime.exceptionThrown", (p) => page.errors.push("exception: " + String(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "").split("\n")[0].slice(0, 200)));
  cdp.on("Runtime.consoleAPICalled", (p) => { if (p.type === "warning" || p.type === "error") page.warns.push(p.type + ": " + (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 200)); });
  cdp.on("Fetch.requestPaused", (p) => {
    if (page.hold?.(p.request.url, p.request.method)) { page.held.push(p.requestId); return; }   // 先扣住不放：用来控制请求到达服务端的先后
    const fail = page.fail ? page.fail(p.request.url, p.request.method) : false;
    const m = fail ? cdp.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "Failed" }) : cdp.send("Fetch.continueRequest", { requestId: p.requestId });
    m.catch(() => {});
  });
  const done = (p) => { const r = page.reqs.find((x) => x.id === p.requestId); if (r) r.done = true; };
  cdp.on("Network.requestWillBeSent", (p) => {
    if (!/\/api\//.test(p.request.url)) return;
    page.reqs.push({ id: p.requestId, url: p.request.url, method: p.request.method, done: false });
    if (page.reqs.length > 800) page.reqs.splice(0, 400);
  });
  cdp.on("Network.loadingFinished", done); cdp.on("Network.loadingFailed", done);
  for (const d of ["Runtime", "Page", "Network"]) await cdp.send(d + ".enable");
  page.ev = async (expression) => { const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "").slice(0, 300)); return r.result?.value; };
  page.waitFor = async (expr, timeout = 20000, step = 60) => { const t0 = Date.now(); for (;;) { try { if (await page.ev(expr)) return true; } catch {} if (Date.now() - t0 > timeout) return false; await sleep(step); } };
  page.go = async (url) => { await cdp.send("Page.navigate", { url }); await page.waitFor(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`, 20000); };
  page.viewport = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  // 请求拦截：fail(url, method) 为真的请求直接失败；hold(url, method) 返回一个标签的先扣住（按扣住的先后排，release(n) 放行最早的 n 个）；都不给就关掉拦截
  page.route = async ({ fail = null, hold = null } = {}) => {
    page.fail = fail; page.hold = hold;
    if (!fail && !hold) { await cdp.send("Fetch.disable").catch(() => {}); return; }
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  };
  page.release = async (n = page.held.length) => { for (const id of page.held.splice(0, n)) await cdp.send("Fetch.continueRequest", { requestId: id }).catch(() => {}); };
  page.close = async () => { cdp.close(); try { await fetch(browser.debug + "/json/close/" + target.id, { signal: AbortSignal.timeout(2000) }); } catch {} };
  return page;
}

// ---------------- 页面操作（真实指针 / 触摸 / 手写笔） ----------------
const SHELF = "document.querySelectorAll('#books .book:not(.book-new)').length > 0 && !document.querySelector('#shelf').classList.contains('hidden')";
const NB = "!document.querySelector('#notebook').classList.contains('hidden')";
const BUSY = "window.dyna.busy()";
const rectExpr = (jsEl) => `(() => { const e = ${jsEl}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`;
async function clickAt(page, rect, what) {
  assert.ok(rect && rect.w > 0 && rect.h > 0, `${what} 可见、可点`);
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", buttons: 1, clickCount: 1 });
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", buttons: 0, clickCount: 1 });
}
const clickSel = (page, sel) => page.ev(rectExpr(`document.querySelector(${JSON.stringify(sel)})`)).then((r) => clickAt(page, r, sel));
// 点书架上的一本书。回书架之后书架会重新取一次列表、把卡片整个换掉：等这张卡连续两次是同一个了再点（否则会点在刚被换掉的旧卡片上）
async function clickBook(page, title) {
  const find = `[...document.querySelectorAll('#books .book:not(.book-new)')].find((x) => x.querySelector('h4')?.textContent === ${JSON.stringify(title)})`;
  let prev = null;
  for (let i = 0; i < 200; i++) {
    const m = await page.ev(`(() => { const b = ${find}; if (!b) return null; return b.dataset.probeMark || (b.dataset.probeMark = "m" + Math.random()); })()`);
    if (m && m === prev) break;
    prev = m; await sleep(80);
  }
  // 先滚到视野里再量位置（书架长了以后靠下的卡片在首屏之外，点不到）
  await page.ev(`(() => { const b = ${find}; b.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(120);
  await page.ev(rectExpr(`[...document.querySelectorAll('#books .book:not(.book-new)')].find((b) => b.dataset.probeMark === ${JSON.stringify(prev)})`)).then((r) => clickAt(page, r, "笔记本「" + title + "」"));
}
// 逻辑坐标 → 页面坐标（按画布当前的缩放与平移算）
const ptExpr = (lx, ly) => `(() => { const r = document.querySelector('#paper').getBoundingClientRect(); return { x: r.left + ${lx} / 1200 * r.width, y: r.top + ${ly} / 1600 * r.height }; })()`;
const touch = (page, type, pts) => page.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 2, radiusY: 2, force: 1 })) });
const penEv = (page, type, x, y, buttons, clickCount = 1) => page.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount, pointerType: "pen", force: type === "mouseReleased" ? 0 : 0.5 });
async function penStroke(page, a, b, n = 8) {
  const p0 = await page.ev(ptExpr(a[0], a[1])), p1 = await page.ev(ptExpr(b[0], b[1]));
  await penEv(page, "mousePressed", p0.x, p0.y, 1);
  for (let i = 1; i <= n; i++) { await penEv(page, "mouseMoved", p0.x + (p1.x - p0.x) * i / n, p0.y + (p1.y - p0.y) * i / n, 1); await sleep(12); }
  await penEv(page, "mouseReleased", p1.x, p1.y, 0);
}
const zoomOf = (page) => page.ev(`document.querySelector('#paper').style.transform || '(none)'`);
// 主画面（抽屉之外）与提示条里「看得见的文字」：按文本所在元素是否在视口内判断，抽屉里移出屏幕的不算
const VIS = `const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight; }; const outSide = (e) => !e.closest('#side');`;
const visibleTexts = (page) => page.ev(`(() => { ${VIS} const own = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim(); return [...document.querySelectorAll('#notebook *, #toast')].filter((e) => outSide(e) && vis(e) && own(e)).map(own); })()`);
const visibleBtnRect = (page, label) => page.ev(`(() => { ${VIS} const e = [...document.querySelectorAll('#notebook button')].find((b) => outSide(b) && !b.disabled && (b.textContent || '').trim() === ${JSON.stringify(label)} && vis(b)); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
const skipOnboard = (page) => page.ev(`(() => { const d = document.querySelector('#dlgOnboard'); if (d && d.open) { d.returnValue = 'skip'; d.close(); } return true; })()`);
const userItem = (id, y) => ({ id, t: "stroke", who: "user", kind: "ink", w: 3.2, created: 1700000000000, pts: [[100, y, 0.5], [140, y + 10, 0.5], [180, y + 5, 0.5]] });
const seed = async (srv, title, y = 300) => { const nb = await srv.api("/api/notebooks", { method: "POST", body: { purpose: title, lang: "zh" } }); await srv.api("/api/notebooks/" + nb.id, { method: "PUT", body: { pages: [{ items: [userItem("seed-user-1", y)] }], log: [] } }); return nb.id; };
const userInk = (nb) => nb.pages.flatMap((p) => p.items).filter((i) => i.who === "user" && i.id !== "seed-user-1");
const near = (p, [x, y], d = 30) => Math.hypot(p[0] - x, p[1] - y) < d;
// 等某个接口请求结束（按方法与地址尾巴）
async function waitReq(page, method, tail, timeout = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (page.reqs.some((r) => r.method === method && r.url.endsWith(tail) && r.done)) return true; await sleep(60); }
  return false;
}
// 回书架后书架会重新取一次列表、把卡片整个换掉：等这次重取结束（mark 之后的那一次）再点卡片，否则会点在刚被换掉的旧卡片上
async function shelfSettled(page, mark = 0) {
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) { if (page.reqs.slice(mark).some((r) => r.method === "GET" && /\/api\/notebooks$/.test(r.url) && r.done)) break; await sleep(60); }
  await sleep(120);
}
// 真实鼠标在纸上写一笔（逻辑坐标 → 页面坐标），返回前抬笔
async function mouseStroke(page, a, b, n = 10) {
  const p = await page.ev(`(() => { const r = document.querySelector('#paper').getBoundingClientRect(); const f = (lx, ly) => ({ x: r.left + lx / 1200 * r.width, y: r.top + ly / 1600 * r.height }); return [f(${a[0]}, ${a[1]}), f(${b[0]}, ${b[1]})]; })()`);
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p[0].x, y: p[0].y });
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p[0].x, y: p[0].y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= n; i++) { await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p[0].x + (p[1].x - p[0].x) * i / n, y: p[0].y + (p[1].y - p[0].y) * i / n, button: "left", buttons: 1 }); await sleep(10); }
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p[1].x, y: p[1].y, button: "left", buttons: 0, clickCount: 1 });
}
// 纸面上的「墨量」：画布上深色像素的个数（每隔 4 个采一个）。不用页面里的任何接口，修复前后都能量
const inkAmount = (page) => page.ev(`(() => { const c = document.querySelector('#paper'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] < 330) n++; return n; })()`);
const isPut = (url) => /\/api\/notebooks\/[a-z0-9-]+$/i.test(url);
const createViaUi = async (page, purpose) => {
  await page.ev(`document.querySelector('#btnNew').click(); true`);
  assert.ok(await page.waitFor(`document.querySelector('#dlgNew')?.open`, 10000), "新建对话框打开了");
  await page.ev(`(() => { const i = document.querySelector('#dlgNew [name=purpose]'); i.value = ${JSON.stringify(purpose)}; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#dlgNew .dlg-actions button[value="ok"]').click(); return true; })()`);
  assert.ok(await page.waitFor(NB, 15000), "新建的笔记本打开了");
};

// ---------------- 纯函数 / 源码级 ----------------
test("文案：这一轮新增的 key 中英成对，且是学习者语言（不带技术词）", () => {
  for (const k of ["nbGoneHint", "backToShelf", "errNoOps", "guideOfferGone", "noticeOpen", "saveFailedExit", "leaveAnyway"]) {
    assert.equal(typeof STR.zh[k], "string", `zh 有 ${k}`);
    assert.equal(typeof STR.en[k], "string", `en 有 ${k}`);
    for (const s of [STR.zh[k], STR.en[k]]) assert.doesNotMatch(s, /JSON|fetch|XHR|http|\b\d{3}\b|localStorage|request/i, `${k} 不带技术词：${s}`);
  }
  for (const k of ["replayWarnWhy"]) {
    assert.equal(typeof STR.zh[k], "function", `zh 有 ${k}`); assert.equal(typeof STR.en[k], "function", `en 有 ${k}`);
    for (const s of [STR.zh[k]("某原因。"), STR.en[k]("Some reason.")]) assert.doesNotMatch(s, /JSON|fetch|XHR|http|\b\d{3}\b|localStorage|request|undefined/i, `${k} 不带技术词：${s}`);
    assert.match(STR.zh.replayWarnWhy("这个 Key 不能用。"), /这个 Key 不能用/, "横幅里带着原因");
    assert.match(STR.zh.replayWarnWhy("x"), /不读你写的字/, "仍然明说回放不读字"); assert.match(STR.en.replayWarnWhy("x"), /does not read what you write/);
  }
  assert.match(STR.zh.errNoOps, /再试一次/); assert.match(STR.en.errNoOps, /try again/i);
  assert.match(STR.zh.nbGoneHint, /回书架/); assert.match(STR.en.nbGoneHint, /Back to shelf/);
  assert.match(STR.zh.saveFailedExit, /会丢失/); assert.match(STR.en.saveFailedExit, /will be lost/, "出口的提示写明后果");
  assert.equal(STR.zh.leaveAnyway, "仍然回书架"); assert.equal(STR.en.leaveAnyway, "Leave anyway");

  // 设置没存上时写在设置框里的那一句（front1-11 / baseurl_needs_key）：成对、学习者语言、说明「还没保存」
  for (const k of ["settingsSaveFailed", "privacyNote", "errBaseURLChanged"]) {
    assert.equal(typeof STR.zh[k], "string", `zh 有 ${k}`);
    assert.equal(typeof STR.en[k], "string", `en 有 ${k}`);
    for (const s of [STR.zh[k], STR.en[k]]) assert.doesNotMatch(s, /JSON|fetch|XHR|http|\b\d{3}\b|localStorage|request/i, `${k} 不带技术词：${s}`);
  }
  assert.match(STR.zh.settingsSaveFailed, /没有保存/); assert.match(STR.en.settingsSaveFailed, /not saved/i);
  // front1-09 隐私说明如实：不再无条件地说「数据都留在本机」——请 AI 同桌帮忙时会发送什么、发给谁，与帮助页口径一致
  for (const k of ["ob1Lead", "profileLocalNote", "privacyNote"]) {
    for (const s of [STR.zh[k], STR.en[k]]) assert.doesNotMatch(s, /数据都留在本机|只存在这台电脑上|keeps everything on it|stay on this computer and|all data/i, `${k} 不再说反话：${s}`);
  }
  assert.match(STR.zh.ob1Lead, /截图/); assert.match(STR.zh.ob1Lead, /档案/); assert.match(STR.zh.ob1Lead, /模型服务商/);
  assert.match(STR.en.ob1Lead, /picture of this page/); assert.match(STR.en.ob1Lead, /provider/);
  assert.match(STR.zh.profileLocalNote, /发给/); assert.match(STR.zh.profileLocalNote, /模型服务商/); assert.match(STR.en.profileLocalNote, /sent to the model provider/);
  for (const s of [STR.zh.privacyNote, STR.en.privacyNote]) assert.match(s, /截图|picture of this page/, `设置里的说明点名了截图：${s}`);
  assert.match(STR.zh.privacyNote, /档案/); assert.match(STR.en.privacyNote, /profile/i);
  assert.match(STR.zh.privacyNote, /最近几轮/); assert.match(STR.en.privacyNote, /last few exchanges/);
  // 设置框里有这一句（服务商 / Key 下面），状态行也在（存不上时那句人话写在这里）
  const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
  assert.match(html, /<p class="muted" data-i18n="privacyNote"><\/p>/, "设置框里有隐私说明");
  assert.match(html, /<p id="settingsState"[^>]*role="status"/, "设置框里有「还没保存」的状态行");
});

test("样式：设置框里的状态行不写颜色字面值，空的时不占位", () => {
  const css = fs.readFileSync(path.join(ROOT, "public/style.css"), "utf8");
  assert.match(css, /#settingsState:empty\s*\{\s*display:\s*none/, "空的状态行不显示");
  assert.doesNotMatch(css.slice(css.indexOf("#settingsState") - 1).split("\n").find((l) => l.startsWith("#settingsState {")) || "", /#[0-9a-fA-F]{3,8}/, "状态行的颜色只用变量");
});

test("样式：墨水屏与「减少动态效果」下，忙碌圆点（伪元素）与过渡都不再有动画", () => {
  const css = fs.readFileSync(path.join(ROOT, "public/style.css"), "utf8");
  assert.match(css, /body\.eink[^{}]*::before[^{}]*\{[^}]*animation: none/, "墨水屏：伪元素上的动画也关掉（body.eink * 选不到 ::before）");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*::before[^}]*animation: none/, "减少动态效果：伪元素上的动画关掉");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*transition: none/, "减少动态效果：过渡关掉");
});

// ---------------- 浏览器级：一个实例里连续做多步 ----------------
test("课堂页输入手感 / 墨水屏 / 出错提示（隔离实例 + 无头 Edge）", { skip: SKIP, timeout: 150000 }, async (t) => {
  // 服务与浏览器都在 try 里起：哪一步没起来，finally 也会把先起的收干净（否则进程会被留着不退）
  let fake = null, srv = null, real = null, browser = null, page = null;
  const T0 = Date.now();
  // 看门狗：卡住了也不能把进程、服务、浏览器留在机器上（退出钩子里的 LEFTOVERS 兜底同步清理）
  const watchdog = setTimeout(() => { console.error("看门狗：用例卡住了，强制收尾退出"); process.exit(3); }, 140000);
  watchdog.unref();
  try {
    fake = await startFakeModel();
    srv = await startServer({ mock: true });                      // 演示回放：课堂回合是预置剧本
    real = await startServer({ fakePort: fake.port });            // 真实回合：指向本地假模型
    browser = await startBrowser();
    page = await newPage(browser);
    const cost = (label) => t.diagnostic(`${label}：累计 ${((Date.now() - T0) / 1000).toFixed(1)}s`);
    try {
    const A = { palm: [500, 900], penA: [300, 500], penB: [520, 540] };
    await seed(real, "解析用");
    const CLEAN = "干净的本子";
    const idCleanReal = await seed(real, "解析用").then(() => seed(real, CLEAN, 200));   // 真实回合那台：A1 用
    const idRace = await seed(srv, "竞态", 400), idRev = await seed(srv, "版本号", 450);
    await seed(srv, "出口", 500);
    const idEink = await seed(srv, "墨水屏"), idPalm = await seed(srv, "手掌先落", 1300), idNotice = await seed(srv, "出错提示", 600), idGone = await seed(srv, "别处被删", 900), idAnim = await seed(srv, "动效", 1100);
    // 打开一本干净的本子（带一笔学习者笔迹，所以不会自动开场）；上一条用例停在别的本子里时先回书架
    const PEEK = "({ toast: document.querySelector('#toast').classList.contains('hidden') ? null : document.querySelector('#toast').textContent, shelf: !document.querySelector('#shelf').classList.contains('hidden'), cards: [...document.querySelectorAll('#books .book:not(.book-new) h4')].map((h) => h.textContent).slice(0, 12) })";
    // 打开一本书架页。每次都从重新打开这一页开始：上一条用例停在什么状态、中断在哪里都不影响。eink：要墨水屏模式
    const openApp = async (base, { eink = false } = {}) => {
      await page.route({});
      if (!eink) await page.ev(`localStorage.removeItem('dyna.eink'); true`);   // 应用壳会把网址里的 ?eink=1 记到本设备：这里要的是正常模式
      await page.go(base + "/index.html?dev=1&autostart=1" + (eink ? "&eink=1" : ""));
      assert.ok(await page.waitFor(`window.dyna && ${SHELF}`, 30000), `书架出来了：${JSON.stringify(await page.ev(PEEK).catch((e) => e.message))}`);
      await skipOnboard(page);
      await shelfSettled(page);
    };
    // 打开一本干净的本子（带一笔学习者笔迹，所以不会自动开场）
    const openClean = async (title, opts) => { await openApp(srv.base, opts); await clickBook(page, title);
      assert.ok(await page.waitFor(NB, 15000), `打开了「${title}」：${JSON.stringify(await page.ev(PEEK).catch((e) => e.message))} ${JSON.stringify(page.errors.slice(-3))}`);
      await page.ev(`(() => { const a = document.querySelector('#autoReply'); if (a.checked) a.click(); return true; })()`);
    };
    // 数动画帧：包一层 requestAnimationFrame（页面脚本调用的是全局的这个名字）
    const RAF = `window.__raf = 0; const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => raf((now) => { window.__raf++; cb(now); });`;
    const WRITE_JSONL = JSON.stringify({ op: "write", text: "你好呀", x: 100, y: 150, w: 400, size: 34 }) + "\n" + JSON.stringify({ op: "path", d: "M 100 260 L 420 262", width: 3 });
    const HATCH_JSONL = JSON.stringify({ op: "path", d: "M 100 100 L 420 100 L 420 320 L 100 320 Z", fill: "hatch", outline: false, gap: 12 });

    // ================= 平板竖屏（1024×1366，规格里的第一形态）=================
    await page.viewport(1024, 1366);
    await page.cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });

    await t.test("front1-08 / front1-18 墨水屏：忙碌圆点不再闪；落笔动画直接呈现终态", async () => {
      await openClean("墨水屏", { eink: true });
      assert.equal(await page.ev(`document.body.classList.contains('eink')`), true, "这一页在墨水屏模式");
      await page.ev(`(() => { ${RAF} return true; })()`);
      await page.ev(`window.dyna.replay(${JSON.stringify(WRITE_JSONL)})`);
      const frames = await page.ev("window.__raf");
      assert.equal(frames, 0, `墨水屏下写一段字、画一条线没有用动画帧（用了 ${frames} 帧：还在逐笔演）`);
      const drawn = await page.ev(`window.dyna.elements()`);
      assert.ok(drawn.includes("你好呀"), `终态已经画在纸上：${drawn.slice(0, 80)}`);
      await page.ev("window.dyna.go('ask'); true");
      const dot = await page.ev(`({ busy: document.querySelector('#status').classList.contains('busy'), anim: getComputedStyle(document.querySelector('#status'), '::before').animationName })`);
      assert.equal(dot.busy, true, "回合进行中（状态栏是忙碌态）");
      assert.equal(dot.anim, "none", `墨水屏下忙碌圆点没有运行中的动画（现在是 ${dot.anim}）`);
    });

    await t.test("front1-07 手掌先于笔落屏：手掌不会被记成笔画，笔的第一笔照常写下", async () => {
      await openClean("手掌先落");                                // 重新打开的一页：还没用过手写笔
      assert.equal(await page.ev(`document.body.classList.contains('eink')`), false, "这一页在正常模式（下面的用例要看到动画）");
      const palm = await page.ev(ptExpr(...A.palm)), a = await page.ev(ptExpr(...A.penA)), b = await page.ev(ptExpr(...A.penB));
      await touch(page, "touchStart", [[palm.x, palm.y]]); await sleep(60);   // 手掌先落屏
      await penEv(page, "mousePressed", a.x, a.y, 1); await sleep(30);        // 笔落下并写一段
      for (let i = 1; i <= 8; i++) { await penEv(page, "mouseMoved", a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8, 1); await sleep(16); }
      await penEv(page, "mouseReleased", b.x, b.y, 0);
      await sleep(1400);                                         // 笔已经拿开一小段时间，手掌还搭在纸上
      await touch(page, "touchMove", [[palm.x, palm.y], [palm.x + 60, palm.y + 30]]); await sleep(80);   // 手掌挪了挪，多出一个接触点
      for (let i = 1; i <= 4; i++) { await touch(page, "touchMove", [[palm.x - i * 10, palm.y], [palm.x + 60 + i * 30, palm.y + 30]]); await sleep(25); }
      await touch(page, "touchEnd", []); await sleep(1500);
      const ink = userInk(await srv.api("/api/notebooks/" + idPalm));
      assert.equal(await zoomOf(page), "(none)", "搭在纸上的手掌多出一个接触点，不会被当成双指捏合（画面不缩放、不跳走）");
      assert.deepEqual(ink.filter((s) => near(s.pts[0], A.palm)).length, 0, `没有手掌留下的墨迹：${JSON.stringify(ink.map((s) => s.pts[0]))}`);
      assert.ok(ink.some((s) => s.pts.length >= 5 && near(s.pts[0], A.penA, 12) && near(s.pts.at(-1), A.penB, 12)), `笔的那一条线写下了：${JSON.stringify(ink.map((s) => [s.pts.length, s.pts[0]]))}`);
    });

    await t.test("front1-05 放大后快速点两下：笔和手指不再被当成双击，缩放保留；鼠标双击照常复位", async () => {
      // 找一个确实落在画布上、没被悬浮控件挡住的点
      const spot = () => page.ev(`(() => { for (let y = 140; y < innerHeight - 120; y += 50) for (let x = 60; x < innerWidth - 110; x += 37) { if (document.elementFromPoint(x, y)?.id === 'paper') return { x, y }; } return null; })()`);
      for (const kind of ["pen", "touch", "mouse"]) {
        await page.ev(`document.querySelector('#btnZoomReset').click(); document.querySelector('#btnZoomIn').click(); document.querySelector('#btnZoomIn').click(); true`);
        await sleep(250);
        const before = await zoomOf(page);
        assert.match(before, /scale\(1\.56/, "先放大到 156%");
        const c = await spot();
        assert.ok(c, "画布上找到一个能点的位置");
        if (kind === "touch") {
          await touch(page, "touchStart", [[c.x, c.y]]); await touch(page, "touchEnd", []); await sleep(130);
          await touch(page, "touchStart", [[c.x + 2, c.y + 1]]); await touch(page, "touchEnd", []); await sleep(450);
        } else {
          await page.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: c.x, y: c.y, button: "left", buttons: 1, clickCount: 1, pointerType: kind });
          await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: c.x, y: c.y, button: "left", buttons: 0, clickCount: 1, pointerType: kind });
          await sleep(130);
          await page.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: c.x + 2, y: c.y + 1, button: "left", buttons: 1, clickCount: 2, pointerType: kind });
          await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: c.x + 2, y: c.y + 1, button: "left", buttons: 0, clickCount: 2, pointerType: kind });
          await sleep(450);
        }
        const after = await zoomOf(page);
        if (kind === "mouse") assert.equal(after, "(none)", "鼠标双击画布：复位到 100%");
        else assert.equal(after, before, `${kind === "pen" ? "手写笔" : "手指"}快速点两下：缩放和平移都保留（之前 ${before} → 现在 ${after}）`);
      }
    });

    await t.test("front1-06 用过手写笔之后：双指捏合缩放恢复可用；单指仍不写字（防手掌误触保留）", async () => {
      await page.ev(`document.querySelector('#btnZoomReset').click(); true`);
      await sleep(1400);                                         // 刚用过笔的这一小段时间里，手指一概当作手掌
      const c = await page.ev(ptExpr(600, 700));
      await touch(page, "touchStart", [[c.x - 40, c.y], [c.x + 40, c.y]]);
      for (let i = 1; i <= 6; i++) { await touch(page, "touchMove", [[c.x - 40 - i * 18, c.y], [c.x + 40 + i * 18, c.y]]); await sleep(30); }
      await touch(page, "touchEnd", []); await sleep(250);
      const z = await zoomOf(page);
      assert.match(z, /scale\(/, `用过笔之后双指捏合：画布放大了（现在是 ${z}）`);
      await page.ev(`document.querySelector('#btnZoomReset').click(); true`);
      await sleep(200);
      const before = userInk(await srv.api("/api/notebooks/" + idPalm)).length;
      const q = await page.ev(ptExpr(200, 200));
      await touch(page, "touchStart", [[q.x, q.y]]);
      for (let i = 1; i <= 8; i++) { await touch(page, "touchMove", [[q.x + i * 20, q.y + i * 4]]); await sleep(25); }
      await touch(page, "touchEnd", []); await sleep(1500);
      assert.equal(userInk(await srv.api("/api/notebooks/" + idPalm)).length, before, "用过笔之后单指在纸上划：不留下笔画");
      // 对照：笔照常能写
      await penStroke(page, [200, 1300], [420, 1360]);
      await sleep(1500);
      assert.equal(userInk(await srv.api("/api/notebooks/" + idPalm)).length, before + 1, "笔照常能写");
    });

    await t.test("front1-04 平板上：回合进行中主画面上有「停止」；出错时主画面看得见原因和「再试一次」", async () => {
      await openClean("出错提示");
      await page.ev("window.dyna.go('ask'); true");
      assert.ok(await page.waitFor(BUSY, 8000), "回合开始了");
      assert.equal(await page.ev(`document.querySelector('#side').classList.contains('open')`), false, "抽屉是收起的");
      const stop = await visibleBtnRect(page, STR.zh.stop);
      assert.ok(stop, "回合进行中：主画面（抽屉之外）看得见「停止」");
      await clickAt(page, stop, "主画面上的「停止」");
      assert.ok(await page.waitFor(`!${BUSY}`, 3000), "点它就停下");
      // 出错：真实回合和回放都放不出来
      await page.route({ fail: (url) => /\/api\/ai\/turn|\/api\/demo\/replay/.test(url) });
      await page.ev("window.dyna.go('ask'); true");
      assert.ok(await page.waitFor(`!${BUSY} && !!document.querySelector('#status .btn')`, 15000), "留了「再试一次」");
      const st = await page.ev(`({ text: document.querySelector('#status').firstChild?.textContent ?? '', cls: document.querySelector('#status').className })`);
      assert.ok(st.cls.includes("err"), `状态栏是出错态：${st.cls}`);
      const seen = await visibleTexts(page);
      assert.ok(seen.some((s) => s.includes(st.text)), `出错的话在主画面上看得见（抽屉收起）：${JSON.stringify(seen.slice(0, 8))}`);
      assert.ok(await visibleBtnRect(page, STR.zh.retry), "主画面上有「再试一次」");
      await page.route({});
    });

    await t.test("walk-04 笔记本在别处被删后：不再自动保存，说清「已经不在了」，给回书架的路", async () => {
      await openClean("别处被删");
      await srv.api("/api/notebooks/" + idGone, { method: "DELETE" });   // 另一处删掉了这本笔记本
      page.reqs.length = 0;
      await penStroke(page, [200, 1000], [420, 1060]);
      assert.ok(await waitReq(page, "PUT", "/api/notebooks/" + idGone), "这一笔的保存请求发出去了");
      await sleep(400);
      const st = await page.ev(`({ text: window.dyna.status(), btn: document.querySelector('#status .btn')?.textContent ?? null })`);
      assert.ok(st.text.includes(STR.zh.errNoNotebook), `状态栏说清笔记本已经不在了：${st.text}`);
      assert.ok(st.text.includes("不会") || st.text.includes("没有"), `并说明之后写的不保存：${st.text}`);
      assert.equal(st.btn, STR.zh.backToShelf, `给「回书架」：${st.btn}`);
      assert.ok(await visibleBtnRect(page, STR.zh.backToShelf), "平板上：主画面也看得见「回书架」");
      // 再写一笔：不再往服务端发保存请求（本子已经不在了，发了也只会失败）
      page.reqs.length = 0;
      await penStroke(page, [200, 1200], [420, 1260]);
      await sleep(1500);
      const puts = page.reqs.filter((r) => r.method === "PUT" && r.url.endsWith("/api/notebooks/" + idGone));
      assert.deepEqual(puts.map((r) => r.url.slice(-12)), [], `本子不在了之后不再自动保存（发了 ${puts.length} 次）`);
      await page.ev(`document.querySelector('#status .btn').click(); true`);
      assert.ok(await page.waitFor(SHELF, 15000), "点「回书架」回到书架");
    });

    await t.test("front1-18 减少动态效果：过渡关掉、忙碌圆点不闪；落笔动画直接呈现终态；正常模式照常演", async () => {
      await openClean("动效");
      await page.ev(`(() => { ${RAF} return true; })()`);
      await page.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await sleep(100);
      const css = await page.ev(`({ side: getComputedStyle(document.querySelector('#side')).transitionDuration, tool: getComputedStyle(document.querySelector('#toolbar')).transitionDuration })`);
      assert.equal(css.side, "0s", `抽屉的过渡关掉（现在是 ${css.side}）`);
      assert.equal(css.tool, "0s", `工具栏的过渡关掉（现在是 ${css.tool}）`);
      await page.ev("window.dyna.go('ask'); true");
      const dot = await page.ev(`({ busy: document.querySelector('#status').classList.contains('busy'), anim: getComputedStyle(document.querySelector('#status'), '::before').animationName })`);
      assert.equal(dot.busy, true, "回合进行中");
      assert.equal(dot.anim, "none", `减少动态效果下忙碌圆点没有动画（现在是 ${dot.anim}）`);
      await page.ev(`document.querySelector('#btnStop').click(); true`);
      assert.ok(await page.waitFor(`!${BUSY}`, 3000));
      await page.ev("window.__raf = 0; true");
      await page.ev(`window.dyna.replay(${JSON.stringify(WRITE_JSONL)})`);
      const still = await page.ev("window.__raf");
      assert.equal(still, 0, `减少动态效果下写一段字、画一条线没有用动画帧（用了 ${still} 帧）`);
      assert.ok((await page.ev("window.dyna.elements()")).includes("你好呀"), "终态已经画在纸上");
      // 正常模式不变：关掉系统开关，同样的内容照常逐笔画
      await page.cdp.send("Emulation.setEmulatedMedia", { features: [] });
      assert.ok(await page.waitFor("!matchMedia('(prefers-reduced-motion: reduce)').matches", 5000), "系统的「减少动态效果」已经关掉");
      await page.ev("window.__raf = 0; true");
      await page.ev(`window.dyna.replay(${JSON.stringify(WRITE_JSONL)})`);
      const live = await page.ev(`({ frames: window.__raf, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches, eink: document.body.classList.contains('eink'), drawing: window.dyna.animating(), el: window.dyna.elements().split('\\n').length })`);
      assert.ok(live.frames > 0, `正常模式下照常按笔顺落笔（用了 ${live.frames} 帧）：${JSON.stringify(live)}`);
    });

    await t.test("walk-26 排线填充不再触发「动画出错」：帧时间戳比落笔时刻早时进度不变成负数", async () => {
      // 机器忙的时候，动画帧的时间戳可能比落笔时记下的时刻还早（主线程落后一整帧时）：让每一帧的时间戳都早 24 毫秒来稳定复现
      await page.ev(`(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => raf((now) => cb(now - 24)); return true; })()`);
      page.warns.length = 0;
      await page.ev(`window.dyna.replay(${JSON.stringify(HATCH_JSONL)})`);
      const bad = page.warns.filter((w) => /动画出错|绘制失败/.test(w));
      assert.deepEqual(bad, [], "排线逐笔画出，没有被吞掉的异常");
      const ink = await page.ev(`({ strokes: window.dyna.aiStrokes(), drawing: window.dyna.animating() })`);
      assert.ok(ink.strokes >= 8 && ink.drawing === 0, `排线都画完、定稿在纸上（${ink.strokes} 笔，画到一半的 ${ink.drawing} 笔）`);
    });
    await page.cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    cost("平板");

    // ================= 电脑（1440×900）=================
    await page.viewport(1440, 900);
    await openApp(srv.base);                                     // 重新打开：撤掉上面打的时间戳补丁，回到书架

    await t.test("walk-07 新建对话框：学习者显式选过的项不被悄悄改掉；配套资料消失时退回普通笔记本并说明", async () => {
      const dlg = `document.querySelector('#dlgNew')`, inp = `document.querySelector('#dlgNew [name=purpose]')`, sel = `document.querySelector('#guideOffer select')`;
      const type = (text) => page.ev(`(() => { const i = ${inp}; i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); return { v: ${sel}.value, hidden: ${sel}.options[1].hidden, offer: !document.querySelector('#guideOffer').classList.contains('hidden') }; })()`);
      await page.ev(`${dlg}.open || document.querySelector('#btnNew').click(); true`);
      assert.ok(await page.waitFor(`${dlg}.open`, 10000));
      assert.deepEqual(await type("万有引力"), { v: "no", hidden: false, offer: true }, "有配套资料：选项出现，默认仍是普通笔记本");
      assert.deepEqual(await type("光合作用是怎么回事"), { v: "no", hidden: true, offer: true }, "没动过下拉：选中项一直是普通笔记本");
      await type("万有引力");
      await page.ev(`(() => { const s = ${sel}; s.value = 'yes'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);   // 学习者亲手选了「动手探索」
      assert.equal(await page.ev(`${sel}.value`), "yes");
      await page.ev(`document.querySelector('#toast').classList.add('hidden'); true`);
      const after = await type("光合作用是怎么回事");
      assert.equal(after.v, "no", `配套资料消失：退回普通笔记本，而不是「让 AI 同桌现场设计互动」（现在是 ${after.v}）`);
      assert.ok((await page.ev(`document.querySelector('#toast').classList.contains('hidden') ? null : document.querySelector('#toast').textContent`))?.includes(STR.zh.guideOfferGone), "并说明一句");
      await page.ev(`${dlg}.close('cancel'); true`);
    });

    await t.test("server-06（界面一半）「关于我」：档案历史的三种形状都能打开、都看得懂", async () => {
      const history = [
        { at: "2026-12-20T10:00:00.000Z", summary: "旧版本留下的摘要", notebook: "旧本", changes: ["新增：喜欢看图理解"] },
        { at: "2026-12-21T10:00:00.000Z", notebook: "月亮为什么不会掉下来", changes: ["新增：知道了轨道", "修正：分不清失重"] },
        { at: "2026-12-22T10:00:00.000Z", summary: "只剩摘要的一条" },
      ];
      await page.ev(`(() => { const f = window.fetch; window.__origFetch = f; window.fetch = (u, o) => /\\/api\\/profile$/.test(String(u)) && (!o || !o.method || o.method === 'GET') ? Promise.resolve(new Response(JSON.stringify({ text: "", history: ${JSON.stringify(history)} }), { status: 200, headers: { "Content-Type": "application/json" } })) : f(u, o); return true; })()`);
      try {
        await page.ev(`document.querySelector('#btnProfile').click(); true`);
        assert.ok(await page.waitFor(`document.querySelector('#dlgProfile').open`, 6000), "对话框打开了（之前：第三条没有 changes，渲染时抛错，对话框打不开）");
        const items = await page.ev(`[...document.querySelectorAll('#profileHistory li')].map((li) => li.textContent)`);
        assert.equal(items.length, 3, `三条历史都列出：${JSON.stringify(items)}`);
        assert.ok(items.some((s) => s.includes("喜欢看图理解")), "齐全的形状：显示改动");
        assert.ok(items.some((s) => s.includes("月亮为什么不会掉下来") && s.includes("分不清失重")), "合上笔记本追加的（没有摘要）：显示笔记本名与改动");
        assert.ok(items.some((s) => s.includes("只剩摘要的一条")), "旧版本恢复的（没有笔记本名与改动）：显示摘要");
        assert.deepEqual(page.errors.filter((e) => e.startsWith("exception")), [], "没有未处理的异常");
      } finally { await page.ev(`(() => { document.querySelector('#dlgProfile').open && document.querySelector('#dlgProfile').close('cancel'); window.fetch = window.__origFetch; return true; })()`); }
    });

    await t.test("walk-31 书架卡片：悬停能看到完整标题；标题最多折两行", async () => {
      const card = await page.ev(`(() => { const b = [...document.querySelectorAll('#books .book:not(.book-new)')].find((x) => x.querySelector('h4')?.textContent === '月亮为什么不会掉到地球上？') || [...document.querySelectorAll('#books .book:not(.book-new)')][0]; const h = b.querySelector('h4'); return { title: b.title, h4: h.textContent, clamp: getComputedStyle(h).webkitLineClamp, space: getComputedStyle(h).whiteSpace }; })()`);
      assert.equal(card.title, card.h4, `卡片带完整标题的悬停提示（现在是「${card.title}」）`);
      assert.equal(card.clamp, "2", `标题最多折两行，不再一行截断（现在是 ${card.clamp}）`);
    });

    await t.test("walk-29 / front1-25 漫游：读笔迹阶段状态栏有文字；回放瞬时完成时不显示 0.0 秒", async () => {
      await page.ev(`document.querySelector('#btnRoam').click(); true`);
      assert.ok(await page.waitFor(NB, 15000), "漫游笔记本打开了");
      await page.ev(`window.dyna.write('你好', 200, 300, 40); true`);
      await page.route({ hold: (url) => /\/api\/ai\/roam/.test(url) });
      await page.ev("window.dyna.go('ask'); true");
      // 等模型回话的这一段：请求被扣着，状态栏应当写明「正在识别笔迹」（之前只有一个秒数）
      assert.ok(await page.waitFor(`window.dyna.status().startsWith(${JSON.stringify(STR.zh.readingInk)})`, 1500), `读笔迹阶段状态栏写明在做什么：现在是「${await page.ev("window.dyna.status()")}」（之前只有秒数）`);
      await sleep(300);
      await page.release();
      await page.route({});
      assert.ok(await page.waitFor(`window.dyna.status().includes(${JSON.stringify(STR.zh.preview)})`, 10000), `回放完成：${await page.ev("window.dyna.status()")}`);
      const slow = await page.ev(`({ text: window.dyna.status(), cls: document.querySelector('#status').className })`);
      assert.ok(slow.text.includes(STR.zh.demoTag), `演示态如实标注：${slow.text}`);
      assert.match(slow.text, /\d+\.\ds$/, `确实等了一会儿的：照常写用了几秒：${slow.text}`);
      // 瞬时完成的回放（不足 0.1 秒）：不再写「0.0s」
      await page.ev("window.dyna.go('ask'); true");
      assert.ok(await page.waitFor(`window.dyna.status().includes(${JSON.stringify(STR.zh.preview)}) && window.dyna.status() !== ${JSON.stringify(slow.text)}`, 10000), `第二次回放完成：${await page.ev("window.dyna.status()")}`);
      const done = await page.ev(`({ text: window.dyna.status(), cls: document.querySelector('#status').className })`);
      assert.ok(!/\b0\.0s/.test(done.text), `瞬时完成的回放不显示「0.0s」：${done.text}`);
      assert.equal(/(^|\s)err(\s|$)/.test(done.cls), false, `正常状态不用出错色：${done.cls}`);
    });

    // ================= 独立评审对上一批的三条（A1 / A2 / A3）=================
    // A1 的正文：放在真实回合（本地假模型）那段跑——假模型只回一个 draw 动作，几秒就能走到「回传早已结束、只剩插画还在画」这一段（演示剧本要画十几秒）
      const runA1 = async (server) => {
      await openApp(server.base);
      // 先扣住插画的请求：等其余动作都画完（「停止」收起 = 这一回合在页面这一头已经结束、liveTurn 已清空），再放行插画
      await page.route({ hold: (url) => /\/api\/ai\/draw/.test(url) });
      fakeMode = "draw";
      await createViaUi(page, "万有引力");
      assert.ok(await page.waitFor(BUSY, 10000), "开场回合开始了");
      assert.ok(await page.waitFor(`document.querySelector('#btnStop').classList.contains('hidden') && document.querySelector('#btnReplay').classList.contains('hidden')`, 20000), "回传和其余动作都结束了");
      assert.ok(page.held.length >= 1, "插画的请求还扣着");
      await page.release();
      assert.ok(await waitReq(page, "POST", "/api/ai/draw", 10000), "插画的回传结束了");
      await sleep(150);                                          // 插画师回得比画得快：这时缓冲里还有没画的几笔
      // 再扣住保存请求：点「书架」之后页面会停在存盘上，这段时间里纸上不该再多出任何东西
      await page.route({ hold: (url, m) => (m === "PUT" && isPut(url)) });
      await clickSel(page, "#btnBack");
      await sleep(150);
      const base = await inkAmount(page);
      const onScreen = await page.ev(`typeof window.dyna.aiStrokes === "function" ? window.dyna.aiStrokes() : null`);
      const samples = [];
      for (let i = 0; i < 8; i++) { await sleep(80); samples.push(await inkAmount(page)); }
      await page.release();
      await page.route({});                                       // 保存放行、拦截撤掉：后面的「回书架」不要再被扣住
      assert.ok(await page.waitFor(SHELF, 15000), "回到书架");
      assert.ok(samples.every((n) => n === base), `点了「书架」之后纸上不再多画（点击后墨量 ${base}，之后的采样 ${JSON.stringify(samples)}）`);
      const id = (await server.api("/api/notebooks")).find((n) => n.title === "万有引力").id;
      const saved = await server.api("/api/notebooks/" + id);
      const strokes = saved.pages.flatMap((p) => p.items).filter((i) => i.who === "ai" && i.t === "stroke").length;
      assert.ok(strokes >= 1 && saved.log.length >= 1, `原笔记本保留离开时已经画完的部分：${strokes} 笔，交流记录 ${saved.log.length} 条`);
      assert.equal(saved.pages.flatMap((p) => p.items).filter((i) => i.moving || i.prog !== undefined || i.t === "hold").length, 0, "没有画到一半的中间态被写进去");
      if (onScreen !== null) assert.equal(strokes, onScreen, `存下来的正是离开那一刻纸上的样子（离开时 ${onScreen} 笔）`);
      await openApp(server.base);
      await clickBook(page, CLEAN);
      assert.ok(await page.waitFor(NB, 15_000), `打开了另一本：${JSON.stringify(await page.ev(PEEK).catch((e) => e.message))} ${JSON.stringify(page.errors.slice(-3))}`);
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor(SHELF, 15000), "再回到书架");
      await sleep(600);
      const other = await server.api("/api/notebooks/" + idCleanReal);
      const foreign = other.pages.flatMap((p) => p.items).filter((i) => i.who !== "user").length;
      assert.deepEqual({ ai: foreign, log: (other.log || []).length }, { ai: 0, log: 0 }, `另一本干净：纸上没有外来的东西，也没有交流记录`);
      await page.route({});
    };

    await t.test("评审 A2 较旧的保存还在路上时切到后台：最终服务端留下的是最新内容", async () => {
      await openClean("竞态");
      await page.route({ hold: (url, m) => (m === "PUT" && isPut(url)) });
      await mouseStroke(page, [200, 300], [420, 360]);          // 保存 ①：先扣住
      await sleep(200);
      await page.release(1);                                     // ① 落地
      await mouseStroke(page, [200, 420], [420, 480]);          // 保存 ②：在路上（扣住）
      await mouseStroke(page, [200, 540], [420, 600]);          // 保存 ③：排在 ② 后面
      await sleep(200);
      await page.ev(`window.dyna.replay(${JSON.stringify(WRITE_JSONL)})`);   // 模型又画了一段：内容变了，但没有触发新的保存
      assert.equal(page.held.length, 1, "这时有一份保存正在路上");
      // 切到后台
      await page.ev(`(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); return true; })()`);
      try {
        await sleep(250);
        await page.release(1);                                   // 路上的 ② 这才落地；③ 和离开前的兜底保存接着发出（都扣着）
        await sleep(500);
        await page.release();                                    // 全部放行：后发的兜底保存比更早排队的 ③ 先到服务端
        await sleep(700);
      } finally { await page.ev(`(() => { delete document.visibilityState; return true; })()`); }
      await page.route({});
      const saved = await srv.api("/api/notebooks/" + idRace);
      const texts = saved.pages.flatMap((p) => p.items).filter((i) => i.who === "ai" && i.t === "text").map((i) => i.text);
      assert.ok(texts.includes("你好呀"), `服务端留下的是最新内容：模型后来画的那段还在（纸上的 AI 文字：${JSON.stringify(texts)}）`);
      assert.equal(userInk(saved).length, 3, `学习者的三笔都在：${JSON.stringify(userInk(saved).map((s) => s.pts[0]))}`);
    });

    await t.test("评审 A3 存不上又出不去：连续没存上后给明确的出口（写明后果），点了先再存一次再放行", async () => {
      await page.viewport(1024, 1366);
      await openClean("出口");
      await page.route({ fail: isPut });                         // 服务停了：保存一律失败
      await mouseStroke(page, [200, 300], [420, 360]);
      assert.ok(await page.waitFor(`!!document.querySelector('#status .btn')`, 8000), "保存失败：状态栏挂了「再试一次」");
      await clickSel(page, "#btnBack");                          // 点「书架」：先被拦下
      await sleep(700);
      assert.equal(await page.ev(NB), true, "第一次：还留在笔记本里（改动都还在屏幕上）");
      const st = await page.ev(`({ text: window.dyna.status(), btns: [...document.querySelectorAll('#status .btn')].map((b) => b.textContent) })`);
      assert.ok(st.btns.some((b) => b !== STR.zh.retry), `除了「再试一次」还有第二个去处：${JSON.stringify(st.btns)}`);
      assert.ok(st.text.includes(STR.zh.saveFailedExit), `提示写明是什么情况、出去会怎样：${st.text}`);
      assert.ok(st.text.includes("会丢失"), `后果要说清：${st.text}`);
      const exit = await visibleBtnRect(page, STR.zh.leaveAnyway);
      assert.ok(exit && exit.h >= 44, "平板上：主画面就看得见「仍然回书架」，而且点得到");
      await clickAt(page, exit, "仍然回书架");
      assert.ok(await page.waitFor(SHELF, 8000), "回到书架");
      await page.route({});
    });

    await t.test("评审 A2（配合服务端的版本号校验）：旧版本的保存被拒收时不报错，对齐版本号后用最新内容再存一次", async () => {
      await openClean("版本号");
      await srv.api("/api/notebooks/" + idRev, { method: "PUT", body: { rev: 50 } });   // 假装另一个标签页已经把这本存到第 50 版
      await mouseStroke(page, [200, 300], [420, 360]);                                  // 这一页还从第 1 版数起：服务端会拒收
      let saved = null;
      for (let i = 0; i < 100 && !(saved && saved.rev === 51 && userInk(saved).length === 1); i++) { await sleep(80); saved = await srv.api("/api/notebooks/" + idRev).catch(() => null); }
      assert.ok(saved && userInk(saved).length === 1, `这一笔最终存上了：${JSON.stringify(saved && { rev: saved.rev, ink: userInk(saved).length })}`);
      assert.equal(saved.rev, 51, `版本号对齐到服务端之后接着往后数（现在是 ${saved.rev}）`);
      assert.ok(!(await page.ev("window.dyna.status()")).includes(STR.zh.saveFailed), `被拒收的那一次不算失败，不惊动学习者：${await page.ev("window.dyna.status()")}`);
      await page.route({});
    });
    cost("电脑");

    // ================= 手机（390×844）=================
    await t.test("walk-32 手机首启引导：标题不把「笔记本」拆开，下半屏不再空着", async () => {
      await page.viewport(390, 844);
      await page.cdp.send("Page.navigate", { url: srv.base + "/index.html?dev=1&onboard=1" });   // 引导会顺手摘掉网址里的 onboard=1，所以不用 page.go
      assert.ok(await page.waitFor(`document.querySelector('#dlgOnboard')?.open`, 20000), "引导第一屏打开了");
      await sleep(500);   // 等第一屏的淡入结束再量
      const m = await page.ev(`(() => { const h = document.querySelector('#obTitle'), tn = h.firstChild, text = h.textContent; const top = (i) => { const r = document.createRange(); r.setStart(tn, i); r.setEnd(tn, i + 1); return Math.round(r.getBoundingClientRect().top); }; const i = text.indexOf('笔记本'); const last = [...document.querySelectorAll('.ob-points li')].at(-1).getBoundingClientRect().bottom; return { text, split: i < 0 ? null : (top(i) !== top(i + 1) || top(i) !== top(i + 2)), gap: Math.round(document.querySelector('.ob-actions').getBoundingClientRect().top - last) }; })()`);
      assert.equal(m.split, false, `标题没有把「笔记本」拆到两行：${m.text}`);
      assert.ok(m.gap < 170, `三点说明与按钮之间不再空出一大片（空隙 ${m.gap}px）`);
      await page.ev(`(() => { const d = document.querySelector('#dlgOnboard'); d.returnValue = 'skip'; d.close(); return true; })()`);
    });

    // ================= 真实回合（本地假模型）=================
    await page.viewport(1440, 900);
    await t.test("评审 A1 回传早已结束、只剩插画还在画时点「书架」：点了离开之后纸上不再多画；原笔记本保留离开时的样子，另一本干净", () => runA1(real));
    fakeMode = "array";

    await t.test("learn-09 回合输出解析：畸形包装也能逐个取出动作（纯函数）", async () => {
      await openApp(real.base);
      const parse = (text) => page.ev(`window.dyna.parseOps(${JSON.stringify(text)})`);
      const A = { op: "write", text: "甲", x: 10, y: 10, w: 100, size: 30 }, B = { op: "circle", x: 10, y: 60, w: 120, h: 60 }, C = { op: "path", d: "M 10 200 L 300 202", width: 3 };
      const plain = [A, B, C].map((o) => JSON.stringify(o)).join("\n");
      assert.deepEqual((await parse(plain)).map((o) => o.op), ["write", "circle", "path"], "正常的逐行输出：结果不变");
      assert.deepEqual(await parse("```json\n" + plain + "\n```"), await parse(plain), "代码围栏：结果不变");
      assert.deepEqual(await parse("好的，我来画：\n" + plain), await parse(plain), "前面多一句说明：结果不变");
      assert.deepEqual(await parse(JSON.stringify([A, B, C])), await parse(plain), "整段是一个数组");
      assert.deepEqual(await parse("[\n  " + JSON.stringify(A) + ",\n  " + JSON.stringify(B) + ",\n  " + JSON.stringify(C) + "\n]"), await parse(plain), "多行数组、每行结尾带逗号");
      assert.deepEqual(await parse('{\n  "ops": [\n    ' + JSON.stringify(A) + ',\n    ' + JSON.stringify(B) + '\n  ]\n}'), [A, B], "外面包了一层对象：取其中的动作数组");
      assert.deepEqual(await parse(JSON.stringify(A) + ",\n" + JSON.stringify(B) + ",\n"), [A, B], "每个对象结尾带逗号");
      assert.deepEqual(await parse('{\n  "op": "write",\n  "text": "多行缩进的一个动作",\n  "x": 10, "y": 10\n}'), [{ op: "write", text: "多行缩进的一个动作", x: 10, y: 10 }], "一个动作拆成多行缩进");
      assert.deepEqual(await parse("这一轮我先不画，只想说：月亮也在掉，只是掉不到地上。"), [], "纯文字：没有动作");
      assert.deepEqual(await parse(JSON.stringify(A) + "\n" + '{"op":"write","text":坏了的一行' + "\n" + JSON.stringify(B) + "\n" + JSON.stringify(C)), [A, B, C], "中间一行坏了：跳过它，后面的照常");
      assert.deepEqual(await parse(JSON.stringify(A) + "\n" + JSON.stringify(B) + "\n" + JSON.stringify(C).slice(0, 30)), [A, B], "最后一行截断：前面的照常");
    });

    await t.test("learn-09 / walk-27 / walk-10 真实回合：包成数组的输出照常画；一个动作都没有时给人话和「再试一次」；切到回放时保留原因", async () => {
      await skipOnboard(page);
      fakeMode = "array";
      await page.ev(`document.querySelector('#btnNew').click(); true`);
      assert.ok(await page.waitFor(`document.querySelector('#dlgNew').open`, 10000));
      await page.ev(`(() => { const i = document.querySelector('#dlgNew [name=purpose]'); i.value = '月亮为什么不会掉到地球上？'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#dlgNew .dlg-actions button[value="ok"]').click(); return true; })()`);
      assert.ok(await page.waitFor(NB, 15000), "新建的笔记本打开了");
      assert.ok(await page.waitFor(`window.dyna.log(400).includes('你好呀')`, 15000), `模型把动作包成了一个数组，照常画出来：${await page.ev("window.dyna.status()")} / ${await page.ev("window.dyna.elements()")}`);
      assert.ok(await page.waitFor(`!${BUSY}`, 15000));
      // 整轮只有一段话、一个动作都没有
      fakeMode = "prose";
      await page.ev("window.dyna.go('ask'); true");
      assert.ok(await page.waitFor(`!${BUSY} && !!document.querySelector('#status .btn')`, 12000), `一个动作都没有：不能当作成功（现在的状态是「${await page.ev("window.dyna.status()")}」）`);
      const zero = await page.ev(`({ text: document.querySelector('#status').firstChild?.textContent ?? '', cls: document.querySelector('#status').className, btn: document.querySelector('#status .btn')?.textContent, replay: !document.querySelector('#replayWarn').classList.contains('hidden') })`);
      assert.ok(zero.text.includes(STR.zh.errNoOps), `给人话：${zero.text}`);
      assert.ok(zero.cls.includes("err"), "是出错态");
      assert.equal(zero.btn, STR.zh.retry, "并给「再试一次」");
      // Key 不对：自动切到演示回放，原因要留着
      fakeMode = "unauthorized";
      await page.ev("window.dyna.go('ask'); true");
      assert.ok(await page.waitFor(`!document.querySelector('#replayWarn').classList.contains('hidden')`, 15000), "切到了演示回放");
      const banner = await page.ev(`document.querySelector('#replayWarn span').textContent`);
      assert.ok(banner.includes(ERR.zh.badKey), `横幅里保留了原因（Key 不能用）：${banner}`);
    });
    // 放在用真实回合那一台的最后一个：它会改掉那一台的接口配置
    await t.test("M0 自由纸：see 上主画面、轮次条常显、交互事件落盘", async () => {
      await openApp(real.base);
      fakeMode = "see";
      await createViaUi(page, "看见我");
      assert.ok(await page.waitFor(`!document.querySelector('#seeToast').classList.contains('hidden')`, 15000), "see 浮层出现在主画面");
      const toast = await page.ev(`document.querySelector('#seeToast').textContent`);
      assert.ok(toast.includes("我读到") && toast.includes("我看到你写了一个问号"), toast);
      assert.ok(await page.waitFor(`!${BUSY}`, 15000), "回合结束");
      const bar = await page.ev(`(() => { const b = document.querySelector('#turnBar'); return { hidden: b.hidden, phase: b.dataset.phase, text: b.textContent }; })()`);
      assert.equal(bar.hidden, false, "电脑端轮次条也显示");
      assert.equal(bar.phase, "write");
      assert.ok(bar.text.includes("该你写"), bar.text);
      const id = (await real.api("/api/notebooks")).find((b) => b.title === "看见我").id;
      let events = [];
      for (let i = 0; i < 30 && !events.some((e) => e.kind === "read_result"); i++) { await sleep(150); events = (await real.api(`/api/interaction?notebookId=${id}`)).events; }
      const kinds = events.map((e) => e.kind);
      for (const k of ["ai_turn_start", "read_result", "ai_turn_end"]) assert.ok(kinds.includes(k), `事件日志缺 ${k}：${kinds.join(",")}`);
      const read = events.find((e) => e.kind === "read_result");
      assert.ok(read.quote.includes("我看到你写了") && read.quote.length <= 40);
      assert.ok(events.every((e) => e.notebookId === id && typeof e.at === "string"));
      fakeMode = "array";
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor(SHELF));
    });
    await t.test("M2 一张纸：整页可见、任务句与「写好了」显式结束这一拍、默认不自动回应", async () => {
      await openApp(real.base);
      fakeMode = "array";
      await createViaUi(page, "请写测试");
      assert.ok(await page.waitFor(`!${BUSY}`, 15000), "开场回合结束");
      const fit = await page.ev(`(() => { const r = document.querySelector('#paper').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight }; })()`);
      assert.ok(fit.top >= 0 && fit.bottom <= fit.vh + 1 && fit.left >= 0 && fit.right <= fit.vw + 1, `整页纸在屏幕内：${JSON.stringify(fit)}`);
      const bar = await page.ev(`(() => { const b = document.querySelector('#turnBar'); return { hidden: b.hidden, phase: b.dataset.phase, text: b.textContent, doneHidden: document.querySelector('#btnDone').hidden, doneDisabled: document.querySelector('#btnDone').disabled, task: document.querySelector('#turnTask').textContent }; })()`);
      assert.equal(bar.hidden, false);
      assert.ok(bar.text.includes("该你写"), bar.text);
      assert.ok(bar.task.includes("请写") && bar.task.includes("写好了"), bar.task);
      assert.equal(bar.doneHidden, false, "自由纸有「写好了」");
      assert.equal(bar.doneDisabled, true, "还没写：「写好了」是灰的（不写不动）");
      // 默认不自动回应：写一笔后等 1.6 秒，没有新的回合请求
      page.reqs.length = 0;
      await penStroke(page, [200, 900], [420, 960]);
      await sleep(1600);
      assert.equal(page.reqs.filter((r) => r.method === "POST" && r.url.endsWith("/api/ai/turn")).length, 0, "默认不自动回应，等学生点「写好了」");
      const ready = await page.ev(`({ disabled: document.querySelector('#btnDone').disabled, task: document.querySelector('#turnTask').textContent, phase: document.querySelector('#turnBar').dataset.phase })`);
      assert.equal(ready.disabled, false, "写了一笔：「写好了」亮了");
      assert.ok(ready.task.includes("写好了"), ready.task);
      assert.equal(ready.phase, "write");
      if (process.env.DYNA_CP_SHOTS === "1") {
        for (const [w, h] of [[1440, 900], [1024, 1366], [390, 844]]) {
          await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
          await sleep(300);
          const shot = await page.cdp.send("Page.captureScreenshot", { format: "png" });
          fs.mkdirSync("tmp/qa-cp", { recursive: true });
          fs.writeFileSync(`tmp/qa-cp/notebook-${w}.png`, Buffer.from(shot.data, "base64"));
        }
        await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        await sleep(200);
      }
      await clickSel(page, "#btnDone");
      assert.ok(await page.waitFor(BUSY, 5000), "点「写好了」才开始这一回合");
      assert.ok(await page.waitFor(`!${BUSY}`, 15000), "回合结束");
      assert.equal(await page.ev(`document.querySelector('#turnBar').dataset.phase`), "write");
      assert.equal(await page.ev(`document.querySelector('#btnDone').disabled`), true, "这一笔已经回应过，再写新的一笔才亮");
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor(SHELF, 15000), "回到书架");
    });
    // 放在用真实回合那一台的最后一个：它会改掉那一台的接口配置
    await t.test("设置没存上时不关设置框：换了接口地址又没带新 Key → 那句人话写在框里、Key 输入框能改；改好再存才关", async () => {
      const OPEN = "document.querySelector('#dlgSettings').open";
      const fill = (o) => page.ev(`(() => { for (const [sel, v] of ${JSON.stringify(o)}) { const e = document.querySelector(sel); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); } return true; })()`);
      // 照真实的学习者那样点：先把目标滚进视野，再用真的鼠标点
      const clickIn = async (sel) => { await page.ev(`(() => { document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'nearest' }); return true; })()`); await sleep(120); await clickSel(page, sel); };
      const seen = () => page.ev(`(() => { const vis = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }; const st = document.querySelector('#settingsState'), key = document.querySelector('#apiKey'); return { open: document.querySelector('#dlgSettings').open, state: st ? st.textContent : null, stateVisible: vis(st), keyEditable: !key.disabled && !key.readOnly && vis(key) }; })()`);
      await openApp(real.base);
      await clickSel(page, "#btnSettings");
      assert.ok(await page.waitFor(OPEN, 10000), "设置框打开了");
      await fill([["#provider", "custom"], ["#customBaseURL", "https://relay.example/v1"], ["#modelName", "fake-model"]]);   // 换了接口地址，Key 留空（留空 = 不修改）
      await clickIn('#dlgSettings button[value="save"]');
      assert.ok(await waitReq(page, "POST", "/api/config", 8000), "保存请求发出去并回来了");
      await sleep(300);
      const after = await seen();
      assert.equal(after.open, true, "没存上：设置框没有关（以前点「保存」框就先关了，那句话只在提示条里一闪而过）");
      assert.ok(after.state && after.state.includes(STR.zh.settingsSaveFailed) && after.state.includes("重新填写 Key"), `框里写着设置没有保存、要改哪一项：${after.state}`);
      assert.equal(after.stateVisible, true, `这句话在设置框里看得见：${JSON.stringify(after)}`);
      await page.ev(`(() => { document.querySelector('#apiKey').scrollIntoView({ block: 'nearest' }); return true; })()`); await sleep(120);
      assert.equal((await seen()).keyEditable, true, "Key 输入框在眼前、能改");
      await fill([["#apiKey", "test-key-2"]]);                     // 照那句话把 Key 填上
      await clickIn('#dlgSettings button[value="save"]');
      assert.ok(await page.waitFor(`!${OPEN}`, 8000), "存上了：设置框这才关");
      assert.equal((await page.ev(PEEK)).toast, STR.zh.settingsSaved);
    });
    cost("全部");
    } finally {
      // 逐个收、互不影响：某一步收不到也不挡住后面的
      const step = async (label, fn) => { try { await fn(); } catch (e) { t.diagnostic(`收尾「${label}」出错：${String(e?.message || e).slice(0, 160)}`); } };
      if (page) await step("页面", () => page.close());
      if (browser) await step("浏览器", () => browser.stop());
      for (const [label, s] of [["演示服务", srv], ["真实回合服务", real]]) if (s) await step(label, () => s.stop());
      if (fake) await step("假模型", () => fake.close());
    }
  } finally { clearTimeout(watchdog); }
});
