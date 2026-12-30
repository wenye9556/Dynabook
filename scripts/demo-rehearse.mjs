#!/usr/bin/env node
// 演示机制彩排（可复跑）：起一个「临时数据目录 + vault 副本 + 演示种子 + mock」的服务，用无头 Edge 按
// docs/演示脚本.md 的时间轴走 N 遍：新建笔记本 → 开场 → 写猜想 → 抬笔自动回应 → 接受建议 → 回书架 →
// 地图（先点诊断）→ 今日复习写下解释 + 自评 → 提交 → 最近证据第一条 → 点开节点 → 诊断卡 → 教师页载入。
// 不读写真实的 data/ 与 vault/（种子会写提案，必须用副本），不调用任何模型；临时目录用完即删。
// 临时配置只写语言一项：Key 不进临时目录，全新克隆也跑得了。
// 用法：
//   node scripts/demo-rehearse.mjs [--runs 3] [--lang zh|en] [--window 1440,900] [--out reports/demo-rehearsal.json] [--shots <目录>]
//   node scripts/demo-rehearse.mjs --scenario lang        换一种走法：语言切换全站一致的真实浏览器验证（17 步）
//   node scripts/demo-rehearse.mjs --check http://127.0.0.1:5178[,http://127.0.0.1:5179]   演示前自检：对着正在运行的实例逐项核对（只发 GET）
// --shots 额外把每步截图存到指定目录（排查用）。退出码：0 全过，2 有没走通的步骤或 console 错误，1 流程本身失败。
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sweepStaleProfiles } from "./qa-shots.mjs";
import { reportFingerprint } from "./report-meta.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "用法：node scripts/demo-rehearse.mjs [--runs 3] [--lang zh|en] [--window 1440,900] [--out <文件>] [--shots <目录>] [--scenario demo|lang] [--check http://127.0.0.1:5178[,...]]";
const TEXT = {
  zh: {
    purpose: "万有引力", guess: "不会掉，因为没有重力",
    explain: "距离翻倍，引力变成四分之一，不是一半：引力跟距离的平方成反比。", explainKey: "距离翻倍，引力变成四分之一",
    loaded: /已载入本机学习包/,
  },
  en: {
    purpose: "gravity", guess: "It does not fall because there is no gravity",
    explain: "Double the distance and gravity falls to a quarter, not a half: it goes as one over the distance squared.", explainKey: "Double the distance and gravity",
    loaded: /Loaded this computer/,
  },
};
export const TIMINGS = ["firstDrawMs", "openingDoneMs", "liftToRequestMs", "replyDoneMs", "mapReadyMs", "submitToListMs", "drawerReadyMs", "diagReadyMs", "teacherLoadedMs"];

export function parseArgs(argv) {
  const o = { runs: 3, lang: "zh", window: "1440,900", out: path.join(ROOT, "reports", "demo-rehearsal.json"), shots: null, scenario: "demo", check: null, help: false };
  let outGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // 选项后面要跟一个值：没跟、或跟了另一个选项，都按参数不对处理（带用法，不给技术报错）
    const val = () => { const v = argv[i + 1]; if (v === undefined || v.startsWith("--")) throw new Error(a + " 后面要跟一个值\n" + USAGE); i++; return v; };
    if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--runs") o.runs = Number(val());
    else if (a === "--lang") o.lang = val();
    else if (a === "--window") o.window = val();
    else if (a === "--out") { o.out = path.resolve(ROOT, val()); outGiven = true; }
    else if (a === "--shots") o.shots = path.resolve(ROOT, val());
    else if (a === "--scenario") o.scenario = val();
    else if (a === "--check") o.check = val();
    else throw new Error("不认识的参数：" + a + "\n" + USAGE);
  }
  if (!["demo", "lang"].includes(o.scenario)) throw new Error("--scenario 只能是 demo 或 lang\n" + USAGE);
  if (o.check !== null && o.check !== undefined) {
    if (o.scenario !== "demo") throw new Error("--check 不能和 --scenario 一起用\n" + USAGE);
    o.check = String(o.check).split(",").map((s) => s.trim()).filter(Boolean);
    if (!o.check.length || o.check.some((u) => !/^https?:\/\/\S+$/.test(u))) throw new Error("--check 要是一个或多个地址，形如 http://127.0.0.1:5178\n" + USAGE);
    if (!outGiven) o.out = path.join(ROOT, "tmp", "demo-readiness.json");   // 自检报告不占用彩排报告的位置
    return o;
  }
  if (o.scenario === "lang") { o.runs = 1; o.lang = "zh"; return o; }   // 语言验证固定 1 遍，从中文配置开始
  if (!Number.isInteger(o.runs) || o.runs < 1 || o.runs > 10) throw new Error("--runs 要是 1–10 的整数\n" + USAGE);
  if (!TEXT[o.lang]) throw new Error("--lang 只能是 zh 或 en\n" + USAGE);
  if (!/^\d{3,5},\d{3,5}$/.test(o.window)) throw new Error("--window 形如 1440,900\n" + USAGE);
  return o;
}

