// 打磨轮（审计 B · front1）：课堂页「AI 回合生命周期」的回归测试——跨笔记本串画、「停止」、离开前保存、
// 忙时点「问笔记本」、服务连不上时的提示、没 Key 时的横幅、保存失败的提示、合上空笔记本不调反思、新建本不再猜语言。
// 浏览器级用例：隔离的 --mock 服务（临时数据目录 + vault 副本 + 随机端口）+ 无头 Edge（同时只 1 个，用完即关），
// 用真实指针事件与页面操作复现审计步骤；一个浏览器实例里连续做多步断言。写法照 scripts/check-full.mjs 与 test/hs-fallback.test.mjs。
// 其余用进程内纯函数或源码断言。不读真实 data/，不调模型，不碰 5178。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { STR } from "../public/i18n.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer(); srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});
const EDGE_CANDIDATES = [process.env.EDGE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].filter(Boolean);
const edgeExe = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
const hasEdge = Boolean(edgeExe);
const SKIP = hasEdge ? false : "本机没有 Edge（可设 EDGE_PATH）";
// 删临时目录：进程刚被结束时文件可能还占着，隔一会儿再试，尽量不留残目录
async function rmRetry(dir) {
  for (let i = 0; i < 5; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch {} await sleep(300); }
}

// ---------------- 隔离服务 / 无头浏览器 ----------------
async function startServer(mock, lessonRecord=false) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polish-app-"));
  const vaultDir = path.join(dataDir, "vault");
  fs.cpSync(path.join(ROOT, "vault"), vaultDir, { recursive: true });
  const env = { ...process.env, DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir };
  for (const k of ["DYNA_LAN", "MINIMAX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DEEPSEEK_API_KEY", "DYNA_API_KEY", "DYNA_TURN_TIMEOUT_MS", "PORT"]) delete env[k];
  for (const k of Object.keys(env)) if (k.startsWith('DYNA_LESSON_')) delete env[k];
  if (lessonRecord) env.DYNA_LESSON_RECORD='1';
  const port = await freePort(); env.PORT = String(port);
  const child = spawn(process.execPath, ["server.mjs", ...(mock ? ["--mock"] : [])], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1500) })).ok; } catch {} if (!up) await sleep(200); }
  if (!up) { try { child.kill(); } catch {} throw new Error("临时服务没有在 20 秒内就绪：" + out.slice(0, 300)); }
  const stop = async () => {
    try { child.kill(); } catch {} await sleep(250);
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polish-app-edge-"));
  const proc = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--remote-debugging-port=" + port, "--user-data-dir=" + profile, "--window-size=1440,900", "about:blank"], { stdio: "ignore" });
  const debug = "http://127.0.0.1:" + port;
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(debug + "/json/version", { signal: AbortSignal.timeout(1000) })).ok; } catch {} if (!up) await sleep(200); }
  if (!up) { try { proc.kill(); } catch {} throw new Error("Edge 调试端口未就绪"); }
  const stop = async () => {
    try { proc.kill(); } catch {}
    if (process.platform === "win32") { try { spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} }
    await sleep(300);
    await rmRetry(profile);
  };
  return { debug, stop };
}

async function newPage(browser) {
  const target = await (await fetch(browser.debug + "/json/new?about:blank", { method: "PUT" })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl); await cdp.ready();
  const page = { cdp, target, errors: [], fail: null, reqs: [], turnReq: null };
  cdp.on("Runtime.exceptionThrown", (p) => page.errors.push("exception: " + String(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "").split("\n")[0].slice(0, 200)));
  cdp.on("Fetch.requestPaused", (p) => {
    const fail = page.fail ? page.fail(p.request.url, p.request.method) : false;
    const m = fail ? cdp.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "Failed" }) : cdp.send("Fetch.continueRequest", { requestId: p.requestId });
    m.catch(() => {});
  });
  const done = (p) => { const r = page.reqs.find((x) => x.id === p.requestId); if (r) { r.done = true; const w = r.wait; r.wait = null; w?.(); } };
  cdp.on("Network.requestWillBeSent", (p) => {
    if (!/\/api\//.test(p.request.url)) return;
    const r = { id: p.requestId, url: p.request.url, method: p.request.method, done: false, wait: null };
    page.reqs.push(r); if (page.reqs.length > 600) page.reqs.splice(0, 300);
    if (/\/api\/ai\/turn(\?|$)/.test(p.request.url)) { page.turnReq = r; }
  });
  cdp.on("Network.loadingFinished", done); cdp.on("Network.loadingFailed", done);
  for (const d of ["Runtime", "Page", "Network"]) await cdp.send(d + ".enable");
  page.ev = async (expression) => { const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "").slice(0, 300)); return r.result?.value; };
  page.waitFor = async (expr, timeout = 20000, step = 60) => { const t0 = Date.now(); for (;;) { try { if (await page.ev(expr)) return true; } catch {} if (Date.now() - t0 > timeout) return false; await sleep(step); } };
  page.go = async (url) => { await cdp.send("Page.navigate", { url }); await page.waitFor(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`, 20000); };
  page.intercept = async (fail) => { page.fail = fail; if (fail) await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }); else await cdp.send("Fetch.disable").catch(() => {}); };
  // 等当前这次课堂回合的请求结束（回传结束；动画可能还在画）
  page.turnFinished = (timeout = 25000) => new Promise((res) => {
    const t0 = Date.now();
    const tick = () => {
      const r = page.turnReq;
      if (!r) { if (Date.now() - t0 > timeout) return res(); return setTimeout(tick, 60); }
      if (r.done) return res();
      r.wait = res; setTimeout(res, timeout);
    };
    tick();
  });
  page.close = async () => { cdp.close(); try { await fetch(browser.debug + "/json/close/" + target.id); } catch {} };
  return page;
}

// ---------------- 页面操作（真实指针 / 按键） ----------------
const SHELF = "document.querySelectorAll('#books .book:not(.book-new)').length > 0 && !document.querySelector('#shelf').classList.contains('hidden')";
const NB = "!document.querySelector('#notebook').classList.contains('hidden')";
const BUSY = "window.dyna.busy()";
const SAMPLE = "({ busy: window.dyna.busy(), status: window.dyna.status(), el: window.dyna.elements().split('\\n').length, log: window.dyna.log(400), toast: document.querySelector('#toast').classList.contains('hidden') ? null : document.querySelector('#toast').textContent })";
const TOAST = "document.querySelector('#toast').classList.contains('hidden') ? null : document.querySelector('#toast').textContent";   // 书架上没有打开的笔记本，只取提示
const rectExpr = (jsEl) => `(() => { const e = ${jsEl}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`;
async function clickAt(page, rect, what) {
  assert.ok(rect && rect.w > 0 && rect.h > 0, `${what} 可见、可点`);
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", buttons: 1, clickCount: 1 });
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", buttons: 0, clickCount: 1 });
}
const clickSel = (page, sel) => page.ev(rectExpr(`document.querySelector(${JSON.stringify(sel)})`)).then((r) => clickAt(page, r, sel));
// 点书架上的一本书。回书架之后书架会重新取一次列表、把卡片整个换掉：等这张卡连续两次是同一个了再点
//（否则会点在刚被换掉的旧卡片上，重新打开原来那本）。与 polish-app-input.test.mjs 里的同一做法。
async function clickBook(page, title) {
  const find = `[...document.querySelectorAll('#books .book:not(.book-new)')].find((x) => x.querySelector('h4')?.textContent === ${JSON.stringify(title)})`;
  let prev = null;
  for (let k = 0; k < 200; k++) {
    const m = await page.ev(`(() => { const b = ${find}; if (!b) return null; return b.dataset.probeMark || (b.dataset.probeMark = "m" + Math.random()); })()`);
    if (m && m === prev) break;
    prev = m; await sleep(80);
  }
  // 先滚到视野里再量位置
  await page.ev(`(() => { const b = ${find}; b.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(120);
  await page.ev(rectExpr(`[...document.querySelectorAll('#books .book:not(.book-new)')].find((b) => b.dataset.probeMark === ${JSON.stringify(prev)})`)).then((r) => clickAt(page, r, "笔记本「" + title + "」"));
}
// 真实鼠标在纸上写一笔（逻辑坐标 → 页面坐标），返回前抬笔
async function mouseStroke(page, a, b, n = 14) {
  const p = await page.ev(`(() => { const r = document.querySelector('#paper').getBoundingClientRect(); const f = (lx, ly) => ({ x: r.left + lx / 1200 * r.width, y: r.top + ly / 1600 * r.height }); return [f(${a[0]}, ${a[1]}), f(${b[0]}, ${b[1]})]; })()`);
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p[0].x, y: p[0].y });
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p[0].x, y: p[0].y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= n; i++) { await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p[0].x + (p[1].x - p[0].x) * i / n, y: p[0].y + (p[1].y - p[0].y) * i / n, button: "left", buttons: 1 }); await sleep(10); }
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p[1].x, y: p[1].y, button: "left", buttons: 0, clickCount: 1 });
}
const pressSpace = async (page) => {
  await page.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await page.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
};
// 新建一本普通笔记本（对话框按审计脚本用页面操作填），等它打开；默认再等开场回合开始
async function createViaUi(page, purpose, { needTurn = true } = {}) {
  // 同一标签页反复导航，不能把上一本尚未结束的请求当作新本开场来等待。
  page.turnReq = null;
  await page.ev(`document.querySelector('#btnNew').click(); true`);
  assert.ok(await page.waitFor(`document.querySelector('#dlgNew') && document.querySelector('#dlgNew').open`, 10000), "新建对话框打开了");
  await page.ev(`(() => { const i = document.querySelector('#dlgNew [name=purpose]'); i.value = ${JSON.stringify(purpose)}; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#dlgNew .dlg-actions button[value="ok"]').click(); return true; })()`);
  assert.ok(await page.waitFor(NB, 15000), "新建的笔记本打开了");
  if (needTurn) assert.ok(await page.waitFor(BUSY, 10000), "开场回合开始");
}
const counts = (nb) => ({
  ai: nb.pages.reduce((n, p) => n + p.items.filter((i) => i.who === "ai").length, 0),
  user: nb.pages.reduce((n, p) => n + p.items.filter((i) => i.who === "user").length, 0),
  log: (nb.log || []).length,
  midway: nb.pages.reduce((n, p) => n + p.items.filter((i) => i.moving || i.t === "hold").length, 0),
});
const userItem = (y) => ({ id: "seed-user-1", t: "stroke", who: "user", kind: "ink", w: 3.2, created: 1700000000000, pts: [[100, y, 0.5], [140, y + 10, 0.5], [180, y + 5, 0.5]] });
const CLEAN = "干净的本子";
const isPut = (url, method) => method === "PUT" && /\/api\/notebooks\/[a-z0-9-]+$/i.test(url);

