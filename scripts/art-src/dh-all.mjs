// scripts/art-src/dh-all.mjs
// 一键重建 D01–D05 与 H01–H03、H05、H06（素材包没有 H04）：
//   node scripts/art-src/dh-all.mjs
// 依次执行各分图脚本；每个脚本以 merge 方式写入 public/rome/art-dh.mjs 的 ART_DH 对应条目。
for(const id of ["d01", "d02", "d03", "d04", "d05", "h01", "h02", "h03", "h05", "h06"]){
  await import(`./dh-${id}.mjs`);
}
