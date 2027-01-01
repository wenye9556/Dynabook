// r7/tunnel-resilience · 公网隧道自动重连 + serveo 节流按真实访客 IP 隔离
// 全部使用临时 DYNA_DATA_DIR 与内存假进程，不真连 serveo、不碰真实 data/。
import assert from "node:assert/strict";
import test, { after } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-tunnel-res-"));
process.env.DYNA_DATA_DIR = scratch;
process.env.DYNA_VAULT_DIR = path.join(scratch, "vault");
process.env.DYNA_LAN = "1";
after(() => {
  delete process.env.DYNA_LAN;
  try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
});

const { lanGate, lanCode, clientIp } = await import("../lib/lan.mjs");
const { createTunnelSupervisor, backoffMs } = await import("../scripts/start-tunnel.mjs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 定时器在并发负载下会被推迟，固定 sleep 容易假红：等到条件成立或超时为止。
async function until(fn, timeoutMs = 3000, stepMs = 10) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await wait(stepMs);
  }
  return Boolean(fn());
}

function fakeReq({ host = "abc-123-4-34-171.serveousercontent.com", remote = "127.0.0.1", headers = {}, body = null, method } = {}) {
  return {
    socket: { remoteAddress: remote },
    headers: { host, ...headers },
    method: method || (body !== null ? "POST" : "GET"),
    async *[Symbol.asyncIterator]() { if (body !== null) yield Buffer.from(body); },
  };
}
function fakeRes() {
  return {
    status: 0, headers: {}, body: "", text: "",
    writeHead(s, h = {}) { this.status = s; this.headers = h; return this; },
    end(s = "") { this.body = String(s); this.text = String(s); return this; },
  };
}

test("clientIp：隧道下无 CF 头时回退 serveo 覆盖写入的 x-real-ip / x-forwarded-for，非隧道一律不信转发头", () => {
  process.env.DYNA_PUBLIC_HOST = "abc-123-4-34-171.serveousercontent.com";
  assert.equal(clientIp(fakeReq({ headers: { "x-real-ip": "198.51.100.7", "cf-connecting-ip": "203.0.113.5" } })), "203.0.113.5");
  assert.equal(clientIp(fakeReq({ headers: { "x-real-ip": "198.51.100.7" } })), "198.51.100.7");
  assert.equal(clientIp(fakeReq({ headers: { "x-forwarded-for": "198.51.100.8, 10.0.0.1" } })), "198.51.100.8");
  assert.equal(clientIp(fakeReq({ headers: { "x-real-ip": "not-an-ip", "x-forwarded-for": "<script>" } })), "127.0.0.1");
  assert.equal(clientIp(fakeReq({ headers: { "x-real-ip": "198.51.100.7", "x-forwarded-for": "198.51.100.8" } })), "198.51.100.7");
  // 非隧道 Host：即使带 x-real-ip / x-forwarded-for 也只用连接对端地址
  assert.equal(clientIp(fakeReq({ host: "localhost:5179", headers: { "x-real-ip": "198.51.100.7", "x-forwarded-for": "198.51.100.8" } })), "127.0.0.1");
});

test("隧道节流隔离：访客 A 连错 5 次只锁 A 自己，访客 B 仍能立刻用正确口令登录；登录页带防连点反馈", async () => {
  process.env.DYNA_PUBLIC_HOST = "abc-123-4-34-171.serveousercontent.com";
  const code = lanCode();
  const wrong = (code[0] === "9" ? "8" : "9") + code.slice(1);
  const url = new URL("https://abc-123-4-34-171.serveousercontent.com/__login");
  for (let i = 0; i < 5; i++) {
    const r = fakeRes();
    await lanGate(fakeReq({ body: "code=" + wrong, headers: { "x-real-ip": "203.0.113.201" } }), r, url);
    assert.match(r.text, /口令不对 \/ Wrong passcode/);
  }
  const locked = fakeRes();
  await lanGate(fakeReq({ body: "code=" + code, headers: { "x-real-ip": "203.0.113.201" } }), locked, url);
  assert.match(locked.text, /5 分钟后再试/, "A 连错 5 次后连自己正确口令也被暂时锁");

  const b = fakeRes();
  await lanGate(fakeReq({ body: "code=" + code, headers: { "x-real-ip": "203.0.113.202" } }), b, url);
  assert.equal(b.status, 303, "B 不受 A 影响，直接登录成功");
  assert.match(String(b.headers["Set-Cookie"]), /dyna_lan=/);

  const page = fakeRes();
  await lanGate(fakeReq({ headers: { "x-real-ip": "203.0.113.203" } }), page, new URL("https://abc-123-4-34-171.serveousercontent.com/"));
  assert.match(page.text, /正在进入，请稍候… \/ Opening…/, "登录页带防连点等待文案");
});

