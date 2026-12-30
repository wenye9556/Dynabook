// 局域网模式（--lan）：让同一 Wi-Fi 下的电纸本/平板也能用（从 server.mjs 拆出，M3-1）。
// 本机访问不受影响；其他设备第一次打开要输入访问口令，之后用 cookie 记住（一年）。
import crypto from "node:crypto";
import { isIP } from "node:net";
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
// 公网隧道（Cloudflare Tunnel 等）：连接从本机回环进来，但 Host 是隧道域名。
// 只放行 DYNA_PUBLIC_HOST 指定的那个域名（不含端口，大小写不敏感），并且这类请求照旧走口令门，不按本机放行。
export function publicHost() {
  return String(process.env.DYNA_PUBLIC_HOST || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
}
const hostName = (req) => String(req.headers?.host || "").trim().toLowerCase().replace(/:\d+$/, "");
export const isTunnel = (req) => { const h = publicHost(); return Boolean(h) && hostName(req) === h; };
// 猜口令节流用的来源 IP：隧道请求从 127.0.0.1 进来，优先用 Cloudflare 的 CF-Connecting-IP；
// serveo 隧道没有 CF 头，但它会在服务端用真实访客 IP 覆盖 x-real-ip 与 x-forwarded-for（2026-12-30 探针实测伪造值被改写），
// 所以这两个头作为回退（先用 isIP 校验格式，防异常字符串撑爆节流表）。非隧道请求一律不信任何转发头。
export const clientIp = (req) => {
  const remote = req.socket?.remoteAddress || "?";
  if (!isTunnel(req)) return remote;
  const cf = String(req.headers?.["cf-connecting-ip"] || "").trim();
  if (cf) return cf;
  const xrip = String(req.headers?.["x-real-ip"] || "").trim();
  if (isIP(xrip)) return xrip;
  const firstXff = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  if (isIP(firstXff)) return firstXff;
  return remote;
};
const cookieOf = (req, k) => (req.headers.cookie || "").split(/;\s*/).map((x) => x.split("=")).find(([a]) => a === k)?.[1];
// 测试者代号（可选）：局域网登录页填的名字，存进 cookie，只用于给数据打标签（笔记本 / 交互事件），不参与权限判断。
// 只留字母、数字、汉字、空格、下划线、连字符，最多 24 个字；去掉控制字符与尖括号，避免写进报告时出怪字符。
export function cleanTester(raw) {
  if (typeof raw !== "string") return "";
  let s = raw;
  try { s = decodeURIComponent(s); } catch {}
  return s.replace(/[^\p{L}\p{N}_\- ]/gu, "").replace(/\s+/g, " ").trim().slice(0, 24);
}
export function testerOf(req) {
  const raw = cookieOf(req, "dyna_tester");
  return raw ? cleanTester(raw) : "";
}
// 公网测试轮次里代号是必填的（2026-12-30 补）：没填代号的数据不带 tester 字段，既会和本机主人自己的本子混在一起，
// 事后也分不出是谁做的。由 scripts/start-tunnel.mjs 设 DYNA_TESTER_REQUIRED=1 打开，只作用于公网隧道请求；
// 本机与局域网照旧可选（改这里之前先读 test/lan-tester.test.mjs 里「没填代号行为不变」的断言）。
export const testerRequired = () => process.env.DYNA_TESTER_REQUIRED === "1";
// 定长比较，不让比较耗时泄露口令。长度按字节算：多字节字符的码元数和字节数可能不一样，只比码元数就交给 timingSafeEqual 会抛错
const sameStr = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const fails = new Map();   // 按来源 IP 限制猜口令：连错 5 次锁 5 分钟
function loginPage(res, msg = "", needTester = false) {
  const testerLabel = needTester
    ? "你的代号（必填，方便我们认出你的记录） / Your name or code (required so we can tell your work apart)"
    : "你的代号（可选，方便我们认数据） / Your name or code (optional)";
  const testerMark = needTester ? `<div>请先给自己起一个代号（比如名字或昵称），每个代号是各自独立的书架。<br><small>Pick a name first — each name gets its own shelf.</small></div>` : "";
  res.writeHead(200, { ...SAFE_HEADERS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY" });
  res.end(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dynabook</title>
<body style="font:20px sans-serif;background:#fff;color:#000;display:flex;justify-content:center;padding-top:18vh">
<form method="post" action="/__login" style="display:flex;flex-direction:column;gap:16px;width:320px">
<h1 style="margin:0">Dynabook</h1><div>请输入访问口令（电脑上启动窗口里显示的 6 位数字）<br><small>Enter the 6-digit passcode shown on the computer</small></div>
<input name="code" inputmode="numeric" autocomplete="off" autofocus style="font:28px monospace;padding:10px;border:2px solid #000;letter-spacing:6px">
<input name="tester" maxlength="24" autocomplete="off" placeholder="${testerLabel}" style="font:16px sans-serif;padding:10px;border:2px solid #000">
${testerMark}
<button id="lanEnterBtn" style="font:20px sans-serif;padding:12px;border:2px solid #000;background:#000;color:#fff">进入 / Enter</button>
<div style="color:#000;font-weight:bold">${msg}</div></form>
<script>document.querySelector('form').addEventListener('submit',function(){var b=document.getElementById('lanEnterBtn');if(b&&!b.disabled){b.disabled=true;b.textContent='正在进入，请稍候… / Opening…';}});</script></body>`);
}
// local：调用方已经判过「这次连接算不算本机」（server.mjs 会把隧道请求算作非本机）；不传时按老规则。
export async function lanGate(req, res, url, local = isLocal(req) && !isTunnel(req)) {
  if (!LAN && !isTunnel(req)) return true;
  if (local) return true;
  const tok = cookieOf(req, "dyna_lan");
  if (tok && sameStr(tok, lanToken())) return true;
  const ip = clientIp(req);
  // 公网隧道 + 要求代号：口令正确但没填代号时，不放行、不生成登录 cookie，提示补填（口令必须先验证，否则等于绕过口令门）。
  const needTester = testerRequired() && isTunnel(req);
  if (url.pathname === "/__login" && req.method === "POST") {
    const f = fails.get(ip) || { n: 0, until: 0 };
    if (Date.now() < f.until) { loginPage(res, "错误次数太多，5 分钟后再试 / Too many tries, wait 5 min"); return false; }
    // 读表单体：没读完（连接断了）或读不出来，都当作空口令，走下面的「口令不对」并计入节流
    let raw = "";
    try { const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 1000) break; chunks.push(c); } raw = Buffer.concat(chunks).toString("utf8"); } catch {}
    const params = new URLSearchParams(raw);
    const code = params.get("code")?.trim() || "";
    const tester = cleanTester(params.get("tester") || "");
    // 口令是 6 位数字。多字节字符、位数不对、表单残缺，一律按「口令不对」处理并计入节流——不合法的输入不能绕过计数
    if (/^\d{6}$/.test(code) && sameStr(code, lanCode())) {
      fails.delete(ip);
      // 公网要求代号时，口令对但没填代号：照旧停在登录页要求补填。这一步不计入口令节流（是漏填一项，不是猜口令）。
      if (needTester && !tester) {
        loginPage(res, "请填一个代号，方便我们认出你的记录 / Please enter a name or code so we can tell your work apart", true); return false;
      }
      const lanCookie = `dyna_lan=${lanToken()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`;
      const headers = { Location: "/", "Set-Cookie": tester ? [lanCookie, `dyna_tester=${encodeURIComponent(tester)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`] : lanCookie };
      res.writeHead(303, headers);
      res.end(); return false;
    }
    f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 5 * 60e3; }
    fails.set(ip, f);
    loginPage(res, "口令不对 / Wrong passcode"); return false;
  }
  if (url.pathname.startsWith("/api/")) { sendJson(res, 401, { error: "需要访问口令 / passcode required" }); return false; }
  loginPage(res, "", needTester); return false;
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
