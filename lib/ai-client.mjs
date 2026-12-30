// AI 客户端辅助：按服务商拼请求、解析模型输出、拼上下文、DeepSeek Flash 短答、Windows 手写识别 worker。
// 从 server.mjs 拆出（M3-1）：真实调用路径与提示词协议一个字符不改。
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { ROOT, resolveOpts } from "./config.mjs";
import { CTX, ERR, ROAM } from "../prompts.mjs";
import { PROVIDERS, langOf, providerOf, getClient, flashEndpoint, loadConfig, normalizeBaseURL } from "./store.mjs";
import { readProjected } from "./evidence.mjs";
import { deriveMastery } from "./mastery.mjs";
import { loadVault } from "./vault.mjs";
import { listAssignments } from "./assignments.mjs";

// 按服务商拼请求，并返回对应的 messages 接口。
// MiniMax：思考常开，支持 output_config.effort；不发 betas / fallbacks / cache_control（文档未列出，它自己会自动做前缀缓存）。
// Anthropic：Opus 5.5 思考常开，用 effort 控制深度；开启服务端拒答回退；系统提示词打缓存标记。
// quick：要快的调用（插画）。MiniMax 用 thinking.budget_tokens 限制思考长度（实测 70s → 25s，画质相当）；Claude 用低 effort。
// live：每回合的教学请求。「实时」模式下换成快模型（若该服务商有）
export function buildRequest(cfg, { system, messages, max_tokens = 16000, format, quick = false, live = false }) {
  const P = providerOf(cfg);
  if (live && cfg.speed === "fast" && PROVIDERS[P.id].fastModel) P.model = PROVIDERS[P.id].fastModel;
  const client = getClient(cfg);
  if (P.id === "anthropic") {
    return {
      api: client.beta.messages,
      params: {
        model: P.model, max_tokens, messages,
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        output_config: { effort: quick ? "low" : cfg.effort, ...(format ? { format } : {}) },
      },
    };
  }
  // OpenRouter 的 Anthropic 兼容端点：默认会走「思考」块，免费模型上首字可能几十秒；
  // 这里显式关掉思考（与 flashReply 的 thinking.disabled 一致），并省掉它不认识的 output_config。
  if (P.id === "custom" && /^https:\/\/openrouter\.ai(\/|$)/i.test(P.baseURL || "")) {
    return { api: client.messages, params: { model: P.model, max_tokens, messages, system, thinking: { type: "disabled" } } };
  }
  return {
    api: client.messages,
    params: { model: P.model, max_tokens, messages, system, output_config: { effort: cfg.effort }, ...(quick ? { thinking: { type: "enabled", budget_tokens: 1024 } } : {}) },
  };
}

// ---------------- 主备模型互备（r7/model-backup） ----------------
// 只在 config.json 配了非空 fallbacks 数组时启用（每项 { baseURL, model, key }）；没配时行为与原来完全一致。
export function backupEndpoints(cfg) {
  const list = Array.isArray(cfg?.fallbacks) ? cfg.fallbacks : [];
  return list
    .filter((f) => f && typeof f.key === "string" && f.key && typeof f.model === "string" && f.model && typeof f.baseURL === "string" && f.baseURL)
    .map((f) => ({ key: f.key, baseURL: normalizeBaseURL(f.baseURL), model: f.model, label: f.label || "Backup" }));
}
function backupConfigs(cfg) {
  return backupEndpoints(cfg).map((b) => ({
    ...cfg,
    provider: "custom",
    keys: { ...(cfg.keys || {}), custom: b.key },
    models: { ...(cfg.models || {}), custom: b.model },
    baseURLs: { ...(cfg.baseURLs || {}), custom: b.baseURL },
  }));
}
const isCallAborted = (e, signal) => Boolean(signal?.aborted || e?.name === "AbortError");
const tagAllFailed = (e) => { const err = e instanceof Error ? e : new Error(String(e || "model call failed")); err.allModelsFailed = true; return err; };

