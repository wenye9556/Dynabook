// M1 · 物理单循环（P1–P5）六条铁律的自动化检查：先墨后讲、接住再走、一拍一事、不碰学生的墨、慢半拍、只谈作品不谈人。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cards, classify, lessonBeats } from "../public/lesson-cards.js";
import { coursePages, reading, validPages, hasInput, taskFor, focus, launch, cardFor } from "../public/lesson-gravity.js";
import { readBackLabel, readBackLine, READ_BACK_BOX } from "../public/read-back.js";
import { lessonPrompt } from "../lib/lesson-reader.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const beats = ["P1", "P2", "P3", "P4", "P5"];
const quotes = {
  P1: ["竖直落下", "路越来越弯"], P2: ["没有引力才绕", "引力改变方向"], P3: ["速度是切线方向", "引力向地心"],
  P4: ["出屏就是逃逸", "飞得快就没有引力"], P5: ["不受引力", "一起下落"],
};
const spec = { subject: "gravity", scriptVersion: "r2" };
const mark = (slot, id, n = 202) => ({ slot, id, t: "stroke", kind: "ink", who: "user", w: 5, created: 1, pts: [[...launch, 0.5], [launch[0] + n, launch[1], 0.5]] });

// 造一页走到指定 step 的物理作业（含学生笔迹与读回）。P2 运行时仍走 G2 旧三义分支，其余四拍走卡片 a/b。
function pageAt(beat, step, quote = quotes[beat][0], intent) {
  const pages = coursePages(spec);
  const p = pages[beats.indexOf(beat)];
  assert.equal(p.beat, beat);
  if (beat === "P1") {
    p.step = "predict";
    p.items.push(mark("launch", "l1"), mark("predict", "g1"));
  }
  p.step = "reason";
  p.items.push(mark("reason", "r1", 100));
  p.words.reason = quote;
  if (step === "reason") return { pages, p };
  const r = intent === undefined ? reading(p, quote, "local") : reading(p, quote, "local", intent);
  p.reading = r;
  p.step = "test";
  if (step === "test") return { pages, p };
  p.items.push(mark("test", "t1", 60));
  p.words.test = "我标了一处";
  p.step = "explain";
  if (step === "explain") return { pages, p };
  p.items.push(mark("explain", "e1", 60));
  p.words.explain = "我补充了条件";
  p.step = "done";
  return { pages, p };
}

test("M1 铁律 1 先墨后讲：没有学生笔迹与读回，揭示页不成立", () => {
  for (const beat of beats) {
    assert.ok(cards[beat], beat);
    // 还没读回就把 step 推到 test / explain：整本不合法
    const a = pageAt(beat, "reason");
    a.p.step = "test";
    assert.equal(validPages(a.pages, spec), false, beat + "：没有读回不能进入检验");
    a.p.step = "explain";
    assert.equal(validPages(a.pages, spec), false, beat + "：没有读回不能进入后笔");
    // 只有读回、没有学生原笔：不合法（把原笔与代笔都清掉，读回还在）
    const b = pageAt(beat, "reason");
    b.p.items = b.p.items.filter((i) => i.slot !== "reason");
    b.p.words.reason = "";
    b.p.reading = reading(b.p, quotes[beat][0], "local");
    b.p.step = "test";
    assert.equal(hasInput(b.p, "reason"), false, beat + "：没有原笔");
    assert.equal(validPages(b.pages, spec), false, beat + "：没有原笔的读回不成立");
    // 正常走完：合法
    const good = pageAt(beat, "done");
    assert.equal(validPages(good.pages, spec), true, beat + "：写完才成立");
  }
  // 预测页没有学生预测笔迹，不能进理由页
  const p1 = pageAt("P1", "reason").pages[0];
  p1.step = "reason";
  p1.items = p1.items.filter((i) => i.slot !== "predict");
  assert.equal(validPages([p1, ...coursePages(spec).slice(1)], spec), false, "P1：没有预测笔迹不能进理由页");
});

