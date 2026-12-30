// HTTP 工具：JSON 响应、请求体体积上限、错误映射、静态文件与视频 Range。
// 从 server.mjs 拆出（M3-1）：所有路由模块与 LAN 网关共用这一份，安全头与 25MB 上限只有一处定义。
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { ROOT } from "./config.mjs";
import { ERR, AI_UNREACHABLE } from "../prompts.mjs";

const PUBLIC = path.join(ROOT, "public");

// 服务端自己的提示：status 是回给界面的状态码，message 必须是学习者语言；code（可选）让界面认出「这是哪一种可以处理的错」，文案本身不变
export function httpError(status, message, code) { const e = new Error(message); e.status = status; if (code) e.code = code; return e; }

// 统一错误响应：没发响应头时回 JSON，已开始流式响应时只结束。
// 带 status 的是服务端自己给的提示，文案照旧（有 code 也一并带上）；不带 status 的是意外异常（处理请求时出了错）——
// 原始报错只进 console，界面拿到一句人话（lang 取配置里的界面语言）。
export function sendError(res, e, lang) {
  if (res.headersSent) return res.end();
  const own = Number.isInteger(e?.status) && e.status >= 400 && e.status < 600;
  if (!own) console.error("[server] 处理请求时出错（界面只看到一句人话）：", e);
  sendJson(res, own ? e.status : 500, { error: own ? e.message : (lang === "en" ? "Something went wrong. Refresh the page and try again." : "出了点问题，请刷新页面再试"), ...(own && typeof e.code === "string" ? { code: e.code } : {}) });
}

// ---------- 请求入口的两道校验（必须一起有）----------
// 只查来源：攻击者把域名重绑定到 127.0.0.1，Origin 与 Host 就成了「同源」，校验形同虚设；只查 Host：普通的跨站简单请求照样能写。
// ① 写操作的来源：浏览器只会在本应用自己的页面上发出带 Origin 的写请求，所以它必须与 Host 同源。
//    别的网页发来的一律拒——包括本地文件页、沙箱 iframe 的 Origin: null。不带 Origin 的请求（脚本、测试、老浏览器）不查。
export function foreignOriginWrite(req) {
  const origin = req.headers.origin;
  if (origin === undefined || req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return false;
  const host = req.headers.host;
  if (!host) return true;
  const o = origin.trim().toLowerCase(), h = String(host).trim().toLowerCase();
  // 公网隧道是 https，局域网 / 本机是 http：来源的协议可以不同，但主机必须与 Host 完全一致
  return o !== "http://" + h && o !== "https://" + h;
}
// ② 回环连接上的 Host：本机连接只认本机地址。局域网里的平板 / 电纸本是非回环连接（用 IP 或 .local 主机名访问），不经过这里
//    （loopback 由调用方按连接地址判断；不传按回环算——宁可多查，不可漏查）。不带 Host 的老协议请求也放行。
export function foreignHost(req, loopback = true) {
  if (!loopback) return false;
  const host = req.headers.host;
  if (!host) return false;
  const h = String(host).trim().toLowerCase();
  const v6 = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(h);
  if (v6) return !/^(::1|::ffff:127(\.\d{1,3}){3})$/.test(v6[1]);
  return !/^(localhost|127(\.\d{1,3}){3})(:\d{1,5})?$/.test(h);
}

// API 的 JSON 响应与静态文件带同一组安全头（原先只有静态文件带）：局域网下同网段设备也能访问这些端点
export const SAFE_HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" };

export function sendJson(res, status, obj) {
  res.writeHead(status, { ...SAFE_HEADERS, "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

// 超过上限的请求体：把剩下的内容读完丢掉，再回 413。一发现超限就掐连接的话，浏览器拿到的不是下面这句人话，而是「连接失败」
// （实测超限 1MB 左右就会这样，界面上显示成 Failed to fetch）。读完为止不占内存；只防呆不防恶意——本地单用户服务，超限部分再读满 1GB 才放弃。
const DRAIN_MAX = 1024 * 1024 * 1024;
export async function readBody(req, limit = 25 * 1024 * 1024) {
  const chunks = []; let size = 0, over = false;
  for await (const c of req) {
    size += c.length;
    if (over) { if (size > limit + DRAIN_MAX) break; continue; }
    if (size > limit) { over = true; chunks.length = 0; continue; }
    chunks.push(c);
  }
  if (over) throw httpError(413, "一次发来的内容太多了");
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw httpError(400, "发来的内容读不懂，请刷新页面再试"); }
}
export function bodyObject(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw httpError(400, "发来的内容格式不对，请刷新页面再试");
  return body;
}
export function decodeParam(raw) {
  try { return decodeURIComponent(raw); } catch { throw httpError(400, "这个地址不对，请回到书架重新打开"); }
}

export const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".json": "application/json", ".mp4": "video/mp4", ".webm": "video/webm", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };

// 把读流接到响应上。读流出错（文件刚被更新 / 删掉 / 被别的程序占着）不能让进程退出：
// 没发响应头就回一句人话（原因只进 console），发了就只结束响应；连接断开时销毁读流，不占着文件。
export function pipeStream(s, res) {
  s.on("error", (e) => {
    console.error("[static] 文件读不出来：", e);
    sendError(res, httpError(500, "文件暂时读不出来，请刷新页面再试"));
  });
  res.on("close", () => { if (!s.readableEnded) s.destroy(); });
  return s.pipe(res);
}

// 发文件：对视频支持 Range 请求（拖动进度条需要），其余走整文件。
export function sendFile(req, res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, SAFE_HEADERS); return res.end("not found"); }
    const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
    const range = type.startsWith("video/") ? req.headers.range : null;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      // 后缀区间（bytes=-500）指最后 500 字节；文件比它短就整个文件
      const suffix = m && !m[1] && m[2];
      let start = suffix ? Math.max(0, st.size - Number(m[2])) : m && m[1] ? Number(m[1]) : 0;
      let end = suffix ? st.size - 1 : m && m[2] ? Number(m[2]) : st.size - 1;
      if (!m || start > end || start >= st.size) {
        res.writeHead(416, { ...SAFE_HEADERS, "Content-Range": `bytes */${st.size}` });
        return res.end();
      }
      end = Math.min(end, st.size - 1);
      res.writeHead(206, { ...SAFE_HEADERS, "Content-Type": type, "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Cache-Control": cache });
      if (req.method === "HEAD") return res.end();
      return pipeStream(fs.createReadStream(file, { start, end }), res);
    }
    res.writeHead(200, { ...SAFE_HEADERS, "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes", "Cache-Control": cache });
    if (req.method === "HEAD") return res.end();
    pipeStream(fs.createReadStream(file), res);
  });
}

