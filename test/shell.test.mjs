// 应用壳（docs/改造计划-2.md 阶段二 T2.1 / T2.2）回归测试：纯 node，不依赖浏览器。
// 两部分：① 静态事实（各页 data-page / 引入 / 导航去重 / 颜色字面值 / 体量）；② 用一个最小假 DOM 真跑 shell.js，
// 断言入口顺序、当前页不是链接、report 无高亮、沉浸态不装壳、语言跟随 <html lang>、折叠默认值与记忆、演示徽标。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const read = (f) => fs.readFileSync(path.join(PUBLIC, f), "utf8");
const SHELLED = { "index.html": "learn", "lab.html": "lab", "map.html": "map", "teacher.html": "teacher", "report.html": "report", "help.html": "help" };
const IMMERSIVE = { "guide.html": "immersive-guide", "studio.html": "immersive-studio", "discovery.html": "immersive-discovery" };
const dataPage = (html) => html.match(/<body[^>]*\sdata-page="([^"]+)"/)?.[1];
// 断言「引没引入 / 还有没有」时只看真实标记：HTML 注释里会提到 shell.js、「回到书架」这些词，不能被注释误伤
const noComments = (s) => s.replace(/<!--[^]*?-->/g, "");
const code = (f) => noComments(typeof f === "string" && f.includes("<") ? f : read(f));
const hasShell = (file) => /shell\.(?:css|js)/.test(code(file)) || /from\s+"\.\/shell\.js"/.test(code(file.replace(/\.html$/, ".js")));
// 颜色字面值：#rgb / #rgba / #rrggbb / #rrgbaa / rgb() / rgba()。用「后面不再跟十六进制字符」收尾，避免把 #feedback 这类 ID 选择器误判成颜色。
const COLOR = /#[0-9a-fA-F]{8}(?![0-9a-fA-F])|#[0-9a-fA-F]{6}(?![0-9a-fA-F])|#[0-9a-fA-F]{3,4}(?![0-9a-fA-F])|rgba?\(/i;

// ───────── ① 静态事实 ─────────
test("六个装壳页都声明 data-page，且引入了 shell.js 与 shell.css", () => {
  for (const [file, page] of Object.entries(SHELLED)) {
    const html = code(file);
    assert.equal(dataPage(html), page, `${file} 的 data-page 应为 ${page}`);
    assert.match(html, /shell\.css/, `${file} 应引入 shell.css`);
    assert.ok(hasShell(file), `${file} 应引入 shell.js`);
  }
});

test("五个沉浸页 / 态不引入壳：guide / studio / discovery 没有 shell.js；lab 与 index 的课程 / 笔记本态走 immersive-*", () => {
  for (const [file, page] of Object.entries(IMMERSIVE)) {
    const html = code(file);
    assert.equal(dataPage(html), page, `${file} 的 data-page 应为 ${page}`);
    assert.doesNotMatch(html, /shell\.(?:css|js)/, `${file} 不应引入壳`);
    assert.doesNotMatch(read(file.replace(/\.html$/, ".js")), /shell\.js/, `${file} 的脚本不应 import 壳`);
    assert.match(html, /<header>[^]*?<a[^>]*href="\/"[^>]*>/, `${file} 左上角应有返回书架的链接`);   // header 里第一个链接即「‹ 返回」
  }
  assert.match(read("lab.js"), /immersive-lab/, "lab.js 应把课程进行中切到 immersive-lab");
  assert.match(read("app.js"), /immersive-notebook/, "app.js 应在打开笔记本后切到 immersive-notebook");
  assert.match(read("app.js"), /data-page|dataset\.page/, "app.js 应在合上笔记本后切回 learn");
});

