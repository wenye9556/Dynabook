// 应用壳（docs/改造计划-2.md 阶段二 T2.1）：把九个各自为政的页面连成"一个软件"的导航外壳。
// 零依赖、纯 ES Module；被 import 时自动执行，幂等，可重复调用。
//
// 装不装壳，只看 <body data-page>：
//   learn（index.html 书架态）| lab（lab.html 选课态）| map | teacher | help → 装壳，当前项高亮；
//   report → 装壳但无高亮项（报告是从地图 / 教师页触发的从属页，规格第 4 节明确它不进主导航）；
//   immersive-* → 沉浸态，不装壳，页面只留左上角「‹ 返回」：immersive-notebook（画板）/ immersive-lab（互动课进行中）/
//     immersive-guide / immersive-studio / immersive-discovery。始终沉浸的 guide / studio / discovery 干脆不引入本模块，
//     只在 <body> 上声明 data-page；index.html 与 lab.html 由各自脚本在书架 / 笔记本、选课 / 上课之间切换 data-page。
//   没写 data-page、或不在上表 → 不装壳。
// 入口与顺序（产品规格第 4 节，不得增删）：学习 index.html → 互动课 lab.html → 地图 map.html → 教师 teacher.html → 帮助 help.html。
// 当前页不渲染为链接（<a aria-current="page"> 去掉 href），避免自跳转。
// 墨水屏开关也在这里统一落到 <body class="eink">（见 syncEink）：网址 ?eink=1 记到本设备，之后每个装壳页都认。
//
// 接入：页面在 <head> 引 shell.css、在 <body> 末尾引本模块，并在 <body data-page="…"> 上声明。
// 页面脚本不必 import 本模块——只要改 document.body.dataset.page，本模块用 MutationObserver 监听后自动装 / 卸壳；
// 需要显式调用时用 setShell(mode)。语言取 <html lang>（en 开头 = 英文），切换语言时同样自动换文案。
//
// 文案：壳横跨四套并行的双语机制（i18n.js / i18n-p0.js / lab.js 的 say() / help.js），塞进任何一套都要动另外三套的
// key 对齐测试，所以壳自带独立小字典 LABELS。壳不渲染任何用户 / 服务端内容，只有这里的固定文案（一律 textContent）。
//
// 阶段四（PWA）也挂在这里（见文件后半）：Service Worker 注册、beforeinstallprompt 安装引导；SW 本身在 public/sw.js。

// 入口表（顺序即规格顺序）。键 = data-page 取值。
export const ITEMS = Object.freeze([["learn", "index.html"], ["lab", "lab.html"], ["map", "map.html"], ["teacher", "teacher.html"], ["help", "help.html"]]);
// 装壳的页面：入口五页 + 从属页 report（不高亮）。
const SHELLED = new Set(["learn", "lab", "map", "teacher", "report", "help"]);
const KEY = "dyna.shell";      // localStorage：折叠偏好，"open" | "closed"；没有 = 用户没手动切换过
const NS = "http://www.w3.org/2000/svg", ID = "shell";