// 演示前自检：对着已经在运行的实例逐项核对（只发 GET，不改任何数据）。对应 docs/演示脚本.md §1「自检」里能用接口核对的那几条。
// 任何一项不过就不通过；没过的那行写原因与下一步。
export async function checkReadiness(base, fetchImpl = fetch) {
  const rows = [];
  const add = (name, ok, detail = "") => rows.push({ name, ok: Boolean(ok), detail });
  const root = String(base).replace(/\/+$/, "");
  const get = async (p) => {
    const res = await fetchImpl(root + p, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  };
  let cfg;
  try { cfg = await get("/api/config"); add("服务在线", true, root); }
  catch (e) { add("服务在线", false, "连不上：" + (e.message || e)); return { base: root, rows, ok: false }; }
  const replay = Boolean(cfg.mockLocked || cfg.demoActive), real = Boolean(cfg.hasKey) && !replay;
  const mode = cfg.mockLocked ? "--mock 固定演示模式" : cfg.demoActive ? "运行时演示态" : cfg.hasKey ? "真实模型（已配 Key）" : "没配 Key，也没进演示";
  add("AI 有回应来源", replay || real, mode + (real ? "（提醒：模型不可用时，回应要等一会儿才出现「看演示回放」按钮）" : ""));
  let graph = null;
  try { graph = await get("/api/graph"); } catch (e) { add("地图可读", false, String(e.message || e)); }
  if (graph) {
    const queue = graph.reviewQueue?.items?.length ?? 0, recent = Array.isArray(graph.recentEvidence) ? graph.recentEvidence.length : 0;
    add("地图可读", true, (Array.isArray(graph.nodes) ? graph.nodes.length : "—") + " 个节点");
    add("今日复习至少 1 项", queue > 0, queue + " 项（为 0 就先跑 npm run demo:seed）");
    add("最近证据有内容", recent > 0, recent + " 条");
  }
  let list = null;
  try { list = await get("/api/notebooks"); } catch (e) { add("笔记本列表可读", false, String(e.message || e)); }
  if (list) {
    // 引导本、自由探索本、漫游本都不算：漫游本开场不画、也没有课堂回合，不能拿来当「预开的课堂笔记本」
    const plain = list.filter((x) => !x.guide && x.mode !== "discovery" && x.mode !== "roam");
    add("笔记本列表可读", true, list.length + " 本");
    add("有可预开的课堂笔记本", plain.length > 0, plain.slice(0, 2).map((x) => x.title || x.purpose || x.id).join(" / ") || "新建一本「普通笔记本」，等开场画完");
  }
  return { base: root, rows, ok: rows.every((x) => x.ok) };
}

// 语言切换全站一致的真实浏览器验证（修复在 public/i18n.js 的 readPreferredLang / rememberLang 与 public/help.js）：
// 地图页切英文 → 回书架应是英文；书架切回 → 地图跟着变；设置里的语言下拉选英文 → 两边都英文；
// 网址带 ?lang=en 时点切换应生效；帮助页同理。每一步记「实际 / 期望」。
async function languageSteps({ cdp, ev, waitFor, base, r }) {
  const steps = r.steps = [];
  const step = (name, got, want) => steps.push({ name, got, want, ok: got === want });
  const go = async (url, ready) => {
    await cdp.send("Page.navigate", { url });
    await waitFor("document.readyState === 'complete'");
    if (ready) await waitFor(ready);
    await sleep(300);
  };
  const langOf = () => ev("document.documentElement.lang");
  const serverLang = async () => (await (await fetch(base + "/api/config")).json()).lang;
  const SHELF = "document.querySelectorAll('#books .book').length > 0 && !document.querySelector('#shelf').classList.contains('hidden')";
  const MAP = "!!document.querySelector('#btnDiagnose')";
  const clickNav = async (label) => {
    const before = await ev("location.pathname");
    await ev(`(() => { const a = [...document.querySelectorAll('a')].find(x => ${label}.test(x.textContent.trim()) && /\\.html$/.test(x.getAttribute('href') || '')); if (!a) return false; a.click(); return true; })()`);
    await waitFor(`document.readyState === 'complete' && location.pathname !== ${JSON.stringify(before)}`);
    await sleep(600);
  };
  const toggle = async (ready, ms) => { await ev("document.querySelector('#btnLang').click(); true"); await sleep(ms); await waitFor(ready); await sleep(300); };

  await go(base + "/index.html?dev=1", SHELF);
  step("初始（服务端配置 zh，本设备没选过）：书架", await langOf(), "zh-CN");
  await clickNav("/^(地图|Map)$/");
  await waitFor(MAP);
  await toggle("document.readyState === 'complete' && " + MAP, 1200);
  step("地图页点语言按钮后：地图", await langOf(), "en");
  step("此时服务端配置的语言（没被改动）", await serverLang(), "zh");
  await clickNav("/^(学习|Learn)$/");
  await waitFor(SHELF);
  step("回到书架（修复前会是 zh-CN）", await langOf(), "en");
  await toggle(SHELF, 900);
  step("书架点语言按钮后：书架", await langOf(), "zh-CN");
  step("此时服务端配置的语言", await serverLang(), "zh");
  await clickNav("/^(地图|Map)$/");
  await waitFor(MAP);
  step("再到地图（本设备已选 zh）", await langOf(), "zh-CN");
  await clickNav("/^(学习|Learn)$/");
  await waitFor(SHELF);
  await ev("document.querySelector('#btnSettings').click(); true");
  await waitFor("document.querySelector('#dlgSettings') && document.querySelector('#dlgSettings').open", 6000);
  await ev("(() => { document.querySelector('#langSel').value = 'en'; document.querySelector('#dlgSettings button[value=\"save\"]').click(); return true; })()");
  await sleep(1200); await waitFor(SHELF); await sleep(500);
  step("设置里选 English 保存后：书架", await langOf(), "en");
  step("此时服务端配置的语言", await serverLang(), "en");
  await go(base + "/index.html?dev=1&lang=en", SHELF);
  step("网址 ?lang=en：书架", await langOf(), "en");
  await toggle(SHELF, 900);
  step("点语言按钮后：书架", await langOf(), "zh-CN");
  step("点语言按钮后：网址（参数被摘掉）", await ev("location.search"), "?dev=1");
  await ev("localStorage.setItem('dyna.lang', 'en'); true");
  await go(base + "/help.html?lang=zh", "!!document.querySelector('#btnLang')");
  step("帮助页：网址 ?lang=zh、本设备 en", await langOf(), "zh-CN");
  await ev("document.querySelector('#btnLang').click(); true");
  await sleep(300);
  step("帮助页点语言按钮后：帮助页", await langOf(), "en");
  step("帮助页点语言按钮后：网址", await ev("location.search"), "");
  step("帮助页点语言按钮后：本设备", await ev("localStorage.getItem('dyna.lang')"), "en");
  await go(base + "/index.html?dev=1", SHELF);
  step("回到书架（跟随帮助页的选择）", await langOf(), "en");
}

// 一遍算不算走通：每一步都有耗时、最近证据第一条是刚写的那句、接受建议出现过、诊断卡有步骤行、全程 0 console 错误
export function judge(run) {
  return TIMINGS.every((k) => Number.isFinite(run[k])) && run.recentTopIsNew === true && run.ghostAfterReply === true
    && run.diagHasSteps === true && Array.isArray(run.consoleErrors) && run.consoleErrors.length === 0;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

// 与 scripts/qa-shots.mjs 一样：本机 Edge + 调试协议，零依赖。可用环境变量 EDGE_PATH 指定浏览器。
function findEdge() {
  return [process.env.EDGE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"]
    .filter(Boolean).find((p) => fs.existsSync(p)) || null;
}

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.seq = 1; this.pending = new Map(); this.handlers = new Map(); }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error("连不上浏览器的调试端口"));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
        } else if (msg.method) (this.handlers.get(msg.method) || []).forEach((fn) => fn(msg.params));
      };
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  close() { try { this.ws.close(); } catch {} }
}

