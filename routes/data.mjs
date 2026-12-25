// 路由 · data：配置、演示模式端点、学习者档案、备份导出 / 导入。
import fs from "node:fs";
import {
  CONFIG_FILE, DEMO_FILE, PROFILE_FILE, PROVIDERS,
  providerOf, hasCredentials, loadConfig, saveConfig, langOf, normalizeBaseURL, customComplete, flashEndpoint,
  isMock, demoActive, MOCK_FLAG, loadProfile, writeJson,
} from "../lib/store.mjs";
import { sendJson, readBody, bodyObject, httpError } from "../lib/http.mjs";
import { ERR } from "../prompts.mjs";
import { LAN } from "../lib/lan.mjs";
import { exportBackup, importBackup } from "../lib/backup.mjs";
import { seedDemo } from "../lib/demo-seed.mjs";

// 接口地址的「主机」：协议 + 主机名 + 端口（主机名不分大小写，默认端口不算）。路径不算——同一主机下带不带 /v1、结尾斜杠、别的路径都是同一个主机。
// 解析不了的记为 null；空串表示「用服务商默认地址」
const hostOf = (u) => {
  if (typeof u !== "string" || !u) return null;
  try { const x = new URL(u); return x.protocol === "https:" ? x.host.toLowerCase() : null; } catch { return null; }
};

