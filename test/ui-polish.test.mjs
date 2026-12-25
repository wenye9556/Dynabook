// 全面优化第二批（界面收尾）的回归锁：
//   ① 自由网络的标签按「屏幕上的实际字号」决定藏不藏（手机上默认不再出现 6px 的重叠标签）；
//   ② 自由实验室英文态不留中文：页面上固定的字都由 applyLang() 跟着语言走；
//   ③ 帮助页页脚不再显示仓库文件名；「切换工具栏」按钮的无障碍名称随语言走；
//   ④ 地图页的隐藏死按钮及其监听已清掉；截图巡检默认清单补入教师端（载入学习包）与自由探索页。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bindGraphZoom } from "../public/graph-view.js";
import { STR } from "../public/i18n-p0.js";
import { STR as SHELL_STR } from "../public/i18n.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = path.join(ROOT, "public");
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;

// 最小的假容器：只带 bindGraphZoom 用得到的东西
function fakeContainer(width, viewBoxWidth) {
  const classes = new Set();
  const svg = { viewBox: { baseVal: { width: viewBoxWidth } }, style: {} };
  return {
    classList: { add: (c) => classes.add(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) },
    addEventListener() {}, removeEventListener() {},
    querySelector: (sel) => (sel === "svg.gv-svg" ? svg : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height: 420 }),
    clientWidth: width,
    hidden: () => classes.has("gv-labels-hidden"),
  };
}

test("自由网络标签：按屏幕上的实际字号藏 / 显——手机默认藏，放大到看得清才出现；桌面默认显示", () => {
  // 手机：图宽 680 缩进 340px 的容器 → 默认相当于 50%
  const phone = fakeContainer(340, 680);
  const z = bindGraphZoom(phone);
  z.reset();
  assert.equal(phone.hidden(), true, "手机默认不显示 6px 的标签");
  z.zoomIn();
  assert.equal(phone.hidden(), true, "放大一级（1.25 × 0.5 = 0.63）仍看不清");
  z.zoomIn();
  assert.equal(phone.hidden(), false, "放大两级（1.56 × 0.5 = 0.78）开始显示");
  z.reset();
  assert.equal(phone.hidden(), true, "重置后又藏起来");
  // 桌面：图宽 1000 放进 900px 的容器 → 默认 90%
  const desktop = fakeContainer(900, 1000);
  const d = bindGraphZoom(desktop);
  d.reset();
  assert.equal(desktop.hidden(), false, "桌面默认显示");
  d.zoomOut();
  assert.equal(desktop.hidden(), false, "缩小一级（0.72）刚好还显示");
  d.zoomOut();
  assert.equal(desktop.hidden(), true, "缩小两级（0.58）藏起来");
  // 容器不可见（宽 0）时不乱动
  const invisible = fakeContainer(0, 680);
  bindGraphZoom(invisible).reset();
  assert.equal(invisible.hidden(), false);
});