test("lab.html 同时支持选课态与课程态：无 hash 是卡片选择页，#gravity 等四个 hash 直接进课程", () => {
  const html = read("lab.html"), js = read("lab.js");
  assert.match(html, /id="picker"/); assert.match(html, /id="pickerGrid"/);
  assert.match(html, /<article>[^]*?<h1>/, "课程区（含课题 h1）应保留");
  assert.match(js, /\^#\(gravity\|chemistry\|history\|distance\)\$/, "四个课程 hash 判定为课程进行中");
  assert.match(js, /setShell\(inLesson\?"immersive-lab":"lab"\)/);
  assert.match(js, /card\.href="#"\+id/, "课程卡整卡可点，进入对应 hash");
  assert.match(js, /离线可用/, "课程卡带「离线可用」标记");
  // 课程名与一句话逐字来自 lab.js 的 lessons（say() 机制），选课卡不得另写一份
  assert.match(js, /lessons\.forEach\(\(\[id,name,question\],i\)/);
});

test("shell.js 导出 renderShell / setShell，入口顺序为 学习 / 互动课 / 地图 / 教师 / 帮助", () => {
  const js = read("shell.js");
  assert.match(js, /export function renderShell\(\)/); assert.match(js, /export function setShell\(mode\)/);
  assert.match(js, /\["learn", "index\.html"\], \["lab", "lab\.html"\], \["map", "map\.html"\], \["teacher", "teacher\.html"\], \["help", "help\.html"\]/);
  assert.match(js, /"report"/, "report 在装壳名单里"); assert.doesNotMatch(js, /\["report"/, "report 不进主导航（无高亮项）");
  assert.match(js, /immersive-/);
  // 体量：壳要薄
  assert.ok(js.split("\n").length <= 250, `shell.js 应 ≤250 行（现 ${js.split("\n").length}）`);
  assert.ok(read("shell.css").split("\n").length <= 350, "shell.css 应 ≤350 行");
});

test("导航去重：装了壳的页面不再保留第二套导航", () => {
  const index = code("index.html");
  assert.doesNotMatch(index, /shelf-map-link|shelf-help-link/, "书架头部的「学习地图」「使用帮助」已进壳");
  for (const f of ["map.html", "teacher.html", "report.html"]) assert.doesNotMatch(code(f), /class="topnav"|class="brand"/, `${f} 顶栏的 .brand / .topnav 应移除`);
  assert.doesNotMatch(code("help.html"), /回到书架|class="brand"/, "帮助页不再有回书架的重复入口");
  assert.doesNotMatch(code("index.html") + read("style.css"), /shelf-map-link|shelf-help-link/);
  assert.match(index, /id="btnTrash"[^]*?id="sortSel"/, "「最近删除」「排序」收进「整理」菜单（app.js 仍按 id 找到它们）");
});

test("shell.css 不含颜色字面值；全站 CSS 的颜色字面值仍只在 tokens.css；页面内联样式也不写颜色", () => {
  const files = fs.readdirSync(PUBLIC).filter((f) => f.endsWith(".css"));
  const offenders = files.filter((f) => f !== "tokens.css" && COLOR.test(read(f).replace(/\/\*[^]*?\*\//g, "")));
  assert.deepEqual(offenders, [], "除 tokens.css 外的样式表不得写颜色字面值");
  assert.match(read("shell.css").trimStart(), /^@import url\("tokens\.css"\);/, "shell.css 首行应 @import tokens.css");
  // 页面里的内联 <style> 与 style="" 属性也是样式：第一轮只查了 *.css，漏掉了它们（discovery.html 里曾藏着 #bbb / white / black）
  const NAMED = /:\s*(?:white|black|red|blue|gray|grey|yellow|green|orange)\b/i;
  const strip = (css) => css.replace(/\/\*[^]*?\*\//g, "");
  const inlineOffenders = [];
  for (const f of fs.readdirSync(PUBLIC).filter((x) => x.endsWith(".html"))) {
    const html = read(f);
    const styles = [...html.matchAll(/<style[^>]*>([^]*?)<\/style>/g)].map((m) => strip(m[1]));
    const attrs = [...html.matchAll(/\sstyle="([^"]*)"/g)].map((m) => m[1]);
    if ([...styles, ...attrs].some((css) => COLOR.test(css) || NAMED.test(css))) inlineOffenders.push(f);
  }
  assert.deepEqual(inlineOffenders, [], "页面内联 <style> 与 style 属性不得写颜色字面值或颜色名");
});

// ───────── ② 最小假 DOM：真跑 shell.js ─────────
// 只实现 shell.js 用到的属性与方法；文本一律经 textContent / createTextNode。
const kebab = (k) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
class FNode { constructor() { this.parentNode = null; this.childNodes = []; this.nodeType = 1; } }
class FText extends FNode { constructor(t) { super(); this.nodeType = 3; this.textContent = String(t); } }
function matches(el, sel) {
  let rest = sel, m;
  while (rest) {
    if ((m = rest.match(/^[a-zA-Z][\w-]*/))) { if (el.tagName !== m[0].toUpperCase()) return false; }
    else if ((m = rest.match(/^\.([\w-]+)/))) { if (!el.classList.contains(m[1])) return false; }
    else if ((m = rest.match(/^#([\w-]+)/))) { if (el.id !== m[1]) return false; }
    else if ((m = rest.match(/^\[([\w-]+)(\^?=)"?([^"\]]*)"?\]/))) { const v = el.getAttribute(m[1]); if (v === null || (m[2] === "=" ? v !== m[3] : !v.startsWith(m[3]))) return false; }
    else if ((m = rest.match(/^\[([\w-]+)\]/))) { if (!el.hasAttribute(m[1])) return false; }
    else throw new Error("测试假 DOM 不支持选择器：" + sel);
    rest = rest.slice(m[0].length);
  }
  return true;
}
class FElement extends FNode {
  constructor(tag) { super(); this.tagName = tag.toUpperCase(); this.attributes = new Map(); this.listeners = {}; }
  get className() { return this.getAttribute("class") || ""; } set className(v) { this.setAttribute("class", v); }
  get id() { return this.getAttribute("id") || ""; } set id(v) { this.setAttribute("id", v); }
  get lang() { return this.getAttribute("lang") || ""; } set lang(v) { this.setAttribute("lang", v); }
  get dataset() {
    const self = this;
    return new Proxy({}, { get: (_, k) => self.getAttribute("data-" + kebab(k)), set: (_, k, v) => (self.setAttribute("data-" + kebab(k), String(v)), true) });
  }
  get classList() { const c = this.className.split(/\s+/).filter(Boolean); return { contains: (x) => c.includes(x), add: (x) => (c.includes(x) || c.push(x), void (this.className = c.join(" "))), remove: (x) => (this.className = c.filter((y) => y !== x).join(" ")) }; }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  hasAttribute(k) { return this.attributes.has(k); }
  removeAttribute(k) { this.attributes.delete(k); }
  get textContent() { return this.childNodes.map((n) => (n.nodeType === 3 ? n.textContent : n.textContent)).join(""); }
  set textContent(v) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; if (v !== "") this.append(v); }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  append(...nodes) { for (let n of nodes) { if (!(n instanceof FNode)) n = new FText(n); n.parentNode?.removeChild(n); n.parentNode = this; this.childNodes.push(n); } }
  prepend(...nodes) { for (const n of nodes.slice().reverse()) { if (!(n instanceof FNode)) this.append(new FText(n)); else { n.parentNode?.removeChild(n); n.parentNode = this; this.childNodes.unshift(n); } } }
  removeChild(n) { this.childNodes = this.childNodes.filter((c) => c !== n); n.parentNode = null; }
  remove() { this.parentNode?.removeChild(this); }
  querySelectorAll(sel) { const out = []; const walk = (el) => { for (const c of el.children) { if (matches(c, sel)) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { let el = this; while (el instanceof FElement) { if (matches(el, sel)) return el; el = el.parentNode; } return null; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
}
let width = 1440;
const storage = new Map(), docListeners = {}, mmListeners = [], observers = [];
const html = new FElement("html"), body = new FElement("body");
html.lang = "zh-CN"; html.append(body);
const byId = (id) => { const find = (el) => { for (const c of el.children) { if (c.id === id) return c; const r = find(c); if (r) return r; } return null; }; return find(html); };
const document = {
  documentElement: html, body, activeElement: null,
  createElement: (t) => new FElement(t), createElementNS: (_ns, t) => new FElement(t), createTextNode: (t) => new FText(t),
  getElementById: byId, querySelectorAll: (sel) => html.querySelectorAll(sel), querySelector: (sel) => html.querySelector(sel),
  addEventListener: (type, fn) => (docListeners[type] ||= []).push(fn),
};
Object.assign(globalThis, {
  document,
  localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
  matchMedia: (q) => ({ matches: q.includes("1280") ? width >= 1280 : width <= 768, addEventListener: (_t, fn) => mmListeners.push(fn) }),
  MutationObserver: class { constructor(cb) { this.cb = cb; } observe(target, opts) { observers.push({ target, opts, cb: this.cb }); } },
});
let fetchImpl = async () => ({ ok: true, json: async () => ({ mock: false }) });
globalThis.fetch = (...a) => fetchImpl(...a);
const shell = await import("../public/shell.js");
const { renderShell, setShell } = shell;
const shellEl = () => byId("shell");
const navLinks = () => shellEl()?.querySelectorAll(".shell-item") || [];
const labels = () => navLinks().map((a) => a.querySelector(".shell-txt").textContent);
const tick = () => new Promise((r) => setTimeout(r, 0));
const resize = (w) => { width = w; for (const fn of mmListeners) fn(); };

test("装壳页：五个入口按规格顺序；当前项 aria-current 且不带 href（不自跳转）", () => {
  for (const page of ["learn", "lab", "map", "teacher", "help"]) {
    const el = setShell(page);
    assert.ok(el && el === shellEl(), `${page} 应装壳`);
    assert.deepEqual(labels(), ["学习", "互动课", "地图", "教师", "帮助"]);
    assert.deepEqual(navLinks().map((a) => a.getAttribute("href")), page === "learn" ? [null, "lab.html", "map.html", "teacher.html", "help.html"]
      : page === "lab" ? ["index.html", null, "map.html", "teacher.html", "help.html"]
      : page === "map" ? ["index.html", "lab.html", null, "teacher.html", "help.html"]
      : page === "teacher" ? ["index.html", "lab.html", "map.html", null, "help.html"]
      : ["index.html", "lab.html", "map.html", "teacher.html", null]);
    const cur = navLinks().filter((a) => a.getAttribute("aria-current") === "page");
    assert.deepEqual(cur.map((a) => a.querySelector(".shell-txt").textContent), [labels()[["learn", "lab", "map", "teacher", "help"].indexOf(page)]]);
    assert.equal(cur[0].getAttribute("href"), null, "当前页不渲染为链接");
    assert.equal(shellEl().querySelector("nav").getAttribute("aria-label"), "主导航");
    assert.ok(navLinks().every((a) => a.querySelector("svg")?.getAttribute("aria-hidden") === "true"), "图标 aria-hidden，语义靠文字");
  }
  assert.equal(shellEl().querySelectorAll(".shell").length, 0, "重复调用不产生第二个壳");
});

test("report 装壳但无高亮项；品牌在当前页也不是链接", () => {
  setShell("report");
  assert.ok(shellEl(), "report 应装壳");
  assert.equal(navLinks().filter((a) => a.hasAttribute("aria-current")).length, 0, "report 不进主导航");
  assert.equal(shellEl().querySelector(".shell-brand").getAttribute("href"), "index.html");
  setShell("learn");
  assert.equal(shellEl().querySelector(".shell-brand").getAttribute("href"), null, "书架页的品牌不指向自己");
});

test("沉浸态与未声明页不装壳：从装壳页切过去时壳被移除", () => {
  for (const mode of ["immersive-notebook", "immersive-lab", "immersive-guide", "immersive-studio", "immersive-discovery", "", "studio", "guide", "discovery"]) {
    assert.ok(setShell("map"), "前置：先装壳");
    assert.equal(setShell(mode), null, `${mode || "(空)"} 不应装壳`);
    assert.equal(shellEl(), null, `${mode || "(空)"} 切换后壳应被移除`);
    assert.equal(html.getAttribute("data-shell-demo"), null);
    assert.equal(html.getAttribute("data-shell"), null);
  }
});

test("壳监听 <body data-page>：页面脚本只改属性也会装卸壳（app.js / lab.js 不必 import）", () => {
  setShell("learn");
  const obs = observers.find((o) => o.target === body);
  assert.ok(obs, "应监听 body");
  assert.deepEqual(obs.opts, { attributes: true, attributeFilter: ["data-page"] });
  body.dataset.page = "immersive-notebook"; obs.cb([]);   // 模拟 app.js 打开笔记本后的属性变更
  assert.equal(shellEl(), null);
  body.dataset.page = "learn"; obs.cb([]);
  assert.ok(shellEl(), "合上笔记本后壳装回");
});

test("语言取 <html lang>：英文时标签 / aria-label 双份切换，且不重建 DOM", () => {
  setShell("map");
  const before = navLinks()[0];
  assert.deepEqual(labels(), ["学习", "互动课", "地图", "教师", "帮助"]);
  const langObs = observers.find((o) => o.target === html);
  assert.deepEqual(langObs.opts, { attributes: true, attributeFilter: ["lang"] });
  html.lang = "en"; langObs.cb([]);
  assert.deepEqual(labels(), ["Learn", "Lessons", "Map", "Teacher", "Help"]);
  assert.equal(navLinks()[0], before, "换文案不重建元素（不丢焦点）");
  assert.equal(shellEl().querySelector("nav").getAttribute("aria-label"), "Main navigation");
  assert.equal(shellEl().querySelector(".shell-fold").getAttribute("aria-label"), "Collapse navigation");
  html.lang = "en-US"; langObs.cb([]);
  assert.equal(labels()[0], "Learn", "en 开头都算英文");
  html.lang = "zh-CN"; langObs.cb([]);
  assert.equal(labels()[0], "学习");
});

test("折叠：电脑 ≥1280 默认展开、平板 769–1279 默认收起；手动切换记到 localStorage['dyna.shell'] 后以记忆为准", () => {
  storage.clear();
  resize(1440); setShell("map");
  assert.equal(html.dataset.shellOpen, "1", "1440 默认展开");
  assert.equal(shellEl().querySelector(".shell-fold").getAttribute("aria-label"), "收起导航");
  assert.equal(shellEl().querySelector(".shell-fold").getAttribute("aria-expanded"), "true");
  const click = (el) => { for (const fn of docListeners.click || []) fn({ target: el }); };
  click(shellEl().querySelector(".shell-fold"));                       // 手动收起
  assert.equal(html.dataset.shellOpen, "0");
  assert.equal(storage.get("dyna.shell"), "closed");
  assert.equal(shellEl().querySelector(".shell-fold").getAttribute("aria-label"), "展开导航");
  resize(1024); setShell("map");
  assert.equal(html.dataset.shellOpen, "0", "记忆为 closed：平板仍收起");
  resize(1440); setShell("map");
  assert.equal(html.dataset.shellOpen, "0", "记忆优先于视口默认值");
  click(shellEl().querySelector(".shell-fold"));                       // 手动展开
  assert.equal(storage.get("dyna.shell"), "open");
  resize(1024); setShell("map");
  assert.equal(html.dataset.shellOpen, "1", "记忆为 open：平板也展开");
  storage.clear(); resize(1024); setShell("map");
  assert.equal(html.dataset.shellOpen, "0", "清掉记忆：1024 回到默认收起");
  resize(769); setShell("map");
  assert.equal(html.dataset.shellOpen, "0", "769 仍属平板（默认收起）");
  resize(1280); setShell("map");
  assert.equal(html.dataset.shellOpen, "1", "1280 属电脑（默认展开）");
  resize(390); setShell("map");
  assert.equal(html.dataset.shellOpen, "0", "手机不展开（底部 tab 栏）");
});

test("壳只渲染固定文案：所有文字来自 LABELS，挂载点 <div data-shell-slot> 留在底部", () => {
  setShell("teacher");
  assert.deepEqual(shellEl().querySelectorAll("[data-shell-slot]").map((el) => el.tagName), ["DIV"]);
  assert.equal(shellEl().querySelector(".shell-slot").textContent, "", "挂载点默认为空（D 流放「安装到桌面」）");
  assert.deepEqual(shellEl().querySelectorAll("script").length, 0, "壳不插入脚本");
});

// 装壳时才问一次 /api/config，所以每条路径都重新执行一次模块（查询串让 Node 当作新模块），并暂时屏蔽 document.addEventListener，
// 免得新实例再登记一遍折叠按钮的监听。放在最后：它之后不再依赖第一个实例的监听。
test("演示徽标：mock 时除书架外都亮「演示回放」，书架页不重复；请求失败 / 非演示静默", async () => {
  resize(1440);
  const fresh = async (impl, tag) => {
    html.removeAttribute("data-shell-bound");
    fetchImpl = impl;
    const add = document.addEventListener; document.addEventListener = () => {};
    const mod = await import(`../public/shell.js?${tag}=${Date.now() + Math.random()}`);
    document.addEventListener = add;
    mod.setShell("map"); await tick(); await tick();
    return mod;
  };
  const mock = await fresh(async () => ({ ok: true, json: async () => ({ mock: true }) }), "mock");
  assert.equal(shellEl().querySelector(".shell-demo")?.textContent, "演示回放");
  assert.equal(html.dataset.shellDemo, "1");
  html.lang = "en"; mock.setShell("help");
  assert.equal(shellEl().querySelector(".shell-demo")?.textContent, "Demo replay", "徽标文案双份");
  html.lang = "zh-CN"; mock.setShell("learn");
  assert.equal(shellEl().querySelector(".shell-demo"), null, "书架已有大横幅与退出按钮，不重复");
  assert.equal(html.dataset.shellDemo, null);
  await fresh(async () => { throw new Error("offline"); }, "offline");
  assert.equal(shellEl().querySelector(".shell-demo"), null, "请求抛错：不显示徽标，也不向外抛");
  await fresh(async () => ({ ok: false, json: async () => ({}) }), "http");
  assert.equal(shellEl().querySelector(".shell-demo"), null, "非 2xx：不显示徽标");
  await fresh(async () => ({ ok: true, json: async () => ({ mock: false }) }), "real");
  assert.equal(shellEl().querySelector(".shell-demo"), null, "mock !== true（真实模式）不显示");
});
