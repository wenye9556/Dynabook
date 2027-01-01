// PWA（docs/改造计划-2.md 阶段四 T4.1 / T4.2）回归测试：纯 node，不依赖浏览器。
// 四部分：① 静态事实（sw.js 体量 / 预缓存清单 / apple-touch-icon / help 安装说明 / manifest / 颜色字面值）；
//        ② 用最小假沙箱（stub self / caches / fetch / Response）真跑 sw.js：边界请求不进入缓存逻辑、network-first、离线兜底；
//        ③ 用假 navigator / location 真跑 shell.js：只在 https / localhost / 127.0.0.1 注册；
//        ④ 安装引导：beforeinstallprompt → 壳里的按钮 / 手机细带、prompt、以后再说、appinstalled、help 页挂载点。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), "utf8");
const COLOR = /#[0-9a-fA-F]{8}(?![0-9a-fA-F])|#[0-9a-fA-F]{6}(?![0-9a-fA-F])|#[0-9a-fA-F]{3,4}(?![0-9a-fA-F])|rgba?\(/i;   // 同 shell.test.mjs
const sorted = (a) => [...a].sort();
const PAGES = ["index", "lab", "map", "teacher", "report", "help", "guide", "studio", "discovery"];
const SW_SRC = read("sw.js");
const D1_LIST = [   // 主控 D-1 点名要预缓存的文件
  "index.html", "style.css", "tokens.css", "shell.css", "shell.js", "app.js", "i18n.js",
  "lab.html", "lab.css", "lab.js", "map.html", "map.css", "map.js", "p0.css", "p0-ui.js", "i18n-p0.js",
  "teacher.html", "teacher.css", "teacher.js", "report.html", "report.css", "report.js", "help.html", "help.css", "help.js",
  "icon.svg", "manifest.webmanifest",
];
const LESSON_LIST = [   // 互动课动态 import() 入口（lab.js 里的 seminar.js / gravity.js）及其静态 import 闭包里，r7/lesson-offline 起才进预缓存的文件
  "seminar.js", "solubility.js", "water.js", "rome.js", "republic.js", "gesture.js", "gravity.js",
  "rome/art-render.js", "rome/art.js", "rome/art-s.mjs", "rome/art-dh.mjs",
];
// 静态 import / export … from 的依赖（动态 import( ) 不在此列，由 DYNAMIC_DEP 单独找入口）
const STATIC_DEP = /(?:^|\n)\s*(?:import\s+(?:[^"'`;]*?\sfrom\s+)?|export\s+[^"'`;]*?\sfrom\s+)["']([^"']+)["']/g;
const DYNAMIC_DEP = /\bimport\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
const resolve = (from, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
// 从入口出发收集全部静态依赖（含入口自身）；每条边都记下来，缺的时候能指出是谁引用了谁
function staticClosure(entries) {
  const files = new Set(), edges = [];
  const walk = (f) => {
    if (files.has(f)) return;
    files.add(f);
    for (const [, spec] of read(f).matchAll(STATIC_DEP)) {
      assert.ok(/^\.{1,2}\//.test(spec), `${f} 依赖了非相对路径的模块 ${spec}：预缓存清单按相对路径收录，离线时拿不到`);
      const rel = resolve(f, spec);
      edges.push([f, rel]);
      walk(rel);
    }
  };
  for (const e of entries) walk(e);
  return { files, edges };
}

// ───────── ① 静态事实 ─────────
test("sw.js 是经典 worker 脚本：没有 import / export、不引 workbox、≤150 行", () => {
  const code = SW_SRC.replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");   // 注释里会提到 workbox / import，只看代码
  assert.doesNotMatch(code, /(^|\n)\s*(import|export)\s/m, "SW 不能用模块语法");
  assert.doesNotMatch(code, /workbox|importScripts/, "零依赖手写");
  assert.ok(SW_SRC.split("\n").length <= 150, `sw.js 应 ≤150 行（现 ${SW_SRC.split("\n").length}）`);
  assert.match(SW_SRC, /const CACHE = "dynabook-v\d+"/, "缓存名形如 dynabook-vN");
});

test("九个页面 <head> 里各有一行 apple-touch-icon；PNG 是 180×180；manifest 的 maskable 图标 purpose 正确且文件存在", () => {
  for (const p of PAGES) {
    const html = read(p + ".html"), head = html.slice(0, html.indexOf("</head>"));
    assert.equal((html.match(/<link rel="apple-touch-icon" href="apple-touch-icon\.png">/g) || []).length, 1, `${p}.html 应恰好一行 apple-touch-icon`);
    assert.ok(head.includes('<link rel="apple-touch-icon" href="apple-touch-icon.png">'), `${p}.html 的 apple-touch-icon 应在 <head> 里`);
    assert.ok(head.includes('<link rel="manifest" href="manifest.webmanifest">'), `${p}.html 应引用 manifest`);
    assert.ok(head.includes('href="icon.svg"'), `${p}.html 应引用图标`);
  }
  const png = fs.readFileSync(path.join(PUBLIC, "apple-touch-icon.png"));
  assert.ok(png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && png.toString("ascii", 12, 16) === "IHDR", "是 PNG");
  assert.equal(png.readUInt32BE(16), 180); assert.equal(png.readUInt32BE(20), 180);
  assert.ok(png[25] === 2 || png[25] === 6, "真彩（2 = RGB 无 alpha 通道，6 = RGBA）");
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.ok(manifest.icons.some((i) => i.purpose === "maskable" && fs.existsSync(path.join(PUBLIC, i.src))), "有 purpose: maskable 的图标且文件存在");
  assert.ok(manifest.icons.some((i) => i.purpose === "any" && fs.existsSync(path.join(PUBLIC, i.src))), "有 purpose: any 的图标且文件存在");
  assert.equal(manifest.display, "standalone");
});

test("help.html：新增「装到桌面」一节在「三端与墨水屏」之后，分电脑 / Android / iPhone·iPad 三小段，中英 key 对齐", () => {
  const html = read("help.html");
  const at = (id) => html.indexOf(`id="${id}"`);
  assert.ok(at("devices") < at("install") && at("install") < at("map"), "安装一节应在 devices 之后、map 之前");
  assert.match(html, /<section id="install"[^]*?data-i18n="insPc"[^]*?data-i18n="insAndroid"[^]*?data-i18n="insIos"/);
  assert.match(html, /<div data-shell-install-slot hidden><\/div>/, "安装按钮挂载点默认隐藏（事件可用时由 shell.js 填充）");
  assert.match(html, /<a href="#install" data-i18n="navInstall">/, "页内锚点导航有入口");
  const m = read("help.js").match(/const STR = (\{[^]*?\n\});/);
  assert.ok(m, "help.js 的 STR 字典");
  const STR = vm.runInNewContext("(" + m[1] + ")");
  assert.deepEqual(sorted(Object.keys(STR.zh)), sorted(Object.keys(STR.en)), "中英 key 对齐");
  for (const k of ["navInstall", "installTitle", "installSub", "insPc", "insPcD", "insAndroid", "insAndroidD", "insIos", "insIosD"]) {
    assert.ok(k in STR.zh, `缺中文 key ${k}`);
    assert.doesNotMatch(STR.en[k].replace(/启动Dynabook\.bat/g, ""), /[\u4e00-\u9fff]/, `英文 ${k} 不该有中文（文件名「启动Dynabook.bat」除外）`);
  }
  for (const used of html.matchAll(/data-i18n="([^"]+)"/g)) assert.ok(used[1] in STR.zh, `help.html 用到的 key ${used[1]} 不在 help.js 字典里`);
});

test("shell.css 仍无颜色字面值；安装入口的让位变量与手机细带规则齐备", () => {
  const css = read("shell.css");
  assert.doesNotMatch(css.replace(/\/\*[^]*?\*\//g, ""), COLOR, "shell.css 不得写颜色字面值");
  assert.match(css, /:root\[data-shell-install="1"\] \{ --shell-install-h: 28px; \}/);
  assert.match(css, /padding-bottom: calc\(var\(--shell-tab-h\) \+ var\(--shell-demo-h\) \+ var\(--shell-install-h\) \+ env\(safe-area-inset-bottom\)\)/, "两条细带同时出现时高度相加");
  assert.match(css, /block-size: calc\(var\(--shell-tab-h\) \+ var\(--shell-demo-h\) \+ var\(--shell-install-h\) \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /\.shell-install\.is-strip \.shell-install-btn::before, \.shell-install\.is-strip \.shell-install-x::before \{ content: ""; position: absolute; inset: -17px 0 0; \}/, "细带 28px，但可点区域向上延伸到 44px（27 + 17）；inset 的下 / 左 / 右必须写全，否则伪元素高度为 0");
});

// ───────── ② 最小假沙箱：真跑 sw.js ─────────
// 在 vm 上下文里执行 sw.js：self 指向上下文全局，caches / fetch / Response 全是可编程的 stub。
const ORIGIN = "http://localhost:5178";
function makeSW({ offline = false, status = 200, type = "basic", cacheControl = "", failInstall = false, cachesBefore = [] } = {}) {
  const calls = { fetch: [], put: [], addAll: [], deleted: [], skipWaiting: 0, claim: 0, respondWith: 0 };
  const names = new Set(["dynabook-v4", ...cachesBefore]), store = new Map(), handlers = {};
  class FakeResponse {
    constructor(body, init = {}) { this.body = body; this.status = init.status ?? 200; this.ok = this.status >= 200 && this.status < 300; this.type = "basic"; this.headers = new Map(Object.entries(init.headers || {})); }
    clone() { return new FakeResponse(this.body, { status: this.status, headers: Object.fromEntries(this.headers) }); }
    static error() { const r = new FakeResponse("", { status: 0 }); r.type = "error"; return r; }
  }
  const cache = {
    addAll: async (list) => { calls.addAll = list; if (failInstall) throw new Error("addall 404"); for (const u of list) store.set(new URL(u, ORIGIN).href, "pre:" + u); },
    put: async (k, r) => { calls.put.push(k); store.set(k, r); },
    match: async (k) => store.get(k),
    keys: async () => [...store.keys()],
  };
  const sandbox = {
    location: { origin: ORIGIN, href: ORIGIN + "/sw.js" }, caches: { open: async () => cache, keys: async () => [...names], delete: async (k) => { calls.deleted.push(k); names.delete(k); return true; } },
    fetch: async (req) => { calls.fetch.push(req.url); if (offline) throw new TypeError("Failed to fetch"); const r = new FakeResponse("net:" + req.url, { status, headers: cacheControl ? { "cache-control": cacheControl } : {} }); r.type = type; return r; },
    Response: FakeResponse, URL,
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: () => { calls.skipWaiting++; return Promise.resolve(); },
    clients: { claim: () => { calls.claim++; return Promise.resolve(); } },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SW_SRC, sandbox);
  const fire = (request) => { const ev = { request, respondWith: (p) => { calls.respondWith++; ev.p = p; } }; handlers.fetch(ev); return ev; };
  const respond = async (request) => (await sw.fire(request)).p;   // SW 交给 respondWith 的 promise（没接管时是 undefined）
  const sw = { calls, store, names, handlers, fire, respond, const: (name) => vm.runInContext(name, sandbox) };
  return sw;
}
// 假请求：普通对象（undici 不允许构造 mode: "navigate" 的 Request）；sw.js 只读 method / url / mode / headers
const req = (url, { method = "GET", mode = "cors", headers = {} } = {}) => ({ url, method, mode, headers: new Headers(headers) });
const nav = (u) => req(u, { mode: "navigate" });

test("预缓存清单：不含 /api/ 与 /videos/，清单里的文件都真实存在，覆盖 D-1 点名的文件与入口模块的静态 import 闭包", () => {
  const list = makeSW().const("PRECACHE");
  assert.ok(Array.isArray(list) && list.length >= D1_LIST.length);
  for (const u of list) {
    assert.ok(!/\/?(api|videos)\/|^(https?:)?\/\//.test(u), `${u} 不该是 /api/、/videos/ 或绝对地址`);
    assert.ok(fs.existsSync(path.join(PUBLIC, u)), `预缓存清单里的 ${u} 不存在（addAll 会 404，SW 装不上）`);
  }
  assert.equal(new Set(list).size, list.length, "清单不重复");
  for (const f of D1_LIST) assert.ok(list.includes(f), `D-1 要求预缓存 ${f}`);
  // 入口模块的静态 import 闭包：少一个，离线时整条模块链都实例化失败（动态 import 不在此列，靠运行时缓存）
  const set = new Set(list), missing = [];
  for (const f of list.filter((x) => x.endsWith(".js"))) {
    for (const m of read(f).matchAll(/^\s*import\s+(?:[^"';]*?\sfrom\s+)?["'](\.\/[^"']+)["']/gm)) {
      const rel = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
      if (!set.has(rel)) missing.push(`${f} → ${rel}`);
    }
  }
  assert.deepEqual(missing, [], "以下静态 import 不在预缓存清单里");
});

test("互动课离线：从 lab.js 的动态 import() 入口（seminar.js / gravity.js）与 cannon.js 出发，静态依赖闭包完整且全部在预缓存清单里；位图回退图与视频不进清单，新增体量 ≤ 500KB", () => {
  const list = makeSW().const("PRECACHE"), set = new Set(list);
  // 入口 = lab.js 里每一个动态 import()（上面那条用例的闭包核对只看静态 import，动态 import 的目标以前没人管）+ lab.js 静态 import 的 cannon.js。
  // lab.js 新增动态 import 时这里会先红：要么把新入口和它的闭包加进 sw.js 的 PRECACHE，要么在本用例写明为什么不预缓存。
  const dynamic = [...read("lab.js").matchAll(DYNAMIC_DEP)].map((m) => resolve("lab.js", m[1]));
  assert.deepEqual(sorted(dynamic), ["gravity.js", "seminar.js"], "lab.js 的动态 import() 入口应是 seminar.js 与 gravity.js");
  const { files, edges } = staticClosure(["cannon.js", ...dynamic]);
  for (const f of files) assert.ok(fs.existsSync(path.join(PUBLIC, f)), `闭包里的 ${f} 不存在（离线时 import() 的模块链会实例化失败）`);
  for (const f of LESSON_LIST) assert.ok(files.has(f), `期望清单里的 ${f} 不在课程模块的依赖闭包里：要么课程模块已不再引用它（从清单与 PRECACHE 删掉），要么解析漏了`);
  const missing = edges.filter(([, rel]) => !set.has(rel)).map(([f, rel]) => `${f} → ${rel}`);
  assert.deepEqual(missing, [], "以下依赖不在预缓存清单里：离线时点进课程只剩「还没存到这台设备上」的提示");
  for (const f of LESSON_LIST) assert.ok(set.has(f), `互动课要求预缓存 ${f}`);
  // rome/*.jpg|png 位图回退图（约 42MB）不进预缓存：默认走 rome/art-*.mjs 的矢量数据，离线也够用；视频同理
  for (const u of list) assert.doesNotMatch(u, /\.(png|jpe?g|webp|gif|mp4|webm)$/i, `${u} 是位图 / 视频，不该预缓存`);
  // 体量：新增的课程模块（含两份矢量数据）合计控制在 500KB 以内——原来的 51 项已是 1.1MB，再往里塞大文件装 PWA 时首次下载会明显变慢
  const bytes = LESSON_LIST.reduce((n, f) => n + fs.statSync(path.join(PUBLIC, f)).size, 0);
  assert.ok(bytes <= 500 * 1024, `新增预缓存条目合计 ${bytes} 字节，超过 500KB：要再加东西先停下来算一算`);
});

test("install：预缓存整份清单后才 skipWaiting；预缓存失败则不接管", async () => {
  const sw = makeSW();
  const ev = { waitUntil: (p) => { ev.p = p; } };
  sw.handlers.install(ev);
  await ev.p;
  assert.deepEqual(sw.calls.addAll, sw.const("PRECACHE"));
  assert.equal(sw.calls.skipWaiting, 1);
  for (const u of sw.const("PRECACHE")) assert.ok(sw.store.has(ORIGIN + "/" + u), `install 后 ${u} 应已在缓存`);
  const bad = makeSW({ failInstall: true }), ev2 = { waitUntil: (p) => { ev2.p = p; } };
  bad.handlers.install(ev2);
  await assert.rejects(ev2.p, /404/);
  assert.equal(bad.calls.skipWaiting, 0, "预缓存失败：不能 skipWaiting 抢班");
});

test("activate：删除所有旧版 dynabook-* 缓存、保留当前版、不动别人的缓存，并 clients.claim()", async () => {
  const sw = makeSW({ cachesBefore: ["dynabook-v0", "dynabook-old", "other-app-v1"] });
  const ev = { waitUntil: (p) => { ev.p = p; } };
  sw.handlers.activate(ev);
  await ev.p;
  assert.deepEqual(sw.calls.deleted.sort(), ["dynabook-old", "dynabook-v0"]);
  assert.deepEqual([...sw.names].sort(), ["dynabook-v4", "other-app-v1"]);
  assert.equal(sw.calls.claim, 1);
});

test("边界：/api/*、/videos/*、/__login、/pair、带 Range、非 GET、跨域——根本不调用 respondWith，也不碰 SW 的 fetch 与缓存", async () => {
  const sw = makeSW();
  const cases = [
    req(ORIGIN + "/api/config"), req(ORIGIN + "/api/notebooks/abc?x=1"), req(ORIGIN + "/videos/01-Gravity.mp4"),
    req(ORIGIN + "/__login"), req(ORIGIN + "/pair"), req(ORIGIN + "/__login", { method: "POST" }),
    req(ORIGIN + "/videos/01-Gravity.mp4", { headers: { Range: "bytes=0-100" } }), req(ORIGIN + "/style.css", { headers: { range: "bytes=0-" } }),
    req(ORIGIN + "/api/config", { method: "POST" }), req(ORIGIN + "/index.html", { method: "HEAD" }),
    req("https://cdn.example.com/lib.js"), req("https://other.example.org/api/config"),
  ];
  for (const req of cases) {
    const ev = sw.fire(req);
    assert.ok(!("p" in ev), `${req.method} ${req.url} 不该调用 respondWith`);
  }
  assert.equal(sw.calls.respondWith, 0);
  assert.deepEqual(sw.calls.fetch, [], "这些请求不该经 SW 的 fetch()");
  assert.equal(sw.calls.put.length, 0);
});

test("network-first：网络成功时返回网络响应而不是缓存里的旧内容，并顺手用新响应覆盖缓存", async () => {
  const sw = makeSW();
  sw.store.set(ORIGIN + "/style.css", "stale:style.css");
  const res = await sw.respond(req(ORIGIN + "/style.css"));
  assert.equal(res.body, "net:" + ORIGIN + "/style.css", "返回的是网络上的新内容");
  assert.equal(res.status, 200);
  assert.equal(sw.store.get(ORIGIN + "/style.css").body, res.body, "缓存里换成新响应");
});

test("404 / 500 / 跨域 opaque / 206 / no-store 响应绝不进缓存（但仍原样返回给页面）；no-cache 照常进", async () => {
  for (const [opts, why] of [[{ status: 404 }, "404"], [{ status: 500 }, "500"], [{ status: 0, type: "opaque" }, "opaque"], [{ status: 206 }, "206"],
    [{ cacheControl: "no-store" }, "no-store（局域网口令页）"], [{ cacheControl: "no-store, max-age=0" }, "no-store, max-age=0"]]) {
    const sw = makeSW(opts);
    const res = await sw.respond(req(ORIGIN + "/nope.js"));
    assert.equal(res.status, opts.status ?? 200, why);
    assert.equal(sw.calls.put.length, 0, `${why} 不该写缓存`);
    assert.equal(sw.store.has(ORIGIN + "/nope.js"), false);
  }
});

test("Cache-Control: no-cache（静态文件的默认值）允许进缓存", async () => {
  const sw = makeSW({ cacheControl: "no-cache" });
  await sw.respond(req(ORIGIN + "/style.css"));
  assert.equal(sw.calls.put.length, 1);
  assert.ok(sw.store.get(ORIGIN + "/style.css").body.endsWith("/style.css"));
});

test("离线：网络失败回落缓存（子资源与同路径的导航）；导航按路径归一，?查询串也能命中", async () => {
  const sw = makeSW({ offline: true });
  sw.store.set(ORIGIN + "/style.css", "cached:style.css");
  sw.store.set(ORIGIN + "/map.html", "cached:map.html");
  sw.store.set(ORIGIN + "/index.html", "cached:index.html");
  assert.equal(await (await sw.respond(req(ORIGIN + "/style.css"))), "cached:style.css");
  assert.equal(await (await sw.respond(nav(ORIGIN + "/map.html"))), "cached:map.html", "导航：同路径的缓存");
  assert.equal(await (await sw.respond(nav(ORIGIN + "/map.html?lang=en"))), "cached:map.html", "导航：查询串不影响命中");
  assert.equal(await (await sw.respond(nav(ORIGIN + "/"))), "cached:index.html", "导航：/ 即 index.html");
});

test("离线导航的兜底：没访问过的页面退回缓存的 index.html；连它也没有时返回内联的纸墨风离线页", async () => {
  const sw = makeSW({ offline: true });
  sw.store.set(ORIGIN + "/index.html", "cached:index.html");
  assert.equal(await (await sw.respond(nav(ORIGIN + "/studio.html"))), "cached:index.html");
  const empty = makeSW({ offline: true });
  const res = await (await empty.respond(nav(ORIGIN + "/map.html")));
  assert.equal(typeof res.body, "string");
  assert.match(res.headers.get("Content-Type"), /text\/html/);
  assert.match(res.body, /服务没有启动/);
  assert.match(res.body, /启动Dynabook\.bat/);
  assert.match(res.body, /server is not running/i);
  // 非导航的子资源既没网络也没缓存：返回网络错误（与没有 SW 时一致），不伪造内容
  assert.equal((await (await empty.respond(req(ORIGIN + "/fall.js")))).type, "error");
});

test("在线时导航到 / 只存一份（键归一到 index.html）；一轮在线访问后缓存里没有任何 /api/ 或 /videos/ 条目", async () => {
  const sw = makeSW();
  await sw.respond(nav(ORIGIN + "/?onboard=1"));
  await sw.respond(nav(ORIGIN + "/map.html"));
  await sw.respond(nav(ORIGIN + "/"));
  sw.fire(req(ORIGIN + "/api/config"));
  sw.fire(req(ORIGIN + "/videos/01-Gravity.mp4"));
  const keys = [...sw.store.keys()];
  assert.ok(keys.includes(ORIGIN + "/index.html") && !keys.includes(ORIGIN + "/?onboard=1") && !keys.includes(ORIGIN + "/"), "导航按路径归一到 index.html");
  assert.ok(keys.includes(ORIGIN + "/map.html"));
  assert.ok(keys.every((k) => !/\/(api|videos)\//.test(k)), `缓存里不该有 API / 视频条目：${keys.join(", ")}`);
});

// ───────── 最小假 DOM（只实现 shell.js 用到的部分；③ ④ 共用）─────────
const kebab = (k) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
class FNode {
  constructor() { this.parentNode = null; this.childNodes = []; this.nodeType = 1; this.text = ""; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get textContent() { return this.nodeType === 3 ? this.text : this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(v) { for (const c of [...this.childNodes]) c.remove(); this.text = ""; if (v !== "") this.append(String(v)); }   // 只有元素会走到这里
  append(...nodes) { for (let n of nodes) { if (!(n instanceof FNode)) n = new FText(String(n)); n.remove(); n.parentNode = this; this.childNodes.push(n); } }
  prepend(...nodes) { for (const n of nodes.slice().reverse()) { if (!(n instanceof FNode)) n = new FText(String(n)); n.remove(); n.parentNode = this; this.childNodes.unshift(n); } }
  remove() { if (this.parentNode) { this.parentNode.childNodes = this.parentNode.childNodes.filter((c) => c !== this); this.parentNode = null; } }
  replaceChildren(...nodes) { for (const c of [...this.childNodes]) c.remove(); this.append(...nodes); }
  focus() {}
}
class FText extends FNode { constructor(t) { super(); this.nodeType = 3; this.text = String(t); } }
function matches(el, sel) {
  // 支持：标签 / .类 / #id / [attr] / [attr="v"] / [attr^="v"] 的复合选择器、后代组合器（空格）、逗号分组
  const compound = (node, s) => {
    let rest = s, ok = true;
    while (rest && ok) {
      let m;
      if ((m = rest.match(/^[a-zA-Z][\w-]*/))) ok = node.tagName === m[0].toUpperCase();
      else if ((m = rest.match(/^\.([\w-]+)/))) ok = node.classList.contains(m[1]);
      else if ((m = rest.match(/^#([\w-]+)/))) ok = node.id === m[1];
      else if ((m = rest.match(/^\[([\w-]+)(\^?=)"?([^"\]]*)"?\]/))) { const v = node.getAttribute(m[1]); ok = v !== null && (m[2] === "=" ? v === m[3] : v.startsWith(m[3])); }
      else if ((m = rest.match(/^\[([\w-]+)\]/))) ok = node.hasAttribute(m[1]);
      else throw new Error("测试假 DOM 不支持选择器：" + sel);
      if (ok) rest = rest.slice(m[0].length);
    }
    return ok && !rest;
  };
  const chain = (node, parts, i) => {   // 从右往左：最后一段匹配自己，前面的段依次匹配某个祖先
    if (!compound(node, parts[i])) return false;
    for (i--; i >= 0; i--) {
      for (node = node.parentNode; node && !(node instanceof FElement && compound(node, parts[i])); node = node.parentNode);
      if (!node) return false;
    }
    return true;
  };
  for (const one of sel.split(",")) if (chain(el, one.trim().split(/\s+/), one.trim().split(/\s+/).length - 1)) return true;
  return false;
}
class FElement extends FNode {
  constructor(tag) { super(); this.nodeType = 1; this.tagName = tag.toUpperCase(); this.attrs = new Map(); }
  get className() { return this.getAttribute("class") || ""; } set className(v) { this.setAttribute("class", v); }
  get id() { return this.getAttribute("id") || ""; } set id(v) { this.setAttribute("id", v); }
  get lang() { return this.getAttribute("lang") || ""; } set lang(v) { this.setAttribute("lang", v); }
  get classList() { const c = this.className.split(/\s+/).filter(Boolean), self = this; return { contains: (x) => c.includes(x), add: (x) => { if (!c.includes(x)) c.push(x); self.setAttribute("class", c.join(" ")); }, remove: (x) => self.setAttribute("class", c.filter((y) => y !== x).join(" ")) }; }
  get dataset() { const self = this; return new Proxy({}, { get: (_, k) => self.getAttribute("data-" + kebab(k)), set: (_, k, v) => (self.setAttribute("data-" + kebab(k), String(v)), true) }); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  querySelectorAll(sel) { const out = []; const walk = (el) => { for (const c of el.children) { if (matches(c, sel)) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { let el = this; while (el instanceof FElement) { if (matches(el, sel)) return el; el = el.parentNode; } return null; }
}

// 每个场景重新执行一次 shell.js（查询串让 Node 当作新模块），globals 换成该场景的假 navigator / location。
async function fresh({ protocol = "http:", hostname = "localhost", search = "", register = () => Promise.resolve({}), page = "map", helpSlot = false } = {}) {
  const html = new FElement("html"), body = new FElement("body");
  html.lang = "zh-CN"; html.append(body); body.dataset.page = page;
  if (helpSlot) { const slot = new FElement("div"); slot.setAttribute("data-shell-install-slot", ""); slot.setAttribute("hidden", ""); body.append(slot); }
  const storage = new Map(), docL = {}, winL = {}, observers = [], registered = [];
  const document = {
    documentElement: html, body, activeElement: null,
    createElement: (t) => new FElement(t), createElementNS: (_ns, t) => new FElement(t), createTextNode: (t) => new FText(t),
    getElementById: (id) => html.querySelector("#" + id), querySelectorAll: (sel) => html.querySelectorAll(sel), querySelector: (sel) => html.querySelector(sel),
    addEventListener: (type, fn) => (docL[type] ||= []).push(fn),
  };
  Object.assign(globalThis, {
    document,
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    MutationObserver: class { constructor(cb) { this.cb = cb; } observe(target, opts) { observers.push({ target, opts, cb: this.cb }); } },
    fetch: async () => ({ ok: true, json: async () => ({ mock: false }) }),
    addEventListener: (type, fn) => (winL[type] ||= []).push(fn),
    location: { protocol, hostname, search, href: `${protocol}//${hostname}:5178/${search}` },
  });
  const navigatorLike = register ? { serviceWorker: { register: (url) => { registered.push(url); return register(url); } } } : {};
  Object.defineProperty(globalThis, "navigator", { value: navigatorLike, configurable: true, writable: true });
  const mod = await import(`../public/shell.js?sw=${Date.now()}-${Math.random()}`);
  const s = { mod, html, body, storage, docL, winL, observers, registered, shell: () => html.querySelector("#shell"), tick: () => new Promise((r) => setTimeout(r, 0)) };
  s.emit = async (type, ev) => { for (const fn of winL[type] || []) fn(ev); await s.tick(); };
  return s;
}
const click = (s, el) => { for (const fn of s.docL.click || []) fn({ target: el }); };
const bipp = (outcome) => {   // 合成的 beforeinstallprompt 事件
  const e = { prevented: false, prompts: 0, preventDefault() { e.prevented = true; }, prompt() { e.prompts++; }, userChoice: Promise.resolve({ outcome, platform: "web" }) };
  return e;
};
const slotInstall = (s) => s.shell()?.querySelector(".shell-slot .shell-install") || null;

// ───────── ③ Service Worker 注册 ─────────
test("SW 只在 https / localhost / 127.0.0.1 注册；局域网 http、?nosw=1、浏览器不支持时不注册", async () => {
  for (const [protocol, hostname, search] of [["https:", "dynabook.example.com", ""], ["http:", "localhost", ""], ["http:", "127.0.0.1", "?lang=en"], ["https:", "127.0.0.1", ""]]) {
    assert.deepEqual((await fresh({ protocol, hostname, search })).registered, ["sw.js"], `${protocol}//${hostname}${search} 应注册`);
  }
  for (const [protocol, hostname, search] of [["http:", "192.168.2.106", ""], ["http:", "10.0.0.5", ""], ["http:", "dynabook.example.com", ""], ["http:", "localhost", "?nosw=1"], ["https:", "localhost", "?a=1&nosw=1"], ["file:", "localhost", ""]]) {
    assert.deepEqual((await fresh({ protocol, hostname, search })).registered, [], `${protocol}//${hostname}${search} 不应注册`);
  }
  assert.deepEqual((await fresh({ register: null })).registered, [], "navigator.serviceWorker 不存在时静默");
});

test("注册失败不向外抛（.catch 吞掉）：壳照常渲染", async () => {
  const errors = [];
  const onReject = (e) => errors.push(e);
  process.on("unhandledRejection", onReject);
  const s = await fresh({ register: () => Promise.reject(new Error("sw.js 404")) });
  await new Promise((r) => setTimeout(r, 20));
  process.off("unhandledRejection", onReject);
  assert.deepEqual(errors, [], "注册被拒不能变成未处理的 rejection");
  assert.ok(s.shell(), "壳照常渲染");
});

// ───────── ④ 安装引导 ─────────
test("beforeinstallprompt 之前壳里没有安装入口；事件到来后 preventDefault 并暂存，挂载点与手机细带各渲染一枚「安装到桌面」+「以后再说」", async () => {
  const s = await fresh({ page: "teacher" });
  assert.equal(s.shell().querySelector(".shell-install"), null, "默认没有安装入口");
  assert.equal(s.html.getAttribute("data-shell-install"), null);
  const e = bipp("accepted");
  await s.emit("beforeinstallprompt", e);
  assert.equal(e.prevented, true, "拦下浏览器自己的小横幅");
  assert.equal(s.html.getAttribute("data-shell-install"), "1", "手机：页面要为细带让位");
  const all = s.shell().querySelectorAll(".shell-install");
  assert.equal(all.length, 2, "壳里恰好两枚：挂载点里一枚、手机细带一枚");
  const slot = s.shell().querySelector(".shell-slot .shell-install"), strip = s.shell().querySelector(".shell-install.is-strip");
  assert.ok(slot.classList.contains("is-slot"), "挂载点里的那一枚（<div data-shell-slot> 内）");
  assert.ok(strip.classList.contains("is-strip"), "手机细带那一枚");
  assert.notEqual(slot, strip);
  for (const c of [slot, strip]) {
    assert.equal(c.querySelector(".shell-install-txt").textContent, "安装到桌面");
    assert.equal(c.querySelector(".shell-install-txt-s").textContent, "安装", "收起态用短字");
    assert.ok(c.querySelector(".shell-install-btn svg") && c.querySelector(".shell-install-x svg"), "内联 SVG 图标");
    assert.equal(c.querySelector(".shell-install-btn").getAttribute("type"), "button");
    assert.equal(c.querySelector(".shell-install-x").getAttribute("aria-label"), "以后再说");
  }
  assert.equal(s.storage.get("dyna.installDismissed"), undefined, "还没拒绝过");
});

test("点「安装到桌面」调用 prompt()（只调一次），入口随即撤掉；接受后不记为拒绝", async () => {
  const s = await fresh(), e = bipp("accepted");
  await s.emit("beforeinstallprompt", e);
  const btn = slotInstall(s).querySelector(".shell-install-btn");
  click(s, btn); click(s, btn);
  await s.tick(); await s.tick();
  assert.equal(e.prompts, 1);
  assert.equal(s.shell().querySelector(".shell-install"), null, "安装中 / 已装：入口撤掉");
  assert.equal(s.html.getAttribute("data-shell-install"), null);
  assert.notEqual(s.storage.get("dyna.installDismissed"), "1");
});

test("点「以后再说」：记到 localStorage['dyna.installDismissed']=1，壳里不再展示；事件再来也不出，但 help 页挂载点里仍有按钮", async () => {
  const s = await fresh({ page: "help", helpSlot: true }), e = bipp("accepted");
  const helpSlot = s.body.querySelector("[data-shell-install-slot]");
  assert.equal(helpSlot.querySelector(".shell-install"), null, "事件没来：挂载点里是空的");
  await s.emit("beforeinstallprompt", e);
  assert.ok(helpSlot.querySelector(".shell-install.is-inline .shell-install-btn"), "help 页：事件可用就有一枚");
  assert.equal(helpSlot.hasAttribute("hidden"), false);
  assert.equal(helpSlot.querySelector(".shell-install-x"), null, "help 页那一枚没有 ✕");
  click(s, slotInstall(s).querySelector(".shell-install-x"));
  await s.tick();
  assert.equal(s.storage.get("dyna.installDismissed"), "1");
  assert.equal(s.shell().querySelector(".shell-install"), null, "壳里不再展示");
  assert.equal(s.html.getAttribute("data-shell-install"), null);
  const e2 = bipp("accepted");
  await s.emit("beforeinstallprompt", e2);
  assert.equal(s.shell().querySelector(".shell-install"), null, "拒绝过：事件再来也不追着问");
  assert.ok(helpSlot.querySelector(".shell-install.is-inline .shell-install-btn"), "但 help 页的那一枚还在（拒绝过的人仍有路可走）");
  click(s, helpSlot.querySelector(".shell-install-btn"));
  await s.tick(); await s.tick();
  assert.equal(e2.prompts, 1, "help 页的按钮同样能调起安装");
  assert.equal(helpSlot.querySelector(".shell-install"), null, "调起后挂载点清空");
  assert.equal(helpSlot.hasAttribute("hidden"), true);
});

test("在浏览器的弹窗里点了取消 = 以后再说；appinstalled 后入口移除", async () => {
  const s = await fresh(), e = bipp("dismissed");
  await s.emit("beforeinstallprompt", e);
  click(s, slotInstall(s).querySelector(".shell-install-btn"));
  await s.tick(); await s.tick();
  assert.equal(s.storage.get("dyna.installDismissed"), "1", "原生弹窗取消 → 记为以后再说");
  const s2 = await fresh();
  await s2.emit("beforeinstallprompt", bipp("accepted"));
  assert.ok(slotInstall(s2), "前置：入口在");
  await s2.emit("appinstalled", {});
  assert.equal(s2.shell().querySelector(".shell-install"), null);
  assert.equal(s2.html.getAttribute("data-shell-install"), null);
});

test("prompt() 抛错或 userChoice 拒绝：不向外抛、不留未处理的 rejection，也不误记为拒绝", async () => {
  const errors = [];
  const onReject = (e) => errors.push(e);
  process.on("unhandledRejection", onReject);
  const s = await fresh(), throws = bipp("accepted");
  throws.prompt = () => { throw new Error("InvalidStateError"); };
  await s.emit("beforeinstallprompt", throws);
  click(s, slotInstall(s).querySelector(".shell-install-btn"));
  await s.tick(); await s.tick();
  assert.equal(s.shell().querySelector(".shell-install"), null, "不可用的事件：入口撤掉");
  assert.notEqual(s.storage.get("dyna.installDismissed"), "1", "没点过「以后再说」就不记");
  const s2 = await fresh(), rejects = bipp("accepted");
  // 点击之后再拒绝（真实事件不会在挂处理前就拒绝）。不能写成「5 毫秒后拒绝」的计时器：机器忙时渲染超过 4 毫秒，拒绝就跑到了点击前面，
  // 这条用例会偶发失败（8 路并行复现过 1/32）；断言不变。
  let rejectChoice;
  rejects.userChoice = new Promise((_, rej) => { rejectChoice = rej; });
  await s2.emit("beforeinstallprompt", rejects);
  click(s2, slotInstall(s2).querySelector(".shell-install-btn"));
  rejectChoice(new Error("boom"));
  await s2.tick(); await s2.tick();
  process.off("unhandledRejection", onReject);
  assert.deepEqual(errors, []);
  assert.notEqual(s2.storage.get("dyna.installDismissed"), "1");
});

test("语言跟随 <html lang>：安装入口中英双份；沉浸态不装壳时不渲染，切回装壳页后入口在", async () => {
  const s = await fresh({ page: "immersive-notebook" });
  await s.emit("beforeinstallprompt", bipp("accepted"));
  assert.equal(s.shell(), null, "沉浸态不装壳，也就没有壳内入口");
  s.mod.setShell("map");
  assert.ok(slotInstall(s), "切回装壳页：入口在");
  s.html.lang = "en";
  for (const o of s.observers.filter((o) => o.target === s.html)) o.cb([]);
  const slot = slotInstall(s);
  assert.equal(slot.querySelector(".shell-install-txt").textContent, "Install app");
  assert.equal(slot.querySelector(".shell-install-txt-s").textContent, "Install");
  assert.equal(slot.querySelector(".shell-install-x").getAttribute("aria-label"), "Not now");
  s.html.lang = "zh-CN";
  for (const o of s.observers.filter((o) => o.target === s.html)) o.cb([]);
  assert.equal(slotInstall(s).querySelector(".shell-install-txt").textContent, "安装到桌面");
});