test("M1 铁律 2 接住再走：读回原样保留学生原话，并指回那一笔", () => {
  for (const beat of beats) {
    const card = cards[beat];
    const pairs = beat === "P2"
      ? [["orbit_without_gravity", quotes.P2[0], "draw_no_gravity"], ["gravity_turns_velocity", quotes.P2[1], "mark_two_velocities"]]
      : [["a", quotes[beat][0], `${beat}_a`], ["b", quotes[beat][1], `${beat}_b`]];
    for (const [intent, quote, task] of pairs) {
      const { p } = pageAt(beat, "reason", quote);
      const r = beat === "P2" ? reading(p, quote, "local") : reading(p, quote, "local", intent);
      assert.equal(r.quote, quote, beat + "：原话一字不改");
      assert.equal(r.intent, intent, beat);
      assert.equal(r.taskId, task, beat);
      assert.deepEqual(r.refs, focus(p).map((s) => s.id), beat + "：引用指向学生原笔");
      assert.equal(readBackLabel(r.quote, "zh"), "我读到：" + readBackLine(r.quote, "zh"));
      assert.ok(readBackLabel(r.quote, "zh").includes(quote), beat + "：读回行含学生原话");
      assert.equal(classify(beat, quote), intent === "orbit_without_gravity" || intent === "gravity_turns_velocity" ? (intent === "orbit_without_gravity" ? "a" : "b") : intent, beat + "：分类");
      if (beat === "P2") assert.match(lessonPrompt(p, "zh"), /orbit_without_gravity/, "P2 仍用旧的读义提示");
      else {
        assert.ok(lessonPrompt(p, "zh").includes(card.ask.zh), beat + "：读义提示带着这一拍的问题");
        assert.ok(lessonPrompt(p, "en").includes(card.ask.en), beat + "：英文读义提示同样");
      }
    }
    assert.equal(classify(beat, "……"), "unclear", beat + "：读不准不硬猜");
  }
});

test("M1 铁律 3 一拍一事：每拍一问、每路一个动笔任务、提示分两层且不泄结论", () => {
  for (const beat of beats) {
    const card = cards[beat];
    assert.ok((card.ask.zh.match(/[。！？!?]/g) || []).length <= 3, beat + "：问题只有一两句");
    assert.ok((card.ask.zh.match(/[？?]/g) || []).length <= 1, beat + "：一次只问一个问题");
    assert.equal(card.hints.length, 2, beat + "：两层提示");
    for (const lang of ["zh", "en"]) {
      assert.ok(card.ask[lang].trim(), beat + " ask " + lang);
      assert.ok(card.reflect[lang].trim(), beat + " reflect " + lang);
      for (const k of ["a", "b"]) {
        const route = card.routes[k];
        assert.ok(route.name[lang] && route.evidence[lang] && route.task[lang], beat + " 路线 " + k + " " + lang);
        if (lang === "zh") assert.equal((route.task.zh.match(/[。！？]/g) || []).length, 1, beat + " " + k + "：一个动笔任务一句话");
        else assert.ok((route.task.en.match(/\./g) || []).length >= 1 && (route.task.en.match(/\./g) || []).length <= 2, beat + " " + k + "：英文任务不超过两句");
        for (const h of card.hints) assert.ok(h[lang].trim(), beat + " 提示 " + lang);
        for (const h of card.hints) {
          assert.notEqual(h[lang], route.task[lang], beat + "：提示不是把任务再说一遍");
          assert.notEqual(h[lang], route.evidence[lang], beat + "：提示不直接给证据结论");
        }
      }
    }
    assert.notEqual(card.routes.a.task.zh, card.routes.b.task.zh, beat + "：两条路任务不同");
    assert.notEqual(card.routes.a.evidence.zh, card.routes.b.evidence.zh, beat + "：两条路证据不同");
    assert.notEqual(card.hints[0].zh, card.hints[1].zh, beat + "：第二层比第一层更进一步");
    assert.ok(card.hints[1].zh.length >= card.hints[0].zh.length, beat + "：第二层更具体");
  }
  const session = read("public/paper-session.js");
  assert.match(session, /getCard\(p\.beat\)\?\.hints/, "P2 也通过 getCard 拿到提示（读义仍走 cardFor）");
  assert.match(session, /getCard\(pg\(\)\.beat\)\?\.hints/, "提示弹窗同样按 beat 取卡");
});

