// 打磨轮 · lib/store.mjs 的 writeJson（笔记本 / 档案 / 配置 / 演示态的公共落盘出口）在 Windows 上的存盘可靠性。
// 现场：writeJson 是「写 .tmp 再改名覆盖」。别的进程（杀毒、同步客户端、别的测试）正好在读目标文件时，改名会以 EPERM 失败
// （本机实测约八成），一次笔记本保存或档案更新就这样丢了。这里用三种办法复现与验证：
//   ① 进程内临时替换 fs.renameSync / fs.copyFileSync，模拟「前 N 次被占用」「一直被占用」「退一步也不行」「别的错误」；
//   ② 真的起一个子进程不停地读目标文件（真实的 Windows 文件占用语义），同时在进程内连续存盘、经真实服务连续保存；
//   ③ 普通路径不回归：内容与格式不变、读得回、不留 .tmp。
// 数据目录在导入 lib/ 之前指到临时目录，不碰真实的 data/；服务用临时数据目录 + vault 副本 + 随机端口，不碰 5178。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const rm = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PROBE = tmp("dynabook-store-write-");
process.env.DYNA_DATA_DIR = PROBE;   // 必须在导入 lib/ 之前
process.env.DYNA_VAULT_DIR = tmp("dynabook-store-write-vault-");
delete process.env.DEEPSEEK_API_KEY; delete process.env.DYNA_API_KEY;
const { writeJson, readJson } = await import(pathToFileURL(path.join(ROOT, "lib", "store.mjs")).href);