// 非流式主备调用：优先主模型，失败（非调用方主动取消 / 超时中止）依次换备用；全部失败抛出带 allModelsFailed 的错误供统一人话提示。
export async function createWithBackup(cfg, buildOpts, reqOpts = {}) {
  const chain = [cfg, ...backupConfigs(cfg)];
  let lastErr = null;
  for (let i = 0; i < chain.length; i++) {
    try {
      const { api, params } = buildRequest(chain[i], buildOpts);
      const msg = await api.create(params, { maxRetries: 0, ...reqOpts });
      if (i > 0) console.warn(`[ai] 备用模型已接管完成（第 ${i + 1} 个模型）`);
      return msg;
    } catch (e) {
      lastErr = e;
      if (isCallAborted(e, reqOpts.signal)) throw e;
      console.warn(`[ai] 第 ${i + 1} 个模型调用失败${i + 1 < chain.length ? "，尝试下一个备用模型" : "，已无备用"}：`, e.status || e.code || e.message);
    }
  }
  // 未配置备用模型时原样抛出主模型错误，保持既有报错分类（无 Key / 限速 / 故障 / 超时）与文案完全不变
  throw chain.length > 1 ? tagAllFailed(lastErr) : lastErr;
}

// 流式主备调用：只在「尚未向外吐过任何文字」时切换备用模型，防止半段内容后换模型造成重复或混杂；返回 { msg, params }。
export async function streamWithBackup(cfg, buildOpts, reqOpts = {}, hooks = {}) {
  const chain = [cfg, ...backupConfigs(cfg)];
  let lastErr = null;
  for (let i = 0; i < chain.length; i++) {
    let sentChars = 0;
    try {
      const { api, params } = buildRequest(chain[i], buildOpts);
      hooks.onParams?.(params);
      const stream = api.stream(params, { maxRetries: 0, ...reqOpts });
      hooks.onStream?.(stream);
      stream.on("text", (t) => { sentChars += String(t || "").length; hooks.onText?.(t); });
      const msg = await stream.finalMessage();
      if (i > 0) console.warn(`[ai] 流式请求已由第 ${i + 1} 个备用模型完成`);
      return { msg, params };
    } catch (e) {
      lastErr = e;
      if (sentChars > 0 || isCallAborted(e, reqOpts.signal)) throw e;
      console.warn(`[ai] 第 ${i + 1} 个流式模型未出字即失败：`, e.status || e.code || e.message);
    }
  }
  throw chain.length > 1 ? tagAllFailed(lastErr) : lastErr;
}

// 从模型输出里取出 JSON 对象（MiniMax 不保证结构化输出，可能夹带说明文字或代码块）
export function extractJson(text, lang) {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error(ERR[lang].noJson);
  return JSON.parse(text.slice(a, b + 1));
}

// ---------- 上下文拼装 ----------
// map（可选）：readLearningMap() 的结果 { misconceptions, weak, tasks }（名称数组）；没有就是 null / 不传。
export function buildTurnContext(nb, profile, body, map = null) {
  const C = CTX[langOf(nb.lang)];
  const lines = [];
  lines.push(C.profile, profile.text?.trim() || C.noProfile, "");
  // HS-5：结构化画像（年龄/年级、讲解偏好）。只在非空时追加一行；两栏都空时上下文与改动前逐字节一致。
  // 不改 prompts.mjs（冻结），旧行（档案/笔记本/路径/交流/页面）的顺序与内容不变。
  const age = String(profile.age ?? "").trim(), pref = String(profile.preference ?? "").trim();
  if (age || pref) {
    const en = langOf(nb.lang) === "en";
    const parts = [];
    if (age) parts.push(en ? `Age/grade: ${age}` : `年龄/年级：${age}`);
    if (pref) parts.push(en ? `Preferences: ${pref}` : `讲解偏好：${pref}`);
    lines.push((en ? "[Learner profile] " : "【学习者画像】") + parts.join(en ? "; " : "；"));
  }
  // learn-12：学习地图（仍在的误解 / 还比较薄弱的概念 / 待办任务），由调用方用 readLearningMap() 只读取好传入。
  // 与画像同一做法：只在非空时追加；没有地图时上下文与改动前逐字节一致，旧行的顺序与内容不变。
  const mapLines = learningMapLines(langOf(nb.lang), map);
  if (mapLines) lines.push(...mapLines);
  lines.push(C.notebook, `${C.purpose}: ${nb.purpose}`);
  if (nb.motivation) lines.push(`${C.motivation}: ${nb.motivation}`);
  if (nb.depth) lines.push(`${C.depth}: ${nb.depth}`);
  lines.push("", C.plan);
  if (nb.plan?.nodes?.length) {
    const mark = { todo: "○", doing: "◐", done: "●" };
    lines.push(nb.plan.title || "");
    for (const n of nb.plan.nodes) lines.push(`${mark[n.status] || "○"} ${n.id} ${n.name} (${n.status})`);
  } else lines.push(C.noPlan);
  lines.push("", C.log);
  // 按字数从新往旧取记录（约 6000 字），而不是固定条数：一个回合会写好几条，固定 20 条只够记住最近 4 轮
  const log = [];
  for (let i = (nb.log || []).length - 1, n = 0; i >= 0 && n < 6000; i--) { log.unshift(nb.log[i]); n += String(nb.log[i].text).length + 12; }
  if (!log.length) lines.push(C.none);
  for (const e of log) lines.push(`${C.who[e.who] || C.who.sys}: ${e.text}`);
  lines.push("", C.page(body.pageIndex + 1, nb.pages.length), body.elements || C.blank, "", C.turn);
  const t = body.trigger;
  if (t === "start") lines.push(C.start);
  else if (t === "lasso") lines.push(C.lasso(JSON.stringify(body.lasso)));
  else if (t === "ask") lines.push(C.ask);
  else lines.push(C.idle);
  return lines.join("\n");
}

