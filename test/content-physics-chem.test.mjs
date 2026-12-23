// 内容审计（Q2）回归：物理与化学两条线的关键事实锁。
// 覆盖：牛顿大炮真实积分器的物理结论、引导课读数、化学互动课的密度/离子标注/拓展标注、
// vault 物理·化学节点的来源与学段标注、guide-map 与引导课选项的一致性。
// 审计记录见 docs/内容审计.md（分册 E1）。纯 node，不依赖 DOM。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { loadVault, DEFAULT_VAULT_DIR } from "../lib/vault.mjs";
import { fly, velocity, penUnit, surface } from "../public/orbit.js";
import { guides, courseFor, pairValues } from "../public/guide-data.js";
import { chemistry } from "../public/solubility.js";

const read = (name) => fs.readFileSync(new URL("../public/" + name, import.meta.url), "utf8");
const sayOf = (lang) => (zh, en) => (lang === "en" ? en : zh);
const blank = () => ({ ink: [[], [], [], [], []] });
// 在区间 [lo, hi] 内二分出 pred 由假变真的位置（lo 为假、hi 为真）。
const boundary = (lo, hi, pred) => {
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (pred(m)) hi = m; else lo = m; }
  return hi;
};
const isEscape = (k) => fly([k, 0]).kind === "escape";
// 比机械能 ε = v²/2 − GM/r（GM = 1，发射半径 r = 1），ε ≥ 0 即可逃逸。
const energy = (v) => (v[0] ** 2 + v[1] ** 2) / 2 - 1;

// ---------- 物理积分器：public/orbit.js（互动课与手绘实验共用的唯一轨迹计算） ----------

test("逃逸需要 √2 倍圆轨道速度：真实积分器的束缚/逃逸边界与解析值一致", () => {
  assert.ok(energy([1.414, 0]) < 0 && energy([Math.SQRT2, 0]) >= 0, "ε = v²/2 − 1 在 v = √2 处变号");
  assert.notEqual(fly([1.414, 0]).kind, "escape");
  assert.equal(fly([Math.SQRT2, 0]).kind, "escape");
  assert.equal(fly([1.42, 0]).kind, "escape");
  const k = boundary(1.3, 1.5, isEscape);
  assert.ok(Math.abs(k - Math.SQRT2) < 1e-5, `实测边界 ${k} 应为 √2 ≈ 1.41421`);
  // 逃逸只看能量，与发射方向无关（只要不先撞上地面）。
  assert.equal(fly([0, -1.414]).kind, "return");
  assert.equal(fly([0, -1.42]).kind, "escape");
  assert.equal(fly([1.42 / Math.SQRT2, -1.42 / Math.SQRT2]).kind, "escape");
  // 真实地球：v_逃逸 / v_圆 = √(2GM/R) / √(GM/R) = √2。
  assert.ok(Math.abs(Math.sqrt(2) - Math.SQRT2) < 1e-12);
});

test("水平发射的最小不落地速度等于解析解 √(2R/(1+R))", () => {
  // 发射点为远点：近地距 r_p = v²/(2 − v²)，令 r_p = R ⇒ v = √(2R/(1+R))。
  const analytic = Math.sqrt(2 * surface / (1 + surface));
  assert.equal(fly([0.93, 0]).kind, "hit");
  assert.equal(fly([0.934, 0]).kind, "ellipse");
  const k = boundary(0.5, 1, (v) => fly([v, 0]).kind !== "hit");
  assert.ok(Math.abs(k - analytic) < 0.002, `实测 ${k} vs 解析 ${analytic}`);
});

test("圆轨道闭合、半径不漂移，速度 Verlet 全程能量误差可忽略", () => {
  const shot = fly([1, 0]);
  assert.equal(shot.kind, "circle");
  assert.ok(shot.path.every(([x, y]) => Math.abs(Math.hypot(x, y) - 1) < 1e-4));
  const [ex, ey] = shot.path.at(-1);
  assert.ok(Math.hypot(ex, ey + 1) < 1e-3, "一圈后回到发射点");
  const step = 0.004;
  for (const v of [[1.08, 0], [1.35, 0], [1.2, -0.3]]) {
    // 复算与 fly 相同的 kick-drift-kick 步进，逐点检查机械能守恒。
    let vx = v[0], vy = v[1], x = 0, y = -1, r = 1;
    const e0 = energy(v);
    let worst = 0;
    for (let i = 0; i < 20000; i++) {
      const kick = step / (2 * r * r * r);
      vx -= kick * x; vy -= kick * y;
      x += step * vx; y += step * vy;
      r = Math.hypot(x, y);
      const next = step / (2 * r * r * r);
      vx -= next * x; vy -= next * y;
      if (r <= surface || r > 4.6) break;
      worst = Math.max(worst, Math.abs(((vx * vx + vy * vy) / 2 - 1 / r - e0) / e0));
    }
    assert.ok(worst < 1e-4, `v=${v} 的相对能量漂移 ${worst}`);
  }
});

