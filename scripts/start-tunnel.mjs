// 公网隧道启动器（M8 + r7/tunnel-resilience 韧性改造）：用 serveo 的 SSH 反向隧道把本机 5179 暴露成一个 https 地址，
// 再把隧道域名交给 Dynabook（DYNA_PUBLIC_HOST），让服务只放行这个域名、并强制口令门。
// 用法：node scripts/start-tunnel.mjs   （或双击工作区根目录的「启动-公网隧道-5179.bat」）
// 韧性规则（2026-12-30 针对「隧道断开 → 本机服务被连带杀掉 → 公网 502 / 本机也打不开」修复）：
//   1. SSH 隧道断开只重连隧道，绝不连带杀掉本机 5179 服务（断线期间 http://localhost:5179 照常可用）。
//   2. 重连后若 serveo 分配了新的域名前缀，自动重启本机服务并更新 DYNA_PUBLIC_HOST 白名单，再打印新地址。
//   3. 本机服务若意外退出，自动拉起；用户关闭窗口 / Ctrl+C 才会同时停掉隧道与服务。
// 说明：免费 serveo 每次新 SSH 连接都会换随机前缀，请用最新打印的公网地址。数据仍写在本机 data/。
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 已知主机文件放到系统临时目录：避免 ssh 在仓库里留下一个叫 NUL / /dev/null 的文件
const URL_RE = /https:\/\/[a-z0-9-]+\.(?:serveousercontent\.com|serveo\.net)/i;

export function backoffMs(attempt) {
  const steps = [3000, 5000, 10000, 15000];
  return steps[Math.min(Math.max(0, attempt), steps.length - 1)];
}

