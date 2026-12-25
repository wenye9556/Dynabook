#!/usr/bin/env node
// 校验 vault 与 guide-map：字段、先修无环、别名冲突、悬空链接、三课选项覆盖。
// 门槛是「0 错 0 警」（AGENTS.md §3）：错误与警告都会让退出码为 1。
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateVault, loadVault, DEFAULT_VAULT_DIR } from "../lib/vault.mjs";
import { validateGuideMap, loadGuideMap, DEFAULT_GUIDE_MAP_FILE } from "../lib/guide-map.mjs";

// 一组校验结果对应的退出码：只要有错误或警告就是 1
export function exitCodeOf(issues) {
  return issues.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const vaultDir = process.env.DYNA_VAULT_DIR || DEFAULT_VAULT_DIR;
  const mapFile = process.env.DYNA_GUIDE_MAP || DEFAULT_GUIDE_MAP_FILE;
  const vault = loadVault(vaultDir);
  const v = validateVault(vaultDir);
  const g = validateGuideMap(loadGuideMap(mapFile), undefined, vault);
  const all = [
    ...v.issues,
    ...g.issues.map((i) => ({ ...i, source: "guide-map" })),
  ];
  const errors = all.filter((i) => i.level === "error");
  const warns = all.filter((i) => i.level !== "error");
  console.log(`vault: ${v.counts.total} 个节点（concept ${v.counts.concept} / method ${v.counts.method} / misconception ${v.counts.misconception}）`);
  console.log(`guide-map: ${g.ok ? "三本引导课覆盖完整" : "存在问题"}`);
  for (const i of all) {
    console.log(`${i.level === "error" ? "✗" : "!"} [${i.code}] ${i.message}${i.file ? ` (${i.file})` : ""}`);
  }
  if (exitCodeOf(all)) {
    console.error(`\n失败：${errors.length} 个错误，${warns.length} 个警告（门槛是 0 错 0 警）`);
    process.exit(1);
  }
  console.log(`\n通过：0 个错误，0 个警告`);
}
