// M2 一张纸：主笔记本整页可见、轮次条带任务句、自由纸「写好了」显式结束这一拍、空白页占位。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STR } from "../public/i18n.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const html = read("public/index.html");
const app = read("public/app.js");
const css = read("public/style.css");

test("M2 主笔记本：轮次条里有任务句与「写好了」，自动回应默认关闭（由学生结束这一拍）", () => {
  assert.match(html, /id="turnBar"[\s\S]*?id="turnPhase"[\s\S]*?id="turnTask"[\s\S]*?id="btnDone"/, "轮次条结构：阶段 + 任务 + 写好了");
  const auto = /<input[^>]*id="autoReply"[^>]*>/.exec(html)?.[0] || "";
  assert.ok(auto, "自动回应开关还在（可手动打开）");
  assert.doesNotMatch(auto, /\bchecked\b/, "默认不自动回应：学生点「写好了」或「问笔记本」才进入下一回合");
  assert.match(app, /if \(btnDone\) btnDone\.onclick = \(\) => \{[\s\S]*?aiTurn\("ask"\);/, "「写好了」走现有的问笔记本回合，不新增协议");
  assert.match(app, /btnDone\.disabled = !show \|\| busy \|\| !hasNewUserInk\(\);/, "没写就灰着（不写不动）");
  assert.match(app, /const show = !paperSession && !roaming\(\);/, "共笔课 / 漫游不显示这个按钮，各走各的推进");
});

test("M2 一张纸：电脑也按宽高同时约束，整页纸都在屏幕内", () => {
  assert.match(app, /const fitH = \(stage\.clientHeight - 32\) \/ H;/, "不再给 desktop 开 Infinity 口子");
  assert.doesNotMatch(app, /paperSession \|\| device !== "desktop" \? \(stage\.clientHeight - 32\) \/ H : Infinity/, "旧的桌面不限高写法已移除");
  assert.match(app, /function drawWriteHint\(c\) \{[\s\S]*?page\(\)\.items\.length\) return;[\s\S]*?t\("writeHereHint"\)/, "空白页占位只画在自由纸且一有墨就消失");
  assert.match(app, /drawPaper\(bctx\);\s*paperSession\?\.paint\(bctx\);\s*drawWriteHint\(bctx\);/, "占位画在底图之后、墨迹之前");
});

test("M2 文案：任务句与占位中英成对，是学习者语言", () => {
  const keys = ["turnDoneBtn", "turnTaskFirst", "turnTaskReady", "turnTaskRoam", "turnTaskBusy", "writeHereHint"];
  const tech = /JSON|API|localStorage|HTML|CSS|debug|TODO|console/i;
  for (const k of keys) {
    assert.ok(STR.zh[k] && STR.en[k], "缺 key：" + k);
    assert.doesNotMatch(STR.zh[k], tech, "中文文案不带技术词：" + k);
    assert.doesNotMatch(STR.en[k], tech, "英文文案不带技术词：" + k);
  }
  assert.match(STR.zh.turnTaskFirst, /请写/);
  assert.match(STR.zh.turnTaskFirst, /写好了/);
  assert.match(STR.en.turnTaskFirst, /Please write/i);
  assert.match(STR.en.turnTaskFirst, /Done/);
  assert.match(STR.zh.writeHereHint, /在这里写/);
  assert.match(STR.en.writeHereHint, /Write your idea here/i);
});

test("M2 样式：任务句与「写好了」只引用 tokens 变量，手机端允许换行", () => {
  assert.match(css, /\.turn-bar \{[^}]*flex-wrap: wrap;/);
  assert.match(css, /\.turn-bar \.turn-task \{[^}]*color: var\(--muted\);/);
  assert.match(css, /\.turn-bar \.turn-done \{[^}]*min-height: 32px;/);
});