test("飞出画面的束缚轨道仍是椭圆（wide），且离地球越近飞得越快（开普勒第二定律）", () => {
  const shot = fly([1.35, 0]);
  assert.equal(shot.kind, "wide");
  assert.ok(energy([1.35, 0]) < 0, "ε < 0：仍受引力束缚");
  const ellipse = fly([1.08, 0]);
  let near = Infinity, far = 0, vNear = 0, vFar = 0;
  ellipse.path.forEach((p, i) => {
    if (i < 2) return;
    const [px, py] = ellipse.path[i - 1];
    const r = Math.hypot(...p), speed = Math.hypot(p[0] - px, p[1] - py) / 0.004;
    if (r < near) { near = r; vNear = speed; }
    if (r > far) { far = r; vFar = speed; }
  });
  assert.ok(near < far && vNear > vFar, `近点 ${near.toFixed(3)} 处 ${vNear.toFixed(3)} > 远点 ${far.toFixed(3)} 处 ${vFar.toFixed(3)}`);
});

test("虚线箭头末端恰好是圆轨道速度，画到 1.5 倍则逃逸（大炮与手绘实验的刻线一致）", () => {
  assert.equal(velocity([[400, 196], [400 + penUnit, 196]])[0], 1);
  assert.equal(velocity([[308, 71], [510, 71]])[0], 1, "fall.js 的刻线在发射点右侧 202 = penUnit 处");
  assert.equal(fly(velocity([[400, 196], [400 + 1.5 * penUnit, 196]])).kind, "escape");
  assert.equal(fly(velocity([[400, 196], [400 + 0.5 * penUnit, 196]])).kind, "hit");
});

// ---------- 引导课读数与正确答案 ----------

test("引导课读数严格按 F ∝ m₁m₂/r²，且每页的正确选项就是算出来的那个", () => {
  for (const [step, indices] of [[1, [0, 1, 2]], [2, [0, 1]], [3, [0]]]) {
    for (const i of indices) {
      const { ratio, mass, force } = pairValues(step, i);
      assert.ok(Math.abs(force - mass / (ratio * ratio)) < 1e-12);
    }
  }
  assert.deepEqual([0, 1, 2].map((i) => pairValues(1, i).force), [1, 1 / 4, 1 / 9]);
  assert.deepEqual([0, 1].map((i) => pairValues(2, i).force), [1, 2]);
  assert.equal(pairValues(3, 0).force, 0.5);
  const g = guides.gravity;
  assert.equal(g.steps[1].choices[g.steps[1].correct], "九分之一");
  assert.equal(g.steps[2].choices[g.steps[2].correct], "不会，力一样大");
  assert.equal(g.steps[3].choices[g.steps[3].correct], "F/2");
  assert.deepEqual(g.steps.map((s) => s.correct), [undefined, 1, 1, 1]);
  // 结课题：两份质量都×2、距离×2 ⇒ (2×2)/(2²) = 1，引力不变。
  assert.equal((2 * 2) / (2 * 2), 1);
  assert.ok(g.answer.includes("引力不变") && g.answer.includes("4 倍"));
});

test("互动课·测力（gravity.js）按 1/r² 读数，4r 的答案是 1/16", () => {
  const src = read("gravity.js");
  assert.match(src, /const force=1\/\(r\*r\)/);
  assert.match(src, /4² = 16/);
  assert.equal(1 / (4 * 4), 1 / 16);
  assert.match(src, /距离从地心量起/);
});

// ---------- 化学：互动课 public/solubility.js ----------

// 最小桩：solubility.js 第 2 页的 init() 只用到 $()、classList.add、style、textContent、value。
function fakeDom() {
  const els = {};
  return { $: (id) => (els[id] ??= { classList: { add() {}, remove() {} }, style: {}, value: "", textContent: "" }), els };
}

