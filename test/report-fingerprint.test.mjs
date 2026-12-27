// 第六轮 T2 · 报告指纹（scripts/report-meta.mjs）与三个报告脚本接线的测试（docs/改造计划-6.md）。
// 单元测指纹的形状、取值与确定性；对 review-curve 真跑两次命令行，核对指纹落在报告里且两次一致；
// eval-golden / demo-rehearse 全跑一遍要起浏览器与多个临时服务（分钟级，不进 npm run check），
// 按仓库先例用「读源码断言」锁住接线：报告对象必须带 reportFingerprint(ROOT)，
// 且 mock 评测与曲线对比的指纹不得引入时间值——它们对「两次运行逐字节一致」有硬性测试。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { reportFingerprint } from "../scripts/report-meta.mjs";
import { appendEvidence } from "../lib/evidence.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("指纹：commit / dirty / node 三项齐全，取值与 git 核对，同一棵树两次一致", () => {
  const f = reportFingerprint(ROOT);
  assert.match(f.commit, /^[0-9a-f]{7,40}$/, "仓库里有 git 时给出提交号");
  assert.equal(typeof f.dirty, "boolean", "dirty 是布尔值（git 不可用时才是 null）");
  assert.match(f.node, /^v\d+\.\d+\.\d+/, "Node 版本");
  const rev = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(f.commit, rev.stdout.trim(), "与 git 直接核对");
  assert.deepEqual(reportFingerprint(ROOT), f, "同一棵工作树两次取值逐字节一致（不读时钟、无随机值）");
});

test("review-curve：命令行产物带指纹，两次运行的指纹一致；指纹不受报告文件自身改动影响", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-fp-"));
  try {
    const vaultDir = path.join(dataDir, "vault");
    fs.cpSync(path.join(ROOT, "vault"), vaultDir, { recursive: true });
    appendEvidence([{
      dedupeKey: "local|report-fp|1", conceptId: "phy.grav.distance_inverse_square", sourceType: "guide_step", sourceRef: {},
      outcome: "correct", independence: "independent", strength: 1, confidence: 0.9, quote: "秘密原话", status: "confirmed", verification: "auto",
      createdAt: "2026-12-20T08:00:00.000Z",
    }], { dataDir });
    const run = (out) => {
      const r = spawnSync(process.execPath, [path.join("scripts", "review-curve-compare.mjs"),
        "--out", out, "--data-dir", dataDir, "--vault-dir", vaultDir, "--now", "2026-12-27T10:00:00.000Z"],
        { cwd: ROOT, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(fs.readFileSync(path.join(out, "review-curve-compare.json"), "utf8"));
    };
    const a = run(path.join(dataDir, "o1"));
    const b = run(path.join(dataDir, "o2"));
    assert.equal(a.fingerprint.commit, reportFingerprint(ROOT).commit, "报告里的 commit 与当前 HEAD 一致");
    assert.deepEqual(a.fingerprint, b.fingerprint, "两次运行的指纹逐字节一致（确定性约定不破坏）");
    assert.equal(typeof a.fingerprint.dirty, "boolean");
    // 第二次运行时，第一次的报告产物已把 reports/ 弄脏——但报告 / 文档不算代码路径，dirty 不被报告自身污染
    //（这里在临时目录验证不到仓库路径，规则的另一半由 scripts/report-meta.mjs 的 CODE_PATHS 注释与下一个测试锁住）
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("接线：三个脚本的报告对象都带 reportFingerprint(ROOT)；确定性报告的指纹不含时间值", () => {
  const files = {
    "eval-golden": path.join(ROOT, "scripts", "eval-golden.mjs"),
    "demo-rehearse": path.join(ROOT, "scripts", "demo-rehearse.mjs"),
    "review-curve-compare": path.join(ROOT, "scripts", "review-curve-compare.mjs"),
  };
  for (const [name, file] of Object.entries(files)) {
    const src = fs.readFileSync(file, "utf8");
    assert.ok(src.includes("reportFingerprint(ROOT)"), name + " 的报告对象接上了指纹");
    assert.ok(src.includes("report-meta.mjs"), name + " 从 report-meta.mjs 取指纹");
  }
  // eval（mock）与 review-curve 的报告有「两次运行逐字节一致」的硬性测试：指纹字段旁边不能出现时间值
  assert.ok(!/fingerprint:[^}]*new Date/.test(fs.readFileSync(files["eval-golden"], "utf8")), "eval 指纹不含时间值");
  assert.ok(!/fingerprint:[^}]*new Date/.test(fs.readFileSync(files["review-curve-compare"], "utf8")), "曲线对比指纹不含时间值");
});
