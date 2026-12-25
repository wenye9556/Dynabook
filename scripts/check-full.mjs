#!/usr/bin/env node
// `npm run check:full` 的后半段：起一个「临时数据目录 + vault 副本（只带知识内容）+ mock」的服务 → 三端截图并收集 console 错误 → 关服务。
// 这样完整检查不依赖外部已运行的服务，也绝不会读写真实的 data/。
// 用法：
//   node scripts/check-full.mjs [--out tmp/qa-check] [--keep] [--sizes "1440x900,1024x1366,390x844"] [--pages "index.html,map.html"] [--allow-docs]
// --keep 保留临时数据目录（排查截图内容时用）；--allow-docs 允许 --out 指向 docs/ 之下（刷新入库的截图基线时用）。
// 门槛是「清单里每一页 × 每个尺寸都拍到」：截图脚本没跑完、没产出新报告、张数与清单不符，都算失败，不拿输出目录里的旧报告报成功。
// 退出码：0 全绿，2 有 console 错误，1 流程本身失败（含参数不对）。
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs as parseShotsArgs, needsAllowDocs } from "./qa-shots.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = "用法：node scripts/check-full.mjs [--out tmp/qa-check] [--keep] [--sizes \"1440x900,1024x1366,390x844\"] [--pages \"index.html,map.html\"] [--wait 2200] [--allow-docs]";

// 参数不对时抛出的错误都带用法；命令行入口只打印消息，不吐堆栈。
// --pages / --sizes / --wait 原样转给截图脚本，由它来认；--out 落在 docs/ 之下要在起服务之前就拦住。
export function parseArgs(argv) {
  const o = { out: path.join(ROOT, "tmp", "qa-check"), keep: false, allowDocs: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--keep") { o.keep = true; continue; }
    if (a === "--allow-docs") { o.allowDocs = true; continue; }
    if (a === "-h" || a === "--help") { o.help = true; return o; }
    if (a === "--base") throw new Error("--base 不是这里的参数：临时服务由本脚本自己起（要截别的实例用 scripts/qa-shots.mjs）\n" + USAGE);
    if (!["--out", "--pages", "--sizes", "--wait"].includes(a)) throw new Error("不认识的参数：" + a + "\n" + USAGE);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(a + " 后面要跟一个值\n" + USAGE);
    if (a === "--out") o.out = path.resolve(ROOT, v); else o[a.slice(2)] = v;
    i++;
  }
  if (needsAllowDocs(o.out) && !o.allowDocs) throw new Error("--out 在 docs/ 之下：这里放着入库的截图基线，会被覆盖。确认要刷新基线请加 --allow-docs；只想看看请换到 tmp/ 之下\n" + USAGE);
  return o;
}

// 截图脚本的报告是不是一份完整的新报告：清单里每一页 × 每个尺寸都恰好一张，且每条都带 errors 数组。
// 少了（比如某页被跳过、中途断了）、多了、重了，都不算过——门槛是「45 张」，不是「拍到的都没报错」。
export function verifyReport(report, { pages, sizes }) {
  const sizeKey = (s) => (typeof s === "string" ? s : `${s.w}x${s.h}`);
  const want = new Set(pages.flatMap((page) => sizes.map((s) => `${sizeKey(s)}|${page}`)));
  if (!Array.isArray(report) || report.some((r) => !r || typeof r.page !== "string" || typeof r.size !== "string" || !Array.isArray(r.errors))) {
    return { ok: false, expected: want.size, reason: "截图报告的格式不对（每条要有 page、size、errors）" };
  }
  const got = new Set(report.map((r) => `${r.size}|${r.page}`));
  if (got.size !== report.length) return { ok: false, expected: want.size, reason: `截图报告里有重复的条目（${report.length} 条里只有 ${got.size} 种）` };
  const missing = [...want].filter((k) => !got.has(k));
  const extra = [...got].filter((k) => !want.has(k));
  if (!missing.length && !extra.length) return { ok: true, expected: want.size };
  const byPage = {};
  for (const k of missing) { const [size, page] = k.split("|"); (byPage[page] ||= []).push(size); }
  const lost = Object.entries(byPage).map(([page, s]) => `${page}（${s.length} 张）`).join("、") || "无";
  return { ok: false, expected: want.size, reason: `截图 ${report.length} 张，清单应有 ${want.size} 张（${pages.length} 页 × ${sizes.length} 个尺寸）；缺：${lost}${extra.length ? `；多出 ${extra.length} 张不在清单里` : ""}` };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 删临时数据目录：服务刚被结束，它写的文件可能还被别的程序占着一下，删不掉就稍等再试
async function removeDir(dir) {
  for (let i = 0; i < 6; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    if (!fs.existsSync(dir)) return true;
    await sleep(500);
  }
  return false;
}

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

async function main(a) {
  const OUT = a.out;
  const reportFile = path.join(OUT, "report.json");
  // 上一次留下的报告先删掉：这次要是没产出新报告，宁可失败，也不拿旧报告报成功
  fs.rmSync(reportFile, { force: true });

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-check-"));
  // vault 也用临时副本：演示种子会经 Librarian 提案写 vault/_staging/proposals.json，不能落到真实 vault 里。
  // 只复制知识内容；_staging/ 里是真实的待审提案（学生个人笔记），不进截图环境（服务要写提案时会自己把目录建出来）。
  const vaultDir = path.join(dataDir, "vault");
  for (const dir of ["concepts", "method", "misconceptions", "_meta"]) {
    const from = path.join(ROOT, "vault", dir);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(vaultDir, dir), { recursive: true });
  }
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
    } catch { console.log("自由探索笔记本：建不了，discovery 页会被跳过（算失败，见下）"); }

    const passthrough = [];
    for (const k of ["sizes", "pages", "wait"]) if (a[k]) passthrough.push("--" + k, a[k]);
    const shotArgs = ["--base", base, "--out", OUT, ...(a.allowDocs ? ["--allow-docs"] : []), ...passthrough];
    const code = await new Promise((resolve) => spawn(process.execPath, ["scripts/qa-shots.mjs", ...shotArgs], { cwd: ROOT, stdio: "inherit" })
      .on("exit", (c) => resolve(c ?? 1)).on("error", () => resolve(1)));
    // 截图脚本的退出码：0 = 拍完且没有 console 错误，2 = 拍完但有 console 错误，其它 = 没跑完（参数不对、Edge 起不来、中途断）
    if (code !== 0 && code !== 2) throw new Error(`截图脚本没有跑完（退出码 ${code}）。原因见上面它给出的最后一行。`);
    if (!fs.existsSync(reportFile)) throw new Error(`截图脚本没有产出新报告（退出码 ${code}）`);
    let report;
    try { report = JSON.parse(fs.readFileSync(reportFile, "utf8")); } catch (e) { throw new Error("截图报告读不出来：" + e.message); }
    // 截图脚本已经跑完，它认可的清单就是这里核对的清单（同一份参数、同一个解析）
    const verdict = verifyReport(report, parseShotsArgs(shotArgs));
    if (!verdict.ok) throw new Error(verdict.reason + "。被跳过的页不算拍过：看上面有没有 skip 行，或换个 --pages / --sizes 再跑。");
    const bad = report.filter((r) => r.errors.length);
    console.log(`\ncheck:full：${report.length} 张截图，${bad.length} 张有 console 错误；临时数据目录 ${a.keep ? "保留于 " + dataDir : "已清理"}`);
    exitCode = bad.length ? 2 : 0;
  } catch (e) {
    console.error("check:full 失败：" + e.message);
    if (a.keep) console.error(`临时数据目录保留于 ${dataDir}`);
  } finally {
    server.kill();
    await sleep(300);
    if (!a.keep && !(await removeDir(dataDir))) console.error(`临时数据目录没删掉（服务还占着文件），留在 ${dataDir}`);
  }
  return exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (e) { console.error(e.message); process.exit(1); }
  if (args.help) { console.log(USAGE); process.exit(0); }
  main(args).then((code) => process.exit(code), (e) => { console.error("check:full 失败：" + (e && e.message ? e.message : e)); process.exit(1); });
}