export function createTunnelSupervisor(opts = {}) {
  const spawnImpl = opts.spawnImpl || spawn;
  const log = opts.log || ((s) => console.log(s));
  const logErr = opts.logErr || ((s) => console.error(s));
  const port = String(opts.port || process.env.PORT || 5179);
  const execPath = opts.execPath || process.execPath;
  const baseEnv = opts.env || process.env;
  const knownHosts = opts.knownHosts || path.join(os.tmpdir(), "dynabook-serveo-known_hosts");
  const sshBin = opts.sshBin || (process.platform === "win32" ? "ssh.exe" : "ssh");
  const baseBackoff = opts.backoffMs || backoffMs;
  const connectTimeoutMs = opts.connectTimeoutMs || 30000;
  const serverExitWaitMs = opts.serverExitWaitMs || 4000;
  const serverRestartDelayMs = opts.serverRestartDelayMs || 2000;
  const out = opts.stdoutWrite || ((s) => process.stdout.write(s));

  let server = null, serverHost = "", tunnel = null, stopping = false;
  let attempt = 0, retryTimer = null, readyTimer = null, retryScheduled = false;
  let serverChain = Promise.resolve();
  const intentionalKill = new WeakSet();

  function serverEnv(host) {
    return {
      ...baseEnv, PORT: port,
      DYNA_PUBLIC_HOST: host,
      DYNA_LESSON_BATCH: baseEnv.DYNA_LESSON_BATCH || "local-tunnel",
      DYNA_LESSON_COST: baseEnv.DYNA_LESSON_COST || "1",
      DYNA_LESSON_DAY: baseEnv.DYNA_LESSON_DAY || "300",
      DYNA_LESSON_TOTAL: baseEnv.DYNA_LESSON_TOTAL || "300",
    };
  }

  function killChild(child) {
    if (!child) return;
    intentionalKill.add(child);
    try { child.kill(); } catch {}
  }

  function waitExit(child) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); resolve(); };
      const timer = setTimeout(finish, serverExitWaitMs);
      child.once("exit", finish);
    });
  }

  function spawnServer(host) {
    const child = spawnImpl(execPath, ["server.mjs", "--lan"], { cwd: ROOT, env: serverEnv(host), stdio: ["ignore", "pipe", "pipe"] });
    server = child; serverHost = host;
    child.stdout?.on("data", (d) => log(d.toString()));
    child.stderr?.on("data", (d) => logErr(d.toString()));
    child.on("exit", (code) => {
      if (stopping || intentionalKill.has(child)) return;
      if (server === child) server = null;
      logErr("\n本机服务意外退出（" + code + "），稍后自动拉起…");
      const t = setTimeout(() => {
        if (!stopping) serverChain = serverChain.then(() => { if (!server && !stopping) spawnServer(host); }).catch(() => {});
      }, serverRestartDelayMs);
      t.unref?.();
    });
  }

  async function restartServerFor(host) {
    if (stopping) return;
    if (server) {
      const old = server;
      server = null;
      killChild(old);
      await waitExit(old);
    }
    if (!server && !stopping) spawnServer(host);
  }

  function ensureServerForUrl(url) {
    if (stopping) return;
    const host = new URL(url).hostname;
    serverChain = serverChain.then(async () => {
      if (stopping) return;
      if (server && serverHost === host) {
        log("\n公网地址：https://" + host);
        return;
      }
      if (server && serverHost !== host) logErr("隧道域名变更为 " + host + "，正在切换本机服务的域名白名单…");
      await restartServerFor(host);
      log("\n公网地址：https://" + host);
      log("（朋友第一次打开若看到英文 Serveo Browser Warning，先点蓝色 Continue to Site，再输入 6 位访问口令；口令页可填「代号」）");
    }).catch((e) => logErr("切换服务出错：" + (e?.message || e)));
  }

  function scheduleReconnect(reason) {
    if (stopping || retryScheduled) return;
    retryScheduled = true;
    const delay = baseBackoff(attempt++);
    logErr(reason + "；本机 http://localhost:" + port + " 服务继续运行，" + Math.max(0.01, Math.round(delay / 100) / 10) + " 秒后自动重连公网隧道…");
    retryTimer = setTimeout(() => { retryScheduled = false; retryTimer = null; connectTunnel(); }, delay);
    retryTimer.unref?.();
  }

  function connectTunnel() {
    if (stopping || tunnel) return;
    log("正在建立公网隧道（serveo）…");
    const myTunnel = spawnImpl(sshBin, [
      "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=" + knownHosts,
      "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "TCPKeepAlive=yes",
      "-o", "ConnectTimeout=15", "-o", "ExitOnForwardFailure=yes",
      "-R", `80:127.0.0.1:${port}`, "serveo.net",
    ], { stdio: ["ignore", "pipe", "pipe"] });
    tunnel = myTunnel;
    let buf = "", gotUrl = false;
    readyTimer = setTimeout(() => {
      if (myTunnel !== tunnel || gotUrl) return;
      logErr("建立隧道超时（30 秒未拿到地址），结束本次尝试并重试…");
      killChild(myTunnel);
    }, connectTimeoutMs);
    readyTimer.unref?.();

    const onData = (d) => {
      const text = d.toString();
      buf = (buf + text).slice(-8192);
      const m = buf.match(URL_RE);
      if (m && !gotUrl) {
        gotUrl = true; attempt = 0;
        if (readyTimer) { clearTimeout(readyTimer); readyTimer = null; }
        ensureServerForUrl(m[0]);
      } else if (!gotUrl) {
        out(text);
      }
    };
    myTunnel.stdout?.on("data", onData);
    myTunnel.stderr?.on("data", onData);
    myTunnel.on("error", (e) => logErr("SSH 进程出错：" + (e?.message || e)));
    myTunnel.on("exit", (code) => {
      if (myTunnel !== tunnel) return;
      tunnel = null;
      if (readyTimer) { clearTimeout(readyTimer); readyTimer = null; }
      if (stopping) return;
      scheduleReconnect("公网隧道连接已断开（" + code + "）");
    });
  }

  connectTunnel();

  return {
    get state() {
      return { serverHost, attempt, serverRunning: Boolean(server), tunnelActive: Boolean(tunnel && !stopping), stopping };
    },
    async stop() {
      if (stopping) return;
      stopping = true;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      if (readyTimer) { clearTimeout(readyTimer); readyTimer = null; }
      const t = tunnel; tunnel = null;
      killChild(t);
      const s = server; server = null;
      killChild(s);
      await serverChain.catch(() => {});
    },
  };
}

const isMain = (() => {
  try { return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; }
})();

if (isMain) {
  const sup = createTunnelSupervisor();
  const shutdown = async (code) => {
    await sup.stop();
    setTimeout(() => process.exit(code), 150);
  };
  process.on("SIGINT", () => { shutdown(0); });
  process.on("SIGTERM", () => { shutdown(0); });
}