// 壳的小字典：[中文, 英文]
const LABELS = {
  learn: ["学习", "Learn"], lab: ["互动课", "Lessons"], map: ["地图", "Map"], teacher: ["教师", "Teacher"], help: ["帮助", "Help"],
  nav: ["主导航", "Main navigation"], fold: ["收起导航", "Collapse navigation"], unfold: ["展开导航", "Expand navigation"],
  demo: ["演示回放", "Demo replay"],
  install: ["安装到桌面", "Install app"], installS: ["安装", "Install"], installNo: ["以后再说", "Not now"],
};
// 五个图标的路径（viewBox 24×24，纯描边圆头；一段路径一条，用 "|" 分隔）：学习 = 摊开的笔记本，互动课 = 锥形瓶，
// 地图 = 三个连线节点，教师 = 带勾的板子，帮助 = 圈里的问号；fold / unfold = 折叠按钮的 ‹ ›
const ICONS = {
  learn: "M12 6C9.5 4.6 6.4 4.5 3 5.5V19C6.4 18 9.5 18.1 12 19.5|M12 6C14.5 4.6 17.6 4.5 21 5.5V19C17.6 18 14.5 18.1 12 19.5|M12 6V19.5"
    + "|M6.5 9.5C7.8 9.3 9 9.4 10 9.8|M14 9.8C15 9.4 16.2 9.3 17.5 9.5|M6.5 13C7.8 12.8 9 12.9 10 13.3|M14 13.3C15 12.9 16.2 12.8 17.5 13",
  lab: "M9 3H15|M10 3V9L4.5 18.5A2 2 0 0 0 6.2 21.5H17.8A2 2 0 0 0 19.5 18.5L14 9V3|M7.2 15H16.8",
  map: "M8 6.2L16 6.8|M6.65 8.2L10.85 16.3|M17.3 9.2L13.2 16.3"
    + "|M8 6A2.5 2.5 0 1 1 3 6A2.5 2.5 0 1 1 8 6|M21 7A2.5 2.5 0 1 1 16 7A2.5 2.5 0 1 1 21 7|M14.5 18.5A2.5 2.5 0 1 1 9.5 18.5A2.5 2.5 0 1 1 14.5 18.5",
  teacher: "M4 5C4 4.4 4.4 4 5 4H19C19.6 4 20 4.4 20 5V16C20 16.6 19.6 17 19 17H5C4.4 17 4 16.6 4 16V5Z|M8.5 10.5L11 13L15.5 8.5|M12 17V21|M8.5 21H15.5",
  help: "M12 21A9 9 0 1 1 12 3A9 9 0 1 1 12 21|M9.2 9.2A2.9 2.9 0 0 1 14.8 10C14.8 11.9 12 12.2 12 14.2|M12 17.2H12.01",
  fold: "M15 6L9 12L15 18", unfold: "M9 6L15 12L9 18",
  install: "M12 3V14|M7.5 9.5L12 14L16.5 9.5|M4 14.5V18C4 18.6 4.4 19 5 19H19C19.6 19 20 18.6 20 18V14.5",   // 落进托盘的箭头
  close: "M6 6L18 18|M18 6L6 18",
};

// 只用 textContent 的最小 DOM 构造（与 p0-ui.js 的 h() 同一安全约定，但不引入那 60KB 的字典）
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "text") el.textContent = v; else el.setAttribute(k, v);
  }
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
function svg(d) {
  const s = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
  for (const seg of d.split("|")) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", seg); s.append(p); }
  return s;
}

const root = () => document.documentElement;
const pageOf = () => (document.body && document.body.dataset.page) || "";
const isEn = () => String(root().lang || "").toLowerCase().startsWith("en");
const say = (key) => LABELS[key][isEn() ? 1 : 0];
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const isOpen = () => root().dataset.shellOpen === "1";
// 电脑（≥1280）默认展开，平板竖屏（769–1279）默认收起，把宽度留给内容；用户手动切换过就以记忆为准
function syncOpen() {
  const s = stored();
  root().dataset.shellOpen = s === "open" || (s !== "closed" && matchMedia("(min-width: 1280px)").matches) ? "1" : "0";
}

let demo = false;   // /api/config 返回 mock === true（见 loadDemo）

// 依据 <body data-page> 装 / 卸壳；返回壳元素，不装壳时返回 null。幂等，可反复调用。
export function renderShell() {
  if (typeof document === "undefined" || !document.body) return null;
  document.getElementById(ID)?.remove();
  root().removeAttribute("data-shell");
  root().removeAttribute("data-shell-demo");
  root().removeAttribute("data-shell-install");
  const page = pageOf();
  if (!SHELLED.has(page)) return null;
  syncOpen();
  const open = isOpen();
  const nav = h("nav", { class: "shell-nav", "aria-label": say("nav"), "data-shell-label": "nav" });
  for (const [key, href] of ITEMS) nav.append(h("a", key === page ? { class: "shell-item is-on", "aria-current": "page" } : { class: "shell-item", href },
    svg(ICONS[key]), h("span", { class: "shell-txt", "data-shell-label": key }, say(key))));
  const brand = h("a", { class: "shell-brand", href: page === "learn" ? null : "index.html", "aria-label": "Dynabook" },
    h("span", { class: "shell-mark", "aria-hidden": "true" }, "D"), h("span", { class: "shell-name" }, "Dynabook"));
  const demoEl = demo && page !== "learn" ? h("span", { class: "shell-demo", "data-shell-label": "demo" }, say("demo")) : null;   // 书架页已有大横幅与「退出演示」，不重复
  const foldKey = open ? "fold" : "unfold";
  const fold = h("button", { type: "button", class: "shell-fold", "aria-expanded": String(open), "aria-label": say(foldKey), title: say(foldKey), "data-shell-label": foldKey }, svg(ICONS[foldKey]));
  if (demoEl) root().dataset.shellDemo = "1";     // 手机：徽标是贴在 tab 栏上方的细带，页面要多让出 28px（见 shell.css 的 --shell-demo-h）
  const install = !!installEvt && !installDismissed();   // 安装入口：浏览器说可装，且用户没点过「以后再说」（见下方「安装引导」）
  if (install) root().dataset.shellInstall = "1";     // 手机：安装入口也是一条细带，页面让位 = 两条细带相加（--shell-install-h）
  const el = h("div", { id: ID, class: "shell" }, brand, nav, demoEl, install ? installControl("strip", true) : null,
    h("div", { class: "shell-foot" }, h("div", { class: "shell-slot", "data-shell-slot": "" }, install ? installControl("slot", true) : null), fold));
  document.body.prepend(el);
  return el;
}