// ---------------- 假进程监督器 ----------------
class FakeChild extends EventEmitter {
  constructor(kind, argv, opts) {
    super(); this.kind = kind; this.argv = argv; this.opts = opts;
    this.stdout = new EventEmitter(); this.stderr = new EventEmitter();
    this.killed = false;
  }
  kill() {
    if (this.killed) return;
    this.killed = true;
    queueMicrotask(() => { this.exited = true; this.emit("exit", null, "SIGTERM"); });
  }
  crash(code = 1) { this.exited = true; this.emit("exit", code, null); }
  emitOut(s) { this.stdout.emit("data", Buffer.from(s)); }
}

function makeFakeWorld() {
  const children = [];
  const spawnImpl = (cmd, args, opts) => {
    const kind = args.includes("server.mjs") ? "server" : "ssh";
    const c = new FakeChild(kind, args, opts);
    children.push(c);
    return c;
  };
  return { children, spawnImpl, ssh: () => children.filter((c) => c.kind === "ssh"), srv: () => children.filter((c) => c.kind === "server") };
}

test("监督器：隧道 255 断开绝不杀掉本机服务；重连拿到同域名沿用旧服务，换域名才切换白名单重启服务", async () => {
  const w = makeFakeWorld();
  const logs = [];
  const sup = createTunnelSupervisor({
    spawnImpl: w.spawnImpl, log: (s) => logs.push(s), logErr: (s) => logs.push(s), stdoutWrite: () => {},
    backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 500,
  });
  try {
    assert.equal(w.ssh().length, 1);
    const h1 = "one-111-4-34-171.serveousercontent.com";
    w.ssh()[0].emitOut("公网地址：https://" + h1 + "\r\n");
    await wait(30);
    assert.equal(w.srv().length, 1, "拿到 URL 后启动本机服务");
    assert.equal(w.srv()[0].opts.env.DYNA_PUBLIC_HOST, h1);
    assert.equal(sup.state.attempt, 0);

    // 隧道断开：本机服务不被杀，20ms 后自动重连
    w.ssh()[0].emit("exit", 255, null);
    await wait(5);
    assert.equal(w.srv().length, 1, "隧道断开后本机服务进程数不变");
    assert.equal(w.srv()[0].killed, false, "隧道断开绝不杀本机服务");
    await wait(40);
    assert.equal(w.ssh().length, 2, "自动发起第二次 SSH 连接");

    // 同域名重连：不重启服务
    w.ssh()[1].emitOut("https://" + h1 + "\n");
    await wait(20);
    assert.equal(w.srv().length, 1, "同域名重连复用运行中的服务");
    assert.equal(w.srv()[0].killed, false);

    // 新域名重连：重启服务并更新 DYNA_PUBLIC_HOST
    const h2 = "two-222-4-34-171.serveousercontent.com";
    w.ssh()[1].emit("exit", 255, null);
    await wait(35);
    assert.equal(w.ssh().length, 3);
    w.ssh()[2].emitOut("https://" + h2 + "\n");
    await wait(30);
    assert.equal(w.srv().length, 2, "换域名后拉起新服务");
    assert.equal(w.srv()[0].killed, true, "旧域名服务已停止");
    assert.equal(w.srv()[1].opts.env.DYNA_PUBLIC_HOST, h2, "新服务带新白名单域名");
    assert.ok(logs.some((s) => s.includes(h2)), "打印新公网地址给用户");
  } finally { await sup.stop(); }
});

