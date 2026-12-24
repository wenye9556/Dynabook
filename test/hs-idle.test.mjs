// HS-6：课堂停笔等待 2.6s → 1.2s；漫游保持 1.05s、圈问保持 1.2s；落笔会取消计时（不误触发）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = fs.readFileSync(path.join(ROOT, "public/app.js"), "utf8");

test("停笔等待：课堂 1.2s；漫游 1.05s、圈问 1.2s 不变", () => {
  assert.match(src, /const IDLE_MS = 1200;/, "课堂停笔等待是 1.2 秒");
  assert.match(src, /armIdle\(roaming\(\) \? 1050 : IDLE_MS\)/, "漫游仍是 1.05 秒，课堂用 IDLE_MS");
  assert.match(src, /armIdle\(roaming\(\) \? 250 : 1200\)/, "圈问仍是 1.2 秒");
});

test("不误触发：落笔（pointerdown）会清掉停笔计时器", () => {
  const down = src.slice(src.indexOf('canvas.addEventListener("pointerdown"'), src.indexOf("canvas.addEventListener(\"pointerup\""));
  assert.ok(down.length > 200, "找到 pointerdown 处理");
  assert.match(down, /clearTimeout\(idleTimer\)/, "pointerdown 里清掉 idleTimer");
  assert.match(src, /function armIdle\(ms\) \{\s*clearTimeout\(idleTimer\)/, "每次 armIdle 先清旧计时器");
});
