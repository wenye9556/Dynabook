// HS 提交复习后让刚记下的证据进入视野：电脑 / 平板布局里「最近证据」常在屏幕外，提交后自动滚到眼前。
// 手机单列不滚；已可见不动；墨水屏与「减少动态效果」下不做平滑滚动（红线 7）。
// map.js 顶层直接操作页面，测试里不导入它，改为对源码做断言（只增不改）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAP = fs.readFileSync(path.join(ROOT, "public", "map.js"), "utf8");
const SUBMIT_AT = MAP.indexOf("async function submitReview(");
const REVEAL = MAP.slice(MAP.indexOf("function revealRecentEvidence("), SUBMIT_AT);
const SUBMIT = MAP.slice(SUBMIT_AT, MAP.indexOf("// ---------------- 学情诊断"));

test("提交成功且列表刷新之后才滚动；提交失败不滚", () => {
  assert.ok(REVEAL.startsWith("function revealRecentEvidence("), "函数存在");
  assert.match(SUBMIT, /await loadGraph\(\{ silent: true \}\);\s*revealRecentEvidence\(\);/, "刷新之后");
  const failed = SUBMIT.slice(SUBMIT.indexOf("} catch (e) {"));
  assert.ok(!failed.includes("revealRecentEvidence"), "失败分支不滚");
  assert.equal((MAP.match(/revealRecentEvidence\(\);/g) || []).length, 1, "只在提交成功这一处调用");
});

test("手机单列布局不滚；已经看得见就不动", () => {
  assert.match(REVEAL, /if \(window\.innerWidth <= 768\) return;/, "不超过 768 宽不滚");
  assert.match(REVEAL, /const box = first\.getBoundingClientRect\(\);\s*if \(box\.top >= 0 && box\.bottom <= window\.innerHeight\) return;/, "已可见不动");
});

test("墨水屏与「减少动态效果」下直接跳到位；滚动目标是列表第一条（最新一条证据）", () => {
  assert.match(REVEAL, /\$\("recentEvidence"\)\.querySelector\("li"\)/, "列表第一条");
  assert.match(REVEAL, /block: "center", behavior: prefersMotion\(\) \? "smooth" : "auto"/, "沿用 prefersMotion（含墨水屏与减少动态效果）");
  assert.match(MAP, /function prefersMotion\(\) \{\s*return !eink\.on && !window\.matchMedia\?\.\("\(prefers-reduced-motion: reduce\)"\)\?\.matches;/, "prefersMotion 的含义没变");
});