export async function handleData(req, res, url, p, m) {
  if (p === "/api/config" && m === "GET") {
    const cfg = loadConfig();
    // 不把 key 本身发给前端，只告诉它配没配
    const providers = Object.fromEntries(Object.keys(PROVIDERS).map((id) => {
      const P = providerOf(cfg, id);
      return [id, { label: P.label, model: P.model, fastModel: PROVIDERS[id].fastModel, baseURL: P.baseURL, hasKey: hasCredentials(cfg, id), defaultModel: PROVIDERS[id].model, defaultBaseURL: PROVIDERS[id].baseURL }];
    }));
    // firstRun / mockLocked / demoActive 三个演示模式字段见 lib/mock.mjs 头注释；firstRun 只读判断，不写任何文件
    sendJson(res, 200, { provider: cfg.provider, hasKey: hasCredentials(cfg), flashAvailable: Boolean(flashEndpoint(cfg)), effort: cfg.effort, speed: cfg.speed, lang: cfg.lang, providers, mock: isMock(), lan: LAN, firstRun: !MOCK_FLAG && !fs.existsSync(CONFIG_FILE), mockLocked: MOCK_FLAG, demoActive: demoActive() });
    return true;
  }
  if (p === "/api/config" && m === "POST") {
    const body = await readBody(req);
    const cfg = loadConfig();
    // 服务商名只能是表里真有的那几个：constructor / __proto__ / toString 这类原型上的名字，过去会被当成合法服务商存进去
    if (body.provider !== undefined) {
      if (typeof body.provider !== "string" || !Object.hasOwn(PROVIDERS, body.provider)) throw httpError(400, "没有这个服务商，请回到设置页重新选择");
      cfg.provider = body.provider;
    }
    if (body.lang) cfg.lang = langOf(body.lang);
    if (["fast", "deep"].includes(body.speed)) cfg.speed = body.speed;
    const id = cfg.provider;
    // 这次请求带没带新的 Key、这个服务商在配置文件里有没有存着 Key——下面先存 Key 再看地址，所以都先记下来
    const newKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    const storedKey = typeof cfg.keys?.[id] === "string" && cfg.keys[id] !== "";
    if (newKey) cfg.keys[id] = newKey;
    if (["low", "medium", "high"].includes(body.effort)) cfg.effort = body.effort;
    if (typeof body.model === "string") {
      const model = body.model.trim();
      if (!model) delete cfg.models[id];
      else if (/^[A-Za-z0-9._:@-]+$/.test(model)) cfg.models[id] = model;
    }
    if (typeof body.baseURL === "string") {
      // 存成不带 /v1 的根地址（使用者填 https://xxx/v1 也行）；自定义接口只能走 https
      const u = normalizeBaseURL(body.baseURL);
      // Key 与接口地址绑定（server-04）：配置文件里给这个服务商存着 Key，这次却要把地址换到另一个主机，又没带新的 Key → 不让存。
      // 已存的 Key 只认它当初登记的那个主机：只改地址的话，这把 Key 以后每次请求都会原样发给新的主机。
      // 只看「主机」（见 hostOf）：同一主机下路径写法不同不算换地址；清空地址 = 换回服务商默认主机，算换地址。
      // 命令行 / 环境里给的 Key 不在配置文件里，不在限制之内。写不出来有效主机的地址（非 https、端口写错）本来就连不上，不用拦。
      const to = !u ? (hostOf(PROVIDERS[id].baseURL) ?? "default") : hostOf(u);
      if (to !== null && to !== (hostOf(providerOf(cfg, id).baseURL) ?? "default") && storedKey && !newKey) {
        throw httpError(400, cfg.lang === "en" ? "The endpoint address changed. Please enter the API key again." : "换了接口地址，请重新填写 Key", "baseurl_needs_key");
      }
      if (!u) delete cfg.baseURLs[id];
      else if (/^https:\/\/\S+$/.test(u)) cfg.baseURLs[id] = u;
    }
    // 自定义接口没有默认值：选了它、这次又存了 Key，地址和模型就必须同时在——否则存进去也用不了，每次调用都会报「还没填全」
    if (id === "custom" && typeof body.apiKey === "string" && body.apiKey.trim() && !customComplete(cfg)) throw httpError(400, ERR[cfg.lang].customIncomplete);
    saveConfig(cfg);
    sendJson(res, 200, { ok: true, hasKey: hasCredentials(cfg) });
    return true;
  }

  // ---------- 演示模式：运行时演示态（审计表见 lib/mock.mjs）。三个端点都在 /api/ 下，自动走局域网口令门 ----------
  // 只种演示数据，不改变演示态（幂等）：给 npm run check:full 这类脚本用
  if (p === "/api/demo/seed" && m === "POST") {
    await readBody(req);
    const r = seedDemo();
    sendJson(res, 200, { ok: true, appended: r.appended, firstTime: r.firstTime, counts: r.counts });
    return true;
  }
  // 进入演示：只在没有任何 Key 时可用（有 Key 返回 409，前端据此不显示入口）；写入演示态并种演示数据
  if (p === "/api/demo/enter" && m === "POST") {
    await readBody(req);
    if (hasCredentials(loadConfig())) throw httpError(409, "这台电脑已经填了 Key，不需要再进入演示");
    const r = seedDemo();
    writeJson(DEMO_FILE, { active: true, updatedAt: new Date().toISOString() });
    sendJson(res, 200, { ok: true, appended: r.appended, firstTime: r.firstTime, counts: r.counts });
    return true;
  }
  // 退出演示：只把演示态关掉。演示数据（引导课本、证据、笔记、提案）全部保留——账本只追加，界面会把这一点说清
  if (p === "/api/demo/exit" && m === "POST") {
    await readBody(req);
    writeJson(DEMO_FILE, { active: false, updatedAt: new Date().toISOString() });
    sendJson(res, 200, { ok: true, demoActive: demoActive(), mock: isMock() });
    return true;
  }

  if (p === "/api/profile" && m === "GET") { sendJson(res, 200, loadProfile()); return true; }
  if (p === "/api/profile" && m === "POST") {
    const body = await readBody(req);
    const prof = loadProfile();
    if (body.text !== undefined) prof.text = String(body.text ?? "");
    if (body.age !== undefined) prof.age = String(body.age ?? "").trim().slice(0, 20);
    if (body.preference !== undefined) prof.preference = String(body.preference ?? "").trim().slice(0, 80);
    prof.updatedAt = new Date().toISOString();
    writeJson(PROFILE_FILE, prof);
    sendJson(res, 200, prof);
    return true;
  }

  if (p === "/api/data/export" && m === "GET") {
    sendJson(res, 200, exportBackup({ now: new Date() }));
    return true;
  }
  if (p === "/api/data/import" && m === "POST") {
    const body = bodyObject(await readBody(req));
    const stats = importBackup(body);
    sendJson(res, 200, { ok: true, ...stats });
    return true;
  }
  return false;
}