// 「暂时被占用」类的报错，形状照 Node 真实抛出的来（带 code 与 syscall）
const busy = (code) => Object.assign(new Error(`${code}: operation not permitted, rename 'x.json.tmp' -> 'x.json'`), { code, syscall: "rename" });
// 临时替换 fs 上的某个同步方法：impl(args, orig, n) 自己决定是抛错还是转交原方法（n 是第几次调用）；返回 { 运行结果, 调用次数 }
function patch(name, impl, run) {
  const orig = fs[name];
  let calls = 0;
  fs[name] = (...args) => { calls++; return impl(args, orig, calls); };
  try { return { out: run(), calls }; } finally { fs[name] = orig; }
}
const toOrig = (args, orig) => orig(...args);
const noTmp = (file) => assert.equal(fs.existsSync(file + ".tmp"), false, "不留 .tmp");
const freshFile = () => {
  const file = path.join(PROBE, `n${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(file, '{"old":true}', "utf8");
  return file;
};
// 起一个子进程不停地读这几个文件（读到被 kill 为止）；等它报「ready」再往下
function startReader(files, t) {
  const child = spawn(process.execPath, ["-e", "const fs=require('fs');const files=process.argv.slice(1);process.stdout.write('ready');for(;;){for(const f of files){try{fs.readFileSync(f)}catch{}}}", ...files], { stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  return new Promise((resolve) => child.stdout.once("data", () => resolve(child)));
}

test("writeJson：普通路径不回归——内容与格式（两空格缩进）不变、读得回、不留 .tmp；目标文件还不存在时照样能存", () => {
  const file = freshFile();
  writeJson(file, { b: 1, a: [1, 2] });
  assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify({ b: 1, a: [1, 2] }, null, 2));
  assert.deepEqual(readJson(file), { b: 1, a: [1, 2] });
  noTmp(file);
  const born = file + ".new.json";
  writeJson(born, { first: true });
  assert.deepEqual(readJson(born), { first: true });
  noTmp(born);
});

test("writeJson：改名前 3 次被占用（EPERM / EBUSY / ENOTEMPTY 各一遍）后成功——不抛错、内容正确、不留 .tmp", () => {
  for (const code of ["EPERM", "EBUSY", "ENOTEMPTY"]) {
    const file = freshFile();
    const { calls } = patch("renameSync", (args, orig, n) => { if (n <= 3) throw busy(code); return toOrig(args, orig); }, () => writeJson(file, { ok: code }));
    assert.equal(calls, 4, `${code}：第 4 次改名成功`);
    assert.deepEqual(readJson(file), { ok: code }, `${code}：存进去的是新内容`);
    noTmp(file);
  }
});

test("writeJson：改名一直被占用——退一步覆盖写成功，内容正确、不留 .tmp，总共几百毫秒内完成", () => {
  const file = freshFile();
  const t0 = Date.now();
  const rename = patch("renameSync", () => { throw busy("EPERM"); }, () => {
    const copy = patch("copyFileSync", toOrig, () => writeJson(file, { saved: true }));
    assert.ok(copy.calls >= 1, "确实退一步把 .tmp 的内容覆盖写进了目标文件");
  });
  const elapsed = Date.now() - t0;
  assert.ok(rename.calls > 1, `被占用时不止试一次（试了 ${rename.calls} 次）`);
  assert.ok(rename.calls <= 8, `重试有上限（试了 ${rename.calls} 次）`);
  assert.deepEqual(readJson(file), { saved: true });
  noTmp(file);
  assert.ok(elapsed < 800, `总时长控制在几百毫秒内（实测 ${elapsed}ms）`);
});

test("writeJson：改名与覆盖写都不行——抛错，目标文件逐字节不变、没有被清空；退一步确实试过", () => {
  const file = freshFile(), before = fs.readFileSync(file);
  patch("renameSync", () => { throw busy("EPERM"); }, () => {
    const copy = patch("copyFileSync", () => { throw busy("EBUSY"); }, () => assert.throws(() => writeJson(file, { gone: true })));
    assert.ok(copy.calls >= 1, "改名用尽之后试过覆盖写");
  });
  assert.ok(fs.readFileSync(file).equals(before), "原文件逐字节不变");
  assert.deepEqual(readJson(file), { old: true }, "原文件读得回来，没有被删成空");
});

test("writeJson：不是「被占用」的错误立刻抛——不重试，也不退一步", () => {
  const file = freshFile(), before = fs.readFileSync(file);
  patch("renameSync", () => { throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" }); }, () => {
    const copy = patch("copyFileSync", toOrig, () => assert.throws(() => writeJson(file, { x: 1 }), { code: "ENOENT" }));
    assert.equal(copy.calls, 0, "没有退一步");
  });
  assert.equal(fs.readFileSync(file).equals(before), true);
  const { calls } = patch("renameSync", (args, orig, n) => { if (n === 1) throw busy("EPERM"); return toOrig(args, orig); }, () => writeJson(file, { y: 1 }));
  assert.equal(calls, 2, "对照：被占用的错误会重试");
});

test("writeJson：别的进程正在读目标文件时（真实并发）连续存 20 次全部成功，内容正确、不留 .tmp", async (t) => {
  const file = path.join(PROBE, "concurrent.json");
  writeJson(file, { i: -1 });
  await startReader([file], t);
  const errors = [];
  for (let i = 0; i < 20; i++) {
    try { writeJson(file, { i }); } catch (e) { errors.push(`${e.code || e.message}`); }
  }
  assert.deepEqual(errors, [], "一次都没失败（原先在 Windows 上大约八成会以 EPERM 失败）");
  assert.deepEqual(readJson(file), { i: 19 });
  noTmp(file);
});

// ---------- 真起服务：经真实接口保存 ----------
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
const post = async (base, urlPath, method, body) => {
  const res = await fetch(base + urlPath, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
};

test("真起服务：别的进程不停读档案与笔记本文件时，经接口连续保存 40 次全部成功", async (t) => {
  const dataDir = tmp("dynabook-store-write-srv-"), vaultDir = tmp("dynabook-store-write-srv-vault-");
  t.after(() => { rm(dataDir); rm(vaultDir); });
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => { if (child.exitCode === null) { child.kill(); await wait(200); child.kill(); } });
  let out = "";
  child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { out += d; });
  for (let i = 0; i < 75 && !out.includes("已启动"); i++) await wait(200);
  assert.ok(out.includes("已启动"), "服务就绪：" + out.slice(0, 200));

  await post(base, "/api/profile", "POST", { text: "原来的档案" });
  const nb = (await post(base, "/api/notebooks", "POST", { purpose: "存盘测试", lang: "zh" })).data;
  assert.ok(nb?.id, "笔记本建好了");
  // 读取方：杀毒 / 同步客户端的替身，不停地读这两个文件
  await startReader([path.join(dataDir, "profile.json"), path.join(dataDir, "notebooks", nb.id + ".json")], t);

  const failed = [];
  for (let i = 0; i < 20; i++) {
    const saveNb = await post(base, `/api/notebooks/${nb.id}`, "PUT", { pageIndex: i });
    if (saveNb.status !== 200) failed.push(`笔记本第 ${i} 次：HTTP ${saveNb.status} ${JSON.stringify(saveNb.data).slice(0, 80)}`);
    const saveProfile = await post(base, "/api/profile", "POST", { text: `档案 ${i}` });
    if (saveProfile.status !== 200) failed.push(`档案第 ${i} 次：HTTP ${saveProfile.status} ${JSON.stringify(saveProfile.data).slice(0, 80)}`);
  }
  assert.deepEqual(failed, [], "40 次保存全部成功");
  const book = await (await fetch(base + `/api/notebooks/${nb.id}`, { signal: AbortSignal.timeout(10000) })).json();
  assert.equal(book.pageIndex, 19, "笔记本存的是最后一次的内容");
  assert.equal(fs.existsSync(path.join(dataDir, "notebooks", nb.id + ".json.tmp")), false, "笔记本没有留下 .tmp");
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, "profile.json"), "utf8")).text, "档案 19", "档案存的是最后一次的内容");
  assert.equal(fs.existsSync(path.join(dataDir, "profile.json.tmp")), false, "档案没有留下 .tmp");
});

// ---------- writeJsonAtomic（lib/config.mjs：笔记 / 任务 / 头像外的档案历史 / 掌握度历史 / 备份都走它）----------
// 与 writeJson 同一种「写 .tmp 再改名」，必须同样经得住被占用；对外行为（两空格缩进 + 结尾换行）不变
const { writeJsonAtomic } = await import(pathToFileURL(path.join(ROOT, "lib", "config.mjs")).href);
const ATOMIC_DIR = tmp("dynabook-store-atomic-");
const atomicFile = () => {
  const file = path.join(ATOMIC_DIR, `a${Math.random().toString(36).slice(2)}.json`);
  writeJsonAtomic(file, { old: true });   // 目标文件先存在，才谈得上「被占用」与「原文件不变」
  return file;
};
const noAtomicTmp = (file) => assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((n) => n.startsWith(path.basename(file) + ".") && n.endsWith(".tmp")), [], "不留 .tmp");

test("writeJsonAtomic：改名前 3 次被占用（EPERM / EBUSY / ENOTEMPTY 各一遍）后成功——不抛错、内容与格式不变、不留 .tmp", () => {
  for (const code of ["EPERM", "EBUSY", "ENOTEMPTY"]) {
    const file = atomicFile();
    const { calls } = patch("renameSync", (args, orig, n) => { if (n <= 3) throw busy(code); return toOrig(args, orig); }, () => writeJsonAtomic(file, { ok: code }));
    assert.equal(calls, 4, `${code}：第 4 次改名成功`);
    assert.equal(fs.readFileSync(file, "utf8"), JSON.stringify({ ok: code }, null, 2) + "\n", `${code}：内容与格式不变`);
    noAtomicTmp(file);
  }
});

test("writeJsonAtomic：改名一直被占用——退一步覆盖写成功，内容正确、不留 .tmp", () => {
  const file = atomicFile();
  const rename = patch("renameSync", () => { throw busy("EPERM"); }, () => {
    const copy = patch("copyFileSync", toOrig, () => writeJsonAtomic(file, { saved: true }));
    assert.ok(copy.calls >= 1, "确实退一步把 .tmp 的内容覆盖写进了目标文件");
  });
  assert.ok(rename.calls > 1 && rename.calls <= 8, `重试有上限（试了 ${rename.calls} 次）`);
  assert.deepEqual(readJson(file), { saved: true });
  noAtomicTmp(file);
});

test("writeJsonAtomic：改名与覆盖写都不行——抛错，原文件逐字节不变、没有被清空", () => {
  const file = atomicFile(), before = fs.readFileSync(file);
  patch("renameSync", () => { throw busy("EPERM"); }, () => {
    const copy = patch("copyFileSync", () => { throw busy("EBUSY"); }, () => assert.throws(() => writeJsonAtomic(file, { gone: true })));
    assert.ok(copy.calls >= 1, "改名用尽之后试过覆盖写");
  });
  assert.ok(fs.readFileSync(file).equals(before), "原文件逐字节不变");
  assert.deepEqual(readJson(file), { old: true }, "原文件读得回来");
});

test("writeJsonAtomic：不是「被占用」的错误立刻抛，不重试也不退一步；别的进程正在读时连续写 20 次全部成功", async (t) => {
  const file = atomicFile(), before = fs.readFileSync(file);
  patch("renameSync", () => { throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" }); }, () => {
    const copy = patch("copyFileSync", toOrig, () => assert.throws(() => writeJsonAtomic(file, { x: 1 }), { code: "ENOENT" }));
    assert.equal(copy.calls, 0, "没有退一步");
  });
  assert.ok(fs.readFileSync(file).equals(before));
  const other = path.join(ATOMIC_DIR, "concurrent.json");
  writeJsonAtomic(other, { i: -1 });
  await startReader([other], t);
  const errors = [];
  for (let i = 0; i < 20; i++) {
    try { writeJsonAtomic(other, { i }); } catch (e) { errors.push(`${e.code || e.message}`); }
  }
  assert.deepEqual(errors, [], "一次都没失败");
  assert.deepEqual(readJson(other), { i: 19 });
  noAtomicTmp(other);
});

process.on("exit", () => { rm(PROBE); rm(process.env.DYNA_VAULT_DIR); rm(ATOMIC_DIR); });
