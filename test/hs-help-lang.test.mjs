// HS 语言同步（帮助页）：帮助页有自己的一套文案机制，判定语言的优先级要与地图、书架一致——
// 网址 ?lang > 本设备选过的语言（本地存储）> 服务端配置；在本页切换语言后刷新不能变回去。
// help.js 顶层直接操作页面，测试里不导入它，改为对源码做断言（只增不改）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELP = fs.readFileSync(path.join(ROOT, "public", "help.js"), "utf8");
const P0 = fs.readFileSync(path.join(ROOT, "public", "i18n-p0.js"), "utf8");
const BLOCK = HELP.slice(HELP.indexOf("let lang = \"zh\", langChosen"), HELP.indexOf("function applyLang()"));
const TOGGLE = HELP.slice(HELP.indexOf("$(\"btnLang\").addEventListener"), HELP.indexOf("// 墨水屏参数"));

test("帮助页判定语言：网址 ?lang 优先于本设备存过的语言，两种语言都认", () => {
  assert.match(BLOCK, /const fromUrl = new URLSearchParams\(location\.search\)\.get\("lang"\);/, "先读网址参数");
  assert.match(BLOCK, /const chosen = fromUrl === "en" \|\| fromUrl === "zh" \? fromUrl : stored === "en" \|\| stored === "zh" \? stored : null;/, "网址 > 本设备");
  assert.doesNotMatch(BLOCK, /get\("lang"\) === "en"\s*\)/, "不再只认网址里的 en");
  assert.ok(BLOCK.indexOf("fromUrl") < BLOCK.indexOf("stored"), "网址参数的判断在本设备存储之前");
});

test("帮助页切换语言：写入本设备，并摘掉网址里的 ?lang（保留其余参数与锚点）", () => {
  assert.match(TOGGLE, /localStorage\.setItem\("dyna\.lang", lang\)/, "写入本设备");
  assert.match(TOGGLE, /u\.searchParams\.has\("lang"\)[^\n]*u\.searchParams\.delete\("lang"\); history\.replaceState\(null, "", u\.pathname \+ u\.search \+ u\.hash\);/, "摘掉 ?lang，保留其余部分");
  assert.match(TOGGLE, /applyLang\(\);/, "立即重渲染");
});

test("三处语言切换写入的是同一个本设备键，地图页同样会摘掉网址参数", () => {
  for (const [name, src] of [["地图等页面", P0], ["帮助页", HELP]]) {
    assert.match(src, /setItem\("dyna\.lang", /, name + "：写入 dyna.lang");
    assert.match(src, /searchParams\.delete\("lang"\)/, name + "：摘掉网址里的 ?lang");
  }
});