// ---------------- 源码级断言 ----------------
const NEW_KEYS = ["shelfListFailed", "replayWarnNoKey", "saveFailed", "saveFailedHint", "saveFailedStay"];
test("文案：这一轮新增的 key 中英成对，且是学习者语言（不带技术词）", () => {
  for (const k of NEW_KEYS) {
    assert.equal(typeof STR.zh[k], "string", `zh 有 ${k}`);
    assert.equal(typeof STR.en[k], "string", `en 有 ${k}`);
    for (const s of [STR.zh[k], STR.en[k]]) assert.doesNotMatch(s, /JSON|fetch|XHR|http|\d{3}\b|localStorage|request/i, `${k} 不带技术词：${s}`);
  }
  assert.match(STR.zh.shelfListFailed, /再试一次/); assert.match(STR.en.shelfListFailed, /Try again/);
  assert.match(STR.zh.replayWarnNoKey, /去设置/); assert.match(STR.en.replayWarnNoKey, /Settings/);
  assert.match(STR.zh.replayWarnNoKey, /不读你写的字/); assert.match(STR.en.replayWarnNoKey, /does not read what you write/, "没 Key 的横幅同样明说不读字");
});

test("离开前保存：pagehide 与页面转隐藏时都会立刻存，而且是「先 fetch（能带 keepalive 就带）后同步请求」两道一起上", () => {
  const app = read("public/app.js");
  assert.match(app, /addEventListener\("pagehide"/, "关页 / 刷新 / 跳走前存一次");
  assert.match(app, /addEventListener\("visibilitychange"/, "切到别的应用前也存一次");
  const body = app.slice(app.indexOf("function flushOnLeave"), app.indexOf("function flushOnLeave") + 1400);
  assert.match(body, /keepalive: true/, "小请求体带 keepalive");
  assert.ok(body.indexOf("fetch(") < body.indexOf("new XMLHttpRequest("), "先 fetch 再同步 XHR：实测反过来时重载会把 fetch 也带丢");
  assert.ok(app.indexOf("flushOnLeave(true)") < app.indexOf("flushOnLeave(false)"), "同步请求只放在 pagehide 里；切到后台（visibilitychange）只发异步的，不卡界面");
  assert.match(app, /function serialize\(\) \{[\s\S]{0,200}k === "moving" \|\| k === "off"/, "存盘时剥掉动画中间态（moving / off）与插画占位框");
});

test("lang-01：新建笔记本的语言跟界面语言，不再按「目的首字符是不是英文字母」猜", () => {
  const app = read("public/app.js");
  assert.doesNotMatch(app, /\^\[a-z\]\/i\.test\(/, "不再按首字符猜语言");
  assert.match(app, /lang:\s*getLang\(\)/, "笔记本语言直接取界面语言");
});

test("learn-13a：合上从没写过、也没有任何回合的笔记本时，前端不调反思接口", () => {
  const app = read("public/app.js");
  const close = app.slice(app.indexOf('$("#btnClose").onclick'), app.indexOf('$("#btnClose").onclick') + 900);
  assert.match(close, /nb\.log\.length \|\| nb\.profileNotes\.length/, "有交流记录才调反思");
});

// ---------------- 浏览器级：一个实例里连续做多步 ----------------
test("课堂页 AI 回合生命周期（隔离 --mock 实例 + 无头 Edge）", { skip: SKIP, timeout: 180000 }, async (t) => {
  const srv = await startServer(true);            // 演示回放：课堂回合是预置剧本
  const noKey = await startServer(false);         // 没配 Key、也不是演示：用来测「没 Key」的横幅
  const browser = await startBrowser();
  const page = await newPage(browser);
  const T0 = Date.now();
  const cost = (label) => t.diagnostic(`${label}：累计 ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  try {
    // 一本「干净的」笔记本：带一笔学习者笔迹，打开时不会自动开场
    const clean = await srv.api("/api/notebooks", { method: "POST", body: { purpose: CLEAN, lang: "zh" } });
    await srv.api("/api/notebooks/" + clean.id, { method: "PUT", body: { pages: [{ items: [userItem(300)] }], log: [] } });
    await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const PEEK = `({ href: location.href.slice(-22), dyna: !!window.dyna, books: document.querySelectorAll('#books .book:not(.book-new)').length, shelf: !document.querySelector('#shelf').classList.contains('hidden'), onboard: document.querySelector('#dlgOnboard').open })`;
    const openApp = async () => {
      await page.intercept(null);   // 前一个子测试若在断言处中断，可能留着请求拦截：先清掉，再从书架开始
      await page.go(srv.base + "/index.html?dev=1&autostart=1");
      const ok = await page.waitFor("window.dyna && " + SHELF, 30000);
      assert.ok(ok, "书架出来了：" + JSON.stringify({ page: await page.ev(PEEK).catch((e) => e.message), api: page.reqs.filter((r) => /notebooks$|config$/.test(r.url)).slice(-4).map((r) => r.method + " " + r.url.slice(-16) + (r.done ? " done" : " pending")), errors: page.errors.slice(-6), serverExit: srv.child.exitCode, serverLog: srv.log.split("\n").slice(-5).join(" | ").slice(0, 600), list: await page.ev(`fetch("/api/notebooks").then(async (r) => r.status + " " + JSON.stringify(await r.json()).slice(0, 80), (e) => "fetch err " + e.message)`).catch((e) => e.message) }));
    };
    await openApp();


    // 每个子测试都从重新打开书架开始：前一个子测试失败留下什么状态，都不影响下一个的取证
    await t.test("front1-01 回书架后立刻打开另一本：上一本没画完的内容不会画进新笔记本", async () => {
      await openApp();
      await createViaUi(page, "万有引力");
      await page.turnFinished();
      await sleep(1300);                                        // 剧本还在逐笔画的这段时间里回书架
      const before = await page.ev(SAMPLE);
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor(SHELF, 15000), "回到书架");
      await clickBook(page, CLEAN);
      assert.ok(await page.waitFor(NB, 15000), "打开了干净的本子");
      const idle = await page.waitFor(`!${BUSY}`, 4000);        // 打开时上一本的回合还在画：修好之前这一本会一直「忙」到它画完
      const timeline = [];
      for (let i = 0; i < 12; i++) { timeline.push(await page.ev(SAMPLE)); await sleep(250); }
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor(SHELF, 15000), "再回到书架（这一步会把干净本子里的内容存盘）");
      const b = counts(await srv.api("/api/notebooks/" + clean.id));
      const aId = (await srv.api("/api/notebooks")).find((n) => n.title === "万有引力").id;
      const aCounts = counts(await srv.api("/api/notebooks/" + aId));
      assert.equal(aCounts.ai >= 1 && aCounts.log >= 1, true, `原笔记本自己已完成的部分保留：${JSON.stringify(aCounts)}（离开时屏幕上 ${before.el} 行元素）`);
      assert.equal(idle, true, `打开另一本后不再「忙」（离开时：${before.status}）`);
      assert.ok(timeline.every((s) => !s.busy && s.log === ""), `3 秒内新笔记本里没有出现任何交流记录：${JSON.stringify(timeline.map((s) => s.log.length))}`);
      assert.deepEqual({ ai: b.ai, log: b.log, user: b.user }, { ai: 0, log: 0, user: 1 }, `干净的本子存盘后没有任何外来元素与交流记录：${JSON.stringify(b)}`);
    });

    await t.test("front1-19 AI 还在写时点「问笔记本」或按空格：给一句提示，不再悄悄丢掉", async () => {
      await openApp();
      await createViaUi(page, "月亮为什么不会掉到地球上？");
      assert.ok(await page.waitFor(`${BUSY} && window.dyna.elements().split('\\n').length >= 2`, 10000), "AI 正在往纸上画");
      assert.equal((await page.ev(SAMPLE)).toast, null, "点之前没有提示");
      await clickSel(page, "#btnAsk");
      assert.equal((await page.ev(SAMPLE)).toast, STR.zh.busyWait, "点「问笔记本」：和「合上笔记本」同一句提示");
      await page.ev(`document.querySelector('#toast').classList.add('hidden'); true`);   // 只为清掉上一条提示，好分开验证空格
      await pressSpace(page);
      assert.equal((await page.ev(SAMPLE)).toast, STR.zh.busyWait, "按空格：同样给提示");
    });

    await t.test("front1-02 回传结束后（还在画）点「停止」：立刻停下", async () => {
      await openApp();
      await createViaUi(page, "月亮为什么不会掉到地球上？");
      await page.turnFinished();
      assert.ok(await page.waitFor(`${BUSY} && window.dyna.elements().split('\\n').length >= 2`, 10000), "回传结束、已经开始往纸上画");
      await clickSel(page, "#btnStop");
      assert.ok(await page.waitFor(`!${BUSY}`, 2500), "点「停止」后不再忙（修好之前要等整段画完）");
      const s0 = await page.ev(SAMPLE);
      assert.equal(s0.status.includes(STR.zh.stStopped), true, `状态栏：${s0.status}`);
      assert.equal(await page.ev(`document.querySelector('#btnStop').classList.contains('hidden')`), true, "停止按钮收起");
      const grown = [];
      for (let i = 0; i < 10; i++) { const s = await page.ev(SAMPLE); if (s.el > s0.el || s.busy) grown.push(s); await sleep(250); }
      assert.deepEqual(grown.map((s) => s.el), [], `停止之后纸上不再多出东西（停止时 ${s0.el} 行）`);
      await sleep(1500);                                        // 停下后的那一次存盘
      const id = (await srv.api("/api/notebooks")).find((n) => n.title.startsWith("月亮为什么")).id;
      const nb = counts(await srv.api("/api/notebooks/" + id));
      assert.ok(nb.ai >= 1, `已经画出来的部分照常保留并存盘：${JSON.stringify(nb)}`);
      assert.equal(nb.midway, 0, "存盘内容里没有画到一半的中间态");
    });

    await t.test("front1-02 回传中点「停止」：已收到但还没画的动作也被丢弃", async () => {
      await openApp();
      await createViaUi(page, "盐和糖溶解后去哪了");
      await sleep(350);                                         // 回传还在进行
      await clickSel(page, "#btnStop");
      assert.ok(await page.waitFor(`!${BUSY}`, 2500));
      const s0 = await page.ev(SAMPLE);
      assert.equal(s0.status.includes(STR.zh.stStopped), true, `状态栏：${s0.status}`);
      const grown = [];
      for (let i = 0; i < 10; i++) { const s = await page.ev(SAMPLE); if (s.el > s0.el || s.busy) grown.push(s); await sleep(250); }
      assert.deepEqual(grown.map((s) => s.el), [], `停止之后已收到但没画的动作不再画（停止时 ${s0.el} 行）`);
      cost("串画 / 停止 / 忙时提示");
    });

    await t.test("front1-03 抬笔后立刻离开页面：这一笔不丢", async () => {
      await openApp();
      await clickBook(page, CLEAN);
      assert.ok(await page.waitFor(NB, 15000));
      const before = counts(await srv.api("/api/notebooks/" + clean.id)).user;
      await mouseStroke(page, [200, 700], [420, 760]);
      await page.cdp.send("Page.navigate", { url: "about:blank" });   // 抬笔后不等防抖，直接走
      await sleep(1500);
      assert.equal(counts(await srv.api("/api/notebooks/" + clean.id)).user, before + 1, "服务端多出这一笔");
    });

    await t.test("front1-03 AI 回合中途关页：已经画出来的部分已经存盘", async () => {
      await openApp();
      await createViaUi(page, "月亮为什么不会掉到地球上？");
      await page.turnFinished();
      await sleep(3500);                                        // 这段开场要画好几秒：这时还没结束
      const id = (await srv.api("/api/notebooks")).find((n) => n.title.startsWith("月亮为什么")).id;
      const mid = counts(await srv.api("/api/notebooks/" + id));
      assert.ok(await page.ev(BUSY), "回合确实还没结束");
      assert.ok(mid.ai >= 1 && mid.log >= 1, `回合还没结束，纸上已有的内容已经存过盘：${JSON.stringify(mid)}`);
      await page.cdp.send("Page.navigate", { url: "about:blank" });   // 中途关页
      await sleep(1500);
      const after = counts(await srv.api("/api/notebooks/" + id));
      assert.ok(after.ai >= mid.ai && after.log >= mid.log, `关页时的内容也存下来了：${JSON.stringify(after)}`);
      assert.equal(after.midway, 0, "没有把画到一半的中间态写进文件");
      cost("离开前保存");
    });

    // 评审 A3（tmp/polish/review-batch4.md）同步这条断言（主控授权）：以前是「没存上就不让离开」，会把人困在笔记本里。
    // 现在是：第一次没存上不放行；连续没存上（或明摆着连不上）之后出现明确的出口「仍然回书架」，点了才放行。
    // 原有的断言逐条保留，只补上出口的两条；出口在平板上的样子、点了之后放行，见 test/polish-app-input.test.mjs「评审 A3」
    await t.test("front1-21 保存失败：给人话、能重试；没存上时不让离开这本笔记本（连续没存上后才出现出口，点了才放行）", async () => {
      await openApp();
      await clickBook(page, CLEAN);
      assert.ok(await page.waitFor(NB, 15000));
      const before = counts(await srv.api("/api/notebooks/" + clean.id)).user;
      await page.intercept(isPut);
      await mouseStroke(page, [200, 520], [420, 580]);       // 落在电脑端首屏内（整页不同屏，太靠下的位置点不到）
      assert.ok(await page.waitFor(`!document.querySelector('#toast').classList.contains('hidden')`, 8000), "保存失败不再只进控制台：有一句提示");
      assert.equal((await page.ev(SAMPLE)).toast, STR.zh.saveFailedHint);
      assert.equal(await page.ev(`document.querySelector('#status .btn')?.textContent`), STR.zh.retry, "状态栏里有「再试一次」");
      await clickSel(page, "#btnBack");
      await sleep(600);
      assert.equal(await page.ev(NB), true, "没存上：先留在这本笔记本里");
      assert.equal((await page.ev(SAMPLE)).toast, STR.zh.saveFailedStay);
      // 到这时已经连续两次没存上（落笔那一次 + 刚才点「书架」这一次）：除了「再试一次」，多出一个明确的出口；没点它就还留在笔记本里
      assert.deepEqual(await page.ev(`[...document.querySelectorAll('#status .btn')].map((b) => b.textContent)`), [STR.zh.retry, STR.zh.leaveAnyway], "连续没存上：出现出口「仍然回书架」，排在「再试一次」之后");
      assert.ok((await page.ev("window.dyna.status()")).includes(STR.zh.saveFailedExit), `出口的提示写明后果：${await page.ev("window.dyna.status()")}`);
      await page.intercept(null);
      await clickSel(page, "#status .btn");                     // 再试一次
      await sleep(1500);
      assert.equal(counts(await srv.api("/api/notebooks/" + clean.id)).user, before + 1, "重试后这一笔存上了");
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor(SHELF, 15000), "存上了就能回书架");
      // 对照：只是翻开看了一眼、本子里没有没存的改动——这时存不上也不拦人，照常能回书架
      await clickBook(page, CLEAN);
      assert.ok(await page.waitFor(NB, 15000));
      await page.intercept(isPut);
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor(SHELF, 8000), "没有未存改动时不因为存不上而把人留在笔记本里");
      await page.intercept(null);
      cost("保存失败");
    });

    await t.test("front1-11 / 12 服务连不上：点不开笔记本、切语言、开「关于我」、保存设置都有人话；列表取不到不显示成空书架", async () => {
      page.errors.length = 0;
      await page.intercept(null);
      await page.intercept((url, method) => method === "GET" && /\/api\/notebooks$/.test(url));
      await page.go(srv.base + "/index.html?dev=1");
      await sleep(1200);
      const warn = await page.ev(`(() => { const w = document.querySelector('#listWarn'); return w && !w.classList.contains('hidden') ? { text: w.textContent, books: document.querySelectorAll('#books .book:not(.book-new)').length } : null; })()`);
      assert.ok(warn, "列表取不到：书架上有一行说明（修好之前是 0 本书的空书架、什么都不说）");
      assert.ok(warn.text.includes(STR.zh.shelfListFailed), warn.text);
      await page.intercept(null);
      await clickSel(page, "#listWarn button");
      assert.ok(await page.waitFor(SHELF, 15000), "点「再试一次」书架回来了");
      // 单本取不到
      await page.intercept((url, method) => method === "GET" && /\/api\/notebooks\/[a-z0-9-]+$/i.test(url));
      await clickBook(page, CLEAN);
      await sleep(800);
      assert.equal(await page.ev(TOAST), STR.zh.offlineHint, "点开笔记本失败：给人话");
      assert.equal(await page.ev(NB), false);
      // 服务整个连不上：语言按钮 / 关于我
      await page.intercept((url) => /\/api\//.test(url));
      await clickSel(page, "#btnLang");
      await sleep(900);
      const lang = await page.ev(`({ toast: document.querySelector('#toast').classList.contains('hidden') ? null : document.querySelector('#toast').textContent, lang: document.documentElement.lang })`);
      assert.equal(lang.toast, STR.zh.offlineHint, "切语言失败：给人话");
      assert.equal(lang.lang, "en", "界面语言照着本设备的选择切过去（不留下「记了没切」的半截状态）");
      await clickSel(page, "#btnLang");
      await sleep(700);
      assert.equal(await page.ev("document.documentElement.lang"), "zh-CN");
      await clickSel(page, "#btnProfile");
      await sleep(800);
      assert.equal(await page.ev(TOAST), STR.zh.offlineHint, "开「关于我」失败：给人话");
      assert.equal(await page.ev(`document.querySelector('#dlgProfile').open`), false);
      assert.deepEqual(page.errors.filter((e) => e.startsWith("exception")), [], "没有未处理的异常");
      // 保存设置失败
      await page.intercept((url, method) => method === "POST" && /\/api\/config$/.test(url));
      await clickSel(page, "#btnSettings");
      assert.ok(await page.waitFor(`document.querySelector('#dlgSettings').open`, 10000));
      await page.ev(`(() => { const s = document.querySelector('#speed'); s.value = 'deep'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#dlgSettings button[value="save"]').click(); return true; })()`);
      await sleep(900);
      assert.equal(await page.ev(TOAST), STR.zh.offlineHint, "保存设置失败：给人话");
      await page.intercept(null);
      await page.ev(`document.querySelector('#btnSettings').click(); true`);
      assert.ok(await page.waitFor(`document.querySelector('#dlgSettings').open`, 10000));
      await page.ev(`(() => { const s = document.querySelector('#speed'); s.value = 'fast'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#dlgSettings button[value="save"]').click(); return true; })()`);
      await sleep(700);
      assert.deepEqual(page.errors.filter((e) => e.startsWith("exception")), [], "全程没有未处理的异常");
      cost("连不上");
    });

    await t.test("front1-13 没配 Key 时自动切到演示回放：横幅说明去设置填 Key", async () => {
      await page.intercept(null);
      await page.go(noKey.base + "/index.html?dev=1&autostart=1");
      await sleep(900);
      await page.ev(`(() => { const d = document.querySelector('#dlgOnboard'); if (d.open) document.querySelector('#obSkip').click(); return true; })()`);
      await createViaUi(page, "月亮为什么不会掉到地球上？");
      assert.ok(await page.waitFor(`!document.querySelector('#replayWarn').classList.contains('hidden')`, 15000), "切到了演示回放、横幅出现");
      const banner = await page.ev(`({ text: document.querySelector('#replayWarn').innerText.replace(/\\s+/g, ' '), go: !!document.querySelector('#btnReplaySettings') && !document.querySelector('#btnReplaySettings').classList.contains('hidden') })`);
      assert.ok(banner.text.includes(STR.zh.replayWarnNoKey), `横幅：${banner.text}`);
      assert.equal(banner.go, true, "横幅里有「去设置」");
    });

    await t.test("learn-13a 合上一本从没写过、也没有任何回合的笔记本：不调反思接口", async () => {
      await openApp();
      await page.intercept((url) => /\/api\/ai\/turn|\/api\/demo\/replay/.test(url));   // 让开场回合失败：本子保持空白
      await createViaUi(page, "空本子", { needTurn: false });   // 回合一来就失败，「忙」的窗口只有几十毫秒，等不到
      assert.ok(await page.waitFor(`!${BUSY} && !!document.querySelector('#status .btn')`, 15000), `真实回合和回放都没放出来（留了「再试一次」）：${await page.ev("window.dyna.status()")}`);
      await sleep(600);
      await page.intercept(null);
      page.reqs.length = 0;
      await clickSel(page, "#btnClose");
      assert.ok(await page.waitFor(SHELF, 15000), "合上、回到书架");
      await sleep(500);
      assert.deepEqual(page.reqs.filter((r) => /\/reflect$/.test(r.url)).map((r) => r.method), [], "没有调用反思接口");
    });
    await t.test("共笔基线：回架时旧卡不抢点击；较迟的列表不能改写较新的列表", async () => {
      await openApp();
      await clickBook(page, CLEAN);
      assert.ok(await page.waitFor(NB));
      // 在页面端挂起第一个列表，保留真实的保存和配置请求。用显式放行代替睡眠猜时序。
      await page.ev(`(() => {
        const request = window.fetch.bind(window);
        window.fetch = (url, init) => {
          if (url !== '/api/notebooks' || init?.method || window.releaseList) return request(url, init);
          return new Promise(resolve => { window.releaseList = () => resolve(Response.json([])); });
        };
      })()`);
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor("!!window.releaseList"));
      const loading = `document.querySelector('#books').getAttribute('aria-busy') === 'true' && !document.querySelector('#shelfLoading').classList.contains('hidden')`;
      const settled = `!document.querySelector('#books').hasAttribute('aria-busy') && document.querySelector('#shelfLoading').classList.contains('hidden')`;
      assert.ok(await page.ev(loading));
      assert.equal(await page.ev(SHELF), false, "未确认排序时不提供会被换掉的书卡");
      await page.ev(`document.querySelector('#sortSel').dispatchEvent(new Event('change')); true`);
      assert.ok(await page.waitFor(SHELF));
      await page.ev(`window.releaseList(); new Promise(resolve => setTimeout(resolve, 0))`);
      assert.ok(await page.ev(SHELF), "旧列表迟到不能清空刚刚刷新的书架");
      assert.ok(await page.ev(settled));
      await clickBook(page, CLEAN);
      assert.ok(await page.waitFor(NB));
      await page.intercept((url, method) => method === "GET" && /\/api\/notebooks$/.test(url));
      await clickSel(page, "#btnBack");
      assert.ok(await page.waitFor(`!document.querySelector('#listWarn').classList.contains('hidden')`));
      assert.ok(await page.ev(SHELF), "断网保留上次书架，不伪装成空白列表");
      assert.ok(await page.ev(settled));
    });
    await t.test("共笔基线：连续打开两本，先点的本子迟到不得接管纸面", async () => {
      const other = await srv.api('/api/notebooks', { method: 'POST', body: { purpose: '另一份试写', lang: 'zh' } });
      await openApp();
      await page.ev(`(() => {
        const request = window.fetch.bind(window);
        const buttons = [...document.querySelectorAll('#books .book-open')];
        window.fetch = async (url, init) => {
          const result = await request(url, init);
          if (url === '/api/notebooks/${other.id}') {
            const body = await result.json();
            return new Promise(resolve => { window.releaseFirst = () => resolve(Response.json(body)); });
          }
          return result;
        };
        buttons.find(b => b.querySelector('h4').textContent === '另一份试写').click();
      })()`);
      assert.ok(await page.waitFor("!!window.releaseFirst"));
      await clickBook(page, CLEAN);
      assert.ok(await page.waitFor(NB));
      await page.ev(`window.releaseFirst(); new Promise(resolve => setTimeout(resolve, 0))`);
      assert.equal(await page.ev(`document.querySelector('#nbTitle').firstChild.textContent`), CLEAN);
    });
    await t.test('共笔课：原画布初笔、预测、同轨换理由、撤销、保存重开与新旧请求隔离', async () => {
      await openApp();
      page.reqs.length=0; page.errors.length=0;
      const click = async id => {
        assert.ok(await page.waitFor(`document.getElementById('${id}') && !document.getElementById('${id}').disabled`,3000),id+': '+JSON.stringify(page.errors));
        await clickSel(page,'#'+id);
      };
      const words = async value=>{
        await click('cpType');
        await page.ev(`document.querySelector('#cpText').value=${JSON.stringify(value)}; true`);
        await click('cpApply');
      };
      await click('cpStart');
      assert.ok(await page.waitFor(`document.querySelector('#notebook').classList.contains('cp-active')`,4000),JSON.stringify(page.errors));
      await mouseStroke(page,[475,176],[677,176]);
      await click('cpUndo'); await click('cpRedo'); await click('cpLock');
      await mouseStroke(page,[475,176],[675,185]); await click('cpReveal');
      // 模拟迟到的读字结果；停止且另写后，不应出现上一轮的确认框。
      await mouseStroke(page,[160,946],[232,955]);
      await page.ev(`(() => {
        const orig=window.fetch.bind(window);
        window.fetch=(url,init)=> {
          if(url!=='/api/ai/lesson-turn') return orig(url,init);
          const {pageId,turnId,rev,refs}=JSON.parse(init.body);
          return new Promise(resolve=>{window.releaseReading=()=>resolve(Response.json({pageId,turnId,rev,candidate:{quote:'迟到的读法',refs,intent:'net_force_zero',origin:'ink',taskId:'predict_zero_net_force'}}));});
        };
      })()`);
      await click('cpRead'); assert.ok(await page.waitFor('!!window.releaseReading'));
      await click('cpStop'); await click('cpUndo');
      await page.ev(`window.releaseReading(); new Promise(resolve=>setTimeout(resolve,0))`);
      assert.equal(await page.ev(`!!document.querySelector('.cp-dialog[open]')`),false);
      await words('没有引力才绕'); await click('cpRead'); await click('cpConfirm');
      const question=()=>page.ev(`document.querySelector('#cpHelp').textContent`);
      assert.match(await question(),/没有引力/);
      await mouseStroke(page,[475,176],[982,176]); await click('cpCheck');
      await words('撤力后不再转弯'); await click('cpFinish'); await click('cpAgain');
      await words('引力一直改变速度方向');await click('cpRead');await click('cpConfirm');
      assert.match(await question(),/速度箭头/);
      await click('cpBack');assert.ok(await page.waitFor(SHELF));
      const book=(await srv.api('/api/notebooks')).find(b=>b.sharedLesson);
      const saved=await srv.api('/api/notebooks/'+book.id+'?lessonReader=1');
      assert.deepEqual(saved.pages.map(p=>p.reading.taskId),['draw_no_gravity','mark_two_velocities']);
      assert.equal(saved.pages[0].items.length,3);
      await clickBook(page,book.title); assert.ok(await page.waitFor(NB));
      assert.match(await question(),/速度箭头/);
      await click('cpPrev'); await click('cpCompare');await click('cpCancel');
      for(const [width,height] of [[1440,900],[1024,1366],[390,844]]) {
        await page.cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
        await sleep(300);
        assert.ok(await page.ev(`(()=>{const r=document.querySelector('#paper').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1 && getComputedStyle(document.querySelector('#toolbar')).display==='none';})()`));
        if(process.env.DYNA_CP_SHOTS==='1') {
          const shot=await page.cdp.send('Page.captureScreenshot',{format:'png'});
          fs.mkdirSync('tmp/qa-cp',{recursive:true});
          fs.writeFileSync(`tmp/qa-cp/paper-${width}.png`,Buffer.from(shot.data,'base64'));
        }
      }
      assert.deepEqual(page.reqs.filter(r=>/\/api\/(ai|evidence)\/|\/reflect/.test(r.url)),[]);
      assert.deepEqual(page.errors,[]);
      await click('cpBack');assert.ok(await page.waitFor(SHELF));
    });
    await t.test('共笔课：模拟主机断连→设备草稿→手动另存，手机英文墨水屏',async()=>{
      await page.cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
      await page.go(srv.base+'/index.html?dev=1&lang=en&eink=1');
      assert.ok(await page.waitFor(SHELF));
      await clickSel(page,'#cpStart');assert.ok(await page.waitFor(NB));
      await page.intercept((url,method)=>method==='PUT' && url.includes('/api/notebooks/'));
      await mouseStroke(page,[475,176],[677,176]);
      assert.ok(await page.waitFor(`document.querySelector('#cpSave').textContent.includes('draft on device')`));
      assert.ok(await page.ev(`document.querySelector('#cpHelp').textContent.includes('Rightward')`));
      await page.intercept(null);
      await clickSel(page,'#cpCopy');
      assert.ok(await page.waitFor(`document.querySelector('#cpSave').textContent==='' && document.querySelector('#cpRecovery').hidden && !!document.querySelector('#cpLock')`,6000));
      const copy=(await srv.api('/api/notebooks')).find(b=>b.title.startsWith('Copy'));
      assert.ok(copy);
      const saved=await srv.api('/api/notebooks/'+copy.id+'?lessonReader=1');
      assert.equal(saved.pages[0].items.length,1);
      assert.equal(saved.pages[0].record,null);
      await clickSel(page,'#cpBack');assert.ok(await page.waitFor(SHELF));
    });
    cost("全部");
  } finally {
    await page.close().catch(() => {});
    await browser.stop();
    await srv.stop(); await noKey.stop();
  }
});

test('G4/G5 · 三科逐页写作、演示隔离、真实保存重开（隔离主机）',{skip:SKIP,timeout:120000},async t=>{
  const host=await startServer(true);
  let browser, page;
  try {
    browser=await startBrowser();
    page=await newPage(browser);
    const shot=async name=>{
      if(process.env.DYNA_CP_SHOTS!=='1')return;
      await sleep(250);
      const png=await page.cdp.send('Page.captureScreenshot',{format:'png'});
      fs.mkdirSync('tmp/qa-cp',{recursive:true});
      fs.writeFileSync(`tmp/qa-cp/${name}.png`,Buffer.from(png.data,'base64'));
    };
    const run=async (id,answers,width,height,lang)=>{
      await page.cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await page.go(`${host.base}/index.html?lang=${lang}${width===390?'&eink=1':''}`);
      assert.ok(await page.waitFor(`document.getElementById('${id}').textContent && !document.querySelector('#dlgOnboard').open`));
      await clickSel(page,'#'+id);
      assert.ok(await page.waitFor(`!!document.querySelector('#notebook.cp-active') && !!document.querySelector('#cpTools button')`),id);
      const bar=await page.ev(`(()=>{const b=document.querySelector('#turnBar');return {hidden:b.hidden,phase:b.dataset.phase,text:b.textContent};})()`);
      assert.deepEqual({hidden:bar.hidden,phase:bar.phase},{hidden:false,phase:'write'},'轮次条常显：该你写');
      assert.equal(await page.ev(`getComputedStyle(document.querySelector('#btnDone')).display`),'none','共笔课不显示自由纸的「写好了」（.btn 的 display 不能盖过 hidden）');
      if(id==='cpStage') assert.ok(await page.ev(`!document.querySelector('#cpClock').hidden && /\\/ 3:00$/.test(document.querySelector('#cpClock').textContent)`),'stage clock');
      const click=key=>page.ev(`(()=>{const b=document.getElementById('${key}'); if(!b||b.disabled) throw Error('${key} unavailable: '+document.querySelector('#cpHelp').textContent);b.click();return true;})()`);
      const type=async s=>{
        await click('cpType');
        await page.ev(`document.querySelector('dialog[open] textarea').value=${JSON.stringify(s)};document.querySelector('dialog[open] #cpApply').click();true`);
      };
      for(const [i,reason] of answers.entries()){
        if(i) await click('cpContinue');
        if(id==='cpGravity'&&!i){await click('cpSpeed0.5');await click('cpLock');await type('↓');await click('cpReveal');}
        if(id==='cpGravity'&&!i){
          await click('cpHint');
          const h1=await page.ev(`document.querySelector('dialog[open] p').textContent`);
          await click('cpMoreHint');
          const h2=await page.ev(`document.querySelector('dialog[open] p').textContent`);
          assert.ok(h1 && h2 && h1!==h2,'阶梯提示：第二层比第一层更具体');
          assert.ok((await page.ev(`document.querySelector('#cpMoreHint').textContent`)).includes('回到纸上写'),'提示到此为止，不揭答案');
          await click('cpCancel');
        }
        if(id==='cpGravity'&&i===1){
          await click('cpHint');
          assert.ok((await page.ev(`document.querySelector('dialog[open] p').textContent`)).length>0,'P2 也有提示（读义仍走旧三义）');
          await click('cpCancel');
        }
        assert.ok(await page.ev(`document.querySelector('#cpRead').disabled && document.querySelector('#cpEvidence').hidden`));
        await type(reason);await click('cpRead');await click('cpConfirm');
        assert.ok(await page.ev(`(document.querySelector('#notebook').dataset.readBack||'').includes(${JSON.stringify(reason)})`),'读回上纸：'+reason);
        assert.ok(await page.ev(`document.querySelector('#cpCheck').disabled && !document.querySelector('#cpRecord')`));
        if(id!=='cpStage') assert.ok(await page.ev(`!document.querySelector('#cpEvidence').hidden && document.querySelector('#cpEvidence').textContent.trim().length>0`),'card evidence');
        if(i===0 || i===answers.length-1 || id==='cpStage') await shot(id+'-'+i);
        await type(lang==='en'?'I checked the comparison.':'我标了证据'); await click('cpCheck');
        await type(lang==='en'?'My reason changed.':'我补充了条件'); await click('cpFinish');
        assert.equal(await page.ev(`document.querySelector('#turnBar').dataset.phase`),'done','写完一页：轮次条显示这一页写完了');
        assert.equal(await page.ev(`document.querySelector('#cpPage').textContent`),`${i+1} / ${answers.length}`);
      }
      await click('cpCompare');
      if(id==='cpStage'){
        const txt=await page.ev(`document.querySelector('dialog[open]').textContent`);
        assert.match(txt,/没有引力/);assert.match(txt,/速度箭头/);
        await shot('stage-comparison');
      }
      await click('cpCancel');await click('cpBack');assert.ok(await page.waitFor(SHELF));
      const latest=(await host.api('/api/notebooks')).find(b=>b.sharedLesson);
      const saved=await host.api('/api/notebooks/'+latest.id+'?lessonReader=1');
      assert.deepEqual(saved.pages.map(p=>p.reading?.quote),answers);
      assert.ok(saved.pages.every(p=>p.step==='done'&&!p.record));
      const ix=await host.api('/api/interaction?notebookId='+latest.id+'&limit=1000');
      const kinds=new Set(ix.events.map(e=>e.kind));
      for(const k of ['type','read_result','reading_confirm','reveal']) assert.ok(kinds.has(k),id+' 事件日志缺 '+k);
      if(id==='cpGravity'){
        const levels=ix.events.filter(e=>e.kind==='hint').map(e=>e.level);
        assert.deepEqual(levels.slice(0,2),[1,2],'提示层数按次记进事件日志');
      }
      assert.ok(ix.events.every(e=>e.notebookId===latest.id && typeof e.at==='string'),'事件带笔记本与时间');
      assert.ok(ix.events.filter(e=>e.quote).every(e=>e.quote.length<=40),'引用最多 40 字');
      await clickBook(page,latest.title);
      const resumed=await page.waitFor(`!!document.querySelector('#cpCompare')`,5000);
      if (!resumed) await shot(id+'-resume');
      assert.ok(resumed,JSON.stringify({id,errors:page.errors,requests:page.reqs.slice(-4).map(r=>r.url),state:await page.ev(`document.body.innerText.slice(0,500)`)}));
      await click('cpBack');assert.ok(await page.waitFor(SHELF));
    };
    await run('cpHistory',['马上恢复','谁能表决？','土地','海战','可能','更早'],1440,900,'zh');
    await run('cpChemistry',['Oil floats','Oil separates','The boundary stays','Ions','It looks clear','particles'],390,844,'en');
    await run('cpGravity',['直落','没有引力','速度','出屏','一起下落','same fall'],1024,1366,'zh');
    await run('cpStage',['没有引力','引力一直改变方向'],1440,900,'zh');
    assert.deepEqual(page.errors,[]);
    assert.deepEqual(page.reqs.filter(r=>/\/api\/(ai|evidence)\/|\/reflect/.test(r.url)),[]);
  } finally {
    await page?.close().catch(()=>{});
    try { await browser?.stop(); } finally { await host.stop(); }
  }
});

test('M4 · 鼠标画理由→我来标意思选路→画检验与后笔（全程不打字）',{skip:SKIP,timeout:120000},async t=>{
  const host=await startServer(true);
  let browser, page;
  try {
    browser=await startBrowser(); page=await newPage(browser);
    await page.cdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await page.go(host.base+'/index.html?lang=zh');
    assert.ok(await page.waitFor(`document.getElementById('cpHistory').textContent && !document.querySelector('#dlgOnboard').open`));
    await clickSel(page,'#cpHistory');
    assert.ok(await page.waitFor(`!!document.querySelector('#notebook.cp-active') && !!document.querySelector('#cpTools button')`));
    // 鼠标在「初笔」格里画两笔
    await mouseStroke(page,[150,900],[330,900]);
    await mouseStroke(page,[150,930],[300,930]);
    assert.ok(await page.waitFor(`!!document.getElementById('cpManual') && !document.getElementById('cpRead').disabled`),'画完就有「我来标意思」');
    // 撤销一笔（记 revision undo），再画回来
    await clickSel(page,'#cpUndo');
    assert.ok(await page.waitFor(`!document.getElementById('cpRedo').disabled`));
    await mouseStroke(page,[150,930],[300,930]);
    // 不点本机读字、不打字：直接按意思选路（本机识别器不可用时也能走完）
    await clickSel(page,'#cpManual');
    assert.ok(await page.waitFor(`!!document.querySelector('dialog[open] #cpPick-a')`),'按意思选路对话框');
    await clickSel(page,'#cpPick-a');
    assert.ok(await page.waitFor(`!document.querySelector('#cpEvidence').hidden && document.querySelector('#cpEvidence').textContent.trim().length>0`),'选完进入取证并显示证据');
    assert.ok(await page.ev(`(document.querySelector('#notebook').dataset.readBack||'').includes('旧秩序会回来')`),'读回上纸：本人标义');
    // 鼠标画检验、画后笔
    await mouseStroke(page,[150,1000],[330,1000]);
    assert.ok(await page.waitFor(`!document.getElementById('cpCheck').disabled`));
    await clickSel(page,'#cpCheck');
    await mouseStroke(page,[150,1300],[330,1300]);
    assert.ok(await page.waitFor(`!document.getElementById('cpFinish').disabled`));
    await clickSel(page,'#cpFinish');
    assert.ok(await page.waitFor(`document.querySelector('#turnBar').dataset.phase==='done'`),'收笔：轮次条写完了');
    await clickSel(page,'#cpCompare');
    const txt=await page.ev(`document.querySelector('dialog[open]').textContent`);
    assert.match(txt,/初稿/);assert.match(txt,/改稿/);assert.match(txt,/旧秩序会回来/);
    await clickSel(page,'#cpCancel');
    await clickSel(page,'#cpBack');
    assert.ok(await page.waitFor(SHELF));
    const latest=(await host.api('/api/notebooks')).find(b=>b.sharedLesson);
    const saved=await host.api('/api/notebooks/'+latest.id+'?lessonReader=1');
    assert.equal(saved.pages[0].reading.origin,'manual');
    assert.equal(saved.pages[0].reading.intent,'a');
    for(const slot of ['reason','test','explain']) assert.ok(saved.pages[0].items.some(i=>i.slot===slot),'鼠标笔迹进了 '+slot);
    const ix=await host.api('/api/interaction?notebookId='+latest.id+'&limit=1000');
    const rev=ix.events.filter(e=>e.kind==='revision');
    assert.ok(rev.some(e=>e.action==='undo'),'撤销记 revision undo');
    assert.ok(rev.some(e=>e.action==='final'),'收笔记 revision final');
    assert.deepEqual(page.errors,[]);
  } finally {
    await page?.close().catch(()=>{});
    try { await browser?.stop(); } finally { await host.stop(); }
  }
});

test('M5 · 互动卡页：先写后门控、按所写分路、手动标义与静态降级（隔离 --mock）', { skip: SKIP, timeout: 150000 }, async () => {
  const host = await startServer(true);
  let browser, page;
  try {
    browser = await startBrowser(); page = await newPage(browser);
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    const strokePaper = async (pts, n = 14) => {
      const p = await page.ev(`(() => { const r = document.querySelector('#actPaper').getBoundingClientRect(); const f = (lx, ly) => ({ x: r.left + lx / 1200 * r.width, y: r.top + ly / 1600 * r.height }); return ${JSON.stringify(pts)}.map(([x, y]) => f(x, y)); })()`);
      await page.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p[0].x, y: p[0].y });
      await page.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p[0].x, y: p[0].y, button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= n; i++) {
        const sx = p[0].x + (p[1].x - p[0].x) * i / n, sy = p[0].y + (p[1].y - p[0].y) * i / n;
        await page.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sx, y: sy, button: 'left', buttons: 1 });
        await sleep(6);
      }
      await page.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p[1].x, y: p[1].y, button: 'left', buttons: 0, clickCount: 1 });
    };
    // 按框的真实位置在第 k 层高度画一笔（draw 框给足点数过 minPoints 门控）。
    const drawIn = async (slot, k = 0) => {
      const b = await page.ev(`window.__actLayout().inputs.find((i) => i.id === ${JSON.stringify(slot)})`);
      assert.ok(b, '找到输入框：' + slot);
      const y = Math.min(b.y + b.h - 22, Math.max(b.y + 64, b.y + b.h * 0.55 + k * 30));
      await strokePaper([[b.x + 90, y], [b.x + 90 + 130, y + 22]], b.kind === 'draw' ? 16 : 14);
    };
    const clickIn = async (sel) => { await page.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e) e.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(120); await clickSel(page, sel); };
    // 纸面全手写（2026-12-30 行为调整）：互动卡页不再有打字输入框，改用框内笔画 + 撤销一笔 / 我来标意思。
    const noTextInputs = () => page.ev(`document.querySelectorAll('input[type="text"], textarea, #act-in-same, #act-in-reason').length`);
    const labelAs = async (id) => {
      await clickIn('#actLabel');
      assert.ok(await page.waitFor(`!!document.getElementById('actPick-${id}')`), '标意思选项出现：' + id);
      await clickIn('#actPick-' + id);
    };
    // 对齐与留白通病检查：题面、材料、输入框、对照区左边线全为 50、右线全为 1150，互不重叠、顺序向下。
    const checkAligned = async (label) => {
      const r = await page.ev(`(() => { const l = window.__actLayout(), inp = l.inputs, pr = l.prompt, m = l.material; const issues = [];
        if (!pr || Math.abs(pr.x - 50) > 0.5 || Math.abs(pr.x + pr.w - 1150) > 0.5) issues.push('prompt 未对齐');
        for (const b of inp) { if (Math.abs(b.x - 50) > 0.5 || Math.abs(b.x + b.w - 1150) > 0.5) issues.push(b.id + ' 左右边线未对齐'); if (b.y + b.h > l.reveal.y - 5) issues.push(b.id + ' 压到对照区'); }
        if (m) { if (Math.abs(m.x - 50) > 0.5 || Math.abs(m.x + m.w - 1150) > 0.5) issues.push('material 未对齐'); if (m.y < pr.y + pr.h - 0.5) issues.push('material 压题面'); if (inp[0] && inp[0].y < m.y + m.h - 0.5) issues.push('输入框压材料'); }
        else if (inp[0] && inp[0].y < pr.y + pr.h - 0.5) issues.push('输入框压题面');
        for (let i = 0; i < inp.length; i++) for (let j = i + 1; j < inp.length; j++) if (Math.min(inp[i].y + inp[i].h, inp[j].y + inp[j].h) - Math.max(inp[i].y, inp[j].y) > 0.5) issues.push(inp[i].id + ' 与 ' + inp[j].id + ' 重叠');
        return issues; })()`);
      assert.deepEqual(r, [], label + '：对齐与无重叠，问题=' + JSON.stringify(r));
    };
    await page.go(host.base + '/activity.html?dev=1&template=paired-comparison&lang=zh');
    const shot = async (name) => {
      if (process.env.DYNA_CP_SHOTS !== '1') return;
      await sleep(220);
      const png = await page.cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync('tmp/qa-cp', { recursive: true });
      fs.writeFileSync(`tmp/qa-cp/${name}.png`, Buffer.from(png.data, 'base64'));
    };
    assert.ok(await page.waitFor(`!!document.querySelector('#actInputs [data-input="same"]') && document.getElementById('actDone').disabled`), '互动卡打开，未写时「写好了」是灰的');
    assert.equal(await noTextInputs(), 0, '配对卡页面上没有任何打字输入框');
    await checkAligned('paired-comparison');
    await shot('act-paired-empty');
    await drawIn('boundary');
    assert.ok(await page.ev(`document.getElementById('actDone').disabled`), '只画了界面、没写理由：门还关着');
    await drawIn('same');
    assert.ok(await page.waitFor(`!document.getElementById('actDone').disabled`), '理由框里手写一笔：门打开');
    assert.ok(await page.ev(`!document.getElementById('actUndo').hidden`), '有笔画后出现「撤销一笔」');
    await clickIn('#actUndo');
    assert.ok(await page.ev(`document.getElementById('actDone').disabled`), '撤销掉唯一一笔后：门重新关上');
    await drawIn('same');
    await drawIn('same', 1);
    assert.ok(await page.waitFor(`!document.getElementById('actDone').disabled`), '重新手写后：门再打开');
    assert.ok(await page.waitFor(`!document.getElementById('actLabel').hidden`), '画了没标意思：出现「我来标意思」');
    await clickIn('#actLabel');
    assert.ok(await page.waitFor(`!!document.getElementById('actPick-same-layer')`));
    await clickIn('#actPick-same-layer');
    assert.ok(await page.waitFor(`document.getElementById('actNote').textContent.includes('油仍在上层')`), '本人标义：按所选意思回应');
    assert.equal(await noTextInputs(), 0, '标义后也不出现打字输入框');
    assert.ok(await page.ev(`document.getElementById('actDone').hidden`), '标义后直接进入揭示');
    assert.ok(await page.ev(`!document.getElementById('actAgain').hidden && document.getElementById('actFlip').hidden`), '揭示后出现换一张；表格卡不显示翻面');
    await shot('act-paired-reveal');
    // 题干材料通病检查：史料、错例解答、年份卡、人物简介在写前必须真实出现在材料框里
    for (const tpl of ['source-card', 'error-diagnosis', 'timeline', 'question-role']) {
      await page.go(host.base + '/activity.html?dev=1&template=' + tpl + '&lang=zh');
      assert.ok(await page.waitFor(`!!document.querySelector('#actInputs .chip') && !!window.__actLayout && window.__actLayout().material && window.__actLayout().material.h > 80`), tpl + '：揭示前显示题干材料框');
      await checkAligned(tpl);
      assert.equal(await noTextInputs(), 0, tpl + '：无打字输入框');
      if (tpl === 'source-card') await shot('act-source-material');
    }
    await page.go(host.base + '/activity.html?dev=1&template=timeline&lang=zh');
    assert.ok(await page.waitFor(`!!document.querySelector('#actInputs [data-input="year"]') && document.getElementById('actDone').disabled`), '切到时间线');
    await drawIn('year');
    await drawIn('year', 1);
    assert.ok(await page.waitFor(`!document.getElementById('actDone').disabled`));
    await clickIn('#actDone');
    assert.ok(await page.waitFor(`document.getElementById('actDone').hidden && document.getElementById('actNote').textContent.trim().length > 0`), '直接点「写好了」也会揭示并给回应');
    assert.ok(await page.ev(`!document.getElementById('actLabel').hidden`), '没标意思时回应后提供「我来标意思」');
    await labelAs('y43');
    assert.ok(await page.waitFor(`document.getElementById('actNote').textContent.includes('前 43 年')`), '时间线标意思后按所选年份分路');
    await shot('act-timeline-reveal');
    // 英文界面：按钮与标题不留中文；轨道预测卡的滑杆与手写分路可用
    await page.go(host.base + '/activity.html?dev=1&template=predict-gate-sim&lang=en');
    assert.ok(await page.waitFor("document.getElementById('actDone').textContent === 'Done' && document.getElementById('actHint').textContent === 'A hint' && document.getElementById('actTitle').textContent === 'Orbit guess'"), '英文界面按钮与标题本地化');
    assert.ok(await page.waitFor(`!!document.querySelector('#actInputs [data-input="reason"]') && document.getElementById('actDone').disabled`));
    assert.equal(await noTextInputs(), 0, '英文界面同样没有打字输入框');
    await checkAligned('predict-gate-sim en');
    await drawIn('path');
    await drawIn('reason');
    await drawIn('reason', 1);
    assert.ok(await page.waitFor("!document.getElementById('actDone').disabled"));
    await clickIn('#actDone');
    assert.ok(await page.waitFor("document.getElementById('actDone').hidden"), '英文卡点写好了直接揭示');
    await labelAs('orbit');
    assert.ok(await page.waitFor("document.getElementById('actNote').textContent.includes('It orbits')"), '英文按标选的意思分路并引用');
    assert.ok(await page.ev("!!document.getElementById('act-ctl-speed') && document.getElementById('actFlip').hidden"), '轨道预测卡有速度滑杆；模拟卡不显示翻面');
    await shot('act-sim-reveal');
    // 角色卡（cards）：翻面按钮
    await page.go(host.base + '/activity.html?dev=1&template=question-role&lang=en');
    assert.ok(await page.waitFor("!!document.querySelector('#actInputs [data-input=\"q\"]') && document.getElementById('actDone').disabled"));
    await checkAligned('question-role en');
    await drawIn('q');
    await drawIn('q', 1);
    await drawIn('q', 2);
    assert.ok(await page.waitFor("!document.getElementById('actDone').disabled"));
    await clickIn('#actDone');
    assert.ok(await page.waitFor("!document.getElementById('actFlip').hidden"), 'cards 卡出现翻面');
    await clickIn('#actFlip');
    assert.ok(await page.waitFor("document.getElementById('actFlip').textContent === 'Front'"), '翻面后按钮变成看正面');
    await shot('act-cards-back');
    await page.go(host.base + '/activity.html?template=vary-one&fallback=1&lang=zh');
    assert.ok(await page.waitFor(`document.getElementById('actNote').textContent.includes('三种速度的三条轨道')`), '静态卡可渲染');
    await shot('act-fallback');
    assert.deepEqual(page.errors, []);
  } finally {
    await page?.close().catch(() => {});
    try { await browser?.stop(); } finally { await host.stop(); }
  }
});

