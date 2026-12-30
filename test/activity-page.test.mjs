// M5 · 互动卡渲染页（Module 3 学生可见层）：静态结构、红线、八模板覆盖与离线回落。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { library, templatesFor, ACTIVITY_META } from "../public/interact-library.js";
import { DIS_TEMPLATES, DIS_PRESETS } from "../public/interact-schema.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, "public", f), "utf8");
const COLOR = /#[0-9a-fA-F]{8}(?![0-9a-fA-F])|#[0-9a-fA-F]{6}(?![0-9a-fA-F])|#[0-9a-fA-F]{3,4}(?![0-9a-fA-F])|rgba?\(|hsla?\(/;
const KINDS = ["sim", "cards", "annotate", "timeline", "table", "curve"];

test("M5 互动卡页：一张纸 + 一个 dock + 模板条；零依赖、无颜色字面值、不写证据", () => {
  const html = read("activity.html"), js = read("activity.js"), css = read("activity.css"), sw = read("sw.js");
  for (const id of ['id="actPaper"', 'id="actDock"', 'id="actTemplates"', 'id="actDone"', 'id="actLabel"', 'id="actHint"', 'id="actAgain"', 'id="actFlip"', 'id="actNote"']) {
    assert.ok(html.includes(id), "activity.html 缺 " + id);
  }
  assert.ok(html.includes('src="activity.js"') && html.includes('href="activity.css"') && html.includes('data-page="immersive-activity"'), "页面骨架");
  assert.doesNotMatch(css, COLOR, "activity.css 不得写颜色字面值");
  assert.doesNotMatch(js, COLOR, "activity.js 不得写颜色字面值");
  assert.match(css, /@import url\("tokens\.css"\)/, "样式只从 tokens 取色");
  assert.ok(js.includes("from './interact-library.js'") && js.includes("from './interact-schema.js'"), "渲染页读声明式库与校验器");
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML/, "学生与生成内容一律 textContent / canvas");
  assert.doesNotMatch(js, /\/api\/evidence|classroom_self|selfRating|mastery/, "不写证据账本、不碰掌握度");
  for (const k of KINDS) assert.ok(js.includes(k), "渲染器覆盖揭示类型 " + k);
  for (const f of ["activity.html", "activity.css", "activity.js", "interact-schema.js", "interact-library.js"]) assert.ok(sw.includes('"' + f + '"'), "预缓存缺 " + f);
});

test("M5 八模板 × 中英：揭示类型都在渲染器里，静态降级可画，标签齐备", () => {
  assert.equal(templatesFor("zh").length, 8);
  assert.equal(templatesFor("en").length, 8);
  assert.deepEqual(templatesFor("zh").map((a) => a.template).sort(), [...DIS_TEMPLATES].sort());
  for (const a of library) {
    assert.ok(KINDS.includes(a.reveal.kind), `${a.template} ${a.language} 揭示类型 ${a.reveal.kind} 不在渲染器里`);
    assert.ok(ACTIVITY_META[a.template]?.[a.language], `${a.template} 缺 ${a.language} 标签`);
    const s = a.fallback.static;
    assert.ok((s.artRef && DIS_PRESETS.has(s.artRef)) || (Array.isArray(s.art) && s.art.length > 0), `${a.template} ${a.language} 静态降级`);
    if (a.reveal.kind === "sim") assert.equal(a.reveal.params.kernel, "orbit", "sim 只用轨道内核");
  }
  // 内置库用到 sim / cards / annotate / timeline / table 五类；curve 留给 L3 生成（渲染器同样支持，见上一条）。
  const kinds = new Set(library.map((a) => a.reveal.kind));
  for (const k of ["sim", "cards", "annotate", "timeline", "table"]) assert.ok(kinds.has(k), "八模板合起来应覆盖 " + k);
});
