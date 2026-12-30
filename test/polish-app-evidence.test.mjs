// 打磨轮（课堂页第三批）：课桌上「把这次作答记下来」的界面（DECISIONS 2 的另一半，learn-15）、服务端回收站的界面（DECISIONS 4，walk-05）、
// 书架卡片标题跟界面语言、触控目标与工具栏溢出提示（front1-10 / front1-20 / walk-11 / walk-12 / walk-13）、自由实验室页脚的隐私说法。
// 浏览器级用例：隔离服务（临时数据目录 + vault 副本 + 随机端口，--mock：课堂回合是预置剧本，不调模型）+ 无头 Edge
// （同时只 1 个，用完即关），一个实例里连续做多步断言。写法照 test/polish-app-input.test.mjs。
// 不读真实 data/，不调真实模型，不碰 5178；临时目录（dynabook-polish-ev-*）用完即删。
// 账本直接读隔离数据目录里的 evidence.jsonl：记没记、记成了什么，以文件为准，不信界面。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { STR } from "../public/i18n.js";
import { courseFor } from "../public/guide-data.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer(); srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});
const EDGE_CANDIDATES = [process.env.EDGE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].filter(Boolean);
const edgeExe = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
const SKIP = edgeExe ? false : "本机没有 Edge（可设 EDGE_PATH）";
const PREFIX = "dynabook-polish-ev-";
// 删临时目录：多试几轮（进程刚被杀时文件还锁着）。到最后仍删不掉就大声报出来——不留悄悄堆积的临时目录
async function rmRetry(dir) {
  for (let i = 0; i < 20; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); if (!fs.existsSync(dir)) return true; } catch {}
    await sleep(300);
  }
  console.error(`[cleanup] 临时目录没能删掉（请手动清理）：${dir}`);
  return false;
}
// 进程退出时的兜底收尾：测试中途抛错、超时、被看门狗打断时，也要把临时服务、浏览器、临时目录清掉，不留残留（同步的，退出钩子里跑得了）
const LEFTOVERS = [];
process.once("exit", () => { for (const x of LEFTOVERS.splice(0)) { try { x(); } catch {} } });
// 先趁父进程还活着把整棵进程树杀掉（taskkill /T 靠父子关系找子进程；父进程先死了就找不到了），再补一刀
const killTree = (pid) => {
  if (process.platform === "win32") { try { spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch {} }
  try { process.kill(pid); } catch {}
};
// 浏览器的子进程（绘图、网络、存储……）在命令行里都带着自己那份临时配置目录的名字。关掉最后一个标签页之后主进程可能已经先退了，
// 靠进程树就找不到它们；而且边杀还会有新的冒出来——所以按这个名字一遍遍结束，直到一个不剩，再删目录（不然目录会被一直占着）
const procsByNeedle = (needle) => {
  if (process.platform !== "win32" || !needle) return 0;   // needle 是那份临时目录的名字（随机、唯一）；空的一律不查，免得匹配到所有进程
  const script = `$p = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${needle}*' -and $_.Name -ne 'powershell.exe' }); $p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; $p.Count`;
  try { const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" }); return Number(String(r.stdout).trim()) || 0; } catch { return 0; }
};
async function killByNeedle(needle) {
  for (let i = 0; i < 10; i++) { if (!procsByNeedle(needle)) return true; await sleep(300); }
  return false;
}
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// ---------------- 隔离服务 / 无头浏览器 ----------------
async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
  const vaultDir = path.join(dataDir, "vault");
  fs.cpSync(path.join(ROOT, "vault"), vaultDir, { recursive: true });
  const env = { ...process.env, DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir };
  for (const k of ["DYNA_LAN", "MINIMAX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DEEPSEEK_API_KEY", "DYNA_API_KEY", "DYNA_TURN_TIMEOUT_MS", "PORT"]) delete env[k];
  const port = await freePort(); env.PORT = String(port);
  const child = spawn(process.execPath, ["server.mjs", "--mock"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  const cleanup = () => { killTree(child.pid); try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} };
  LEFTOVERS.push(cleanup);
  let out = ""; child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1500) })).ok; } catch {} if (!up) await sleep(200); }
  if (!up) { cleanup(); await rmRetry(dataDir); throw new Error("临时服务没有在 20 秒内就绪：" + out.slice(0, 300)); }
  const stop = async () => {
    killTree(child.pid);
    await sleep(300);
    const i = LEFTOVERS.indexOf(cleanup); if (i >= 0) LEFTOVERS.splice(i, 1);
    await rmRetry(dataDir);
  };
  const api = async (p, opts = {}) => {
    const r = await fetch(base + p, { headers: { "Content-Type": "application/json" }, ...opts, body: opts.body && JSON.stringify(opts.body) });
    const d = await r.json().catch(() => ({}));
    return { status: r.status, data: d };
  };
  // 账本：隔离数据目录里的 evidence.jsonl，一行一条
  const ledger = () => {
    const f = path.join(dataDir, "learners", "local", "evidence.jsonl");
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
  };
  return { base, stop, api, dataDir, ledger, child, get log() { return out; } };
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX + "edge-"));
  const proc = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--remote-debugging-port=" + port, "--user-data-dir=" + profile, "--window-size=1440,900", "about:blank"], { stdio: "ignore" });
  const cleanup = () => { killTree(proc.pid); procsByNeedle(path.basename(profile)); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} };
  LEFTOVERS.push(cleanup);
  const debug = "http://127.0.0.1:" + port;
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(debug + "/json/version", { signal: AbortSignal.timeout(1000) })).ok; } catch {} if (!up) await sleep(200); }
  if (!up) { cleanup(); await sleep(300); await rmRetry(profile); throw new Error("Edge 调试端口未就绪"); }
  const stop = async () => {
    killTree(proc.pid);
    await killByNeedle(path.basename(profile));   // 结束需要一点时间：下面删目录还会重试几秒，最后再核一遍
    const i = LEFTOVERS.indexOf(cleanup); if (i >= 0) LEFTOVERS.splice(i, 1);
    await rmRetry(profile);
    if (procsByNeedle(path.basename(profile))) console.error(`[cleanup] 浏览器进程还留着（请手动结束）：${path.basename(profile)}`);
  };
  return { debug, stop };
}

