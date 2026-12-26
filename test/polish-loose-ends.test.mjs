// 打磨轮 · 收尾杂项（主控派给「第三名实施者」的零散项；授权出处 tmp/polish/DECISIONS.md 与主控任务书 / 主控裁定）。
// 进程内：学习包导出与校验的纯函数（lib/report.mjs、public/p0-validate.js）、帮助页字典与静态底稿逐条一致、源码断言。
// 全程不碰真实 data/ 与 vault/，不碰 5178 端口，不调用真实模型。
// 纪律：每条用例先写出来确认失败，再实现到通过（证据见最终回复）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { DEFAULT_VAULT_DIR, loadVault } from "../lib/vault.mjs";
import { MISCONCEPTION_SPACING_MS } from "../lib/mastery.mjs";
import { exportReportData } from "../lib/report.mjs";
import { validateReportPackage } from "../public/p0-validate.js";
import { STR as I18N } from "../public/i18n-p0.js";
import { nodeInView } from "../public/p0-ui.js";
import { truncate, textWidth } from "../public/graph-view.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\r\n/g, "\n");   // 归一换行：全新检出在 Windows 上是 CRLF，源码断言不能依赖 LF
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
const EN_FIELDS = ["title_en", "summary_en", "stage_en", "rubric_en", "body_en", "linkRefs_en"];
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
// 帮助页的字典：help.js 顶层直接操作页面，进程内不导入，按既有测试的办法把字面量取出来
const HELP_JS = read("public/help.js"), HELP_HTML = read("public/help.html");
const HELP_STR = vm.runInNewContext("(" + HELP_JS.match(/const STR = (\{[^]*?\n\});/)[1] + ")");
// 静态底稿里某个键的文本是否就是中文字典（首屏不露旧话）
const draftIs = (key, text) => HELP_HTML.includes(`data-i18n="${key}">${text}</`);

// ---------------- 1. 学习包节点带上英文字段（lib/report.mjs） ----------------
test("学习包的节点带上英文字段：六个 *_en 跟着知识卡进包，中文原有字段、取值与顺序不变，整张知识卡正文（body）仍不进包", () => {
  const dataDir = tmp("dynabook-looseends-report-");
  const vault = loadVault(DEFAULT_VAULT_DIR);
  const pkg = exportReportData({ dataDir }, { dataDir });
  assert.equal(pkg.graph.nodes.length, vault.nodes.length);
  for (const out of pkg.graph.nodes) {
    const n = vault.byId.get(out.id);
    assert.ok(n, `学习包里的节点 ${out.id} 应来自知识库`);
    // 既有七个字段在前、取值逐字不变
    const { title_en, summary_en, stage_en, rubric_en, body_en, linkRefs_en, ...base } = out;
    assert.deepEqual(base, { id: n.id, type: n.type, subject: n.subject, title: n.title, summary: n.summary, stage: n.stage, layer: "official" }, out.id);
    // 键序：校验器（public/p0-validate.js）原本的顺序，既有七个字段在前，英文追加在后
    assert.deepEqual(Object.keys(out).slice(0, 7), ["id", "type", "subject", "title", "summary", "stage", "layer"], "英文字段排在既有字段之后");
    assert.deepEqual(Object.keys(out).slice(7), EN_FIELDS, `${out.id}：六个英文字段按服务端同一顺序排在最后`);
    assert.equal(out.body, undefined, "整张知识卡正文（中文）仍不进包");
    // 知识卡有英文的，六个英文字段都要在；类型与知识卡一致
    assert.equal(typeof title_en, "string", `${out.id} 缺 title_en`);
    assert.equal(title_en, n.title_en);
    assert.equal(summary_en, n.summary_en);
    // 英文学段逐字完整：知识库里有 9 张卡的英文学段长 22–23 个字符（「Junior high · extension」「Junior and senior high」），
    // 校验器原先照抄中文上限把 stage_en 截到 20 个字符，进包后成了「Junior and senior hi」这样的半截词。
    // 上限已按主控授权放宽到 40（见下面「校验器的英文上限」那条用例）。
    assert.equal(stage_en, n.stage_en, `${out.id} 的英文学段应与知识卡逐字一致`);
    assert.deepEqual(rubric_en, n.rubric_en);
    assert.equal(body_en, n.body_en, `${out.id} 的英文正文应与知识卡一致`);
    assert.deepEqual(linkRefs_en, n.linkRefs_en);
    assert.equal(CJK.test(title_en), false, `${out.id} 的英文标题不该含中文`);
    // 英文标题与误解前缀：误解节点的英文标题保留「Misconception: 」前缀（与知识卡一致）
    if (n.type === "misconception") assert.match(title_en, /^Misconception: /);
  }
  // 导出结果已经过学习包校验（validateReportPackage 的白名单放行这六个字段）
  assert.equal(validateReportPackage(pkg).ok, true);
});

