#!/usr/bin/env node
// `npm run check:full` 的后半段：起一个「临时数据目录 + mock」的服务 → 三端截图并收集 console 错误 → 关服务。
// 这样完整检查不依赖外部已运行的服务，也绝不会读写真实的 data/。
// 用法：
//   node scripts/check-full.mjs [--out tmp/qa-check] [--keep] [--sizes "1440x900,1024x1366,390x844"] [--pages "index.html,map.html"]
// --keep 保留临时数据目录（排查截图内容时用）；退出码：0 全绿，2 有 console 错误，1 流程本身失败。
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const OUT = path.resolve(ROOT, argOf("--out", "tmp/qa-check"));
const KEEP = args.includes("--keep");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 借一个空闲端口：先让系统随机分配，记下号再还回去（随后立刻使用）。
async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-check-"));
// vault 也用临时副本：演示种子会经 Librarian 提案写 vault/_staging/proposals.json，不能落到真实 vault 里。
const vaultDir = path.join(dataDir, "vault");
fs.cpSync(path.join(ROOT, "vault"), vaultDir, { recursive: true });
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, PORT: String(port), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir };
delete env.DYNA_LAN;
const server = spawn(process.execPath, ["server.mjs", "--mock"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => { serverLog += d; });
server.stderr.on("data", (d) => { serverLog += d; });

let exitCode = 1;
try {
  let up = false;
  for (let i = 0; i < 75 && !up; i++) {
    try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1500) })).ok; } catch {}
    if (!up) await sleep(200);
  }
  if (!up) throw new Error("临时服务没有在 15 秒内就绪\n" + serverLog);

  // 先种一份演示数据，让地图 / 教师端 / 引导课截图里有真实内容（端点不存在时静默跳过，按空数据截图）。
  // 服务是以 --mock 起的，所以只调 /api/demo/seed（只种数据）；运行时演示态由 /api/demo/enter 负责，这里不需要。
  try {
    const r = await fetch(base + "/api/demo/seed", { method: "POST", signal: AbortSignal.timeout(8000) });
    console.log(`演示数据：POST /api/demo/seed -> ${r.status}`);
  } catch { console.log("演示数据：/api/demo/seed 不可用，按空数据截图"); }
  // 自由探索页（discovery.html）要带笔记本 id 才有内容：演示种子里没有，就在临时数据目录里建一本空的
  try {
    const list = await (await fetch(base + "/api/notebooks", { signal: AbortSignal.timeout(5000) })).json();
    if (!Array.isArray(list) || !list.some((n) => n.mode === "discovery")) {
      const r = await fetch(base + "/api/notebooks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "discovery", purpose: "演示：画一个能动手玩的场景" }), signal: AbortSignal.timeout(5000) });
      console.log(`自由探索笔记本：POST /api/notebooks -> ${r.status}`);
    }
  } catch { console.log("自由探索笔记本：建不了，discovery 页按「笔记本不在」截图"); }

  const shots = [process.execPath, "scripts/qa-shots.mjs", "--base", base, "--out", OUT];
  for (const k of ["--sizes", "--pages", "--wait"]) if (argOf(k)) shots.push(k, argOf(k));
  const code = await new Promise((resolve) => spawn(process.execPath, shots.slice(1), { cwd: ROOT, stdio: "inherit" })
    .on("exit", (c) => resolve(c ?? 1)).on("error", () => resolve(1)));
  const reportFile = path.join(OUT, "report.json");
  if (!fs.existsSync(reportFile)) throw new Error(`截图脚本没有产出 ${reportFile}（退出码 ${code}）`);
  const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
  const bad = report.filter((r) => r.errors.length);
  console.log(`\ncheck:full：${report.length} 张截图，${bad.length} 张有 console 错误；临时数据目录 ${KEEP ? "保留于 " + dataDir : "已清理"}`);
  exitCode = bad.length ? 2 : 0;
} catch (e) {
  console.error("check:full 失败：", e.message);
} finally {
  server.kill();
  await sleep(300);
  if (!KEEP) { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} }
}
process.exit(exitCode);
