import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveOpts } from "../lib/config.mjs";
import { recordMasterySnapshot, listMasteryHistory, snapshotDate } from "../lib/mastery-history.mjs";
import { getGraphData } from "../lib/service.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-history-"));

function fakeMastery(score = 0.8, state = "secure") {
  return {
    generatedAt: "2026-12-22T08:00:00.000Z",
    summary: { totalNodes: 27, concepts: { total: 17, explored: 1, mastered: 1, needsRepair: 0, pendingCount: 0 } },
    states: {
      "phy.grav.distance_inverse_square": {
        state, score, confidence: 0.9, evidenceCount: 3, pendingCount: 0,
        label: "不应写入快照的标签", evidenceIds: ["ev_1", "ev_2"],
      },
    },
  };
}

test("mastery history: same day overwrites, different days append, ordered ascending", () => {
  const dataDir = tmp();
  const day1 = new Date("2026-12-20T23:30:00.000Z");
  const day1Later = new Date("2026-12-20T23:59:00.000Z");
  const day2 = new Date("2026-12-21T01:00:00.000Z");

  const first = recordMasterySnapshot({ dataDir, now: day1, mastery: fakeMastery(0.5, "emerging"), vaultVersion: "v1" });
  assert.equal(first.date, "2026-12-20");
  recordMasterySnapshot({ dataDir, now: day1Later, mastery: fakeMastery(0.85, "secure"), vaultVersion: "v2" });
  recordMasterySnapshot({ dataDir, now: day2, mastery: fakeMastery(0.9, "transfer"), vaultVersion: "v2" });

  const history = listMasteryHistory({ dataDir });
  assert.equal(history.length, 2);
  assert.deepEqual(history.map((h) => h.date), ["2026-12-20", "2026-12-21"]);
  // 同日只保留最后一次覆盖的值
  assert.equal(history[0].states["phy.grav.distance_inverse_square"].score, 0.85);
  assert.equal(history[0].vaultVersion, "v2");
  assert.equal(history[1].states["phy.grav.distance_inverse_square"].state, "transfer");

  // 快照状态只存精简字段
  const raw = JSON.parse(fs.readFileSync(resolveOpts({ dataDir }).dataDir + "/learners/local/mastery-history.json", "utf8"));
  const state = raw["2026-12-20"].states["phy.grav.distance_inverse_square"];
  assert.deepEqual(Object.keys(state).sort(), ["confidence", "evidenceCount", "pendingCount", "score", "state"]);
  assert.equal(snapshotDate(day1), "2026-12-20");
  assert.equal(snapshotDate("not a date"), null);
});

test("mastery history: getGraphData records a snapshot for the given day", () => {
  const dataDir = tmp();
  const now = new Date("2026-12-22T09:00:00.000Z");
  const graph = getGraphData({ dataDir, now });
  const history = listMasteryHistory({ dataDir });
  assert.equal(history.length, 1);
  assert.equal(history[0].date, "2026-12-22");
  assert.deepEqual(history[0].summary, JSON.parse(JSON.stringify(graph.summary)));
  assert.ok(Object.keys(history[0].states).length > 0);

  // 再读一次仍然只有一条（同日覆盖）
  getGraphData({ dataDir, now: new Date("2026-12-22T18:00:00.000Z") });
  assert.equal(listMasteryHistory({ dataDir }).length, 1);
});