test("监督器：本机服务意外退出自动拉起；主动 stop() 后不再重连也不再拉起", async () => {
  const w = makeFakeWorld();
  const sup = createTunnelSupervisor({
    spawnImpl: w.spawnImpl, log: () => {}, logErr: () => {}, stdoutWrite: () => {},
    backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
  });
  try {
    w.ssh()[0].emitOut("https://srv-a.serveousercontent.com\n");
    await wait(20);
    assert.equal(w.srv().length, 1);
    // 服务自己崩了（非监督器杀）
    w.srv()[0].crash(1);
    await wait(45);
    assert.equal(w.srv().length, 2, "服务意外退出后自动拉起");

    await sup.stop();
    const nSsh = w.ssh().length, nSrv = w.srv().length;
    assert.ok(w.ssh().every((c) => c.killed) && w.srv().every((c) => c.killed || c.exited), "stop 停掉所有仍存活的子进程");
    await wait(50);
    assert.equal(w.ssh().length, nSsh, "stop 后不再重连隧道");
    assert.equal(w.srv().length, nSrv, "stop 后不再拉起服务");
  } finally { await sup.stop(); }
});

test("退避序列：3s → 5s → 10s → 15s 封顶", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 10].map(backoffMs), [3000, 5000, 10000, 15000, 15000, 15000]);
});

// ---------------- 公网代号必填（DYNA_TESTER_REQUIRED） ----------------
// 目的：公网测试轮次里，没填代号的数据不带 tester，事后分不出是谁做的，还会和本机主人的本子混在一起。

test("代号必填：仅公网隧道生效——口令对但没填代号不放行，填了才发 dyna_tester；本机与局域网行为不变", async () => {
  process.env.DYNA_PUBLIC_HOST = "abc-123-4-34-171.serveousercontent.com";
  const code = lanCode();
  const tunnelUrl = new URL("https://abc-123-4-34-171.serveousercontent.com/__login");
  // 1) 开关关闭（默认）：公网不填代号照旧能进，Set-Cookie 只有 dyna_lan（既有行为不变）
  process.env.DYNA_TESTER_REQUIRED = "";
  const off = fakeRes();
  await lanGate(fakeReq({ body: "code=" + code, headers: { "x-real-ip": "203.0.113.11" } }), off, tunnelUrl);
  assert.equal(off.status, 303, "开关关闭时公网仍可无代号登录");
  assert.equal(typeof off.headers["Set-Cookie"], "string");

  // 2) 开关打开：没填代号 → 停在登录页要代号，不发 cookie
  process.env.DYNA_TESTER_REQUIRED = "1";
  const noName = fakeRes();
  await lanGate(fakeReq({ body: "code=" + code, headers: { "x-real-ip": "203.0.113.12" } }), noName, tunnelUrl);
  assert.equal(noName.status, 200, "没填代号不放行");
  assert.equal(noName.headers["Set-Cookie"], undefined, "没填代号不发登录 cookie");
  assert.match(noName.text, /请填一个代号/, "提示补填代号");

  // 3) 开关打开 + 填了代号 → 正常 303，两个 cookie
  const withName = fakeRes();
  await lanGate(fakeReq({ body: "code=" + code + "&tester=" + encodeURIComponent("小明"), headers: { "x-real-ip": "203.0.113.13" } }), withName, tunnelUrl);
  assert.equal(withName.status, 303);
  assert.ok(Array.isArray(withName.headers["Set-Cookie"]));
  assert.match(withName.headers["Set-Cookie"][1], /^dyna_tester=/);

  // 4) 开关打开但口令错：仍按「口令不对」并计入节流，不会因为代号必填而放宽
  const bad = fakeRes();
  const wrong = (code[0] === "9" ? "8" : "9") + code.slice(1);
  await lanGate(fakeReq({ body: "code=" + wrong + "&tester=x", headers: { "x-real-ip": "203.0.113.14" } }), bad, tunnelUrl);
  assert.match(bad.text, /口令不对 \/ Wrong passcode/);

  // 5) 开关打开也不影响局域网（非隧道）请求：仍可选
  const lan = fakeRes();
  await lanGate(fakeReq({ host: "192.168.1.9:5179", body: "code=" + code, remote: "192.168.1.9" }), lan, new URL("http://192.168.1.9:5179/__login"));
  assert.equal(lan.status, 303, "局域网里代号仍可选");

  // 6) 开关打开时登录页的代号框写明必填
  const page = fakeRes();
  await lanGate(fakeReq({ headers: { "x-real-ip": "203.0.113.15" } }), page, new URL("https://abc-123-4-34-171.serveousercontent.com/"));
  assert.match(page.text, /必填/);
  delete process.env.DYNA_TESTER_REQUIRED;
});

