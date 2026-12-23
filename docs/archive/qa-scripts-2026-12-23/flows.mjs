// 临时验收脚本：无头 Edge + CDP 走一遍演示路径并截图（参考 scripts/qa-shots.mjs 的写法）。
// 用法：node docs/archive/qa-scripts-2026-12-23/flows.mjs <base> <outDir> [only=步骤前缀]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const BASE = process.argv[2].replace(/\/$/, ""), OUT = process.argv[3] || "tmp/qa-c/flows", ONLY = process.argv[4] || "";
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CDP_PORT = 9400 + Math.floor(Math.random() * 500);
const edgeExe = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-c-flow-"));
const edge = spawn(edgeExe, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", "--disable-extensions", "--disable-background-networking", "about:blank"], { stdio: "ignore" });
for (let i = 0; i < 75; i++) { try { if ((await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok) break; } catch {} await sleep(200); }
const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 1; const pending = new Map(); let errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  else if (m.method === "Runtime.exceptionThrown") errors.push("exception: " + (m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text || "").slice(0, 300));
  else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push("console.error: " + (m.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
  else if (m.method === "Log.entryAdded" && m.params.entry?.level === "error") errors.push("log: " + m.params.entry.text.slice(0, 300));
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = seq++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + " <= " + expression.slice(0, 120));
  return r.result.value;
};
const size = (w, h) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
const waitFor = async (expr, ms = 15000) => {
  const t0 = Date.now();
  for (;;) {
    try { if (await js(expr)) return true; } catch {}
    if (Date.now() - t0 > ms) throw new Error("timeout waiting: " + expr);
    await sleep(150);
  }
};
const report = [];
const nav = async (url, w = 1440, h = 900) => { await size(w, h); errors = []; await send("Page.navigate", { url: BASE + "/" + url }); await waitFor("document.readyState === 'complete'"); await sleep(500); };
const shot = async (name) => {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  const file = path.join(OUT, name + ".png");
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  report.push({ file, errors: [...new Set(errors)] });
  console.log(`${errors.length ? "ERR" : " ok"} ${file}${errors.length ? "  ← " + [...new Set(errors)].join(" | ") : ""}`);
};
const step = async (name, fn) => { if (ONLY && !name.startsWith(ONLY)) return; try { await fn(); } catch (e) { console.log(`FAIL ${name}: ${e.message}`); report.push({ file: name, errors: ["STEP FAIL: " + e.message] }); } };
const click = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error("no element " + ${JSON.stringify(sel)}); el.click(); return true; })()`);
const api = (method, p, body) => js(`fetch(${JSON.stringify(p)}, { method: ${JSON.stringify(method)}, headers: { "Content-Type": "application/json" }, body: ${body === undefined ? "undefined" : JSON.stringify(JSON.stringify(body))} }).then(r => r.json())`);
const openNotebook = async (prefix, w = 1440, h = 900) => {
  await nav("index.html?dev=1", w, h);
  await waitFor("document.querySelectorAll('#books .book').length > 2");
  await js(`(() => { const b = [...document.querySelectorAll('#books .book')].find(b => b.querySelector('h4')?.textContent.startsWith(${JSON.stringify(prefix)})); if (!b) throw new Error('book not found'); b.click(); return true; })()`);
  await waitFor("window.dyna && !dyna.busy() && !document.querySelector('#notebook').classList.contains('hidden')", 30000);
  await sleep(1200);
};
const newNotebook = async (purpose, guide) => {
  await nav("index.html?dev=1");
  await click("#btnNew");
  await waitFor("document.getElementById('dlgNew').open");
  return js(`(() => { const i = document.querySelector('#dlgNew [name=purpose]'); i.value = ${JSON.stringify(purpose)}; i.dispatchEvent(new Event('input', { bubbles: true })); const s = document.querySelector('#dlgNew [name=guide]'); const k = { agent: 0, yes: 1, no: 2 }[${JSON.stringify(guide)}]; if (!s.options[k].hidden) s.options[k].selected = true; document.querySelector('#dlgNew [value=ok]').click(); return s.value; })()`);
};
const idle = async (ms = 30000) => { await waitFor("window.dyna && !dyna.busy()", ms); await sleep(900); };
const tagVisible = "(() => { const t = document.getElementById('demoTag'); return !t.classList.contains('hidden') && getComputedStyle(t).display !== 'none' && t.getBoundingClientRect().width > 0; })()";

try {
  await step("ob", async () => {
    await nav("index.html");
    await waitFor("document.getElementById('dlgOnboard').open");
    await sleep(500); await shot("flow-onboard1-1440");
    await click("#obNext"); await sleep(350); await shot("flow-onboard2-1440");
    await click("#obAlt"); await sleep(350); await shot("flow-onboard3-1440");
    await click("#obBack"); await sleep(200); await click("#obBack"); await sleep(200);
    await click("#obNext"); await sleep(200);
    console.log("  onboarded before enter:", await js("localStorage.getItem('dyna.onboarded')"));
    await click("#obNext");   // 第二屏的主按钮 = 进入演示
    await waitFor("!document.querySelector('#mockWarn').classList.contains('hidden') && !document.getElementById('btnExitDemo').classList.contains('hidden')", 15000);
    await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3");
    await sleep(600); await shot("flow-shelf-demo-1440");
    console.log("  books:", JSON.stringify(await js("[...document.querySelectorAll('#books .book:not(.book-new) h4')].map(h => h.textContent)")));
    console.log("  meta:", JSON.stringify(await js("[...document.querySelectorAll('#books .book:not(.book-new) .meta')].map(h => h.textContent)")));
    console.log("  banner:", await js("document.getElementById('mockWarnText').textContent.slice(0, 40)"), "| keyWarn hidden:", await js("document.getElementById('keyWarn').classList.contains('hidden')"), "| onboarded:", await js("localStorage.getItem('dyna.onboarded')"));
    await click("#btnSettings"); await waitFor("document.getElementById('dlgSettings').open"); await sleep(300);
    console.log("  settings demo row:", await js("document.getElementById('demoState').textContent"), "| exit btn hidden:", await js("document.getElementById('btnDemoExit').classList.contains('hidden')"));
    await shot("flow-settings-demo-1440"); await js("document.getElementById('dlgSettings').close()");
  });
  await step("nb", async () => {
    console.log("  new notebook guide =", await newNotebook("月亮为什么绕着地球转？", "no"));
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000);
    await idle(); await shot("flow-nb-start-1440");
    console.log("  plan:", JSON.stringify(await js("[...document.querySelectorAll('#planView li')].map(l => l.className + ' ' + l.textContent)")));
    console.log("  status:", await js("dyna.status()"), "| title:", await js("document.getElementById('nbTitle').textContent"));
    await js("dyna.write('它会不会往上走？', 100, 980, 36)"); await sleep(300);
    await js("dyna.go('ask')"); await idle(); await shot("flow-nb-ask1-1440");
    console.log("  after ask1 status:", await js("dyna.status()"), "| plan:", JSON.stringify(await js("[...document.querySelectorAll('#planView li')].map(l => l.className)")));
    await js("dyna.go('ask')"); await idle(); await shot("flow-nb-ask2-1440");
    console.log("  after ask2 page:", await js("dyna.page()"), "| plan:", JSON.stringify(await js("[...document.querySelectorAll('#planView li')].map(l => l.className)")));
    await js("dyna.goLasso(360, 500, 380, 240)"); await idle(); await shot("flow-nb-lasso-1440");
    console.log("  after lasso status:", await js("dyna.status()"), "| plan:", JSON.stringify(await js("[...document.querySelectorAll('#planView li')].map(l => l.className)")));
    await js("dyna.go('ask')"); await idle();
    console.log("  after ask3 (quiet) status:", await js("dyna.status()"), "| log:\n" + await js("dyna.log(8)"));
    await click("#btnClose"); await waitFor("!document.querySelector('#shelf').classList.contains('hidden')", 20000); await sleep(700); await shot("flow-after-close-1440");
    console.log("  toast:", JSON.stringify(await js("document.getElementById('toast').textContent")));
    await click("#btnProfile"); await waitFor("document.getElementById('dlgProfile').open"); await sleep(300); await shot("flow-profile-1440");
    console.log("  profile history:", JSON.stringify(await js("[...document.querySelectorAll('#profileHistory li')].map(l => l.textContent)")));
    await js("document.getElementById('dlgProfile').close()");
  });
  await step("phone", async () => {
    await nav("index.html", 390, 844); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(500); await shot("flow-shelf-demo-390");
    await openNotebook("月亮", 390, 844); await shot("flow-nb-390");
    console.log("  phone demoTag visible:", await js(tagVisible));
    await js("document.getElementById('btnSide').click()"); await sleep(400); await shot("flow-nb-side-390");
  });
  await step("tablet", async () => {
    await openNotebook("月亮", 1024, 1366); await shot("flow-nb-1024");
    console.log("  tablet demoTag visible:", await js(tagVisible));
  });
  await step("discovery", async () => {
    console.log("  new notebook guide =", await newNotebook("影子为什么会变长？", "agent"));
    await waitFor("location.pathname.endsWith('discovery.html') && document.getElementById('busy') && document.getElementById('busy').hidden", 40000); await sleep(4500);
    await shot("flow-discovery-1440");
    console.log("  discovery:", JSON.stringify(await js("({ title: document.getElementById('title').textContent, prompt: document.getElementById('prompt').textContent, obs: document.getElementById('observation').textContent, stage: document.getElementById('stage').textContent, retryHidden: document.getElementById('retry').hidden, stamp: document.getElementById('stamp').textContent })")));
    const rect = await js("(() => { const r = document.getElementById('notes').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()");
    const P = (u, v) => ({ x: Math.round(rect.x + u / 1000 * rect.w), y: Math.round(rect.y + v / 620 * rect.h) });
    const a = P(240, 136), b = P(720, 136);
    const mouse = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    await mouse("mouseMoved", a.x, a.y); await sleep(100);
    await mouse("mousePressed", a.x, a.y); await sleep(500);
    for (let i = 1; i <= 4; i++) { await mouse("mouseMoved", Math.round(a.x + (b.x - a.x) * i / 4), a.y); await sleep(400); }   // 按人手节奏拖
    await mouse("mouseReleased", b.x, b.y); await sleep(1800);
    await shot("flow-discovery-drag-1440");
    console.log("  after drag obs:", await js("document.getElementById('observation').textContent"), "| stage:", await js("document.getElementById('stage').textContent"));
  });
  await step("studio", async () => {
    await nav("studio.html"); await waitFor("document.getElementById('send') && !document.getElementById('send').hidden");
    console.log("  studio model label:", await js("document.getElementById('model').textContent"), "| alert:", await js("document.getElementById('alert').textContent"));
    await js("(() => { const q = document.getElementById('question'); q.value = '影子为什么会变长？'; document.querySelector('#send').closest('form').requestSubmit(); return true; })()");
    await waitFor("!document.getElementById('send').hidden && document.getElementById('status').textContent.startsWith('已完成')", 40000); await sleep(2500); await shot("flow-studio-1440");
    console.log("  studio:", JSON.stringify(await js("({ status: document.getElementById('status').textContent, title: document.getElementById('title').textContent, caption: document.getElementById('caption').textContent.slice(0, 40), alert: document.getElementById('alert').textContent })")));
  });
  await step("pages", async () => {
    await nav("guide.html?id=seed-gravity"); await sleep(1500); await shot("flow-guide-seed-1440");
    console.log("  guide:", JSON.stringify(await js("({ number: document.getElementById('number').textContent, title: document.getElementById('title').textContent, next: document.getElementById('next').textContent, steps: [...document.querySelectorAll('#steps button')].map(b => b.textContent) })")));
    await nav("map.html"); await sleep(1800); await shot("flow-map-1440");
    await nav("teacher.html?demo=1"); await sleep(2200); await shot("flow-teacher-1440");
  });
  await step("exit", async () => {
    await nav("index.html", 390, 844); await waitFor("!document.getElementById('btnExitDemo').classList.contains('hidden')"); await sleep(400);
    await click("#btnExitDemo"); await waitFor("document.getElementById('mockWarn').classList.contains('hidden') && !document.getElementById('keyWarn').classList.contains('hidden')", 15000); await sleep(600); await shot("flow-shelf-exit-390");
    console.log("  after exit toast:", JSON.stringify(await js("document.getElementById('toast').textContent")), "| tryDemo visible:", await js("!document.getElementById('btnTryDemo').classList.contains('hidden')"), "| books:", await js("document.querySelectorAll('#books .book:not(.book-new)').length"));
    await nav("index.html", 1440, 900); await waitFor("!document.getElementById('keyWarn').classList.contains('hidden')"); await sleep(400); await shot("flow-shelf-nokey-1440");
    await click("#btnSettings"); await waitFor("document.getElementById('dlgSettings').open"); await sleep(300); console.log("  settings row after exit:", await js("document.getElementById('demoState').textContent"), "| exit hidden:", await js("document.getElementById('btnDemoExit').classList.contains('hidden')")); await shot("flow-settings-off-1440"); await js("document.getElementById('dlgSettings').close()");
    await click("#btnTryDemo"); await waitFor("!document.getElementById('btnExitDemo').classList.contains('hidden')", 15000); await sleep(600); await shot("flow-shelf-reenter-1440");
    console.log("  re-entered toast:", JSON.stringify(await js("document.getElementById('toast').textContent")));
  });
  await step("en", async () => {
    await api("POST", "/api/config", { lang: "en" });
    await nav("index.html?onboard=1", 1440, 900); await waitFor("document.getElementById('dlgOnboard').open"); await sleep(400); await shot("flow-en-onboard1-1440");
    await click("#obNext"); await sleep(350); await shot("flow-en-onboard2-1440");
    await click("#obAlt"); await sleep(350); await shot("flow-en-onboard3-1440");
    await click("#obBack"); await click("#obBack"); await click("#obSkip"); await sleep(300);
    await shot("flow-en-shelf-demo-1440");
    await nav("index.html?onboard=1", 390, 844); await waitFor("document.getElementById('dlgOnboard').open"); await click("#obNext"); await sleep(400); await shot("flow-en-onboard2-390");
    await click("#obAlt"); await sleep(400); await shot("flow-en-onboard3-390");
    await click("#obBack"); await sleep(200);
    await click("#obSkip"); await sleep(300); await shot("flow-en-shelf-demo-390");
    await nav("help.html"); await sleep(1200); await click("#btnLang"); await sleep(300); await shot("flow-en-help-1440");
    console.log("  help link:", JSON.stringify(await js("[...document.querySelectorAll('a[href*=\"onboard\"]')].map(a => a.textContent + ' → ' + a.getAttribute('href'))")), "| html lang:", await js("document.documentElement.lang"));
    await api("POST", "/api/config", { lang: "zh" });
    await nav("help.html"); await sleep(1200); console.log("  help link zh:", JSON.stringify(await js("[...document.querySelectorAll('a[href*=\"onboard\"]')].map(a => a.textContent)")));
  });
} finally {
  try { ws.close(); } catch {}
  try { edge.kill(); } catch {}
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
fs.writeFileSync(path.join(OUT, "flows-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
const bad = report.filter((r) => r.errors.length);
console.log(`\n共 ${report.length} 步，${bad.length} 步有 console 错误或失败。`);
process.exit(bad.length ? 2 : 0);
