// HS-3：新建笔记本默认进「普通笔记本」（旗舰课堂），不再默认把评委带到 discovery 现场生成页。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("新建笔记本：默认选中「普通笔记本」，引导课与 Agent 生成仍可显式选择", () => {
  const html = read("public/index.html");
  const select = /<select name="guide">([\s\S]*?)<\/select>/.exec(html)?.[1] || "";
  assert.ok(select, "找到新建对话框里的类型下拉");
  const no = /<option value="no"([^>]*)>/.exec(select);
  assert.ok(no && /\bselected\b/.test(no[1]), "value=no（普通笔记本）默认选中");
  for (const v of ["agent", "yes", "no"]) assert.ok(select.includes(`value="${v}"`), `选项 ${v} 仍在`);
  assert.equal(/\bselected\b/.test(/<option value="agent"([^>]*)>/.exec(select)?.[1] || ""), false, "agent 不是默认");
  assert.equal(/\bselected\b/.test(/<option value="yes"([^>]*)>/.exec(select)?.[1] || ""), false, "yes 不是默认");
});

test("新建提交：只有显式选 agent 才进 discovery，只有显式选 yes 才进引导课", () => {
  const js = read("public/app.js");
  assert.match(js, /mode:f\.get\("guide"\)==="agent"\?"discovery":undefined/, "agent → discovery 的映射仍在");
  assert.match(js, /const guide=f\.get\("guide"\)==="yes"\?guideMatch\(f\.get\("purpose"\)\):""/, "yes → guide 的映射仍在");
});