// 切到某个模式并重渲染：learn ↔ immersive-notebook、lab ↔ immersive-lab……
export function setShell(mode) { document.body.dataset.page = mode; return renderShell(); }

// 语言变了（<html lang>）：只换文案，不重建 DOM（不丢焦点）
function applyLabels() {
  for (const el of document.querySelectorAll("[data-shell-label]")) {
    const text = say(el.dataset.shellLabel);
    if (el.hasAttribute("aria-label")) el.setAttribute("aria-label", text);
    if (el.tagName === "BUTTON") el.title = text;
    if (!el.hasAttribute("aria-label")) el.textContent = text;
  }
}

// 折叠 / 展开：记到 localStorage，之后各宽度都以记忆为准
function toggleFold() {
  const open = !isOpen(), focus = document.activeElement?.classList?.contains("shell-fold");
  root().dataset.shellOpen = open ? "1" : "0";
  try { localStorage.setItem(KEY, open ? "open" : "closed"); } catch {}
  renderShell();
  if (focus) document.querySelector(".shell-fold")?.focus();
}

// 演示徽标（计划 T3.2「演示模式徽标」的壳侧落实）：装壳后问一次 /api/config，mock === true 且当前页不是 learn 就亮徽标。
// 徽标只是固定文案，不含任何服务端数据；请求失败静默（离线不报错），任何路径都不写 console。
async function loadDemo() {
  try {
    const res = await fetch("/api/config", { cache: "no-store" });
    if (!res.ok) return;
    demo = (await res.json())?.mock === true;
  } catch { return; }
  if (demo && pageOf() !== "learn") renderShell();
}