test("学习包节点没有英文时不补空字段：旧学习包（没有 *_en）照样能通过校验，校验不会凭空补出英文", () => {
  const dataDir = tmp("dynabook-looseends-report-old-");
  const old = exportReportData({ dataDir }, { dataDir });
  for (const n of old.graph.nodes) for (const k of EN_FIELDS) delete n[k];
  const check = validateReportPackage(old);
  assert.equal(check.ok, true, check.errors.join("；"));
  for (const n of check.report.graph.nodes) for (const k of EN_FIELDS) assert.equal(k in n, false, `旧包不该被补出 ${k}`);
});

test("校验器的英文上限按中文字段的上限换算（放宽到两倍）：学段 40、标题 200、摘要 800；上限内逐字放行，超限仍截断；中文上限一个不动", () => {
  // 原先英文字段照抄中文上限（学段 20、标题 100、摘要 400），而同一句中文译成英文字符数往往是中文的两倍以上。
  // 只放宽英文；中文标题 / 摘要超限照旧报错，中文超长学段照旧截到 20。
  const dataDir = tmp("dynabook-looseends-limits-");
  const base = exportReportData({ dataDir }, { dataDir });
  const one = (patch) => { const p = structuredClone(base); Object.assign(p.graph.nodes[0], patch); return validateReportPackage(p); };
  for (const [k, max, ch] of [["stage_en", 40, "s"], ["title_en", 200, "t"], ["summary_en", 800, "u"]]) {
    const full = ch.repeat(max);
    const atLimit = one({ [k]: full });
    assert.equal(atLimit.ok, true, atLimit.errors.join("；"));
    assert.equal(atLimit.report.graph.nodes[0][k], full, `${k} 满 ${max} 个字符应逐字放行`);
    assert.equal(one({ [k]: full + ch }).report.graph.nodes[0][k], full, `${k} 超出上限仍截到 ${max} 个字符`);
  }
  // 完成标准逐条（档位 60、标准 800）、英文正文（10000）、链接文字（每项 240）同理
  const rub = one({ rubric_en: [{ level: "l".repeat(60), criterion: "c".repeat(800) }] });
  assert.equal(rub.ok, true, rub.errors.join("；"));
  assert.deepEqual(rub.report.graph.nodes[0].rubric_en, [{ level: "l".repeat(60), criterion: "c".repeat(800) }]);
  assert.deepEqual(one({ rubric_en: [{ level: "l".repeat(61), criterion: "c".repeat(801) }] }).report.graph.nodes[0].rubric_en, [{ level: "l".repeat(60), criterion: "c".repeat(800) }]);
  assert.equal(one({ body_en: "b".repeat(10000) }).report.graph.nodes[0].body_en.length, 10000);
  assert.equal(one({ body_en: "b".repeat(10001) }).report.graph.nodes[0].body_en.length, 10000);
  assert.deepEqual(one({ linkRefs_en: [{ target: "a".repeat(240), alias: "x".repeat(240) }] }).report.graph.nodes[0].linkRefs_en, [{ target: "a".repeat(240), alias: "x".repeat(240) }]);
  assert.deepEqual(one({ linkRefs_en: [{ target: "a".repeat(241), alias: "x".repeat(241) }] }).report.graph.nodes[0].linkRefs_en, [{ target: "a".repeat(240), alias: "x".repeat(240) }]);
  // 中文上限不动
  assert.equal(one({ stage: "学".repeat(21) }).report.graph.nodes[0].stage, "学".repeat(20), "中文超长学段照旧截到 20");
  assert.equal(one({ title: "题".repeat(101) }).ok, false, "中文标题超长照旧报错");
  assert.equal(one({ summary: "要".repeat(401) }).ok, false, "中文摘要超长照旧报错");
});

