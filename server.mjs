// Dynabook 本地服务：只负责启动与路由装配（M3-1 拆分）。
// 业务路由在 routes/（data / notebooks / p0 / interaction / ai / static），HTTP 工具在 lib/http.mjs，
// 存储与配置在 lib/store.mjs，AI 客户端在 lib/ai-client.mjs，演示回放在 lib/mock.mjs，LAN 口令门在 lib/lan.mjs。
import http from "node:http";
import os from "node:os";
import { exec } from "node:child_process";
import { LAN, lanCode, lanGate, handlePair, isLocal, isTunnel, publicHost } from "./lib/lan.mjs";
import { MOCK_FLAG, demoActive, loadConfig } from "./lib/store.mjs";
import { httpError, sendError, sendJson, foreignHost, foreignOriginWrite } from "./lib/http.mjs";
import { handleStatic } from "./routes/static.mjs";
import { handleData } from "./routes/data.mjs";
import { handleNotebooks } from "./routes/notebooks.mjs";
import { handleP0 } from "./routes/p0.mjs";
import { handleInteraction } from "./routes/interaction.mjs";
import { handleAi } from "./routes/ai.mjs";

// 默认 5179（2026-12-27 第六轮 T6 起）：与同机的原版快照（基础/，默认 5178）分开，两个版本同时跑不抢端口。
const PORT = Number(process.env.PORT || 5179);
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  console.error(`Dynabook 没能启动：环境变量 PORT 的值不对（要是 0 到 65535 之间的整数）。去掉这个设置，或者换一个数字再启动。`);
  process.exit(1);
}

// ---------- 路由装配 ----------
async function handleApi(req, res, url) {
  const p = url.pathname, m = req.method;
  if (await handleData(req, res, url, p, m)) return;
  if (await handleNotebooks(req, res, url, p, m)) return;
  if (await handleP0(req, res, url, p, m)) return;
  if (await handleInteraction(req, res, url, p, m)) return;
  if (await handleAi(req, res, url, p, m)) return;
  throw httpError(404, "no such api");
}

// ---------- 启动 ----------
const wifi = LAN && process.env.DYNA_WIFI_ADDRESS;
if (wifi && !Object.values(os.networkInterfaces()).flat().some(n => n?.family === "IPv4" && !n.internal && n.address === wifi)) {
  throw new Error("DYNA_WIFI_ADDRESS must be an assigned IPv4 address");
}
// 请求行或 Host 头畸形时 new URL 会抛错：必须在 try 里——回 400 的一句人话，服务接着处理下一个请求
function parseUrl(req) {
  try { return new URL(req.url, `http://${req.headers.host}`); }
  catch { throw httpError(400, "这个页面的地址不对，请刷新页面再试"); }
}
const handler = async (req, res) => {
  try {
    const url = parseUrl(req);
    // 请求入口的两道校验（必须一起有，见 lib/http.mjs）。
    // ① 回环连接只认本机 Host：挡住域名重绑定——外站域名指到 127.0.0.1 后，在浏览器眼里就成了「同源」，连读都读得到
    //    公网隧道（DYNA_PUBLIC_HOST）例外：连接虽然从回环进来，但 Host 是隧道域名，且下面仍要过口令门
    const local = isLocal(req) && !isTunnel(req);
    if (foreignHost(req, local)) return sendJson(res, 403, { error: `请用 http://localhost:${PORT} 打开笔记本 / Open the notebook at http://localhost:${PORT}` });
    if (handlePair(req, res, url, wifi, PORT)) return;
    if (!(await lanGate(req, res, url, local))) return;
    // ② 带来源的写操作必须与 Host 同源。放在口令门之后：局域网登录表单是自己人的 POST，照常通过
    if (foreignOriginWrite(req)) return sendJson(res, 403, { error: "这个操作不是从笔记本页面发出的，所以没有执行 / This request didn't come from the notebook page, so nothing was changed" });
    if (url.pathname.startsWith("/api/")) await handleApi(req, res, url);
    else handleStatic(req, res, url.pathname);
  } catch (e) {
    sendError(res, e, loadConfig().lang);
  }
};

// 监听出错时的统一处理，两个监听（普通监听与 DYNA_WIFI_ADDRESS 的第二个）共用，按「这个监听建立起来了没有」分流。
// 启动阶段出错：端口被占（多半是另一个窗口里已经开着一份 Dynabook）或别的原因——说一句人话、给出下一步，不带堆栈，退出码 1。
// 开始监听之后再出错（比如接收连接时文件描述符耗尽）：只记一句人话和原始错误，不退出——与下面进程级兜底的口径一致。
const onListenError = (srv) => (e) => {
  if (srv.listening) { console.error("[server] 监听出了点问题，服务继续运行：", e); return; }
  const url = `http://localhost:${PORT}`;
  if (e.code === "EADDRINUSE") {
    console.error(`Dynabook 没能启动：端口 ${PORT} 已经被占用，另一个窗口里可能已经开着一份 Dynabook。\n先在浏览器打开 ${url} 看看，能打开就直接用那一份。\n确实要再开一份：换一个端口启动（在启动命令最前面加上环境变量 PORT，例如 PORT=${PORT + 1}）。`);
  } else {
    console.error(`Dynabook 没能启动：没法在 ${PORT} 端口打开服务。换个端口再试一次（在启动命令最前面加上环境变量 PORT）；还是不行，重启电脑后再打开。`);
    console.error("（技术信息，反馈问题时请附上：" + (e.code || e.message) + "）");
  }
  process.exit(1);
};
// 开始服务之后的兜底：没接住的异常只记进 console，不让进程退出——学生自己用的时候，崩了只会看到「笔记本不在了」。
// 注意装它的时机：一旦装上，启动阶段的错误（配置不对、端口值非法）也会被它接住，进程会以退出码 0「安静地」失败。
// 所以等横幅打印完才装：那之前出的一切错误照常报错退出，退出码还是 1。
const stayAlive = () => {
  process.on("uncaughtException", (e) => console.error("[server] 有一个没接住的错误，服务继续运行：", e));
  process.on("unhandledRejection", (e) => console.error("[server] 有一个没接住的错误，服务继续运行：", e));
};

if (wifi) { const s = http.createServer(handler); s.on("error", onListenError(s)); s.listen(PORT, wifi); }
const server = http.createServer(handler);
server.on("error", onListenError(server));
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
  if (publicHost()) console.log(`公网隧道：https://${publicHost()}（仍需访问口令；数据仍保存在本机）`);
  if (MOCK_FLAG) console.log("⚠ 演示模式（--mock）：不会调用模型，只回放固定内容。要用真实模型请去掉 --mock 重新启动。");
  else if (demoActive()) console.log("演示模式已开启（data/demo.json）：不会调用模型，只回放固定内容。可在书架点「退出演示」。");
  if (process.argv.includes("--open") && process.platform === "win32") {
    // 用 Edge 的应用模式打开，看起来像独立桌面程序
    exec(`start "" msedge --app=${url} --window-size=1400,1000`, (err) => { if (err) exec(`start "" ${url}`); });
  }
  stayAlive();
});