const PROFILE_PREFIX = "dynabook-rehearse-edge-";
// 把子进程连同它的子进程一起结束（Windows 上 kill() 只结束主进程；已退出的不再去找）
function killTree(p) {
  if (!p || !p.pid) return;
  if (process.platform === "win32" && p.exitCode === null && p.signalCode === null) { try { spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} }
  try { p.kill(); } catch {}
}
// exit / 信号处理里不能 await：用主线程阻塞等待代替 setTimeout
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// 删目录，删不掉就稍等再试，返回最后删没删掉。浏览器刚被结束时，它写的文件有时会被别的程序占着十来秒，
// 这时删会报「被占用」。这里只等一小会儿：等不到的留给下次彩排开头补删（sweepStaleProfiles）。
const removeDir = (dir, wait, tries = 6) => {
  let gone = !dir;
  for (let i = 0; i < tries && dir && !gone; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    gone = !fs.existsSync(dir);
    if (!gone) wait(500);
  }
  return gone;
};

// 临时环境：数据目录 + vault 副本 + 给临时服务用的环境变量。只读真实的 vault/ 来复制知识内容，不读真实的 data/。
// 配置只写语言一项（笔记本页的语言只认服务端配置；其余项由服务启动时补默认值，见 lib/store.mjs loadConfig）——Key 不进临时目录。
export function prepareTempEnv(lang) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-rehearse-"));
  const vaultDir = path.join(dataDir, "vault");
  // 只复制知识内容；_staging/ 里是真实的待审提案（学生个人笔记），不进彩排环境（种子要写提案时服务会自己把目录建出来）
  for (const dir of ["concepts", "method", "misconceptions", "_meta"]) {
    const from = path.join(ROOT, "vault", dir);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(vaultDir, dir), { recursive: true });
  }
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ lang }));
  const env = () => { const e = { ...process.env, DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir }; for (const k of ["DYNA_LAN", "MINIMAX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DEEPSEEK_API_KEY", "DYNA_API_KEY"]) delete e[k]; return e; };
  return { dataDir, vaultDir, env };
}