// ---------------- 2. 帮助页：手写输入的新手势（审计 front1-05 / front1-06，课堂页第二批） ----------------
// front1-06：用过手写笔之后双指捏合缩放恢复可用，手掌 / 单指误触的防护保留；
// front1-05：放大后快速点两下，笔和手指不再被当成双击，鼠标双击照常复位。
// 帮助页原先按旧行为写（「用过笔之后双指不再缩放，改用＋ / − 按钮」），这里要求两句话都改说新行为，中英各说一遍。
test("帮助页按新手势说话：用过笔之后手掌碰到屏幕不画线、双指仍可缩放；快速点两下只有用鼠标才重置缩放；＋ / − 按钮用来微调", () => {
  const facts = {
    devTabletD: {   // 平板一栏：手掌防护 + 用过笔之后双指仍可缩放 + 按钮微调
      zh: [/手掌[^，。；]*不会画出线/, /用过一次笔之后[^。]*双指[^，。；]*(仍|也|照样)[^，。；]*缩放/, /「＋ \/ −」按钮微调/],
      en: [/palm[^,.;]*no marks/i, /after the pen has touched the screen once[^.]*can still pinch/i, /“＋ \/ −” buttons[^.]*fine-tune/],
    },
    a3: {           // 常见问题：双指放大（用过笔之后也可以）+ 按钮微调 + 快速点两下只有鼠标才重置
      zh: [/双指[^。；]*用过笔之后[^。；]*(仍|也|照样)/, /「＋ \/ −」按钮微调/, /快速点两下[^。]*鼠标[^。]*重置缩放/, /手写笔或手指[^。]*不会/],
      en: [/Pinch[^.]*still works after a pen has been used/, /to fine-tune, use the “＋ \/ −” buttons/, /Double-tapping[^.]*only with a mouse/, /pen or your finger does not/],
    },
  };
  const oldSayings = { zh: /不再响应|不再缩放|改用/, en: /no longer|so use the/i };
  for (const [key, byLang] of Object.entries(facts)) {
    for (const [lang, res] of Object.entries(byLang)) {
      const s = HELP_STR[lang][key];
      assert.doesNotMatch(s, oldSayings[lang], `${lang}.${key}：不再说「用过笔之后双指不能缩放」`);
      res.forEach((re, i) => assert.match(s, re, `${lang}.${key} 第 ${i + 1} 件事没说清：${s}`));
    }
    // 中英说的是同一件事：两边的要点条数相同，静态底稿与中文字典一致
    assert.equal(byLang.zh.length, byLang.en.length, `${key}：中英要点成对`);
    assert.ok(draftIs(key, HELP_STR.zh[key]), `help.html 里 ${key} 的静态文本与中文字典不一致`);
  }
  // 源码里（含注释）也不留旧说法
  assert.doesNotMatch(HELP_JS, /含双指[^）)]*忽略|双指缩放也不再响应|pinching no longer/, "help.js 的注释不再描述旧行为");
});

// ---------------- 3. 帮助页的证据规则：老师确认这条路（tmp/polish/DECISIONS.md 第 2 节） ----------------
// 接口 24299e0（POST /api/misconceptions/confirm-fixed）与教师端按钮 61e03c3（「确认已纠正」，仅本机学习包 + 教师视图）已提交，
// 帮助页原先「不承诺老师确认」的前提不再成立，应当如实说明。
test("帮助页的证据规则如实说明老师确认这条路：两种解除方式、间隔时长与掌握度规则一致、按钮名与教师端逐字一致、只在学生用的那台电脑上", () => {
  const zh = HELP_STR.zh.mapStudentD, en = HELP_STR.en.mapStudentD;
  // 老师这条路：中文说得出老师、在哪操作、按钮叫什么；按钮名与教师端的按钮文字逐字一致
  assert.match(zh, /老师[^。]*教师端[^。]*「确认已纠正」/, `中文：老师可以在教师端点「确认已纠正」——${zh}`);
  assert.ok(zh.includes(`「${I18N.zh["misfix.btn"]}」`), "按钮名与教师端的按钮文字逐字一致");
  assert.match(en, /teacher[^.]*teacher page[^.]*“Confirm it’s fixed”/i, `英文同步——${en}`);
  assert.ok(en.includes(`“${I18N.en["misfix.btn"]}”`), "英文按钮名与教师端一致");
  // 条件如实：要在学生用的那台电脑上（从文件导入的学习包没有这个按钮，见 misfix.fileOnly）
  assert.match(zh, /学生[^。]{0,6}这台电脑/); assert.match(en, /computer the student uses/);
  // 两次纠正的间隔与掌握度规则是同一个数（lib/mastery.mjs 的 MISCONCEPTION_SPACING_MS）；规则改了这里要跟着改
  const hours = MISCONCEPTION_SPACING_MS / 3600000;
  assert.match(zh, new RegExp(`不同的日子里纠正过两次[^。]*${hours} 小时`), `中文写明两次至少隔多久——${zh}`);
  assert.match(en, new RegExp(`two different days[^.]*${hours} hours`), `英文写明间隔——${en}`);
  // 两种方式都是「有人确认过」，不夸大：不说会自动解除
  assert.doesNotMatch(zh, /自动解除|自动确认/); assert.doesNotMatch(en, /automatically/i);
  // 既有口径不丢：建议要确认才计分、自评与解释分量较轻（test/polish-help-eink.test.mjs 也锁着）
  assert.match(zh, /待确认建议[^。]*确认之后才计分/); assert.match(zh, /分量较轻[^。]*基本掌握/);
  assert.ok(draftIs("mapStudentD", zh), "help.html 里 mapStudentD 的静态文本与中文字典一致");
});

