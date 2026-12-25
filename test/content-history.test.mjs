// 内容审计（历史线）回归测试：锁住已逐条核对过的史实与“史实 / 历史解释 / 教学拟写”的标注。
// 依据与核查日期见 docs/内容审计.md（分册 E2）。断言对象：vault 历史与跨科节点、互动课（rome.js / timeline.js）、引导课（guide-data.js / guide-en.js）历史课、插图文字。
import assert from "node:assert/strict";
import test from "node:test";
import { loadVault, DEFAULT_VAULT_DIR } from "../lib/vault.mjs";
import { guides, courseFor } from "../public/guide-data.js";
import { english } from "../public/guide-en.js";
import { historyLab } from "../public/timeline.js";
import { chronology } from "../public/republic.js";
import { rome } from "../public/rome.js";
import { getArt } from "../public/rome/art.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadGuideMap } from "../lib/guide-map.mjs";
import { syncNotebookEvidence } from "../lib/guide-sync.mjs";
import { readProjected } from "../lib/evidence.mjs";

const zh = (z) => z, en = (_, e) => e;
const vault = loadVault(DEFAULT_VAULT_DIR);
const node = (id) => vault.nodes.find((n) => n.id === id);
const PRIMARY = /https:\/\/(penelope\.uchicago\.edu|classics\.mit\.edu|www\.perseus\.tufts\.edu)\//;
const YEARS = [44, 43, 31, 27];
const EVENTS = { "凯撒遇刺": 44, "后三头同盟": 43, "亚克兴海战": 31, "元首制": 27 };

// 最小假 DOM：只实现课程代码用到的属性与方法，让 init() 里的手势判定可以在 Node 里重放。
function fakeButton() {
  return { onclick: null, textContent: "", classList: { toggle() {}, remove() {} } };
}
function fakeDom() {
  const els = new Map();
  const make = (id) => {
    const el = {
      id, innerHTML: "", textContent: "", onclick: null, hidden: false, attrs: {}, classes: new Set(), children: [],
      setAttribute(k, v) { this.attrs[k] = v; },
      append() {}, replaceChildren() {},
      createSVGPoint() { const p = { x: 0, y: 0 }; p.matrixTransform = () => ({ x: p.x, y: p.y }); return p; },
      getScreenCTM() { return { inverse() { return {}; } }; },
      setPointerCapture() {},
    };
    el.classList = {
      toggle(c, on) { on ? el.classes.add(c) : el.classes.delete(c); },
      add(c) { el.classes.add(c); }, remove(c) { el.classes.delete(c); }, contains(c) { return el.classes.has(c); },
    };
    return el;
  };
  return { el(id) { if (!els.has(id)) els.set(id, make(id)); return els.get(id); } };
}
const event = (type, x, y) => ({ type, pointerId: 1, button: 0, pointerType: "mouse", clientX: x, clientY: y, preventDefault() {} });
function stroke(svg, from, to) {
  svg.onpointerdown(event("pointerdown", from[0], from[1]));
  svg.onpointermove?.(event("pointermove", to[0], to[1]));
  svg.onpointerup(event("pointerup", to[0], to[1]));
}
const withQueryAll = (fn) => {
  const prev = globalThis.document;
  globalThis.document = { querySelectorAll: () => [] };
  try { return fn(); } finally { if (prev === undefined) delete globalThis.document; else globalThis.document = prev; }
};
const page = (n, say, state = {}) => {
  const dom = fakeDom();
  const ctx = { state: { page: n, ink: [[], [], [], [], [], []], ...state }, save() {}, render() {}, $: (id) => dom.el(id), say };
  return { dom, lesson: rome(ctx) };
};
const slotOf = (year) => YEARS.indexOf(year);
const LATER = "这件事发生得更晚，再往右试试。", EARLIER = "这件事发生得更早，再往左试试。";

test("vault: every history node cites an ancient primary source with a URL", () => {
  const history = vault.nodes.filter((n) => n.subject === "history");
  assert.equal(history.length, 8);
  for (const n of history) {
    assert.ok(n.sources.some((s) => PRIMARY.test(s)), `${n.id} 缺少古代史料原典来源`);
    assert.ok(n.sources.every((s) => s.trim().length > 0 && s.length <= 200), `${n.id} 的 sources 为空或过长`);
  }
});

