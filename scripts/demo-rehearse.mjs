#!/usr/bin/env node
// 演示机制彩排（可复跑）：起一个「临时数据目录 + vault 副本 + 演示种子 + mock」的服务，用无头 Edge 按
// docs/演示脚本.md 的时间轴走 N 遍：新建笔记本 → 开场 → 写猜想 → 抬笔自动回应 → 接受建议 → 回书架 →
// 地图（先点诊断）→ 今日复习写下解释 + 自评 → 提交 → 最近证据第一条 → 点开节点 → 诊断卡 → 教师页载入。
// 不读写真实的 data/ 与 vault/（种子会写提案，必须用副本），不调用任何模型；临时目录用完即删。
// 用法：
//   node scripts/demo-rehearse.mjs [--runs 3] [--lang zh|en] [--window 1440,900] [--out reports/demo-rehearsal.json] [--shots <目录>]
// --shots 额外把每步截图存到指定目录（排查用）。退出码：0 全过，2 有没走通的步骤或 console 错误，1 流程本身失败。
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "用法：node scripts/demo-rehearse.mjs [--runs 3] [--lang zh|en] [--window 1440,900] [--out reports/demo-rehearsal.json] [--shots <目录>]";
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
  const o = { runs: 3, lang: "zh", window: "1440,900", out: path.join(ROOT, "reports", "demo-rehearsal.json"), shots: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--runs") o.runs = Number(argv[++i]);
    else if (a === "--lang") o.lang = argv[++i];
    else if (a === "--window") o.window = argv[++i];
    else if (a === "--out") o.out = path.resolve(ROOT, argv[++i]);
    else if (a === "--shots") o.shots = path.resolve(ROOT, argv[++i]);
    else throw new Error("不认识的参数：" + a + "\n" + USAGE);
  }
  if (!Number.isInteger(o.runs) || o.runs < 1 || o.runs > 10) throw new Error("--runs 要是 1–10 的整数\n" + USAGE);
  if (!TEXT[o.lang]) throw new Error("--lang 只能是 zh 或 en\n" + USAGE);
  if (!/^\d{3,5},\d{3,5}$/.test(o.window)) throw new Error("--window 形如 1440,900\n" + USAGE);
  return o;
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

export async function rehearse({ runs, lang, window: win, shots }) {
  const T = TEXT[lang];
  const edge = findEdge();
  if (!edge) throw new Error("找不到 Edge，可设置环境变量 EDGE_PATH");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-rehearse-"));
  const vaultDir = path.join(dataDir, "vault");
  fs.cpSync(path.join(ROOT, "vault"), vaultDir, { recursive: true });
  const env = () => { const e = { ...process.env, DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir }; for (const k of ["DYNA_LAN", "MINIMAX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DEEPSEEK_API_KEY", "DYNA_API_KEY"]) delete e[k]; return e; };
  // 演示种子只加不删；配置用副本（mock 模式不会调用模型）。笔记本页的语言只认服务端配置，所以英文彩排要把副本的 lang 设为 en
  const seeded = spawnSync(process.execPath, ["scripts/seed-demo.mjs"], { cwd: ROOT, env: env(), encoding: "utf8" });
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "config.json"), "utf8"));
  cfg.lang = lang;
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify(cfg));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["server.mjs", "--mock"], { cwd: ROOT, env: { ...env(), PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  const debugPort = await freePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-rehearse-edge-"));
  const browser = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`, "--window-size=" + win, "about:blank"], { stdio: "ignore" });
  const cleanup = async () => {
    for (const p of [browser, server]) { try { p.kill(); } catch {} }
    if (process.platform === "win32") for (const p of [browser]) { try { spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} }
    await sleep(300);
    for (const d of [dataDir, profileDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  };
  process.on("exit", () => { try { browser.kill(); server.kill(); } catch {} });
  const results = [];
  try {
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
        await cdp.send("Page.navigate", { url: base + "/index.html?dev=1" });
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
      } catch (e) { r.error = String(e.message).slice(0, 300); }
      r.ok = judge(r);
      results.push(r);
      cdp.close();
      try { await fetch(`http://127.0.0.1:${debugPort}/json/close/${target.id}`); } catch {}
      console.log(`${lang} 第 ${n}/${runs} 遍：${r.ok ? "通过" : "未通过"}（首笔 ${r.firstDrawMs ?? "—"}ms，抬笔→回应 ${r.liftToRequestMs ?? "—"}ms，回应完成 ${r.replyDoneMs ?? "—"}ms，提交→最近证据 ${r.submitToListMs ?? "—"}ms${r.error ? "，" + r.error : ""}）`);
    }
  } finally {
    await cleanup();
  }
  return { at: new Date().toISOString(), tool: "scripts/demo-rehearse.mjs", mode: "mock + 演示种子", window: win, lang, script: "docs/演示脚本.md v2.1", runs: results, allPass: results.every((r) => r.ok) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (e) { console.error(e.message); process.exit(1); }
  if (args.help) { console.log(USAGE); process.exit(0); }
  if (!fs.existsSync(path.join(ROOT, "data", "config.json"))) { console.error("找不到 data/config.json：彩排要借用它的配置副本（mock 模式不会调用模型）。先启动一次 Dynabook 再试。"); process.exit(1); }
  try {
    const report = await rehearse(args);
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(report, null, 2) + "\n", "utf8");
    console.log(`${report.allPass ? "全过" : "有未通过"}：${report.runs.filter((r) => r.ok).length}/${report.runs.length}，console 错误 ${report.runs.reduce((n, r) => n + r.consoleErrors.length, 0)} 个。报告：${args.out}`);
    process.exit(report.allPass ? 0 : 2);
  } catch (e) { console.error("彩排流程失败：" + e.message); process.exit(1); }
}
