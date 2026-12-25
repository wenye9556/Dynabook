// 打磨轮 · 引导课课文跟界面语言 + 两处被锁住的不实文案。授权出处：tmp/polish/DECISIONS.md 第 4 节「其余产品行为」（主人 2026-12-25 拍板）：
//   ① 引导课：课文、示意图标注、课内按钮与提示、课内追问时模型的回答语言都跟界面语言（网址 ?lang > 本设备 > 服务端配置）；
//      作答记录仍按笔记本语言存——lib/guide-sync.mjs 用它反查选项下标入账，存成界面语言的话，界面语言 ≠ 笔记本语言时作答证据会对不上；
//      追问请求体带 uiLang，服务端据此选课的资料与既有指令段；没带时保持原样（按笔记本语言）。
//   ② 帮助页页脚第一行如实说「存在哪」（原先「所有数据都留在这台电脑上」与事实不符：请 AI 同桌帮忙时会发送页面截图与档案）。
//   ③ 历史课来源行去掉制作术语，保留「教学示意」的诚实标注（红线 11 允许的例外）。
// 进程内：页面脚本顶层直接操作页面，测试里不整份导入——导出的纯函数从源码里取出来跑，其余对源码断言；
//        证据入账用临时数据目录 + 知识库映射的副本。服务端与浏览器级：隔离的 --mock 服务（临时数据目录 + vault 副本 + 随机端口），
//        不碰 5178，不读写真实的 data/ 与 vault/；无头 Edge 一个实例，用完即关。
import assert from "node:assert/strict";
import test, { describe, before, after } from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { courseFor, guides, retrieve } from "../public/guide-data.js";
import { captions, english } from "../public/guide-en.js";
import { sketch } from "../public/guide-art.js";
import { syncNotebookEvidence } from "../lib/guide-sync.mjs";
import { readProjected } from "../lib/evidence.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");   // 归一换行：全新检出在 Windows 上是 CRLF，源码断言不能依赖 LF
const GUIDE = read("public/guide.js"), FALL = read("public/fall.js"), INQUIRY = read("public/inquiry.js");
const HELP_JS = read("public/help.js"), HELP_HTML = read("public/help.html");
const HELP = vm.runInNewContext("(" + HELP_JS.match(/const STR = (\{[^]*?\n\});/)[1] + ")");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
// 制作术语：不给学习者看（「教学示意」是允许保留的产品语义标注）
const JARGON = /台词|拟写|分镜|微课|剧本/;
// 页面脚本顶层直接操作页面，不能整份导入：把导出的纯函数从源码里取出来运行
const fnFrom = (src, name, deps = {}) => {
  const m = src.match(new RegExp(`^export function ${name}\\([^\\n]*\\{[^]*?^\\}`, "m"));
  assert.ok(m, `源码里应有导出的纯函数 ${name}()`);
  return new Function(...Object.keys(deps), m[0].replace(/^export /, "") + `\nreturn ${name};`)(...Object.values(deps));
};
// 页面上的翻译函数 tr(中文, English)：测试里按语言给一个同样的
const trOf = (lang) => (zh, en) => (lang === "en" ? en : zh);
// 源码里所有 tr("中文","English") 成对的文案
const PAIR = /\btr\(\s*(["'`])((?:[^\\]|\\.)*?)\1\s*,\s*(["'`])((?:[^\\]|\\.)*?)\3/g;
const pairsOf = (src) => [...src.matchAll(PAIR)].map((m) => ({ zh: m[2], en: m[4] }));

// ───────── ① 语言判定与追问请求体 ─────────
test("引导课：界面语言归一成两种（en / zh），课文与示意图标注取的都是界面语言，不再是笔记本创建时的语言", () => {
  const uiLangOf = fnFrom(GUIDE, "uiLangOf");
  assert.equal(uiLangOf("en"), "en");
  for (const v of ["zh", "zh-CN", undefined, null, "", "fr"]) assert.equal(uiLangOf(v), "zh", `「${v}」按中文`);
  // 界面语言的来处不变（网址 > 本设备 > 服务端配置 > 笔记本创建时的语言），由它得出追问用的 uiLang
  assert.match(GUIDE, /^const lang=local\|\|await askConfig\|\|nb\.lang;/m);
  assert.match(GUIDE, /^const uiLang=uiLangOf\(lang\);/m, "追问请求带的是界面语言");
  // 课文（课名、问题、每一步的标题 / 提示 / 选项 / 反馈、回顾）取界面语言；
  // 另备一份笔记本语言的课（stored）只用来写作答记录，见下一条用例
  assert.match(GUIDE, /^const guide=courseFor\(nb\.guide,lang\),stored=courseFor\(nb\.guide,nb\.lang\),end=guide\.steps\.length;/m, "课文跟界面语言");
  assert.match(GUIDE, /sketch\(\$\("drawing"\),step\.visual,j\.page,r\.selection,en\)/, "示意图上的标注跟界面语言");
  assert.doesNotMatch(GUIDE, /^const guide=courseFor\(nb\.guide,nb\.lang\)/m, "课文不再按笔记本创建时的语言");
  assert.doesNotMatch(GUIDE, /nb\.lang==="en"\?/, "页面上不再有按笔记本语言定的显示");
  // 课文与界面语言一致后，原先给课文几块另标语言的做法只在「这门课还没有英文版」时才需要
  assert.match(GUIDE, /^const courseEn=guide!==guides\[nb\.guide\];$/m);
  assert.match(GUIDE, /^if\(courseEn!==en\)for\(const k of \["steps","question","title","prompt","controls","observation","ask","answers","feedback","review"\]\)\$\(k\)\.lang=courseEn\?"en":"zh-CN";$/m);
});

test("追问请求体多带一个界面语言字段 uiLang：引导课页与手绘实验页的三个请求都带", () => {
  const askBody = fnFrom(GUIDE, "askBody");
  assert.deepEqual(askBody({ id: "nb1", question: "为什么", step: 1, finish: false }, "en"), { id: "nb1", question: "为什么", step: 1, finish: false, uiLang: "en" });
  assert.deepEqual(askBody({ id: "nb1", question: "", step: 4, finish: true }, "zh"), { id: "nb1", question: "", step: 4, finish: true, uiLang: "zh" }, "结课那一次也带");
  assert.match(GUIDE, /body:JSON\.stringify\(askBody\(\{id,question,step:j\.page,finish\},uiLang\)\)/, "页面发追问时经过 askBody()");
  // 手绘实验页的两个模块拿到的是 lang 换成界面语言的本子（guide.js 的 explore 分支），照同一写法带上
  assert.match(FALL, /JSON\.stringify\(\{id:nb\.id,step:0,question,observation,uiLang:nb\.lang==="en"\?"en":"zh"\}\)/, "牛顿大炮（fall.js）");
  assert.match(INQUIRY, /uiLang:nb\.lang==="en"\?"en":"zh"/, "化学手绘实验（inquiry.js）");
});

// ───────── ② 作答记录仍按笔记本语言存（证据链） ─────────
test("作答记录存的是笔记本语言下的选项文字（证据链按它反查下标）；界面按选项下标显示界面语言的那句", () => {
  const recordChoice = fnFrom(GUIDE, "recordChoice"), choiceShown = fnFrom(GUIDE, "choiceShown");
  const zh = courseFor("chemistry", "zh").steps[0].choices, en = courseFor("chemistry", "en").steps[0].choices;
  assert.deepEqual(zh, ["都溶解了", "盐溶解，油分层", "都沉到底部"]);
  assert.deepEqual(en, ["Both dissolve", "Salt dissolves. Oil separates.", "Both sink"]);
  // 中文笔记本在英文界面下点了第 2 项：存进 journey 的是中文那句（与中文界面下完全一样）和下标
  assert.deepEqual(recordChoice(zh, 1), { choice: 1, selected: "盐溶解，油分层" });
  // 显示：有下标按下标换成界面语言；没有下标（演示种子 / 旧记录只有 selected）就按笔记本语言的那句反查下标；都对不上时原样显示存下的文字
  assert.equal(choiceShown(recordChoice(zh, 1), zh, en), "Salt dissolves. Oil separates.");
  assert.equal(choiceShown({ selected: "盐溶解，油分层" }, zh, en), "Salt dissolves. Oil separates.");
  assert.equal(choiceShown({ selected: "盐溶解，油分层" }, zh, zh), "盐溶解，油分层");
  assert.equal(choiceShown({ selected: "谁掌握军队" }, courseFor("history", "zh").steps[0].choices, courseFor("history", "en").steps[0].choices), "Who controls the army?");
  assert.equal(choiceShown({ choice: 9, selected: "旧版选项" }, zh, en), "旧版选项", "下标越界不乱显示");
  assert.equal(choiceShown({ selected: "旧版选项" }, zh, en), "旧版选项", "文字对不上也不乱显示");
  assert.equal(choiceShown(undefined, zh, en), "", "没有记录时是空");
  // 页面：作答时写进记录的是 stored（笔记本语言）的选项，不是界面正在显示的那句；回顾页按 choiceShown() 显示
  assert.match(GUIDE, /Object\.assign\(r,recordChoice\(stored\.steps\[j\.page\]\.choices,i\)\);r\.attempts\.push\(r\.selected\);/);
  assert.doesNotMatch(GUIDE, /r\.selected=step\.choices\[i\]/, "不再把界面语言的选项文字存进记录");
  assert.match(GUIDE, /const chosen=k=>choiceShown\(j\.record\[k\],stored\.steps\[k\]\.choices,guide\.steps\[k\]\.choices\);/);
  assert.match(GUIDE, /tr\("我起初的选择　","My first idea   ·   "\)\+chosen\(0\)/);
  assert.match(GUIDE, /guide\.steps\[k\]\.ask\+"　"\+chosen\(k\)/);
});

test("证据链不受界面语言影响：页面记下的作答（笔记本语言）在两种语言的笔记本上都能入账，误解照常触发", () => {
  // 临时数据目录 + 知识库映射的副本（只读复制 _meta/guide-map.json），不碰真实的 data/ 与 vault/
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-glang-ledger-"));
  try {
    const guideMapFile = path.join(dataDir, "guide-map.json");
    fs.copyFileSync(path.join(ROOT, "vault", "_meta", "guide-map.json"), guideMapFile);
    const recordChoice = fnFrom(GUIDE, "recordChoice"), choiceShown = fnFrom(GUIDE, "choiceShown");
    const CORE = "mis.hist.caesar_death_restores_republic";
    // 两个方向都走一遍：中文笔记本在英文界面、英文笔记本在中文界面。界面上点的是界面语言的选项，记录按页面逻辑用笔记本语言写
    for (const [nbLang, uiLang] of [["zh", "en"], ["en", "zh"]]) {
      const stored = courseFor("history", nbLang), shown = courseFor("history", uiLang);
      const last = stored.steps[3], wrongIndex = 2;
      // 第 2 步答对；第 4 步先答错「凯撒一死，共和就已经恢复了」（映射到核心误解），再答对
      const good = recordChoice(stored.steps[1].choices, stored.steps[1].correct);
      const wrong = recordChoice(last.choices, wrongIndex), right = recordChoice(last.choices, last.correct);
      assert.equal(choiceShown(wrong, last.choices, shown.steps[3].choices), shown.steps[3].choices[wrongIndex], "界面上显示的是界面语言的那句");
      const record = [
        { ...recordChoice(stored.steps[0].choices, 0), selection: 0, visited: [0], attempts: [], passed: true },
        { ...good, selection: 1, visited: [0, 1], attempts: [good.selected], passed: true },
        { ...recordChoice(stored.steps[2].choices, stored.steps[2].correct), selection: 0, visited: [0], attempts: [stored.steps[2].choices[stored.steps[2].correct]], passed: true },
        { ...right, selection: 1, visited: [0], attempts: [wrong.selected, right.selected], passed: true },
      ];
      const dir = fs.mkdtempSync(path.join(dataDir, nbLang + "-"));
      syncNotebookEvidence({ id: "glang-" + nbLang, mode: "guide", guide: "history", lang: nbLang, journey: { page: 4, done: false, answer: "", chat: [], record } }, { dataDir: dir, guideMapFile });
      const items = readProjected({ dataDir: dir }).items;
      const steps = items.filter((e) => e.sourceType === "guide_step" && e.outcome !== "triggered");
      // 证据按「首次作答」记：第 4 步第一次答错，记成 corrected，下标是答错的那一项
      assert.deepEqual(steps.map((e) => [e.sourceRef.step, e.outcome, e.sourceRef.choiceIndex]).sort(), [[1, "correct", stored.steps[1].correct], [2, "correct", stored.steps[2].correct], [3, "corrected", wrongIndex]].sort(), `笔记本 ${nbLang} / 界面 ${uiLang}：三步作答都入账，下标对得上`);
      assert.equal(items.filter((e) => e.conceptId === CORE && e.outcome === "triggered").length, 1, `笔记本 ${nbLang} / 界面 ${uiLang}：核心误解照常触发`);
      assert.equal(items.filter((e) => e.sourceType === "exposure").length, 4);
    }
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

// ───────── ③ 示意图标注 ─────────
test("示意图上的字中英成套：英文界面下每个中文标注都有英文可换，不会露出中文", () => {
  // 假画布：记下手绘引擎量过字的每一个标签（文字是逐字画上去的，所以按「设一次字体 = 一个标签」分组）
  const labelsOf = (kind, page, index, en) => {
    const groups = [];
    const ctx = new Proxy({}, {
      get(t, k) {
        if (k === "font") return t.font;
        if (k === "measureText") return (c) => { groups[groups.length - 1] += c; return { width: 10 }; };
        return () => {};
      },
      set(t, k, v) { if (k === "font") groups.push(""); t[k] = v; return true; },
    });
    sketch({ width: 1000, height: 620, getContext: () => ctx }, kind, page, index, en)(1);
    return groups;
  };
  for (const [kind, page, index] of [["pair", 1, 0], ["pair", 1, 1], ["pair", 1, 2], ["pair", 2, 0], ["pair", 2, 1], ["pair", 3, 0], ["cups", 0, 0], ["cups", 1, 0], ["cups", 1, 1], ["cups", 1, 2], ["cups", 2, 0], ["density", 0, 0], ["density", 0, 1], ["ions", 0, 0], ["ions", 0, 1]]) {
    const zh = labelsOf(kind, page, index, false), en = labelsOf(kind, page, index, true);
    assert.ok(zh.some((l) => CJK.test(l)), `${kind} 第 ${page} 页第 ${index} 项有中文标注`);
    assert.deepEqual(zh.filter((l) => CJK.test(l) && !(l in captions)), [], `${kind} 第 ${page} 页第 ${index} 项：每个中文标注都有英文`);
    assert.deepEqual(en, zh.map((l) => captions[l] || l), `${kind} 第 ${page} 页第 ${index} 项：英文界面画的是英文`);
    assert.equal(en.some((l) => CJK.test(l)), false);
  }
});

// ───────── ④ 历史课来源行：不带制作术语，保留「教学示意」 ─────────
test("历史课来源行说的是学习者能懂的话：三处口径一致，保留「教学示意」的诚实标注，中英成对（DECISIONS 4）", () => {
  // 图下那一行
  assert.match(GUIDE, /^ {2}const artNote=tr\(" · 教学示意图（话是想象着写的）"," · teaching illustration \(words imagined\)"\);$/m);
  assert.equal([...GUIDE.matchAll(/tr\("历史插图 ","History illustration "\)\+key\+artNote/g)].length, 2, "矢量插图与图片两种情况同一句");
  // 对话里每条回答下面那一行
  const chatNote = fnFrom(GUIDE, "chatNote");
  const item = { text: "……", model: "本地资料", sources: ["S01", "S02"] };
  assert.equal(chatNote(item, trOf("zh"), true), "本地资料 · 教学示意图 S01 / S02（不是史料）");
  assert.equal(chatNote(item, trOf("en"), true), "Local notes · Illustrations S01 / S02 (illustration, not a primary source)");
  // 非历史课只列资料名；没有资料时只剩落款；落款跟着界面语言换（换语言之前存的对话里是当时那种语言）；不认识的名字原样显示
  assert.equal(chatNote({ model: "AI 同桌", sources: ["只改变距离 · 两倍"] }, trOf("en"), false), "AI deskmate · 只改变距离 · 两倍");
  assert.equal(chatNote({ model: "AI 同桌", sources: ["Change distance · Double"] }, trOf("zh"), false), "AI 同桌 · Change distance · Double");
  assert.equal(chatNote({ model: "Local notes" }, trOf("zh"), false), "本地资料", "英文界面下存的对话，换回中文界面时落款跟着换");
  assert.equal(chatNote({ model: "AI deskmate", sources: ["Change distance · Double"] }, trOf("zh"), true), "AI 同桌 · 教学示意图 Change distance · Double（不是史料）");
  assert.equal(chatNote({ model: "AI 同桌" }, trOf("en"), false), "AI deskmate");
  assert.equal(chatNote({ model: "别的名字" }, trOf("en"), false), "别的名字");
  assert.match(GUIDE, /add\(box,"small",chatNote\(item,tr,nb\.guide==="history"\)\);/);
  // 回顾页末尾那一行（课的来源）
  assert.equal(guides.history.source, "教学示意图 S00–S09 · 话是想象着写的");
  assert.equal(english.history.source, "Teaching illustrations S00–S09 · words imagined");
  assert.equal(courseFor("history", "en").source, english.history.source);
  // 页面与三门课的来源行里都没有制作术语；「教学示意」仍在
  const shown = [...pairsOf(GUIDE).flatMap((p) => [p.zh, p.en]), ...Object.values(guides).map((g) => g.source), ...Object.values(english).map((g) => g.source)];
  for (const s of shown) assert.doesNotMatch(s, JARGON, `来源与提示里不带制作术语：${s}`);
  for (const s of [chatNote(item, trOf("zh"), true), guides.history.source, " · 教学示意图（话是想象着写的）"]) assert.match(s, /教学示意/, "诚实标注必须继续可见");
  for (const { zh, en } of pairsOf(GUIDE)) assert.equal(CJK.test(en), false, `英文文案里有中文：${en.slice(0, 40)}`);
});

// ───────── ⑤ 对话里列出的「依据」名称跟课的语言走 ─────────
test("对话里列出的依据名称跟课的语言走：英文课的资料名里没有中文（原先「某一步的提问」写死成「问题」），中文课的名称不变", () => {
  for (const topic of Object.keys(guides)) {
    const en = courseFor(topic, "en");
    for (let step = 0; step <= en.steps.length; step++) for (const q of ["why", "salt", "caesar", "distance", "为什么"]) {
      for (const d of retrieve(en, q, step)) assert.equal(CJK.test(d.ref), false, `${topic} 课第 ${step} 步问「${q}」列出的依据：${d.ref}`);
    }
    assert.ok(retrieve(guides[topic], "为什么", 0).some((d) => d.ref.endsWith(" · 问题") || /^S\d\d$/.test(d.ref)), `${topic} 课（中文）的名称不变`);
  }
  assert.ok(retrieve(courseFor("chemistry", "en"), "why", 0).some((d) => d.ref === "Predict · Question"), "英文课里「某一步的提问」这条资料叫 Question");
  // 中文包不带语言标记，英文合并包带——retrieve() 据此选词；课的事实性内容不受影响
  assert.equal(guides.chemistry.lang, undefined);
  assert.equal(courseFor("chemistry", "zh"), guides.chemistry, "中文课就是原来那份，一个字不动");
  assert.equal(courseFor("chemistry", "en").lang, "en");
});

// ───────── ⑥ 服务端：回答语言 ─────────
test("guideTurn：回答语言按请求里的界面语言；没带（或不是 en / zh）时保持原样按笔记本语言；发给模型的指令原文不动", () => {
  const turn = read("routes/ai.mjs");
  const body = turn.slice(turn.indexOf("async function guideTurn("), turn.indexOf("async function studioTurn("));
  assert.match(body, /^  const \{id,question,step,finish,observation,scene,uiLang\}=await readBody\(req,12000\);$/m);
  assert.match(body, /^  const answerEn=uiLang==="en"\?true:uiLang==="zh"\?false:nb\.lang==="en";$/m, "带了就用界面语言，没带退回笔记本语言");
  assert.match(body, /^  const guide=courseFor\(nb\.guide,answerEn\?"en":"zh"\);$/m, "课的资料按回答语言取（中文一律取中文那份，不看笔记本语言）");
  assert.equal([...body.matchAll(/\(answerEn\?/g)].length, 2, "前两处各按回答语言选一段既有指令");
  assert.match(body, /\n {6}answerEn\?'Return only JSON \{"text":"English response"\}\./, "第三处（普通追问 / 结课）也按回答语言选");
  assert.match(body, /answerEn\?"AI deskmate":"AI 同桌"/, "落款");
  assert.match(body, /answerEn\?"Local notes":"本地资料"/, "演示回放的落款");
  assert.match(body, /httpError\(400,answerEn\?/, "无效页的报错");
  assert.match(body, /sendJson\(res,503,\{error:answerEn\?/, "模型没答上来的报错");
  assert.doesNotMatch(body, /\bnb\.lang==="en"\?/, "不再有按笔记本语言定的回答");
  // 指令原文一字不动（只换「用哪一段」的判定）
  for (const frag of [
    'Return only JSON {"text":"answer"}. Answer the learner’s question directly in under 30 simple English words.',
    '只输出 JSON {"text":"回答"}。这是自由探索。',
    'Return JSON {"text":"English explanation under 38 words"}.',
    '返回 JSON {"text":"中文解说"}。',
    'Return only JSON {"text":"English response"}.',
    '你是手写学习本里的同桌。',
  ]) assert.ok(body.includes(frag), `指令原文仍在：${frag}`);
});

// ───────── ⑥ 帮助页页脚第一行 ─────────
test("帮助页页脚第一行如实说「存在哪」，不再说「所有数据都留在这台电脑上」；中英成对，静态底稿与字典一致（DECISIONS 4）", () => {
  // 请 AI 同桌帮忙时会发送这一页的截图与档案（隐私问答 a2 已如实说明），「所有数据都留在本机」与事实不符
  for (const bad of [/所有数据/, /all data/i, /stays? on this computer/i]) {
    assert.doesNotMatch(HELP.zh.foot1, bad, `中文页脚不再这么说：${bad}`);
    assert.doesNotMatch(HELP.en.foot1, bad, `英文页脚不再这么说：${bad}`);
  }
  assert.equal(HELP.zh.foot1, "Dynabook · 笔记本和学习记录都存在这台电脑上");
  assert.equal(HELP.en.foot1, "Dynabook · notebooks and learning records are stored on this computer");
  // 与隐私问答、页脚第二行同一口径：存在的是笔记本与学习记录；发送说明紧跟其后
  assert.match(HELP.zh.a2, /^笔记本和学习记录都存在这台电脑上/);
  assert.match(HELP.en.a2, /^Notebooks and learning records are stored on this computer/);
  assert.match(HELP.zh.foot2, /^请 AI 同桌帮忙时，.+会发给你选定的模型服务商。$/);
  assert.match(HELP.en.foot2, /^When you ask the AI deskmate for help, .+ are sent to the model provider you have chosen\.$/);
  // 首屏的静态底稿就是这两行（换语言之前的一瞬间露出的是它）
  assert.match(HELP_HTML, /<span data-i18n="foot1">Dynabook · 笔记本和学习记录都存在这台电脑上<\/span>/);
  assert.match(HELP_HTML, /<span data-i18n="foot2">[^<]*<\/span>/);
  assert.equal(HELP_HTML.match(/data-i18n="foot2">([^<]*)</)[1], HELP.zh.foot2, "页脚第二行没动，底稿与字典一致");
});

// ───────── ⑦ 隔离的 --mock 服务：服务端行为 + 浏览器级 ─────────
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
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-glang-vault-"));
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
// 在页面自己的脚本之前装上：记下每一块画布上写的每一个字（示意图的标注是逐字画上去的），并数重画了几次（每画一帧都会先重置画布）
const INK_HOOK = `(() => {
  const P = CanvasRenderingContext2D.prototype, fill = P.fillText, reset = P.reset;
  P.reset = function () { this.canvas.__ink = ""; this.canvas.__paints = (this.canvas.__paints || 0) + 1; return reset.apply(this, arguments); };
  P.fillText = function (ch) { this.canvas.__ink = (this.canvas.__ink || "") + ch; return fill.apply(this, arguments); };
})();`;

describe("隔离的 --mock 服务（临时数据目录 + vault 副本 + 随机端口）：课内追问的回答语言", () => {
  let server, base, ids;
  const dirs = [];
  before(async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-glang-data-")), vaultDir = copyVault();
    dirs.push(dataDir, vaultDir);
    const port = await freePort();
    assert.notEqual(port, 5178, "不碰主人自己的实例");
    base = `http://127.0.0.1:${port}`;
    server = await startServer(port, dataDir, vaultDir);
    const post = async (url, body) => {
      const r = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, data: await r.json() };
    };
    const mk = async (body) => { const r = await post("/api/notebooks", body); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.id; };
    ids = {
      zhChem: await mk({ purpose: "盐和油放进水里，为什么只有盐看不见了", mode: "guide", guide: "chemistry", lang: "zh" }),
      zhHist: await mk({ purpose: "刺杀了凯撒，为什么罗马共和国仍没能复兴？", mode: "guide", guide: "history", lang: "zh" }),
      enGrav: await mk({ purpose: "universal gravitation", guide: "gravity", lang: "en" }),
      // 两本还没开过课的中文本：打开时进的是手绘实验页（fall.js / inquiry.js）
      zhGrav: await mk({ purpose: "万有引力", mode: "guide", guide: "gravity", lang: "zh" }),
      zhChemLab: await mk({ purpose: "盐和油放进水里，为什么只有盐看不见了", mode: "guide", guide: "chemistry", lang: "zh" }),
    };
  });
  after(async () => {
    await stopServer(server);
    for (let i = 0; i < 6; i++) {
      for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
      if (dirs.every((d) => !fs.existsSync(d))) break;
      await wait(250);
    }
  });

  test("服务端：请求带 uiLang 就按它回答（课的资料、落款、报错都是这种语言）；不带、或带的不是 en / zh 时，与原先一样按笔记本语言", async () => {
    const call = async (body) => {
      const r = await fetch(base + "/api/ai/guide", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, data: await r.json() };
    };
    // 演示回放：追问回排第一的本地资料，结课回参考解释——都取自「回答语言」的那份课
    for (const [topic, id, nbLang] of [["chemistry", ids.zhChem, "zh"], ["gravity", ids.enGrav, "en"]]) {
      for (const [uiLang, answerLang] of [[undefined, nbLang], ["en", "en"], ["zh", "zh"], ["fr", nbLang], [123, nbLang]]) {
        const guide = courseFor(topic, answerLang), found = retrieve(guide, "为什么", 1);
        const r = await call({ id, question: "为什么", step: 1, finish: false, ...(uiLang === undefined ? {} : { uiLang }) });
        assert.equal(r.status, 200, JSON.stringify(r.data));
        assert.equal(r.data.model, answerLang === "en" ? "Local notes" : "本地资料", `${topic} 本 ${nbLang}，请求 uiLang=${uiLang}：落款`);
        assert.deepEqual(r.data.sources, found.map((d) => d.ref), `${topic} 本 ${nbLang}，请求 uiLang=${uiLang}：来源是这种语言的课`);
        assert.equal(r.data.text, found[0].text, `${topic} 本 ${nbLang}，请求 uiLang=${uiLang}：回答取自这种语言的课`);
        const done = await call({ id, question: "", step: guide.steps.length, finish: true, ...(uiLang === undefined ? {} : { uiLang }) });
        assert.equal(done.data.text, courseFor(topic, answerLang).answer, `${topic} 本 ${nbLang}，请求 uiLang=${uiLang}：结课的参考解释`);
      }
      // 无效页的报错
      const en = await call({ id, question: "为什么", step: 99, finish: false, uiLang: "en" });
      const zh = await call({ id, question: "为什么", step: 99, finish: false, uiLang: "zh" });
      const none = await call({ id, question: "为什么", step: 99, finish: false });
      assert.deepEqual([en.status, en.data.error], [400, "That page isn’t part of this lesson"]);
      assert.deepEqual([zh.status, zh.data.error], [400, "这一页不属于这门课"]);
      assert.equal(none.data.error, nbLang === "en" ? "That page isn’t part of this lesson" : "这一页不属于这门课", "不带字段：按笔记本语言，与原先一样");
    }
  });

  describe("浏览器级（无头 Edge，一个实例，用完即关）", { skip: EDGE ? false : "没找到 Edge（可用环境变量 EDGE_PATH 指定），跳过浏览器级用例" }, () => {
    let edge, cdp, profileDir;
    const errors = [], bodies = [];
    const cleanupSync = () => killEdge(edge);
    before(async () => {
      const cdpPort = await freePort();
      profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-glang-profile-"));
      edge = spawn(EDGE, EDGE_ARGS(cdpPort, profileDir), { stdio: "ignore" });
      process.once("exit", cleanupSync);
      let up = false;
      for (let i = 0; i < 75 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).ok; } catch { await wait(200); } }
      if (!up) { killEdge(edge); throw new Error("Edge 的调试口没有就绪"); }
      const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: "PUT" })).json();
      cdp = new CDP(target.webSocketDebuggerUrl);
      await cdp.ready();
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("Network.enable");
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: INK_HOOK });
      cdp.on("Runtime.exceptionThrown", (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || ""}`.slice(0, 200)));
      cdp.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(`console.error: ${(p.args || []).map((a) => a.value ?? a.description ?? "").join(" ")}`.slice(0, 200)); });
      cdp.on("Network.requestWillBeSent", (p) => { if (p.request.method === "POST" && p.request.url.endsWith("/api/ai/guide")) bodies.push(p.request.postData); });
    });
    after(async () => {
      process.removeListener("exit", cleanupSync);
      cdp?.close();
      killEdge(edge);
      await wait(300);
      for (let i = 0; i < 6; i++) { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {} if (!fs.existsSync(profileDir)) break; await wait(250); }
    });
    // 在页面里跑一段脚本（函数会原样传过去，不能引用这边的闭包）
    const ev = async (fn, ...args) => {
      const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression: `(${fn})(${args.map((a) => JSON.stringify(a)).join(",")})`, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error("页面内脚本出错：" + (exceptionDetails.exception?.description || exceptionDetails.text));
      return result.value;
    };
    // 超时时报错时带上页面此刻的样子，方便定位
    const snapshot = async () => JSON.stringify(await ev(() => ({ href: location.href, readyState: document.readyState, lang: document.documentElement.lang, title: document.title, book: document.getElementById("book")?.textContent,
      question: document.getElementById("question")?.textContent, steps: document.getElementById("steps")?.children.length, notice: document.getElementById("notice")?.textContent, stored: localStorage.getItem("dyna.lang") })).catch(() => null));
    // 导航到某页并等到「路径对、文档加载完、ready() 为真」。页面带 ?lang 进来会自己把参数摘掉（地址会变），所以只比路径
    const open = async (url, ready, what) => {
      const pathname = new URL(url).pathname;
      await cdp.send("Page.navigate", { url });
      for (let i = 0; i < 100; i++) {
        if (await ev(() => document.readyState === "complete").catch(() => false) && await ev((p) => location.pathname === p, pathname).catch(() => false) && await ev(ready).catch(() => false)) return;
        await wait(150);
      }
      throw new Error("页面没有就绪：" + what + " " + await snapshot());
    };
    const ready = () => document.getElementById("question")?.textContent.length > 0 && document.getElementById("steps")?.children.length > 0;
    // 课文页（不是手绘实验页）：带 view=review 打开。刚建的笔记本没有 journey，不带 view 会进手绘实验页
    const lesson = (id, extra = "") => `${base}/guide.html?id=${id}&view=review${extra}`;
    // 示意图是逐帧画完的（约两秒，每 125 毫秒一帧）：画线条的那几帧文字不变，所以连同「画到第几帧」一起看——连续两次取样（半秒）都没有新的一帧才算画完
    const inkWhenSettled = async () => {
      const sample = () => ev(() => ({ ink: document.getElementById("drawing").__ink || "", paints: document.getElementById("drawing").__paints || 0 }));
      let last = null, same = 0;
      for (let i = 0; i < 80; i++) {
        const v = await sample();
        if (v.paints > 0 && v.ink && last && v.ink === last.ink && v.paints === last.paints) { if (++same >= 2) return v.ink; } else same = 0;
        last = v;
        await wait(250);
      }
      throw new Error("示意图没有画完：" + await snapshot());
    };

    test("中文笔记本 + 英文界面 → 课文、示意图标注、按钮、来源行都是英文；答题后存进笔记本的仍是中文选项；追问请求带 uiLang=en，回答也是英文；全程 0 console error", { timeout: 40000 }, async () => {
      const course = courseFor("chemistry", "en"), first = course.steps[0];
      // ① 化学课（按中文建的笔记本）带 ?lang=en 打开课文页
      await open(lesson(ids.zhChem, "&lang=en"), ready, "引导课页");
      const ui = await ev(() => Object.fromEntries(["book", "question", "title", "prompt", "observation", "ask", "feedback", "source", "number"].map((k) => [k, document.getElementById(k).textContent]).concat([
        ["lang", document.documentElement.lang], ["docTitle", document.title], ["stepsAria", document.getElementById("steps").getAttribute("aria-label")],
        ["notesAria", document.getElementById("notes").getAttribute("aria-label")], ["stored", localStorage.getItem("dyna.lang")],
        ["chrome", [...document.querySelectorAll("#print,#prev,#next,#pen,#undo,#play,#talk summary,#chat button")].map((el) => el.textContent).join("|")],
        ["placeholders", document.getElementById("reflection").placeholder + "|" + document.getElementById("query").placeholder],
        ["controls", [...document.querySelectorAll("#controls button")].map((b) => b.textContent).join("|")],
        ["answers", [...document.querySelectorAll("#answers button")].map((b) => b.textContent).join("|")],
        ["steps", [...document.querySelectorAll("#steps button")].map((b) => b.textContent).join("|")],
      ])));
      assert.equal(ui.lang, "en", "<html lang>");
      assert.equal(ui.docTitle, course.title, "标签页标题");
      assert.equal(ui.book, course.title, "页眉课名");
      assert.equal(ui.question, course.question);
      assert.equal(ui.title, first.title);
      assert.equal(ui.prompt, first.prompt);
      assert.equal(ui.source, course.source, "示意图下面那一行");
      assert.equal(ui.number, "NOTEBOOK    /    01   OF   05");
      assert.equal(ui.stepsAria, "Lesson steps");
      assert.equal(ui.notesAria, "Your handwriting on this page");
      assert.equal(ui.chrome, "Print notes|✎ Write|Undo|Replay|Back|Next   →|Ask Dynabook|Ask", "页面上固定的字（按页面顺序）");
      assert.equal(ui.placeholders, "Write your explanation…|Your question");
      assert.equal(ui.controls, "", "第一步是「先猜一次」，没有可比较的选项");
      assert.equal(ui.observation, "");
      assert.equal(ui.ask, "", "第一步没有提问");
      assert.equal(ui.answers, first.choices.join("|"));
      assert.equal(ui.steps, course.steps.map((s, k) => "0" + (k + 1) + "  " + s.title).join("|") + "|0" + (course.steps.length + 1) + "  Review", "步骤条上的课文名与「回顾」");
      const visible = Object.values(ui).filter((v) => typeof v === "string" && v !== ui.stored).join("|");
      assert.equal(CJK.test(visible), false, `英文界面下没有中文：${visible}`);
      assert.equal(ui.stored, "en", "网址带语言进来：记到本设备");
      assert.equal(await ev(() => location.search), "?id=" + ids.zhChem + "&view=review", "网址里的 lang 被摘掉，其余参数保留");
      // ② 示意图上的标注：页面画上去的字，和用英文重画一遍逐字相同，和用中文重画的不同
      const inkOf = (page, index) => ev(async ([p, i]) => {
        const { sketch } = await import("/guide-art.js");
        const once = (en) => { const c = document.createElement("canvas"); c.width = 1000; c.height = 620; sketch(c, "cups", p, i, en)(1); return c.__ink; };
        return { en: once(true), zh: once(false) };
      }, [page, index]);
      const assertInkEnglish = async (page, index) => {
        const ink = await inkWhenSettled(), redraw = await inkOf(page, index);
        assert.equal(ink, redraw.en, `第 ${page + 1} 页示意图上的字与英文版逐字相同`);
        assert.notEqual(ink, redraw.zh, `第 ${page + 1} 页示意图不是中文版`);
        assert.equal(CJK.test(ink), false);
      };
      await assertInkEnglish(0, 0);
      // ③ 答题：界面上点的是英文选项；存进笔记本的作答记录仍是笔记本语言（中文）的那句加下标，笔记本语言不变
      await ev(() => document.querySelectorAll("#answers button")[1].click());
      const saved = async () => { const nb = await (await fetch(base + "/api/notebooks/" + ids.zhChem)).json(); return nb.journey?.record?.[0]?.passed ? nb : null; };
      let nb = null;
      for (let i = 0; i < 100 && !(nb = await saved().catch(() => null)); i++) await wait(150);
      assert.ok(nb, "作答已存盘：" + await snapshot());
      const zhFirst = courseFor("chemistry", "zh").steps[0].choices[1];
      assert.deepEqual(Object.fromEntries(["choice", "selected", "attempts", "passed"].map((k) => [k, nb.journey.record[0][k]])), { choice: 1, selected: zhFirst, attempts: [zhFirst], passed: true }, "存进笔记本的是中文选项文字（证据链按它反查下标）");
      assert.equal(nb.lang, "zh", "笔记本语言保留不动（它还用于证据入账）");
      assert.deepEqual(nb.plan.nodes.map((n) => n.name), [...course.steps.map((s) => s.title), "Review"], "学习路径上的课文名跟界面语言");
      assert.equal(await ev(() => document.getElementById("feedback").textContent), first.reply[1], "答完的反馈是英文");
      // ④ 翻到第 2 步：可比较的选项、观察、提问提示、示意图标注都是英文
      await ev(() => document.getElementById("next").click());
      const second = course.steps[1];
      assert.equal(await ev(() => document.getElementById("title").textContent), second.title);
      assert.deepEqual(await ev(() => ({ prompt: document.getElementById("prompt").textContent, observation: document.getElementById("observation").textContent,
        controls: [...document.querySelectorAll("#controls button")].map((b) => b.textContent).join("|"), ask: document.getElementById("ask").textContent })),
      { prompt: second.prompt, observation: second.observations[0], controls: "✓ " + second.labels.join("|"), ask: "Explore each option to compare." });
      await assertInkEnglish(1, 0);
      // ⑤ 追问：请求体带 uiLang=en；回答与落款都是英文
      bodies.length = 0;
      await ev(() => { document.getElementById("query").value = "Why can't I see the salt?"; document.getElementById("chat").requestSubmit(); });
      const answered = () => document.querySelectorAll("#messages small").length > 0 && document.getElementById("notice").textContent === "";
      for (let i = 0; i < 100 && !(await ev(answered).catch(() => false)); i++) await wait(150);
      assert.ok(await ev(answered).catch(() => false), "追问有了回答：" + await snapshot());
      assert.equal(bodies.length, 1, "只发了一次追问");
      const sent = JSON.parse(bodies[0]);
      assert.deepEqual(Object.keys(sent).sort(), ["finish", "id", "question", "step", "uiLang"]);
      assert.equal(sent.uiLang, "en", "请求体带界面语言");
      assert.deepEqual([sent.id, sent.question, sent.step, sent.finish], [ids.zhChem, "Why can't I see the salt?", 1, false]);
      const found = retrieve(course, sent.question, 1);
      const chat = await ev(() => [...document.querySelectorAll("#messages p, #messages small")].map((el) => el.textContent));
      assert.deepEqual(chat, ["Me   ·   Why can't I see the salt?", found[0].text, "Local notes · " + found.map((d) => d.ref).join(" / ")], "显示的就是服务端按英文给的那一条");
      assert.equal(CJK.test(chat.join("|")), false, "对话里没有中文");
      // ⑥ 历史课（中文笔记本）：图下的来源行是英文，不带制作术语
      await open(lesson(ids.zhHist), ready, "引导课页（历史）");
      assert.equal(await ev(() => document.documentElement.lang), "en", "本设备记下的语言带到下一页");
      assert.equal(await ev(() => document.getElementById("book").textContent), courseFor("history", "en").title);
      assert.equal(await ev(() => document.getElementById("source").textContent), "History illustration S01 · teaching illustration (words imagined)");
      // ⑦ 手绘实验页（fall.js / inquiry.js 的请求也带了 uiLang）：两个模块在英文界面下照常加载运行
      for (const [id, what] of [[ids.zhGrav, "牛顿大炮"], [ids.zhChemLab, "化学手绘实验"]]) {
        await open(`${base}/guide.html?id=${id}`, () => document.title !== "Dynabook" && !document.getElementById("question"), "手绘实验页（" + what + "）");
        assert.equal(await ev(() => document.documentElement.lang), "en", what);
        assert.equal(CJK.test(await ev(() => document.title)), false, what + "的标题是英文");
      }
      assert.deepEqual(errors, [], "全程 0 console error");
    });
  });
});
