// 临时验收脚本：无头 Edge + CDP 走一遍演示路径并截图（参考 scripts/qa-shots.mjs 的写法）。
// 用法：node docs/archive/qa-scripts-2026-12-23/flows.mjs <base> <outDir> [only=步骤前缀]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const BASE = process.argv[2].replace(/\/$/, ""), OUT = process.argv[3] || "tmp/qa-g", ONLY = process.argv[4] || "";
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
  await step("g-shelf", async () => {
    await nav("index.html", 390, 844); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(400);
    console.log("  phone: header-actions height =", await js("Math.round(document.querySelector('.shelf-head .shelf-actions').getBoundingClientRect().height)"), "| tab bar height =", await js("Math.round(document.querySelector('.shell').getBoundingClientRect().height)"), "| body padding-bottom =", await js("getComputedStyle(document.body).paddingBottom"));
    await click("#shelfMoreBtn"); await sleep(350); await shot("g-shelf-menu-390");
    console.log("  menu open:", await js("document.getElementById('shelfMore').open"), "| trash btn [l,t,w,h]:", JSON.stringify(await js("(() => { const r = document.getElementById('btnTrash').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })()")));
    await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))"); await sleep(250);
    console.log("  menu open after Esc:", await js("document.getElementById('shelfMore').open"));
  });
  await step("g-nb", async () => {
    console.log("  new notebook:", await newNotebook("月亮为什么绕着地球转？", "no"));
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await idle(); await sleep(1500);
    await shot("g-nb-start-1440");
    console.log("  shell present:", await js("!!document.getElementById('shell')"), "| body padding-left:", await js("getComputedStyle(document.body).paddingLeft"), "| data-page:", await js("document.body.dataset.page"));
    await js("dyna.go('ask')"); await idle(); await sleep(800); await shot("g-nb-ask1-1440");
    await js("dyna.go('ask')"); await idle(); await sleep(1800); await shot("g-nb-ask2-1440");
    console.log("  see log:", JSON.stringify(await js("dyna.log(6)")));
    await openNotebook("月亮", 390, 844); await sleep(600); await shot("g-nb-390");
    console.log("  phone: shell present:", await js("!!document.getElementById('shell')"), "| padding-bottom:", await js("getComputedStyle(document.body).paddingBottom"));
    await openNotebook("月亮", 1024, 1366); await sleep(600); await shot("g-nb-1024");
  });
  await step("g-eink", async () => {
    const pages = [["index.html?eink=1", 1440, 900, "g-eink-index-1440"], ["index.html?eink=1", 390, 844, "g-eink-index-390"], ["map.html?eink=1", 390, 844, "g-eink-map-390"], ["lab.html?eink=1", 390, 844, "g-eink-lab-390"], ["teacher.html?eink=1&demo=1", 1440, 900, "g-eink-teacher-1440"]];
    for (const [p, w, h, name] of pages) { await nav(p, w, h); await sleep(1800); await shot(name); }
    console.log("  eink shell bg:", await js("getComputedStyle(document.querySelector('.shell')).backgroundColor"), "| item color:", await js("getComputedStyle(document.querySelector('.shell-item:not(.is-on)')).color"));
  });
  await step("g-map", async () => {
    await nav("map.html", 390, 844); await sleep(1800);
    console.log("  clicked:", await js("(() => { const c = document.querySelector('.node-chip'); if (!c) return null; c.click(); return c.textContent.slice(0, 24); })()"));
    await sleep(1200); await shot("g-map-drawer-390");
    console.log("  element at (195, 820):", await js("(() => { const e = document.elementFromPoint(195, 820); if (!e) return 'none'; return e.closest('#nodeDrawer') ? 'DRAWER' : e.closest('.shell') ? 'SHELL' : e.tagName + '.' + e.className; })()"));
    console.log("  element at (195, 40):", await js("(() => { const e = document.elementFromPoint(195, 40); if (!e) return 'none'; return e.closest('#nodeDrawer') ? 'DRAWER' : e.tagName + '.' + e.className; })()"));
    await nav("map.html", 1440, 900); await sleep(1500);
    console.log("  desktop: body padding-left =", await js("getComputedStyle(document.body).paddingLeft"), "| scrollWidth/innerWidth:", await js("document.documentElement.scrollWidth + '/' + innerWidth"));
  });
  await step("g-teacher", async () => {
    await nav("teacher.html?demo=1", 390, 844); await sleep(2800); await shot("g-teacher-390");
    await click('#roleSwitch [data-role="parent"]'); await sleep(1400); await shot("g-teacher-parent-390");
    await nav("teacher.html?demo=1", 1024, 1366); await sleep(2800); await shot("g-teacher-1024");
  });
  await step("g-lab", async () => {
    await nav("lab.html", 1024, 1366); await sleep(1200); await shot("g-lab-picker-1024");
    await nav("lab.html#gravity", 1440, 900); await sleep(1800); await shot("g-lab-gravity-1440");
    console.log("  lab course: back href =", await js("document.getElementById('home').getAttribute('href')"), "| shell:", await js("!!document.getElementById('shell')"), "| data-page:", await js("document.body.dataset.page"));
    await nav("lab.html#gravity", 390, 844); await sleep(1800); await shot("g-lab-gravity-390");
  });
  await step("g-studio", async () => {
    await nav("studio.html"); await waitFor("document.getElementById('send') && !document.getElementById('send').hidden");
    console.log("  studio model label (idle):", await js("document.getElementById('model').textContent"), "| alert:", await js("document.getElementById('alert').textContent"));
    await js("(() => { const q = document.getElementById('question'); q.value = '影子为什么会变长？'; document.querySelector('#send').closest('form').requestSubmit(); return true; })()");
    await waitFor("!document.getElementById('send').hidden && document.getElementById('status').textContent.startsWith('已完成')", 40000); await sleep(2500); await shot("g-studio-1440");
    console.log("  studio model label (after build):", await js("document.getElementById('model').textContent"), "| status:", await js("document.getElementById('status').textContent"));
  });
  await step("g-discovery", async () => {
    console.log("  new notebook:", await newNotebook("影子为什么会变长？", "agent"));
    await waitFor("location.pathname.endsWith('discovery.html') && document.getElementById('busy') && document.getElementById('busy').hidden", 40000); await sleep(4500);
    await shot("g-discovery-1440");
    console.log("  discovery stamp:", await js("document.getElementById('stamp').textContent"), "| title:", await js("(document.getElementById('title')?.textContent || '').slice(0, 40)"));
  });
  await step("g-roam", async () => {
    await nav("index.html?dev=1"); await click("#btnRoam");
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await sleep(1200);
    await js("dyna.write('月亮为什么不会掉下来？', 150, 300, 40)"); await sleep(300); await idle(); await sleep(1500); await shot("g-roam-1440");
    console.log("  roam status:", await js("document.getElementById('status').textContent"), "| see:", JSON.stringify(await js("dyna.log(4)")));
    await js("dyna.go('ask')"); await idle(); await sleep(1200); await shot("g-roam-ask-1440");
    console.log("  roam status after ask:", await js("document.getElementById('status').textContent"), "| see:", JSON.stringify(await js("dyna.log(4)")));
  });
  await step("g-missing", async () => {
    await nav("guide.html?id=does-not-exist"); await sleep(2500);
    console.log("  missing guide -> path:", await js("location.pathname"), "| text:", await js("document.body.innerText.slice(0, 40)"));
    await shot("g-missing-guide");
    await nav("discovery.html?id=does-not-exist"); await sleep(2500);
    console.log("  missing discovery -> path:", await js("location.pathname"), "| text:", await js("document.body.innerText.slice(0, 40)"));
    await shot("g-missing-discovery");
  });
  await step("g-help", async () => { await nav("help.html", 1440, 900); await sleep(1200); await shot("g-help-1440"); });
  await step("g-report", async () => { await nav("report.html", 390, 844); await sleep(1500); await shot("g-report-390"); });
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
