// 打磨轮「帮助页说真话 + 墨水屏开关全站生效」回归测试。三部分：
//   ① 帮助页（静态）：隐私说明改实（lang-12 / walk-20 / front1-09 帮助页部分）、三处与现状不符（front1-15）、
//      标题与 aria 跟随语言（lang-09 / walk-19）、用户可见文案不含工程词（红线 11）；
//   ② 墨水屏：开关记到本设备、每个装壳页统一生效（walk-15），壳与帮助页在墨水屏下黑白且不靠颜色区分（walk-14 / 红线 7）；
//   ③ 浏览器级：隔离的 --mock 服务（临时数据目录 + vault 副本 + 随机端口）+ 无头 Edge（一个实例，用完即关）。
// 既有断言（test/hs-help-lang.test.mjs 等）只增不改；这里只加新的。
import assert from "node:assert/strict";
import test, { describe, before, after } from "node:test";
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import vm from "node:vm";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, "public", f), "utf8").replace(/\r\n/g, "\n");   // 归一换行：全新检出在 Windows 上是 CRLF，源码断言不能依赖 LF
const HELP_JS = read("help.js"), HELP_HTML = read("help.html");
const STR = vm.runInNewContext("(" + HELP_JS.match(/const STR = (\{[^]*?\n\});/)[1] + ")");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
// 安装 / 配对 / 启动说明：红线 11 的例外区，可以出现命令与文件名（「npm run lan」「启动Dynabook.bat」）
const HOWTO = new Set(["s1d", "devLanD", "installSub", "insPcD", "insAndroidD", "insIosD", "a6"]);

// ───────── ① 帮助页 ─────────
test("帮助页字典：中英键成对，页面用到的键都有，静态回退文本与中文逐条一致", () => {
  assert.deepEqual([...Object.keys(STR.zh)].sort(), [...Object.keys(STR.en)].sort(), "中英 key 对齐");
  for (const m of HELP_HTML.matchAll(/data-i18n="([^"]+)"/g)) assert.ok(m[1] in STR.zh, `help.html 用到的 key ${m[1]} 不在字典里`);
  for (const m of HELP_HTML.matchAll(/data-i18n-aria="([^"]+)"/g)) assert.ok(m[1] in STR.zh, `aria 的 key ${m[1]} 不在字典里`);
  // 首屏的静态底稿就是中文字典：两者不一致时，换语言之前的一瞬间会露出旧话
  let n = 0;
  for (const m of HELP_HTML.matchAll(/<(\w+)([^>]*?)\sdata-i18n="([^"]+)"([^>]*)>([^<]*)<\/\1>/g)) {
    assert.equal(m[5], STR.zh[m[3]], `help.html 里 ${m[3]} 的静态文本与中文字典不一致`);
    n++;
  }
  assert.ok(n >= 60, `静态文本条数（现 ${n}）`);
});

test("帮助页标题与导航 aria 跟随界面语言（lang-09 / walk-19）", () => {
  assert.equal(STR.zh.title, "使用帮助 · Dynabook");
  assert.equal(STR.en.title, "Dynabook · Help");
  assert.equal(STR.zh.navAria, "页面导航");
  assert.equal(STR.en.navAria, "Page sections");
  assert.match(HELP_HTML, /<nav class="help-nav" data-i18n-aria="navAria" aria-label="页面导航">/, "导航的可访问名走字典（写死的中文只是首屏底稿）");
  const apply = HELP_JS.slice(HELP_JS.indexOf("function applyLang()"), HELP_JS.indexOf("function renderVideos()"));
  assert.match(apply, /document\.title = S\.title;/, "切换语言时换标题");
  assert.match(apply, /\[data-i18n-aria\]/, "切换语言时换 aria");
  // 页面上所有写死的 aria：只允许这一处，且已接上字典
  for (const m of HELP_HTML.matchAll(/aria-label="([^"]+)"/g)) assert.ok(CJK.test(m[1]) === false || m[1] === STR.zh.navAria, `写死的 aria「${m[1]}」不跟语言走`);
});

