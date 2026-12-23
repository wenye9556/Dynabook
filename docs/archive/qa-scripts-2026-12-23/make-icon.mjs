// 一次性命令（不入构建）：用无头 Edge + CDP 把 public/icon.svg 渲成 180×180 的 public/apple-touch-icon.png。
// 写法照 scripts/qa-shots.mjs。页面是一段内联小 HTML：<img src="icon.svg"> 铺满 180×180，底色 #ece8de（tokens.css 的 --bg，不透明）。
// 用法：node docs/archive/qa-scripts-2026-12-23/make-icon.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const ROOT = path.resolve(process.cwd());
const SRC = path.join(ROOT, "public", "icon.svg");
const OUT = path.join(ROOT, "public", "apple-touch-icon.png");
const SIZE = 180;
const EDGE = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
if (!EDGE) { console.error("找不到 Edge"); process.exit(1); }
const CDP_PORT = 9800 + Math.floor(Math.random() * 150);
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-icon-"));
const edge = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "--no-default-browser-check",
  "--disable-gpu", "--hide-scrollbars", "--disable-extensions", "--disable-background-networking", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.seq = 1; this.pending = new Map(); }
  ready() { return new Promise((resolve, reject) => { this.ws.onopen = resolve; this.ws.onerror = () => reject(new Error("CDP 连接失败")); this.ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } }; }); }
  send(method, params = {}) { const id = this.seq++; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  close() { try { this.ws.close(); } catch {} }
}

try {
  let up = false;
  for (let i = 0; i < 75 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok; } catch {} if (!up) await sleep(200); }
  if (!up) throw new Error("Edge CDP 未就绪");
  const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: "PUT" })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: SIZE, height: SIZE, deviceScaleFactor: 1, mobile: false });
  const svg64 = fs.readFileSync(SRC).toString("base64");
  const html = `<!DOCTYPE html><meta charset="utf-8"><style>html,body{margin:0;width:${SIZE}px;height:${SIZE}px;background:#ece8de;overflow:hidden}img{display:block;width:${SIZE}px;height:${SIZE}px}</style><img src="data:image/svg+xml;base64,${svg64}">`;
  await cdp.send("Page.navigate", { url: "data:text/html;base64," + Buffer.from(html).toString("base64") });
  for (let i = 0; i < 50; i++) {
    const { result } = await cdp.send("Runtime.evaluate", { expression: "(() => { const i = document.querySelector('img'); return !!(i && i.complete && i.naturalWidth > 0); })()", returnByValue: true });
    if (result.value) break;
    await sleep(100);
  }
  await sleep(300);   // 等一帧把 SVG 画完
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: SIZE, height: SIZE, scale: 1 }, captureBeyondViewport: false });
  const png = Buffer.from(data, "base64");
  fs.writeFileSync(OUT, png);
  // 自检：PNG 签名 + IHDR 里的宽高
  const ok = png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && png.toString("ascii", 12, 16) === "IHDR";
  console.log(JSON.stringify({ out: OUT, bytes: png.length, width: png.readUInt32BE(16), height: png.readUInt32BE(20), bitDepth: png[24], colorType: png[25], signatureOk: ok }));
  cdp.close();
} finally {
  try { edge.kill(); } catch {}
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
