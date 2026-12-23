// T2 自由网络（graph-view.js 纯函数部分）回归测试：确定性收敛、碰撞间距、边型映射、节点半径、位置复用（半径跟随数据）。
// 不碰真实 data/：只读取 vault 的节点与边（loadVault 只读），掌握度证据数用固定表模拟。
import assert from "node:assert/strict";
import test from "node:test";
import { loadVault } from "../lib/vault.mjs";
import { forceLayout, reusePositions, edgeStyleOf, nodeRadiusOf, EDGE_STYLE } from "../public/graph-view.js";

const vault = loadVault();
const states = Object.fromEntries(vault.nodes.map((n, i) => [n.id, { evidenceCount: i % 5 }]));
const items = [
  ...vault.nodes.map((n) => ({ id: n.id, type: n.type, subject: n.subject || "cross", radius: nodeRadiusOf(n, states[n.id]) })),
  { id: "note:demo-1", type: "note", subject: "chemistry", radius: nodeRadiusOf({ type: "note" }, null) },
  { id: "note:demo-2", type: "note", subject: "physics", radius: nodeRadiusOf({ type: "note" }, null) },
];
const edges = [
  ...vault.edges,
  { id: "note:demo-1->chem", from: "note:demo-1", to: "chem.solubility.dissolution", type: "personal_link" },
  { id: "note:demo-2->phy", from: "note:demo-2", to: "phy.grav.point_mass_model", type: "personal_link" },
];