test("密度思想实验的默认值是真实食用油密度，并按相对水的密度判定浮/悬/沉", () => {
  const { $, els } = fakeDom();
  const lesson = chemistry({ say: sayOf("zh"), state: { page: 1, ...blank() }, $, save() {}, render() {} });
  const initial = Number(lesson.html.match(/id="density"[^>]*value="(\d+)"/)[1]);
  // 食用油密度 ≈ 0.91–0.92 g/cm³（PubChem CID 5497163 三油酸甘油酯 0.915；Codex 0.910–0.920）。
  assert.ok(initial >= 91 && initial <= 92, `默认值 ${initial} 应落在食用油密度 0.91–0.92`);
  lesson.init();
  const run = (d) => { els.density.value = String(d); $("play").onclick(); return els.observation.textContent; };
  assert.equal(run(initial), "0.92 倍水的密度 · 浮在水面，仍然没有溶解。");
  assert.equal(run(100), "1.00 倍水的密度 · 悬浮在水中，仍然没有溶解。");
  assert.equal(run(130), "1.30 倍水的密度 · 沉到杯底，仍然没有溶解。");
  assert.equal(run(70), "0.70 倍水的密度 · 浮在水面，仍然没有溶解。");
  // 复位回到同一个真实默认值。
  $("reset").onclick();
  assert.equal(els.density.value, 92);
  assert.doesNotMatch(read("solubility.js"), /value=85|value="85"/);
});

test("食盐示意图里 Na⁺ 与 Cl⁻ 数量相等（1:1），桌面与窄屏都成立", () => {
  const render = () => chemistry({ say: sayOf("zh"), state: { page: 1, ...blank() }, $: fakeDom().$, save() {}, render() {} }).html;
  const count = (html, ion) => (html.match(new RegExp(ion, "g")) || []).length;
  const desktop = render();
  assert.equal(count(desktop, "Na⁺"), count(desktop, "Cl⁻"));
  assert.equal(count(desktop, "Na⁺"), 6);
  globalThis.matchMedia = () => ({ matches: true });
  try {
    const narrow = render();
    assert.equal(count(narrow, "Na⁺"), 3);
    assert.equal(count(narrow, "Cl⁻"), 3);
  } finally { delete globalThis.matchMedia; }
  // water.js（互动课第 1 页）用同一条标注规则：奇数列不加行偏移，否则 6 颗会变成 4:2。
  assert.match(read("water.js"), /const tag=j=>\(j\+\(cols%2\?0:Math\.floor\(j\/cols\)\)\)%2\?"Cl⁻":"Na⁺"/);
});

test("超出初中课标的化学内容（水合、相似相溶、氢键）在界面上标为拓展知识", () => {
  for (const [lang, tag] of [["zh", "拓展知识："], ["en", "Extension: "]]) {
    // chemistry() 以 state.page 取页：2 =「03 · 放大看水抓住了什么」，3 =「04 · 留下你的解释」。
    const page = (n) => chemistry({ say: sayOf(lang), state: { page: n, ...blank() }, $: fakeDom().$, save() {}, render() {} });
    assert.ok(page(2).explain.startsWith(tag), `第 3 页（水合）应带拓展标注 ${lang}`);
    assert.ok(page(3).explain.startsWith(tag), `第 4 页（氢键）应带拓展标注 ${lang}`);
    assert.ok(page(3).html.includes(tag), `第 4 页提示（相似相溶）应带拓展标注 ${lang}`);
  }
  const page3 = chemistry({ say: sayOf("zh"), state: { page: 2, ...blank() }, $: fakeDom().$, save() {}, render() {} });
  assert.ok(page3.html.includes("1903"), "阿伦尼乌斯获 1903 年诺贝尔化学奖（NobelPrize.org）");
  assert.ok(page3.html.includes("氧端 δ− 朝内") && page3.html.includes("氢端 δ+ 朝内"), "氧端朝 Na⁺、氢端朝 Cl⁻");
  // 水分子的键角取真实的平衡键角，不是随手画的角：NIST CCCBDB 给出 104.4776°（Hoy & Bunker 1979，2026-12-23 核对）
  const m = /M([\d.]+) (-[\d.]+) L0 0 ([\d.]+) ([\d.]+)/.exec(page3.html);
  assert.ok(m, "水合示意图里找得到 O–H 键的路径");
  const angle = 2 * Math.atan2(Number(m[4]), Number(m[1])) * 180 / Math.PI;
  assert.ok(Math.abs(angle - 104.4776) < 0.5, `键角 ${angle.toFixed(2)}° 应接近 104.48°`);
});