test('M5 · 首启不自动开场 + 自由纸撤销 / 重做 / 擦除记 revision（隔离 --mock）', { skip: SKIP, timeout: 150000 }, async () => {
  const host = await startServer(true);
  let browser, page;
  try {
    browser = await startBrowser(); page = await newPage(browser);
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const skipOnboard = () => page.ev(`(() => { const d = document.querySelector('#dlgOnboard'); if (d && d.open) document.querySelector('#obSkip').click(); return true; })()`);
    // 默认（不带 autostart）：空本子打开后不发开场请求，先显示「请写」
    await page.go(host.base + '/index.html?dev=1');
    assert.ok(await page.waitFor("window.dyna && !!document.getElementById('btnNew') && !document.querySelector('#shelf').classList.contains('hidden')", 30000));
    await skipOnboard();
    page.reqs.length = 0;
    await createViaUi(page, "首启请写", { needTurn: false });
    await sleep(1200);
    assert.equal(page.reqs.filter((r) => r.method === 'POST' && /\/api\/ai\/turn/.test(r.url)).length, 0, '默认不自动开场');
    const bar = await page.ev(`({ task: document.querySelector('#turnTask').textContent, done: document.querySelector('#btnDone').disabled, phase: document.querySelector('#turnBar').dataset.phase })`);
    assert.ok(bar.task.includes('请写') && bar.task.includes('写好了'), bar.task);
    assert.equal(bar.done, true, '没写时「写好了」是灰的');
    assert.equal(bar.phase, 'write');
    await clickSel(page, '#btnBack');
    assert.ok(await page.waitFor(SHELF));
    // 带 autostart=1（演示 / 回归）：旧的开场回合照常发生，并验证自由纸 revision 事件
    await page.go(host.base + '/index.html?dev=1&autostart=1');
    assert.ok(await page.waitFor("window.dyna && !!document.getElementById('btnNew') && !document.querySelector('#shelf').classList.contains('hidden')", 30000));
    await skipOnboard();
    await createViaUi(page, "撤销重做擦除");
    assert.ok(await page.waitFor(`!${BUSY}`, 30000), '开场回合结束');
    await mouseStroke(page, [300, 900], [500, 950]);
    await sleep(300);
    await clickSel(page, '#btnUndo');
    await sleep(200);
    await clickSel(page, '#btnRedo');
    await sleep(200);
    await clickSel(page, '.tool[data-tool="eraser"]');
    await mouseStroke(page, [400, 925], [410, 928]);
    await sleep(300);
    const id = (await host.api('/api/notebooks')).find((b) => b.title === '撤销重做擦除').id;
    let rev = [];
    for (let i = 0; i < 40 && !(rev.some((e) => e.action === 'erase') && rev.some((e) => e.action === 'undo') && rev.some((e) => e.action === 'redo')); i++) {
      await sleep(150);
      rev = (await host.api('/api/interaction?notebookId=' + id + '&limit=1000')).events.filter((e) => e.kind === 'revision');
    }
    for (const a of ['undo', 'redo', 'erase']) assert.ok(rev.some((e) => e.action === a), '自由纸 revision 缺 ' + a + '：' + JSON.stringify(rev.map((e) => e.action)));
    assert.deepEqual(page.errors, []);
  } finally {
    await page?.close().catch(() => {});
    try { await browser?.stop(); } finally { await host.stop(); }
  }
});

