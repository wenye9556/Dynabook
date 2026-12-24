// HS-7：只读回放端点（不写证据/演示态/档案/笔记本）；前端回放兜底入口与文案齐全。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mockTurnLines } from "../lib/mock.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer(); srv.once("error", reject);
  srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});
const snap = (dir) => {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p).replace(/\\/g, "/")] = fs.readFileSync(p).toString("base64");
    }
  };
  walk(dir); return out;
};

test("mockTurnLines：纯函数返回 ops，开场带 see/plan/progress 与剧本", () => {
  const ops = mockTurnLines({ trigger: "start" }, "zh", { purpose: "月亮为什么不会掉下来", log: [], plan: null });
  assert.equal(ops[0].op, "see");
  assert.equal(ops[1].op, "plan");
  assert.ok(ops.some((o) => o.op === "write") || ops.some((o) => o.op === "ellipse") || ops.some((o) => o.op === "draw"), "剧本里有可绘动作");
});

test("POST /api/demo/replay：只读（不改证据/演示态/档案/笔记本），返回可用 ops", async () => {
  const fake = http.createServer((req, res) => { res.writeHead(500, { "Content-Type": "application/json" }); res.end('{"error":"boom"}'); });
  const fakePort = await freePort();
  await new Promise((r) => fake.listen(fakePort, "127.0.0.1", r));
  const dataDir = tmp("dynabook-fb-data-"), vaultDir = tmp("dynabook-fb-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(vaultDir, dir), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({
    provider: "custom", effort: "low", speed: "fast", lang: "zh",
    keys: { custom: "test-key" }, models: { custom: "fake-model" }, baseURLs: { custom: `http://127.0.0.1:${fakePort}` },
  }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { out += d; });
  try {
    let up = false;
    for (let i = 0; i < 75 && !up; i++) { try { up = (await fetch(base + "/api/config", { signal: AbortSignal.timeout(1500) })).ok; } catch {} if (!up) await wait(200); }
    assert.ok(up, "服务就绪：" + out.slice(0, 200));
    const nb = await (await fetch(base + "/api/notebooks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lang: "zh", title: "兜底测试", purpose: "月亮为什么不会掉下来" }) })).json();
    const before = snap(dataDir);
    const r = await fetch(base + "/api/demo/replay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notebookId: nb.id, trigger: "start", lang: "zh" }) });
    assert.equal(r.status, 200);
    const data = await r.json();
    assert.ok(Array.isArray(data.ops) && data.ops.length >= 3, "返回 ops 列表");
    assert.equal(data.ops[0].op, "see");
    assert.ok(data.ops.some((o) => o.op === "plan"), "开场含 plan");
    assert.ok(data.ops.some((o) => ["write", "ellipse", "path", "draw", "arrow"].includes(o.op)), "含可绘动作");
    const after = snap(dataDir);
    assert.deepEqual(after, before, "回放端点不写任何文件（证据/演示态/档案/笔记本都不变）");
    assert.equal(fs.existsSync(path.join(dataDir, "demo.json")), false, "不创建 demo.json");
    // 非 start 的剧本也能取
    const r2 = await fetch(base + "/api/demo/replay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notebookId: nb.id, trigger: "ask", lang: "zh" }) });
    const d2 = await r2.json();
    assert.ok(Array.isArray(d2.ops) && d2.ops[0].op === "see", "ask 回放以 see 开头");
    assert.match(d2.ops[0].text, /演示回放|回放/, "see 行如实说明是演示回放");
  } finally {
    child.kill(); await wait(250);
    try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    fake.close();
    for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  }
});

test("前端：回放兜底入口、横幅、回到真实、中英文案齐全", () => {
  const app = fs.readFileSync(path.join(ROOT, "public/app.js"), "utf8");
  const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
  const i18n = fs.readFileSync(path.join(ROOT, "public/i18n.js"), "utf8");
  assert.match(app, /\/api\/demo\/replay/);
  assert.match(app, /async function runReplay\(/);
  assert.match(app, /if \(nb\.replay\) return replayTurn\(trigger\)/);
  assert.match(app, /btnReplay"\)\.classList\.remove\("hidden"\)/, "8s 后显示「看演示回放」");
  assert.match(html, /id="replayWarn"/);
  assert.match(html, /id="btnReplayExit"/);
  assert.match(html, /id="btnReplay"/);
  for (const k of ["replayBtn", "replayExit", "stReplay", "replayFail", "replayWarn"]) {
    assert.ok(new RegExp(`\\b${k}: "`).test(i18n), `i18n 有 ${k}`);
  }
  assert.match(i18n, /replayWarn: "[^"]*不读你写的字/, "横幅明说不读字");
  assert.match(i18n, /replayWarn: "[^"]*does not read what you write/, "英文横幅同样明说");
});
