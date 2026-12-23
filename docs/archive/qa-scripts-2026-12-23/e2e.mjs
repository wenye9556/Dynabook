// D·PWA 端到端验证（一次性脚本，不入构建）：无头 Edge + CDP，写法照 scripts/qa-shots.mjs。
// 用法：node docs/archive/qa-scripts-2026-12-23/e2e.mjs --base http://127.0.0.1:52364 --server-pid 20916 --out tmp/qa-d
// 流程：A 预埋一个旧缓存 → B 在线打开（SW 注册 / 预缓存 / 接管 / 清旧缓存 / 可安装性）→ C 安装按钮三宽度截图与量测
//      → D CDP 断网后导航 → E 恢复网络但把服务停掉再导航（「服务没启动」才是 localhost 下的真实离线）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const BASE = argOf("--base", "").replace(/\/$/, "");
const OUT = path.resolve(argOf("--out", "tmp/qa-d"));
const SERVER_PID = Number(argOf("--server-pid", "0"));
if (!BASE) { console.error("需要 --base"); process.exit(1); }
const CDP_PORT = 9900 + Math.floor(Math.random() * 90);
const EDGE = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
fs.mkdirSync(OUT, { recursive: true });
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-e2e-"));
const edge = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "--no-default-browser-check",
  "--disable-gpu", "--hide-scrollbars", "--disable-extensions", "--disable-background-networking", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { base: BASE, phases: {}, shots: [] };

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.seq = 1; this.pending = new Map(); this.handlers = []; }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve; this.ws.onerror = () => reject(new Error("CDP 连接失败"));
      this.ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
        else if (m.method) for (const fn of this.handlers) fn(m.method, m.params || {}, m.sessionId);
      };
    });
  }
  on(fn) { this.handlers.push(fn); }
  send(method, params = {}, sessionId) {
    const id = this.seq++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
  }
  close() { try { this.ws.close(); } catch {} }
}

let cdp;
// 页面里求值（awaitPromise：返回 promise 时等它）
const evalJs = async (expression) => {
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error("页面求值异常：" + (exceptionDetails.exception?.description || exceptionDetails.text));
  return result.value;
};
const viewport = (w, h) => cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
const shot = async (name) => {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  const file = path.join(OUT, name + ".png");
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  report.shots.push(path.relative(process.cwd(), file).replace(/\\/g, "/"));
  return file;
};
// 当前阶段的 console / 异常 / 日志错误
let errors = [];
const note = (where) => { errors.push(where); };
// 合成的 beforeinstallprompt（真实浏览器只在满足可安装条件时派发；无头模式下由我们派发同一个形状的事件）
const BIPP = `(() => { window.__prompted = 0; const e = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt() { window.__prompted++; }, userChoice: Promise.resolve({ outcome: "accepted", platform: "web" }) }); window.dispatchEvent(e); return e.defaultPrevented; })()`;
const METRICS = `(() => {
  const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), display: getComputedStyle(el).display }; };
  const rs = getComputedStyle(document.documentElement);
  return { slotBtn: r(".shell-install.is-slot .shell-install-btn"), slotX: r(".shell-install.is-slot .shell-install-x"), slotBox: r(".shell-install.is-slot"),
    strip: r(".shell-install.is-strip"), stripBtn: r(".shell-install.is-strip .shell-install-btn"), stripX: r(".shell-install.is-strip .shell-install-x"),
    demo: r(".shell-demo"), shell: r(".shell"), nav: r(".shell-nav"), bodyPadBottom: getComputedStyle(document.body).paddingBottom,
    installH: rs.getPropertyValue("--shell-install-h").trim(), demoH: rs.getPropertyValue("--shell-demo-h").trim(), tabH: rs.getPropertyValue("--shell-tab-h").trim(),
    slotTxt: document.querySelector(".shell-install.is-slot .shell-install-txt")?.textContent ?? null, slotTxtShort: document.querySelector(".shell-install.is-slot .shell-install-txt-s")?.textContent ?? null,
    installCount: document.querySelectorAll(".shell-install").length };
})()`;
const SKELETON = `(() => ({
  path: location.pathname + location.search, title: document.title,
  shell: !!document.querySelector(".shell"), shellItems: document.querySelectorAll(".shell-item").length, shelf: !!document.querySelector("#shelf"),
  books: document.querySelectorAll("#books .book").length, bodyText: document.body.innerText.replace(/\\s+/g, " ").slice(0, 160),
  res: performance.getEntriesByType("resource").map((e) => ({ name: new URL(e.name).pathname, transfer: e.transferSize, status: e.responseStatus })),
  nav: (() => { const n = performance.getEntriesByType("navigation")[0]; return n ? { transfer: n.transferSize, status: n.responseStatus, type: n.type } : null; })(),
}))()`;

