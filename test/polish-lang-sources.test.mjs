// 打磨轮 · 各页面的语言来源统一 + 引导课 / 自由实验室 / 自由探索的双语与体验缺陷。
// 对应审计：lang-02 / 03 / 08 / 10 / 18、front2-03 / 08 / 09 / 11 / 12 / 16 / 18 / 21、walk-02 / 03 / 30 / 33、learn-21。
// 进程内：语言优先级的纯函数（从页面源码里取出来跑）、中英文案成对、墨水屏下不播动画的源码断言、paper.js 不含颜色字面值、
//        沙箱宿主只认当前请求的回包（假 iframe + 真 MessageChannel）。
// 浏览器级：隔离的 --mock 服务（临时数据目录 + vault 副本 + 随机端口）+ 无头 Edge（一个实例，用完即关），
//        不碰 5178 端口，不读写真实的 data/ 与 vault/。页面脚本顶层直接操作页面，测试里不导入它们（只增不改）。
import assert from "node:assert/strict";
import test, { describe, before, after } from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readPreferredLang } from "../public/i18n.js";
import { guides } from "../public/guide-data.js";
import { english } from "../public/guide-en.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, "public", f), "utf8").replace(/\r\n/g, "\n");   // 归一换行：全新检出在 Windows 上是 CRLF，源码断言不能依赖 LF
const LAB = read("lab.js"), LAB_HTML = read("lab.html");
const STUDIO = read("studio.js"), STUDIO_HTML = read("studio.html");
const GUIDE = read("guide.js"), GUIDE_HTML = read("guide.html");
const DISCOVERY = read("discovery.js"), DISCOVERY_HTML = read("discovery.html");
const PAPER = read("paper.js");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
// 与发版检查同一条：paper.js 里不允许出现颜色字面值
const HEX = /#[0-9a-fA-F]{3,8}/;
// 红线 11：新增文案里不该出现的技术词（「模型」「接口」「请求」这类词不进学习者界面）
const TECHY = /\b(json|api|http|status|code|server|request|endpoint|localStorage|DeepSeek|MiniMax|Claude)\b|字段|协议|状态码|接口|请求|模型/i;
const fakeStorage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); } };
};
const noStorage = { getItem() { throw new Error("denied"); } };

