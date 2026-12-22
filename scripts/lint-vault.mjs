#!/usr/bin/env node
// 校验 vault 与 guide-map：字段、先修无环、别名冲突、悬空链接、三课选项覆盖。
import { validateVault, loadVault, DEFAULT_VAULT_DIR } from "../lib/vault.mjs";
import { validateGuideMap, loadGuideMap, DEFAULT_GUIDE_MAP_FILE } from "../lib/guide-map.mjs";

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
if (errors.length) {
  console.error(`\n失败：${errors.length} 个错误，${warns.length} 个警告`);
  process.exit(1);
}
console.log(`\n通过：0 个错误，${warns.length} 个警告`);
