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
