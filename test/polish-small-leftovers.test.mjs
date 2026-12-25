// 打磨轮 · 三个小尾巴：
//   front2-04  自由实验室的演示回放在英文界面下是中文——回放分支要能拿到页面语言，studio.mjs 的 demoScene 按语言出两套（代码与画面设定不变）；
//   front2-13  自由探索预置场景的读数用「像素」作单位——改成「影长 / 树高」的比值，中英两份都改；
//   front2-11  化学互动课在墨水屏下仍有动画——body.eink 与系统「减少动态效果」下直接呈现终态，不做动画。
// 真起服务的用例：临时数据目录 + vault 副本 + 随机端口 + --mock，不碰 5178 与真实的 data/、vault/。
// water.js 是浏览器模块：这里用一个只够用的小假 DOM 驱动它（指针事件直接调 onpointerdown / onpointerup）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { demoScene } from "../studio.mjs";
import { demoDiscovery } from "../lib/mock.mjs";
import { mix, orient } from "../public/water.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const zh = (a) => a;

// ======================================================================
// front2-04 · 自由实验室演示回放按语言出两套
// ======================================================================
const STUDIO_CODE_ZH = `
s.x ??= 240;
if(e.type==="move"||e.type==="down")s.x=Math.max(40,Math.min(960,e.x));
const y=75+(s.x-500)**2/1900;
const end=500+120*(500-s.x)/(340-y);
ctx.line(50,460,950,460);
ctx.line(500,460,500,380,5);
ctx.poly([[500,340],[464,405],[536,405],[500,340]]);
ctx.circle(s.x,y,24);
ctx.line(s.x,y,end,460,2,true);
ctx.line(500,460,end,460,9);
ctx.text("树影",end,510,28,"center");
ctx.text("拖动太阳",s.x,y+60,26,"center");
`;

test("front2-04 · demoScene：中文版逐字节不变；英文版只有标题、说明和画面上两处标注不同，代码与画面设定相同", () => {
  const cn = demoScene({}), cn2 = demoScene({ language: "Chinese", phase: "create", request: "画影子" });
  assert.deepEqual(cn, { action: "build", paper: true, title: "影子的长度 · 离线演示", caption: "按住太阳左右拖动，看看树影会落在哪里。", code: STUDIO_CODE_ZH });
  assert.deepEqual(cn2, cn, "带 language:Chinese 的请求与不带 language 的结果相同");
  const en = demoScene({ language: "English" });
  assert.equal(en.action, "build");
  assert.equal(en.paper, true);
  assert.equal(en.title, "Shadow length · offline demo");
  assert.equal(en.caption, "Drag the sun left or right and see where the tree's shadow falls.");
  assert.equal(en.code, STUDIO_CODE_ZH.replace('ctx.text("树影",', 'ctx.text("Shadow",').replace('ctx.text("拖动太阳",', 'ctx.text("Drag the sun",'), "英文版的程序只换了画面上的两处标注");
  for (const field of ["title", "caption", "code"]) assert.doesNotMatch(en[field], /[\u4e00-\u9fff]/, `英文版的 ${field} 里没有中文`);
  // 复查相位沿用学习者手上那一版的标题与说明，不另出语言
  const scene = { title: "原来的标题", caption: "原来的说明", code: "ctx.dot(1,1);" };
  assert.deepEqual(demoScene({ phase: "review", scene, language: "English" }), { action: "keep", title: "原来的标题", caption: "原来的说明" });
});