// 页面脚本顶层直接操作页面，不能整份导入：把导出的纯函数从源码里取出来，配上它用到的那一个依赖后运行
const fnFrom = (src, name, deps = {}) => {
  const m = src.match(new RegExp(`^export function ${name}\\([^\\n]*\\{[^]*?^\\}`, "m"));
  assert.ok(m, `源码里应有导出的纯函数 ${name}()`);
  return new Function(...Object.keys(deps), m[0].replace(/^export /, "") + `\nreturn ${name};`)(...Object.values(deps));
};
// 翻译函数 s("中文","English") / say / t / tr / T：第一个参数是中文、第二个是英文（惰性匹配到各自收尾的引号）
const PAIR = /\b(s|say|t|tr|T)\(\s*(["'`])((?:[^\\]|\\.)*?)\2\s*,\s*(["'`])((?:[^\\]|\\.)*?)\4/g;
const pairs = (src) => [...src.matchAll(PAIR)].map((m) => ({ zh: m[3], en: m[5] }));
// 写死、不随语言换的界面文案：给 textContent / placeholder / title / aria-label 赋值的语句里有中文，
// 中文却不在翻译函数的参数里、整句也不是按 en / EN / bookEn 分两种语言（与 test/ui-polish.test.mjs 查自由实验室的做法同一思路）。
// 只查写界面的语句：匹配服务端原话的正则、只进开发日志的 rawLog、给模型看的请求，都不在此列。
const UI_WRITE = /\.(textContent|placeholder|innerText|title)\s*=|setAttribute\("aria-label"/;
function hardcodedUiChinese(src) {
  return src.replace(/\r\n/g, "\n").split("\n")
    .map((line, i) => [line.replace(/\/\*[^]*?\*\//g, "").replace(/\/\/.*$/, ""), i])
    .filter(([code]) => CJK.test(code) && UI_WRITE.test(code))
    .filter(([code]) => !/\b(s|say|t|tr|T)\(/.test(code) && !/\b(en|EN|bookEn)\?/.test(code))
    .map(([, i]) => i + 1);
}
// 界面文字成对：英文一侧不含中文（语言切换按钮例外——它写的就是「点了会换成的那种语言」的名字）；没有写死的中文
function assertBilingual(src, name) {
  for (const { zh, en } of pairs(src)) {
    assert.ok(zh.trim(), `${name}：中文不能为空`);
    if (zh === "English" && en === "中文") continue;
    assert.equal(CJK.test(en), false, `${name}：英文文案里有中文「${en.slice(0, 40)}」`);
  }
  assert.deepEqual(hardcodedUiChinese(src), [], `${name}：有不随语言换的中文（行号见上）`);
}

// ───────── ① 互动课页（lang-02 / walk-02 / walk-03 / walk-30） ─────────
test("互动课页判定语言：网址 > 本设备（dyna.lang）> 本页旧选择（lab.lang）> 本标签页里记下的服务端配置；都没有 → null", () => {
  const pick = fnFrom(LAB, "readLabLang", { readPreferredLang });
  assert.deepEqual(pick("?lang=en", fakeStorage({ "dyna.lang": "zh" }), fakeStorage()), { lang: "en", fromUrl: true }, "网址最优先");
  assert.deepEqual(pick("?dev=1&lang=zh", fakeStorage({ "dyna.lang": "en" }), fakeStorage()), { lang: "zh", fromUrl: true }, "lang 不在末尾也认");
  assert.deepEqual(pick("", fakeStorage({ "dyna.lang": "en", "lab.lang": "zh" }), fakeStorage()), { lang: "en", fromUrl: false }, "本设备选过的压过本页旧选择");
  assert.deepEqual(pick("", fakeStorage({ "lab.lang": "en" }), fakeStorage()), { lang: "en", fromUrl: false }, "只剩旧选择时仍认它");
  assert.deepEqual(pick("", fakeStorage({ "lab.lang": "zh" }), fakeStorage({ "lab.cfgLang": "en" })), { lang: "zh", fromUrl: false }, "旧选择排在本标签页记下的服务端配置之前");
  assert.deepEqual(pick("", fakeStorage(), fakeStorage({ "lab.cfgLang": "en" })), { lang: "en", fromUrl: false });
  assert.equal(pick("", fakeStorage(), fakeStorage()), null, "都没有 → 交给服务端配置");
  assert.equal(pick("?lang=fr", fakeStorage({ "lab.lang": "ja" }), fakeStorage({ "lab.cfgLang": "de" })), null, "不认识的值忽略");
  assert.equal(pick("", noStorage, noStorage), null, "本地存储被禁用不抛错");
});

test("互动课页接上了全站的语言来源：切换时写 dyna.lang、摘掉网址里的 ?lang；网址带语言进来时记到本设备；不再只写 lab.lang", () => {
  assert.match(LAB, /^import \{readPreferredLang, rememberLang\} from "\.\/i18n\.js";/m, "与书架 / 笔记本页同一个来源");
  assert.match(LAB, /^const picked = readLabLang\(location\.search, localStorage, sessionStorage\);/m);
  assert.match(LAB, /^if \(picked\?\.fromUrl\) rememberLang\(en \? "en" : "zh"\);/m, "网址带 ?lang 进来：记到本设备，后面的页面跟得上（walk-03）");
  assert.match(LAB, /\$\("lang"\)\.onclick=\(\)=>\{rememberLang\(en\?"zh":"en"\);location\.reload\(\)\};/, "切换按钮：写本设备、摘掉网址参数、刷新");
  assert.doesNotMatch(LAB, /setItem\("lab\.lang"/, "不再往只有本页认的旧键里写");
  assert.doesNotMatch(LAB, /getItem\("lab\.lang"\) \|\|/, "旧键不再压在网址前面");
  // 服务端配置兜底：记在本标签页里再重开一次，不写本设备
  assert.match(LAB, /sessionStorage\.setItem\("lab\.cfgLang", "en"\)/);
  assert.doesNotMatch(LAB.slice(LAB.indexOf('fetch("/api/config")')), /localStorage\.setItem|rememberLang/, "服务端配置不钉死在本设备上");
});

test("互动课页：页面上的字全部随语言换，中英成对；课名与书架一致（walk-30）", () => {
  assertBilingual(LAB, "lab.js");
  assert.match(LAB, /say\("盐、油与水","Salt, oil & water"\)/);
  assert.match(LAB, /say\("凯撒之后的罗马","Rome after Caesar"\)/);
  assert.match(LAB, /document\.title=label\+" · Dynabook"/);
  assert.equal(LAB_HTML.match(/<title>([^<]*)<\/title>/)[1], "Dynabook", "静态标题语言中性，由脚本按语言设置");
});

// ───────── ② 自由实验室页（lang-03 / A17 / front2-18） ─────────
test("自由实验室页接上了全站的语言来源：网址 > 本设备 > 服务端配置，且进页面先按网址 / 本设备套一次", () => {
  assert.match(STUDIO, /^import \{readPreferredLang\} from "\.\/i18n\.js";/m);
  assert.match(STUDIO, /^let EN=readPreferredLang\(location\.search,localStorage\)==="en";/m, "配置返回前先按网址 / 本设备套一次，英文用户不先闪一屏中文");
  assert.match(STUDIO, /\(readPreferredLang\(location\.search,localStorage\)\|\|c\.lang\)==="en";\s*if\(next!==EN\)\{EN=next;renderHistory\(\);applyLang\(\)\}/, "本地没选过语言时才以服务端配置为准");
  assert.doesNotMatch(STUDIO, /EN=c\.lang==="en"/, "不再只认服务端配置");
  assert.equal(STUDIO_HTML.match(/<title>([^<]*)<\/title>/)[1], "Dynabook", "静态标题语言中性");
});

test("自由实验室：空问题时替学生补的两句默认请求中英成对（A17）", () => {
  assert.match(STUDIO, /T\("读懂我的手写，按我的意思继续","Read my handwriting and continue"\)/);
  assert.match(STUDIO, /T\("根据刚才的操作，解释一个值得追问的新现象","Based on what I just did, explain something worth asking about next"\)/);
  assertBilingual(STUDIO, "studio.js");
});

test("自由实验室：本地存的进度结构不对时当全新的，不再在 restore 里抛未捕获异常（front2-18）", () => {
  const load = fnFrom(STUDIO, "readProgress");
  const fresh = { scene: null, history: [], events: [], ink: [], round: 0 };
  const good = { book: { ...fresh, round: 2 }, past: [fresh] };
  assert.deepEqual(load(JSON.stringify(good)), good, "正常的进度原样读出");
  assert.equal(load(null), null, "没存过");
  for (const bad of ['{book:{}}', '"42"', "42", "null", "[]", "{}", "{book:null}", JSON.stringify({ book: { ...fresh, history: {} } }),
    JSON.stringify({ book: { ...fresh, ink: null } }), JSON.stringify({ book: { ...fresh, round: "3" } }), JSON.stringify({ book: { ...fresh, history: [null] } }), "not json"]) {
    assert.equal(load(bad), null, `结构不对当全新：${bad}`);
  }
  // 过去版本里有坏的：只丢掉坏的那几份，当前进度照用
  const mixed = load(JSON.stringify({ book: good.book, past: [fresh, 7, null, fresh] }));
  assert.deepEqual(mixed, { book: good.book, past: [fresh, fresh] });
  assert.match(STUDIO, /try\{saved=readProgress\(localStorage\.getItem\(storage\)\)\}catch\{\}/, "读进度时过一遍形状校验");
  assert.doesNotMatch(STUDIO, /\(\{book,past\}=JSON\.parse/, "不再把任何解析结果直接摊进 book / past");
});

// ───────── ③ 「笔记本不在了」提示（lang-08 / walk-33） ─────────
test("「笔记本不在了」提示的语言：网址 > 本设备；两处都没有才退回浏览器语言（lang-08）", async () => {
  const { goneLang } = await import("../public/nb-gone.js");
  assert.equal(typeof goneLang, "function", "nb-gone.js 导出纯函数 goneLang");
  const browser = { search: "?lang=en", storage: fakeStorage(), browser: "zh-CN" };
  assert.equal(goneLang({ ...browser, search: "?lang=en", storage: fakeStorage(), browser: "zh-CN" }), "en", "网址带 en、浏览器是中文 → 英文");
  assert.equal(goneLang({ ...browser, storage: fakeStorage({ "dyna.lang": "zh" }) }), "en", "网址压过本设备");
  assert.equal(goneLang({ ...browser, search: "", storage: fakeStorage({ "dyna.lang": "zh" }), browser: "en-US" }), "zh", "本设备选过的压过浏览器语言");
  assert.equal(goneLang({ ...browser, search: "", storage: fakeStorage(), browser: "en-US" }), "en", "都没选过才看浏览器");
  assert.equal(goneLang({ ...browser, search: "", storage: fakeStorage(), browser: "zh-CN" }), "zh");
  assert.equal(goneLang({}), "zh", "什么都没有不抛错");
  assert.equal(goneLang({ search: "", storage: noStorage, browser: "en-GB" }), "en", "本地存储被禁用不抛错");
  const GONE = read("nb-gone.js");
  assert.match(GONE, /document\.title\s*=\s*nb \?/, "提示页的标签标题跟着语言设置");
  assert.doesNotMatch(GONE, /const en = \/\^en\/i\.test\(navigator\.language/, "不再只看浏览器语言");
});

// ───────── ④ 引导课页与自由探索页（front2-03） ─────────
// DECISIONS（tmp/polish/DECISIONS.md 第 4 节「引导课课文跟界面语言」）：本用例原以「课文仍按笔记本语言」收尾（保守方案），现与主人拍板相反——
// 课文、示意图标注与追问的回答改跟界面语言；作答记录仍按笔记本语言存。
test("引导课页的界面语言：网址 > 本设备 > 服务端配置 > 笔记本创建时的语言；网址带 ?lang 时记到本设备；课文、示意图标注与追问的回答跟界面语言，作答记录仍按笔记本语言存", () => {
  assert.match(GUIDE, /^import \{readPreferredLang, rememberLang\} from "\.\/i18n\.js";/m);
  assert.match(GUIDE, /^const lang=local\|\|await askConfig\|\|nb\.lang;/m);
  assert.match(GUIDE, /^if\(local&&new URLSearchParams\(location\.search\)\.get\("lang"\)===local\)rememberLang\(local\);/m, "网址带 ?lang 进来：记到本设备");
  assert.doesNotMatch(GUIDE, /const en=nb\.lang==="en"/, "界面语言不再跟着笔记本创建时的语言");
  // DECISIONS（tmp/polish/DECISIONS.md 第 4 节）：这两条原为 /courseFor\(nb\.guide,nb\.lang\)/「课文语言不变（笔记本语言只管课文与发给模型的语言）」
  // 与 /sketch\(\$\("drawing"\),step\.visual,j\.page,r\.selection,nb\.lang==="en"\)/「示意图上的标注跟课文语言」，现同步为新行为。
  assert.match(GUIDE, /^const guide=courseFor\(nb\.guide,lang\),stored=courseFor\(nb\.guide,nb\.lang\),end=guide\.steps\.length;/m, "课文跟界面语言；另备一份笔记本语言的课只用来写作答记录");
  assert.match(GUIDE, /sketch\(\$\("drawing"\),step\.visual,j\.page,r\.selection,en\)/, "示意图上的标注跟界面语言");
  // 作答记录仍按笔记本语言存：lib/guide-sync.mjs 用存下的选项文字反查下标入账，存成界面语言的话，界面语言 ≠ 笔记本语言时作答证据会对不上
  assert.match(GUIDE, /Object\.assign\(r,recordChoice\(stored\.steps\[j\.page\]\.choices,i\)\);r\.attempts\.push\(r\.selected\);/, "作答时写进记录的是笔记本语言的选项文字");
  assert.doesNotMatch(GUIDE, /r\.selected=step\.choices\[i\]/, "不再把界面语言的选项文字存进记录");
  assert.match(GUIDE, /\bexplore\(\{nb:\{\.\.\.nb,lang\},endpoint,tr\}\);/, "手绘实验页的字跟着界面语言");
  assert.match(GUIDE, /^document\.documentElement\.lang=en\?"en":"zh-CN";/m);
  assert.match(GUIDE_HTML, /<title>Dynabook<\/title>/, "静态标题交给脚本");
});

test("自由探索页的界面语言：同一套优先级；网址带 ?lang 时记到本设备；发给模型与回放的语言仍按笔记本语言", () => {
  assert.match(DISCOVERY, /^import \{readPreferredLang, rememberLang\} from "\.\/i18n\.js";/m);
  assert.match(DISCOVERY, /^const lang=local\|\|\(config\.lang==="en"\?"en":config\.lang==="zh"\?"zh":null\)\|\|nb\.lang;/m);
  assert.match(DISCOVERY, /^if\(local&&new URLSearchParams\(location\.search\)\.get\("lang"\)===local\)rememberLang\(local\);/m);
  assert.doesNotMatch(DISCOVERY, /const en=nb\.lang==="en"/);
  assert.match(DISCOVERY, /language:bookEn\?"English":"Chinese"/, "给模型 / 回放的语言跟笔记本，不随界面变");
  assert.doesNotMatch(DISCOVERY, /fetch\("\/api\/config"\)[^\n]*mock===true/, "不再等字都写完了才去问是不是演示态");
  assert.equal(DISCOVERY_HTML.match(/<html lang="([^"]*)">/)[1], "zh-CN", "walk-33：静态文档语言不再写死英文");
  assert.doesNotMatch(DISCOVERY_HTML, />Sketchbook</, "右上角落款交给脚本按语言设置");
  assert.equal(DISCOVERY_HTML.match(/<title>([^<]*)<\/title>/)[1], "Dynabook");
});

// ───────── ⑤ 引导课页的硬编码与无障碍名称（T10 / front2-12） ─────────
test("引导课页：保存失败的两句、追问失败的提示、无障碍名称都随界面语言走（lang-10 / front2-12）", () => {
  assert.match(GUIDE, /tr\("保存失败，请重试","Couldn’t save\. Try again\."\)/);
  assert.match(GUIDE, /tr\("保存失败，请检查连接后重试。","Couldn’t save\. Check that Dynabook is running, then try again\."\)/);
  assert.doesNotMatch(GUIDE, /textContent="保存失败/, "不再写死中文");
  assert.match(GUIDE, /tr\("学习进度","Lesson steps"\)/);
  assert.match(GUIDE, /tr\("本页手写","Your handwriting on this page"\)/);
  assert.match(GUIDE, /setAttribute\("aria-label",tr\("学习进度","Lesson steps"\)\)/, "无障碍名称由脚本按语言设置");
  // 英文界面下不显示服务端只写了中文的句子（模型没答上来的那次 503）
  assert.match(GUIDE, /en&&CJK\.test\(reply\.error\)/);
  // 本次新增 / 改写的几句：中英成对，学习者语言，没有技术词
  const added = pairs(GUIDE).filter(({ zh }) => /保存失败|没有回答上来|学习进度|本页手写|上一页|手写$|重看落笔|撤一笔|打印小结|向笔记本提问|写下此刻的问题|提问|^历史插图/.test(zh));
  assert.ok(added.length >= 12, `找到新增 / 改写的文案（实际 ${added.length}）`);
  for (const { zh, en } of added) assert.doesNotMatch(zh + en, TECHY, `学习者语言的提示里没有技术词：${zh}`);
  assert.deepEqual([added.find(({ zh }) => zh === "AI 同桌这次没有回答上来，可以再试一次。笔记和本地小结都已经保留。")?.en],
    ["The AI deskmate didn’t answer this time. You can try again. Your notes and summary are kept."]);
  // 页面上写界面的语句里没有写死的中文（不进界面的内部标记，如 throw Error("保存失败")，不在此列）
  assert.deepEqual(hardcodedUiChinese(GUIDE), [], "引导课页上没有不随语言换的中文");
});

test("引导课「来源」行说的是学生需要知道的事，不带制作用的内部叫法；诚实标注仍在（lang-10 / A8 / A9）", () => {
  const JARGON = /剧本|分镜|微课/;
  for (const [name, g] of Object.entries(guides)) assert.doesNotMatch(g.source, JARGON, `${name} 课的来源行`);
  for (const [name, g] of Object.entries(english)) assert.doesNotMatch(g.source, /script|storyboard|micro-?lesson/i, `${name} 课的英文来源行`);
  assert.equal(guides.chemistry.source, "溶解与分层 · 教学资料");
  assert.equal(english.chemistry.source, "Solubility · lesson material");
  // DECISIONS（tmp/polish/DECISIONS.md 第 4 节「历史课来源行」）：原为 "教学示意图 S00–S09 · 台词为拟写"——「台词」「拟写」是制作过程的叫法，
  // 换成学习者能懂的说法；「教学示意」这一诚实标注保留，与英文 "Teaching illustrations … · words imagined" 同义。
  assert.equal(guides.history.source, "教学示意图 S00–S09 · 话是想象着写的");
  assert.equal(english.history.source, "Teaching illustrations S00–S09 · words imagined");
  assert.match(guides.history.source, /教学示意/);
  assert.match(english.history.source, /Teaching illustrations/);
  // 图下那行：去掉「罗马共和国微课」「手绘分镜」，保留「教学示意」的诚实标注；「台词为拟写」按 DECISIONS（第 4 节）换成「话是想象着写的」
  assert.equal([...GUIDE.matchAll(/tr\("历史插图 ","History illustration "\)\+key\+artNote/g)].length, 2, "矢量插图与图片两种情况同一句");
  assert.doesNotMatch(GUIDE, /微课|手绘分镜|hand-drawn scenes/);
  // DECISIONS（tmp/polish/DECISIONS.md 第 4 节）：原为 /教学示意（台词为拟写）/——诚实标注仍必须可见，措辞换成学习者语言
  assert.match(GUIDE, /教学示意图（话是想象着写的）/, "诚实标注必须继续可见");
  assert.doesNotMatch(GUIDE, /台词|拟写|分镜/, "来源行里不再有制作术语");
});

// ───────── ⑥ 英文引导课与中文对齐（T11 / lang-18 / learn-21） ─────────
test("英文引导课与中文同义：水分子的两端、比较的要求、答错后的解释、事实卡、中性反馈、历史观察（T11）", () => {
  const g = english.gravity, chem = english.chemistry, h = english.history;
  assert.match(chem.steps[3].prompt, /oxygen end/i);
  assert.match(chem.steps[3].prompt, /hydrogen ends? (?:are )?slightly positive/i);
  assert.doesNotMatch(chem.steps[3].prompt, /^Oxygen carries a slight negative charge/, "单独读是错话的那句已改");
  assert.match(g.steps[1].prompt, /or pick a distance/i);
  assert.match(g.steps[1].prompt, /double/i);
  assert.match(g.steps[1].prompt, /triple/i);
  assert.match(g.steps[2].reply[0], /forces are equal/i);
  assert.match(g.steps[2].reply[0], /lighter star has the greater acceleration/i);
  assert.match(g.facts[0].text, /Acceleration is how quickly velocity changes\./);
  assert.match(g.facts[0].text, /Mass or force alone doesn’t tell you the current speed\./);
  assert.doesNotMatch(g.steps[0].reply[0], /good guess/i, "对错误预测不作评价");
  assert.match(g.steps[0].reply[0], /You predicted inverse\./);
  assert.doesNotMatch(h.steps[1].observations[0], /\?$/, "观察不是问句");
  assert.match(h.steps[1].observations[0], /conspirators’ political goal/i);
  assert.match(h.steps[1].observations[0], /actual outcome/i);
  // 日期、答案、诚实标注不动
  assert.deepEqual(h.steps[1].labels, ["44 BCE", "43 BCE", "31 BCE", "27 BCE"]);
  assert.match(english.history.source, /Teaching illustrations/);
});

// ───────── ⑦ 墨水屏 / 减少动态效果下不做动画（front2-11） ─────────
test("引导课页：墨水屏或系统开了「减少动态效果」时不播动画，直接呈现结果（红线 7 / front2-11）", () => {
  assert.match(GUIDE, /^const still=document\.body\.classList\.contains\("eink"\)\|\|matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches;/m);
  assert.match(GUIDE, /^ {2}if\(still\)animate=false;/m, "示意图的落笔动画");
  assert.match(GUIDE, /mountArt\(\$\("art"\),key,\{animate\}\)/, "历史课插图跟着同一个 animate");
  assert.match(GUIDE, /if\(!animate\|\|still\)paint\(1\)/);
  assert.match(GUIDE, /^ {2}if\(still\)window\.requestAnimationFrame=/m, "手绘实验页的动画循环（在 fall.js / inquiry.js 里）直接落到终态");
  assert.match(GUIDE, /\$\("play"\)\.hidden=still\|\|/, "不做动画时收起「重看落笔」");
  // 手绘实验页的两个模块自己没有任何墨水屏判断，所以这一层拦截必须在 guide.js 里
  for (const m of ["fall.js", "inquiry.js"]) assert.doesNotMatch(read(m), /eink|reduced-motion/, `${m} 没有墨水屏判断（由 guide.js 统一处理）`);
});

// ───────── ⑧ 自由探索：停止、计时、无障碍名称（front2-08 / 09） ─────────
test("自由探索：生成可以停止、显示已等待秒数；翻页按钮与画布有无障碍名称（front2-08 / 09）", () => {
  assert.match(DISCOVERY, /new AbortController\(\)/, "生成与总结带上可取消的信号");
  assert.match(DISCOVERY, /method:"POST",headers:\{"Content-Type":"application\/json"\},signal,body:JSON\.stringify\(\{\s*engine:"discovery"/);
  assert.match(DISCOVERY, /Math\.floor\(\(Date\.now\(\)-started\)\/1000\)\+"s"/, "已等待秒数（写法照自由实验室）");
  assert.match(DISCOVERY, /stop:t\("停止生成","Stop"\)/);
  assert.match(DISCOVERY, /\$\("stop"\)\.onclick=\(\)=>controller\?\.abort\(\)/);
  assert.match(DISCOVERY, /t\("已停止。画好的实验都还在，可以重新提问。","Stopped\. The experiments already drawn are still here; you can ask again\."\)/);
  assert.match(DISCOVERY, /\$\("prev"\)\.setAttribute\("aria-label",t\("上一页","Previous page"\)\)/);
  assert.match(DISCOVERY, /\$\("forward"\)\.setAttribute\("aria-label",t\("下一页","Next page"\)\)/);
  assert.match(DISCOVERY, /canvas\.setAttribute\("aria-label",t\("实验画面：","Experiment drawing: "\)/, "实验画布的描述：标题 + 当前读数");
  assert.match(DISCOVERY_HTML, /<button hidden id="stop" type="button"><\/button>/);
  assert.equal([...DISCOVERY_HTML.matchAll(/<canvas[^>]*role="img"/g)].length, 2, "两块画布都按图片描述");
  assertBilingual(DISCOVERY, "discovery.js");
  assert.doesNotMatch(DISCOVERY_HTML.match(/<style>([^]*?)<\/style>/)[1], /:\s*(?:white|black|red|blue|gray|grey|yellow|green|orange)\b/i);
});

// ───────── ⑨ paper.js 的样式只用 tokens（front2-21 / 红线 2） ─────────
test("paper.js 不含颜色字面值：注入的样式只引用 tokens.css 里已有的变量（红线 2 / front2-21）", () => {
  assert.deepEqual(PAPER.match(HEX) || [], [], "不应出现 #rgb / #rrggbb");
  assert.doesNotMatch(PAPER, /:\s*(?:white|black|red|blue|gray|grey|yellow|green|orange)\b/i, "也不写颜色名");
  assert.doesNotMatch(PAPER, /fillStyle="|strokeStyle="/, "画布上的字色也取自 tokens");
  assert.match(PAPER, /getPropertyValue\("--guide-ink"\)/);
  const style = PAPER.match(/<style>([^]*?)<\/style>/)[1];
  for (const v of ["--white", "--black-soft", "--guide-line-soft", "--guide-quote-bg", "--ink", "--blue"]) {
    assert.ok(style.includes(`var(${v})`), `用到 tokens.css 的 ${v}`);
  }
  const tokens = read("tokens.css");
  for (const m of style.matchAll(/var\((--[\w-]+)\)/g)) assert.match(tokens, new RegExp(`${m[1]}:`), `tokens.css 里有 ${m[1]}`);
});

// ───────── ⑩ 沙箱宿主只认当前请求的回包（front2-16） ─────────
test("沙箱宿主只接受「当前等着的那一次请求」的回包：场景自己连发的帧一律丢弃，看门狗不被它们清掉（front2-16）", async () => {
  // 最小假环境：端口对之间按引用原样递送（浏览器里位图是转移过去的，到手仍是位图；Node 的真端口会把它克隆成普通对象）。
  // 测试扮演沙箱；帧用假的位图；页面不排下一帧
  class FakeBitmap { constructor(w = 1000, h = 620) { this.width = w; this.height = h; } close() {} }
  class FakePort {
    constructor() { this.peer = null; this.onmessage = null; this.closed = false; }
    postMessage(data) { queueMicrotask(() => { if (!this.closed) this.peer.onmessage?.({ data }); }); }   // 送到对端
    close() { this.closed = true; if (this.peer) this.peer.closed = true; }
  }
  const g = globalThis;
  const prev = { ImageBitmap: g.ImageBitmap, MessageChannel: g.MessageChannel, document: g.document, raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame };
  let iframe = null, port2 = null;
  const inbox = [], waiting = [];                     // 宿主发给沙箱的消息
  const fromHost = () => new Promise((resolve) => { if (inbox.length) resolve(inbox.shift()); else waiting.push(resolve); });
  g.ImageBitmap = FakeBitmap;
  g.MessageChannel = class { constructor() { this.port1 = new FakePort(); this.port2 = new FakePort(); this.port1.peer = this.port2; this.port2.peer = this.port1; } };
  g.document = { createElement: () => (iframe = { contentWindow: { postMessage: (_m, _t, [port]) => {
    port2 = port; port.onmessage = ({ data }) => { if (waiting.length) waiting.shift()(data); else inbox.push(data); };
  } }, remove() {} }), body: { append() {} } };
  g.requestAnimationFrame = () => 0; g.cancelAnimationFrame = () => {};
  const restore = () => {
    for (const [k, v] of Object.entries({ ImageBitmap: prev.ImageBitmap, MessageChannel: prev.MessageChannel, document: prev.document, requestAnimationFrame: prev.raf, cancelAnimationFrame: prev.caf })) {
      if (v === undefined) delete g[k]; else g[k] = v;
    }
  };
  let stage;
  try {
    const { startStage } = await import("../public/stage.js");
    const shown = [], errors = [];
    let report;
    const failed = new Promise((resolve) => { report = resolve; });
    stage = startStage({ code: "" }, (frame) => shown.push(frame), (e) => { errors.push(e); report(); });
    iframe.onload();                                  // 真实浏览器里 iframe 载入后，宿主把端口交给沙箱
    port2.postMessage({ ready: true });
    const first = await fromHost();
    assert.ok(first.scene, "桥就绪后宿主发出第一帧请求");
    // 场景代码不等宿主请求，连发伪造的帧：序号对不上，或根本没有序号
    for (const seq of [(first.seq ?? 0) + 7, undefined, "1", (first.seq ?? 0) + 1]) port2.postMessage({ seq, frame: new FakeBitmap(), state: "{}", t: 0 });
    port2.postMessage({ seq: first.seq, frame: new FakeBitmap(), state: "{}", t: 0 });      // 序号对的那一帧
    port2.postMessage({ seq: first.seq, frame: new FakeBitmap(), state: "{}", t: 1 });      // 同一次请求的第二帧
    port2.postMessage({ seq: first.seq, error: "late error" });                            // 迟到的报错
    port2.postMessage({ error: "Worker failed" });                                        // Worker 自己挂了（没有序号）
    await failed;                                     // 同一个端口按顺序送达：走到这里时上面几条都已处理完
    assert.equal(shown.length, 1, "只有序号对的那一帧交给页面；伪造的、重复的都丢弃");
    assert.deepEqual(errors, ["Worker failed"], "迟到的报错丢弃；Worker 自己挂了照常报错");
  } finally {
    stage?.stop();
    port2?.close();
    restore();
  }
});


// ───────── ⑪ 浏览器级：地图切英文 → 点壳导航进互动课仍是英文（walk-02 / lang-02） ─────────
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
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.seq = 1; this.pending = new Map(); this.handlers = new Map(); }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error("CDP 连接失败"));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: ok, reject: bad } = this.pending.get(msg.id); this.pending.delete(msg.id);
          msg.error ? bad(new Error(msg.error.message)) : ok(msg.result);
        } else if (msg.method) (this.handlers.get(msg.method) || []).forEach((fn) => fn(msg.params));
      };
    });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  close() { try { this.ws.close(); } catch {} }
}
function copyVault() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-langesrc-vault-"));
  for (const dir of ["concepts", "method", "misconceptions", "_meta"]) {
    const from = path.join(ROOT, "vault", dir);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(d, dir), { recursive: true });
  }
  return d;
}
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("server start timeout: " + out)); }, 15000);
    const onData = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(child); } };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); } });
  });
}
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}

