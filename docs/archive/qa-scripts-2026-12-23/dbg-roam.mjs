// 定点调试：演示态下漫游的回放到底有没有到前端。用法：node tmp/master/dbg-roam.mjs <base> [w h]
const BASE = process.argv[2].replace(/\/$/, ""), W = Number(process.argv[3] || 1440), H = Number(process.argv[4] || 900);
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawn } from "node:child_process";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CDP_PORT = 9400 + Math.floor(Math.random() * 500);
const edgeExe = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-dbg-"));
const edge = spawn(edgeExe, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
for (let i = 0; i < 75; i++) { try { if ((await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok) break; } catch {} await sleep(200); }
const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 1; const pending = new Map(); const logs = [];
ws.onmessage = (ev) => { const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  else if (m.method === "Runtime.consoleAPICalled") logs.push(m.params.type + ": " + (m.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 200));
  else if (m.method === "Network.requestWillBeSent" && /\/api\/ai\/roam/.test(m.params.request.url)) logs.push(">> roam request: " + m.params.request.postData?.slice(0, 160));
  else if (m.method === "Network.responseReceived" && /\/api\/ai\/roam/.test(m.params.response.url)) logs.push("<< roam response " + m.params.response.status);
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = seq++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expression) => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: W < 768 });
try {
  await send("Page.navigate", { url: BASE + "/index.html?dev=1" });
  for (let i = 0; i < 60; i++) { try { if (await js("!!window.dyna && document.querySelectorAll('#books .book').length > 0")) break; } catch {} await sleep(250); }
  await js("document.getElementById('btnRoam').click(); true");
  for (let i = 0; i < 80; i++) { try { if (await js("!!window.dyna && !document.querySelector('#notebook').classList.contains('hidden') && dyna.status()")) break; } catch {} await sleep(250); }
  await sleep(1500);
  console.log("cfg.mock:", await js("fetch('/api/config').then(r=>r.json()).then(c=>c.mock+' / locked '+c.mockLocked)"), "| status at open:", await js("dyna.status()"));
  await js("dyna.write('月亮为什么不会掉下来？', 150, 300, 40); true");
  for (let i = 0; i < 14; i++) { await sleep(500); console.log(`t+${(i + 1) * 0.5}s status:`, await js("document.getElementById('status').textContent"), "| busy:", await js("dyna.busy()")); }
  console.log("elements:", JSON.stringify(await js("dyna.elements()")));
  console.log("log:", JSON.stringify(await js("dyna.log(6)")));
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  fs.mkdirSync("tmp/qa-g", { recursive: true }); fs.writeFileSync("tmp/qa-g/dbg-roam.png", Buffer.from(data, "base64"));
} finally {
  try { ws.close(); } catch {} try { edge.kill(); } catch {} await sleep(300); try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
console.log("--- network / console ---\n" + logs.join("\n"));
