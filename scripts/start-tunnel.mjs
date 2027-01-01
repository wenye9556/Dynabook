// 公网隧道启动器（M8 + r7/tunnel-resilience 韧性改造）：用 serveo 的 SSH 反向隧道把本机 5179 暴露成一个 https 地址，
// 再把隧道域名交给 Dynabook（DYNA_PUBLIC_HOST），让服务只放行这个域名、并强制口令门。
// 用法：node scripts/start-tunnel.mjs   （或双击工作区根目录的「启动-公网隧道-5179.bat」）
// 韧性规则（2026-12-30 针对「隧道断开 → 本机服务被连带杀掉 → 公网 502 / 本机也打不开」修复）：
//   1. SSH 隧道断开只重连隧道，绝不连带杀掉本机 5179 服务（断线期间 http://localhost:5179 照常可用）。
//   2. 重连后若 serveo 分配了新的域名前缀，自动重启本机服务并更新 DYNA_PUBLIC_HOST 白名单，再打印新地址。
//   3. 本机服务若意外退出，自动拉起；用户关闭窗口 / Ctrl+C 才会同时停掉隧道与服务。
//   4. 公网地址定时自检（2026-12-30 补）：serveo 有时会静默回收域名，SSH 进程还活着却不转发，表现为公网 502
//      而 ssh 不退出、上面三条都不会触发。因此拿到地址后每隔一段时间请求一次公网地址，连续失败就主动重建隧道。
//   5. 启动就被拒也不退出（2027-01-01 补）：重连、拉起服务、探活的定时器都是 unref 的（测试进程才能自然退出），
//      于是「ssh 一连上就被 serveo 拒绝转发、本机服务还没起过」时，事件循环里没有东西占着，监督器会在第一次退避里
//      以 0 静默退出——公网 502、本机也打不开（上一次会话还占着固定子域名时，一重启就是这样）。入口自己占住
//      事件循环，只有 Ctrl+C / SIGTERM 才放开。
// 说明：免费 serveo 每次新 SSH 连接都会换随机前缀，请用最新打印的公网地址。数据仍写在本机 data/。
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 固定子域名（r7/tunnel-fixed-sub）：serveo 免费注册过 SSH 公钥（console.serveo.net 用 Google/GitHub 登录）后，
// 建立隧道时可以指定子域名（先到先得），重连也请求同一个名字，公网地址不再每次随机变。
// 密钥与子域名都放本机数据目录（gitignore，不进版本库）：serveo-key（私钥）、serveo-sub.txt（记住的子域名）。
// 只有密钥存在才请求固定子域名——没注册过的密钥请求子域名会被 serveo 拒绝。DYNA_SERVEO_KEY / DYNA_SERVEO_SUB 可临时覆盖。
// DYNA_SSH_BIN 可指定 ssh 可执行文件（默认 ssh.exe / ssh）；测试用它把 ssh 换成一个必然失败的假进程，不碰网络。
const SUB_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const dataDirOf = (env) => (env.DYNA_DATA_DIR ? path.resolve(env.DYNA_DATA_DIR) : path.join(ROOT, "data"));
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
  // 固定子域名与密钥：显式注入优先（测试用），否则按本机数据目录探测
  const dataDir = opts.dataDir || dataDirOf(baseEnv);
  const subFile = path.join(dataDir, "serveo-sub.txt");
  const keyFile = path.join(dataDir, "serveo-key");
  const readSubFile = () => { try { const s = fs.readFileSync(subFile, "utf8").trim(); return SUB_RE.test(s) ? s : ""; } catch { return ""; } };
  const serveoKeyPath = opts.serveoKey !== undefined
    ? String(opts.serveoKey || "")
    : String(baseEnv.DYNA_SERVEO_KEY || (fs.existsSync(keyFile) ? keyFile : ""));
  let serveoSub = opts.serveoSub !== undefined
    ? String(opts.serveoSub || "")
    : String(baseEnv.DYNA_SERVEO_SUB || readSubFile());
  if (serveoSub && !SUB_RE.test(serveoSub)) serveoSub = "";
  // 有密钥但还没定过子域名：自动起一个并写盘记住，以后每次重连都请求它（写盘失败不影响本次使用）
  if (serveoKeyPath && !serveoSub) {
    serveoSub = "dynabook-" + crypto.randomBytes(3).toString("hex");
    try { fs.writeFileSync(subFile, serveoSub, "utf8"); log("已自动分配固定子域名并记住：" + serveoSub); } catch {}
  }
  // 公网存活自检：默认每 60 秒探一次线上地址，连续 2 次不通（含超时）就判定域名被回收，主动重建隧道。
  const watchIntervalMs = opts.watchIntervalMs ?? 60000;
  const watchFailsBeforeKill = opts.watchFailsBeforeKill ?? 2;
  const watchTimeoutMs = opts.watchTimeoutMs ?? 15000;
  const probeFetch = opts.probeFetch || globalThis.fetch;

  let server = null, serverHost = "", tunnel = null, stopping = false;
  let attempt = 0, retryTimer = null, readyTimer = null, retryScheduled = false;
  let serverChain = Promise.resolve();
  let watchTimer = null, watchFails = 0, watchHost = "";
  const intentionalKill = new WeakSet();

  function serverEnv(host) {
    return {
      ...baseEnv, PORT: port,
      DYNA_PUBLIC_HOST: host,
      // 公网测试轮次里代号必填：否则没填代号的人数据不带 tester，事后分不出是谁做的（本机/局域网不受影响）
      DYNA_TESTER_REQUIRED: baseEnv.DYNA_TESTER_REQUIRED || "1",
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
        startWatch(host);
        return;
      }
      if (server && serverHost !== host) logErr("隧道域名变更为 " + host + "，正在切换本机服务的域名白名单…");
      await restartServerFor(host);
      log("\n公网地址：https://" + host);
      log("（朋友第一次打开若看到英文 Serveo Browser Warning，先点蓝色 Continue to Site，再输入 6 位访问口令；口令页可填「代号」）");
      startWatch(host);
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

  // 公网存活自检：serveo 静默回收域名时 ssh 不退出，只能靠真实请求线上地址发现问题。
  function stopWatch() {
    if (watchTimer) { clearTimeout(watchTimer); watchTimer = null; }
    watchFails = 0; watchHost = "";
  }

  function startWatch(host) {
    // 探活会真的发 HTTPS 请求；测试环境没有 internet 也不需要自检，用 watchIntervalMs=0 关掉即可。
    if (!watchIntervalMs || watchIntervalMs <= 0 || !probeFetch) return;
    stopWatch();
    watchHost = host;
    const tick = async () => {
      if (stopping || watchHost !== host) return;
      let ok = false;
      try {
        const res = await probeFetch("https://" + host + "/", {
          method: "GET", redirect: "manual", signal: AbortSignal.timeout(watchTimeoutMs),
        });
        // 任何 HTTP 响应都说明隧道在转发（口令页 200 / 跳转 3xx 都算通），只有连不上或 5xx 才算失败。
        ok = Boolean(res) && res.status < 500;
      } catch { ok = false; }
      if (stopping || watchHost !== host) return;
      if (ok) {
        watchFails = 0;
      } else {
        watchFails++;
        if (watchFails >= watchFailsBeforeKill) {
          const fails = watchFails;   // stopWatch() 会把计数清零，先把真实次数留下来写日志
          const dead = tunnel;
          tunnel = null;
          stopWatch();
          logErr("公网地址连续 " + fails + " 次连不通（域名可能已被回收），正在重建隧道…");
          killChild(dead);
          // ssh 已被判定失效：不等它的 exit 事件，直接按退避重连
          if (!stopping) scheduleReconnect("公网地址失效");
          return;
        }
        logErr("公网地址第 " + watchFails + " 次探活失败，稍后再试…");
      }
      if (stopping || watchHost !== host) return;
      watchTimer = setTimeout(tick, watchIntervalMs);
      watchTimer.unref?.();
    };
    watchTimer = setTimeout(tick, watchIntervalMs);
    watchTimer.unref?.();
  }

  function connectTunnel() {
    if (stopping || tunnel) return;
    const fixed = Boolean(serveoKeyPath && serveoSub);
    log("正在建立公网隧道（serveo" + (fixed ? "，固定子域名 " + serveoSub : "") + "）…");
    const myTunnel = spawnImpl(sshBin, [
      "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=" + knownHosts,
      "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "TCPKeepAlive=yes",
      "-o", "ConnectTimeout=15", "-o", "ExitOnForwardFailure=yes",
      ...(serveoKeyPath ? ["-i", serveoKeyPath] : []),
      "-R", (fixed ? serveoSub + ":" : "") + `80:127.0.0.1:${port}`, "serveo.net",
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
      stopWatch();
      if (stopping) return;
      scheduleReconnect("公网隧道连接已断开（" + code + "）");
    });
  }

  connectTunnel();

  return {
    get state() {
      return { serverHost, attempt, serverRunning: Boolean(server), tunnelActive: Boolean(tunnel && !stopping), stopping, watchFails };
    },
    async stop() {
      if (stopping) return;
      stopping = true;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      if (readyTimer) { clearTimeout(readyTimer); readyTimer = null; }
      stopWatch();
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
  const sup = createTunnelSupervisor(process.env.DYNA_SSH_BIN ? { sshBin: process.env.DYNA_SSH_BIN } : {});
  // 占住事件循环（文件头韧性规则 5）：退避、拉起、探活的定时器都是 unref 的，没有子进程时进程会自己退光
  const hold = setInterval(() => {}, 1e9);
  const shutdown = async (code) => {
    clearInterval(hold);
    await sup.stop();
    setTimeout(() => process.exit(code), 150);
  };
  process.on("SIGINT", () => { shutdown(0); });
  process.on("SIGTERM", () => { shutdown(0); });
}