// ---------------- 4. 常见问答 a4：与历史课来源行同一口径（2c44cb5） ----------------
test("常见问答 a4 不再用制作术语：「图里的话是想象着写的」，诚实标注（教学示意图、不是史料）保留；中英一致，静态底稿同步", () => {
  for (const [lang, s] of [["zh", HELP_STR.zh.a4], ["en", HELP_STR.en.a4]]) {
    assert.doesNotMatch(s, /台词|拟写|分镜|speech\b/i, `${lang}.a4：制作术语不再出现`);
    assert.match(s, lang === "zh" ? /图里的话是想象着写的/ : /words in them are imagined/, `${lang}.a4：说法与历史课来源行同义`);
    assert.match(s, lang === "zh" ? /为教学画的手绘示意图/ : /hand-drawn teaching illustrations/, `${lang}.a4：诚实标注保留`);
  }
  assert.ok(draftIs("a4", HELP_STR.zh.a4), "help.html 里 a4 的静态文本与中文字典一致");
});

// ---------------- 5. 地图卡片标题：按界面语言取、按字宽截断（public/graph-view.js；主控裁定把白名单扩到该文件并选 A） ----------------
// 两个缺陷：① 卡片标题直接用知识卡的中文标题——英文界面下抽屉、复习清单、教师页都是英文，唯独地图卡片是中文（61e03c3 漏掉的一处）；
// ② 标题按字符数截到 14 个，英文误解标题 "Misconception: …" 的前缀正好 14 个字符，会显示成 "Misconception…"（只剩前缀）。
// 现在：卡片、可访问名、悬停提示、自由网络标签都取界面语言的标题；truncate 按字宽截——中日文每个字 100，
// 拉丁字符按页面字体栈里微软雅黑 600 字重的实测字宽；截断后的像素宽度不超过同预算的中文字（概念 / 误解卡宽度写死：252 / 420）。
const oldTruncate = (s, max) => (s.length > max ? s.slice(0, max - 1) + "…" : s);   // 改动前的算法：按字符数
// 五处调用用到的预算：概念 / 误解卡 14 / 26、自由网络标签 13、方法卡 14 / 18、笔记卡 20 / 30（12 是方法卡原先的预算，留作小预算样例）
const BUDGETS = [14, 26, 13, 18, 20, 30, 12];
// 微软雅黑 600 字重、15px 下在页面上逐字符量得的字宽（px，含 0.1px 字距）。独立于实现里的字宽表：用来验「估计不会比实际窄」
// 与「截断后不比同预算的中文字宽」。逐字符相加比实际渲染约宽 3%（字距调整只会让实际更窄），所以下面的上界留了 3%。
const zip = (chars, nums) => Object.fromEntries([...chars].map((c, i) => [c, nums[i]]));
const YH_PX = {
  ...zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ", [11.38, 10.35, 9.82, 11.97, 8.68, 8.47, 11.58, 12.42, 5.13, 6.82, 10.49, 8.3, 15.52, 12.82, 12.37, 9.96, 12.37, 10.57, 9.12, 9.73, 11.74, 10.82, 16.24, 10.6, 9.82, 9.86]),
  ...zip("abcdefghijklmnopqrstuvwxyz", [8.76, 10.09, 7.85, 10.07, 8.83, 6.18, 10.07, 9.78, 4.54, 4.81, 9.04, 4.54, 14.82, 9.82, 9.96, 10.09, 10.07, 6.45, 7.5, 6.31, 9.82, 8.75, 12.87, 8.87, 8.71, 7.81]),
  ...zip("0123456789", Array(10).fill(9.35)),
  " ": 4.55, ",": 4.39, ".": 4.39, ":": 4.39, ";": 4.39, "!": 5.33, "?": 7.21, "(": 5.94, ")": 5.94, "-": 6.65, "/": 7.19,
  "=": 11.51, "≠": 11.53, "+": 11.51, "·": 6.69, "…": 14.54,
};
const realPx = (s) => [...s].reduce((w, ch) => {
  if (!(ch in YH_PX)) throw new Error("这个字符没量过字宽，先到页面上量了再放进表里：" + JSON.stringify(ch));
  return w + YH_PX[ch];
}, 0);
const CJK_PX = 211.3 / 14;   // 「十」×14 在页面上量得 211.3px

