// Dynabook 本地服务：只负责启动与路由装配（M3-1 拆分）。
// 业务路由在 routes/（data / notebooks / p0 / ai / static），HTTP 工具在 lib/http.mjs，
// 存储与配置在 lib/store.mjs，AI 客户端在 lib/ai-client.mjs，演示回放在 lib/mock.mjs，LAN 口令门在 lib/lan.mjs。
import http from "node:http";
import os from "node:os";
import { exec } from "node:child_process";
import { LAN, lanCode, lanGate, handlePair } from "./lib/lan.mjs";
import { MOCK_FLAG, demoActive } from "./lib/store.mjs";
import { httpError, sendError } from "./lib/http.mjs";
import { handleStatic } from "./routes/static.mjs";
import { handleData } from "./routes/data.mjs";
import { handleNotebooks } from "./routes/notebooks.mjs";
import { handleP0 } from "./routes/p0.mjs";
import { handleAi } from "./routes/ai.mjs";

const PORT = Number(process.env.PORT || 5178);

// ---------- 路由装配 ----------
async function handleApi(req, res, url) {
  const p = url.pathname, m = req.method;
  if (await handleData(req, res, url, p, m)) return;
  if (await handleNotebooks(req, res, url, p, m)) return;
  if (await handleP0(req, res, url, p, m)) return;
  if (await handleAi(req, res, url, p, m)) return;
  throw httpError(404, "no such api");
}

// ---------- 启动 ----------
const wifi = LAN && process.env.DYNA_WIFI_ADDRESS;
if (wifi && !Object.values(os.networkInterfaces()).flat().some(n => n?.family === "IPv4" && !n.internal && n.address === wifi)) {
  throw new Error("DYNA_WIFI_ADDRESS must be an assigned IPv4 address");
}
const handler = async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (handlePair(req, res, url, wifi, PORT)) return;
    if (!(await lanGate(req, res, url))) return;
    if (url.pathname.startsWith("/api/")) await handleApi(req, res, url);
    else handleStatic(req, res, url.pathname);
  } catch (e) {
    sendError(res, e);
  }
};

if (wifi) http.createServer(handler).listen(PORT,wifi);
const server = http.createServer(handler);
server.listen(PORT, LAN && !wifi ? "0.0.0.0" : "127.0.0.1", () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Dynabook 已启动：${url}`);
  if (wifi) console.log(`iPad 配对：http://127.0.0.1:${PORT}/pair`);
  else if (LAN) {
    const ips = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal && !n.address.startsWith("198.18.")).map((n) => n.address);
    console.log("局域网模式：同一 Wi-Fi 下的设备用浏览器打开（选和你 Wi-Fi 同网段的那个）：");
    for (const ip of ips) console.log(`   http://${ip}:${PORT}`);
    console.log(`访问口令：${lanCode()}`);
  }
  if (MOCK_FLAG) console.log("⚠ 演示模式（--mock）：不会调用模型，只回放固定内容。要用真实模型请去掉 --mock 重新启动。");
  else if (demoActive()) console.log("演示模式已开启（data/demo.json）：不会调用模型，只回放固定内容。可在书架点「退出演示」。");
  if (process.argv.includes("--open") && process.platform === "win32") {
    // 用 Edge 的应用模式打开，看起来像独立桌面程序
    exec(`start "" msedge --app=${url} --window-size=1400,1000`, (err) => { if (err) exec(`start "" ${url}`); });
  }
});
