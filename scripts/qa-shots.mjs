#!/usr/bin/env node
// 三端页面截图 + 控制台错误巡检（用本机 Edge 无头模式 + CDP，零依赖）。
// 用法：
//   node scripts/qa-shots.mjs --base http://127.0.0.1:5178 --out docs/qa
//   node scripts/qa-shots.mjs --pages "/,/map.html" --sizes "1440x900,1024x1366,390x844"
// 需要先启动服务（可加 --mock）；本脚本只读页面，不改数据。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = argOf("--base", "http://127.0.0.1:5178").replace(/\/$/, "");
const OUT = argOf("--out", "docs/qa");
// 默认用随机端口，避免多个 Agent/终端同时跑截图时抢同一个 CDP 端口。
const CDP_PORT = Number(argOf("--cdp-port", String(9400 + Math.floor(Math.random() * 500))));
const SIZES = argOf("--sizes", "1440x900,1024x1366,390x844").split(",").map((s) => {
  const [w, h] = s.split("x").map(Number);
  return { w, h };
});
// 注意（Git Bash）：以 / 开头的参数会被 MSYS 改写成 Windows 路径，所以页面写成 "map.html" 即可；
// 也可在命令前加 MSYS_NO_PATHCONV=1。这里对两种写法都做了归一化。
const normPage = (p) => {
  const s = p.trim();
  if (!s) return "";
  if (s.startsWith("/")) return s;
  const mangled = s.lastIndexOf(":/");
  if (mangled >= 0) return "/" + s.slice(s.lastIndexOf("/") + 1);
  return "/" + s;
};
// 默认清单（15 页 × 3 尺寸 = 45 张）。teacher.html?demo=1 自动载入本机学习包，图谱与分析才有内容；
// discovery 页要带笔记本 id：写成 id=seed-discovery，截图前换成服务里第一本自由探索笔记本（没有就跳过这一页、不报错）——脚本始终只读。
const DISCOVERY_SLOT = "id=seed-discovery";
const PAGES = argOf("--pages", [
  "index.html", "index.html?onboard=1", "map.html", "teacher.html", "teacher.html?demo=1",
  "lab.html", "lab.html#gravity", "lab.html#chemistry", "lab.html#history",
  "studio.html", "discovery.html?" + DISCOVERY_SLOT, "help.html",
  "guide.html?id=seed-history", "guide.html?id=seed-gravity",
  "report.html",
].join(",")).split(",").map(normPage).filter(Boolean);
const WAIT_MS = Number(argOf("--wait", "2200"));
// 把占位 id 换成真实的自由探索笔记本；没有就返回 null
async function resolvePage(page) {
  if (!page.includes(DISCOVERY_SLOT)) return page;
  try {
    const list = await (await fetch(BASE + "/api/notebooks", { signal: AbortSignal.timeout(5000) })).json();
    const nb = Array.isArray(list) ? list.find((n) => n && n.mode === "discovery") : null;
    if (nb?.id) return page.replace(DISCOVERY_SLOT, "id=" + encodeURIComponent(nb.id));
  } catch {}
  return null;
}

const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].filter(Boolean);
const edgeExe = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
if (!edgeExe) { console.error("找不到 Edge，可设置 EDGE_PATH"); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-qa-"));
const edge = spawn(edgeExe, [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars",
  "--disable-extensions", "--disable-background-networking", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForCdp() {
  for (let i = 0; i < 75; i++) {
    try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) return; } catch {}
    await sleep(200);
  }
  throw new Error("Edge CDP 未就绪");
}

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.seq = 1; this.pending = new Map(); this.handlers = new Map(); }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = (e) => reject(new Error("CDP 连接失败"));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id);
          msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
        } else if (msg.method) {
          (this.handlers.get(msg.method) || []).forEach((fn) => fn(msg.params));
        }
      };
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

function slugOf(page) { return (page.replace(/^\//, "").replace(/[?#&=]/g, "-").replace(/-+/g, "-").replace(/-$/, "")) || "index"; }

const report = [];
try {
  await waitForCdp();
  const target = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: "PUT" })).json();
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Log.enable");
  // 预置「安装 → 以后再说」：无头 Edge 会派发真实的 beforeinstallprompt，壳里的安装入口会出现在每一张截图里（手机还多一条细带）。
  // 预置后截图回到稳定的样子；Service Worker 照常注册与接管，仍被巡检。安装入口本身的证据见 test/pwa.test.mjs 与 docs/qa/polish/。
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: "try{localStorage.setItem('dyna.installDismissed','1')}catch{}" });
  let current = { errors: [], page: "", size: "" };
  cdp.on("Runtime.exceptionThrown", (p) => current.errors.push(`exception: ${p.exceptionDetails?.text || ""} ${p.exceptionDetails?.exception?.description || ""}`.slice(0, 300)));
  cdp.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") current.errors.push(`console.error: ${(p.args || []).map((a) => a.value ?? a.description ?? "").join(" ")}`.slice(0, 300)); });
  cdp.on("Log.entryAdded", (p) => { if (p.entry?.level === "error") current.errors.push(`log: ${p.entry.text}`.slice(0, 300)); });
  cdp.on("Page.frameNavigated", () => { /* 忽略子 frame */ });

  for (const size of SIZES) {
    for (const page of PAGES) {
      const url = await resolvePage(page);
      if (!url) { console.log(`skip ${page}（服务里没有自由探索笔记本）`); continue; }
      current = { errors: [], page, size: `${size.w}x${size.h}` };
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: size.w, height: size.h, deviceScaleFactor: 1, mobile: size.w < 768 });
      await cdp.send("Page.navigate", { url: BASE + url });
      await sleep(WAIT_MS);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      const file = path.join(OUT, `${slugOf(page)}-${size.w}.png`);
      fs.writeFileSync(file, Buffer.from(data, "base64"));
      report.push({ file: path.relative(process.cwd(), file), page, size: current.size, errors: [...new Set(current.errors)] });
      console.log(`${current.errors.length ? "ERR" : " ok"} ${file}${current.errors.length ? "  ← " + [...new Set(current.errors)].join(" | ") : ""}`);
    }
  }
  cdp.close();
} finally {
  try { edge.kill(); } catch {}
  await sleep(300);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
const bad = report.filter((r) => r.errors.length);
console.log(`\n共 ${report.length} 张截图，${bad.length} 个页面有控制台错误。报告：${path.join(OUT, "report.json")}`);
process.exit(bad.length ? 2 : 0);