test('共笔路由：原子建本、旧路拒绝、条件保存、显式自评去重（隔离主机）',async t=>{
  const host=await startServer(false,true);t.after(()=>host.stop());
  const post=async (url,data,method='POST',headers={})=>fetch(host.base+url,{method,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(data)});
  const spec={lang:'zh',purpose:'测试课',lessonSpec:{subject:'gravity',scriptVersion:'r1',createId:'x'}};
  const b=await (await post('/api/notebooks',spec)).json();
  assert.equal((await (await post('/api/notebooks',spec)).json()).id,b.id);
  assert.equal(b.rev,0); assert.equal(b.dialogueLesson.subject,'gravity');
  const url='/api/notebooks/'+b.id;
  assert.equal((await fetch(host.base+url)).status,409);
  for (const p of ['/api/ai/turn','/api/demo/replay',url+'/reflect']) assert.equal((await post(p,{notebookId:b.id})).status,409,p);
  const save=(rev,saveId)=>({sessionId:b.dialogueLesson.sessionId,expectedRev:rev,rev:rev+1,saveId,pages:b.pages,pageIndex:b.pages.length-1});
  const {freshPage,reading,nodeId}=await import('../public/lesson-gravity.js');
  const pg=freshPage('attempt',true);pg.words.reason='没有引力才绕';b.pages.push(pg);
  assert.equal((await post(url,save(0,'one'),'PUT')).status,200);
  assert.equal((await post(url,save(0,'two'),'PUT')).status,409);
  assert.equal((await post(url,{pages:[]},'PUT')).status,409);
  const turn={v:1,pageId:pg.id,sessionId:b.dialogueLesson.sessionId,rev:1,turnId:'t',notebookId:b.id,kind:'local',text:pg.words.reason,lang:'zh',refs:[]};
  assert.equal((await (await post('/api/ai/lesson-turn',turn)).json()).candidate.taskId,'draw_no_gravity');
  assert.equal((await post('/api/ai/lesson-turn',{...turn,kind:'text'})).status,403);
  assert.equal((await post('/api/ai/lesson-turn',{...turn,kind:'text',consent:true})).status,403);
  pg.step='done';pg.reading=reading(pg,pg.words.reason,'local');pg.words.test='直线';pg.words.explain='加速度向心';
  pg.record={status:'pending',note:pg.words.explain,rating:'getting_there'};
  assert.equal((await post(url,save(1,'three'),'PUT')).status,200);
  const data={notebookId:b.id,nodeId,note:pg.record.note,turn:'cp:'+pg.id,selfRating:pg.record.rating};
  const record='/api/evidence/classroom';
  assert.equal((await post(record,data)).status,403);
  assert.equal((await host.api('/api/data/export')).evidence.length,0);
  for(const duplicate of [false,true]){
    const r=await (await post(record,data,'POST',{'X-Lesson-Confirm':'1'})).json();
    assert.equal(r.duplicate,duplicate);assert.equal(r.evidence.sourceType,'classroom_self');assert.equal(r.evidence.quote,data.note);
  }
  assert.equal((await host.api('/api/data/export')).evidence.length,1);
});