// 学习地图进课堂上下文（learn-12）：标签跟笔记本语言，名称原样取自知识库与任务清单。标签写在这里而不写进 prompts.mjs（冻结，只许追加），
// 与 HS-5 的画像标签同一做法。每类最多 4 条、每条最多 24 字，整段（抬头 + 三行）中文约 430 字、英文约 660 字符。
// 抬头里写明三条规矩：只在和当前问题有关时参考、不据此评价学习者、不宣布掌握也不替学习者标 done——
// 地图是账本里的现状，不能替代学习者在这本笔记本里的实际表现（红线 4：不自动判定掌握）。
const MAP_TEXT = {
  zh: {
    head: "【学习地图】",
    note: "（来自证据账本的当前状态，仅供参考：只在和当前问题有关时参考；不要据此评价学习者；不要仅凭它宣布掌握或把路径节点标成 done——节点是否完成，仍按本笔记本里学习者的实际表现判断）",
    rows: [["misconceptions", "仍在的误解：", "；"], ["weak", "还比较薄弱的概念：", "；"], ["tasks", "待办任务：", "；"]],
  },
  en: {
    head: "[Learning map]",
    note: " (current status from the evidence record; for reference only: use it only when relevant to the question at hand; don't judge the learner by it; don't declare mastery or mark path nodes done on its basis alone — whether a node is done still depends on what the learner shows in this notebook)",
    rows: [["misconceptions", "Active misconceptions: ", "; "], ["weak", "Weaker concepts: ", "; "], ["tasks", "Open tasks: ", "; "]],
  },
};
const MAP_LIMIT = 4, MAP_TITLE = 24;
function learningMapLines(lang, map) {
  const T = MAP_TEXT[lang];
  const rows = T.rows.map(([key, label, sep]) => {
    const items = (Array.isArray(map?.[key]) ? map[key] : [])
      .filter((x) => typeof x === "string" && x.trim())
      .slice(0, MAP_LIMIT)
      .map((x) => x.trim().slice(0, MAP_TITLE));
    return items.length ? label + items.join(sep) : null;
  }).filter(Boolean);
  return rows.length ? [T.head + T.note, ...rows] : null;
}

// 知识库卡片的解析结果按「文件有没有变」缓存：只看每张卡片的修改时间与大小（走目录 + stat，不到 1 毫秒），
// 比每次重新读 27 张卡片再解析（约 30–45 毫秒，而且是在课堂回合里同步占着）便宜两个数量级。
// 老师通过提案改了知识库，卡片文件的修改时间或大小会变，缓存自动失效。范围与 lib/vault.mjs 的 readOfficialFiles 一致：
// concepts 目录下、不以 _ 或 . 开头的 .md 文件。
let vaultCache = null;
function vaultSignature(vaultDir) {
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".md")) { const st = fs.statSync(full); out.push(`${full}:${st.mtimeMs}:${st.size}`); }
    }
  };
  walk(path.join(vaultDir, "concepts"));
  return out.sort().join("|");
}
function loadVaultCached(vaultDir) {
  const signature = vaultSignature(vaultDir);
  if (vaultCache?.dir === vaultDir && vaultCache.signature === signature) return vaultCache.vault;
  const vault = loadVault(vaultDir);
  vaultCache = { dir: vaultDir, signature, vault };
  return vault;
}