test("代号必填：须先过口令门——输入空代号配错误口令仍计入节流并被锁，不能借此绕过", async () => {
  process.env.DYNA_PUBLIC_HOST = "abc-123-4-34-171.serveousercontent.com";
  process.env.DYNA_TESTER_REQUIRED = "1";
  const code = lanCode();
  const wrong = (code[0] === "9" ? "8" : "9") + code.slice(1);
  const url = new URL("https://abc-123-4-34-171.serveousercontent.com/__login");
  for (let i = 0; i < 5; i++) {
    const r = fakeRes();
    await lanGate(fakeReq({ body: "code=" + wrong, headers: { "x-real-ip": "203.0.113.31" } }), r, url);
  }
  const locked = fakeRes();
  await lanGate(fakeReq({ body: "code=" + code + "&tester=x", headers: { "x-real-ip": "203.0.113.31" } }), locked, url);
  assert.match(locked.text, /5 分钟后再试/, "错误口令照样锁 5 分钟，不被代号分支绕过");
  delete process.env.DYNA_TESTER_REQUIRED;
});

// ---------------- 公网存活自检（域名被 serveo 静默回收） ----------------
// 症状：ssh 进程还活着、没有任何 exit 事件，但线上地址已经 502。上面三条韧性规则都不会触发。

function probeAlways(status) {
  return async () => ({ status });
}
function probeThrowing() {
  return async () => { throw new Error("fetch failed"); };
}

test("自检：线上地址连续失败但 ssh 没退出时，主动重建隧道并拿到新地址、切白名单", async () => {
  const w = makeFakeWorld();
  const logs = [];
  const sup = createTunnelSupervisor({
    spawnImpl: w.spawnImpl, log: (s) => logs.push(s), logErr: (s) => logs.push(s), stdoutWrite: () => {},
    backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
    watchIntervalMs: 15, watchFailsBeforeKill: 2, probeFetch: probeAlways(502),
  });
  try {
    const h1 = "dead-111-4-34-171.serveousercontent.com";
    w.ssh()[0].emitOut("https://" + h1 + "\n");
    await wait(25);
    assert.equal(w.srv().length, 1, "先正常起服务");
    assert.equal(w.srv()[0].opts.env.DYNA_PUBLIC_HOST, h1);

    // 自检连续失败 → 主动结束旧 ssh 并按退避重连（不等 ssh 自己退出）
    assert.ok(await until(() => w.ssh()[0].killed), "失效的 ssh 被主动结束");
    assert.ok(await until(() => w.ssh().length >= 2), "自动发起新的 SSH 连接");
    assert.ok(logs.some((s) => s.includes("连不通")), "日志说明公网地址失效");
    assert.equal(w.srv()[0].killed, false, "重建隧道期间不杀本机服务");

    // 新隧道拿到新域名 → 自动切白名单
    const h2 = "alive-222-4-34-171.serveousercontent.com";
    w.ssh()[w.ssh().length - 1].emitOut("https://" + h2 + "\n");
    assert.ok(await until(() => logs.some((s) => s.includes(h2))), "打印新的公网地址");
  } finally { await sup.stop(); }
});

