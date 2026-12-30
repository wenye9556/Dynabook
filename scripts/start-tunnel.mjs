// 公网隧道启动器（M8）：用 serveo 的 SSH 反向隧道把本机 5179 暴露成一个 https 地址，
// 再把隧道域名交给 Dynabook（DYNA_PUBLIC_HOST），让服务只放行这个域名、并强制口令门。
// 用法：node scripts/start-tunnel.mjs   （或双击工作区根目录的「启动-公网隧道-5179.bat」）
// 说明：免费 serveo 每次重启地址会变；关闭窗口 / Ctrl+C 会同时停掉隧道与服务。数据仍写在本机 data/。
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = String(process.env.PORT || 5179);
const SSH = process.platform === "win32" ? "ssh.exe" : "ssh";
// 已知主机文件放到系统临时目录：避免 ssh 在仓库里留下一个叫 NUL / /dev/null 的文件
const KNOWN_HOSTS = path.join(os.tmpdir(), "dynabook-serveo-known_hosts");
const URL_RE = /https:\/\/[a-z0-9-]+\.(?:serveousercontent\.com|serveo\.net)/i;

let server = null, tunnel = null, stopping = false, started = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const p of [server, tunnel]) { try { if (p && !p.killed) p.kill(); } catch {} }
  setTimeout(() => process.exit(code), 150);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

function startServer(publicHost) {
  if (started) return;
  started = true;
  const env = {
    ...process.env, PORT,
    DYNA_PUBLIC_HOST: publicHost,
    DYNA_LESSON_BATCH: process.env.DYNA_LESSON_BATCH || "local-tunnel",
    DYNA_LESSON_COST: process.env.DYNA_LESSON_COST || "1",
    DYNA_LESSON_DAY: process.env.DYNA_LESSON_DAY || "300",
    DYNA_LESSON_TOTAL: process.env.DYNA_LESSON_TOTAL || "300",
  };
  server = spawn(process.execPath, ["server.mjs", "--lan"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => process.stdout.write(d));
  server.stderr.on("data", (d) => process.stderr.write(d));
  server.on("exit", (code) => { if (!stopping) { console.error("\n服务已退出（" + code + "）。"); stop(1); } });
}

console.log("正在建立公网隧道（serveo）…");
tunnel = spawn(SSH, [
  "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=" + KNOWN_HOSTS,
  "-o", "ServerAliveInterval=30", "-o", "ExitOnForwardFailure=yes",
  "-R", `80:127.0.0.1:${PORT}`, "serveo.net",
], { stdio: ["ignore", "pipe", "pipe"] });

const onData = (buf) => {
  const text = buf.toString();
  const m = text.match(URL_RE);
  if (m && !started) {
    const url = m[0];
    const host = new URL(url).hostname;
    console.log("公网地址：" + url);
    console.log("（打开后输入 6 位访问口令；登录页可填「代号」，数据自动存回本机 new/data/）");
    startServer(host);
  }
  if (!started) process.stdout.write(text);
};
tunnel.stdout.on("data", onData);
tunnel.stderr.on("data", onData);
tunnel.on("exit", (code) => {
  if (stopping) return;
  console.error("\n隧道已断开（" + code + "）。如果是网络波动，请重新运行本脚本。");
  stop(1);
});
setTimeout(() => { if (!started) { console.error("建立隧道超时：请检查网络或稍后重试。"); stop(1); } }, 30000);