// 学习地图（只读）：仍在的误解、还比较薄弱的概念、未完成的任务——给课堂回合当上下文。
// 只用现成的函数取状态：证据投影 readProjected、掌握度 deriveMastery、任务清单 listAssignments、知识库 loadVault；不写任何文件、不改掌握度。
// 返回 { misconceptions, weak, tasks }（名称数组）；没有相关状态（新学习者、空账本）返回 null。
// 读账本出错时也返回 null——这一段只是锦上添花，静默跳过，绝不让课堂回合因此失败。
export function readLearningMap(opts = {}) {
  try {
    const { dataDir, vaultDir } = resolveOpts(opts);
    const { items } = readProjected({ dataDir, vaultDir });
    const open = listAssignments({ dataDir, vaultDir }).filter((a) => a && a.status !== "completed");
    // 新学习者：账本与任务都是空的，连知识库都不用读（解析卡片要几十毫秒）
    if (!items.length && !open.length) return null;
    const vault = loadVaultCached(vaultDir);
    const { states } = deriveMastery(vault.nodes, items, { now: opts.now ? new Date(opts.now) : new Date() });
    const name = (id) => String(vault.byId.get(id)?.title || id);
    const nodes = [...vault.byId.values()];
    // 仍在的误解：误解卡片自己的标题已经带「误解：」前缀，这里去掉，免得与行首标签重复
    const misconceptions = nodes
      .filter((n) => n.type === "misconception" && states[n.id]?.state === "misconception")
      .map((n) => name(n.id).replace(/^误解[:：]\s*/, ""));
    // 还比较薄弱的概念：状态是「证据不足」或「初步理解」，且背后确实有已确认的作答证据——
    // 只有「待确认建议」的不算（建议没确认就不计分，也不能拿来判断薄弱）；只是「看见过」（只有 exposure 证据）的也不算；
    // 被误解压住的概念由误解本身代表，不重复列。证据多的在前，同样多时最近碰过的在前。
    const weak = nodes
      .filter((n) => n.type === "concept" && ["insufficient", "emerging"].includes(states[n.id]?.state) && states[n.id].evidenceCount > 0)
      .sort((a, b) => states[b.id].evidenceCount - states[a.id].evidenceCount || String(states[b.id].lastEvidenceAt || "").localeCompare(String(states[a.id].lastEvidenceAt || "")))
      .map((n) => name(n.id));
    // 待办任务：没完成的老师 / 同桌任务，按标题
    const tasks = open.map((a) => String(a.title || vault.byId.get((a.conceptIds || []).find((id) => vault.byId.has(id)))?.title || a.id || ""));
    if (!misconceptions.length && !weak.length && !tasks.length) return null;
    return { misconceptions, weak, tasks };
  } catch {
    return null;
  }
}

// One local recognizer per server. Keep FIFO slots for canceled requests so
// a late result can never be matched to the next writer.
let inkWorker;
export function startInkWorker() {
  const child = spawn("powershell.exe", ["-NoProfile","-NonInteractive","-File",path.join(ROOT,"recognize.ps1")],
    { windowsHide:true, stdio:["pipe","pipe","ignore"] });
  const queue = [];
  const worker = {child,queue};
  const stop = () => {
    if (inkWorker === worker) inkWorker = null;
    for (const finish of queue.splice(0)) finish(null);
  };
  child.once("error",stop);
  child.stdin.once("error",stop);
  child.once("close",stop);
  createInterface({input:child.stdout}).on("line", line => {
    const finish = queue.shift();
    try { finish?.(JSON.parse(line)); } catch { finish?.(null); }
  });
  return worker;
}
export function ensureInkWorker() { inkWorker ||= startInkWorker(); }
export function recognizeInk(ink, signal) {
  if (process.platform !== "win32" || process.env.DYNA_WINDOWS_INK === "0" || !ink || !Array.isArray(ink.strokes) ||
      ink.strokes.length < 4 || ink.strokes.length > 160 ||
      !ink.strokes.every(s => Array.isArray(s) && s.length <= 400 && s.length%2 === 0 && s.every(Number.isSafeInteger)) ||
      !Array.isArray(ink.groups) || ink.groups.length > 24 ||
      !ink.groups.every(g => Array.isArray(g) && g.length <= 160 && g.every(i => Number.isInteger(i) && i>=0 && i<ink.strokes.length))) return null;
  return new Promise(resolve => {
    const {child,queue} = inkWorker ||= startInkWorker();
    if (queue.length >= 8 || signal.aborted) return resolve(null);
    const timer = setTimeout(() => { child.kill(); resolve(null); },5000);
    queue.push(value => {
      clearTimeout(timer);
      resolve(signal.aborted ? null : value);
    });
    child.stdin.write(JSON.stringify({strokes:ink.strokes,groups:ink.groups})+"\n");
  });
}