async function newPage(browser) {
  const target = await (await fetch(browser.debug + "/json/new?about:blank", { method: "PUT" })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl); await cdp.ready();
  const page = { cdp, target, errors: [], reqs: [], dialogs: [], dialogAccept: true, fail: null, held: [], hold: null };
  cdp.on("Runtime.exceptionThrown", (p) => page.errors.push("exception: " + String(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "").split("\n")[0].slice(0, 200)));
  cdp.on("Fetch.requestPaused", (p) => {
    if (page.hold?.(p.request.url, p.request.method)) { page.held.push(p.requestId); return; }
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
  // 原生确认框（删除 / 彻底删除 / 清空）：记下它的原话，按 page.dialogAccept 替学习者点「确定」或「取消」。
  // 不接的话 confirm() 会一直卡着，整页脚本停在那儿
  cdp.on("Page.javascriptDialogOpening", (p) => {
    page.dialogs.push({ type: p.type, message: p.message });
    cdp.send("Page.handleJavaScriptDialog", { accept: page.dialogAccept }).catch(() => {});
  });
  for (const d of ["Runtime", "Page", "Network"]) await cdp.send(d + ".enable");
  page.ev = async (expression) => { const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(String(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "").slice(0, 300)); return r.result?.value; };
  page.waitFor = async (expr, timeout = 20000, step = 60) => { const t0 = Date.now(); for (;;) { try { if (await page.ev(expr)) return true; } catch {} if (Date.now() - t0 > timeout) return false; await sleep(step); } };
  page.go = async (url) => { await cdp.send("Page.navigate", { url }); await page.waitFor(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`, 20000); };
  page.viewport = (width, height) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  // 触屏模拟：开着时 (pointer: coarse) 成立（触屏笔电 = 电脑宽度 + 触屏），关掉回到鼠标
  page.touch = (on) => cdp.send("Emulation.setTouchEmulationEnabled", { enabled: on, maxTouchPoints: 5 });
  page.route = async (fail = null) => {
    page.fail = fail;
    if (!fail) { await cdp.send("Fetch.disable").catch(() => {}); return; }
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  };
  // 真实按键。带 text 的是会出字符的键（回车 = "\r"）：浏览器据此多派发一次 keypress，原生按钮靠它触发点击
  page.key = async (k, code, vk, text = "") => {
    await cdp.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}) });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
  };
  page.close = async () => { cdp.close(); try { await fetch(browser.debug + "/json/close/" + target.id, { signal: AbortSignal.timeout(2000) }); } catch {} };
  return page;
}

// ---------------- 页面操作 ----------------
const SHELF = "document.querySelectorAll('#books .book:not(.book-new)').length > 0 && !document.querySelector('#shelf').classList.contains('hidden')";
const NB = "!document.querySelector('#notebook').classList.contains('hidden')";
const BUSY = "window.dyna.busy()";
const TOAST = "document.querySelector('#toast').classList.contains('hidden') ? null : document.querySelector('#toast').textContent";
const text = (sel) => `document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`;
const rectExpr = (jsEl) => `(() => { const e = ${jsEl}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`;
async function clickAt(page, rect, what) {
  assert.ok(rect && rect.w > 0 && rect.h > 0, `${what} 可见、可点`);
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", buttons: 1, clickCount: 1 });
  await page.cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", buttons: 0, clickCount: 1 });
}
const clickSel = (page, sel) => page.ev(rectExpr(`document.querySelector(${JSON.stringify(sel)})`)).then((r) => clickAt(page, r, sel));
const cardOf = (title) => `[...document.querySelectorAll('#books .book:not(.book-new)')].find((b) => b.querySelector('h4')?.textContent === ${JSON.stringify(title)})`;
const delOf = (title) => `(${cardOf(title)})?.querySelector('.del')`;   // 一本书卡片右上角的删除叉（一段页面里的表达式，不是选择器）
const clickDel = async (page, title) => { await page.ev(`(() => { const b = ${delOf(title)}; if (b) b.scrollIntoView({ block: "center" }); return true; })()`); await sleep(120); return page.ev(rectExpr(delOf(title))).then((r) => clickAt(page, r, "「" + title + "」的删除叉")); };
// 点书架上的一本书：书架重取列表后卡片会被整个换掉，所以等这张卡连续两次是同一个了再点
async function clickBook(page, title) {
  let prev = null;
  for (let i = 0; i < 200; i++) {
    const m = await page.ev(`(() => { const b = ${cardOf(title)}; if (!b) return null; return b.dataset.probeMark || (b.dataset.probeMark = "m" + Math.random()); })()`);
    if (m && m === prev) break;
    prev = m; await sleep(80);
  }
  await page.ev(`(() => { ${cardOf(title)}.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(120);
  await page.ev(rectExpr(`[...document.querySelectorAll('#books .book:not(.book-new)')].find((b) => b.dataset.probeMark === ${JSON.stringify(prev)})`)).then((r) => clickAt(page, r, "笔记本「" + title + "」"));
}
const waitReq = async (page, method, tail, timeout = 6000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (page.reqs.some((r) => r.method === method && r.url.endsWith(tail) && r.done)) return true; await sleep(60); }
  return false;
};
// 等书架那一次列表重取结束（回书架 / 切语言 / 删除之后）
async function shelfSettled(page, mark = 0) {
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) { if (page.reqs.slice(mark).some((r) => r.method === "GET" && /\/api\/notebooks$/.test(r.url) && r.done)) break; await sleep(60); }
  await sleep(150);
}
const userItem = (id, y) => ({ id, t: "stroke", who: "user", kind: "ink", w: 3.2, created: 1700000000000, pts: [[100, y, 0.5], [140, y + 10, 0.5], [180, y + 5, 0.5]] });
const makeNotebook = async (srv, purpose, extra = {}) => {
  const { data: nb } = await srv.api("/api/notebooks", { method: "POST", body: { purpose, lang: "zh" } });
  if (Object.keys(extra).length) await srv.api("/api/notebooks/" + nb.id, { method: "PUT", body: extra });
  return { ...nb, ...extra };
};
// 字典取值：没有这个 key 就直接判失败（带着 key 名），不往下跑
const S = (lang, key, ...args) => { const v = STR[lang]?.[key]; assert.ok(v !== undefined, `字典里有 ${key}（${lang}）`); return typeof v === "function" ? v(...args) : v; };
const TECH = /JSON|fetch|XHR|\bhttps?\b|localStorage|sourceType|selfRating|\bstatus code\b|undefined/i;
// 取一个顶层函数的源码（到第一个顶格的右花括号为止）。工作区的文件是 CRLF 换行，所以只认「\n}」
const fnSrc = (source, name) => {
  const s = source.indexOf(`function ${name}(`);
  assert.ok(s >= 0, `源码里有 ${name}`);
  const e = source.indexOf("\n}", s);
  return source.slice(s, e < 0 ? undefined : e);
};

// ================= 纯函数 / 源码级 =================
test("文案：课堂自评对话框新增的 key 中英成对，是学习者语言，提示如实说「不能单独算掌握」", () => {
  const strings = ["recBtn", "recTitle", "recLead", "recNode", "recNodePick", "recLoading", "recSubCross", "recKindMis", "recKindMethod", "recRating", "recNotYet", "recGetting", "recExplain", "recNote", "recNotePh", "recSubmit", "recWorking", "recDup", "seeMap",
    "recErrNotebook", "recErrNode", "recErrRating", "recErrPick", "recErrNoteLong", "recErrNoteUnsafe", "recErrGeneric"];
  for (const k of strings) {
    for (const lang of ["zh", "en"]) {
      const s = S(lang, k);
      assert.equal(typeof s, "string", `${lang}.${k} 是一句话`);
      assert.doesNotMatch(s, TECH, `${lang}.${k} 不带技术词：${s}`);
    }
  }
  for (const k of ["recDoing", "recDone"]) {
    assert.equal(typeof STR.zh[k], "function", `zh.${k} 带参数`); assert.equal(typeof STR.en[k], "function", `en.${k} 带参数`);
  }
  // 成功提示：知识点 + 档位 + 如实说明它是自评、不能单独算掌握；重复提交另有说法
  const done = S("zh", "recDone", "引力与距离平方反比", S("zh", "recGetting"));
  for (const part of ["引力与距离平方反比", S("zh", "recGetting"), "自评", "不能单独算掌握"]) assert.ok(done.includes(part), `成功提示里有「${part}」：${done}`);
  assert.match(S("en", "recDone", "Inverse square", S("en", "recGetting")), /Inverse square/);
  assert.match(S("en", "recDone", "X", S("en", "recGetting")), /self-review/i);
  assert.match(S("en", "recDone", "X", S("en", "recGetting")), /cannot .* on its own/i);
  assert.match(S("zh", "recDup"), /已经记过/); assert.match(S("en", "recDup"), /already been recorded/i);
  // 三档自评与地图 / 复习页同一套说法
  assert.equal(S("zh", "recNotYet"), "还不稳"); assert.equal(S("zh", "recGetting"), "有点思路"); assert.equal(S("zh", "recExplain"), "能讲清楚");
  assert.equal(S("en", "recNotYet"), "Not yet solid"); assert.equal(S("en", "recGetting"), "Getting there");
  // 失败文案：说清是哪一项、下一步怎么做
  assert.match(S("zh", "recErrNode"), /重新选/); assert.match(S("zh", "recErrNotebook"), /回书架/); assert.match(S("zh", "recErrRating"), /选/);
  assert.match(S("zh", "recErrNoteLong"), /500/); assert.match(S("en", "recErrNoteLong"), /500/);
  assert.match(S("zh", "recErrGeneric"), /再试一次/); assert.match(S("en", "recErrGeneric"), /try again/i);
  assert.match(S("zh", "seeMap"), /地图/); assert.match(S("en", "seeMap"), /\bmap\b/i);
  // 引导语：不点就不记
  assert.match(S("zh", "recLead"), /不点就不记/); assert.match(S("en", "recLead"), /unless you/i);
});

test("文案：回收站改以服务端为准——确认框与说明写事实（30 天、不限本数），不再出现 7 天 / 10 本 / 存储空间不足", () => {
  for (const lang of ["zh", "en"]) {
    for (const k of ["trashDesc", "trashListFailed", "restoreConflict", "trashGone", "purgeFailed", "trashRestoreFailed", "deleteFailed", "trashLocalNote", "trashLocalTag", "trashCleared", "trashPartial"]) {
      const s = S(lang, k);
      assert.equal(typeof s, "string", `${lang}.${k} 是一句话`);
      assert.doesNotMatch(s, TECH, `${lang}.${k} 不带技术词：${s}`);
    }
    for (const k of ["confirmDelete", "deletedToTrash", "purge", "confirmPurge", "purged", "confirmClearTrash"]) assert.ok(S(lang, k), `${lang} 有 ${k}`);
    for (const s of [S(lang, "trashDesc"), S(lang, "confirmDelete", "甲本"), S(lang, "deletedToTrash", "甲本")]) {
      assert.match(s, /30/, `${lang}：保留期是 30 天：${s}`);
      assert.doesNotMatch(s, /7 天|7 days|10 本|more than 10/, `${lang}：不再说 7 天、10 本：${s}`);
    }
    assert.match(S(lang, "trashDesc"), /不限|no limit/i);
    // 彻底删除的两次确认都写清不可恢复
    assert.match(S(lang, "confirmPurge", "甲本"), /无法恢复|cannot be restored/i);
    assert.match(S(lang, "confirmClearTrash"), /无法恢复|cannot be restored/i);
    // 恢复冲突：说清怎么办
    assert.match(S(lang, "restoreConflict"), /书架|shelf/); assert.match(S(lang, "restoreConflict"), /先删|first delete/i);
    assert.match(S(lang, "trashRestoreFailed"), /还在|still/i);
  }
  // 旧说法不再留在字典里（本地存储的副本不再写，「空间不足」那句已经不会发生）
  assert.equal(STR.zh.trashFull, undefined, "trashFull 已移除");
  assert.equal(STR.en.trashFull, undefined, "trashFull 已移除");
});

test("源码：课堂页有「把这次作答记下来」的入口与对话框；接口只在学生点了「记下来」的那一处被调用", () => {
  const html = src("public/index.html"), js = src("public/app.js");
  // 入口在侧栏里（不占纸面、不进工具栏）
  const side = html.slice(html.indexOf('<aside class="side"'), html.indexOf("</aside>"));
  assert.match(side, /<button[^>]*id="btnRecord"[^>]*type="button"/, "侧栏里有入口按钮");
  assert.doesNotMatch(html.slice(html.indexOf('<div class="toolbar"'), html.indexOf("</div>", html.indexOf('<div class="toolbar"'))), /btnRecord/, "入口不在工具栏里");
  const d = html.slice(html.indexOf('<dialog id="dlgRecord"'), html.indexOf("</dialog>", html.indexOf('<dialog id="dlgRecord"')));
  assert.ok(d.length > 0, "有记录对话框");
  assert.match(d, /<h2 id="recTitle"/, "对话框有标题");
  assert.match(d, /<select id="recNode"/, "选知识点");
  for (const v of ["not_yet", "getting_there", "explain"]) assert.match(d, new RegExp(`type="radio" name="recRating" value="${v}"`), `自评有 ${v} 一档`);
  assert.equal((d.match(/type="radio"/g) || []).length, 3, "自评正好三档");
  assert.match(d, /<textarea id="recNote"[^>]*maxlength="500"/, "备注上限 500 字");
  assert.match(d, /<p id="recState"[^>]*role="status"/, "框里有给人话的状态行");
  assert.match(d, /<button[^>]*id="recSubmit"[^>]*type="button"/, "「记下来」是显式提交，不是回车就发");
  // 红线 4：接口只在提交那一条路径上被调用；没有任何自动调用（载入、回合结束、保存都不碰它）
  assert.equal((js.match(/\/api\/evidence\/classroom/g) || []).length, 1, "app.js 里只有一处引用课堂自评接口");
  assert.equal((js.match(/openRecord\(/g) || []).length, 2, "openRecord 只被定义一次、只在入口按钮的点击里调用一次");
  assert.match(js, /\$\("#btnRecord"\)\.onclick = \(\) => openRecord\(\)/, "入口按钮点开对话框");
  assert.equal((js.match(/postRecord\(/g) || []).length, 2, "postRecord 只被定义一次、只在一处被调用");
  const submitBody = fnSrc(js, "submitRecord");
  assert.ok(submitBody.includes("postRecord("), "那一处就是「记下来」的提交");
  assert.doesNotMatch(js.slice(0, js.indexOf("// ---------------- 把这次作答记下来")), /openRecord|submitRecord|postRecord/, "回合、保存、打开笔记本这些既有路径都不碰它");
  assert.match(js, /nbOpenedAt = Date\.now\(\)/, "打开笔记本时记下打开的时刻（还没发生回合时「这次作答」按它算）");
  // 知识点只读自学习地图接口；学习路径里的步骤只用来「替学生先选」，对不上就不选
  assert.match(js, /api\("\/api\/graph"\)/, "知识点列表来自学习地图接口");
  assert.match(js, /function pickRecNode/, "有「学习路径的进行中一步 → 知识点」的对应规则");
});

test("源码：回收站界面以服务端为准——不再往浏览器本地存储写恢复副本；删除叉是真按钮；触控目标与溢出提示的样式", () => {
  const js = src("public/app.js"), css = src("public/style.css"), html = src("public/index.html");
  // deleteNotebook：只调删除接口（服务端挪进回收站），不读整本、不写本地存储
  const body = fnSrc(js, "deleteNotebook");
  assert.match(body, /method: "DELETE"/, "删除走删除接口");
  assert.doesNotMatch(body, /localStorage|writeTrash|data\/import/, "删除不再往浏览器本地存储留副本");
  assert.doesNotMatch(js, /function writeTrash\(/, "writeTrash（往本地存储写副本）已移除");
  assert.match(js, /api\/trash/, "列表 / 恢复 / 彻底删除走服务端回收站接口");
  // 回收站对话框：框里有状态行与「再试一次」；「最近删除」仍在「整理」菜单里、排在排序前面
  const d = html.slice(html.indexOf('<dialog id="dlgTrash"'), html.indexOf("</dialog>", html.indexOf('<dialog id="dlgTrash"')));
  assert.match(d, /<p id="trashState"[^>]*role="status"/, "框里有状态行（提示条在对话框后面看不清）");
  assert.match(d, /<button[^>]*id="btnTrashRetry"[^>]*type="button"/, "框里有「再试一次」");
  assert.ok(html.indexOf('id="btnTrash"') < html.indexOf('id="sortSel"'), "「最近删除」在「排序」前面");
  // 书架卡片：打开与删除是两个真按钮（不再是一颗按钮里嵌一个 role="button" 的 span）
  assert.doesNotMatch(js, /setAttribute\("role", "button"\)/, "不再用 role=button 冒充按钮");
  assert.match(js, /<button class="book-open" type="button">/, "卡片主体是真按钮");
  assert.match(js, /<button class="del" type="button">/, "删除叉是真按钮");
  // 样式：触屏（含电脑宽度的触屏笔电）下按钮与输入 ≥44px；电脑端（鼠标）的工具栏规则不变
  const coarse = css.slice(css.indexOf("@media (pointer: coarse)"), css.indexOf("/* 对话框 */"));
  assert.ok(coarse.length > 0, "有触屏（pointer: coarse）样式块");
  assert.match(coarse, /\.tb,\s*\.btn[^{]*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px/, "触屏下按钮最小 44×44");
  assert.match(coarse, /\.book \.del\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px/, "触屏下删除叉 44×44");
  assert.match(css, /\.book-open:focus-visible[^{]*\{[^}]*outline/, "卡片主体有键盘焦点环");
  assert.match(css, /\.book \.del:focus-visible[^{]*\{[^}]*outline/, "删除叉有键盘焦点环");
  assert.match(css, /^\.tb \{ padding: 5px 11px;/m, "电脑端工具栏按钮的尺寸没动");
  // 工具栏溢出提示：一枚不拦截点击的箭头 + 渐隐，只在平板 / 手机且还有没露出来的按钮时显示；没有过渡与动画
  assert.match(html, /<span class="tb-edge" aria-hidden="true"><\/span>/, "工具栏里有溢出提示元素");
  assert.match(css, /\.toolbar\[data-more-end\] \.tb-edge\s*\{[^}]*display:\s*(?:inline-)?flex/, "还有没露出来的按钮时才显示");
  const edge = css.match(/\.tb-edge[^{]*\{[^}]*\}/g) || [];
  assert.ok(edge.length > 0);
  for (const rule of edge) assert.doesNotMatch(rule, /transition:|animation:/, `提示没有过渡 / 动画：${rule.slice(0, 80)}`);
  assert.match(js, /function syncToolbarOverflow/, "滚动 / 尺寸变化时更新提示");
  // 颜色字面值不新增
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, "style.css 里没有颜色字面值");
});

test("文案：自由实验室页脚不再说「记录只保存在这台电脑上」——没配快速通道不发送；配了会发当前场景与截图", () => {
  const html = src("public/studio.html"), js = src("public/studio.js");
  for (const s of [html, js]) {
    assert.doesNotMatch(s, /记录只保存在这台电脑上|records stay on this computer/, "不再说反话");
  }
  const zh = html.match(/<footer id="studioFoot">([^<]*)<\/footer>/)?.[1] || "";
  assert.match(zh, /快速/); assert.match(zh, /不发送/); assert.match(zh, /场景/); assert.match(zh, /截图/);
  const line = js.split("\n").find((l) => l.includes('$("studioFoot")')) || "";
  assert.ok(line.includes(zh), "studio.js 里的中文与页面上那句一致");
  const en = line.match(/","([^"]*)"\);/)?.[1] || "";
  assert.match(en, /quick/i); assert.match(en, /not sent|nothing is sent/i); assert.match(en, /scene/i); assert.match(en, /screenshot|picture/i);   // 英文与帮助页 a8 同一套说法（picture of it）
});

test("源码 / 文案（第 6 条）：回应速度只在有快模型的服务商下出现；非 https 的接口地址存之前就拦下；首启引导右上角能换语言", () => {
  const html = src("public/index.html"), js = src("public/app.js");
  // 文案
  const TECH_NO_URL = /JSON|fetch|XHR|localStorage|sourceType|selfRating|\bstatus code\b|undefined/i;   // 接口地址那句必然带「https」：设置页的接口配置属于红线 11 的放行范围
  for (const lang of ["zh", "en"]) {
    const note = S(lang, "speedNote"), bad = S(lang, "errBaseURLNotHttps");
    assert.equal(typeof note, "string"); assert.equal(typeof bad, "string");
    assert.doesNotMatch(note, TECH); assert.doesNotMatch(bad, TECH_NO_URL);
    assert.doesNotMatch(note, /\d+\s*[-–~]\s*\d+\s*秒|\d+\s*[-–~]\s*\d+\s*s\b/i, `${lang}：说明里不再承诺具体秒数：${note}`);   // 「https」在界面上属于设置页允许出现的配置说明，单独放行
  }
  assert.match(S("zh", "speedNote"), /快慢|速度/); assert.match(S("en", "speedNote"), /single model|one model/i);
  assert.match(S("zh", "errBaseURLNotHttps"), /https/); assert.match(S("zh", "errBaseURLNotHttps"), /保存/);
  assert.match(S("en", "errBaseURLNotHttps"), /https/); assert.match(S("en", "errBaseURLNotHttps"), /save/i);
  // 设置框：速度选项与说明是两个元素；引导卡片里有语言切换，复用书架上那一颗的键
  assert.match(html, /<label id="speedWrap">[^]*?<select id="speed">/, "速度选项有可整体隐藏的外壳");
  assert.match(html, /<p id="speedNote"[^>]*data-i18n="speedNote"/, "有一句如实的说明");
  const ob = html.slice(html.indexOf('<dialog id="dlgOnboard"'), html.indexOf("</dialog>", html.indexOf('<dialog id="dlgOnboard"')));
  assert.match(ob, /<button[^>]*id="obLang"[^>]*type="button"[^>]*data-i18n="langToggle"/, "引导卡片里有语言切换");
  // 脚本：按服务商有没有快模型决定显示哪一个；存设置之前先验接口地址；两处语言切换走同一个函数
  const fill = fnSrc(js, "fillProviderFields");
  assert.match(fill, /fastModel/, "按快模型决定给不给选回应速度");
  assert.match(fill, /#speedWrap"\)\.classList\.toggle\("hidden"/); assert.match(fill, /#speedNote"\)\.classList\.toggle\("hidden"/);
  const at = js.indexOf('$("#dlgSettings").addEventListener("submit"');
  assert.ok(at >= 0, "找到设置框的提交处理");
  const submit = js.slice(at, js.indexOf("\n}", at) < 0 ? undefined : js.indexOf("\n}", at));
  assert.match(submit, /\^https:\\\/\\\//, "存之前验接口地址是不是 https");
  // 两处语言切换：引导里的那一颗直接调用书架上那一颗（同一套做法）；书架重取时，引导开着就按新语言重画
  assert.match(js, /\$\("#obLang"\)\.onclick = \(\) => \$\("#btnLang"\)\.onclick\(\);/, "引导里的语言按钮复用书架上那一颗");
  assert.match(fnSrc(js, "maybeOnboard"), /if \(\$\("#dlgOnboard"\)\.open\) return renderOnboard\(obStep\);/, "引导开着时书架重取 → 按当前界面语言重画、停在原来那一屏");
  assert.equal((js.match(/rememberLang\(/g) || []).length, 2, "记住语言的调用点没有变多（书架按钮、设置下拉；引导那一颗复用书架按钮）");
});

// ================= 浏览器级 A：课堂自评 =================
test("课堂页「把这次作答记下来」（隔离 --mock 实例 + 无头 Edge）", { skip: SKIP, timeout: 240000 }, async (t) => {
  const watchdog = setTimeout(() => { console.error("看门狗：用例卡住了，强制收尾退出"); process.exit(3); }, 220000); watchdog.unref();
  const srv = await startServer(); let browser = null, page = null;
  try {
    browser = await startBrowser(); page = await newPage(browser);
    const NID = "phy.grav.distance_inverse_square", NTITLE = "引力与距离平方反比";
    const graph = (await srv.api("/api/graph")).data;
    const nb = await makeNotebook(srv, "万有引力", { pages: [{ items: [userItem("seed-user-1", 300)] }], log: [], plan: { title: "学习路径", nodes: [{ id: "n1", name: NTITLE, status: "doing" }, { id: "n2", name: "综合：质量和距离一起变", status: "todo" }] } });
    const recOpen = `document.querySelector('#dlgRecord')?.open === true`;
    const recState = () => page.ev(text("#recState"));
    const rate = (v) => page.ev(`(() => { document.querySelector('input[name="recRating"][value="${v}"]').click(); return true; })()`);
    const typeNote = (s) => page.ev(`(() => { const n = document.querySelector('#recNote'); n.value = ${JSON.stringify(s)}; n.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const pick = (id) => page.ev(`(() => { const s = document.querySelector('#recNode'); s.value = ${JSON.stringify(id)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`);
    const openRec = async () => { await clickSel(page, "#btnRecord"); assert.ok(await page.waitFor(recOpen, 6000), "对话框打开了"); assert.ok(await page.waitFor(`document.querySelector('#recNode')?.options.length > 1 && !document.querySelector('#recNode').disabled`, 15000), "知识点列表取到了"); };
    const submit = async () => { await clickSel(page, "#recSubmit"); assert.ok(await page.waitFor("!document.querySelector('#dlgRecord').open", 15000), "提交后对话框关了"); };
    const evReqs = () => page.reqs.filter((r) => /\/api\/evidence\//.test(r.url)).map((r) => r.method + " " + r.url.slice(-18));

    await t.test("翻开笔记本、什么都没点：账本不变，也没有向证据接口发过请求；对话框不会自己弹出来", async () => {
      await page.go(srv.base + "/index.html?dev=1");
      await sleep(600);
      await clickBook(page, nb.title);
      assert.ok(await page.waitFor(NB, 15000), "笔记本打开了");
      await sleep(1200);
      assert.equal(await page.ev(`!!document.querySelector('#btnRecord') && !!document.querySelector('#dlgRecord')`), true, "入口与对话框都在页面上");
      assert.equal(await page.ev(recOpen), false, "对话框没有自己弹出来");
      assert.equal(await page.ev(`document.querySelector('#side').contains(document.querySelector('#btnRecord'))`), true, "入口在侧栏里，不占纸面");
      assert.equal(srv.ledger().length, 0, "账本一条没多");
      assert.deepEqual(evReqs(), [], "没有向证据接口发过任何请求");
    });

    await t.test("对话框：默认选进行中的知识点；没选自评前不能提交；取消不写账本", async () => {
      await openRec();
      const d = await page.ev(`(() => { const s = document.querySelector('#recNode'); const o = s.selectedOptions[0]; return { title: document.querySelector('#recTitle').textContent, lead: document.querySelector('#recLead').textContent, doing: document.querySelector('#recDoing').textContent, doingShown: !document.querySelector('#recDoing').classList.contains('hidden'), n: s.options.length, value: s.value, label: o?.textContent || '', group: o?.parentElement?.label || '', groups: [...s.querySelectorAll('optgroup')].map((g) => g.label), checked: document.querySelector('input[name="recRating"]:checked')?.value || null, disabled: document.querySelector('#recSubmit').disabled, inside: document.querySelector('#dlgRecord').contains(document.activeElement) }; })()`);
      assert.equal(d.title, S("zh", "recTitle")); assert.equal(d.lead, S("zh", "recLead"));
      assert.equal(d.doing, S("zh", "recDoing", NTITLE)); assert.equal(d.doingShown, true, "写着现在学到哪一步");
      assert.equal(d.n, graph.nodes.length, "列表 = 知识库里的全部知识点");
      assert.equal(d.value, NID, "学习路径进行中的一步能对上唯一一个知识点：替学生先选好");
      assert.equal(d.label, NTITLE);
      assert.deepEqual(d.groups, ["化学", "跨学科方法", "历史", "物理"], "按学科分组，叫法与地图页一致");
      assert.equal(d.checked, null, "自评没有替学生选");
      assert.equal(d.disabled, true, "没选自评不能提交");
      assert.equal(d.inside, true, "焦点在对话框里");
      // 不选自评直接点不了；选了才能提交
      await page.ev(`document.querySelector('#recSubmit').click(); true`);
      assert.equal(await page.ev(recOpen), true, "没选自评时对话框不会关");
      assert.equal(srv.ledger().length, 0, "也没写账本");
      await rate("getting_there");
      assert.equal(await page.ev(`document.querySelector('#recSubmit').disabled`), false, "选了自评就能提交");
      await clickSel(page, "#recCancel");
      assert.ok(await page.waitFor(`!${recOpen}`, 5000), "「取消」关框");
      assert.equal(srv.ledger().length, 0, "取消不写账本");
      assert.deepEqual(evReqs(), [], "取消：没有向证据接口发过任何请求");
    });

    await t.test("课堂回合（含演示回放）不写任何证据：没点按钮账本就不变", async () => {
      const before = srv.ledger().length;
      await page.ev("window.dyna.go('ask')");   // 演示回放的回合：纸上会画东西（go 不等回合结束）
      assert.ok(await page.waitFor(BUSY, 8000), "回合开始了");
      assert.ok(await page.waitFor(`!${BUSY}`, 40000), "回合结束了");
      await sleep(2500);
      assert.equal(srv.ledger().length, before, "一个完整的课堂回合之后，账本一条没多");
      assert.equal(await page.ev(recOpen), false, "回合结束也不会自己弹出来");
      assert.deepEqual(evReqs(), [], "回合前后都没有向证据接口发过请求");
    });

    await t.test("提交：账本多一条课堂自评（来源、笔记本、知识点、档位、备注、回合号都对）；提示如实并指向地图", async () => {
      // 上一段的回合把学习路径往前推了一格（进行中的一步换成了对不上知识点的话）：这时不替学生猜，由他自己选
      await openRec();
      assert.equal(await page.ev(`document.querySelector('#recNode').value`), "", "进行中的一步对不上知识点时留空，不替学生猜");
      assert.equal(await page.ev(`document.querySelector('#recSubmit').disabled`), true, "没选知识点不能提交");
      assert.equal(await pick(NID), NID);
      await rate("getting_there"); await typeNote("第二次才想明白"); await submit();
      assert.equal(await page.ev(TOAST), S("zh", "recDone", NTITLE, S("zh", "recGetting")), "成功提示");
      const st = await page.ev(`({ text: document.querySelector('#status').textContent, btns: [...document.querySelectorAll('#status .btn')].map((b) => b.textContent) })`);
      assert.ok(st.btns.includes(S("zh", "seeMap")), `状态栏挂着「去地图看」：${st.text}`);
      const rows = srv.ledger();
      assert.equal(rows.length, 1, "账本正好多一条");
      const ev = rows[0];
      assert.equal(ev.kind, "evidence"); assert.equal(ev.sourceType, "classroom_self"); assert.equal(ev.conceptId, NID);
      assert.equal(ev.sourceRef.notebookId, nb.id); assert.equal(ev.sourceRef.selfRating, "getting_there"); assert.equal(ev.quote, "第二次才想明白");
      assert.equal(ev.status, "confirmed"); assert.equal(ev.independence, "self_report"); assert.equal(ev.strength, 0.55, "自述分量");
      // 回合号 = 纸上这一回合的号
      const saved = (await srv.api("/api/notebooks/" + nb.id)).data;
      const turn = saved.pages.flatMap((p) => p.items).find((i) => i.who === "ai" && i.turn)?.turn;
      assert.ok(Number.isFinite(turn), "纸上有这一回合画的内容");
      assert.equal(ev.sourceRef.turn, String(turn), "记的是当前这一回合");
      // 点「去地图看」真的去了地图页（带着界面语言）
      await page.ev(`[...document.querySelectorAll('#status .btn')].find((b) => b.textContent === ${JSON.stringify(S("zh", "seeMap"))}).click(); true`);
      assert.ok(await page.waitFor(`location.pathname.endsWith('/map.html')`, 15000), "去了地图页");
      assert.equal(await page.ev("new URLSearchParams(location.search).get('lang')"), "zh");
    });

    await t.test("同一回合重复提交：说已经记过，账本不再增加；新的一回合之后可以再记", async () => {
      await page.go(srv.base + "/index.html?dev=1");
      await sleep(600);
      await clickBook(page, nb.title);
      assert.ok(await page.waitFor(NB, 15000));
      await sleep(800);
      // 这次打开后还没有新回合：接着记同一个知识点算重复（上一条记的就是纸上最近这一回合）
      await openRec(); await pick(NID); await rate("explain"); await submit();
      assert.equal(await page.ev(TOAST), S("zh", "recDup"), "重复提交的提示");
      assert.equal(srv.ledger().length, 1, "账本没有多");
      await page.ev("window.dyna.go('ask')");
      assert.ok(await page.waitFor(BUSY, 8000) && await page.waitFor(`!${BUSY}`, 40000), "新的一回合");
      await sleep(800);
      await openRec(); await pick(NID); await rate("not_yet"); await submit();
      assert.equal(await page.ev(TOAST), S("zh", "recDone", NTITLE, S("zh", "recNotYet")));
      const rows = srv.ledger();
      assert.equal(rows.length, 2, "新回合多一条");
      assert.equal(rows[1].sourceRef.selfRating, "not_yet");
      assert.notEqual(rows[1].sourceRef.turn, rows[0].sourceRef.turn, "两条记的是不同的回合");
    });

    await t.test("失败按错误码给人话：对话框不关、账本不变；连不上服务也有提示；服务端原话不上界面", async () => {
      // 在页面里把这两个接口换成假的：按给定的错误码回一句服务端「原话」，或者直接连不上
      const patch = (evidence, graph = null) => page.ev(`(() => { window.__origFetch = window.__origFetch || window.fetch; const of = window.__origFetch; const modes = { ev: ${JSON.stringify(evidence)}, graph: ${JSON.stringify(graph)} }; window.fetch = (u, o) => { const s = String(u); const mode = s.endsWith("/api/evidence/classroom") ? modes.ev : s.endsWith("/api/graph") ? modes.graph : null; if (!mode) return of(u, o); if (mode.throw) return Promise.reject(new TypeError("Failed to fetch")); return Promise.resolve(new Response(JSON.stringify({ error: "RAW_SERVER_WORDS_123", code: mode.code || "x" }), { status: mode.status || 404, headers: { "Content-Type": "application/json" } })); }; return true; })()`);
      const unpatch = () => page.ev(`(() => { window.fetch = window.__origFetch || window.fetch; return true; })()`);
      const cases = [["node_not_found", "recErrNode"], ["notebook_not_found", "recErrNotebook"], ["self_rating_invalid", "recErrRating"], ["note_too_long", "recErrNoteLong"], ["unsafe_text", "recErrNoteUnsafe"], ["some_new_code", "recErrGeneric"]];
      try {
        await openRec(); await pick(NID); await rate("explain");
        for (const [code, key] of cases) {
          await patch({ code });
          await clickSel(page, "#recSubmit");
          assert.ok(await page.waitFor(`document.querySelector('#recState').textContent.length > 0`, 8000), `code=${code} 有提示`);
          assert.equal(await recState(), S("zh", key), `code=${code}`);
          assert.equal(await page.ev(recOpen), true, "对话框不关，可以对着改");
        }
        await patch({ throw: true });
        await clickSel(page, "#recSubmit");
        assert.ok(await page.waitFor(`document.querySelector('#recState').textContent === ${JSON.stringify(S("zh", "offlineHint"))}`, 8000), "连不上服务时有一句提示");
        assert.equal(srv.ledger().length, 2, "这些失败一条都没写");
        // 知识点列表取不到：说清、给「再试一次」，不能提交
        await unpatch(); await clickSel(page, "#recCancel"); await page.waitFor(`!${recOpen}`, 5000);
        await patch(null, { throw: true });
        await clickSel(page, "#btnRecord");
        assert.ok(await page.waitFor(recOpen, 6000), "对话框打开了");
        assert.ok(await page.waitFor(`document.querySelector('#recState').textContent.length > 0`, 15000), "有提示");
        assert.equal(await recState(), S("zh", "offlineHint"));
        assert.equal(await page.ev(`document.querySelector('#recRetry').classList.contains('hidden')`), false, "有「再试一次」");
        assert.equal(await page.ev(`document.querySelector('#recSubmit').disabled`), true, "列表没取到时不能提交");
        await unpatch();
        await clickSel(page, "#recRetry");
        assert.ok(await page.waitFor(`document.querySelector('#recNode')?.options.length > 1 && !document.querySelector('#recNode').disabled`, 15000), "再试一次后列表取到了");
        await page.ev(`document.querySelector('#recCancel').click(); true`);
      } finally { await unpatch().catch(() => {}); }
    });

    await t.test("键盘可达：焦点在入口上按回车打开、Esc 关上并回到入口", async () => {
      await page.waitFor(`!${recOpen}`, 5000);
      await page.ev(`document.querySelector('#btnRecord').focus(); true`);
      assert.equal(await page.ev("document.activeElement.id"), "btnRecord", "入口能获得焦点");
      await page.key("Enter", "Enter", 13, "\r");
      assert.ok(await page.waitFor(recOpen, 6000), "回车打开对话框");
      await page.waitFor(`document.querySelector('#recNode')?.options.length > 1`, 15000);
      await page.key("Escape", "Escape", 27);
      assert.ok(await page.waitFor(`!${recOpen}`, 6000), "Esc 关上");
      assert.equal(await page.ev("document.activeElement.id"), "btnRecord", "焦点回到入口");
      assert.equal(srv.ledger().length, 2);
    });

    await t.test("英文界面：入口、对话框、知识点都用英文；墨水屏与「减少动态效果」下对话框没有动画", async () => {
      await page.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await page.go(srv.base + "/index.html?dev=1&lang=en&eink=1");
      await sleep(600);
      await clickBook(page, nb.title);
      assert.ok(await page.waitFor(NB, 15000));
      await sleep(1200);
      assert.equal(await page.ev(text("#btnRecord")), S("en", "recBtn"));
      await openRec(); await pick(NID);
      const d = await page.ev(`(() => { const s = document.querySelector('#recNode'); return { title: document.querySelector('#recTitle').textContent, label: s.selectedOptions[0]?.textContent || '', group: s.selectedOptions[0]?.parentElement?.label || '', legend: document.querySelector('.rec-ratings legend').textContent, radios: [...document.querySelectorAll('.rec-ratings .rec-radio span')].map((x) => x.textContent), anims: document.getAnimations().length, eink: document.body.classList.contains('eink') }; })()`);
      assert.equal(d.title, S("en", "recTitle"));
      assert.equal(d.label, graph.nodes.find((n) => n.id === NID).title_en, "知识点用英文名");
      assert.equal(d.group, "Physics");
      assert.equal(d.legend, S("en", "recRating"));
      assert.deepEqual(d.radios, [S("en", "recNotYet"), S("en", "recGetting"), S("en", "recExplain")]);
      assert.equal(d.eink, true); assert.equal(d.anims, 0, "对话框开着时没有任何动画在跑");
      await clickSel(page, "#recCancel");
      assert.deepEqual(page.errors.filter((e) => e.startsWith("exception")), [], "全程没有未处理的异常");
    });
  } finally {
    await page?.close().catch(() => {});
    await browser?.stop().catch(() => {});
    await srv.stop();
  }
  clearTimeout(watchdog);
});

// ================= 浏览器级 B：回收站 / 卡片标题 / 触控目标 / 溢出提示 =================
test("书架：服务端回收站、卡片标题跟界面语言、触控目标与工具栏溢出提示（隔离 --mock 实例 + 无头 Edge）", { skip: SKIP, timeout: 240000 }, async (t) => {
  const watchdog = setTimeout(() => { console.error("看门狗：用例卡住了，强制收尾退出"); process.exit(3); }, 220000); watchdog.unref();
  const srv = await startServer(); let browser = null, page = null;
  const trash = async () => (await srv.api("/api/trash")).data;
  const openTrash = async () => { await clickSel(page, "#btnTrash"); assert.ok(await page.waitFor(`document.querySelector('#dlgTrash')?.open === true`, 6000), "最近删除打开了"); };
  const closeTrash = async () => { await clickSel(page, "#btnTrashClose"); await page.waitFor(`!document.querySelector('#dlgTrash').open`, 5000); };
  const rowsInfo = () => page.ev(`[...document.querySelectorAll('#trashList .trash-item')].map((li) => ({ title: li.querySelector('strong')?.textContent || '', meta: li.querySelector('.muted')?.textContent || '', btns: [...li.querySelectorAll('button')].map((b) => b.textContent), local: li.classList.contains('local'), tag: li.querySelector('.trash-tag')?.textContent || null }))`);
  try {
    browser = await startBrowser(); page = await newPage(browser);
    const A = await makeNotebook(srv, "甲本", { pages: [{ items: [userItem("a1", 300)] }], log: [] });
    const B = await makeNotebook(srv, "乙本", { pages: [{ items: [userItem("b1", 300)] }], log: [] });
    // 引导课本：与演示数据一致，建本时存的是中文课名（接口建出来的引导课本标题取自「目的」，所以这里照演示数据补上课名）
    const G = (await srv.api("/api/notebooks", { method: "POST", body: { purpose: "化学", guide: "chemistry", lang: "zh" } })).data;
    await srv.api("/api/notebooks/" + G.id, { method: "PUT", body: { title: courseFor("chemistry", "zh").title } });
    const zhTitle = courseFor("chemistry", "zh").title, enTitle = courseFor("chemistry", "en").title;
    assert.notEqual(zhTitle, enTitle);
    const ledger0 = srv.ledger().length;

    await t.test("书架卡片标题跟界面语言：引导课本按界面语言取课名，普通笔记本不变", async () => {
      await page.go(srv.base + "/index.html?dev=1");
      assert.ok(await page.waitFor(SHELF, 15000));
      const read = () => page.ev(`[...document.querySelectorAll('#books .book:not(.book-new)')].map((b) => ({ h4: b.querySelector('h4')?.textContent, title: b.title }))`);
      let cards = await read();
      assert.equal(cards.find((c) => c.h4 === zhTitle)?.title, zhTitle, "中文界面：中文课名");
      assert.equal(G.title, "化学", "（建本时接口给的标题是「目的」）");
      assert.equal(courseFor("chemistry", "zh").title, zhTitle);
      await clickSel(page, "#btnLang");
      assert.ok(await page.waitFor(`document.documentElement.lang === 'en'`, 10000));
      await shelfSettled(page);
      cards = await read();
      assert.ok(cards.some((c) => c.h4 === enTitle && c.title === enTitle), `英文界面：英文课名（现在是 ${cards.map((c) => c.h4).join(" | ")}）`);
      assert.ok(cards.some((c) => c.h4 === "乙本"), "普通笔记本用自己的标题");
      await clickSel(page, "#btnLang");
      assert.ok(await page.waitFor(`document.documentElement.lang === 'zh-CN'`, 10000));
      await shelfSettled(page);
      cards = await read();
      assert.ok(cards.some((c) => c.h4 === zhTitle), "切回中文不留英文残句");
    });

    await t.test("删除：删除叉键盘够得着（回车触发）；确认框写事实；不再往浏览器本地存储留副本", async () => {
      const del = delOf("甲本");
      const info = await page.ev(`(() => { const d = ${del}; return { tag: d.tagName, type: d.type, ti: d.tabIndex, label: d.getAttribute('aria-label') }; })()`);
      assert.ok(info.tag === "BUTTON" || info.ti >= 0, `删除叉可聚焦：${JSON.stringify(info)}`);
      await page.ev(`(() => { ${del}.focus(); return document.activeElement === ${del}; })()`);
      page.dialogs.length = 0; page.dialogAccept = true;
      await page.key("Enter", "Enter", 13, "\r");
      assert.ok(await page.waitFor(`!${cardOf("甲本")}`, 15000), "回车删除：甲本从书架上消失");
      assert.equal(page.dialogs.length, 1, "只问了一次");
      assert.ok(page.dialogs[0].message.includes("甲本"), `确认框点了名：${page.dialogs[0].message}`);
      assert.match(page.dialogs[0].message, /30 天/); assert.doesNotMatch(page.dialogs[0].message, /7 天|10 本/, `确认框写事实：${page.dialogs[0].message}`);
      assert.equal((await trash()).length, 1, "服务端回收站里有它");
      assert.equal((await trash())[0].notebookId, A.id);
      assert.equal(await page.ev(`localStorage.getItem('dyna.trash')`), null, "浏览器本地存储里不再写副本");
      assert.equal(await page.ev(TOAST), S("zh", "deletedToTrash", "甲本"), "删除后说去了哪儿、多久内可恢复");
      assert.ok(await page.waitFor(`document.querySelector('#trashCount').textContent.trim() === '(1)'`, 8000), "「最近删除」上有条数");
    });

    await t.test("最近删除：列表来自服务端（标题 + 删除时间），每条有「恢复」「彻底删除」；说明写 30 天、不限本数", async () => {
      await openTrash();
      assert.ok(await page.waitFor(`document.querySelectorAll('#trashList .trash-item').length === 1`, 10000), "列表里有甲本");
      const DESC = '#dlgTrash [data-i18n="trashDesc"]';
      assert.equal(await page.ev(text(DESC)), S("zh", "trashDesc"));
      assert.match(await page.ev(text(DESC)), /30 天/);
      const rows = await rowsInfo();
      assert.equal(rows[0].title, "甲本");
      assert.match(rows[0].meta, /^删除于 .+ · 还剩 \d+ 天$/);
      assert.deepEqual(rows[0].btns, [S("zh", "restore"), S("zh", "purge")]);
      assert.equal(rows[0].local, false);
      await closeTrash();
    });

    await t.test("恢复：回到书架，回收站里不再有它", async () => {
      await openTrash();
      await page.waitFor(`document.querySelectorAll('#trashList .trash-item').length === 1`, 10000);
      await clickSel(page, "#trashList .trash-item .btn-restore");
      assert.ok(await page.waitFor(`document.querySelectorAll('#trashList .trash-item').length === 0`, 15000), "列表里没了");
      assert.equal(await page.ev(text("#trashState")), S("zh", "restored", "甲本"));
      assert.equal(await page.ev(`document.querySelector('#trashEmpty').classList.contains('hidden')`), false, "显示「没有可恢复的笔记本」");
      assert.equal((await trash()).length, 0);
      await closeTrash();
      assert.ok(await page.waitFor(cardOf("甲本"), 15000), "甲本回到了书架");
    });

    await t.test("彻底删除要二次确认：点「取消」保留；确认后不可恢复", async () => {
      await clickDel(page, "甲本");
      assert.ok(await page.waitFor(`!${cardOf("甲本")}`, 15000));
      await openTrash();
      await page.waitFor(`document.querySelectorAll('#trashList .trash-item').length === 1`, 10000);
      page.dialogAccept = false; page.dialogs.length = 0;
      await clickSel(page, "#trashList .trash-item .btn-purge");
      await sleep(600);
      assert.equal(page.dialogs.length, 1, "先问一次");
      assert.match(page.dialogs[0].message, /无法恢复/, `写清不可恢复：${page.dialogs[0].message}`);
      assert.equal((await trash()).length, 1, "点了取消：这一条还在");
      page.dialogAccept = true;
      await clickSel(page, "#trashList .trash-item .btn-purge");
      assert.ok(await page.waitFor(`document.querySelectorAll('#trashList .trash-item').length === 0`, 15000), "确认后列表里没了");
      assert.equal(await page.ev(text("#trashState")), S("zh", "purged", "甲本"));
      assert.equal((await trash()).length, 0, "服务端回收站空了");
      assert.equal(fs.existsSync(path.join(srv.dataDir, "notebooks", A.id + ".json")), false, "笔记本文件确实不在了");
      assert.equal((await srv.api("/api/notebooks")).data.some((x) => x.id === A.id), false);
      await closeTrash();
    });

    await t.test("恢复冲突：书架上已经有同一本时说清怎么办，这一条留在回收站里", async () => {
      await clickDel(page, "乙本");
      assert.ok(await page.waitFor(`!${cardOf("乙本")}`, 15000));
      const imp = await srv.api("/api/data/import", { method: "POST", body: { schema: "dynabook-backup", version: 1, notebooks: [B] } });
      assert.equal(imp.status, 200, "用导入把同一本放回书架");
      await openTrash();
      await page.waitFor(`document.querySelectorAll('#trashList .trash-item').length === 1`, 10000);
      await clickSel(page, "#trashList .trash-item .btn-restore");
      assert.ok(await page.waitFor(`document.querySelector('#trashState').textContent.length > 0`, 15000));
      assert.equal(await page.ev(text("#trashState")), S("zh", "restoreConflict"));
      assert.equal(await page.ev(`document.querySelector('#trashState').classList.contains('err')`), true, "用出错样式");
      assert.equal((await trash()).length, 1, "这一条还在回收站里，没被悄悄删掉");
      await closeTrash();
    });

    await t.test("连不上服务：列表取不到时不说「没有」，给「再试一次」；恢复后列表回来", async () => {
      await page.route((url, method) => method === "GET" && /\/api\/trash$/.test(url));
      await openTrash();
      assert.ok(await page.waitFor(`document.querySelector('#trashState').textContent.length > 0`, 10000), "有说明");
      assert.equal(await page.ev(text("#trashState")), S("zh", "offlineHint"));
      assert.equal(await page.ev(`document.querySelector('#btnTrashRetry').classList.contains('hidden')`), false, "有「再试一次」");
      assert.equal(await page.ev(`document.querySelector('#trashEmpty').classList.contains('hidden')`), true, "不显示成「没有可恢复的笔记本」");
      await page.route(null);
      await clickSel(page, "#btnTrashRetry");
      assert.ok(await page.waitFor(`document.querySelectorAll('#trashList .trash-item').length === 1`, 15000), "再试一次后列表回来了");
      await closeTrash();
    });

    await t.test("以前留在这台浏览器里的旧副本：仍列出来、标明是旧副本、可恢复；恢复后从本地删掉", async () => {
      const C = await makeNotebook(srv, "丙本", { pages: [{ items: [userItem("c1", 300)] }], log: [] });
      assert.equal((await srv.api("/api/notebooks/" + C.id, { method: "DELETE" })).status, 200);
      await page.ev(`localStorage.setItem('dyna.trash', JSON.stringify([{ id: ${JSON.stringify(C.id)}, title: '丙本', deletedAt: Date.now(), nb: ${JSON.stringify(C)} }])); true`);
      await openTrash();
      assert.ok(await page.waitFor(`document.querySelectorAll('#trashList .trash-item').length === 3`, 10000), "服务端两条（上一段留下的乙本 + 刚删的丙本）+ 旧副本一条");
      const rows = await rowsInfo();
      const local = rows.find((r) => r.local);
      assert.ok(local, "有标成旧副本的一条");
      assert.equal(local.title, "丙本");
      assert.equal(local.tag, S("zh", "trashLocalTag"));
      assert.deepEqual(local.btns, [S("zh", "restore")], "旧副本只能恢复");
      assert.ok((await page.ev(text("#trashList"))).includes(S("zh", "trashLocalNote")), "说明了这些是什么");
      await page.ev(`document.querySelector('#trashList .trash-item.local .btn-restore').click(); true`);
      assert.ok(await page.waitFor(`document.querySelectorAll('#trashList .trash-item.local').length === 0`, 15000), "恢复后旧副本从本地删掉");
      assert.equal(await page.ev(`(JSON.parse(localStorage.getItem('dyna.trash') || '[]')).some((x) => x.id === ${JSON.stringify(C.id)})`), false);
      assert.equal((await srv.api("/api/notebooks")).data.some((x) => x.id === C.id), true, "丙本回到了书架");
      await closeTrash();
    });

    await t.test("回收站的删除 / 恢复 / 彻底删除都不碰账本", async () => {
      assert.equal(srv.ledger().length, ledger0, "账本一条没多也没少");
    });

    await t.test("触控目标（电脑宽度 + 触屏，如触屏笔电）：工具栏按钮、「再试一次」、删除叉、对话框按钮都不小于 44px", async () => {
      await page.touch(true);
      assert.equal(await page.ev(`matchMedia('(pointer: coarse)').matches`), true, "触屏模拟生效");
      const shelf = await page.ev(`[...document.querySelectorAll('.shelf-actions .btn, .sort-wrap select, #books .book:not(.book-new) .del')].filter((e) => !e.classList.contains('hidden') && e.getBoundingClientRect().width > 0).map((e) => { const r = e.getBoundingClientRect(); return [e.id || e.className, Math.round(r.width), Math.round(r.height)]; })`);
      assert.ok(shelf.length >= 5, `量到了 ${shelf.length} 个书架上的目标`);
      for (const [name, w, h] of shelf) assert.ok(w >= 44 && h >= 44, `书架 ${name}：${w}×${h}`);
      await clickBook(page, "乙本");
      assert.ok(await page.waitFor(NB, 15000));
      assert.ok(await page.waitFor(`!${BUSY}`, 40000), "没有进行中的回合");
      const tb = await page.ev(`[...document.querySelectorAll('#toolbar .tb, #stageCtl .tb, .side .btn, #btnSide')].filter((e) => !e.classList.contains('hidden') && e.getBoundingClientRect().width > 0).map((e) => { const r = e.getBoundingClientRect(); return [(e.id || e.className), Math.round(r.width), Math.round(r.height)]; })`);
      assert.ok(tb.length >= 10, `量到了 ${tb.length} 个按钮`);
      for (const [name, w, h] of tb) assert.ok(w >= 44 && h >= 44, `${name}：${w}×${h}`);
      // 「再试一次」：让回合失败，状态栏挂出按钮再量
      await page.route((url) => /\/api\/ai\/turn|\/api\/demo\/replay/.test(url));
      await page.ev("window.dyna.go('ask'); true");
      assert.ok(await page.waitFor(`!${BUSY} && !!document.querySelector('#status .btn')`, 15000), "出了「再试一次」");
      const retry = await page.ev(`(() => { const b = document.querySelector('#status .btn'); const r = b.getBoundingClientRect(); return [b.textContent, Math.round(r.width), Math.round(r.height)]; })()`);
      assert.ok(retry[1] >= 44 && retry[2] >= 44, `「${retry[0]}」：${retry[1]}×${retry[2]}`);
      await page.route(null);
      await page.ev(`document.querySelector('#btnBack').click(); true`);
      assert.ok(await page.waitFor(SHELF, 15000));
      await page.touch(false);
      assert.equal(await page.ev(`matchMedia('(pointer: coarse)').matches`), false);
    });

    await t.test("横屏平板（1024×768）：工具栏上下溢出时有提示，滚到底提示收起", async () => {
      await page.touch(false);   // 上一段没走完时触屏模拟可能还开着
      await page.viewport(1024, 768);
      await page.go(srv.base + "/index.html?dev=1");
      assert.ok(await page.waitFor(SHELF, 15000));
      await clickBook(page, "乙本");
      assert.ok(await page.waitFor(NB, 15000));
      assert.ok(await page.waitFor(`!${BUSY}`, 40000), "没有进行中的回合");
      await sleep(500);
      const probe = `(() => { const tb = document.querySelector('#toolbar'); const e = tb.querySelector('.tb-edge'); const r = e.getBoundingClientRect(); return { overflowY: tb.scrollHeight > tb.clientHeight + 1, more: tb.hasAttribute('data-more-end'), shown: getComputedStyle(e).display !== 'none' && r.width > 0 && r.height > 0, inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, hint: e.textContent || getComputedStyle(e, '::before').content }; })()`;
      const v = await page.ev(probe);
      assert.ok(v.overflowY, "横屏平板上工具栏上下溢出（按钮露不全）");
      assert.ok(v.more, "知道还有没露出来的按钮");
      assert.ok(v.shown && v.inView, `提示看得见：${JSON.stringify(v)}`);
      await page.ev(`(() => { const tb = document.querySelector('#toolbar'); tb.scrollTop = tb.scrollHeight; tb.dispatchEvent(new Event('scroll')); return true; })()`);
      assert.ok(await page.waitFor(`!document.querySelector('#toolbar').hasAttribute('data-more-end')`, 5000), "滚到底：提示收起");
      await page.ev(`(() => { const tb = document.querySelector('#toolbar'); tb.scrollTop = 0; tb.dispatchEvent(new Event('scroll')); return true; })()`);
      assert.ok(await page.waitFor(`document.querySelector('#toolbar').hasAttribute('data-more-end')`, 5000), "滚回顶部：提示回来");
    });

    await t.test("手机（390×844）：工具栏左右溢出时有提示，滚到头收起；入口在抽屉里且够大", async () => {
      await page.viewport(390, 844);
      await page.go(srv.base + "/index.html?dev=1");
      assert.ok(await page.waitFor(SHELF, 15000));
      await clickBook(page, "乙本");
      assert.ok(await page.waitFor(NB, 15000));
      assert.ok(await page.waitFor(`!${BUSY}`, 40000), "没有进行中的回合");
      await sleep(500);
      const probe = `(() => { const tb = document.querySelector('#toolbar'); const e = tb.querySelector('.tb-edge'); const r = e.getBoundingClientRect(); return { overflowX: tb.scrollWidth > tb.clientWidth + 1, more: tb.hasAttribute('data-more-end'), shown: getComputedStyle(e).display !== 'none' && r.width > 0 && r.height > 0, inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth + 1 }; })()`;
      const v = await page.ev(probe);
      assert.ok(v.overflowX, "手机上工具栏左右溢出");
      assert.ok(v.more && v.shown && v.inView, `提示看得见：${JSON.stringify(v)}`);
      await page.ev(`(() => { const tb = document.querySelector('#toolbar'); tb.scrollLeft = tb.scrollWidth; tb.dispatchEvent(new Event('scroll')); return true; })()`);
      assert.ok(await page.waitFor(`!document.querySelector('#toolbar').hasAttribute('data-more-end')`, 5000), "滚到头：提示收起");
      // 入口在抽屉里；打开后对话框是全屏、按钮够大
      await clickSel(page, "#btnSide");
      assert.ok(await page.waitFor(`document.querySelector('#side').classList.contains('open')`, 5000), "抽屉开了");
      await sleep(500);   // 抽屉还在往上滑：等它停稳再量按钮的位置
      assert.ok(await page.ev(`(() => { const r = document.querySelector('#btnRecord').getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit === document.querySelector('#btnRecord') || document.querySelector('#btnRecord').contains(hit); })()`), "入口露在抽屉的可见范围里");
      const btn = await page.ev(rectExpr(`document.querySelector('#btnRecord')`));
      assert.ok(btn && btn.h >= 44, `入口触控高度 ${btn && Math.round(btn.h)}`);
      await clickAt(page, btn, "把这次作答记下来");
      assert.ok(await page.waitFor(`document.querySelector('#dlgRecord')?.open === true`, 6000), "对话框打开");
      await page.waitFor(`document.querySelector('#recNode')?.options.length > 1`, 15000);
      const radio = await page.ev(rectExpr(`document.querySelector('.rec-radio')`));
      assert.ok(radio && radio.h >= 44, `自评一档的高度 ${radio && Math.round(radio.h)}`);
      const sub = await page.ev(rectExpr(`document.querySelector('#recSubmit')`));
      assert.ok(sub && sub.h >= 44 && sub.w >= 44);
      await page.ev(`document.querySelector('#recCancel').click(); true`);
      assert.ok(await page.waitFor(`!document.querySelector('#dlgRecord').open`, 5000));
      assert.deepEqual(page.errors.filter((e) => e.startsWith("exception")), [], "全程没有未处理的异常");
    });

    await t.test("设置与首启引导：没有快模型的服务商不给选回应速度；非 https 的接口地址存之前就拦下；引导卡片右上角能换语言", async () => {
      await page.viewport(1440, 900);
      await page.go(srv.base + "/index.html?dev=1");
      assert.ok(await page.waitFor(SHELF, 15000));
      const cfg0 = (await srv.api("/api/config")).data;
      assert.ok(!cfg0.providers.anthropic.fastModel, "（前提）Anthropic 没有快模型");
      assert.ok(cfg0.providers.minimax.fastModel, "（前提）MiniMax 有快模型");
      await clickSel(page, "#btnSettings");
      assert.ok(await page.waitFor(`document.querySelector('#dlgSettings')?.open === true`, 8000), "设置打开了");
      const vis = () => page.ev(`({ speed: !document.querySelector('#speedWrap').classList.contains('hidden'), note: !document.querySelector('#speedNote').classList.contains('hidden'), noteText: document.querySelector('#speedNote').textContent })`);
      const useProvider = (id) => page.ev(`(() => { const p = document.querySelector('#provider'); p.value = ${JSON.stringify(id)}; p.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      let v = await vis();
      assert.equal(v.speed, true, "默认服务商（有快模型）：给选速度"); assert.equal(v.note, false);
      await useProvider("anthropic");
      v = await vis();
      assert.equal(v.speed, false, "没有快模型的服务商：不显示速度选项");
      assert.equal(v.note, true, "换成一句如实的说明"); assert.equal(v.noteText, S("zh", "speedNote"));
      await useProvider("minimax");
      v = await vis(); assert.equal(v.speed, true, "换回有快模型的服务商：速度选项回来"); assert.equal(v.note, false);
      // 平台选「自定义接口地址」、填一个 http 的地址：存之前就拦下，说清原因，框不关，配置一字不动
      await page.ev(`(() => { const r = document.querySelector('#mmRegion'); r.value = 'custom'; r.dispatchEvent(new Event('change', { bubbles: true })); const u = document.querySelector('#baseURL'); u.value = 'http://192.168.1.5:8080/anthropic'; return true; })()`);
      await page.ev(`document.querySelector('#dlgSettings button[value="save"]').click(); true`);
      assert.ok(await page.waitFor(`document.querySelector('#settingsState').textContent.length > 0`, 8000), "框里有说明");
      assert.equal(await page.ev(text("#settingsState")), S("zh", "errBaseURLNotHttps"));
      assert.equal(await page.ev(`document.querySelector('#dlgSettings').open`), true, "设置框没关");
      assert.equal(await page.ev(TOAST), S("zh", "errBaseURLNotHttps"), "提示条里是同一句（不再是「设置已保存」）");
      const cfg1 = (await srv.api("/api/config")).data;
      assert.equal(cfg1.providers.minimax.baseURL, cfg0.providers.minimax.baseURL, "配置没有被动过");
      await page.ev(`document.querySelector('#dlgSettings button[value="cancel"]').click(); true`);
      assert.ok(await page.waitFor(`!document.querySelector('#dlgSettings').open`, 5000));
      // 首启引导（网址带 ?onboard=1 强制弹出）：右上角能换语言，整张卡片跟着换、不留半截；换完还停在原来那一屏
      await page.go(srv.base + "/index.html?dev=1&onboard=1");
      assert.ok(await page.waitFor(`document.querySelector('#dlgOnboard')?.open === true`, 10000), "引导弹出来了");
      const ob = () => page.ev(`({ lang: document.documentElement.lang, title: document.querySelector('#obTitle').textContent, btn: document.querySelector('#obLang').textContent, next: document.querySelector('#obNext').textContent, lead: document.querySelector('#obBody p')?.textContent || '', num: document.querySelector('#obNum').textContent })`);
      let o = await ob();
      assert.equal(o.lang, "zh-CN"); assert.equal(o.title, S("zh", "ob1Title")); assert.equal(o.btn, S("zh", "langToggle"));
      await clickSel(page, "#obLang");
      assert.ok(await page.waitFor(`document.documentElement.lang === 'en'`, 10000), "换成英文");
      o = await ob();
      assert.equal(o.title, S("en", "ob1Title"), "标题换成英文"); assert.equal(o.next, S("en", "obNext")); assert.equal(o.lead, S("en", "ob1Lead")); assert.equal(o.btn, S("en", "langToggle"), "按钮上写的是「可以换回去的那种语言」");
      await clickSel(page, "#obNext");
      await sleep(250);
      await clickSel(page, "#obLang");
      assert.ok(await page.waitFor(`document.documentElement.lang === 'zh-CN'`, 10000), "换回中文");
      o = await ob();
      assert.equal(o.num, "2 / 3", "还停在第二屏"); assert.equal(o.title, S("zh", "ob2Title"), "第二屏也是中文"); assert.equal(o.next, S("zh", "ob2Demo"));
      await page.ev(`document.querySelector('#obSkip').click(); true`);
      assert.ok(await page.waitFor(`!document.querySelector('#dlgOnboard').open`, 5000));
      assert.deepEqual(page.errors.filter((e) => e.startsWith("exception")), [], "全程没有未处理的异常");
    });
  } finally {
    await page?.close().catch(() => {});
    await browser?.stop().catch(() => {});
    await srv.stop();
  }
  clearTimeout(watchdog);
});
