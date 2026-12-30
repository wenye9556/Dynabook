#!/usr/bin/env node
// 三端页面截图 + 控制台错误巡检（用本机 Edge 无头模式 + CDP，零依赖）。
// 用法：
//   node scripts/qa-shots.mjs --base http://127.0.0.1:<端口> --out <目录> [--pages "index.html,map.html"] [--sizes "1440x900,1024x1366,390x844"]
// --base 与 --out 没有默认值，必须显式给出（曾经的默认值是「正在运行的真实实例」与「入库的截图基线」，一次手滑就会截到真实学习数据、覆盖基线）。
// --out 在 docs/ 之下时要再加 --allow-docs。刷新入库基线用 npm run check:full -- --out docs/qa --allow-docs（它自己起临时服务，不碰真实数据）。
// 需要先启动服务（可加 --mock）；本脚本只读页面，不改数据。
// 退出码：0 拍完且没有 console 错误，2 拍完但有 console 错误，1 参数不对或流程本身失败，130 被 Ctrl+C 打断。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "用法：node scripts/qa-shots.mjs --base <服务地址，形如 http://127.0.0.1:5178> --out <目录> [--pages \"index.html,map.html\"] [--sizes \"1440x900,1024x1366,390x844\"] [--wait 2200] [--cdp-port <端口>] [--allow-docs]";

// 注意（Git Bash）：以 / 开头的参数会被 MSYS 改写成 Windows 路径，所以页面写成 "map.html" 即可；
// 也可在命令前加 MSYS_NO_PATHCONV=1。这里对两种写法都做了归一化。
export const normPage = (p) => {
  const s = p.trim();
  if (!s) return "";
  if (s.startsWith("/")) return s;
  const mangled = s.lastIndexOf(":/");
  if (mangled >= 0) return "/" + s.slice(s.lastIndexOf("/") + 1);
  return "/" + s;
};

// 默认清单（15 页 × 3 尺寸 = 45 张）。teacher.html?demo=1 自动载入本机学习包，图谱与分析才有内容；
// discovery 页要带笔记本 id：写成 id=seed-discovery，截图前换成服务里第一本自由探索笔记本（没有就跳过这一页、不报错）——脚本始终只读。
export const DISCOVERY_SLOT = "id=seed-discovery";
export const DEFAULT_PAGES = [
  "index.html", "index.html?onboard=1", "map.html", "teacher.html", "teacher.html?demo=1",
  "lab.html", "lab.html#gravity", "lab.html#chemistry", "lab.html#history",
  "studio.html", "discovery.html?" + DISCOVERY_SLOT, "help.html",
  "guide.html?id=seed-history", "guide.html?id=seed-gravity",
  "report.html", "activity.html",
];
const DEFAULT_SIZES = "1440x900,1024x1366,390x844";

