// 发版与巡检脚本的收口（审计 E：tooling-01 / 02 / 03 / 04 / 12 / 13 / 20）。
// 能在进程里验的用纯函数与源码断言；真起服务的只走「截图脚本立刻失败」的最小路径（不启动浏览器），
// 临时目录 + vault 副本 + 随机端口由脚本自己建，不碰 5178 与真实的 data/、vault/。
// 不在这里起无头浏览器：截图本身属于 npm run check:full。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs as parseShots, needsAllowDocs, killEdge, sweepStaleProfiles } from "../scripts/qa-shots.mjs";
import { parseArgs as parseFull, verifyReport } from "../scripts/check-full.mjs";
import { parseArgs as parseRehearse, prepareTempEnv, checkReadiness } from "../scripts/demo-rehearse.mjs";
import { judgeLiveReply, liveExitCode } from "../scripts/eval-golden.mjs";
import { exitCodeOf } from "../scripts/lint-vault.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const tmpDir = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rm = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
const SCRIPTS = ["scripts/check-full.mjs", "scripts/qa-shots.mjs", "scripts/demo-rehearse.mjs", "scripts/eval-golden.mjs", "scripts/lint-vault.mjs"];
// 跑一个脚本，把标准输出与标准错误合在一起返回（用法与失败原因可能走任一路）。
// 超时就把整棵进程树结束掉（check-full 身后还挂着临时服务、截图脚本与浏览器），不留孤儿进程。
function run(script, args, env = {}, timeout = 60000) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", script), ...args], { cwd: ROOT, env: { ...process.env, ...env }, encoding: "utf8", timeout });
  if (r.error && r.pid) { try { spawnSync("taskkill", ["/pid", String(r.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} }
  return { status: r.status, out: (r.stdout || "") + (r.stderr || ""), timedOut: Boolean(r.error && r.error.code === "ETIMEDOUT") };
}
// 参数不对时的统一要求：非 0 退出、打印用法、不吐堆栈
function assertUsage(r, label) {
  assert.equal(r.status, 1, `${label}：应以 1 退出\n${r.out}`);
  assert.match(r.out, /用法/, `${label}：要打印用法`);
  assert.doesNotMatch(r.out, /\n\s+at \S/, `${label}：不吐堆栈\n${r.out}`);
}
// vault 的知识内容副本（与 mock-coverage.test.mjs 同一种复制方式）
function vaultCopy() {
  const d = tmpDir("dynabook-polish-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}
const countMd = (dir) => fs.readdirSync(path.join(dir, "concepts"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".md")).length;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// 取 `const NAME = () => {…}` 的函数体（按花括号配对；这些收尾函数体里没有花括号字面量）
function arrowBody(s, name) {
  const at = s.indexOf(`const ${name} = `);
  if (at < 0) return null;
  const open = s.indexOf("{", at);
  let depth = 0;
  for (let i = open; i >= 0 && i < s.length; i++) { if (s[i] === "{") depth++; else if (s[i] === "}" && --depth === 0) return s.slice(open + 1, i); }
  return null;
}
// `process.on("exit", 处理)` 的处理函数体：可以是具名函数，也可以是内联箭头函数；没注册就返回 null
function exitHandlerBody(s) {
  const m = /process\.on\("exit",\s*/.exec(s);
  if (!m) return null;
  const rest = s.slice(m.index + m[0].length);
  const name = /^([A-Za-z_$][\w$]*)\)/.exec(rest);
  return name ? arrowBody(s, name[1]) : arrowBody("const __inline = " + rest.replace(/\);\s*$/, ";"), "__inline");
}

// ---------- check-full：发版门槛不许假绿（tooling-01） ----------

test("check-full：截图脚本没跑完时退出非 0，不拿输出目录里的旧报告报成功", () => {
  const out = tmpDir("dynabook-polish-out-");
  try {
    // 上一次留下的「45 张全绿」旧报告
    const stale = [];
    for (const page of ["index.html", "map.html", "teacher.html"]) for (const size of ["1440x900", "1024x1366", "390x844"]) stale.push({ file: "stale.png", page, size, errors: [] });
    fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(stale));
    // 让截图脚本一启动就失败（尺寸写错）：不启动浏览器
    const r = run("check-full.mjs", ["--out", out, "--pages", "index.html", "--sizes", "bogus"]);
    assert.equal(r.timedOut, false, "截图脚本应当立刻失败，不该把整轮截图跑完（--pages / --sizes 有没有转给它？）\n" + r.out.slice(-600));
    assert.equal(r.status, 1, `截图脚本失败后以 1 退出\n${r.out.slice(-600)}`);
    assert.doesNotMatch(r.out, /张截图，0 张有 console 错误/, "不得拿旧报告报「全绿」\n" + r.out);
    assert.match(r.out, /截图脚本没有跑完（退出码 1）/, "要说明是截图脚本失败\n" + r.out);
    assert.equal(fs.existsSync(path.join(out, "report.json")), false, "运行前删掉旧报告，失败后也不留下它");
  } finally { rm(out); }
});

test("check-full：报告张数与清单不符、条目残缺时不算过（verifyReport）", () => {
  const spec = { pages: ["index.html", "map.html"], sizes: [{ w: 1440, h: 900 }, { w: 390, h: 844 }] };
  const item = (page, w, h) => ({ file: "x.png", page, size: `${w}x${h}`, errors: [] });
  const full = [item("index.html", 1440, 900), item("map.html", 390, 844), item("index.html", 390, 844), item("map.html", 1440, 900)];
  assert.deepEqual(verifyReport(full, spec), { ok: true, expected: 4 });
  // 少一页（比如自由探索页被跳过）：缺的页与张数要点名
  const short = verifyReport([full[0], full[2]], spec);
  assert.equal(short.ok, false);
  assert.equal(short.expected, 4);
  assert.match(short.reason, /截图 2 张，清单应有 4 张/);
  assert.match(short.reason, /map\.html（2 张）/);
  // 多出来、重复、条目缺字段
  assert.match(verifyReport([...full, item("lab.html", 1440, 900)], spec).reason, /多出 1 张/);
  assert.match(verifyReport([full[0], full[0], full[2], full[3]], spec).reason, /重复/);
  assert.match(verifyReport([full[0], { page: "map.html", size: "1440x900" }, full[2], full[3]], spec).reason, /格式不对/);
  assert.equal(verifyReport([], spec).ok, false, "空报告不算过");
  assert.equal(verifyReport({ length: 4 }, spec).ok, false, "不是数组不算过");
  // 尺寸写成字符串也认（截图报告里就是字符串）
  assert.equal(verifyReport(full, { pages: spec.pages, sizes: ["1440x900", "390x844"] }).ok, true);
});

test("check-full：--out 在 docs/ 之下而没加 --allow-docs 时，起服务之前就拒绝", () => {
  const probe = path.join(ROOT, "docs", "qa-polish-scripts-probe");
  try {
    const r = run("check-full.mjs", ["--out", probe, "--pages", "index.html", "--sizes", "1440x900"]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /--allow-docs/, "要说明怎么确认覆盖\n" + r.out);
    assert.doesNotMatch(r.out, /演示数据：POST/, "没起临时服务就拒绝");
    assert.equal(fs.existsSync(probe), false, "docs/ 之下不该留下任何东西");
    // 加了 --allow-docs 就放行到下一步（尺寸写错 → 截图脚本立刻失败，同样不启动浏览器）
    assert.match(run("check-full.mjs", ["--out", probe, "--allow-docs", "--pages", "index.html", "--sizes", "bogus"]).out, /截图脚本没有跑完/);
  } finally { rm(probe); }
});

test("check-full：临时 vault 副本只带知识内容，不带 _staging（--keep 时可核对）", () => {
  const out = tmpDir("dynabook-polish-out-");
  try {
    const r = run("check-full.mjs", ["--out", out, "--keep", "--pages", "index.html", "--sizes", "bogus"]);
    assert.equal(r.status, 1, r.out);
    const kept = /临时数据目录保留于 (.+)/.exec(r.out);
    assert.ok(kept, "失败时也要说清临时数据目录在哪\n" + r.out);
    const dataDir = kept[1].trim(), vaultDir = path.join(dataDir, "vault");
    try {
      // 种子会往副本里写一条它自己的提案（「乳化剂」笔记的延伸卡），所以 _staging 可能存在；要求里面只有这一条，没有真实的待审提案
      const staging = path.join(vaultDir, "_staging", "proposals.json");
      const proposals = fs.existsSync(staging) ? JSON.parse(fs.readFileSync(staging, "utf8")).proposals : [];
      assert.equal(proposals.length, 1, "_staging 里只有演示种子写的那一条提案（lib/demo-seed.mjs 只提这一条）\n" + JSON.stringify(proposals.map((p) => p.rationale)));
      assert.match(proposals[0].rationale, /乳化/, "确实是种子的那条");
      for (const dir of ["concepts", path.join("_meta", "guide-map.json")]) assert.equal(fs.existsSync(path.join(vaultDir, dir)), true, dir + " 要在");
      assert.equal(countMd(vaultDir), countMd(path.join(ROOT, "vault")), "知识卡片一张不少");
    } finally { rm(dataDir); }
  } finally { rm(out); }
});

test("check-full：参数不认识或缺值时打印用法，不抛堆栈", () => {
  const out = tmpDir("dynabook-polish-out-");
  try {
    assertUsage(run("check-full.mjs", ["--bogus", "--out", out]), "不认识的参数");
    assertUsage(run("check-full.mjs", ["--out"]), "--out 缺值");
    // 服务由本脚本自己起：不接受 --base（给了就是把它当成了截图脚本）
    const base = run("check-full.mjs", ["--base", "http://127.0.0.1:9", "--out", out]);
    assertUsage(base, "--base");
    assert.match(base.out, /--base/, "要点名不认识的那个参数");
    assert.equal(parseFull(["--out", "tmp/qa-check"]).out, path.join(ROOT, "tmp", "qa-check"), "默认输出目录不变");
    assert.equal(parseFull(["--allow-docs"]).allowDocs, true);
    assert.throws(() => parseFull(["--out", path.join(ROOT, "docs", "qa")]), /--allow-docs/);
  } finally { rm(out); }
});

// ---------- qa-shots：不再有危险默认值（tooling-03）、收干净浏览器（tooling-13） ----------

test("qa-shots：--base 与 --out 必须显式给出，缺了就打印用法并以非 0 退出", () => {
  const qa = src("scripts/qa-shots.mjs");
  // 先用源码兜住：只要「默认 5178」「默认 docs/qa」回来，就在真跑之前判失败（不带参数真跑会去截正在运行的真实实例）
  assert.doesNotMatch(qa, /argOf\("--base", "http:\/\/127\.0\.0\.1:5178"\)/);
  assert.doesNotMatch(qa, /argOf\("--out", "docs\/qa"\)/);
  const before = fs.statSync(path.join(ROOT, "docs", "qa", "report.json")).mtimeMs;
  const out = tmpDir("dynabook-polish-out-");
  try {
    assertUsage(run("qa-shots.mjs", []), "两个都没给");
    assertUsage(run("qa-shots.mjs", ["--base", "http://127.0.0.1:9"]), "没给 --out");
    assertUsage(run("qa-shots.mjs", ["--out", out]), "没给 --base");
    assert.equal(fs.statSync(path.join(ROOT, "docs", "qa", "report.json")).mtimeMs, before, "入库的截图报告一个字节没动");
  } finally { rm(out); }
});

test("qa-shots：--out 在 docs/ 之下要加 --allow-docs；参数写错打印用法且不启动浏览器", () => {
  const probe = path.join(ROOT, "docs", "qa-polish-scripts-probe");
  const out = tmpDir("dynabook-polish-out-");
  try {
    const r = run("qa-shots.mjs", ["--base", "http://127.0.0.1:9", "--out", probe]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /--allow-docs/, r.out);
    assert.equal(fs.existsSync(probe), false, "拒绝时不建目录");
    const t0 = Date.now();
    assertUsage(run("qa-shots.mjs", ["--base", "http://127.0.0.1:9", "--out", out, "--bogus"]), "不认识的参数");
    assertUsage(run("qa-shots.mjs", ["--base", "http://127.0.0.1:9", "--out", out, "--sizes", "1440x900,bogus"]), "尺寸写错");
    assertUsage(run("qa-shots.mjs", ["--base", "http://127.0.0.1:9", "--out", out, "--pages", ""]), "页面清单为空");
    assertUsage(run("qa-shots.mjs", ["--base"]), "--base 缺值");
    assert.ok(Date.now() - t0 < 20000, "参数检查在找浏览器之前（找不到调试端口要等 15 秒）");
    assert.equal(fs.existsSync(path.join(out, "report.json")), false);
  } finally { rm(probe); rm(out); }
  assert.equal(needsAllowDocs(path.join(ROOT, "docs", "qa")), true);
  assert.equal(needsAllowDocs(path.join(ROOT, "docs")), true);
  assert.equal(needsAllowDocs(path.join(ROOT, "tmp", "qa-check")), false);
  assert.equal(needsAllowDocs(path.join(ROOT, "docsx", "qa")), false, "只认 docs/ 之内，不认同前缀的目录");
});

test("qa-shots：清单与默认值由 parseArgs 一处给出，check-full 照同一份清单核对张数", () => {
  const a = parseShots(["--base", "http://127.0.0.1:9/", "--out", "tmp/qa-x"]);
  assert.equal(a.base, "http://127.0.0.1:9", "去掉末尾斜杠");
  assert.equal(a.out, path.join(ROOT, "tmp", "qa-x"));
  assert.deepEqual(a.sizes, [{ w: 1440, h: 900 }, { w: 1024, h: 1366 }, { w: 390, h: 844 }]);
  assert.equal(a.pages.length, 16, "默认 16 页（M5 加入 activity.html）");
  assert.ok(a.pages.some((p) => p.endsWith("teacher.html?demo=1")) && a.pages.includes("/lab.html#gravity") && a.pages.includes("/activity.html"), "清单补齐后的 16 页");
  assert.equal(a.pages.filter((p) => p.includes("id=seed-discovery")).length, 1);
  const b = parseShots(["--base", "http://h", "--out", "tmp/qa-x", "--pages", "/guide.html?id=seed-gravity", "--sizes", "390x844", "--wait", "300"]);
  assert.deepEqual(b.pages, ["/guide.html?id=seed-gravity"]);
  assert.deepEqual(b.sizes, [{ w: 390, h: 844 }]);
  assert.equal(b.waitMs, 300);
  assert.equal(b.allowDocs, false);
  assert.equal(parseShots(["--base", "http://h", "--out", path.join(ROOT, "docs", "qa"), "--allow-docs"]).allowDocs, true);
  assert.throws(() => parseShots(["--base", "http://h", "--out", path.join(ROOT, "docs", "qa")]), /--allow-docs/);
  assert.throws(() => parseShots(["--base", "127.0.0.1:5178", "--out", "tmp/qa-x"]), /--base/, "地址要带协议");
});

test("qa-shots：killEdge 把浏览器连同子进程一起结束（Windows 按进程树）", { skip: process.platform !== "win32" }, async () => {
  // 起一个「父进程带一个子进程」的小树代替浏览器：子进程 60 秒后才自己退出
  const script = "const { spawn } = await import('node:child_process'); const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); console.log(c.pid); setTimeout(() => {}, 60000);";
  const parent = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    const childPid = await new Promise((resolve, reject) => {
      let buf = "";
      const timer = setTimeout(() => reject(new Error("小树没有起来")), 8000);
      parent.stdout.on("data", (d) => { buf += d; if (buf.includes("\n")) { clearTimeout(timer); resolve(Number(buf.trim())); } });
      parent.once("error", (e) => { clearTimeout(timer); reject(e); });
    });
    assert.ok(Number.isInteger(childPid) && childPid > 0 && alive(childPid), "子进程在跑");
    let killed = false;
    killEdge({ pid: parent.pid, exitCode: null, kill: () => { killed = true; parent.kill(); } });
    assert.equal(killed, true, "按进程树结束之后仍补一次 kill()");
    for (let i = 0; i < 50 && (alive(childPid) || alive(parent.pid)); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(alive(parent.pid), false, "主进程结束");
    assert.equal(alive(childPid), false, "子进程也要结束，不能留下来占着临时 profile");
  } finally {
    try { spawnSync("taskkill", ["/pid", String(parent.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  }
  assert.doesNotThrow(() => killEdge(null), "没有浏览器时静默");
  // 已经退出的进程（exitCode 已有值）不再按进程树结束，只补一次 kill()；这里用一个不存在的进程号，确保判错也不会伤到别的程序
  let late = 0;
  killEdge({ pid: 999999999, exitCode: 0, kill: () => { late++; } });
  assert.equal(late, 1, "只补一次 kill()");
});

test("qa-shots：开跑前补删以前留下的临时 profile；正在被占着的、别的脚本的目录都不动", { skip: process.platform !== "win32" ? "「被占着的目录改不了名」只在 Windows 上成立" : false }, async () => {
  const root = tmpDir("dynabook-polish-sweep-");
  const mk = (name) => { const d = path.join(root, name); fs.mkdirSync(path.join(d, "Default"), { recursive: true }); fs.writeFileSync(path.join(d, "Default", "a.db"), "x"); return d; };
  const ago = (d, min) => { const t = new Date(Date.now() - min * 60 * 1000); fs.utimesSync(d, t, t); };
  const stale = mk("dynabook-qa-old1"), claimed = mk("dynabook-qa-.gone-old2"), fresh = mk("dynabook-qa-new1"), other = mk("dynabook-rehearse-edge-old3"), busy = mk("dynabook-qa-old4");
  for (const d of [stale, claimed, other, busy]) ago(d, 10);
  // 「正在被占着」：另一个进程打开着里面的文件（像运行中的浏览器）
  const holder = spawn(process.execPath, ["-e", "const fs = require('node:fs'); const fd = fs.openSync(process.argv[1], 'r+'); process.stdout.write('open'); setTimeout(() => {}, 20000);", path.join(busy, "Default", "a.db")], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    await new Promise((resolve, reject) => { holder.stdout.on("data", resolve); holder.once("error", reject); });
    assert.equal(sweepStaleProfiles(root), 2, "两个没人用的旧目录被清掉");
    assert.equal(fs.existsSync(stale), false);
    assert.equal(fs.existsSync(claimed), false, "上次改了名却没删成的也清掉");
    assert.equal(fs.existsSync(fresh), true, "5 分钟内的不动（可能是别的窗口正在跑）");
    assert.equal(fs.existsSync(other), true, "别的脚本的目录不动");
    assert.equal(fs.existsSync(path.join(busy, "Default", "a.db")), true, "被占着的目录连里面的文件都不动");
    assert.equal(sweepStaleProfiles(root), 0, "没有可清的了");
    // 彩排脚本的 profile 是另一个前缀：由它自己带着前缀来调
    assert.equal(sweepStaleProfiles(root, Date.now(), "dynabook-rehearse-edge-"), 1, "只认自己那个前缀");
    assert.equal(fs.existsSync(other), false);
    assert.equal(fs.existsSync(busy), true, "被占着的仍然不动");
    assert.match(src("scripts/demo-rehearse.mjs"), /sweepStaleProfiles\(os\.tmpdir\(\), Date\.now\(\), PROFILE_PREFIX\)/, "彩排开跑前也补删");
  } finally {
    holder.kill();
    await new Promise((r) => setTimeout(r, 300));
    rm(root);
  }
});

test("qa-shots：正常结束、异常、Ctrl+C、未捕获异常都会收掉浏览器与临时 profile（源码）", () => {
  const qa = src("scripts/qa-shots.mjs");
  assert.match(qa, /process\.on\("SIGINT", /, "Ctrl+C 有收尾");
  assert.match(qa, /\} finally \{\s*await cleanup\(\);/, "抛异常也走收尾");
  // exit 处理（未捕获异常也走它）与 Ctrl+C 共用的同步收尾：先按进程树结束浏览器，再删 profile
  const exitBody = exitHandlerBody(qa);
  assert.ok(exitBody, "注册了 exit 收尾");
  assert.match(exitBody, /killEdge\(/);
  assert.match(exitBody, /profileDir/, "exit 处理里要删临时 profile");
  const cleanupBody = arrowBody(qa, "cleanup");
  assert.ok(cleanupBody, "找得到异步收尾函数");
  assert.match(cleanupBody, /killEdge\(edge\)[\s\S]*profileDir/, "先结束浏览器，再删 profile");
});

// ---------- demo-rehearse：Key 不进临时目录（tooling-02）、全路径清理 ----------

test("demo-rehearse：临时数据目录里只有语言设置，没有 Key；vault 副本不带 _staging", () => {
  const oldKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "测试用的假值";
  let tmp = null;
  try {
    tmp = prepareTempEnv("en");
    const cfgFile = path.join(tmp.dataDir, "config.json");
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgFile, "utf8")), { lang: "en" }, "配置只写语言一项");
    assert.doesNotMatch(fs.readFileSync(cfgFile, "utf8"), /key|token|sk-/i, "文件里没有任何密钥字段");
    assert.equal(fs.readdirSync(tmp.dataDir).sort().join(","), ["config.json", "vault"].sort().join(","), "数据目录里只有配置与 vault 副本");
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "MINIMAX_API_KEY", "DEEPSEEK_API_KEY", "DYNA_API_KEY", "DYNA_LAN"]) assert.equal(k in tmp.env(), false, k + " 不传给临时服务");
    assert.equal(tmp.env().DYNA_DATA_DIR, tmp.dataDir);
    assert.equal(tmp.env().DYNA_VAULT_DIR, tmp.vaultDir);
    // vault 副本：知识内容齐、真实的待审提案不在；演示种子要写提案时目录自己会建出来
    assert.equal(fs.existsSync(path.join(tmp.vaultDir, "_staging")), false, "_staging 不复制");
    assert.equal(countMd(tmp.vaultDir), countMd(path.join(ROOT, "vault")), "知识卡片一张不少");
    assert.equal(fs.existsSync(path.join(tmp.vaultDir, "_meta", "guide-map.json")), true);
    const seed = spawnSync(process.execPath, [path.join(ROOT, "scripts", "seed-demo.mjs")], { cwd: ROOT, env: tmp.env(), encoding: "utf8", timeout: 60000 });
    assert.equal(seed.status, 0, seed.stderr);
    assert.equal(fs.existsSync(path.join(tmp.vaultDir, "_staging", "proposals.json")), true, "种子写的提案落在副本里（目录按需建出）");
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgFile, "utf8")), { lang: "en" }, "种子跑完配置里仍然只有语言");
  } finally {
    if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = oldKey;
    if (tmp) rm(tmp.dataDir);
  }
});