test("truncate：英文误解标题不会被截成只剩「Misconception: 」前缀、在词边界断开、宽度不超预算，真实字体下不比同预算的中文字宽；中文与改动前逐字相同", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  // ① 估计不会比实际窄：每个量过的字符，字宽表都不小于实测
  for (const [ch, px] of Object.entries(YH_PX)) assert.ok(textWidth(ch) * 0.15 >= px - 0.02, `「${ch}」估计 ${textWidth(ch) * 0.15}px < 实测 ${px}px`);
  // ② 27 张卡的英文标题在每个预算下：前缀保留且后面有内容、省略号前不留空格、不超预算、真实字体下不比同预算的中文字宽
  for (const n of vault.nodes) {
    for (const max of BUDGETS) {
      const out = truncate(n.title_en, max), at = `${n.id}@${max}`;
      assert.ok(textWidth(out) <= max * 100, `${at} 超出预算：${out}`);
      assert.doesNotMatch(out, /\s…$/, `${at} 省略号前不留空格`);
      assert.ok(realPx(out) <= max * CJK_PX * 1.03 + 1, `${at} 真实字体下比 ${max} 个中文字宽：${out} ${realPx(out).toFixed(1)}px`);
      if (n.type === "misconception") {
        assert.ok(out.startsWith("Misconception: "), `${at} 前缀保留`);
        assert.ok(out.length > "Misconception: ".length && out["Misconception: ".length] !== " ", `${at} 不被截成只剩前缀：${out}`);
        assert.notEqual(out, "Misconception…", `${at}`);
      }
    }
  }
  // 全部学科视图（预算 14）里最紧的两条英文标题：不比最宽的中文卡片标题（14 个字 = 211.3px）宽。浏览器里实测
  // "Misconception: The Sena…" 205.2px、"Misconception: The gravi…" 207.3px，离「!」角标左缘还有 5.8px（中文最紧的一条余 3.2px）
  assert.ok(realPx(truncate("Misconception: The Senate still exists = the Republic is restored", 14)) < 211.3 * 1.03);
  assert.ok(realPx(truncate("Misconception: The gravitational pulls on the two stars are unequal", 14)) < 211.3 * 1.03);
  // ③ 中文：截断结果与改动前逐字相同（知识卡标题 + 任意长度的纯中文串，带不带「误解：」前缀）；中文界面取到的就是卡片上的中文
  for (const n of vault.nodes) {
    for (const max of BUDGETS) assert.equal(truncate(n.title, max), oldTruncate(n.title, max), `${n.id}@${max}`);
    assert.equal(nodeInView(n, "zh").title, n.title, `${n.id}：中文界面的标题逐字不变`);
    assert.equal(nodeInView(n, "zh").summary, n.summary, `${n.id}：中文界面的摘要逐字不变`);
    assert.equal(nodeInView(n, "en").title, n.title_en, `${n.id}：英文界面取英文标题`);
  }
  for (let len = 1; len <= 40; len++) {
    for (const s of ["十".repeat(len), "误解：" + "十".repeat(len)]) {
      for (const max of BUDGETS) assert.equal(truncate(s, max), oldTruncate(s, max), `${len} 个字 @ ${max}`);
    }
  }
  // 没有英文的卡（提案收录的 user. 新卡、个人笔记）：界面上退回中文
  const bare = { id: "user.chemistry.note_stale01", title: "测试用知识卡", title_en: "", summary: "摘要", summary_en: "" };
  assert.equal(nodeInView(bare, "en").title, "测试用知识卡"); assert.equal(nodeInView(bare, "en").summary, "摘要");
  // ④ 英文的几个具体结果
  assert.equal(truncate("Misconception: Stirring makes oil dissolve in water", 14), "Misconception: Stirring…", "前缀 + 一个完整的词");
  assert.equal(truncate("Misconception: Electrostatic attraction holds", 14), "Misconception: Electrost…", "前缀后面第一个词太长、放不进预算：按宽度截，不退回只剩前缀");
  assert.equal(truncate("Misconception: Electrostatic attraction holds", 26), "Misconception: Electrostatic attraction holds", "单学科视图放得下整个标题");
  assert.equal(truncate("Density and layering", 14), "Density and layering", "短的英文标题不再被截");
  assert.equal(truncate("Water molecule polarity and ion orientation", 14), "Water molecule polarity…", "概念标题在词边界断开");
  assert.equal(truncate("The quick brown fox jumps over the lazy dog", 14), "The quick brown fox…", "按实测字宽，jumps 放不进 14 个字宽");
  // 词边界处只剩一个没有信息量的词（「The」）时按宽度截；结尾不挂在单独的连接符上
  assert.equal(truncate("Misconception: The gravitational pulls on the two stars are unequal", 14), "Misconception: The gravi…", "词边界只剩「The」：多露出一点内容");
  assert.equal(truncate("Misconception: No oil layer after stirring = dissolved", 26), "Misconception: No oil layer after stirring…", "去掉结尾单独的等号");
  // 中英混排按字宽算、不按字符数：预算 12 放得下 20 个字符（原先截到 11 个字符）
  assert.equal(truncate("模型 model representation", 12), "模型 model represent…", "中英混排按字宽算");
  assert.equal(truncate("模型 model representation", 14), "模型 model representation", "宽 13.42，在预算 14 内不截");
});