export async function rehearse({ runs, lang, window: win, shots, scenario = "demo" }) {
  const isLang = scenario === "lang";
  const T = TEXT[lang];
  const edge = findEdge();
  if (!edge) throw new Error("找不到 Edge，可设置环境变量 EDGE_PATH");
  const { dataDir, env } = prepareTempEnv(lang);
  // 不论从哪条路退出（跑完、抛异常、Ctrl+C、未捕获异常）都要结束临时服务与浏览器、删掉临时目录：里面有演示种子写出来的学习数据。
  // 异步收尾给浏览器一点时间松开文件；exit / 信号处理里只能同步等待。两个版本都可以重复调用。
  const procs = [];
  let profileDir = null;
  const cleanupSync = () => { for (const p of procs) killTree(p); removeDir(profileDir, sleepSync, 3); removeDir(dataDir, sleepSync, 3); };
  const cleanup = async () => {
    for (const p of procs) killTree(p);
    await sleep(300);
    for (const d of [dataDir, profileDir]) if (!removeDir(d, sleepSync)) console.error(`临时目录没删掉（文件还被别的程序占着），可以手动删：${d}`);
  };
  const onSignal = () => { cleanupSync(); process.exit(130); };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("exit", cleanupSync);
  const results = [];
  let server, browser;
  try {
    // 演示种子只加不删；落在临时目录与 vault 副本里（mock 模式不会调用模型）
    spawnSync(process.execPath, ["scripts/seed-demo.mjs"], { cwd: ROOT, env: env(), encoding: "utf8" });
    const port = await freePort(), base = `http://127.0.0.1:${port}`;
    procs.push(server = spawn(process.execPath, ["server.mjs", "--mock"], { cwd: ROOT, env: { ...env(), PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] }));
    const debugPort = await freePort();
    // 上次没删掉的浏览器 profile（结束时文件还被别的程序占着）在这里补删
    const swept = sweepStaleProfiles(os.tmpdir(), Date.now(), PROFILE_PREFIX);
    if (swept) console.log(`顺带清掉了 ${swept} 个以前留下的浏览器临时 profile（系统临时目录里的 ${PROFILE_PREFIX}*）`);
    profileDir = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
    procs.push(browser = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`, "--window-size=" + win, "about:blank"], { stdio: "ignore" }));
    const until = async (fn, tries = 75) => { for (let i = 0; i < tries; i++) { try { if (await fn()) return true; } catch {} await sleep(200); } return false; };
    if (!(await until(async () => (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1500) })).ok))) throw new Error("mock 服务没有起来");
    let wsUrl = null;
    if (!(await until(async () => { try { wsUrl = (await (await fetch(`http://127.0.0.1:${debugPort}/json/version`, { signal: AbortSignal.timeout(1000) })).json()).webSocketDebuggerUrl; return Boolean(wsUrl); } catch { return false; } }))) throw new Error("浏览器的调试端口没有起来");
    if (shots) fs.mkdirSync(shots, { recursive: true });
    for (let n = 1; n <= runs; n++) {
      const r = { run: n };
      const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" })).json();
      const cdp = new CDP(target.webSocketDebuggerUrl);
      await cdp.ready();
      const errors = r.consoleErrors = [];
      cdp.on("Runtime.exceptionThrown", (p) => errors.push("exception: " + (p.exceptionDetails?.text || "")));
      cdp.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push("console.error: " + (p.args || []).map((a) => a.value || a.description || "").join(" ").slice(0, 200)); });
      cdp.on("Log.entryAdded", (p) => { if (p.entry?.level === "error") errors.push("log: " + String(p.entry.text || "").slice(0, 200)); });
      await cdp.send("Runtime.enable"); await cdp.send("Log.enable"); await cdp.send("Page.enable");
      const ev = async (expression) => {
        const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (res.exceptionDetails) throw new Error("页面脚本出错：" + (res.exceptionDetails.exception?.description || res.exceptionDetails.text || ""));
        return res.result?.value;
      };
      const waitFor = async (expr, timeout = 15000) => {
        const t0 = Date.now();
        for (;;) {
          try { if (await ev(expr)) return Date.now() - t0; } catch {}
          if (Date.now() - t0 > timeout) return null;
          await sleep(50);
        }
      };
      const shot = async (name) => { if (!shots) return; const s = await cdp.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(shots, `run${n}-${name}.png`), Buffer.from(s.data, "base64")); };
      // 回书架是异步的（先保存再重装导航壳）：点导航前等一下，点不动最多重试 3 次
      const navClick = async (file) => {
        await sleep(600);
        for (let tries = 1; tries <= 3; tries++) {
          const clicked = await ev(`(() => { const a = [...document.querySelectorAll('a')].find(x => { try { const p = new URL(x.href).pathname; return p.endsWith('/${file}') || p === '/${file}'; } catch { return false; } }); if (!a) return false; a.click(); return true; })()`);
          if (clicked && (await waitFor(`location.pathname.endsWith('${file}') && document.readyState === 'complete'`, 3000)) !== null) return;
          await sleep(400);
        }
      };
      const BUSY = `(() => { try { return window.dyna.busy(); } catch { return false; } })()`;
      try {
        r.scenario = scenario;
        if (isLang) {
          await languageSteps({ cdp, ev, waitFor, base, r });
        } else {
        await cdp.send("Page.navigate", { url: base + "/index.html?dev=1&autostart=1" });
        // ---- 0:00 预开成品页（彩排里现场新建来得到它；台上应提前打开）----
        await waitFor(`document.querySelectorAll('#books .book:not(.book-new)').length > 0`);
        await ev(`document.querySelector('#btnNew').click(); true`);
        await waitFor(`document.querySelector('#dlgNew') && document.querySelector('#dlgNew').open`, 6000);
        r.defaultOption = await ev(`(() => { const i = document.querySelector('#dlgNew [name=purpose]'); i.value = ${JSON.stringify(T.purpose)}; i.dispatchEvent(new Event('input', { bubbles: true })); const s = document.querySelector('#guideOffer select'); const v = s.options[s.selectedIndex].value; document.querySelector('#dlgNew .dlg-actions button[value="ok"]').click(); return v; })()`);
        const tOpen = Date.now();
        r.openNotebookMs = await waitFor(`!!window.dyna && !document.querySelector('#notebook').classList.contains('hidden')`);
        r.firstDrawMs = await waitFor(`(() => { try { const e = window.dyna.elements(); return e !== '（空白页）' && e !== '(blank page)'; } catch { return false; } })()`, 20000);
        r.openingDoneMs = await waitFor(`!${BUSY}`, 60000);
        r.pageFit = await ev(`(() => { const c = document.querySelector('#paper').getBoundingClientRect(); return { viewport: innerWidth + 'x' + innerHeight, visiblePct: Math.round(Math.min(1, (innerHeight - c.top) / c.height) * 100) }; })()`);
        await shot("1-notebook-opening");
        // ---- 0:30 核心：写猜想 → 抬笔 → 自动回应 → 接受 ----
        await ev(`window.dyna.handWrite(${JSON.stringify(T.guess)}, 700, 770, 28).then(() => 'ok')`);
        const rect = await ev(`(() => { const c = document.querySelector('#paper').getBoundingClientRect(); return { l: c.left, t: c.top, w: c.width }; })()`);
        const k = rect.w / 1200, x0 = rect.l + 90 * k, y0 = rect.t + 200 * k;
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0 });
        await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 12; i++) { await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 + i * 12, y: y0, button: "left", buttons: 1 }); await sleep(16); }
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x0 + 144, y: y0, button: "left", buttons: 0, clickCount: 1 });
        // M2 起自由纸默认不自动回应：抬笔后点「写好了」才开始这一回合（与 docs/演示脚本.md 的「写好了」一致）。
        await ev(`(() => { const b = document.querySelector('#btnDone'); if (b && !b.disabled) b.click(); return true; })()`);
        r.liftToRequestMs = await waitFor(BUSY, 6000);
        r.replyDoneMs = r.liftToRequestMs === null ? null : await waitFor(`!${BUSY}`, 30000);
        r.ghostAfterReply = await ev(`!document.querySelector('#ghostBar').classList.contains('hidden')`);
        await shot("2-notebook-reply");
        if (r.ghostAfterReply) await ev(`document.querySelector('#btnAccept').click(); true`);
        // ---- 1:20 证据：回书架 → 地图（先点诊断）→ 今日复习 → 提交 → 最近证据 → 点开节点 ----
        await ev(`document.querySelector('#btnBack').click(); true`);
        await waitFor(`document.querySelector('#notebook').classList.contains('hidden')`, 8000);
        const tMap = Date.now();
        await navClick("map.html");
        r.mapReadyMs = (await waitFor(`document.querySelectorAll('#recentEvidence li').length > 0 && document.querySelectorAll('#reviewQueue .review-item').length > 0`)) === null ? null : Date.now() - tMap;
        await ev(`document.querySelector('#btnDiagnose').click(); true`);
        await ev(`document.querySelector('#reviewQueue .review-item button').click(); true`);
        await waitFor(`document.querySelector('#reviewDialog') && document.querySelector('#reviewDialog').open`, 6000);
        await ev(`(() => { const ta = document.querySelector('#reviewResponse'); ta.value = ${JSON.stringify(T.explain)}; ta.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#reviewForm input[name=selfRating][value="explain"]').click(); return true; })()`);
        await sleep(300);
        r.queueBefore = await ev(`document.querySelectorAll('#reviewQueue .review-item').length`);
        const tSubmit = Date.now();
        await ev(`document.querySelector('#reviewSubmit').click(); true`);
        r.submitToListMs = await waitFor(`(() => { const d = document.querySelector('#reviewDialog'); return d && !d.open && (document.querySelector('#recentEvidence li')?.textContent || '').includes(${JSON.stringify(T.explainKey)}); })()`);
        r.recentTopIsNew = await ev(`(document.querySelector('#recentEvidence li')?.textContent || '').includes(${JSON.stringify(T.explainKey)})`);
        await sleep(800);   // 电脑 / 平板布局：页面会把最新一条证据平滑滚到眼前，等它停稳
        r.recentTopInView = await ev(`(() => { const b = document.querySelector('#recentEvidence li')?.getBoundingClientRect(); return Boolean(b) && b.top >= 0 && b.bottom <= innerHeight; })()`);
        r.toast = await ev(`[...document.querySelectorAll('.toast, [role=status]')].map(x => (x.textContent || '').trim()).filter(Boolean).slice(-1)[0] || null`);
        r.queueAfter = await ev(`document.querySelectorAll('#reviewQueue .review-item').length`);
        if (shots) { await ev(`document.querySelector('.recent-panel').scrollIntoView({ block: 'end' }); true`); await sleep(300); await shot("3-map-after-submit"); }
        const tDrawer = Date.now();
        await ev(`document.querySelector('#recentEvidence li button').click(); true`);
        r.drawerReadyMs = await waitFor(`(() => { const d = document.querySelector('#nodeDrawer'); return d && !d.classList.contains('hidden') && (document.querySelector('#drawerContent').textContent.match(/还需|still needed|more spaced review/i) || []).length > 0; })()`, 8000) === null ? null : Date.now() - tDrawer;
        r.drawerSaysStillNeeded = await ev(`/还需 1 次|more spaced review or a teacher/i.test(document.querySelector('#drawerContent').textContent)`);
        await ev(`document.body.click(); true`);
        r.diagReadyMs = await waitFor(`(() => { const p = document.querySelector('#diagPanel'); return p && !p.classList.contains('hidden') && /它刚才做了什么|What it just did|加入任务|Add to my task list/.test(p.textContent); })()`, 60000);
        r.diagHasSteps = await ev(`/它刚才做了什么|What it just did/.test(document.querySelector('#diagPanel').textContent)`);
        await shot("4-map-diagnose");
        // ---- 4–5 教师：载入本机学习包（演示）----
        await navClick("teacher.html");
        await waitFor(`!!document.querySelector('#btnLoadLocal')`);
        await ev(`document.querySelector('#btnLoadLocal').click(); true`);
        r.teacherLoadedMs = await waitFor(`[...document.querySelectorAll('.toast, [role=status]')].some(x => ${lang === "en" ? "/Loaded this computer/.test(x.textContent)" : "/已载入本机学习包/.test(x.textContent)"})`, 20000);
        await shot("5-teacher");
        r.totalMs = Date.now() - tOpen;
        }
      } catch (e) { r.error = String(e.message).slice(0, 300); }
      // 语言验证：每一步「实际 = 期望」且无报错才算过；彩排：见 judge
      r.ok = isLang
        ? !r.error && (r.steps || []).length > 0 && r.steps.every((s) => s.ok) && errors.length === 0
        : judge(r);
      results.push(r);
      cdp.close();
      try { await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`); } catch {}
      if (isLang) {
        const bad = (r.steps || []).filter((s) => !s.ok).map((s) => `${s.name}（实际 ${JSON.stringify(s.got)}，期望 ${JSON.stringify(s.want)}）`);
        console.log(`语言切换验证：${r.ok ? "通过" : "未通过"}（${(r.steps || []).filter((s) => s.ok).length}/${(r.steps || []).length} 步${r.error ? "，" + r.error : ""}${bad.length ? "，" + bad.join("；") : ""}）`);
      } else {
        console.log(`${lang} 第 ${n}/${runs} 遍：${r.ok ? "通过" : "未通过"}（首笔 ${r.firstDrawMs ?? "—"}ms，抬笔→回应 ${r.liftToRequestMs ?? "—"}ms，回应完成 ${r.replyDoneMs ?? "—"}ms，提交→最近证据 ${r.submitToListMs ?? "—"}ms${r.error ? "，" + r.error : ""}）`);
      }
    }
  } finally {
    await cleanup();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.off("exit", cleanupSync);
  }
  return { at: new Date().toISOString(), fingerprint: reportFingerprint(ROOT), tool: "scripts/demo-rehearse.mjs", mode: "mock + 演示种子", window: win, lang, scenario, script: scenario === "lang" ? "语言切换全站一致（17 步）" : "docs/演示脚本.md v2.1", runs: results, allPass: results.every((r) => r.ok) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (e) { console.error(e.message); process.exit(1); }
  if (args.help) { console.log(USAGE); process.exit(0); }
  if (args.check) {
    // 演示前自检：不启浏览器、不启服务，只对给定地址逐项核对
    const report = { at: new Date().toISOString(), fingerprint: reportFingerprint(ROOT), tool: "scripts/demo-rehearse.mjs", kind: "演示前自检", instances: [] };
    for (const one of await Promise.all(args.check.map((b) => checkReadiness(b)))) {
      report.instances.push(one);
      console.log(`${one.ok ? "✓" : "✗"} ${one.base} 自检${one.ok ? "通过" : "未通过"}`);
      for (const row of one.rows) console.log(`  ${row.ok ? "✓" : "✗"} ${row.name}${row.detail ? "：" + row.detail : ""}`);
    }
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(report, null, 2) + "\n", "utf8");
    const all = report.instances.every((x) => x.ok);
    console.log(`自检${all ? "全过" : "有未过"}：${report.instances.filter((x) => x.ok).length}/${report.instances.length}。报告：${args.out}`);
    process.exitCode = all ? 0 : 2;   // 自检只发过请求：让进程自然退出（刚连过的网络句柄还在收尾，Windows 上立刻 process.exit() 会触发断言）
  } else {
    try {
      const report = await rehearse(args);
      fs.mkdirSync(path.dirname(args.out), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(report, null, 2) + "\n", "utf8");
      console.log(`${report.allPass ? "全过" : "有未通过"}：${report.runs.filter((r) => r.ok).length}/${report.runs.length}，console 错误 ${report.runs.reduce((n, r) => n + r.consoleErrors.length, 0)} 个。报告：${args.out}`);
      process.exit(report.allPass ? 0 : 2);   // 彩排起过服务与浏览器：收尾后直接退出，不让残留句柄拖住
    } catch (e) { console.error("彩排流程失败：" + e.message); process.exit(1); }
  }
}