// ─── Service Worker 注册（阶段四 T4.1，逻辑在 public/sw.js）───
// 只在安全上下文注册：https 任意主机；http 只限 localhost / 127.0.0.1。局域网 http（http://192.168.x.x:5178）不是安全上下文，
// 浏览器根本不允许注册——静默跳过是预期行为（PWA 要求安全上下文），不是 bug。其它协议（file: 等）同样不注册。
// 开发逃生口：地址带 ?nosw=1 时不发起注册（已经装上的 SW 不会被它卸载，要卸载去 DevTools → Application）。
// 注册失败不写 console：离线、sw.js 不存在都不该打扰使用。
function registerSW() {
  if (typeof location === "undefined" || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const http = location.protocol === "http:" || location.protocol === "https:";
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  if (!http || (location.protocol !== "https:" && !local) || new URLSearchParams(location.search).get("nosw") === "1") return;
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// ─── 安装引导（阶段四 T4.2）───
// 浏览器认为「可以安装」时派发 beforeinstallprompt（Chrome / Edge 有；iOS Safari、以及已经装过时没有）。这里拦下它
// （不再弹浏览器自己的小横幅）并暂存：壳底部挂载点里出「安装到桌面」按钮，手机上是贴在 tab 栏上方的细带，点了就 prompt()。
// 点旁边的 ✕「以后再说」记到 localStorage，之后壳里不再展示；help.html「装到桌面」一节里的那一枚不受这个记忆影响
// （用户是自己找到那里的），所以拒绝过的人仍有路可走。按钮只渲染固定文案。
const INSTALL_KEY = "dyna.installDismissed";
let installEvt = null;   // 暂存的 beforeinstallprompt 事件；prompt() 只能调用一次，调过就置空
const installDismissed = () => { try { return localStorage.getItem(INSTALL_KEY) === "1"; } catch { return false; } };

// 一枚安装入口：主按钮（图标 + 文字）+ 可选的「以后再说」✕。variant = slot（壳底部挂载点）| strip（手机细带）| inline（help 页）
function installControl(variant, withNo) {
  return h("div", { class: "shell-install is-" + variant },
    h("button", { type: "button", class: "shell-install-btn" }, svg(ICONS.install),
      h("span", { class: "shell-install-txt", "data-shell-label": "install" }, say("install")),
      h("span", { class: "shell-install-txt-s", "data-shell-label": "installS" }, say("installS"))),
    withNo ? h("button", { type: "button", class: "shell-install-x", "aria-label": say("installNo"), title: say("installNo"), "data-shell-label": "installNo" }, svg(ICONS.close)) : null);
}
// 页面里的挂载点 <div data-shell-install-slot hidden>（help.html）：事件可用就放一枚，不管是否点过「以后再说」
function syncInstallSlots() {
  for (const slot of document.querySelectorAll("[data-shell-install-slot]")) {
    slot.replaceChildren(...(installEvt ? [installControl("inline", false)] : []));
    if (installEvt) slot.removeAttribute("hidden"); else slot.setAttribute("hidden", "");
  }
}
function syncInstall() { renderShell(); syncInstallSlots(); }
async function promptInstall() {
  const evt = installEvt;
  if (!evt) return;
  installEvt = null;                       // 先撤掉按钮，避免连点
  try { evt.prompt(); } catch { syncInstall(); return; }
  let outcome = "";                        // 原生弹窗的结果："accepted" | "dismissed"
  try { outcome = (await evt.userChoice)?.outcome || ""; } catch {}
  if (outcome && outcome !== "accepted") dismissInstall();   // 在浏览器的弹窗里点了取消 = 以后再说，下次不再追着问
  else syncInstall();
}
function dismissInstall() {
  try { localStorage.setItem(INSTALL_KEY, "1"); } catch {}
  syncInstall();
}

// ─── 墨水屏开关（全站）───
// 与各页读的是同一个本设备键 dyna.eink。网址 ?eink=1 立即生效并记住，之后每个装壳页都从本设备读回，点导航换页不再变回彩色；
// 去掉网址参数不会自动退出（退出走「设置」里的勾选框、地图等页的「墨水屏」按钮）。?eink=0 是退出参数（地图 / 教师 / 报告页
// 原本就认），同样记住。书架页例外：app.js 只在加载时认 ?eink=1，壳若替它摘掉 body.eink，界面会和它的墨迹状态对不上。
const EINK_KEY = "dyna.eink";
function syncEink() {
  if (typeof location === "undefined" || typeof localStorage === "undefined" || !document.body) return;
  try {
    const param = new URLSearchParams(location.search).get("eink");
    const leave = param === "0" && pageOf() !== "learn";
    const on = param === "1" ? true : leave ? false : localStorage.getItem(EINK_KEY) === "1";
    if (param === "1" || leave) localStorage.setItem(EINK_KEY, on ? "1" : "0");
    document.body.classList[on ? "add" : "remove"]("eink");
  } catch {}
}

function boot() {
  syncEink();
  if (root().dataset.shellBound) return renderShell();     // 幂等：重复 import / 调用不会重复绑定
  root().dataset.shellBound = "1";
  renderShell();
  new MutationObserver(() => renderShell()).observe(document.body, { attributes: true, attributeFilter: ["data-page"] });
  new MutationObserver(applyLabels).observe(root(), { attributes: true, attributeFilter: ["lang"] });
  document.addEventListener("click", (e) => { if (e.target.closest?.(".shell-fold")) toggleFold(); });
  const wide = matchMedia("(min-width: 1280px)");
  wide.addEventListener?.("change", () => { if (!stored()) renderShell(); });   // 没手动切换过：跨过 1280 时按默认值重算

  // ─── 阶段四（PWA）：Service Worker 注册 + 安装引导 ────────────────────────────────────────────────────────
  registerSW();
  // 事件可用 / 已安装 → 壳与页面挂载点一起刷新。没有 beforeinstallprompt 的浏览器（iOS Safari）走 help 页的手工说明
  if (typeof addEventListener === "function") {
    addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; syncInstall(); });
    addEventListener("appinstalled", () => { installEvt = null; syncInstall(); });
  }
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.(".shell-install-btn, .shell-install-x");
    if (!el) return;
    if (el.classList.contains("shell-install-x")) dismissInstall(); else promptInstall();
  });
  syncInstallSlots();
  loadDemo();
}

if (typeof document !== "undefined") (document.body ? boot() : addEventListener("DOMContentLoaded", boot, { once: true }));