test("帮助页首屏：正文画出来之前按同一优先级定下语言（网址 ?lang > 本设备 > 服务端配置），不先闪中文", () => {
  const head = HELP_HTML.slice(0, HELP_HTML.indexOf("</head>"));
  const inline = head.match(/<script>([^]*?)<\/script>/);
  assert.ok(inline, "head 里要有一段在正文之前运行的脚本");
  const src = inline[1];
  assert.ok(head.indexOf("<script>") < head.indexOf('rel="stylesheet"'), "要在样式表之前，早于第一次绘制");
  assert.ok(src.indexOf('get("lang")') < src.indexOf('getItem("dyna.lang")'), "先看网址 ?lang，再看本设备，与 help.js 同一顺序");
  assert.match(src, /documentElement\.lang = /, "提前定下 <html lang>（读屏软件一开口就是对的语言）");
  assert.match(src, /document\.title = /, "提前定下标题");
  assert.match(src, /data-lang-pending/, "语言没定下来之前先不画正文");
  assert.match(src, /setTimeout\([^]*?removeAttribute\("data-lang-pending"\)/, "兜底：help.js 没能运行时也要把正文放出来");
  assert.match(read("help.css"), /html\[data-lang-pending\] body \{ visibility: hidden; \}/, "等语言定下来再显示正文");
  assert.match(HELP_JS, /const reveal = \(\) => \{[^\n]*removeAttribute\("data-lang-pending"\)/);
  assert.match(HELP_JS, /applyLang\(\);\s*reveal\(\);/, "网址 / 本设备已经定了语言：同步套完立即放出正文");
  assert.match(HELP_JS, /\.finally\(reveal\)/, "跟着服务端配置走的这一条：成功、失败都放出正文");
});

test("隐私说明（lang-12 / walk-20）：说清发了什么、发给谁、什么时候不发、存在哪（中英各自成句）", () => {
  const zh = Object.entries(STR.zh), en = Object.entries(STR.en);
  const has = (pairs, key, re) => assert.match(pairs.find(([k]) => k === key)?.[1] ?? "", re, `${key} 应包含 ${re}`);
  // 发给谁 + 每次回应发什么：截图、档案（自述、年龄 / 年级、讲解偏好）、笔记本目的、最近几轮
  has(zh, "a2", /服务商/); has(zh, "a2", /档案/); has(zh, "a2", /年龄/); has(zh, "a2", /讲解偏好/); has(zh, "a2", /截图/); has(zh, "a2", /想学什么/); has(zh, "a2", /最近/);
  has(zh, "a2", /合上笔记本/); has(zh, "a2", /卡在哪/);   // 反思与学情诊断也发档案和记录
  has(en, "a2", /provider/i); has(en, "a2", /profile/i); has(en, "a2", /age\/grade/i); has(en, "a2", /preferences/i); has(en, "a2", /picture of this page/i);
  has(en, "a2", /meant to teach/); has(en, "a2", /last few turns/i); has(en, "a2", /close a notebook/i); has(en, "a2", /tripping me up/i);
  // 什么时候不发：没填 Key → 演示回放 + 漫游本机；互动课本机；引导课追问没配快速通道时用本地资料
  has(zh, "a7", /没填 Key/); has(zh, "a7", /演示回放/); has(zh, "a7", /本机/); has(zh, "a7", /互动课/); has(zh, "a7", /本地资料/);
  has(en, "a7", /no key/i); has(en, "a7", /demo replay/i); has(en, "a7", /on this device/i); has(en, "a7", /local material/i);
  // 漫游：字先由本机认；填了 Key 之后认出的字和最近交流发给服务商；看图 / 快速图文时带截图
  has(zh, "a8", /这台电脑认/); has(zh, "a8", /快速图文/); has(zh, "a8", /截图/);
  has(en, "a8", /recognised on this computer/i); has(en, "a8", /Quick vision/i); has(en, "a8", /picture of the page/i);
  // Key：只在这台电脑、只发给所填的服务商、不进备份
  has(zh, "a2", /Key 只存在这台电脑上/); has(zh, "a2", /不会进备份/);
  has(en, "a2", /key (?:is )?stored on this computer only/i); has(en, "a2", /never (?:enters|goes into) (?:a )?backup/i);
  // 存在哪：不再说「全部保存在这台电脑上」，点名存的是什么
  has(zh, "a5", /档案/); has(zh, "a5", /不会同步/);
  assert.doesNotMatch(STR.zh.a5, /全部保存/, "「全部」把发给服务商的内容也包进去了");
  assert.doesNotMatch(STR.en.a5, /\bEverything stays\b/i);
  // 页脚第一行已按 DECISIONS（tmp/polish/DECISIONS.md 第 4 节）改为如实的「笔记本和学习记录都存在这台电脑上」（见 test/polish-guide-lang.test.mjs）；
  // 这里继续锁住紧跟其后的发送说明，不让页脚被读成「从不发送」
  has(zh, "foot2", /发给/); has(zh, "foot2", /档案/);
  has(en, "foot2", /are sent to the model provider/i);
  assert.match(HELP_HTML, /data-i18n="foot2"/, "页脚第二行要真的渲染出来");
});

test("隐私说明补全：课堂回应也发学习地图的状态概要（H1 / A1）；「快速」三样各发什么说清（H2）", () => {
  // lib/ai-client.mjs 的 readLearningMap：每次课堂回应的上下文里带「仍在的误解 / 还比较薄弱的概念 / 待办任务」，只发名称
  assert.match(STR.zh.a2, /学习地图/); assert.match(STR.zh.a2, /误解/); assert.match(STR.zh.a2, /薄弱/); assert.match(STR.zh.a2, /待办任务/); assert.match(STR.zh.a2, /只发名称/);
  assert.match(STR.en.a2, /learning map/i); assert.match(STR.en.a2, /misconceptions/); assert.match(STR.en.a2, /weaker topics/); assert.match(STR.en.a2, /open tasks/); assert.match(STR.en.a2, /names only/);
  // routes/ai.mjs 的 guideTurn：课里的追问发问题、课的资料、每一步的作答记录与最近几句对话，没有图片；studioTurn：当前场景的内容与截图
  assert.match(STR.zh.a8, /作答记录/); assert.match(STR.zh.a8, /不发截图/); assert.match(STR.zh.a8, /当前场景/);
  assert.match(STR.en.a8, /each step/); assert.match(STR.en.a8, /no picture/); assert.match(STR.en.a8, /open studio sends/);
});

test("front1-15：三处与现状不符已改正，计分规则按掌握度的实际规则讲", () => {
  // ① 没填 Key：不是「不回应」，是自动放演示回放
  assert.doesNotMatch(STR.zh.a1, /没有 Key 时笔记本老师不会回应/);
  assert.match(STR.zh.a1, /演示回放/);
  assert.doesNotMatch(STR.en.a1, /stays quiet/);
  assert.match(STR.en.a1, /demo replay/i);
  // ② 证据规则：AI 建议的要确认才计分；复习自评 / 自己写的解释直接记下但分量轻，单靠它们到不了「基本掌握」；误解要在不同日子纠正
  const d = STR.zh.mapStudentD, dEn = STR.en.mapStudentD;
  assert.doesNotMatch(d, /你自己写的解释先算/, "讲反了：复习里写的解释落账就是已确认");
  assert.match(d, /确认/); assert.match(d, /分量较轻|分量比较轻/); assert.match(d, /基本掌握/); assert.match(d, /不同.{0,3}(日子|日期|天)/);
  assert.match(dEn, /confirm/); assert.match(dEn, /less weight/); assert.match(dEn, /Basically secure/); assert(dEn, /two different days/);
  // ③ 平板：用过一次笔之后手掌不画线（防误触），双指仍可缩放
  assert.doesNotMatch(STR.zh.devTabletD, /双指可以缩放和拖动；/);
  assert.match(STR.zh.devTabletD, /用过一次笔之后/);
  // 【断言同步 · 主控授权】上一行后半句原为 assert.match(STR.zh.devTabletD, /双指缩放也不再响应/)——它钉的是修复前的旧行为。
  // 依据：审计 front1-06 的修复（用过手写笔之后双指捏合缩放恢复可用，手掌 / 单指误触的防护保留），课堂页第二批落地同一行为
  //（front1-05：放大后快速点两下，笔和手指不再被当成双击，鼠标双击照常复位）。帮助页改说新行为；上半句「用过一次笔之后」不动。
  assert.match(STR.zh.devTabletD, /手掌[^，。；]*不会画出线/, "用过笔之后手掌碰到屏幕不画线（防误触保留）");
  assert.match(STR.zh.devTabletD, /双指[^，。；]*(仍|也|照样)[^，。；]*缩放/, "用过笔之后双指仍可缩放");
  assert.doesNotMatch(STR.zh.devTabletD, /不再响应|不再缩放/, "旧说法「用过笔之后双指不再缩放」不再出现");
  assert.doesNotMatch(STR.en.devTabletD, /Pinch to zoom and drag;/);
  assert.match(STR.en.devTabletD, /after the pen has touched the screen once/);
  assert.match(STR.en.devTabletD, /can still pinch/i, "英文同步：用过笔之后仍可双指缩放");
  assert.doesNotMatch(STR.en.devTabletD, /no longer (responds|zooms)/i, "英文的旧说法不再出现");
  assert.match(STR.zh.a3, /用过笔之后/, "常见问题里的「双指放大」同步说清");
  assert.doesNotMatch(STR.zh.a3, /不再缩放|不再响应/, "常见问题里也不再说用过笔之后双指不能缩放");
  assert.doesNotMatch(STR.en.a3, /no longer zooms/i, "英文常见问题同步");
  // 墨水屏：纸面底色没变，不再说「纸张纯白」；说清开关记在这台设备上、怎么退出
  for (const [k, v] of Object.entries(STR.zh)) assert.doesNotMatch(v, /纸张纯白/, `${k}：纸面底色其实不变`);
  for (const [k, v] of Object.entries(STR.en)) assert.doesNotMatch(v, /white paper/, `${k}: the paper's own tint stays`);
  assert.match(STR.zh.devLanD, /记在这台设备上/); assert.match(STR.zh.devLanD, /想退出/);
  assert.match(STR.en.devLanD, /remembered on this device/); assert.match(STR.en.devLanD, /to leave it/);
});

// 【断言同步 · 已授权】原断言：「帮助页不出现「老师确认」类承诺（产品里目前没有这条路）」——它写于教师端还没有这条路的时候，
// 要求全页不出现「老师确认」类说法。现在这条路已经提交：24299e0 的接口、61e03c3 的教师端「确认已纠正」按钮
//（仅本机学习包 + 教师视图），依据 tmp/polish/DECISIONS.md 第 2 节「老师确认这条路——两个都做」。帮助页应当如实说明这条路。
// 同步后：学生一栏必须说得出（中英都是），并且不夸大——不说成自动解除；其余文案照旧不许另起「老师确认」的说法。
test("帮助页如实说明「老师确认」这条路（tmp/polish/DECISIONS.md 第 2 节）：老师可在教师端确认误解已纠正，中英都说，且不说成自动解除", () => {
  assert.match(STR.zh.mapStudentD, /老师[^。]*教师端[^。]*确认已纠正/, "中文：老师可以在教师端确认误解已纠正");
  assert.match(STR.en.mapStudentD, /teacher[^.]*Confirm it’s fixed/i, "英文同步");
  assert.doesNotMatch(STR.zh.mapStudentD, /自动解除|自动确认/, "老师确认是要人点一下的，不说成自动的");
  assert.doesNotMatch(STR.en.mapStudentD, /automatically/i, "英文不说成自动的");
  for (const [k, v] of [...Object.entries(STR.zh), ...Object.entries(STR.en)]) {
    if (k === "mapStudentD") continue;   // 这条路只在「学生：学习地图」里说
    assert.doesNotMatch(v, /老师确认|教师确认|由老师|teacher confi|confirmed by (?:the )?teacher/i, `${k}`);
  }
});

test("帮助页用户可见文案不含工程词（红线 11；安装 / 配对 / 启动说明一节除外）", () => {
  // 所有文案都不许出现：厂商与模型名、字段 / 协议名、HTTP 状态码、调试入口、TODO / 占位
  const CORE = /DeepSeek|MiniMax|Claude|Anthropic|OpenAI|OpenRouter|\bGPT-?\d|\bJSON\b|sourceType|localStorage|sessionStorage|\bSSE\b|\bSDK\b|\b[45]\d{2}\b|console\.|dev=1|debugger|\bTODO\b|FIXME|占位/i;
  // 说明区之外的文案还不许出现：文件名与路径、命令
  const FILES = /[\w-]+\.(?:md|jsonl|json|js|mjs|bat|ps1|html)\b|\bdata\/|\bvault\/|\bnpm run\b|\bnode server\b/;
  for (const lang of ["zh", "en"]) {
    for (const [k, v] of Object.entries(STR[lang])) {
      assert.doesNotMatch(v, CORE, `${lang}.${k}`);
      if (!HOWTO.has(k)) assert.doesNotMatch(v, FILES, `${lang}.${k}（安装 / 配对 / 启动说明之外不写文件名和命令）`);
      // 英文正文里的 evidence 是普通词（证据）；字段名式的写法仍然不许出现
      if (lang === "en") assert.doesNotMatch(v, /evidence\.(?:jsonl|json)|"evidence"|"status"/, `${lang}.${k}`);
      else assert.doesNotMatch(v, /\bevidence\b/, `${lang}.${k}`);
      // 英文文案里不留中文（启动文件名「启动Dynabook.bat」与语言按钮上的「中文」除外）
      if (lang === "en" && k !== "lang") assert.equal(CJK.test(v.replace(/启动Dynabook\.bat/g, "")), false, `${lang}.${k} 英文里有中文`);
    }
  }
  // 首屏静态文本与中文字典逐条一致（见上一条用例），所以中文字典干净，页面底稿就干净
});

// ───────── ② 墨水屏：样式（静态）─────────
test("shell.css / shell.js / help.css 不含颜色字面值（红线 2）", () => {
  for (const f of ["shell.css", "shell.js", "help.css"]) assert.doesNotMatch(read(f), /#[0-9a-fA-F]{3,8}/, `${f} 不得写颜色字面值`);
});

test("墨水屏下的壳：黑白、无过渡无动画，选中项与徽标不靠颜色区分（walk-14 / 红线 7）", () => {
  const css = read("shell.css").replace(/\/\*[^]*?\*\//g, "");
  const rule = (sel) => { const m = css.match(new RegExp("(^|\\n)(" + sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")\\s*\\{([^}]*)\\}")); return m ? m[3] : null; };
  const on = rule("body.eink .shell-item[aria-current=\"page\"]");
  assert.ok(on, "墨水屏下有选中项规则");
  assert.match(on, /background:\s*var\(--black\)/); assert.match(on, /color:\s*var\(--white\)/);
  // 除黑白反转之外的形状 / 字重差别：outline 描边 + 加粗
  assert.match(on, /outline:\s*[^;]*var\(--black\)/, "选中项有一圈描边（形状差别）");
  assert.match(on, /font-weight:\s*700/, "选中项的字更粗（文字差别）");
  const motion = rule("body.eink .shell, body.eink .shell *, body.eink .shell *::before, body.eink .shell *::after");
  assert.ok(motion && /transition:\s*none !important/.test(motion) && /animation:\s*none !important/.test(motion), "壳在墨水屏下无过渡无动画");
  const badge = rule("body.eink .shell-demo");
  assert.ok(badge && /background:\s*var\(--white\)/.test(badge) && /color:\s*var\(--black\)/.test(badge), "演示徽标黑白");
  assert.match(badge, /border:\s*[^;]*var\(--black\)/, "徽标靠描边成形，不靠底色");
  // 文字本身也承载信息：徽标是固定文案
  assert.match(read("shell.js"), /demo: \["演示回放", "Demo replay"\]/);
});

test("墨水屏下的帮助页：链接加下划线（不靠蓝色区分），点缀色转黑，无过渡动画", () => {
  const css = read("help.css").replace(/\/\*[^]*?\*\//g, "");
  assert.match(css, /body\.eink a\s*\{[^}]*text-decoration:\s*underline/, "墨水屏下链接靠下划线区分");
  assert.match(css, /body\.eink \.hero \.eyebrow[^{]*\{[^}]*color:\s*var\(--black\)/);
  assert.match(css, /body\.eink \*[^{]*\{[^}]*animation:\s*none !important/, "帮助页在墨水屏下无动画");
});

// ───────── 最小假 DOM：真跑 shell.js（只实现它用到的部分，写法照 test/pwa.test.mjs）─────────
const kebab = (k) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
class FNode {
  constructor() { this.parentNode = null; this.childNodes = []; this.nodeType = 1; this.text = ""; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get textContent() { return this.nodeType === 3 ? this.text : this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(v) { for (const c of [...this.childNodes]) c.remove(); this.text = ""; if (v !== "") this.append(String(v)); }
  append(...nodes) { for (let n of nodes) { if (!(n instanceof FNode)) n = new FText(String(n)); n.remove(); n.parentNode = this; this.childNodes.push(n); } }
  prepend(...nodes) { for (const n of nodes.slice().reverse()) { if (!(n instanceof FNode)) n = new FText(String(n)); n.remove(); n.parentNode = this; this.childNodes.unshift(n); } }
  remove() { if (this.parentNode) { this.parentNode.childNodes = this.parentNode.childNodes.filter((c) => c !== this); this.parentNode = null; } }
  replaceChildren(...nodes) { for (const c of [...this.childNodes]) c.remove(); this.append(...nodes); }
}
class FText extends FNode { constructor(t) { super(); this.nodeType = 3; this.text = String(t); } }
function matches(el, sel) {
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
  for (const one of sel.split(",")) { const parts = one.trim().split(/\s+/); let node = el, i = parts.length - 1, good = compound(node, parts[i--]);   // 从右往左：最后一段是自己，前面的依次是祖先
    for (; good && i >= 0; i--) { for (node = node.parentNode; node && !(node instanceof FElement && compound(node, parts[i])); node = node.parentNode); good = !!node; }
    if (good) return true; }
  return false;
}
class FElement extends FNode {
  constructor(tag) { super(); this.tagName = tag.toUpperCase(); this.attrs = new Map(); }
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
// 每个场景重新执行一次 shell.js（查询串让 Node 当作新模块），globals 换成该场景的假 location / localStorage。
// 换过的 globals 用完要还原：后面的浏览器级用例还要用真的 fetch / WebSocket。
const GLOBALS = ["document", "localStorage", "matchMedia", "MutationObserver", "fetch", "addEventListener", "location", "navigator"];
const REAL = Object.fromEntries(GLOBALS.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
const restoreGlobals = () => {
  for (const k of GLOBALS) {
    if (REAL[k]) Object.defineProperty(globalThis, k, REAL[k]);
    else delete globalThis[k];
  }
};
function page({ search = "", stored = {}, page = "map" } = {}) {
  const html = new FElement("html"), body = new FElement("body");
  html.lang = "zh-CN"; html.append(body); body.dataset.page = page;
  const store = new Map(Object.entries(stored));
  Object.assign(globalThis, {
    document: { documentElement: html, body, activeElement: null, createElement: (t) => new FElement(t), createElementNS: (_ns, t) => new FElement(t), createTextNode: (t) => new FText(t),
      getElementById: (id) => html.querySelector("#" + id), querySelectorAll: (sel) => html.querySelectorAll(sel), querySelector: (sel) => html.querySelector(sel), addEventListener() {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    MutationObserver: class { observe() {} },
    fetch: async () => ({ ok: true, json: async () => ({ mock: false }) }),
    addEventListener() {},
    location: { protocol: "http:", hostname: "127.0.0.1", search, href: "http://127.0.0.1:5178/" + search },
  });
  Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true, writable: true });
  return { body, store, shell: () => html.querySelector("#shell") };
}
const loadShell = () => import(`../public/shell.js?polish=${Date.now()}-${Math.random()}`);

describe("壳：墨水屏开关（最小假 DOM 真跑 shell.js）", () => {
  after(restoreGlobals);

  test("墨水屏开关（walk-15）：?eink=1 立即生效并记到本设备；之后的装壳页从本设备读回，不再变回彩色", async () => {
    const a = page({ search: "?eink=1", page: "help" });
    await loadShell();
    assert.ok(a.body.classList.contains("eink"), "带参数进入：立即套上 body.eink");
    assert.equal(a.store.get("dyna.eink"), "1", "记到本设备");
    for (const name of ["map", "teacher", "report", "lab", "help", "learn"]) {
      const b = page({ search: "", stored: { "dyna.eink": "1" }, page: name });
      await loadShell();
      assert.ok(b.shell(), `${name}：壳装上了（前置）`);
      assert.ok(b.body.classList.contains("eink"), `${name}：网址不带参数也从本设备读回墨水屏`);
      assert.equal(b.store.get("dyna.eink"), "1");
    }
    // 没开过墨水屏的设备：不凭空打开，也不往本设备写东西
    const c = page({ search: "", page: "map" });
    await loadShell();
    assert.equal(c.body.classList.contains("eink"), false);
    assert.equal(c.store.has("dyna.eink"), false, "没有参数时不写本设备");
  });

  test("墨水屏开关（walk-15）：去掉网址参数不会自动退出；?eink=0 是退出参数并同样记住", async () => {
    // 记着「开」的设备，用不带参数的网址进来：仍是墨水屏（上一条已证）。?eink=0：关掉并记住
    const off = page({ search: "?eink=0", stored: { "dyna.eink": "1" }, page: "help" });
    await loadShell();
    assert.equal(off.body.classList.contains("eink"), false, "退出参数立即生效");
    assert.equal(off.store.get("dyna.eink"), "0", "退出也记住");
    const next = page({ search: "", page: "map" });
    await loadShell();
    assert.equal(next.body.classList.contains("eink"), false, "下一页不再变回墨水屏");
    // 书架页例外：app.js（冻结件）只在加载时认 ?eink=1，壳不替它摘 body.eink，免得界面与它的墨迹状态对不上；退出走「设置」
    const shelf = page({ search: "?eink=0", stored: { "dyna.eink": "1" }, page: "learn" });
    await loadShell();
    assert.equal(shelf.store.get("dyna.eink"), "1", "书架页不替 app.js 记退出");
    assert.equal(shelf.body.classList.contains("eink"), true, "书架页的 body.eink 由 app.js 自己管，壳不动");
  });
});

test("帮助页自己的墨水屏判定：认 ?eink=1 与 ?eink=0 并记到本设备，不带参数时读本设备", () => {
  // help.js 顶层直接操作页面，不能整个导入：只把「墨水屏参数」那一段放进沙箱真跑
  const start = HELP_JS.indexOf("// 墨水屏参数"), end = HELP_JS.indexOf("\napplyLang();", start);
  assert.ok(start > 0 && end > start, "找到墨水屏那一段");
  const run = (search, stored) => {
    const cls = new Set(), mem = new Map(stored ? [["dyna.eink", stored]] : []);
    vm.runInNewContext(HELP_JS.slice(start, end), { URLSearchParams, location: { search }, localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) },
      document: { body: { classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) } } } });
    return { on: cls.has("eink"), stored: mem.get("dyna.eink") };
  };
  assert.deepEqual(run("?eink=1", null), { on: true, stored: "1" }, "带参数进入：立即生效并记住");
  assert.deepEqual(run("?eink=0", "1"), { on: false, stored: "0" }, "退出参数：立即退出并记住");
  assert.deepEqual(run("", "1"), { on: true, stored: "1" }, "不带参数：读本设备记下的开关");
  assert.deepEqual(run("", null), { on: false, stored: undefined }, "没开过：不打开，也不往本设备写");
});

// ───────── ③ 浏览器级：隔离的 --mock 服务 + 无头 Edge（一个实例）─────────
const EDGE = [process.env.EDGE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"]
  .filter(Boolean).find((p) => fs.existsSync(p)) || null;
const EDGE_ARGS = (cdpPort, profileDir) => ["--headless=new", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profileDir}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-extensions", "--disable-background-networking", "about:blank"];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function killEdge(child) {
  if (!child || !child.pid) return;
  if (process.platform === "win32" && child.exitCode === null && child.signalCode === null) {
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  }
  try { child.kill(); } catch {}
}
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
// 最小 CDP 客户端（Node 自带的 WebSocket，零依赖），写法照 scripts/qa-shots.mjs
class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.seq = 1; this.pending = new Map(); }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error("CDP 连接失败"));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: ok, reject: bad } = this.pending.get(msg.id); this.pending.delete(msg.id);
          msg.error ? bad(new Error(msg.error.message)) : ok(msg.result);
        }
      };
    });
  }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  close() { try { this.ws.close(); } catch {} }
}
// 临时数据目录 + vault 副本：绝不碰真实的 data/ 与 vault/，也不碰 5178（主人自己的实例）
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d.toString(); });
    child.stderr.on("data", (d) => { out += d.toString(); });
    child.once("exit", (code) => reject(new Error(`临时服务提前退出（${code}）：${out.slice(-600)}`)));
    (async () => {
      for (let i = 0; i < 75; i++) {
        try { if ((await fetch(`http://127.0.0.1:${port}/api/config`, { signal: AbortSignal.timeout(1500) })).ok) return resolve(child); } catch {}
        await wait(200);
      }
      reject(new Error("临时服务没有在 15 秒内就绪：" + out.slice(-600)));
    })();
  });
}
async function stopServer(child) {
  if (!child) return;
  child.removeAllListeners("exit");
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  try { child.kill(); } catch {}
  await wait(250);
}