test("自检：线上地址正常时不重建隧道（200 / 3xx 都算通）", async () => {
  for (const status of [200, 302]) {
    const w = makeFakeWorld();
    let probes = 0;
    const counting = async () => { probes++; return { status }; };
    const sup = createTunnelSupervisor({
      spawnImpl: w.spawnImpl, log: () => {}, logErr: () => {}, stdoutWrite: () => {},
      backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
      watchIntervalMs: 15, watchFailsBeforeKill: 2, probeFetch: counting,
    });
    try {
      w.ssh()[0].emitOut("https://fine-333-4-34-171.serveousercontent.com\n");
      // 等到确实探了 ≥3 次（超过 watchFailsBeforeKill），再断言没有误判
      assert.ok(await until(() => probes >= 3), `HTTP ${status} 时探活确实在跑`);
      assert.equal(w.ssh().length, 1, `HTTP ${status} 算通，不该重连`);
      assert.equal(w.ssh()[0].killed, false, `HTTP ${status} 算通，不该杀 ssh`);
      assert.equal(sup.state.watchFails, 0, `HTTP ${status} 算通，失败计数归零`);
    } finally { await sup.stop(); }
  }
});

test("自检：偶发一次失败（下次又通了）不重建隧道，失败计数会归零", async () => {
  const w = makeFakeWorld();
  let n = 0;
  const flaky = async () => { n++; if (n === 1) throw new Error("fetch failed"); return { status: 200 }; };
  const sup = createTunnelSupervisor({
    spawnImpl: w.spawnImpl, log: () => {}, logErr: () => {}, stdoutWrite: () => {},
    backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
    watchIntervalMs: 15, watchFailsBeforeKill: 2, probeFetch: flaky,
  });
  try {
    w.ssh()[0].emitOut("https://flaky-444-4-34-171.serveousercontent.com\n");
    assert.ok(await until(() => n >= 3), "探活确实跑了几次");
    assert.equal(w.ssh().length, 1, "单次抖动不重建隧道");
    assert.equal(sup.state.watchFails, 0, "恢复后失败计数归零");
  } finally { await sup.stop(); }
});

test("自检：连接异常（抛错 / 超时）也按失败计，连续失败照常重建", async () => {
  const w = makeFakeWorld();
  const sup = createTunnelSupervisor({
    spawnImpl: w.spawnImpl, log: () => {}, logErr: () => {}, stdoutWrite: () => {},
    backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
    watchIntervalMs: 15, watchFailsBeforeKill: 2, probeFetch: probeThrowing(),
  });
  try {
    w.ssh()[0].emitOut("https://err-555-4-34-171.serveousercontent.com\n");
    assert.ok(await until(() => w.ssh()[0].killed), "连不上也算失败，会重建隧道");
    assert.ok(await until(() => w.ssh().length >= 2), "重建后发起新的 SSH 连接");
  } finally { await sup.stop(); }
});

test("自检：stop() 后不再探活，也不会因此重建隧道", async () => {
  const w = makeFakeWorld();
  let probes = 0;
  const counting = async () => { probes++; return { status: 502 }; };
  const sup = createTunnelSupervisor({
    spawnImpl: w.spawnImpl, log: () => {}, logErr: () => {}, stdoutWrite: () => {},
    backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
    watchIntervalMs: 15, watchFailsBeforeKill: 2, probeFetch: counting,
  });
  w.ssh()[0].emitOut("https://stop-666-4-34-171.serveousercontent.com\n");
  assert.ok(await until(() => probes >= 1), "先确认探活在跑");
  await sup.stop();
  const nSsh = w.ssh().length;
  const after = probes;
  await until(() => false, 120);
  assert.equal(probes, after, "stop 后不再发起探活");
  assert.equal(w.ssh().length, nSsh, "stop 后不再重连");
});

