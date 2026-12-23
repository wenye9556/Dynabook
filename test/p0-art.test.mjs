import assert from "node:assert/strict";
import test from "node:test";
import { ART, getArt } from "../public/rome/art.js";
import { artStats } from "../scripts/ink-svg.mjs";
import { artSVG, hasArt, artSlotHTML, drawArt } from "../public/rome/art-render.js";

const EXPECTED = [
  "S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09",
  "D01", "D02", "D03", "D04", "D05",
  "H01", "H02", "H03", "H05", "H06",
];
const TOTAL_BUDGET = 400 * 1024;

test("history vector art: all 19 drawings exist and stay within budget", () => {
  const missing = EXPECTED.filter((id) => !hasArt(id));
  assert.deepEqual(missing, [], `缺少矢量图：${missing.join(", ")}`);
  assert.equal(Object.keys(ART).length, EXPECTED.length);

  let total = 0;
  for (const id of EXPECTED) {
    const art = getArt(id);
    const stats = artStats(art);
    total += stats.bytes;
    assert.ok(art.meta && art.meta.viewBox === "0 0 1000 620", `${id} viewBox 应统一为 1000×620`);
    assert.ok(stats.strokes > 0 && stats.strokes <= 200, `${id} 笔数应在 1–200（实际 ${stats.strokes}）`);
    assert.ok(stats.labels <= 16, `${id} 文字标签过多（${stats.labels}）`);
    assert.ok(stats.colors.length <= 2, `${id} 颜色超过 2 种：${stats.colors.join(",")}`);
    assert.ok(stats.bytes <= 60000, `${id} 单张体积过大：${stats.bytes}B`);
    for (const s of art.strokes) {
      const d = s[0], w = s[1];
      assert.equal(typeof d, "string", `${id} stroke 缺少 path`);
      assert.match(d, /^[MLQCZ0-9.\-\s]+$/, `${id} path 只允许绝对坐标 M/L/Q/C/Z：${d.slice(0, 40)}…`);
      assert.ok(!/NaN|undefined|Infinity/.test(d), `${id} path 含非法数值`);
      assert.ok(Number.isFinite(w) && w > 0 && w <= 40, `${id} 线宽异常：${w}`);
      if (s[2] !== undefined) assert.match(s[2], /^#[0-9a-fA-F]{6}$/, `${id} 颜色应为 #rrggbb`);
    }
    for (const l of art.labels) {
      assert.equal(typeof l.text, "string", `${id} label 缺少文字`);
      assert.ok(Number.isFinite(l.x) && Number.isFinite(l.y), `${id} label 坐标异常`);
      assert.ok(Number.isFinite(l.size) && l.size > 0 && l.size <= 60, `${id} label 字号异常`);
    }
    // 渲染器能正确输出 SVG 与 canvas 绘制（不抛错）
    const svg = artSVG(id);
    assert.ok(svg.startsWith("<svg") && svg.includes("</svg>"), `${id} artSVG 输出异常`);
    assert.equal((svg.match(/<path /g) || []).length, art.strokes.length, `${id} SVG path 数与笔数不一致`);
    assert.equal((svg.match(/<text /g) || []).length, art.labels.length, `${id} SVG text 数与标签数不一致`);
    const calls = [];
    const fakeCtx = new Proxy({}, {
      get(_t, prop) {
        if (prop === "save" || prop === "restore") return () => {};
        return (...args) => { calls.push([prop, args]); };
      },
      set() { return true; },
    });
    assert.doesNotThrow(() => drawArt(fakeCtx, id, { x: 0, y: 0, w: 100, h: 62, progress: 1 }));
    assert.ok(calls.length > 0, `${id} drawArt 未绘制任何内容`);
    assert.match(artSlotHTML(id, "alt"), new RegExp(`data-art="${id}"`));
  }
  assert.ok(total <= TOTAL_BUDGET, `19 张矢量图总体积 ${(total / 1024).toFixed(1)}KB 超过预算 400KB`);
});