export function serveStatic(req, res, pathname) {
  if (pathname.startsWith("/videos/")) {
    const base = path.join(ROOT, "videos");
    const file = path.normalize(path.join(base, decodeParam(pathname.slice("/videos/".length))));
    if (!file.startsWith(base + path.sep)) { res.writeHead(403, SAFE_HEADERS); return res.end(); }
    return sendFile(req, res, file, "public, max-age=3600");
  }
  const rel = pathname === "/" ? "/index.html" : pathname;
  const file = path.normalize(path.join(PUBLIC, decodeParam(rel)));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403, SAFE_HEADERS); return res.end(); }   // 带分隔符：同名前缀的兄弟目录（如 public-x/）也不放行
  sendFile(req, res, file, "no-cache");
}

// 服务端自己给出的提示：带 4xx 状态的 httpError，或正文就是 ERR 表里的某一句。这些已经是学习者语言，可以原样回给界面。
// SDK 抛出的错误虽然也带 4xx 状态，但不算——它们由下面 apiErrorMessage 按类型翻译。
const OWN_MESSAGES = new Set([...Object.values(ERR.zh), ...Object.values(ERR.en), ...Object.values(AI_UNREACHABLE)]);
export function ownMessage(e) {
  if (typeof e?.message !== "string" || !e.message || e instanceof Anthropic.APIError) return null;
  if (Number.isInteger(e.status) && e.status >= 400 && e.status < 500) return e.message;
  return OWN_MESSAGES.has(e.message) ? e.message : null;
}

// 把模型 / SDK 的错误映射成面向用户的一句话（错误文案在 prompts.mjs 的 ERR，语言取 cfg.lang）。
// 界面上只给人话：状态码与原始报错进 console，不进返回值（红线 11）。
// 服务端自己的提示（见 ownMessage）原样返回；认不出的一律换成「没有连上服务商」，不再原样透传 e.message。
export function apiErrorMessage(e, cfg, P) {
  const E = ERR[cfg.lang] || ERR.zh;
  if (e?.allModelsFailed) {
    console.warn("[ai] 主帮手与备用帮手均未回应：", e?.status || "", String(e?.message || "").slice(0, 200));
    return AI_UNREACHABLE[cfg.lang] || AI_UNREACHABLE.zh;
  }
  if (e instanceof Anthropic.AuthenticationError) return P.id === "minimax" ? E.badKeyMinimax : E.badKey;
  // 自定义接口的模型名和地址都是手填的：填错时中转站回 404
  if (e instanceof Anthropic.NotFoundError) { console.warn("[ai] 模型或接口不存在：", P?.id, e.status, e.message); return E.modelNotFound; }
  if (e instanceof Anthropic.RateLimitError) return E.rate;
  if (e instanceof Anthropic.APIConnectionTimeoutError) return E.timeout;
  if (e instanceof Anthropic.APIError) { console.warn("[ai]", P?.id, e.status, e.message); return E.api; }
  if (e?.message?.includes("apiKey") || e?.message?.includes("authentication")) { console.warn("[ai] 没有可用的 Key：", e.message); return E.noKey; }
  const own = ownMessage(e);
  if (own) return own;
  console.warn("[ai] 未知错误：", e);
  return E.api;
}