// ---------------- 固定子域名（serveo 注册密钥，r7/tunnel-fixed-sub） ----------------
// 密钥与子域名默认从 DYNA_DATA_DIR（scratch）探测，不碰真实 data/；显式注入优先。

function sshArgsOf(child) {
  const r = child.argv.indexOf("-R"), i = child.argv.indexOf("-i");
  return { key: i >= 0 ? child.argv[i + 1] : "", fwd: r >= 0 ? child.argv[r + 1] : "" };
}

test("固定子域名：注入密钥与子域名 → ssh 带 -i 并请求 <sub>:80 转发，serveo 返回的固定地址照常驱动服务白名单", async () => {
  const w = makeFakeWorld();
  const logs = [];
  const sup = createTunnelSupervisor({
    spawnImpl: w.spawnImpl, log: (s) => logs.push(s), logErr: (s) => logs.push(s), stdoutWrite: () => {},
    backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
    serveoKey: path.join(scratch, "fake-key"), serveoSub: "dynabook-fixed-42",
  });
  try {
    const a = sshArgsOf(w.ssh()[0]);
    assert.equal(a.key, path.join(scratch, "fake-key"), "带注册密钥连接");
    assert.equal(a.fwd, "dynabook-fixed-42:80:127.0.0.1:5179", "请求固定子域名转发");
    assert.ok(logs.some((s) => s.includes("固定子域名 dynabook-fixed-42")), "日志说明在用固定子域名");
    const h = "dynabook-fixed-42.serveousercontent.com";
    w.ssh()[0].emitOut("https://" + h + "\n");
    await wait(25);
    assert.equal(w.srv().length, 1, "拿到固定地址后正常起服务");
    assert.equal(w.srv()[0].opts.env.DYNA_PUBLIC_HOST, h, "固定地址照常进域名白名单");
  } finally { await sup.stop(); }
});

test("无密钥不请求固定子域名：数据目录无 serveo-key 时保持 -R 80: 随机地址，只有子域名文件也不启用", async () => {
  delete process.env.DYNA_SERVEO_KEY; delete process.env.DYNA_SERVEO_SUB;
  fs.writeFileSync(path.join(scratch, "serveo-sub.txt"), "lonely-sub");
  try {
    const w = makeFakeWorld();
    const sup = createTunnelSupervisor({
      spawnImpl: w.spawnImpl, log: () => {}, logErr: () => {}, stdoutWrite: () => {},
      backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
    });
    try {
      const a = sshArgsOf(w.ssh()[0]);
      assert.equal(a.key, "", "数据目录无密钥时不带 -i");
      assert.equal(a.fwd, "80:127.0.0.1:5179", "维持随机地址的转发写法");
    } finally { await sup.stop(); }
  } finally { fs.rmSync(path.join(scratch, "serveo-sub.txt"), { force: true }); }
});

test("有密钥自动起子域名并记住：生成 dynabook-<hex> 写盘，断线重连仍请求同一个", async () => {
  delete process.env.DYNA_SERVEO_KEY; delete process.env.DYNA_SERVEO_SUB;
  const keyPath = path.join(scratch, "serveo-key"), subPath = path.join(scratch, "serveo-sub.txt");
  fs.writeFileSync(keyPath, "fake-key");
  try {
    const w = makeFakeWorld();
    const sup = createTunnelSupervisor({
      spawnImpl: w.spawnImpl, log: () => {}, logErr: () => {}, stdoutWrite: () => {},
      backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
    });
    try {
      const a = sshArgsOf(w.ssh()[0]);
      assert.match(a.fwd, /^dynabook-[0-9a-f]{6}:80:127\.0\.0\.1:5179$/, "自动生成并请求固定子域名");
      assert.equal(fs.readFileSync(subPath, "utf8").trim(), a.fwd.split(":")[0], "子域名已写盘记住");
      w.ssh()[0].emit("exit", 255, null);
      assert.ok(await until(() => w.ssh().length >= 2), "断线自动重连");
      assert.equal(sshArgsOf(w.ssh()[1]).fwd, a.fwd, "重连仍请求同一固定子域名");
    } finally { await sup.stop(); }
  } finally { fs.rmSync(keyPath, { force: true }); fs.rmSync(subPath, { force: true }); }
});