test("front2-04 · 演示模式下 POST /api/ai/studio：英文界面拿到英文的回放，中文界面照旧", async () => {
  const dataDir = tmp("dynabook-left-data-"), vaultDir = tmp("dynabook-left-vault-");
  try {
    for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
    const port = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
    const base = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { out += d; });
    try {
      for (let i = 0; i < 75 && !out.includes("已启动"); i++) await wait(200);
      assert.ok(out.includes("已启动"), "服务就绪：" + out.slice(0, 200));
      const ask = async (body) => (await fetch(base + "/api/ai/studio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) })).json();
      const en = await ask({ phase: "create", request: "shadows", language: "English" });
      assert.equal(en.action, "build");
      assert.equal(en.title, "Shadow length · offline demo");
      assert.equal(en.caption, "Drag the sun left or right and see where the tree's shadow falls.");
      assert.match(en.code, /ctx\.text\("Shadow",end,510,28,"center"\)/);
      assert.doesNotMatch(JSON.stringify(en), /[\u4e00-\u9fff]/, "英文界面拿到的回放里没有中文");
      const cn = await ask({ phase: "create", request: "影子", language: "Chinese" });
      assert.equal(cn.title, "影子的长度 · 离线演示");
      assert.equal(cn.caption, "按住太阳左右拖动，看看树影会落在哪里。");
    } finally {
      child.kill(); await wait(200);
      try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    }
  } finally {
    for (const d of [dataDir, vaultDir]) fs.rmSync(d, { recursive: true, force: true });
  }
});

// ======================================================================
// front2-13 · 自由探索预置场景的读数用比值，不用「像素」
// ======================================================================
// 把场景程序跑一遍，取出它写下的读数（程序里的自由变量是 s / e / ctx）
const reading = (lang, x) => {
  const scene = demoDiscovery({ engine: "discovery", language: lang, opening: "影子", motivation: "", depth: "", history: [], request: "影子", phase: "create" });
  const s = {}, ctx = { line() {}, poly() {}, circle() {}, text() {} };
  new Function("s", "e", "ctx", scene.code)(s, { type: "down", x }, ctx);
  return s.observation;
};

test("front2-13 · 预置场景的读数是「影长 / 树高」的比值，保留一位小数；中英两份都不再出现像素", () => {
  // 相似三角形：太阳在 (240,136)、树顶 (500,340)、地面 y=460 → 影长 / 树高 = 260 / 204 ≈ 1.27 → 1.3。
  // 方向：影子背向太阳——太阳在树左边（x=240）时影子朝右，在右边（x=760）时朝左
  assert.equal(reading("Chinese", 240), "树影朝右，约为树高的 1.3 倍");
  assert.equal(reading("Chinese", 760), "树影朝左，约为树高的 1.3 倍");
  assert.equal(reading("Chinese", 500), "树影朝正下方，约为树高的 0.0 倍");
  assert.equal(reading("English", 240), "The shadow points right. Length: about 1.3 times the tree height.");
  assert.equal(reading("English", 760), "The shadow points left. Length: about 1.3 times the tree height.");
  assert.equal(reading("English", 500), "The shadow points straight down. Length: about 0.0 times the tree height.");
  for (const lang of ["Chinese", "English"]) {
    for (const phase of ["create", "synthesis", "audit"]) {
      const out = JSON.stringify(demoDiscovery({ engine: "discovery", language: lang, phase, request: "影子", opening: "影子", history: [] }));
      assert.doesNotMatch(out, /像素|px\b|pixel/i, `${lang} · ${phase}：说明文字与读数里没有像素单位`);
    }
  }
  // 两端的读数也只随太阳位置变化，和屏幕大小无关（太阳在最左端 x=80：影长 / 树高 = 420 / 162 ≈ 2.59）
  assert.equal(reading("Chinese", 80), "树影朝右，约为树高的 2.6 倍");
});

// ======================================================================
// front2-11 · 化学互动课：墨水屏与「减少动态效果」下不做动画
// ======================================================================
// 只够用的小假 DOM：记下每次 animate() 调用；insertAdjacentHTML 只认 class="slick" / "drop" / "dissolve" 三种元素
function labDom() {
  const animated = [];
  const point = () => ({ x: 0, y: 0, matrixTransform() { return { x: this.x, y: this.y }; } });
  // 元素都带上手势要用的 svg 接口（createSVGPoint / getScreenCTM / setPointerCapture / classList），非 svg 元素用不到也无妨
  const mk = (className = "") => ({
    className, style: {}, textContent: "", children: [], animations: [],
    classList: { add() {}, remove() {} }, setPointerCapture() {}, createSVGPoint: point, getScreenCTM: () => ({ inverse: () => null }),
    setAttribute() {}, replaceChildren() { this.children = []; },
    getAnimations() { return this.animations; },
    animate(keyframes, options) { const a = { keyframes, options, cancel() {} }; this.animations.push(a); animated.push(a); return a; },
    querySelector(sel) { return this.children.find((c) => c.className === sel.replace(/^\./, "")) || null; },
    querySelectorAll(sel) { return this.children.filter((c) => c.className === sel.replace(/^\./, "")); },
    insertAdjacentHTML(_, html) {
      for (const cls of ["slick", "drop", "dissolve"]) {
        const n = (html.match(new RegExp(`class="${cls}"`, "g")) || []).length;
        for (let i = 0; i < n; i++) this.children.push(mk(cls));
      }
    },
  });
  const els = {};
  const $ = (id) => (els[id] ??= mk());
  return { $, els, animated };
}
const drag = (svg, from, to) => {
  const at = (x, y) => ({ pointerId: 7, pointerType: "pen", button: 0, clientX: x, clientY: y, preventDefault() {} });
  svg.onpointerdown(at(from[0], from[1]));
  if (to) svg.onpointerup({ ...at(to[0], to[1]), type: "pointerup" });
};
const withMedia = async (reduce, run) => {
  const saved = globalThis.matchMedia;
  globalThis.matchMedia = (q) => ({ matches: q.includes("prefers-reduced-motion") ? reduce : false });
  try { return await run(); } finally { if (saved === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = saved; }
};

test("front2-11 · 搅油：平时有动画；墨水屏与「减少动态效果」下不做动画，直接呈现终态并更新说明", async () => {
  const stirOil = async ({ eink, reduce }) => withMedia(reduce, () => {
    const { $, animated } = labDom();
    mix({ $, say: zh, eink });
    drag($("bench"), [599, 55], [201, 250]);   // 把油拖进左杯
    const afterDrop = animated.length;
    drag($("bench"), [201, 300], [201, 300]);  // 在左杯里搅一下
    return { animated, afterDrop, note: $("benchNote").textContent, slick: $("liquid201").querySelector(".slick"), drops: $("liquid201").querySelectorAll(".drop") };
  });
  const normal = await stirOil({ eink: false, reduce: false });
  assert.ok(normal.drops.length > 0 && normal.slick, "油已经放进杯里");
  const stirAnimations = normal.animated.slice(normal.afterDrop);
  assert.equal(stirAnimations.length, 1 + normal.drops.length, "平时：油膜和每一颗小滴各有一段动画");
  assert.ok(stirAnimations.every((a) => a.options.duration === 2400), "平时是 2.4 秒的动画");
  assert.equal(normal.note, "油暂时散成小滴，静置又聚到上层。分散成滴不等于溶解。");
  for (const mode of [{ eink: true, reduce: false }, { eink: false, reduce: true }]) {
    const still = await stirOil(mode);
    assert.equal(still.animated.slice(still.afterDrop).length, 0, `不做动画（eink=${mode.eink}，减少动态效果=${mode.reduce}）`);
    assert.equal(still.note, "油暂时散成小滴，静置又聚到上层。分散成滴不等于溶解。", "说明文字照常更新");
  }
});

test("front2-11 · 搅盐：平时离子抖一下；墨水屏下不做动画，说明照常更新", async () => {
  const stirSalt = async ({ eink }) => {
    const { $, animated } = labDom();
    mix({ $, say: zh, eink });
    drag($("bench"), [201, 55], [599, 250]);   // 把盐拖进右杯
    const afterDrop = animated.length;
    drag($("bench"), [599, 300], [599, 300]);  // 在右杯里搅一下
    return { animated, afterDrop, note: $("benchNote").textContent };
  };
  const normal = await stirSalt({ eink: false });
  assert.ok(normal.animated.slice(normal.afterDrop).length > 0, "平时有动画");
  const still = await stirSalt({ eink: true });
  assert.equal(still.animated.slice(still.afterDrop).length, 0, "墨水屏下不做动画");
  assert.equal(still.note, "搅过之后，离子依然分散在水中。");
});

test("front2-11 · 水分子转向：松笔后的回弹平时有过渡，墨水屏下直接到位；源码里不再有「墨水屏只缩短动画」的写法", async () => {
  const turn = async ({ eink }) => {
    const { $ } = labDom();
    const saved = globalThis.setTimeout, calls = [];
    globalThis.setTimeout = (fn, ms, ...rest) => { calls.push(ms); fn(); return 1; };   // 定时器立即执行，不用真等
    try {
      orient({ $, say: zh, eink });
      drag($("molecules"), [323, 165], [323, 165]);
    } finally { globalThis.setTimeout = saved; }
    assert.deepEqual(calls, [550], "仍是停一下再回弹，节奏不变");
    return { ring: $("ring175"), note: $("orientation").textContent };
  };
  const normal = await turn({ eink: false });
  assert.equal(normal.ring.style.transition, "transform .5s");
  assert.equal(normal.ring.style.transform, "rotate(0deg)");
  assert.equal(normal.note, "氧端靠近 Na⁺，异号相吸。");
  const still = await turn({ eink: true });
  assert.equal(still.ring.style.transition, "none", "墨水屏下不做过渡，直接到位");
  assert.equal(still.ring.style.transform, "rotate(0deg)");
  assert.equal(still.note, "氧端靠近 Na⁺，异号相吸。", "说明照常更新");
  const src = fs.readFileSync(path.join(ROOT, "public", "water.js"), "utf8");
  assert.doesNotMatch(src, /eink\?\d+:\d+/, "没有「墨水屏下只是把动画缩短」的写法");
  assert.match(src, /prefers-reduced-motion/);
});