export const TEXT_PARTNER = `你是一起写笔记的伙伴。根据手写识别的整句和按笔顺逐字候选还原自然的原话。每组候选用 | 分隔，结合上下文选择，注意专业名词。若用户纠正上题，直接解释更正后的概念。用原话的语言自然回答，知识题要准确，闲聊要简短。直接输出一个 JSON 对象 {"reading":"原话","tool":"write","side":"below","text":"回答，最多96字符，不换行"}。不确定或需看图则只输出 {"tool":"vision"}。`;
export function textTurn(hints, trigger, correction, recent, language) {
  if (!hints || correction || !["idle","ask"].includes(trigger)) return null;
  const {whole,alternatives} = hints;
  const best = alternatives.map(a=>a.split("|")[0]).join("");
  const line = whole+" "+best;
  if (!/(什么|怎么|为何|为什么|多少|你好|在干|是谁|解释|意思|不是|^no[.,， ]*是)/i.test(line)
    || /画|这[个里张幅条]|上面|下面|左边|右边|旁边|它|涂|颜色|形状|几条|几只|几[个种]/.test(line)) return null;
  const fixing = /^(no\b|不是|我说的是)/i.test(whole);
  return JSON.stringify({language,whole,alternatives,
    instruction:fixing ? "正在纠正上一题。忽略开头的否定词，直接解释后面的概念。不要解释 No。" : undefined,
    history:recent.slice(-2).map(({reading,text})=>({reading,text}))});
}

// endpoint：OpenAI 兼容接口的地址 / Key / 模型（见 store.mjs 的 flashEndpoint——环境变量的 DeepSeek 官方接口，或设置里的「自定义接口」）。
async function flashOnce(content, signal, system, endpoint) {
  if (!endpoint) throw new Error("no flash endpoint");
  // 只提供 Anthropic 兼容端点的自定义接口（根地址以 /anthropic 结尾）：没有对话接口，改走同一地址、同一把 Key 的 Anthropic 协议
  if (endpoint.anthropic) return flashReplyViaAnthropic(content, signal, system, endpoint);
  const blocks = content.map(block => block.type === "text" ? block : {
    type:"image_url", image_url:{url:`data:${block.source.media_type};base64,${block.source.data}`}
  });
  const url = endpoint.baseURL+"/v1/chat/completions";
  const post = (body) => fetch(url, {
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+endpoint.key},
    signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),
    body:JSON.stringify(body)
  });
  const baseBody = { model:endpoint.model, thinking:{type:"disabled"}, max_tokens:1800,
      response_format:{type:"json_object"},
      messages:[{role:"system",content:system},{role:"user",content:blocks}] };
  let response = await post(baseBody);
  // 部分模型网关不接受 thinking 参数（报 422 且点名 thinking）：仅这种情况去掉该参数重试一次。
  if (!response.ok && (response.status === 400 || response.status === 422)) {
    const detail = await response.text().catch(() => "");
    if (detail.includes("thinking")) {
      const { thinking, ...noThinking } = baseBody;
      void thinking;
      response = await post(noThinking);
    }
  }
  if (!response.ok) throw new Error("Flash "+response.status);
  const result = await response.json();
  if (result.choices?.[0]?.finish_reason !== "stop") return null;
  return JSON.parse(result.choices[0].message.content);
}

