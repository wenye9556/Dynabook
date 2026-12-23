// HTTP 工具：JSON 响应、请求体体积上限、错误映射、静态文件与视频 Range。
// 从 server.mjs 拆出（M3-1）：所有路由模块与 LAN 网关共用这一份，安全头与 25MB 上限只有一处定义。
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { ROOT } from "./config.mjs";
import { ERR } from "../prompts.mjs";

const PUBLIC = path.join(ROOT, "public");

export function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

// 统一错误响应：未发响应头时按 e.status（默认 500）回 JSON；已开始流式响应时只结束
export function sendError(res, e) {
  if (!res.headersSent) sendJson(res, e.status || 500, { error: e.message });
  else res.end();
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

// 发文件：对视频支持 Range 请求（拖动进度条需要），其余走整文件。
export function sendFile(req, res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, SAFE_HEADERS); return res.end("not found"); }
    const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
    const range = type.startsWith("video/") ? req.headers.range : null;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      let start = m && m[1] ? Number(m[1]) : 0;
      let end = m && m[2] ? Number(m[2]) : st.size - 1;
      if (!m || start > end || start >= st.size) {
        res.writeHead(416, { ...SAFE_HEADERS, "Content-Range": `bytes */${st.size}` });
        return res.end();
      }
      end = Math.min(end, st.size - 1);
      res.writeHead(206, { ...SAFE_HEADERS, "Content-Type": type, "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Cache-Control": cache });
      if (req.method === "HEAD") return res.end();
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...SAFE_HEADERS, "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes", "Cache-Control": cache });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

export function serveStatic(req, res, pathname) {
  if (pathname.startsWith("/videos/")) {
    const base = path.join(ROOT, "videos");
    const file = path.normalize(path.join(base, decodeURIComponent(pathname.slice("/videos/".length))));
    if (!file.startsWith(base + path.sep)) { res.writeHead(403, SAFE_HEADERS); return res.end(); }
    return sendFile(req, res, file, "public, max-age=3600");
  }
  const rel = pathname === "/" ? "/index.html" : pathname;
  const file = path.normalize(path.join(PUBLIC, decodeURIComponent(rel)));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403, SAFE_HEADERS); return res.end(); }   // 带分隔符：同名前缀的兄弟目录（如 public-x/）也不放行
  sendFile(req, res, file, "no-cache");
}

// 服务端自己给出的提示：带 4xx 状态的 httpError，或正文就是 ERR 表里的某一句。这些已经是学习者语言，可以原样回给界面。
// SDK 抛出的错误虽然也带 4xx 状态，但不算——它们由下面 apiErrorMessage 按类型翻译。
const OWN_MESSAGES = new Set([...Object.values(ERR.zh), ...Object.values(ERR.en)]);
export function ownMessage(e) {
  if (typeof e?.message !== "string" || !e.message || e instanceof Anthropic.APIError) return null;
  if (Number.isInteger(e.status) && e.status >= 400 && e.status < 500) return e.message;
  return OWN_MESSAGES.has(e.message) ? e.message : null;
}

// 把模型 / SDK 的错误映射成面向用户的一句话（错误文案在 prompts.mjs 的 ERR，语言取 cfg.lang）。
// 界面上只给人话：状态码与原始报错进 console，不进返回值（红线 11）。
// 服务端自己的提示（见 ownMessage）原样返回；认不出的一律换成「没有连上服务商」，不再原样透传 e.message。
export function apiErrorMessage(e, cfg, P) {
  const E = ERR[cfg.lang];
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