test("vault: timeline node carries the verified dates and the BCE direction", () => {
  const t = node("hist.rome.timeline");
  assert.match(t.summary, /公元前年份数字越小越晚/);
  assert.match(t.body, /前 44 年 3 月 15 日/);
  assert.match(t.body, /前 43 年 11 月 27 日/);
  assert.match(t.body, /为期五年的非常权力/);
  assert.match(t.body, /前 31 年 9 月 2 日/);
  assert.match(t.body, /前 27 年：屋大维获得“奥古斯都”称号/);
  assert.doesNotMatch(t.body, /1 月 16 日/); // 具体到“日”的说法尚未取得可打开的一手/权威页面，不得写进节点
});

test("vault: interpretive history nodes label facts versus interpretation", () => {
  for (const id of ["hist.rome.timeline", "hist.rome.long_term_pressures", "hist.rome.causal_mechanism", "hist.rome.event_vs_structure", "hist.rome.evidence_interpretation", "hist.rome.form_vs_power"]) {
    assert.match(node(id).body, /## 性质说明/, `${id} 缺少性质说明`);
    assert.match(node(id).body, /历史解释/, `${id} 没有标明历史解释`);
  }
  assert.match(node("hist.rome.evidence_interpretation").body, /教学示意，不能当作古代原始史料/);
  assert.match(node("hist.rome.evidence_interpretation").body, /教学拟写/);
  for (const id of ["mis.hist.caesar_death_restores_republic", "mis.hist.institutions_equal_republic"]) assert.match(node(id).body, /是对史实的解释|是一种历史解释/);
});

test("vault: cross-method nodes never present teaching storyboards as historical evidence", () => {
  const e = node("method.evidence_explanation");
  assert.doesNotMatch(e.body, /分镜与时间线提供证据/);
  assert.match(e.body, /教学示意、不是史料本身/);
  assert.match(node("method.multi_factor").body, /历史解释/);
  assert.match(node("method.model_representation").body, /不是古代原始史料/);
  assert.match(node("method.control_variables").body, /历史研究不能做受控实验/);
  for (const id of ["method.control_variables", "method.evidence_explanation", "method.model_representation", "method.multi_factor"]) {
    assert.ok(node(id).sources.some((s) => /https:\/\/(www\.)?(britannica\.com|cambridge\.org|scholar\.lib\.vt\.edu)\//.test(s)), `${id} 缺少外部依据`);
  }
});

test("interactive timeline: years run 44 → 27 BCE from left to right, matching the BCE hint", () => {
  for (const say of [zh, en]) {
    const lab = historyLab(say), bce = say === en;
    [[77, 0], [231, 1], [385, 2], [539, 3]].forEach(([x, i]) => {
      const s = lab.initial();
      assert.equal(lab.start(s, [x, 525]), "time");
      assert.equal(typeof lab.release(s, "time", [[x, 525], [x, 524]]), "number");
      assert.equal(s.year, i);
      assert.equal(s.scene, i);
      const [heading] = lab.explain(s, 1);
      assert.ok(heading.startsWith(`${bce ? "" : "前"}${YEARS[i]}${bce ? " BCE" : "年"}`), heading);
    });
    assert.match(lab.caption, bce ? /Event spacing is schematic\. All dates are BCE/ : /间隔不代表年数/);
    const seen = { ...lab.initial(), seen: [0, 1, 2] };
    assert.match(lab.summary(seen), bce ? /Look at 27 BCE to check/ : /再翻到前27年的分镜/);
    const labels = [];
    lab.footer(seen, { c: {}, line() {}, circle() {}, label: (text) => labels.push(text) });
    assert.ok(labels.includes(bce ? "Scenes I checked" : "已查阅"), labels.join("|"));
    assert.ok(!labels.includes("My evidence"));
  }
});

test("interactive chronology: each event's correct slot is its own year, and the drag hint points the right way", () => {
  for (const say of [zh, en]) {
    // 从第 3 页真实渲染结果里读出“年份槽位”与“事件卡”，再用同一批数据重放拖拽判定。
    const { lesson } = page(3, say);
    const slots = [...lesson.html.matchAll(/<rect id="slot(\d)" x="(\d+)"[^>]*\/><text x="\d+" y="219">([^<]+)<\/text>/g)]
      .map((m) => ({ i: +m[1], x: +m[2], label: m[3] }));
    const cards = [...lesson.html.matchAll(/<g id="event(\d)" transform="translate\((\d+) 54\)">\s*<rect[^>]*\/>\s*<text[^>]*>([^<]+)<\/text>/g)]
      .map((m) => ({ i: +m[1], name: m[3] }));
    assert.equal(slots.length, 4);
    assert.equal(cards.length, 4);
    assert.deepEqual(slots.map((s) => s.i), [0, 1, 2, 3]);
    assert.ok(slots.every((s, k) => k === 0 || s.x > slots[k - 1].x), "槽位必须自左向右排列");
    slots.forEach((s, i) => assert.ok(s.label.includes(`${say === en ? "" : "前 "}${YEARS[i]}${say === en ? " BCE" : ""}`), `${s.label} ≠ ${YEARS[i]}`));
    assert.deepEqual(cards.length, Object.keys(EVENTS).length);
    const events = slots.map((s, i) => {
      const name = cards.find((c) => c.i === i).name;
      const year = YEARS[i];
      assert.ok(year, `无法识别第 ${i} 个年份`);
      return [year, name, "H02", ""];
    });
    const names = say === en ? { Assassination: 44, Triumvirate: 43, Actium: 31, Principate: 27 } : EVENTS;
    events.forEach(([year, name]) => assert.equal(names[name], year, `${name} 被标成了前 ${year} 年`));
    // 重放：对每个（事件, 槽位）组合拖一次，核对判定与提示方向。
    const dom = fakeDom(), state = { placed: [] };
    const board = chronology({ $: (id) => dom.el(id), say, state, save() {} }, events);
    board.init();
    const svg = dom.el("chronology");
    for (let e = 0; e < 4; e++) {
      for (let target = 0; target < 4; target++) {
        state.placed.length = 0;
        dom.el("dateHint").textContent = "";
        board.init();
        const startX = +dom.el(`event${e}`).attrs.transform.match(/translate\((\d+)/)[1];
        stroke(svg, [startX, 60], [slots[target].x, 160]);
        const [yearE] = events[e], [yearT] = events[target];
        if (e === target) {
          assert.deepEqual(state.placed, [e], `前 ${yearE} 年的事件应落入第 ${target} 槽`);
          assert.doesNotMatch(dom.el("dateHint").textContent, /往(左|右)/);
        } else {
          assert.deepEqual(state.placed, [], `前 ${yearE} 年的事件不应落入前 ${yearT} 年的槽位`);
          const hint = dom.el("dateHint").textContent;
          if (e > target) {
            // 事件序号更大 ⇔ 公元年份更小 ⇔ 时间更晚，而正确槽位在右侧
            assert.ok(yearE < yearT && slots[e].x > slots[target].x);
            assert.equal(hint, say === en ? "It happened later. Try further right." : LATER);
          } else {
            assert.ok(yearE > yearT && slots[e].x < slots[target].x);
            assert.equal(hint, say === en ? "It happened earlier. Try further left." : EARLIER);
          }
        }
      }
    }
    dom.el("reveal").onclick();
    assert.deepEqual(state.placed, [0, 1, 2, 3]);
  }
});

test("interactive lesson: Cicero page is labelled as a teaching reconstruction and states his death year", () => {
  assert.match(page(0, zh).lesson.html, /后世的艺术重构，不能当作现场记录/);
  assert.match(page(0, en).lesson.html, /A later reconstruction, not eyewitness evidence/);
  for (const say of [zh, en]) {
    const { dom, lesson } = page(1, say);
    assert.match(lesson.html, /<small>106–43 BCE<\/small>/);
    assert.ok(lesson.html.includes(say === en ? "Dramatized dialogue, not a quotation." : "教学拟写，非史料原话。"));
    dom.el("questions").children = [fakeButton(), fakeButton(), fakeButton()];
    withQueryAll(() => lesson.init());
    dom.el("questions").children[2].onclick();
    assert.ok(dom.el("voice").textContent.includes(say === en ? "Cicero died in 43 BCE" : "西塞罗死于公元前 43 年"));
  }
  const zh3 = page(3, zh).lesson.title, en3 = page(3, en).lesson.title;
  assert.equal(zh3, "04 · 接下来的十七年");
  assert.equal(en3, "04 · The next seventeen years");
  assert.equal(44 - 27, 17);
});

test("interactive lesson: each pressure diagram matches its own clue, and the diagrams are framed as one explanation", () => {
  const clues = ["老兵向将领要土地", "政敌用暴力压制对方", "大地产扩张，小农失地"];
  const causes = ["社会不平等", "军权个人化", "政治冲突"];
  for (let factor = 0; factor < 3; factor++) {
    const { dom, lesson } = page(2, zh, { factor });
    for (const name of [...causes, ...clues]) assert.ok(lesson.html.includes(name), `缺少“${name}”`);
    assert.doesNotMatch(lesson.html, /直接证据/);
    dom.el("evidenceChoice").children = [fakeButton(), fakeButton(), fakeButton()];
    withQueryAll(() => lesson.init());
    clues.forEach((_, i) => {
      dom.el("reason").textContent = "";
      dom.el("evidenceChoice").children[i].onclick();
      const own = [1, 2, 0][i] === factor;
      const reason = dom.el("reason").textContent;
      if (own) assert.match(reason, /^✓ 找到了最直接的线索。 \d \/ 3$/);
      else assert.equal(reason, `有关联，但它更直接指向${causes[[1, 2, 0][i]]}`);
    });
  }
  assert.match(page(2, zh).lesson.explain, /这三幅图是一种常见的解释框架/);
  assert.match(page(2, en).lesson.explain, /These diagrams show one common explanation/);
  const last = page(4, zh).lesson;
  for (const name of [...causes, "内战与政治动荡", "走向元首制"]) assert.ok(last.html.includes(name));
  assert.match(last.explain, /元首制只是可能结果之一/);
  assert.match(page(4, en).lesson.explain, /The outcome was not inevitable/);
});

test("guided lesson: Chinese and English history guides keep the same dates, answers and honesty labels", () => {
  const cn = guides.history, merged = courseFor("history", "en");
  assert.match(cn.source, /教学示意/);
  assert.match(english.history.source, /Teaching illustrations/);
  assert.doesNotMatch(english.history.source, /evidence/i);
  assert.equal(merged.source, english.history.source);
  assert.match(cn.summary, /这是一种历史解释，结局并非注定/);
  assert.match(merged.summary, /one historical interpretation/);
  assert.deepEqual(cn.steps[1].labels, ["前 44 年", "前 43 年", "前 31 年", "前 27 年"]);
  assert.deepEqual(merged.steps[1].labels, ["44 BCE", "43 BCE", "31 BCE", "27 BCE"]);
  assert.deepEqual(cn.steps[1].images, ["S01", "S02", "S03", "S04"]);
  const [, , , fourth] = merged.steps[1].observations;
  assert.match(cn.steps[1].observations[3], /共和机构仍在/);
  assert.match(fourth, /Republican institutions remain/);
  const facts = [/凯撒遇刺/, /后三头同盟/, /亚克兴/, /奥古斯都/];
  cn.steps[1].observations.forEach((text, i) => assert.match(text, facts[i]));
  // 英文笔记本按选项下标映射回中文 guide-map：两种语言在每个计分步骤必须有相同数量的选项与同一个正确下标。
  cn.steps.forEach((step, i) => {
    assert.equal(merged.steps[i].choices.length, step.choices.length);
    if (step.correct !== undefined) assert.equal(merged.steps[i].correct, step.correct);
  });
  assert.equal(merged.steps[1].choices[cn.steps[1].correct], "The Second Triumvirate");
  assert.equal(merged.steps[2].choices[cn.steps[2].correct], "He could secure their rewards");
  assert.equal(merged.steps[3].choices[cn.steps[3].correct], "No. Who held real power?");
  assert.match(cn.steps[1].reply[cn.steps[1].correct], /凯撒遇刺的次年/);
  assert.match(merged.steps[1].reply[cn.steps[1].correct], /one year after Caesar’s death/i);
  // “士兵依赖将领”只是机制之一：两种语言的正确反馈都要带“不能单独解释全部变化”的限定。
  assert.match(cn.steps[2].reply[cn.steps[2].correct], /一种解释，但并不能单独解释全部变化/);
  assert.match(merged.steps[2].reply[cn.steps[2].correct], /one explanation, but it cannot explain every change/);
});

test("artwork labels: the years and names printed inside the historical illustrations", () => {
  const texts = (id) => getArt(id).labels.map((l) => l.text);
  assert.ok(texts("S01").includes("44 BCE - Caesar's Assassination") && texts("S01").includes("Ides of March"));
  assert.ok(texts("S02").includes("43 BCE - Second Triumvirate"));
  assert.ok(texts("S03").includes("31 BCE - Battle of Actium"));
  assert.ok(texts("S04").includes("27 BCE - Augustus and the Principate"));
  assert.deepEqual(["Octavian", "Mark Antony", "Lepidus"].filter((n) => !texts("D05").includes(n)), []);
  assert.ok(texts("D05").includes("Second Triumvirate — 43 BCE"));
  assert.ok(texts("H02").includes("A later painting · 1867"));
  assert.match(getArt("H06").meta.title, /Prima Porta/);
  assert.match(getArt("H03").meta.title, /Capitoline/);
});

// ---------- 主控补记：审计越界项的处理（见 docs/内容审计.md「主控裁定」） ----------

test("核心误解「刺杀凯撒＝共和复兴」能被引导课触发，并在账本里记成 triggered", () => {
  const CORE = "mis.hist.caesar_death_restores_republic";
  const choices = loadGuideMap().guides.history.steps[3].choices;
  const mapped = Object.entries(choices).filter(([, v]) => v.misconceptionId).map(([text, v]) => [text, v.misconceptionId]);
  // 审计前这里只有「机构在＝共和恢复」一条：整门课的核心误解在可计分的引导课里永远触发不了。
  assert.deepEqual(mapped.map(([, id]) => id).sort(), ["mis.hist.caesar_death_restores_republic", "mis.hist.institutions_equal_republic"].sort());
  const [wrong] = mapped.find(([, id]) => id === CORE);
  const cn = guides.history.steps[3], en = courseFor("history", "en").steps[3];
  const i = cn.choices.indexOf(wrong), right = cn.choices[cn.correct];
  assert.ok(i >= 0 && i !== cn.correct, "映射到误解的选项必须存在且不是正确答案");
  assert.match(en.choices[i], /Once Caesar died, the Republic was restored/, "英文选项按下标与中文对齐（英文本按选项下标回映射）");
  assert.match(cn.reply[i], /目标，却不是结果/, "反馈直接修复这个误解：刺杀者的目标不等于结果");
  // 英文第 2 步的提问要与中文同义（原先写成单纯的时间排序「Which came first?」）
  assert.match(courseFor("history", "en").steps[1].ask, /did not simply return to the old Republican order/);
  // 首次答错选了它 → 账本里出现该误解的 triggered（临时数据目录，不碰真实 data/）
  const opts = { dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-content-hist-")) };
  syncNotebookEvidence({ id: "nb-core-mis", mode: "guide", guide: "history", lang: "zh", journey: { page: 4, done: false, answer: "", chat: [], record: [
    { selection: 0, visited: [0], attempts: [], passed: true, selected: "谁掌握军队" },
    { selection: 1, visited: [0, 1], attempts: ["后三头同盟成立"], passed: true, selected: "后三头同盟成立" },
    { selection: 0, visited: [0, 1], attempts: ["士兵依赖将领兑现奖赏"], passed: true, selected: "士兵依赖将领兑现奖赏" },
    { selection: cn.correct, visited: [0, 1], attempts: [wrong, right], passed: true, selected: right },
  ] } }, opts);
  assert.equal(readProjected(opts).items.filter((e) => e.conceptId === CORE && e.outcome === "triggered").length, 1);
});

test("插图与来源标注如实：S01 不把元老院说成行刺者，S09 不带决定论，教学分镜不当史料", () => {
  assert.match(getArt("S01").meta.title, /凯撒在元老院会议上遇刺/);
  assert.ok(!getArt("S01").meta.title.includes("元老院刺杀凯撒"), "原标题读起来像「元老院行刺」（它是无障碍标签）");
  const s09 = getArt("S09");
  assert.ok(!/FINAL/.test(s09.meta.title) && s09.labels.every((l) => !/FINAL|became/.test(l.text)), "「FINAL OUTCOME / became」与课程「结局并非注定」的口径不一致");
  assert.ok(s09.labels.some((l) => l.text === "OUTCOME") && s09.labels.some((l) => l.text === "led to"));
  // 生成源与生成物一致（生成器确定性：改源后重新生成只动这几行）
  const src = fs.readFileSync(new URL("../scripts/art-src/s09.mjs", import.meta.url), "utf8");
  assert.ok(src.includes('pen.label("OUTCOME"') && src.includes('pen.label("led to"'));
  const guide = fs.readFileSync(new URL("../public/guide.js", import.meta.url), "utf8");
  // DECISIONS（tmp/polish/DECISIONS.md 第 4 节「历史课来源行的两处制作术语」）：这两条原断言锁的是「教学示意（台词为拟写）」与「教学分镜 」。
  // 「台词」「拟写」「分镜」是制作过程的叫法，不给学习者看；诚实标注原样保留——图是教学示意图、图里的话是想象着写的、不当史料。
  assert.match(guide, /教学示意图（话是想象着写的）/, "图下标注说明是教学示意图、话是想象着写的");
  // DECISIONS（同上）：原断言是 /教学分镜 /
  assert.match(guide, /教学示意图 /, "追问回答下的「来源」如实标为教学示意图，不冒充史料");
  assert.doesNotMatch(guide, /台词|拟写|分镜/, "面向学习者的来源行里不再有制作术语");
});