// --out 落在仓库的 docs/ 之下（入库的截图基线所在）时要显式确认
export function needsAllowDocs(out) {
  const rel = path.relative(path.join(ROOT, "docs"), path.resolve(ROOT, out));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

// 参数不对时抛出的错误都带用法；命令行入口只打印消息，不吐堆栈。
export function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--allow-docs") { o.allowDocs = true; continue; }
    if (!["--base", "--out", "--pages", "--sizes", "--wait", "--cdp-port"].includes(a)) throw new Error("不认识的参数：" + a + "\n" + USAGE);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(a + " 后面要跟一个值\n" + USAGE);
    o[a] = v;
    i++;
  }
  if (o["--base"] === undefined) throw new Error("缺少 --base：要截图的服务地址（形如 http://127.0.0.1:5178）。不给默认值，免得截到正在运行的真实实例\n" + USAGE);
  if (!/^https?:\/\/\S+$/.test(o["--base"])) throw new Error("--base 要是完整地址，形如 http://127.0.0.1:5178\n" + USAGE);
  if (o["--out"] === undefined) throw new Error("缺少 --out：截图与报告的保存目录（排查用就放 tmp/ 之下）\n" + USAGE);
  const out = path.resolve(ROOT, o["--out"]);
  if (needsAllowDocs(out) && !o.allowDocs) throw new Error("--out 在 docs/ 之下：这里放着入库的截图基线，会被覆盖。确认要刷新基线请加 --allow-docs；只想看看请换到 tmp/ 之下\n" + USAGE);
  const sizes = (o["--sizes"] ?? DEFAULT_SIZES).split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^(\d{2,5})x(\d{2,5})$/.exec(s);
    if (!m) throw new Error("--sizes 形如 1440x900,390x844（宽x高，逗号分隔），收到：" + s + "\n" + USAGE);
    return { w: Number(m[1]), h: Number(m[2]) };
  });
  if (!sizes.length) throw new Error("--sizes 至少要一个尺寸\n" + USAGE);
  const pages = (o["--pages"] ?? DEFAULT_PAGES.join(",")).split(",").map(normPage).filter(Boolean);
  if (!pages.length) throw new Error("--pages 至少要一页，形如 index.html,map.html\n" + USAGE);
  const num = (name, fallback) => {
    const v = o[name] === undefined ? fallback : Number(o[name]);
    if (!Number.isInteger(v) || v < 0) throw new Error(name + " 要是非负整数\n" + USAGE);
    return v;
  };
  return {
    base: o["--base"].replace(/\/$/, ""), out, allowDocs: Boolean(o.allowDocs),
    // 默认用随机端口，避免多个 Agent/终端同时跑截图时抢同一个 CDP 端口。
    cdpPort: num("--cdp-port", 9400 + Math.floor(Math.random() * 500)),
    sizes, pages, waitMs: num("--wait", 2200),
  };
}

// 把占位 id 换成真实的自由探索笔记本；没有就返回 null
async function resolvePage(page, base) {
  if (!page.includes(DISCOVERY_SLOT)) return page;
  try {
    const list = await (await fetch(base + "/api/notebooks", { signal: AbortSignal.timeout(5000) })).json();
    const nb = Array.isArray(list) ? list.find((n) => n && n.mode === "discovery") : null;
    if (nb?.id) return page.replace(DISCOVERY_SLOT, "id=" + encodeURIComponent(nb.id));
  } catch {}
  return null;
}