test("demo-rehearse：不再读真实的 data/；任何一条退出路径都清理临时目录（源码）", () => {
  const dr = src("scripts/demo-rehearse.mjs");
  assert.doesNotMatch(dr, /"data",\s*"config\.json"/, "不再拼出真实配置文件的路径");
  assert.doesNotMatch(dr, /data[\\/]config\.json/, "连提示文字里也不再让人去找真实配置");
  assert.match(dr, /process\.on\("SIGINT", /, "Ctrl+C 有收尾");
  assert.match(dr, /\} finally \{\s*await cleanup\(\);/, "抛异常也走收尾");
  // exit 处理（未捕获异常也走它）与 Ctrl+C 共用的同步收尾：不只结束进程，还要删临时目录
  const exitBody = exitHandlerBody(dr);
  assert.ok(exitBody, "注册了 exit 收尾");
  assert.match(exitBody, /killTree\(/);
  assert.match(exitBody, /removeDir\(dataDir/, "exit 处理里要删临时数据目录");
  const cleanupBody = arrowBody(dr, "cleanup");
  assert.ok(cleanupBody, "找得到异步收尾函数");
  assert.match(cleanupBody, /dataDir[\s\S]*profileDir/, "数据目录与浏览器 profile 都删");
});

test("demo-rehearse：--check 不把漫游本当可预开的课堂笔记本", async () => {
  // 假的接口：地图有内容、服务在演示态；笔记本列表按参数给
  const fakeFetch = (notebooks) => async (url) => {
    const body = String(url).endsWith("/api/notebooks") ? notebooks
      : String(url).endsWith("/api/graph") ? { nodes: [{ id: "a" }], reviewQueue: { items: [{}] }, recentEvidence: [{}] }
      : { mockLocked: true, demoActive: false, hasKey: false };
    return { ok: true, status: 200, json: async () => body };
  };
  const roam = await checkReadiness("http://h", fakeFetch([{ id: "r1", title: "漫游", mode: "roam", guide: null }]));
  const row = roam.rows.find((r) => r.name === "有可预开的课堂笔记本");
  assert.equal(row.ok, false, "只有漫游本时不算有");
  assert.match(row.detail, /新建一本/, "给出下一步");
  assert.equal(roam.ok, false);
  const mixed = await checkReadiness("http://h", fakeFetch([{ id: "r1", title: "漫游", mode: "roam", guide: null }, { id: "n1", title: "月亮", mode: null, guide: null }]));
  assert.equal(mixed.rows.find((r) => r.name === "有可预开的课堂笔记本").detail, "月亮", "漫游本不被列进可预开的名单");
});

test("demo-rehearse：参数缺值时打印用法，不给技术报错", () => {
  assertUsage(run("demo-rehearse.mjs", ["--out"]), "--out 缺值");
  assertUsage(run("demo-rehearse.mjs", ["--lang"]), "--lang 缺值");
  assert.throws(() => parseRehearse(["--shots"]), /用法/);
});

// ---------- eval-golden：--live 的数字说准（tooling-04） ----------

test("eval-golden：live 的判定只看「引导课追问有没有拿到回复」，失败项记状态码", () => {
  assert.deepEqual(judgeLiveReply({ status: 200, data: { text: "你猜一猜。", sources: ["a", "b"], model: "x" } }), { replied: true, status: 200, textLen: 5, sources: 2 });
  assert.deepEqual(judgeLiveReply({ status: 200, data: { text: "   \n" } }), { replied: false, status: 200, textLen: 0, sources: 0 }, "空白文本不算回复");
  assert.deepEqual(judgeLiveReply({ status: 500, data: { error: "x" } }), { replied: false, status: 500, textLen: 0, sources: 0 }, "服务器报错要记下状态码");
  assert.deepEqual(judgeLiveReply({ status: 0, data: null, error: "请求超时" }), { replied: false, status: 0, error: "请求超时", textLen: 0, sources: 0 }, "请求本身失败也要留下原因");
  assert.deepEqual(judgeLiveReply({ status: 200, data: null }), { replied: false, status: 200, textLen: 0, sources: 0 });
  // 没Key可用 → 2（没跑成）；全部拿到回复 → 0；有没拿到的 → 1
  assert.equal(liveExitCode({ skipped: true }), 2);
  assert.equal(liveExitCode({ skipped: false, replied: 20, questions: 20 }), 0);
  assert.equal(liveExitCode({ skipped: false, replied: 19, questions: 20 }), 1);
});

test("eval-golden：--live 的报告与输出写明「拿到回复」而不是「通过」，没 Key 时非 0 退出（源码）", () => {
  const ev = src("scripts/eval-golden.mjs");
  assert.match(ev, /liveExitCode\(/, "退出码走同一个判定");
  assert.match(ev, /criterion:/, "报告里写明判定口径");
  assert.doesNotMatch(ev, /live 评测：\$\{report\.passed\}\/\$\{report\.questions\} 成功/, "不再写「成功」");
});

test("eval-golden：参数不认识或缺值时打印用法，不悄悄跑一遍", () => {
  const out = tmpDir("dynabook-polish-out-");
  try {
    const file = path.join(out, "e.json");
    const r = run("eval-golden.mjs", ["--bogus", "--out", file]);
    assertUsage(r, "不认识的参数");
    assert.equal(fs.existsSync(file), false, "参数不对就不跑评测");
    assertUsage(run("eval-golden.mjs", ["--out"]), "--out 缺值");
  } finally { rm(out); }
});

// ---------- 三个脚本复制 vault 时只带知识内容（tooling-12） ----------

test("check-full / demo-rehearse / eval-golden 复制 vault 时只带知识内容，不整库复制", () => {
  for (const f of ["scripts/check-full.mjs", "scripts/demo-rehearse.mjs", "scripts/eval-golden.mjs"]) {
    const s = src(f);
    assert.doesNotMatch(s, /cpSync\(\s*path\.join\(ROOT, "vault"\)\s*,/, f + "：不整库复制");
    assert.match(s, /"concepts", "method", "misconceptions", "_meta"/, f + "：按知识目录复制");
  }
  // 调用方与被调用方的参数要对上：check-full 显式给出 --base 与 --out
  const full = src("scripts/check-full.mjs");
  assert.match(full, /"--base", base, "--out", OUT/);
});

// ---------- lint-vault：门槛是 0 错 0 警（tooling-20） ----------

test("lint-vault：有警告也算不过（门槛是 0 错 0 警）", () => {
  assert.equal(exitCodeOf([]), 0);
  assert.equal(exitCodeOf([{ level: "error" }]), 1);
  assert.equal(exitCodeOf([{ level: "warn" }]), 1, "只有警告也不过");
  const clean = vaultCopy(), warn = vaultCopy();
  try {
    const ok = run("lint-vault.mjs", [], { DYNA_VAULT_DIR: clean });
    assert.equal(ok.status, 0, ok.out);
    assert.match(ok.out, /通过：0 个错误，0 个警告/);
    // 给一张卡的正文加一条指向自己的链接：校验器把它记成警告
    fs.appendFileSync(path.join(warn, "concepts", "physics", "phy.grav.distance_inverse_square.md"), "\n\n[[phy.grav.distance_inverse_square]]\n");
    const r = run("lint-vault.mjs", [], { DYNA_VAULT_DIR: warn });
    assert.match(r.out, /self_wikilink/, "确实造出了一条警告\n" + r.out);
    assert.equal(r.status, 1, "有警告要以非 0 退出\n" + r.out);
    assert.match(r.out, /1 个警告/);
  } finally { rm(clean); rm(warn); }
});

test("这几个脚本的命令行输出里不写颜色码", () => {
  for (const f of SCRIPTS) assert.doesNotMatch(src(f), /\\u001b|\\x1b\[/, f);
});