describe("浏览器级：帮助页与墨水屏（隔离的 --mock 服务 + 无头 Edge，一个实例）", { skip: EDGE ? false : "没找到 Edge（可用环境变量 EDGE_PATH 指定），跳过浏览器级用例" }, () => {
  let server, edge, cdp, base, dirs = [];
  const cleanupSync = () => killEdge(edge);
  before(async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polishhelpeink-data-"));
    const vaultDir = path.join(dataDir, "vault");
    for (const dir of ["concepts", "method", "misconceptions", "_meta"]) {
      const from = path.join(ROOT, "vault", dir);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(vaultDir, dir), { recursive: true });
    }
    dirs.push(dataDir);
    const port = await freePort();
    assert.notEqual(port, 5178);
    base = `http://127.0.0.1:${port}`;
    server = await startServer(port, dataDir, vaultDir);
    const cdpPort = await freePort(), profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-polishhelpeink-profile-"));
    dirs.push(profileDir);
    edge = spawn(EDGE, EDGE_ARGS(cdpPort, profileDir), { stdio: "ignore" });
    process.once("exit", cleanupSync);
    let up = false;
    for (let i = 0; i < 75 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).ok; } catch { await wait(200); } }
    if (!up) throw new Error("Edge 的调试口没有就绪");
    const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: "PUT" })).json();
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
  });
  after(async () => {
    process.removeListener("exit", cleanupSync);
    cdp?.close();
    killEdge(edge);
    await wait(300);
    await stopServer(server);
    for (let i = 0; i < 6; i++) {   // 刚结束的 Edge 可能还占着临时 profile：删不掉就稍等再试
      for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
      if (dirs.every((d) => !fs.existsSync(d))) break;
      await wait(250);
    }
  });

  // 在页面里跑一段脚本（函数会原样传过去，不能引用这边的闭包）
  const ev = async (fn, ...args) => {
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      expression: `(${fn})(${args.map((a) => JSON.stringify(a)).join(",")})`, awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw new Error("页面内脚本出错：" + (exceptionDetails.exception?.description || exceptionDetails.text));
    return result.value;
  };
  const until = async (fn, what, args = []) => {
    for (let i = 0; i < 100; i++) {
      const v = await ev(fn, ...args).catch(() => null);
      if (v) return v;
      await wait(100);
    }
    throw new Error("等不到：" + what);
  };
  const open = async (file, query = "") => {
    const url = `${base}/${file}${query}`;
    // 在旧文档上留个记号：同一个网址连开两次时，不会把旧页面的状态当成新页面的
    await ev(() => { window.__stale = true; }).catch(() => {});
    await cdp.send("Page.navigate", { url });
    await until((u) => !window.__stale && location.href === u && document.readyState === "complete" && !!document.getElementById("shell"), "页面与壳：" + url, [url]);
    await wait(100);
    return ev(() => ({ eink: document.body.classList.contains("eink"), stored: localStorage.getItem("dyna.eink"), page: document.body.dataset.page }));
  };
  const openBare = async (file) => {   // 沉浸页（引导课等）不装壳：只等加载完成
    const url = `${base}/${file}`;
    await ev(() => { window.__stale = true; }).catch(() => {});
    await cdp.send("Page.navigate", { url });
    await until((u) => !window.__stale && location.href === u && document.readyState === "complete", "沉浸页：" + url, [url]);
    return ev(() => ({ eink: document.body.classList.contains("eink"), shell: !!document.getElementById("shell") }));
  };

  test("?eink=1 进入后本设备记住了开关，第二个页面也带上 body.eink；?eink=0 退出并记住", { timeout: 40_000 }, async () => {
    // 临时的浏览器配置是全新的，本设备上还没有任何记忆（about:blank 上读不了本地存储，所以先导航再断言）
    const first = await open("help.html", "?eink=1");
    assert.equal(first.eink, true, "带参数的那一页是墨水屏");
    assert.equal(first.stored, "1", "开关记到了本设备");
    const second = await open("map.html");   // 点导航过去的页面：网址不带参数
    assert.equal(second.eink, true, "第二个页面（地图）不再变回彩色");
    assert.equal(second.stored, "1");
    const third = await open("help.html");
    assert.equal(third.eink, true, "帮助页同样保持墨水屏");
    // 帮助页在墨水屏下：链接靠下划线区分、点缀色转黑、底色纯白、无过渡
    const help = await ev(() => {
      const cs = (sel) => getComputedStyle(document.querySelector(sel));
      return { link: cs(".help-nav a").textDecorationLine, linkColor: cs(".help-nav a").color, eyebrow: cs(".hero .eyebrow").color,
        btn: cs(".help-replay a").textDecorationLine, transition: cs(".help-nav a").transitionDuration, bg: getComputedStyle(document.body).backgroundColor };
    });
    assert.deepEqual([help.link, help.linkColor, help.eyebrow, help.btn], ["underline", "rgb(0, 0, 0)", "rgb(0, 0, 0)", "none"], "链接：黑色 + 下划线；按钮不画下划线");
    assert.deepEqual([help.transition, help.bg], ["0s", "rgb(255, 255, 255)"], "无过渡，底色纯白");
    // 壳在墨水屏下：选中项黑白 + 描边，无过渡
    const shell = await ev(() => {
      const on = document.querySelector('.shell-item[aria-current="page"]'), cs = getComputedStyle(on);
      return { bg: cs.backgroundColor, fg: cs.color, outline: cs.outlineStyle, outlineColor: cs.outlineColor, weight: cs.fontWeight, transition: cs.transitionDuration, animation: cs.animationName };
    });
    assert.deepEqual([shell.bg, shell.fg, shell.outline, shell.outlineColor], ["rgb(0, 0, 0)", "rgb(255, 255, 255)", "solid", "rgb(0, 0, 0)"], "选中项黑白反转 + 黑色描边");
    assert.equal(shell.weight, "700", "选中项的字更粗");
    assert.ok(["0s", ""].includes(shell.transition) && ["none", ""].includes(shell.animation), `无过渡无动画（${JSON.stringify(shell)}）`);
    // 沉浸页（不装壳）：引导课自己读本设备的同一个开关，不会因为换页变回彩色
    const guide = await openBare("guide.html");
    assert.deepEqual([guide.shell, guide.eink], [false, true], "引导课不装壳，但认本设备记下的墨水屏开关");
    const exited = await open("help.html", "?eink=0");
    assert.equal(exited.eink, false, "?eink=0 退出");
    assert.equal(exited.stored, "0", "退出也记住");
    const after = await open("map.html");
    assert.equal(after.eink, false, "退出后的下一页是彩色");
  });

  test("帮助页语言：标题、aria、<html lang> 与正文同一优先级（网址 > 本设备 > 服务端配置），正文显示前语言已定", { timeout: 40_000 }, async () => {
    const post = (lang) => fetch(`${base}/api/config`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lang }) });
    const look = () => ev(() => ({
      title: document.title, lang: document.documentElement.lang, aria: document.querySelector(".help-nav").getAttribute("aria-label"),
      cjk: [...document.querySelectorAll("[data-i18n]")].filter((el) => /[\u3400-\u4dbf\u4e00-\u9fff]/.test(el.textContent.replace(/启动Dynabook\.bat/g, ""))).length,   // 启动文件名是允许的例外
      pending: document.documentElement.hasAttribute("data-lang-pending"), visible: getComputedStyle(document.body).visibility,
      h1: document.querySelector("h1").textContent,
    }));
    await ev(() => localStorage.removeItem("dyna.lang"));
    await post("zh");
    const byUrl = await open("help.html", "?lang=en");
    assert.equal(byUrl.page, "help");
    const a = await until(() => document.querySelector(".help-nav").getAttribute("aria-label") === "Page sections" && !document.documentElement.hasAttribute("data-lang-pending") ? true : null, "英文套上并放出正文").then(() => look());
    assert.deepEqual([a.title, a.lang, a.aria, a.cjk, a.pending, a.visible], ["Dynabook · Help", "en", "Page sections", 0, false, "visible"]);
    // 在页面上切回中文：标题与 aria 跟着换，网址里的 ?lang 摘掉，记到本设备
    await ev(() => document.getElementById("btnLang").click());
    const b = await look();
    assert.deepEqual([b.title, b.lang, b.aria, b.h1], ["使用帮助 · Dynabook", "zh-CN", "页面导航", STR.zh.h1]);
    assert.equal(await ev(() => localStorage.getItem("dyna.lang")), "zh");
    assert.equal(await ev(() => new URLSearchParams(location.search).has("lang")), false, "网址里的 ?lang 已摘掉");
    // 本设备 > 服务端配置：服务端改成英文，本设备记着中文 → 仍是中文
    await post("en");
    const c = await open("help.html").then(() => until(() => !document.documentElement.hasAttribute("data-lang-pending") ? true : null, "放出正文")).then(() => look());
    assert.deepEqual([c.title, c.aria, c.visible], ["使用帮助 · Dynabook", "页面导航", "visible"]);
    // 服务端配置：本设备没选过 → 跟着「设置」里的界面语言
    await ev(() => localStorage.removeItem("dyna.lang"));
    const d = await open("help.html").then(() => until(() => document.title === "Dynabook · Help" && !document.documentElement.hasAttribute("data-lang-pending") ? true : null, "跟着服务端配置换成英文")).then(() => look());
    assert.deepEqual([d.title, d.lang, d.aria, d.cjk, d.visible], ["Dynabook · Help", "en", "Page sections", 0, "visible"]);
    // 网址 > 本设备：本设备记着英文，网址指定中文 → 中文
    await ev(() => localStorage.setItem("dyna.lang", "en"));
    const e = await open("help.html", "?lang=zh").then(() => until(() => !document.documentElement.hasAttribute("data-lang-pending") ? true : null, "放出正文")).then(() => look());
    assert.deepEqual([e.title, e.aria], ["使用帮助 · Dynabook", "页面导航"]);
    await post("zh");
  });
});
