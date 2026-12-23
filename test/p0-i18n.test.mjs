// P0 页面 i18n 自检（纯 node，不依赖 DOM）：字典 key 对齐、英文无中文残留、t() 回退行为、静态 key 是否存在。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STR, t, getLang, setLang, translateWith, normLang } from "../public/i18n-p0.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, "..", "public");
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
// 语言切换按钮在英文界面下必须显示“中文”，所以它是唯一允许出现汉字的英文条目。
const EN_ALLOW_CJK = new Set(["lang.switch"]);

test("zh/en 字典 key 一一对应，且值非空", () => {
  const zh = Object.keys(STR.zh).sort();
  const en = Object.keys(STR.en).sort();
  assert.deepEqual(zh, en);
  assert.ok(zh.length > 200, "字典应有完整的界面条目");
  for (const lang of ["zh", "en"]) {
    for (const [k, v] of Object.entries(STR[lang])) {
      assert.ok(typeof v === "string" || typeof v === "function", `${lang}.${k} 类型不合法`);
      if (typeof v === "string") assert.ok(v.trim().length > 0, `${lang}.${k} 为空`);
    }
  }
});

test("英文条目不含中文（lang.switch 除外）", () => {
  const bad = [];
  for (const [k, v] of Object.entries(STR.en)) {
    if (EN_ALLOW_CJK.has(k)) continue;
    let s;
    if (typeof v === "function") {
      s = [v("", "", "", ""), v(1, 2, 3, 4), v("2026-12-22", 3, 17, 2)].join(" | ");
    } else {
      s = v;
    }
    if (CJK.test(s)) bad.push(`${k}: ${s}`);
  }
  assert.deepEqual(bad, [], "英文词典不应包含中文字符");
});

test("translateWith / t 的回退行为", () => {
  // 1) 语言缺失时回退到 zh
  const fake = { zh: { hello: "你好", count: (n) => `${n} 个` }, en: {} };
  assert.equal(translateWith(fake, "en", "hello"), "你好");
  assert.equal(translateWith(fake, "en", "count", 3), "3 个");
  // 2) 两种语言都没有时回退 key 本身
  assert.equal(translateWith(fake, "en", "missing.key"), "missing.key");
  assert.equal(translateWith(fake, "zh", "missing.key"), "missing.key");
  // 3) 语言归一化：未知语言视为 zh
  assert.equal(normLang("fr"), "zh");
  assert.equal(normLang("en"), "en");
  assert.equal(translateWith(STR, "en", "subject.physics"), "Physics");
  assert.equal(translateWith(STR, "zh", "subject.physics"), "物理");
});

test("t() 跟随当前语言；setLang 可切换", () => {
  setLang("zh");
  assert.equal(getLang(), "zh");
  assert.equal(t("state.secure"), "基本掌握");
  setLang("en");
  assert.equal(getLang(), "en");
  assert.equal(t("state.secure"), "Basically secure");
  // 带参数条目
  assert.equal(t("tl.dayCount", 1), "1 event");
  assert.equal(t("tl.dayCount", 3), "3 events");
  setLang("zh");
  assert.equal(t("tl.dayCount", 3), "3 条事件");
  // 未知 key 原样返回，不抛错
  assert.equal(t("no.such.key"), "no.such.key");
});

test("参数化条目在中英文下都能正常格式化", () => {
  setLang("zh");
  assert.match(t("map.imported", 3, 1), /3/);
  assert.match(t("report.meta", "rep_x", "12-22 10:00"), /rep_x/);
  setLang("en");
  assert.match(t("map.imported", 1, 0), /Imported 1 task/);
  assert.match(t("tl.pointTip", "2026-12-22", 8, 17, 4), /2026-12-22/);
  setLang("zh");
});

test("脚本里静态引用的 t(\"key\") 都在字典中", () => {
  const files = ["map.js", "teacher.js", "report.js", "p0-ui.js", "graph-view.js", "timeline-view.js"];
  const used = new Set();
  for (const f of files) {
    const src = fs.readFileSync(path.join(PUBLIC, f), "utf8");
    // 只校验静态字符串字面量 key（动态拼接的 `state.${st}` 之类由运行期兜底）
    for (const m of src.matchAll(/\bt\(\s*"([^"]+)"/g)) used.add(m[1]);
    // t(independenceKey(...)) / t(ternary) 里出现的字符串常量 key 也纳入检查
    for (const m of src.matchAll(/"((?:state|independence|outcome|source|task|subject|type)\.[a-z_.]+)"/g)) used.add(m[1]);
  }
  const exists = (k) => (k in STR.zh && k in STR.en) || Object.keys(STR.zh).some((x) => x.startsWith(k + "."));
  const missing = [...used].filter((k) => !exists(k));
  assert.deepEqual(missing, [], "存在未收录到字典的界面 key");
  assert.ok(used.size > 100, "应扫描到足够多的 key");
});