// 本机 Edge：可用环境变量 EDGE_PATH 指定，找不到时退回两个常见安装位置
function findEdge() {
  return [process.env.EDGE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"]
    .filter(Boolean).find((p) => fs.existsSync(p)) || null;
}

// 把无头 Edge 连同它的子进程（渲染、GPU 等）一起结束。Windows 上 child.kill() 只结束主进程：子进程会留下来占着临时 profile，
// 目录也删不掉。所以先按进程树结束（taskkill /T /F），再补一次 kill()；其它系统直接 kill()。已经退出的进程不再去找。
export function killEdge(child) {
  if (!child || !child.pid) return;
  if (process.platform === "win32" && child.exitCode === null && child.signalCode === null) {
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  }
  try { child.kill(); } catch {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// exit / 信号处理里不能 await：用主线程阻塞等待代替 setTimeout
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// 删目录，删不掉就稍等再试，返回最后删没删掉。浏览器刚被结束时，它写的文件有时会被别的程序占着十来秒
// （杀毒软件的实时扫描一类），这时删会报「被占用」。这里只等一小会儿：等不到的留给下次运行开头补删（见下）。
const removeDir = (dir, wait, tries = 6) => {
  let gone = !dir;
  for (let i = 0; i < tries && dir && !gone; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    gone = !fs.existsSync(dir);
    if (!gone) wait(500);
  }
  return gone;
};

const PROFILE_PREFIX = "dynabook-qa-";
// 开跑前补删以前没删掉的临时 profile（否则每跑一次都可能多留一个）。只动 5 分钟前的，并且先改名再删：
// 正在被运行中的浏览器占着的目录改不了名，改得名的才没人用。prefix 默认是本脚本的；别的脚本可传自己的。返回清掉的个数。
export function sweepStaleProfiles(tmp = os.tmpdir(), now = Date.now(), prefix = PROFILE_PREFIX) {
  let removed = 0;
  for (const name of fs.readdirSync(tmp)) {
    if (!name.startsWith(prefix)) continue;
    const dir = path.join(tmp, name);
    try {
      if (now - fs.statSync(dir).mtimeMs < 5 * 60 * 1000) continue;
      const claimed = name.includes(".gone-") ? dir : path.join(tmp, prefix + ".gone-" + name.slice(prefix.length));
      if (claimed !== dir) fs.renameSync(dir, claimed);
      if (removeDir(claimed, sleepSync, 3)) removed++;
    } catch {}
  }
  return removed;
}

async function waitForCdp(port) {
  for (let i = 0; i < 75; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) return; } catch {}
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

async function main(a) {
  const edgeExe = findEdge();
  if (!edgeExe) throw new Error("找不到 Edge。可设置环境变量 EDGE_PATH 指向浏览器程序（msedge.exe）的位置");
  fs.mkdirSync(a.out, { recursive: true });
  const swept = sweepStaleProfiles();
  if (swept) console.log(`顺带清掉了 ${swept} 个以前留下的临时 profile（系统临时目录里的 ${PROFILE_PREFIX}*）`);

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
  const edge = spawn(edgeExe, [
    "--headless=new", `--remote-debugging-port=${a.cdpPort}`, `--user-data-dir=${profileDir}`,
    "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars",
    "--disable-extensions", "--disable-background-networking", "about:blank",
  ], { stdio: "ignore" });
  // 不论从哪条路退出（拍完、抛异常、Ctrl+C、未捕获异常）都要先按进程树结束 Edge，再删临时 profile。
  // 异步收尾给浏览器一点时间松开文件；exit / 信号处理里只能同步等待。两个版本都可以重复调用。
  const cleanupSync = () => { killEdge(edge); removeDir(profileDir, sleepSync, 3); };
  const cleanup = async () => {
    killEdge(edge);
    await sleep(300);
    if (!removeDir(profileDir, sleepSync)) console.error(`临时 profile 没删掉（文件还被别的程序占着），下次运行时会补删：${profileDir}`);
  };
  const onSignal = () => { cleanupSync(); process.exit(130); };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("exit", cleanupSync);

  const report = [];
  try {
    await waitForCdp(a.cdpPort);
    const target = await (await fetch(`http://127.0.0.1:${a.cdpPort}/json/new?about:blank`, { method: "PUT" })).json();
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

    for (const size of a.sizes) {
      for (const page of a.pages) {
        const url = await resolvePage(page, a.base);
        if (!url) { console.log(`skip ${page}（服务里没有自由探索笔记本）`); continue; }
        current = { errors: [], page, size: `${size.w}x${size.h}` };
        await cdp.send("Emulation.setDeviceMetricsOverride", { width: size.w, height: size.h, deviceScaleFactor: 1, mobile: size.w < 768 });
        await cdp.send("Page.navigate", { url: a.base + url });
        await sleep(a.waitMs);
        const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
        const file = path.join(a.out, `${slugOf(page)}-${size.w}.png`);
        fs.writeFileSync(file, Buffer.from(data, "base64"));
        report.push({ file: path.relative(process.cwd(), file), page, size: current.size, errors: [...new Set(current.errors)] });
        console.log(`${current.errors.length ? "ERR" : " ok"} ${file}${current.errors.length ? "  ← " + [...new Set(current.errors)].join(" | ") : ""}`);
      }
    }
    cdp.close();
  } finally {
    await cleanup();
  }
  fs.writeFileSync(path.join(a.out, "report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  const bad = report.filter((r) => r.errors.length);
  const planned = a.pages.length * a.sizes.length;
  console.log(`\n共 ${report.length} 张截图${report.length < planned ? `（清单 ${planned} 张，跳过 ${planned - report.length} 张：服务里没有自由探索笔记本）` : ""}，${bad.length} 个页面有控制台错误。报告：${path.join(a.out, "report.json")}`);
  return bad.length ? 2 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (e) { console.error(e.message); process.exit(1); }
  main(args).then((code) => process.exit(code), (e) => { console.error("截图脚本没有跑完：" + (e && e.message ? e.message : e)); process.exit(1); });
}