try {
  let up = false;
  for (let i = 0; i < 75 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok; } catch {} if (!up) await sleep(200); }
  if (!up) throw new Error("Edge CDP 未就绪");
  const version = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
  report.browser = version.Browser;
  const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: "PUT" })).json();
  cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.ready();
  cdp.on((method, p, sid) => {
    if (!sid && method === "Runtime.exceptionThrown") errors.push("exception: " + (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "").slice(0, 200));
    if (!sid && method === "Runtime.consoleAPICalled" && p.type === "error") errors.push("console.error: " + (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 200));
    if (!sid && method === "Log.entryAdded" && p.entry?.level === "error") errors.push("log: " + String(p.entry.text).slice(0, 200));
    if (sid && sid === report.__swSession && method === "Runtime.exceptionThrown") report.swErrors.push("sw exception: " + (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "").slice(0, 200));
    if (sid && sid === report.__swSession && method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(p.type)) report.swErrors.push("sw console." + p.type + ": " + (p.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 200));
  });
  await cdp.send("Page.enable"); await cdp.send("Runtime.enable"); await cdp.send("Log.enable"); await cdp.send("Network.enable");
  await viewport(1440, 900);

  // ── A. 预埋一个旧版缓存（dynabook-v0），等 SW 激活后应被清掉 ──
  await cdp.send("Page.navigate", { url: BASE + "/icon.svg" });
  await sleep(900);
  const seeded = await evalJs(`caches.open("dynabook-v0").then((c) => c.put("/stale-entry", new Response("old"))).then(() => caches.keys())`);
  report.phases.A = { seededCaches: seeded };

  // ── B. 在线打开书架：SW 注册 → 预缓存 → skipWaiting + claim ──
  errors = []; report.swErrors = [];
  await cdp.send("Page.navigate", { url: BASE + "/index.html" });
  const sw = await evalJs(`(async () => {
    const t = new Promise((_, rej) => setTimeout(() => rej(new Error("navigator.serviceWorker.ready 15s 未就绪")), 15000));
    const reg = await Promise.race([navigator.serviceWorker.ready, t]);
    await new Promise((r) => { if (navigator.serviceWorker.controller) r(); else navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }); });
    const keys = await caches.keys();
    const entries = keys.includes("dynabook-v1") ? await (await caches.open("dynabook-v1")).keys() : [];
    return { scope: reg.scope, activeState: reg.active?.state, scriptURL: reg.active?.scriptURL, controller: navigator.serviceWorker.controller?.scriptURL ?? null,
      cacheKeys: keys, entryCount: entries.length, entries: entries.map((r) => new URL(r.url).pathname),
      forbidden: entries.map((r) => new URL(r.url).pathname).filter((p) => /^\\/(api|videos)\\//.test(p)),
      secure: window.isSecureContext, protocol: location.protocol, host: location.hostname };
  })()`);
  // 贴到 SW 目标上，收集 SW 自己的异常与 console
  const targets = await cdp.send("Target.getTargets");
  const swTarget = (targets.targetInfos || []).find((t) => t.type === "service_worker");
  if (swTarget) {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: swTarget.targetId, flatten: true });
    report.__swSession = sessionId;
    await cdp.send("Runtime.enable", {}, sessionId);
  }
  report.phases.B = { ...sw, swTarget: swTarget ? swTarget.url : null, pageErrors: [...new Set(errors)] };
  await sleep(600);

  // 可安装性（Edge 自己的判定）
  try {
    const [inst, mani] = await Promise.all([cdp.send("Page.getInstallabilityErrors"), cdp.send("Page.getAppManifest")]);
    report.phases.B.installabilityErrors = (inst.installabilityErrors || []).map((e) => e.errorId + (e.errorArguments?.length ? " " + e.errorArguments.map((a) => a.value).join(" ") : ""));
    report.phases.B.manifest = { url: mani.url, errors: mani.errors, parsed: mani.parsed ? { name: mani.parsed.name, display: mani.parsed.display, icons: mani.parsed.icons?.map((i) => i.src + " (" + i.purpose + ", " + i.sizes + ")") } : null, data: mani.data ? mani.data.slice(0, 160) : null };
  } catch (e) { report.phases.B.installabilityErrors = ["CDP: " + e.message]; }

  // ── C. 安装引导三宽度：合成 beforeinstallprompt → 截图 + 量测 → 点主按钮 / 点 ✕ ──
  report.phases.C = {};
  for (const [name, w, h, page] of [["desktop-1440", 1440, 900, "index.html"], ["tablet-1024", 1024, 1366, "map.html"], ["mobile-390", 390, 844, "map.html"]]) {
    await viewport(w, h);
    await cdp.send("Page.navigate", { url: BASE + "/" + page });
    await sleep(1800);
    const before = await evalJs(METRICS);
    const prevented = await evalJs(BIPP);
    await sleep(400);
    const after = await evalJs(METRICS);
    await shot(`install-${name}`);
    // 点主按钮：合成事件的 prompt() 被调用一次，入口撤掉
    const prompted = await evalJs(`(() => { const b = document.querySelector(".shell-install.is-slot .shell-install-btn") || document.querySelector(".shell-install.is-strip .shell-install-btn"); b.click(); return new Promise((r) => setTimeout(() => r(window.__prompted), 300)); })()`);
    const gone = await evalJs(`({ count: document.querySelectorAll(".shell-install").length, attr: document.documentElement.getAttribute("data-shell-install"), pad: getComputedStyle(document.body).paddingBottom, dismissed: localStorage.getItem("dyna.installDismissed") })`);
    report.phases.C[name] = { beforeInstallCount: before.installCount, defaultPrevented: prevented, after, prompted, gone };
  }
  // 「以后再说」：记到 localStorage，之后事件再来也不出（手机宽度验证细带消失）
  {
    await viewport(390, 844);
    await cdp.send("Page.navigate", { url: BASE + "/help.html" });
    await sleep(1500);
    await evalJs(`localStorage.removeItem("dyna.installDismissed")`);
    await cdp.send("Page.navigate", { url: BASE + "/map.html" });
    await sleep(1500);
    await evalJs(BIPP); await sleep(300);
    const dismissed = await evalJs(`(() => { document.querySelector(".shell-install.is-strip .shell-install-x").click(); return new Promise((r) => setTimeout(() => r({ count: document.querySelectorAll(".shell-install").length, attr: document.documentElement.getAttribute("data-shell-install"), pad: getComputedStyle(document.body).paddingBottom, flag: localStorage.getItem("dyna.installDismissed"), demo: !!document.querySelector(".shell-demo") }), 300)); })()`);
    await evalJs(BIPP); await sleep(300);
    const again = await evalJs(`({ count: document.querySelectorAll(".shell-install").length, attr: document.documentElement.getAttribute("data-shell-install") })`);
    await shot("install-mobile-390-dismissed");
    report.phases.C.dismiss = { afterX: dismissed, eventAgain: again };
    // help 页：事件可用 → 「装到桌面」一节里出一枚（不受「以后再说」影响）
    await viewport(1440, 900);
    await cdp.send("Page.navigate", { url: BASE + "/help.html" });
    await sleep(1500);
    const helpBefore = await evalJs(`({ slotHidden: document.querySelector("[data-shell-install-slot]").hasAttribute("hidden"), shellCount: document.querySelectorAll(".shell .shell-install").length, section: !!document.querySelector("#install") })`);
    await evalJs(BIPP); await sleep(400);
    const helpAfter = await evalJs(`(() => { const s = document.querySelector("[data-shell-install-slot]"); const b = s.querySelector(".shell-install-btn"); const r = b.getBoundingClientRect(); document.querySelector("#install").scrollIntoView(); return { slotHidden: s.hasAttribute("hidden"), btn: { w: Math.round(r.width), h: Math.round(r.height) }, text: b.textContent, shellCount: document.querySelectorAll(".shell .shell-install").length, cards: document.querySelectorAll("#install .card").length }; })()`);
    await sleep(500);
    await shot("install-help-1440");
    await viewport(390, 844);
    await sleep(600);
    const mobileHelp = await evalJs(`(() => { document.querySelector("#install").scrollIntoView(); return new Promise((r) => setTimeout(() => { const s = document.querySelector("[data-shell-install-slot]"); const b = s.querySelector(".shell-install-btn").getBoundingClientRect(); r({ slotHidden: s.hasAttribute("hidden"), btn: { y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }, inView: b.y > 0 && b.bottom < innerHeight }); }, 400)); })()`);
    await shot("install-help-390");
    report.phases.C.help = { before: helpBefore, after: helpAfter, mobile: mobileHelp };
  }
  // 细带的可点区域：视觉高 28px（按钮 27px），向上延伸 17px 凑够 44px——用 elementFromPoint 验证伸出去的那一段确实落在安装按钮上
  {
    await viewport(390, 844);
    await cdp.send("Page.navigate", { url: BASE + "/map.html" });
    await sleep(1500);
    await evalJs(`localStorage.removeItem("dyna.installDismissed")`);
    await cdp.send("Page.navigate", { url: BASE + "/map.html" });
    await sleep(1500);
    const m = await evalJs(METRICS);
    const strip = m.strip || (await evalJs(BIPP), await sleep(300), (await evalJs(METRICS)).strip);
    if (strip) {
      const hit = await evalJs(`(() => { const y0 = ${strip.y}; const at = (y) => { const el = document.elementFromPoint(30, y); return el ? el.className + " <" + el.tagName.toLowerCase() + ">" : null; }; return { btnTop: ${strip.y}, above16: at(y0 - 16), above17: at(y0 - 17), atTop: at(y0 + 1), bottom: at(y0 + 26), below: at(y0 + 28) }; })()`);
      report.phases.C.stripHitArea = { strip, ...hit };
    } else report.phases.C.stripHitArea = "细带没有出现";
  }
  // 英文界面：按钮文案跟随 <html lang>
  {
    await viewport(1440, 900);
    await cdp.send("Page.navigate", { url: BASE + "/map.html?lang=en" });
    await sleep(1800);
    const en = await evalJs(`(() => { if (!document.querySelector(".shell-install.is-slot")) { ${BIPP} } return new Promise((r) => setTimeout(() => r({ lang: document.documentElement.lang, txt: document.querySelector(".shell-install.is-slot .shell-install-txt")?.textContent ?? null, x: document.querySelector(".shell-install.is-slot .shell-install-x")?.getAttribute("aria-label") ?? null, btn: (() => { const b = document.querySelector(".shell-install.is-slot .shell-install-btn").getBoundingClientRect(); return Math.round(b.width) + "x" + Math.round(b.height); })() }), 400)); })()`);
    await shot("install-desktop-1440-en");
    report.phases.C.english = en;
  }
  // 在线走了一圈之后的缓存：预缓存 35 条 + 运行时顺手存下的子资源；仍不该有任何 /api/ 或 /videos/
  report.phases.C.cacheAfterOnline = await evalJs(`caches.open("dynabook-v1").then(async (c) => { const ks = (await c.keys()).map((r) => new URL(r.url).pathname); return { count: ks.length, runtime: ks.filter((k) => !/^\\/(index|lab|map|teacher|report|help)\\.html$|^\\/(style|tokens|shell|lab|map|p0|teacher|report|help)\\.css$|^\\/(shell|app|i18n|lab|map|p0-ui|i18n-p0|teacher|report|help|cannon|orbit|graph-view|guide-data|guide-en|p0-validate|roam|timeline-view)\\.js$|^\\/(icon\\.svg|manifest\\.webmanifest)$/.test(k)), forbidden: ks.filter((k) => /^\\/(api|videos)\\//.test(k)) }; })`);
  report.phases.C.pageErrors = [...new Set(errors)];
  errors = [];

  // ── D. CDP 断网：先确认 SW 里的 fetch 真的不通，再导航 ──
  const swFetch = async () => {
    if (!report.__swSession) return "no-sw-session";
    const { result } = await cdp.send("Runtime.evaluate", { expression: `fetch("/index.html").then((r) => "ok " + r.status, (e) => "fail " + e.message)`, awaitPromise: true, returnByValue: true }, report.__swSession);
    return result.value;
  };
  await viewport(1440, 900);
  const onlineProbe = await swFetch();
  const NET_OFF = { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, NET_ON = { ...NET_OFF, offline: false };
  // 注意：只对页面会话设离线是不够的——SW 是另一个目标，它自己的 fetch 照样通。必须对 SW 会话一并设置。
  await cdp.send("Network.emulateNetworkConditions", NET_OFF);
  const pageOnlyProbe = await swFetch();   // 只设页面会话时 SW 是否还能联网（记录下来作为证据）
  if (report.__swSession) { await cdp.send("Network.enable", {}, report.__swSession); await cdp.send("Network.emulateNetworkConditions", NET_OFF, report.__swSession); }
  await sleep(300);
  const offlineProbe = await swFetch();
  const D = { swFetchOnline: onlineProbe, swFetchWithPageSessionOfflineOnly: pageOnlyProbe, swFetchOffline: offlineProbe, pages: {} };
  for (const [name, page] of [["map", "map.html"], ["index", "index.html"], ["help", "help.html"]]) {
    await cdp.send("Page.navigate", { url: BASE + "/" + page });
    await sleep(2200);
    const sk = await evalJs(SKELETON);
    const fromNet = sk.res.filter((r) => r.transfer > 0).length;
    D.pages[name] = { path: sk.path, shell: sk.shell, shellItems: sk.shellItems, shelf: sk.shelf, books: sk.books, resources: sk.res.length, fromNetwork: fromNet, nav: sk.nav, bodyText: sk.bodyText };
    await shot(`offline-${name}-1440`);
  }
  await viewport(390, 844);
  await cdp.send("Page.navigate", { url: BASE + "/index.html" });
  await sleep(2000);
  await shot("offline-index-390");
  D.pageErrors = [...new Set(errors)];
  errors = [];
  report.phases.D = D;

  // ── E. 恢复网络，但把服务停掉：localhost 下「离线」=「服务没启动」 ──
  await cdp.send("Network.emulateNetworkConditions", NET_ON);
  if (report.__swSession) await cdp.send("Network.emulateNetworkConditions", NET_ON, report.__swSession);
  if (SERVER_PID) {
    spawnSync("taskkill", ["/PID", String(SERVER_PID), "/T", "/F"], { stdio: "ignore" });
    await sleep(800);
    let down = false;
    for (let i = 0; i < 10 && !down; i++) { try { await fetch(BASE + "/api/config", { signal: AbortSignal.timeout(800) }); } catch { down = true; } if (!down) await sleep(300); }
    report.phases.E = { serverDown: down, swFetch: await swFetch(), pages: {} };
  }
  for (const [name, page] of [["map", "map.html"], ["index", "index.html"]]) {
    await viewport(1440, 900);
    await cdp.send("Page.navigate", { url: BASE + "/" + page });
    await sleep(2200);
    const sk = await evalJs(SKELETON);
    report.phases.E.pages[name] = { path: sk.path, shell: sk.shell, shellItems: sk.shellItems, shelf: sk.shelf, books: sk.books, resources: sk.res.length, fromNetwork: sk.res.filter((r) => r.transfer > 0).length, nav: sk.nav, bodyText: sk.bodyText };
    await shot(`server-down-${name}-1440`);
  }
  report.phases.E.pageErrors = [...new Set(errors)];
  errors = [];
  cdp.close();
} catch (e) {
  report.fatal = e.stack || String(e);
} finally {
  try { edge.kill(); } catch {}
  await sleep(300);
  try { spawnSync("taskkill", ["/PID", String(edge.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
delete report.__swSession;
fs.writeFileSync(path.join(OUT, "e2e-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(JSON.stringify(report, null, 1));
process.exit(report.fatal ? 1 : 0);
