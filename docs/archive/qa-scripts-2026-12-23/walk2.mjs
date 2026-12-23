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
  await step("g2-shelf", async () => {
    await nav("index.html", 1440, 900); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600);
    await shot("g2-shelf-1440");
    console.log("  covers:", JSON.stringify(await js("[...document.querySelectorAll('.book-cover')].map(c => c.className.replace('book-cover ','') + ':' + c.textContent.replace(/\\s+/g,' ').trim())]")), "| placeholders:", await js("document.querySelectorAll('.book-thumb.empty').length"));
    await nav("index.html", 390, 844); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600); await shot("g2-shelf-390");
    console.log("  phone banner text:", await js("document.getElementById('mockWarn').innerText.replace(/\\s+/g,' ').slice(0, 70)"));
    await nav("index.html?eink=1", 1440, 900); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600); await shot("g2-shelf-eink-1440");
  });
  await step("g2-lab", async () => {
    await nav("lab.html", 1440, 900); await sleep(900); await shot("g2-lab-picker-1440");
    await nav("lab.html", 1024, 1366); await sleep(700); await shot("g2-lab-picker-1024");
    await nav("lab.html", 390, 844); await sleep(700); await shot("g2-lab-picker-390");
    await click('.lesson-card[href="#gravity"]'); await waitFor("location.hash === '#gravity' && document.body.dataset.page === 'immersive-lab'"); await sleep(1200);
    console.log("  from picker -> back:", await js("document.getElementById('home').getAttribute('href') + ' | ' + document.getElementById('home').textContent"));
    await shot("g2-lab-course-390");
    await js("sessionStorage.removeItem('lab.pickedAt')");
    await nav("lab.html#history", 1440, 900); await sleep(1200);
    console.log("  direct -> back:", await js("document.getElementById('home').getAttribute('href') + ' | ' + document.getElementById('home').textContent"), "| openCannon n/a");
  });
  await step("g2-nb", async () => {
    console.log("  new notebook:", await newNotebook("月亮为什么绕着地球转？", "no"));
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await idle(); await sleep(1500);
    await shot("g2-nb-start-1440");
    console.log("  openCannon visible:", await js("!document.getElementById('openCannon').classList.contains('hidden')"));
    await js("dyna.go('ask')"); await idle(); await sleep(800); await shot("g2-nb-ask1-1440");
    await js("dyna.go('ask')"); await idle(); await sleep(1800); await shot("g2-nb-ask2-1440");
    await js("dyna.go('ask')"); await idle(); await sleep(800); await shot("g2-nb-ask3-1440");
    await click("#btnClose"); await waitFor("!document.querySelector('#shelf').classList.contains('hidden')", 20000); await sleep(500); await shot("g2-nb-closed-1440");
    console.log("  toast:", JSON.stringify(await js("document.getElementById('toast').textContent")), "| toast size:", await js("(() => { const r = document.getElementById('toast').getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); })()"));
  });
  await step("g2-en", async () => {
    await js("localStorage.setItem('dyna.lang','en')");   // 书架语言：以实际 key 为准，下面打印确认
    await nav("index.html?lang=en", 1440, 900); await waitFor("document.querySelectorAll('#books .book:not(.book-new)').length >= 3"); await sleep(600);
    console.log("  html lang:", await js("document.documentElement.lang"), "| covers:", JSON.stringify(await js("[...document.querySelectorAll('.book-cover')].map(c => c.textContent.replace(/\\s+/g,' ').trim())]")));
    await shot("g2-shelf-en-1440");
  });
  await step("g2-roam", async () => {
    await nav("index.html?dev=1"); await click("#btnRoam");
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await sleep(1200);
    await js("dyna.write('月亮为什么不会掉下来？', 150, 300, 40)"); await sleep(300); await idle(); await sleep(1800); await shot("g2-roam-idle-1440");
    console.log("  after idle:", await js("document.getElementById('status').textContent"), "| roamLog:", JSON.stringify(await js("(page().roamLog||[]).length")));
    await js("dyna.go('ask')"); await idle(); await sleep(1800); await shot("g2-roam-ask-1440");
    console.log("  after ask:", await js("document.getElementById('status').textContent"), "| roamLog:", JSON.stringify(await js("(page().roamLog||[]).map(e=>e.tool).join(',')")));
    await nav("index.html?dev=1", 390, 844); await click("#btnRoam");
    await waitFor("window.dyna && !document.querySelector('#notebook').classList.contains('hidden')", 20000); await sleep(1000);
    await js("dyna.write('为什么会下雨？', 150, 300, 40)"); await sleep(300); await idle(); await sleep(1800); await shot("g2-roam-390");
  });
  await step("g2-missing", async () => {
    await nav("guide.html?id=does-not-exist"); await sleep(700); await shot("g2-missing-guide");
    console.log("  guide (0.7s):", await js("(document.querySelector('.gone-note')?.textContent || document.body.innerText.slice(0,30)).trim()"));
    await sleep(2200); console.log("  guide (3s) path:", await js("location.pathname"));
    await nav("discovery.html?id=does-not-exist"); await sleep(700); await shot("g2-missing-discovery");
    console.log("  discovery (0.7s):", await js("(document.querySelector('.gone-note')?.textContent || '').trim()"));
    await sleep(2200); console.log("  discovery (3s) path:", await js("location.pathname"));
  });
  await step("g2-studio", async () => {
    await nav("studio.html"); await waitFor("document.getElementById('send') && !document.getElementById('send').hidden");
    console.log("  studio label (idle):", await js("document.getElementById('model').textContent"));
    await js("(() => { const q = document.getElementById('question'); q.value = '影子为什么会变长？'; document.querySelector('#send').closest('form').requestSubmit(); return true; })()");
    await waitFor("!document.getElementById('send').hidden && document.getElementById('status').textContent.startsWith('已完成')", 40000); await sleep(2500); await shot("g2-studio-1440");
    console.log("  studio label (after build):", await js("document.getElementById('model').textContent"));
  });
} finally {
  try { ws.close(); } catch {}
  try { edge.kill(); } catch {}
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
fs.writeFileSync(path.join(OUT, "flows-report2.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
const bad = report.filter((r) => r.errors.length);
console.log(`\n共 ${report.length} 步，${bad.length} 步有 console 错误或失败。`);
process.exit(bad.length ? 2 : 0);