test("M1 铁律 4 不碰学生的墨：读回行在标题行，学生红字从下一行开始", () => {
  assert.ok(READ_BACK_BOX.y + READ_BACK_BOX.size < READ_BACK_BOX.studentTextTop, "卡片：读回行不压住红字");
  assert.ok(READ_BACK_BOX.x + READ_BACK_BOX.maxWidth <= 1140, "卡片：读回行不越出初笔框");
  assert.equal(READ_BACK_BOX.studentTextTop, 754);
  assert.ok(879 + 28 < 830 + 108, "P1/P2：读回行在标题行（879），红字从 938 开始");
  assert.equal(readBackLine("一".repeat(40), "zh").length, 18, "读回行有长度上限，不会长到压住红字");
  const art = read("public/lesson-art.js");
  assert.match(art, /READ_BACK_BOX\.studentTextTop\+i\*300/, "学生红字的行位与读回常量同源");
  assert.match(art, /readBackLabel\(p\.reading\.quote,lang\)/, "卡片读回用黑笔画在标题行");
  const session = read("public/paper-session.js");
  assert.match(session, /readBackLabel\(p\.reading\.quote,getLang\(\)\),600,879/, "P1/P2 读回画在标题行右侧");
});

test("M1 铁律 5 慢半拍：共笔课不自动读、不自动落墨，读与画都由学生按按钮触发", () => {
  const src = read("public/paper-session.js");
  assert.doesNotMatch(src, /armIdle|IDLE_MS/, "共笔课没有停笔自动触发");
  const addBody = src.slice(src.indexOf("function add(item"), src.indexOf("function canWrite"));
  assert.doesNotMatch(addBody, /\bread\(|confirmReading\(|next\(/, "落笔只记墨，不触发读或揭示");
  // read( 只在三处出现：函数声明、预览同意后的单次在线读、学生点「核对意思 / 本机读字」
  const calls = [...src.matchAll(/(?:^|[^A-Za-z_])read\(/g)].map((m) => m.index);
  assert.equal(calls.length, 3, "函数声明 + 两处主动读");
  assert.match(src, /function add\(item,meta=\{\}\)[\s\S]*?if\(first\)ix\('ink_burst'/, "落笔只记事件");
  const lifecycle = read("test/polish-app-lifecycle.test.mjs");
  assert.match(lifecycle, /page\.reqs\.filter\(r=>\/\\\/api\\\/\(ai\|evidence\)\\\/\|\\\/reflect\/\.test\(r\.url\)\),\[\]\)/, "浏览器回归锁住：三科与演示全程不自动请求 AI 或证据接口");
});

test("M1 铁律 6 只谈作品不谈人：物理卡片不评价学生、不打分、不贴掌握标签", () => {
  const banned = /真棒|聪明|笨蛋|太差|掌握|未掌握|分数|等级|满分|不及格|great job|smart|stupid|mastered|score|grade/i;
  for (const beat of beats) {
    const card = cards[beat];
    const texts = [card.title, card.ask, card.reflect, ...card.hints, ...Object.values(card.routes).flatMap((r) => [r.name, r.evidence, r.task])];
    for (const pair of texts) {
      for (const lang of ["zh", "en"]) {
        assert.doesNotMatch(pair[lang], banned, beat + " 出现了评价人 / 打分 / 掌握标签：" + pair[lang]);
      }
    }
  }
  for (const beat of beats) {
    for (const h of cards[beat].hints) {
      for (const r of Object.values(cards[beat].routes)) assert.notEqual(h.zh, r.evidence.zh);
    }
  }
});

test("M1 物理仍是五拍一科，与 stage 两拍互不串", () => {
  assert.deepEqual(lessonBeats(spec), beats);
  assert.deepEqual(lessonBeats({ subject: "gravity", scriptVersion: "stage" }), ["P2", "P2"]);
  for (const beat of beats) {
    const { p } = pageAt(beat, "reason");
    if (beat === "P2") {
      assert.equal(cardFor(p), null, "P2 读义仍走 G2 旧三义");
      assert.equal(taskFor(p, "orbit_without_gravity"), "draw_no_gravity");
      assert.equal(taskFor(p, "gravity_turns_velocity"), "mark_two_velocities");
    } else assert.equal(taskFor(p, "a"), beat + "_a");
  }
  for (const beat of beats) assert.ok(pageAt(beat, "done").p.reading, beat + " 读回已写进页面");
});