// ---------- vault：物理与化学节点 ----------

const scope = /^(?:phy\.|chem\.|mis\.phy\.|mis\.chem\.)/;
const nodes = () => [...loadVault(process.env.DYNA_VAULT_DIR || DEFAULT_VAULT_DIR).byId.values()].filter((n) => scope.test(n.id));
const EXTERNAL = /人教版|IUPAC|PubChem|NIST|LibreTexts/;

test("“水分子极性与离子朝向”被标为初中课标之外的教学拓展，来源指向真正讲它的教材", () => {
  const node = nodes().find((n) => n.id === "chem.ions.water_orientation");
  assert.equal(node.stage, "初中拓展");
  assert.ok(node.body.includes("教学拓展"), "正文应说明这是超出初中范围的解释");
  assert.ok(node.sources.some((s) => s.includes("选择性必修2")), "分子极性、氢键在高中选择性必修2");
  // 九下第九单元不讲水分子极性，引用它时必须写明只涉及“盐以离子形式分散”。
  const junior = node.sources.find((s) => s.includes("九年级下册"));
  assert.ok(junior && junior.includes("不在初中课标内"));
});

test("物理与化学 15 个节点都至少引用一条外部权威来源（教材 / IUPAC / PubChem / NIST）", () => {
  const all = nodes();
  assert.equal(all.length, 15);
  for (const n of all) assert.ok(n.sources.some((s) => EXTERNAL.test(s)), `${n.id} 缺外部来源：${JSON.stringify(n.sources)}`);
});

test("vault 里的关键读数没有被改错", () => {
  const byId = new Map(nodes().map((n) => [n.id, n]));
  const distance = byId.get("phy.grav.distance_inverse_square");
  for (const text of ["F/4", "F/9"]) assert.ok(distance.body.includes(text) && distance.summary.includes("1/n²"));
  const joint = byId.get("phy.grav.joint_change");
  assert.ok(joint.body.includes("×1/2") && joint.body.includes("合起来 ×1，引力不变"));
  const pair = byId.get("phy.grav.interaction_pair");
  assert.ok(pair.body.includes("两个箭头等长") && pair.body.includes("即使一颗星质量更大"));
  const accel = byId.get("phy.grav.mass_acceleration");
  assert.ok(accel.body.includes("a = F/m"));
  for (const id of ["chem.solubility.dissolution", "chem.solubility.emulsification", "chem.solubility.dispersion_vs_dissolution"]) {
    assert.equal(byId.get(id).stage, "初中", `${id} 属于初中课标（人教版九下第九单元）`);
  }
  assert.ok(byId.get("chem.solubility.dissolution").summary.includes("均一、稳定"));
});

// ---------- guide-map 与引导课一致性 ----------

test("guide-map 的选项与引导课逐页一致，正确选项从不映射到误解", () => {
  const map = JSON.parse(fs.readFileSync(new URL("../vault/_meta/guide-map.json", import.meta.url), "utf8"));
  for (const key of ["gravity", "chemistry"]) {
    const guide = guides[key], gm = map.guides[key];
    assert.equal(gm.steps.length, guide.steps.length);
    guide.steps.forEach((step, i) => {
      const sm = gm.steps.find((s) => s.index === i);
      assert.deepEqual(Object.keys(sm.choices).sort(), [...step.choices].sort(), `${key} 第 ${i} 步选项不一致`);
      assert.equal(sm.kind, i === 0 ? "exposure" : "performance");
      if (step.correct === undefined) return;
      assert.equal(sm.choices[step.choices[step.correct]].misconceptionId, undefined);
      // 误解只挂在错误选项上，且指向对应的误解节点。
      for (const [choice, meta] of Object.entries(sm.choices)) {
        if (meta.misconceptionId) assert.notEqual(step.choices.indexOf(choice), step.correct, `${key} 第 ${i} 步正确选项不应映射误解`);
      }
    });
    assert.equal(gm.steps[1].choices[guide.steps[1].choices[0]].misconceptionId, key === "gravity" ? "mis.phy.distance_linear" : "mis.chem.stirred_oil_dissolved");
  }
  const chem = map.guides.chemistry.reflection.suggestion.text.replace(/^参考[:：]\s*/, "");
  assert.equal(chem, guides.chemistry.answer);
  assert.ok(map.guides.gravity.reflection.suggestion.text.includes("引力不变") && map.guides.gravity.reflection.suggestion.text.includes("4/4 = 1"));
  for (const key of ["gravity", "chemistry"]) assert.ok(courseFor(key, "en").steps.every((s) => s.reply.length === s.choices.length));
});

