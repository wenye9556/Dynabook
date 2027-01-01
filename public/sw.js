// Dynabook Service Worker（docs/改造计划-2.md 阶段四 T4.1）：手写、零依赖，经典 worker 脚本（不用模块语法、不引入 workbox）。
//
// 策略：network-first + 缓存兜底（主控裁定 D-1，与计划 T4.1 写的「静态资源 cache-first」不同）。原因：
//   本 SW 只在 https / localhost 注册。用户在 localhost 上使用时服务就在本机，这里「离线」的真实含义是「服务没启动」
//   （装成 PWA 后双击图标却忘了先开服务），而不是"网络慢"。零构建项目没有文件哈希，cache-first 会带来两个问题：
//   ① 改了代码没生效（旧文件一直命中缓存）；② ES 模块版本错配（新 HTML 配旧模块 → 运行时报错）。
//   network-first 在线时永远是最新、服务没启动时回落缓存，两个问题都不存在；本机请求也没有性能代价。
//
// 版本号约定（CACHE = "dynabook-vN"）：只在「预缓存清单变化」或「需要强制清掉旧缓存」时才 bump；
//   日常改静态资源**不需要** bump——在线时一律走网络，缓存里会自动换成新版本。
//
// 边界（红线 7）：/api/*、/videos/*、/__login、/pair 与带 Range 头的请求不缓存、不调用 respondWith，一律交给浏览器直接走网络。
//   跨域请求与非 GET 不处理；只有 200、同源（basic）且服务器没写 no-store 的响应才写进缓存，404 / 500 永远不进缓存。

const CACHE = "dynabook-v4";
// 预缓存清单：六个装壳页面的骨架 + 各入口模块的静态 import 闭包 + 互动课动态 import 入口的闭包（少一个，离线时整条模块链都实例化失败）。
// 相对路径按 sw.js 的位置解析。addAll 是原子的：任何一个 404 都会让安装失败，所以清单里的文件必须真实存在
// （test/pwa.test.mjs 锁住这两条）。不含视频、不含 /api/。清单变化时记得 bump 上面的 CACHE。
const PRECACHE = [
  "index.html", "style.css", "tokens.css", "shell.css", "shell.js", "app.js", "i18n.js",
  "paper-session.js", "lesson-save.js", "lesson-gravity.js", "lesson-cards.js", "lesson-art.js",
  "course-engine.js", "course-specs.js", "course-art.js",
  "interaction-log.js", "read-back.js", "sketch.js",
  "activity.html", "activity.css", "activity.js", "interact-schema.js", "interact-library.js",
  "lab.html", "lab.css", "lab.js", "map.html", "map.css", "map.js",
  "p0.css", "p0-ui.js", "i18n-p0.js",
  "teacher.html", "teacher.css", "teacher.js", "report.html", "report.css", "report.js",
  "help.html", "help.css", "help.js",
  "icon.svg", "manifest.webmanifest",
  // 入口模块的静态 import 闭包
  "cannon.js", "orbit.js", "graph-view.js", "guide-data.js", "guide-en.js", "p0-validate.js", "roam.js", "timeline-view.js",
  // 互动课的动态 import 入口及其静态 import 闭包：lab.html 的 #chemistry / #history 走 lab.js 里的 import("./seminar.js")，
  // #distance 走 import("./gravity.js")；#gravity 走 cannon.js，是静态 import，已在上一行。离线时 import() 没有网络可走，
  // 入口和闭包少一个，点进课程就只剩「还没存到这台设备上」那句提示（test/pwa.test.mjs 从 lab.js 的动态 import 出发逐层核对）。
  // 不含 rome/*.jpg|png 位图回退图（约 42MB）：默认走 rome/art-*.mjs 里的矢量数据，位图只在 ?romeart=0 时才请求。
  "seminar.js", "solubility.js", "water.js", "rome.js", "republic.js", "gesture.js", "gravity.js",
  "rome/art-render.js", "rome/art.js", "rome/art-s.mjs", "rome/art-dh.mjs",
];
// 连缓存里的 index.html 都没有时的最后兜底：一张自包含的纸墨风小页。它不能依赖任何外部资源，所以颜色只能内联
// （取值与 tokens.css 的 --bg / --paper-2 / --ink / --line-strong 一致）。固定文案，不含任何用户 / 服务端内容。
const OFFLINE = `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dynabook</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;background:#ece8de;color:#1a1a1a;font:16px/1.7 'Microsoft YaHei','PingFang SC','Noto Sans SC',system-ui,sans-serif">
<main style="max-width:560px;text-align:center">
<h1 style="margin:0 0 14px;font:700 34px/1 'Segoe Print','Ink Free',KaiTi,STKaiti,cursive;transform:rotate(-2deg)">Dynabook</h1>
<p style="margin:0">服务没有启动，请先在电脑上双击「启动Dynabook.bat」，再重新打开。<br>The server is not running. Double-click “启动Dynabook.bat” on your computer first.</p>
<p style="margin:18px 0 0"><button onclick="location.reload()" style="min-height:44px;padding:8px 20px;border:1px solid #bdb5a5;border-radius:10px;background:#fbfaf6;color:#1a1a1a;font:inherit;cursor:pointer">重试 / Retry</button></p>
</main></body></html>`;

self.addEventListener("install", (e) => {
  // 预缓存成功后才 skipWaiting：预缓存失败时新版本不会接管，旧版本继续顶班
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  // 清掉所有旧版 dynabook-* 缓存，并立刻接管已打开的页面（不必等它们全部关掉再打开）
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("dynabook-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/videos/") || url.pathname === "/__login" || url.pathname === "/pair" || req.headers.has("range")) return;
  e.respondWith(networkFirst(req, url));
});

// network-first：网络成功就用网络的（顺手写进缓存）；网络失败才回落缓存。导航请求另有两级兜底。
async function networkFirst(req, url) {
  const navigate = req.mode === "navigate";
  // 缓存键：导航请求按「路径」归一（去掉查询串，/ 即 index.html），同一个页面只存一份，离线时 ?foo=1 也能命中
  const key = navigate ? new URL(url.pathname === "/" ? "index.html" : url.pathname, url.origin).href : req.url;
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    // 只有「200 + 同源 + 服务器允许存」的响应才进缓存：带 Cache-Control: no-store 的（局域网口令页）与 404 / 500 一律不存
    if (res.ok && res.status === 200 && res.type === "basic" && !/\bno-store\b/.test(res.headers.get("cache-control") || "")) cache.put(key, res.clone()).catch(() => {});
    return res;
  } catch {
    const hit = await cache.match(key);
    if (hit) return hit;
    if (!navigate) return Response.error();
    const shelf = await cache.match(new URL("index.html", self.location.href).href);   // 没访问过的页面：退回书架
    if (shelf) return shelf;
    return new Response(OFFLINE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}