export async function flashReply(content, signal, system=ROAM, endpoint) {
  const ep = endpoint || flashEndpoint();
  if (!ep) throw new Error("no flash endpoint");
  try {
    return await flashOnce(content, signal, system, ep);
  } catch (e) {
    if (isCallAborted(e, signal)) throw e;
    // 只有走「当前配置」的快速接口时才自动启用备用链；测试显式传入独立假接口时保持单次调用、原样抛错。
    const cur = flashEndpoint();
    const isCurrent = ep === cur || Boolean(cur && ep.baseURL === cur.baseURL && ep.model === cur.model && ep.key === cur.key);
    const backs = backupEndpoints(loadConfig());
    if (!isCurrent || !backs.length) throw e;
    console.warn("[ai] 快速接口主模型失败，切换备用模型：", e.message);
    let lastErr = e;
    for (let i = 0; i < backs.length; i++) {
      const b = backs[i];
      try {
        // 备用链统一走 Anthropic 协议（本任务的智谱备用与 DS 主接口均已验证支持 /v1/messages）
        const out = await flashOnce(content, signal, system, { key: b.key, baseURL: b.baseURL, model: b.model, label: b.label, anthropic: true });
        console.warn(`[ai] 快速接口已由第 ${i + 1} 个备用模型完成`);
        return out;
      } catch (e2) {
        lastErr = e2;
        if (isCallAborted(e2, signal)) throw e2;
      }
    }
    throw tagAllFailed(lastErr);
  }
}

// 与对话接口那条路等价：同样的 25 秒上限、同样的「没说完就不采用」、同样要一个 JSON；入参本来就是 Anthropic 的内容块格式，原样发。
// 区别只在对话接口有 JSON 模式兜底，这里模型可能带上代码围栏或说明文字，所以按首个 { 到末个 } 截取。
async function flashReplyViaAnthropic(content, signal, system, endpoint) {
  const client = getClient({ provider:"custom", keys:{ custom: endpoint.key }, models:{ custom: endpoint.model }, baseURLs:{ custom: endpoint.baseURL } });
  const msg = await client.messages.create(
    { model: endpoint.model, max_tokens: 1800, system, messages: [{ role: "user", content }] },
    { signal, timeout: 25000, maxRetries: 0 });
  const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  if (msg.stop_reason !== "end_turn") return null;
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  return JSON.parse(a < 0 || b < a ? text : text.slice(a, b + 1));
}

// 对话接口的内容块 → Anthropic 协议的内容块：文字原样；image_url（data:image/…;base64,…）→ base64 图片块。
// 与 flashReply 里的反向转换对称；认不出的图片块直接丢掉（对话接口那条路本来也只收得进合法的 data URL）。
export function toAnthropicContent(blocks) {
  const out = [];
  for (const b of blocks || []) {
    if (b?.type !== "image_url") { out.push(b); continue; }
    const m = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(String(b.image_url?.url || ""));
    if (m) out.push({ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } });
  }
  return out;
}

// 只提供 Anthropic 兼容端点的自定义接口上的流式调用（自由实验室 / 自由探索的生成相位用）。
// 与 flashReplyViaAnthropic 同一地址、同一把 Key、同样的请求形状（model / max_tokens / system / messages），
// 不带 thinking / output_config 这类没在真实端点验证过的参数；content 是对话接口的块，这里转成 Anthropic 的块。
// 每来一段文字调一次 onText（调用方据此发「草稿」首行）；返回完整的消息（stop_reason：end_turn 表示说完了）。
// 不重试；SDK 自带的 timeout 只管到响应头为止，流式正文的时限由调用方经 signal 兜底。
export async function anthropicStream({ model, system, content, max_tokens }, { signal, timeout = 360000, endpoint }, onText) {
  const client = getClient({ provider: "custom", keys: { custom: endpoint.key }, models: { custom: endpoint.model }, baseURLs: { custom: endpoint.baseURL } });
  const stream = client.messages.stream(
    { model, max_tokens, system, messages: [{ role: "user", content: toAnthropicContent(content) }] },
    { signal, timeout, maxRetries: 0 });
  if (onText) stream.on("text", onText);
  return stream.finalMessage();
}