test("force layout: deterministic, converges within the step budget and stays in bounds", () => {
  const a = forceLayout(items, edges);
  const b = forceLayout(items, edges);
  assert.equal(a.converged, true, "布局应收敛");
  assert.ok(a.iterations > 10 && a.iterations <= 320, `迭代步数 ${a.iterations} 应在预算内`);
  assert.ok(a.kinetic < 1, `收敛时动能应接近 0（实际 ${a.kinetic}）`);
  assert.deepEqual(a.positions, b.positions, "同一输入两次布局必须完全一致（刷新可复现）");
  assert.equal(Object.keys(a.positions).length, items.length);
  for (const [id, p] of Object.entries(a.positions)) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${id} 坐标应为有限数`);
    assert.ok(p.x >= 52 && p.x <= 1000 - 52, `${id} x 越界：${p.x}`);
    assert.ok(p.y >= 52 && p.y <= 720 - 52, `${id} y 越界：${p.y}`);
  }
});

test("force layout: every pair of nodes keeps at least radius sum + 8px spacing", () => {
  const { positions } = forceLayout(items, edges);
  const ids = Object.keys(positions);
  let minGap = Infinity, worst = "";
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const p = positions[ids[i]], q = positions[ids[j]];
      const gap = Math.hypot(p.x - q.x, p.y - q.y) - (p.r + q.r);
      if (gap < minGap) { minGap = gap; worst = `${ids[i]} ↔ ${ids[j]}`; }
    }
  }
  assert.ok(minGap >= 8 - 1e-6, `最小净间距 ${minGap.toFixed(2)}（${worst}）应 ≥ 8px`);
});

test("edge styles: four relation types use distinct line styles (colour is not the only channel)", () => {
  const pre = edgeStyleOf("prerequisite"), con = edgeStyleOf("confusable"), cross = edgeStyleOf("cross"), tgt = edgeStyleOf("targets");
  assert.equal(pre.dash, "", "先修 = 实线");
  assert.equal(pre.arrow, true, "先修 = 带箭头");
  assert.match(con.dash, /^\d/, "易混 = 短虚线");
  assert.equal(con.arrow, false, "易混 = 不带箭头");
  assert.equal(con.color, "red", "易混 = 红色");
  assert.match(cross.dash, /^\d/, "跨学科 = 虚线");
  assert.equal(cross.arrow, true, "跨学科 = 带箭头");
  assert.equal(tgt.dash, "1 5", "目标 = 点线");
  assert.equal(tgt.arrow, true, "目标 = 带箭头");
  const dashes = new Set([pre.dash, con.dash, cross.dash, tgt.dash]);
  assert.equal(dashes.size, 4, "四种边型的线型互不相同");
  assert.ok(con.ideal < pre.ideal && pre.ideal < cross.ideal, "理想边长：易混 < 先修 < 跨学科（跨学科最长）");
  assert.ok(tgt.ideal < cross.ideal, "目标边也短于跨学科边");
  assert.equal(edgeStyleOf("unknown-type"), EDGE_STYLE.prerequisite, "未知类型回退到先修样式");
  assert.equal(edgeStyleOf("personal_link").cls, "personal_link");
});

test("node radius: grows with evidence count and is capped; methods and notes have their own base", () => {
  const concept = { type: "concept" };
  assert.equal(nodeRadiusOf(concept, null), 15);
  assert.equal(nodeRadiusOf(concept, { evidenceCount: 0 }), 15);
  assert.equal(nodeRadiusOf(concept, { evidenceCount: 2 }), 19);
  assert.equal(nodeRadiusOf(concept, { evidenceCount: 6 }), 27);
  assert.equal(nodeRadiusOf(concept, { evidenceCount: 99 }), 29, "证据数再多也封顶 29");
  assert.equal(nodeRadiusOf({ type: "method" }, null), 17);
  assert.equal(nodeRadiusOf({ type: "note" }, null), 13);
});

test("reuse positions: same data keeps every coordinate; a changed radius is adopted and the spacing still holds", () => {
  const before = forceLayout(items, edges).positions;
  // 数据没变：复用位置 = 一个像素都不动
  const same = reusePositions(before, items, new Set(), { width: 1000, height: 720 });
  assert.deepEqual(Object.keys(same).sort(), Object.keys(before).sort());
  for (const id of Object.keys(before)) {
    assert.equal(same[id].r, before[id].r, `${id} 的半径`);
    assert.ok(Math.abs(same[id].x - before[id].x) < 1e-9 && Math.abs(same[id].y - before[id].y) < 1e-9, `${id}：数据没变时不应移动`);
  }
  // 证据数变了（这里让每个节点都胖 2px）：半径跟着变，被挤到的节点让开，仍保持「半径和 + 8px」
  const grown = reusePositions(before, items.map((n) => ({ ...n, radius: n.radius + 2 })), new Set(), { width: 1000, height: 720 });
  const ids = Object.keys(grown);
  let minGap = Infinity, worst = "";
  for (const id of ids) assert.equal(grown[id].r, before[id].r + 2, `${id} 的半径应跟随最新数据`);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const p = grown[ids[i]], q = grown[ids[j]];
    const gap = Math.hypot(p.x - q.x, p.y - q.y) - (p.r + q.r);
    if (gap < minGap) { minGap = gap; worst = `${ids[i]} ↔ ${ids[j]}`; }
  }
  assert.ok(minGap >= 8 - 1e-6, `半径变大后最小净间距 ${minGap.toFixed(2)}（${worst}）仍应 ≥ 8px`);
});

test("reuse positions: squeezed pairs are pushed apart, pinned nodes stay put, new nodes start at the centre", () => {
  const a = { id: "a", type: "concept", subject: "physics", radius: 15 }, b = { ...a, id: "b" };
  const prev = { a: { x: 300, y: 300, r: 15 }, b: { x: 350, y: 300, r: 15 } };   // 净间距 20
  const big = [a, b].map((n) => ({ ...n, radius: 29 }));                         // 需要 29 + 29 + 8 = 66，现在只有 58：两边各让 8px
  assert.deepEqual(reusePositions(prev, big, new Set()), { a: { x: 292, y: 300, r: 29 }, b: { x: 358, y: 300, r: 29 } });
  const pinnedA = reusePositions(prev, big, new Set(["a"]));
  assert.deepEqual(pinnedA.a, { x: 300, y: 300, r: 29 }, "钉住的节点不动，半径照常更新");
  assert.ok(pinnedA.b.x > 350 && pinnedA.b.y === 300 && pinnedA.b.x - 300 - 58 >= 7.9, `没钉住的一侧被推开（到 ${pinnedA.b.x.toFixed(2)}）`);
  // 上次没有的节点从画布中央出发，正好压在中央那个节点上：沿哈希方向让开到间距之外
  const centre = { id: "a", type: "concept", subject: "physics", radius: 15 };
  const note = { id: "note:c", type: "note", subject: "cross", radius: 13 };
  const out = reusePositions({ a: { x: 500, y: 360, r: 15 } }, [centre, note], new Set(), { width: 1000, height: 720 });
  const gap = Math.hypot(out.a.x - out["note:c"].x, out.a.y - out["note:c"].y) - 28;
  assert.ok(gap >= 8 - 1e-6, `新节点与中央节点的净间距 ${gap.toFixed(2)} 应 ≥ 8px`);
  assert.equal(out["note:c"].r, 13);
});