test("自由实验室：页面上固定的字都有中英两份（studio.html 的中文只是初始值），脚本给界面赋值时都经过 T()", () => {
  const html = src("public/studio.html"), js = src("public/studio.js");
  const ids = ["studioName", "back", "fresh", "emptyTitle", "emptyText", "play", "pen", "undo", "replay", "asideToggleText", "question", "accept", "cancel", "recordSummary", "sourceSummary", "reviewLabel", "studioFoot", "status", "overlay"];
  const body = js.slice(js.indexOf("function applyLang(){"), js.indexOf("fetch(\"/api/config\")"));
  assert.ok(body.length > 400, "找到 applyLang()");
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), `studio.html 里有 #${id}`);
    assert.match(body, new RegExp(`\\$\\("${id}"\\)`), `applyLang() 处理了 #${id}`);
  }
  assert.match(body, /document\.title=T\(/);
  assert.match(body, /\$\("ideas"\)\.querySelectorAll\("button"\)/, "示例问题也跟着语言走");
  // 给界面写文字的语句：要么经过 T()，要么不含中文
  const writes = js.split("\n").filter((l) => /\$\("[A-Za-z]+"\)\.(textContent|placeholder|innerText)\s*=|setAttribute\("aria-label",/.test(l));
  assert.ok(writes.length >= 12, `应找到足够多的界面赋值语句（实际 ${writes.length}）`);
  const bad = writes.filter((l) => CJK.test(l) && !/\bT\(/.test(l));
  assert.deepEqual(bad, [], "这些语句里的中文必须包在 T() 里");
  // 常见的英文界面残留：T() 的第二个参数不能是中文
  for (const m of js.matchAll(/\bT\("((?:[^"\\]|\\.)*)","((?:[^"\\]|\\.)*)"\)/g)) assert.equal(CJK.test(m[2]), false, `英文文案里有中文：${m[2].slice(0, 40)}`);
});

test("帮助页页脚不再出现仓库文件名；「切换工具栏」按钮的无障碍名称随界面语言走", () => {
  const html = src("public/help.html"), js = src("public/help.js");
  assert.doesNotMatch(html, /<code>[^<]*\.md<\/code>/, "页脚不显示 README.md / 测试指南.md");
  const feet = [...js.matchAll(/foot1: "([^"]*)"/g)].map((m) => m[1]);
  // DECISIONS（tmp/polish/DECISIONS.md 第 4 节「改两处被既有测试断言锁住的不实文案」）：原先锁的是
  // 「Dynabook · 所有数据都留在这台电脑上」/ "Dynabook · all data stays on this computer"，与事实不符——使用在线模型时，
  // 每次请 AI 同桌帮忙会把这一页的截图、档案等发给服务商（隐私问答 a2 已如实说明）。页脚第一行改为如实说「存在哪」，发送说明仍在第二行。
  assert.deepEqual(feet, ["Dynabook · 笔记本和学习记录都存在这台电脑上", "Dynabook · notebooks and learning records are stored on this computer"]);
  for (const f of feet) assert.doesNotMatch(f, /所有数据|all data/i, "不再说「所有数据都留在本机」");
  for (const f of feet) assert.doesNotMatch(f, /README|测试指南|\.md|更多说明|more in/, "页脚文案里没有文件名，也不留半句「更多说明见」");
  assert.doesNotMatch(src("public/help.css"), /\.help-foot code/, "去掉已无用的样式");
  // 切换工具栏按钮
  const index = src("public/index.html"), i18n = src("public/i18n.js");
  assert.doesNotMatch(index, /aria-label="switch side"/);
  assert.match(index, /id="btnHand"[^>]*data-i18n-aria="handTitle"/);
  assert.match(i18n, /querySelectorAll\("\[data-i18n-aria\]"\)\.forEach\(\(el\) => el\.setAttribute\("aria-label", t\(el\.dataset\.i18nAria\)\)\)/);
  assert.equal(SHELL_STR.zh.handTitle, "把工具栏切换到另一侧");
  assert.equal(SHELL_STR.en.handTitle, "Move the toolbar to the other side");
});

test("地图页：隐藏的死按钮与监听已清掉（中英词条一并移除）；自由网络下图例的「未接触」是虚线", () => {
  assert.doesNotMatch(src("public/map.js"), /btnGraphToggle/);
  assert.doesNotMatch(src("public/map.html"), /btnGraphToggle/);
  assert.equal("map.graphToggleShow" in STR.zh, false);
  assert.equal("map.graphToggleHide" in STR.en, false);
  assert.match(src("public/map.css"), /\.sw-unseen \{ border-style: dashed; \}/, "两个视图里「未接触」都是虚线，图例一律虚线");
  assert.match(src("public/p0.css"), /\.gv-free-hint \{ position: relative; z-index: 1;[^}]*background: var\(--paper\);/, "放大时操作说明不被节点盖住");
});

test("截图巡检：默认清单补入载入学习包的教师端与自由探索页；自由探索页找不到笔记本时跳过而不报错", () => {
  const qa = src("scripts/qa-shots.mjs"), full = src("scripts/check-full.mjs");
  assert.match(qa, /"teacher\.html\?demo=1"/);
  assert.match(qa, /"discovery\.html\?" \+ DISCOVERY_SLOT/);
  assert.match(qa, /if \(!url\) \{ console\.log\(`skip \$\{page\}（服务里没有自由探索笔记本）`\); continue; \}/);
  assert.match(qa, /n\.mode === "discovery"/, "只读：只查找、不新建");
  assert.doesNotMatch(qa, /method: "POST"/, "截图脚本不写数据");
  assert.match(full, /mode: "discovery", purpose: "演示：画一个能动手玩的场景"/, "完整检查在临时数据目录里建一本自由探索笔记本");
});