// ---------- 审计分册里用到的常数与对算 ----------

test("审计用常数可复算：月地检验与地表圆轨道/逃逸速度", () => {
  const G = 6.67430e-11;                       // NIST CODATA 2018（2022 未变）
  const g0 = 9.80665;                         // BIPM：1901 年第 3 届 CGPM 定义的标准重力
  const R = 6371.0e3, rMoon = 0.3844e9;       // NASA NSSDC：地球体积平均半径、月球半长轴
  const T = 27.3217 * 86400;                  // NASA NSSDC：月球恒星周期
  const M = 5.9722e24;                        // NASA NSSDC：地球质量
  assert.ok(Math.abs(rMoon / R - 60.3) < 0.1, "月地距离约为 60 个地球半径");
  const predicted = g0 / (rMoon / R) ** 2, measured = (4 * Math.PI ** 2 * rMoon) / (T * T);
  assert.ok(Math.abs(predicted / measured - 1) < 0.015, `平方反比外推 ${predicted} 与向心加速度 ${measured} 应在 1.5% 内一致`);
  assert.ok(Math.abs((9.8 / 3600) / measured - 1) < 0.01, "教材口径 9.8/3600 ≈ 0.0027 m/s²");
  const vC = Math.sqrt((G * M) / R);
  assert.ok(Math.abs(Math.sqrt(2 * vC * vC) / vC - Math.SQRT2) < 1e-12);
  assert.ok(vC > 7.9e3 && vC < 8.0e3, `地表圆轨道速度约 7.9 km/s（算得 ${vC.toFixed(0)}）`);
});

// ---------- 主控补记：审计越界项的裁定（见 docs/内容审计.md「主控裁定」） ----------

test("末页自测考本课主线（分层、乳化≠溶解）加一道标明拓展的观察题；每题两个选项、正确项唯一、可判分", () => {
  const render = (lang, answers) => chemistry({ say: sayOf(lang), state: { page: 4, ...blank(), answers }, $: fakeDom().$, save() {}, render() {} }).html;
  const quizzes = (lang) => render(lang, []).split('<div class="quiz">').slice(1);
  const options = (block) => [...block.matchAll(/data-a="(\d)"[^>]*>([^<]*)<\/button>/g)].map((m) => m[2]);
  // 原先三题全考初中课标之外的概念（氢键、非极性溶剂、离子稳定），第三题的汽油还没有权威数据。
  for (const [lang, layering, emulsifying, extension, gasoline] of [
    ["zh", "分成两层", "乳化", "（拓展）", "汽油"],
    ["en", "two layers", "emulsifying", "(Extension)", "gasoline"],
  ]) {
    const qs = quizzes(lang);
    assert.equal(qs.length, 3, "三道题");
    assert.deepEqual(qs.map((q) => options(q).length), [2, 2, 2], "每题两个选项");
    assert.ok(qs[0].includes(layering), `第一题考「分层由密度决定」${lang}`);
    assert.ok(qs[1].includes(emulsifying), `第二题考「乳化不是溶解」${lang}`);
    assert.ok(qs[2].includes(extension), `第三题标明拓展 ${lang}`);
    assert.ok(!qs.join("").includes(gasoline), "找不到权威数据的汽油题已移除");
  }
  // 正确答案下标 [0, 1, 1]：全选对出现三个 ✓ 且计 3 / 3，全选错出现三个 ×
  const right = render("zh", [0, 1, 1]), wrong = render("zh", [1, 0, 0]);
  assert.equal((right.match(/✓ /g) || []).length, 3);
  assert.ok(right.includes("3 / 3"));
  assert.equal((wrong.match(/× /g) || []).length, 3);
  assert.ok(wrong.includes("0 / 3"));
  // 结果行说清三件事的区别（原先「看吸引作用，不比谁更强」含义不明）
  assert.ok(render("zh", []).includes("溶解、分层、乳化是三件不同的事"));
  assert.ok(render("en", []).includes("three different things"));
});
