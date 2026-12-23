// 局域网模式（--lan）：让同一 Wi-Fi 下的电纸本/平板也能用（从 server.mjs 拆出，M3-1）。
// 本机访问不受影响；其他设备第一次打开要输入访问口令，之后用 cookie 记住（一年）。
import crypto from "node:crypto";
import { readJson, writeJson, CONFIG_FILE } from "./store.mjs";
import { SAFE_HEADERS, sendJson } from "./http.mjs";

export const LAN = process.argv.includes("--lan") || process.env.DYNA_LAN === "1";

export function lanCode() {
  const cfg = readJson(CONFIG_FILE, {});
  if (!/^\d{6}$/.test(cfg.lanCode || "")) { cfg.lanCode = String(crypto.randomInt(0, 1e6)).padStart(6, "0"); writeJson(CONFIG_FILE, cfg); }
  return cfg.lanCode;
}
const lanToken = () => crypto.createHash("sha256").update("dynabook-lan:" + lanCode()).digest("hex").slice(0, 40);
export const isLocal = (req) => /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || "");
const cookieOf = (req, k) => (req.headers.cookie || "").split(/;\s*/).map((x) => x.split("=")).find(([a]) => a === k)?.[1];
const sameStr = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const fails = new Map();   // 按来源 IP 限制猜口令：连错 5 次锁 5 分钟
function loginPage(res, msg = "") {
  res.writeHead(200, { ...SAFE_HEADERS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY" });
  res.end(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dynabook</title>
<body style="font:20px sans-serif;background:#fff;color:#000;display:flex;justify-content:center;padding-top:18vh">
<form method="post" action="/__login" style="display:flex;flex-direction:column;gap:16px;width:320px">
<h1 style="margin:0">Dynabook</h1><div>请输入访问口令（电脑上启动窗口里显示的 6 位数字）<br><small>Enter the 6-digit passcode shown on the computer</small></div>
<input name="code" inputmode="numeric" autocomplete="off" autofocus style="font:28px monospace;padding:10px;border:2px solid #000;letter-spacing:6px">
<button style="font:20px sans-serif;padding:12px;border:2px solid #000;background:#000;color:#fff">进入 / Enter</button>
<div style="color:#000;font-weight:bold">${msg}</div></form></body>`);
}
export async function lanGate(req, res, url) {
  if (!LAN || isLocal(req)) return true;
  const tok = cookieOf(req, "dyna_lan");
  if (tok && sameStr(tok, lanToken())) return true;
  const ip = req.socket.remoteAddress || "?";
  if (url.pathname === "/__login" && req.method === "POST") {
    const f = fails.get(ip) || { n: 0, until: 0 };
    if (Date.now() < f.until) { loginPage(res, "错误次数太多，5 分钟后再试 / Too many tries, wait 5 min"); return false; }
    let raw = ""; for await (const c of req) { raw += c; if (raw.length > 1000) break; }
    const code = new URLSearchParams(raw).get("code")?.trim() || "";
    if (sameStr(code.padEnd(6).slice(0, 6), lanCode()) && code.length === 6) {
      fails.delete(ip);
      res.writeHead(303, { Location: "/", "Set-Cookie": `dyna_lan=${lanToken()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict` });
      res.end(); return false;
    }
    f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 5 * 60e3; }
    fails.set(ip, f);
    loginPage(res, "口令不对 / Wrong passcode"); return false;
  }
  if (url.pathname.startsWith("/api/")) { sendJson(res, 401, { error: "需要访问口令 / passcode required" }); return false; }
  loginPage(res); return false;
}

// 本机配对页（iPad 用）：只有 --lan + DYNA_WIFI_ADDRESS 时才有
export function handlePair(req, res, url, wifi, port) {
  if (wifi && url.pathname === "/pair" && isLocal(req) && req.headers.host === `127.0.0.1:${port}`) {
    res.writeHead(200, { ...SAFE_HEADERS, "Content-Type":"text/html; charset=utf-8", "Cache-Control":"no-store", "X-Frame-Options":"DENY" });
    res.end(`<!doctype html><meta charset="utf-8"><title>Dynabook · iPad</title>
        <main style="font:20px system-ui;max-width:560px;margin:12vh auto;padding:32px">
        <h1>Dynabook</h1><p>让 iPad 和电脑连接同一个 Wi-Fi，在 Safari 中打开</p>
        <strong>http://${wifi}:${port}/</strong>
        <p>在 iPad 上输入访问口令</p><b style="font:44px monospace;letter-spacing:8px">${lanCode()}</b>
        <p>登录后选择「漫游模式」或 Free roam。请保持电脑唤醒。</p></main>`);
    return true;
  }
  return false;
}