test("地图卡片、可访问名、悬停提示、自由网络标签都取界面语言的标题；方法卡预算放宽到 14，中文方法标题显示不变", () => {
  const src = read("public/graph-view.js");
  // 教学视图：标题
  assert.match(src, /class: "gv-title" \}, truncate\(view\.title, single \? 26 : 14\)\)/, "概念 / 误解卡标题");
  assert.match(src, /class: "gv-title gv-title-method" \}, truncate\(view\.title, single \? 18 : 14\)\)/, "方法卡标题（预算 12 → 14）");
  assert.match(src, /class: "gv-title gv-title-note" \}, truncate\(view\.title, single \? 30 : 20\)\)/, "笔记卡标题");
  // 自由网络：标签
  assert.match(src, /class: "gv-flabel", y: p\.r \+ 15, "text-anchor": "middle" \}, truncate\(view\.title, 13\)\)/, "自由网络标签");
  // 可访问名与悬停提示：两处都跟着标题走（不能标题是英文、读屏读中文）
  const aria = [...src.matchAll(/"aria-label": t\("gv\.nodeAria", typeLabel\(n\.type\), ([^,]+), stLabel\)/g)].map((m) => m[1]);
  assert.deepEqual(aria, ["view.title", "view.title"], "两个视图的可访问名都用界面语言的标题");
  const tips = [...src.matchAll(/txt\("title", \{\}, `([^`]+)`\)/g)].map((m) => m[1]);
  assert.deepEqual(tips, ["${view.title}\\n${view.summary}", "${view.title}\\n${view.summary}"], "悬停提示的标题与摘要都是界面语言");
  // 不再直接拿知识卡的原始标题去画卡片（个人笔记的标题映射除外：笔记没有英文）
  assert.doesNotMatch(src, /truncate\(n\.title/);
  assert.equal((src.match(/const view = nodeInView\(n\);/g) || []).length, 2, "两个视图各取一次界面语言的说法");
  // 方法卡预算 14：胶囊宽 246px。中文四个方法标题显示不变；英文四个方法标题在全部学科视图里完整显示（最长约 213px）
  for (const n of loadVault(DEFAULT_VAULT_DIR).nodes.filter((x) => x.type === "method")) {
    assert.equal(truncate(n.title, 14), oldTruncate(n.title, 12), `${n.id} 中文显示不变`);
    assert.equal(truncate(n.title_en, 14), n.title_en, `${n.id} 英文方法标题完整显示`);
    assert.ok(realPx(n.title_en) < 222, `${n.id} 放得进胶囊（两侧各留 12px）：${realPx(n.title_en).toFixed(1)}px`);
  }
});