// ---------------- 启动即被拒也不退出（r7/tunnel-survive-startup） ----------------
// 症状（2027-01-01 实测）：上一次会话还占着固定子域名，重启后 serveo 一连上就拒绝转发，ssh 立刻退出。
// 这时本机服务还没起过，没有子进程占着事件循环，而重连定时器是 unref 的——监督器在第一次退避里以 0 静默退出，
// 公网 502、本机也打不开。入口要自己占住事件循环，直到 Ctrl+C / 关窗。
// 这里跑真的入口脚本：用 DYNA_SSH_BIN 把 ssh 换成 node 自己（收到 -o 这个非法选项立刻以非 0 退出），不碰网络、不碰真实 data/。

test("入口：ssh 一连上就失败、还没起过本机服务时，监督器不退出并按退避一直重连", async () => {
  const { spawn } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-tunnel-entry-"));
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "start-tunnel.mjs")], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: "5999", DYNA_DATA_DIR: dir, DYNA_VAULT_DIR: path.join(dir, "vault"),
      DYNA_SSH_BIN: process.execPath, DYNA_SERVEO_KEY: "", DYNA_SERVEO_SUB: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "", err = "";
  child.stdout.on("data", (d) => { out += d.toString(); });
  child.stderr.on("data", (d) => { err += d.toString(); });
  const reconnects = () => (err.match(/自动重连公网隧道/g) || []).length;
  try {
    // 两次「自动重连」= 第一次失败（3 秒退避）后真的又连了一次、又失败：旧实现在第一次退避里就不在了
    assert.ok(await until(() => reconnects() >= 2, 20000, 50), "被拒后仍按退避一次又一次重连");
    assert.equal(child.exitCode, null, "监督器进程还活着（旧实现静默退出、退出码 0）");
    assert.equal(child.signalCode, null);
    assert.ok((out.match(/正在建立公网隧道/g) || []).length >= 2, "确实发起了至少两次连接");
    assert.ok(err.includes("公网隧道连接已断开"), "断线原因照常写进日志");
    // 再等一段：确认不是「刚好还没退」
    const seen = reconnects();
    await wait(1500);
    assert.equal(child.exitCode, null, "退避等待期间进程仍在");
    assert.ok(reconnects() >= seen);
    assert.ok(!out.includes("公网地址：https://"), "没拿到地址就不打印公网地址、不起本机服务");
    assert.equal(fs.existsSync(path.join(dir, "serveo-sub.txt")), false, "没有密钥就不写子域名文件");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await until(() => child.exitCode !== null || child.signalCode !== null, 5000);
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
  }
});

test("自检重建隧道时，日志写出真实的连续失败次数（不是清零后的 0）", async () => {
  const w = makeFakeWorld();
  const logs = [];
  const sup = createTunnelSupervisor({
    spawnImpl: w.spawnImpl, log: (s) => logs.push(s), logErr: (s) => logs.push(s), stdoutWrite: () => {},
    backoffMs: () => 20, serverRestartDelayMs: 20, serverExitWaitMs: 300,
    watchIntervalMs: 15, watchFailsBeforeKill: 2, probeFetch: probeAlways(502),
  });
  try {
    w.ssh()[0].emitOut("https://count-777-4-34-171.serveousercontent.com\n");
    assert.ok(await until(() => logs.some((s) => s.includes("正在重建隧道"))), "确实触发了重建");
    assert.ok(logs.some((s) => s.includes("公网地址连续 2 次连不通")), "写出真实的失败次数 2");
    assert.ok(!logs.some((s) => s.includes("连续 0 次连不通")), "不会再写出清零后的 0");
  } finally { await sup.stop(); }
});