describe("浏览器级：语言来源（隔离的 --mock 服务 + 无头 Edge，一个实例）", { skip: EDGE ? false : "没找到 Edge（可用环境变量 EDGE_PATH 指定），跳过浏览器级用例" }, () => {
  let server, edge, cdp, base, guideId;
  const dirs = [], errors = [];
  const cleanupSync = () => { killEdge(edge); };
  before(async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-langesrc-data-")), vaultDir = copyVault();
    dirs.push(dataDir, vaultDir);
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    server = await startServer(port, dataDir, vaultDir);
    // 一本按中文建的引导课本（演示种子之外另建一本，不依赖种子内容）
    const res = await fetch(base + "/api/notebooks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purpose: "盐和油放进水里，为什么只有盐看不见了", mode: "guide", guide: "chemistry", lang: "zh" }) });
    guideId = (await res.json()).id;
    const cdpPort = await freePort();
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-langesrc-profile-"));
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
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    cdp.on("Runtime.exceptionThrown", (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || ""}`.slice(0, 200)));
    cdp.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(`console.error: ${(p.args || []).map((a) => a.value ?? a.description ?? "").join(" ")}`.slice(0, 200)); });
  });
  after(async () => {
    process.removeListener("exit", cleanupSync);
    cdp?.close();
    killEdge(edge);
    await wait(300);
    await stopServer(server);
    for (let i = 0; i < 6; i++) {
      for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
      if (dirs.every((d) => !fs.existsSync(d))) break;
      await wait(250);
    }
  });
  // 在页面里跑一段脚本（函数会原样传过去，不能引用这边的闭包）
  const ev = async (fn, ...args) => {
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression: `(${fn})(${args.map((a) => JSON.stringify(a)).join(",")})`, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error("页面内脚本出错：" + (exceptionDetails.exception?.description || exceptionDetails.text));
    return result.value;
  };
  // 超时时报错时带上页面此刻的样子，方便定位
  const snapshot = async () => JSON.stringify(await ev(() => ({ href: location.href, lang: document.documentElement.lang, title: document.title, stored: localStorage.getItem("dyna.lang") })).catch(() => null));
  // 导航到某页并等到「地址对、文档加载完、ready() 为真」
  const open = async (url, ready, what) => {
    await cdp.send("Page.navigate", { url });
    for (let i = 0; i < 100; i++) {
      if (await ev((u) => location.href === u && document.readyState === "complete", url).catch(() => false) && await ev(ready).catch(() => false)) return;
      await wait(150);
    }
    throw new Error("页面没有就绪：" + what + " " + await snapshot());
  };
  // 页面自己会刷新 / 改写地址（切换语言、摘掉网址参数）：等到「路径对、文档加载完、ready() 为真」
  const settle = async (ready, what, pathname = null) => {
    for (let i = 0; i < 100; i++) {
      const there = pathname ? await ev((p) => location.pathname === p, pathname).catch(() => false) : true;
      if (there && await ev(() => document.readyState === "complete").catch(() => false) && await ev(ready).catch(() => false)) return;
      await wait(150);
    }
    throw new Error("页面没有稳定下来：" + what + " " + await snapshot());
  };
  const pickerReady = () => document.getElementById("pickerTitle")?.textContent.length > 0 && document.getElementById("lang")?.textContent.length > 0;

  test("地图页切到 English → 点壳导航进互动课仍是英文；在互动课页切换后全站跟着换；网址带语言进来会记到本设备", { timeout: 40000 }, async () => {
    // ① 地图页切英文：只写本设备，服务端配置仍是中文
    await open(`${base}/map.html`, () => !!document.getElementById("btnLang"), "地图页");
    await ev(() => document.getElementById("btnLang").click());
    await settle(() => document.documentElement.lang === "en" && !!document.getElementById("btnLang"), "地图页切换语言后", "/map.html");
    assert.equal(await ev(() => localStorage.getItem("dyna.lang")), "en", "地图页把选择记在本设备");
    assert.equal((await (await fetch(base + "/api/config")).json()).lang, "zh", "服务端配置仍是中文（互动课若是英文，只能是因为它认了本设备的选择）");
    // ② 点壳导航进互动课（修复前：必回中文）
    await ev(() => document.querySelector('#shell a[href="lab.html"]').click());
    await settle(pickerReady, "互动课选课页", "/lab.html");
    assert.equal(await ev(() => document.documentElement.lang), "en", "<html lang> 仍是英文");
    assert.equal(await ev(() => document.getElementById("pickerTitle").textContent), "Lessons");
    assert.equal(await ev(() => document.title), "Lessons · Dynabook");
    assert.deepEqual(await ev(() => [...document.querySelectorAll("#shell .shell-item .shell-txt")].map((a) => a.textContent)), ["Learn", "Lessons", "Map", "Teacher", "Help"], "壳上的文字也是英文");
    assert.equal(await ev(() => /[\u4e00-\u9fff]/.test(document.getElementById("picker").innerText + document.getElementById("pickerSub").textContent)), false, "选课页没有中文残留");
    // ③ 在互动课页点「中文」：写的是全站共用的本设备键，再回地图也是中文
    await ev(() => document.getElementById("lang").click());
    await settle(() => document.documentElement.lang === "zh-CN" && document.getElementById("pickerTitle")?.textContent.length > 0, "互动课页切换语言后");
    assert.equal(await ev(() => document.getElementById("pickerTitle").textContent), "互动课");
    assert.equal(await ev(() => localStorage.getItem("dyna.lang")), "zh", "切换写进 dyna.lang");
    assert.equal(await ev(() => localStorage.getItem("lab.lang")), null, "不再写只有本页认的旧键");
    await ev(() => document.querySelector('#shell a[href="map.html"]').click());
    await settle(() => document.documentElement.lang === "zh-CN" && !!document.getElementById("btnLang"), "回到地图页", "/map.html");
    // ④ 网址带 ?lang=en 进互动课：页面是英文，并记到本设备、网址里的参数被摘掉（地址会被页面自己改写，所以不等原地址）
    await cdp.send("Page.navigate", { url: `${base}/lab.html?lang=en&dev=1` });
    await settle(pickerReady, "带 ?lang=en 的互动课页", "/lab.html");
    assert.equal(await ev(() => document.documentElement.lang), "en");
    assert.equal(await ev(() => document.getElementById("pickerTitle").textContent), "Lessons");
    assert.equal(await ev(() => localStorage.getItem("dyna.lang")), "en", "网址里的语言记到本设备");
    assert.equal(await ev(() => location.search), "?dev=1", "网址里的 lang 被摘掉，其余参数保留");
    // ⑤ 同一个选择带到自由实验室与引导课页（界面文字），服务端配置仍是中文、课本是中文建的
    await open(`${base}/studio.html`, () => document.getElementById("studioName")?.textContent.length > 0 && document.getElementById("model")?.textContent.length > 0, "自由实验室页");
    assert.equal(await ev(() => document.documentElement.lang), "en", "自由实验室不再只认服务端配置");
    assert.equal(await ev(() => document.getElementById("studioName").textContent), "Open studio");
    await open(`${base}/guide.html?id=${guideId}&view=review`, () => document.getElementById("question")?.textContent.length > 0 && document.getElementById("steps")?.children.length > 0, "引导课页");
    assert.equal(await ev(() => document.documentElement.lang), "en", "引导课的界面语言不再跟着课本创建时的语言");
    assert.equal(await ev(() => document.querySelector("#talk summary").textContent), "Ask Dynabook");
    assert.equal(await ev(() => document.getElementById("steps").getAttribute("aria-label")), "Lesson steps");
    // 按钮、折叠标题这些界面文字没有中文残留（课文按笔记本语言，是中文，不在此列）
    const chrome = await ev(() => [...document.querySelectorAll("#print,#prev,#next,#pen,#undo,#play,#talk summary,#chat button")].map((el) => el.textContent).join("|"));
    assert.equal(/[\u4e00-\u9fff]/.test(chrome), false, `界面文字里有中文：${chrome}`);
    assert.deepEqual(errors, [], "全程 0 console error");
  });
});
