// HS-10：诊断过程可见——结果里的 steps 渲染成步骤行 + 总耗时（不改响应形状，保持两次回放逐字节一致）；不写证据。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDiagnose, DIAGNOSE_STEPS } from "../lib/agent-diagnose.mjs";
import { seedDemo } from "../lib/demo-seed.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const copyVault = () => { const d = tmp("dynabook-hs10-vault-"); for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true }); return d; };

test("runDiagnose：结果带服务端 4 步；两次调用逐字节一致（不加计时字段，保持确定性）", async () => {
  const dataDir = tmp("dynabook-hs10-data-"), vaultDir = copyVault();
  try {
    seedDemo({ dataDir, vaultDir, now: new Date() });
    const a = await runDiagnose({ dataDir, vaultDir, lang: "zh", mock: true, now: new Date() });
    const b = await runDiagnose({ dataDir, vaultDir, lang: "zh", mock: true, now: new Date() });
    assert.equal(a.ok, true);
    assert.deepEqual(a.steps, DIAGNOSE_STEPS.slice(0, 4), "服务端 4 步");
    assert.equal(a.stepCount, 4);
    assert.equal(JSON.stringify(a), JSON.stringify(b), "两次回放逐字节一致");
    assert.equal("timings" in a, false, "不在响应里塞墙上时钟，避免破坏确定性");
  } finally { for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } }
});

test("runDiagnose：失败时仍不写证据", async () => {
  const dataDir = tmp("dynabook-hs10b-data-"), vaultDir = copyVault();
  try {
    seedDemo({ dataDir, vaultDir, now: new Date() });
    const ledger = fs.readFileSync(path.join(dataDir, "learners", "local", "evidence.jsonl"));
    await assert.rejects(runDiagnose({ dataDir, vaultDir, lang: "zh", callModel: async () => { throw new Error("boom"); }, now: new Date() }), (e) => {
      assert.equal(e.reason, "failed");
      assert.deepEqual(e.steps, ["collect", "diagnose"]);
      return true;
    });
    assert.deepEqual(fs.readFileSync(path.join(dataDir, "learners", "local", "evidence.jsonl")), ledger, "诊断不写证据");
  } finally { for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } }
});

test("诊断卡：渲染步骤行 + 总耗时；中英步骤文案齐全", () => {
  const map = fs.readFileSync(path.join(ROOT, "public/map.js"), "utf8");
  const i18n = fs.readFileSync(path.join(ROOT, "public/i18n-p0.js"), "utf8");
  assert.match(map, /function diagStepsRow\(r, elapsedMs\)/);
  assert.match(map, /diagStepsRow\(r, elapsedMs\)/);
  assert.match(map, /elapsedMs: Date\.now\(\) - startedAt/);
  for (const k of ["diag.stepsTitle", "diag.step.collect", "diag.step.diagnose", "diag.step.verify", "diag.step.plan", "diag.stepsTotal"]) {
    assert.ok(i18n.includes(`"${k}"`), `i18n 有 ${k}`);
  }
  assert.equal((i18n.match(/"diag\.step\.collect"/g) || []).length, 2, "中英各一份");
});
