// T3.1 演示模式覆盖：起一个 --mock 服务（临时数据目录 + vault 临时副本 + 随机空闲端口），
// 对七个调用点逐个断言「HTTP 200 + 返回内容含预期字段 / op」。任一回放分支退回 503 / 报错，对应断言就会失败（红绿可辨）。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validAction, repeats } from "../public/roam.js";
import { checkReply } from "../tutor.mjs";
import { parseScene } from "../studio.mjs";
import { courseFor } from "../public/guide-data.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 回放只许用执行器认识的 op（协议动作集 + 执行器仍支持的 draw / move）
const KNOWN_OPS = ["see", "write", "ellipse", "path", "arrow", "circle", "suggest", "newpage", "move", "draw", "plan", "progress", "profile_note"];

// 借一个空闲端口：先让系统随机分配，记下号再还回去（随后立刻使用）。
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
// vault 用临时副本：演示种子会经 Librarian 提案写 vault/_staging/proposals.json，不能落到真实 vault 里。
// _staging 不复制：真实的待审核提案不该影响测试里的计数。
function copyVault() {
  const d = tmp("dynabook-mock-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}
// args：传 ["--mock"] 就是锁死的演示模式；port：随机借来的空闲端口
function startServer({ port, args = [] }, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", ...args], {
      cwd: ROOT,
      // 清掉环境里的 Key：演示态的判断必须只看 data/config.json 与环境变量，测试里两者都为空
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("server start timeout: " + out)); }, 10000);
    const onData = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(child); } };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); } });
  });
}
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}
async function req(base, method, urlPath, body, headers = {}) {
  const res = await fetch(base + urlPath, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
// 读 SSE：把 delta 拼成一行一行的 JSON Lines 动作，另收 event 清单
async function sse(base, urlPath, body) {
  const { status, data } = await req(base, "POST", urlPath, body);
  const ops = [], events = [];
  let buf = "";
  for (const block of String(data).split("\n\n")) {
    const ev = /^event: (.*)$/m.exec(block)?.[1];
    if (!ev) continue;
    const payload = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] || "{}");
    events.push(ev);
    if (ev === "delta") {
      buf += payload.t;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) { if (buf.slice(0, i).trim()) ops.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
    }
  }
  if (buf.trim()) ops.push(JSON.parse(buf));
  return { status, ops, events };
}
// 像 app.js 的执行器一样执行 plan / progress / see，结果由测试写回笔记本（服务端下一回合据此推进剧本）
function makeState() {
  const st = { plan: null, log: [] };
  st.apply = (ops) => {
    for (const op of ops) {
      if (op.op === "plan") st.plan = { title: op.title || "学习地图", nodes: (op.nodes || []).map((n, i) => ({ id: n.id || "n" + (i + 1), name: n.name || "", status: n.status || "todo" })) };
      if (op.op === "progress") { const n = st.plan?.nodes.find((x) => x.id === op.id); if (n && ["todo", "doing", "done"].includes(op.status)) n.status = op.status; }
      if (op.op === "see" && op.text && !/^(开场|opening)$/i.test(op.text.trim())) st.log.push({ who: "see", text: op.text, at: Date.now() });
    }
  };
  return st;
}
// discovery 的预置程序在 Node 里空跑一遍（它是我们自己写死的代码）：每次调用都要给出合法的 s.observation，
// 探针（按下 → 拖动 → 抬起）之后所有坐标都在纸内、读数要变 —— 和 discovery.js 的隔离试画是同一组条件。
function runDiscoveryProgram(code) {
  const pt = (x, y) => assert.ok(Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1000 && y >= 0 && y <= 620, `画出纸外：${x},${y}`);
  const ctx = { line: (x, y, u, v) => { pt(x, y); pt(u, v); }, poly: (pts) => pts.forEach(([x, y]) => pt(x, y)), circle: pt, dot: pt, arc: pt, arrow: (x, y, u, v) => { pt(x, y); pt(u, v); }, text: (s, x, y) => pt(x, y), wave() {}, slider: () => 0 };
  const draw = new Function("ctx", "s", "e", "t", "dt", "first", "ink", '"use strict";{\n' + code + '\n}\nreturn {s,ink};');
  let s = {};
  const out = [];
  for (const [type, x] of [["tick"], ["down", 240], ["move", 480], ["up", 720]]) {
    s = draw(ctx, s, { type, x, y: 136 }, 0, 0, out.length === 0, []).s;
    out.push(s.observation);
  }
  return out;
}

test("mock coverage: the seven AI call points all return content under --mock", async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const dataDir = tmp("dynabook-mock-data-"), vaultDir = copyVault();
  let child = await startServer({ port, args: ["--mock"] }, dataDir, vaultDir);
  try {
    // 0) --mock 下演示态锁死：mock=true、firstRun 恒 false
    let r = await req(base, "GET", "/api/config");
    assert.equal(r.status, 200);
    assert.equal(r.data.mock, true);
    assert.equal(r.data.mockLocked, true);
    assert.equal(r.data.firstRun, false);

    // 1) POST /api/ai/turn：开场要有 see / plan / progress，三种后续触发都要有内容并推进学习路径
    r = await req(base, "POST", "/api/notebooks", { purpose: "月亮为什么绕着地球转？", lang: "zh", motivation: "好奇", depth: "系统理解，能讲给别人听" });
    const nb = r.data;
    let turn = await sse(base, "/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger: "start" });
    assert.equal(turn.status, 200);
    assert.deepEqual(turn.events.slice(-1), ["done"]);
    let ops = turn.ops;
    assert.ok(ops.length >= 6, "开场不止一句话");
    assert.ok(ops.every((op) => KNOWN_OPS.includes(op.op)), "回放只许用执行器认识的 op");
    assert.equal(ops[0].op, "see", "每回合第一行必须是 see");
    const plan = ops.find((op) => op.op === "plan");
    assert.ok(plan, "开场要输出 plan，侧栏的学习地图才不空");
    assert.ok(plan.nodes.length >= 4 && plan.nodes.length <= 7);
    assert.ok(plan.nodes.every((n, i) => n.id && n.name && ["todo", "doing", "done"].includes(n.status) && n.id !== plan.nodes[i - 1]?.id));
    assert.equal(plan.nodes.filter((n) => n.status === "doing").length, 1, "恰有一个节点在进行");
    assert.ok(plan.title.includes("月亮为什么绕着地球转？"), "plan 标题按笔记本目的定制");
    assert.ok(ops.some((op) => op.op === "progress"), "开场带 progress");
    // 引力 / 月亮类问题播「月亮」剧本：开场就是对得上问题的图（地球、轨道、月亮、切线速度箭头、指向地心的引力箭头）
    for (const op of ["write", "ellipse", "arrow", "draw"]) assert.ok(ops.some((x) => x.op === op), `开场含 ${op}`);
    assert.ok(ops.some((op) => op.op === "write" && op.text === "月亮为什么不会掉到地球上？"), "开场标题回扣笔记本目的");
    assert.ok(ops.some((op) => op.op === "arrow" && op.tangent === "earth"), "速度箭头沿轨道切线（程序按几何算）");
    assert.ok(ops.some((op) => op.op === "arrow" && op.to === "earth"), "引力箭头指向地心");
    assert.ok(ops.some((op) => op.op === "ellipse" && op.on === "orbit"), "月亮放在轨道上（程序按几何算）");
    const st = makeState();
    st.apply(ops);
    const say = async (trigger, extra = {}) => {
      await req(base, "PUT", `/api/notebooks/${nb.id}`, { plan: st.plan, log: st.log });
      const res = await sse(base, "/api/ai/turn", { notebookId: nb.id, pageIndex: 0, trigger, elements: "（空白页）", ...extra });
      assert.equal(res.status, 200, `${trigger} 回合 200`);
      assert.deepEqual(res.events.slice(-1), ["done"], `${trigger} 回合没有 error 事件`);
      assert.ok(res.ops.every((op) => KNOWN_OPS.includes(op.op)), `${trigger}：只许用执行器认识的 op`);
      assert.equal(res.ops[0].op, "see", `${trigger}：第一行是 see`);
      st.apply(res.ops);
      return res.ops;
    };
    const status = (id) => st.plan.nodes.find((n) => n.id === id).status;
    ops = await say("ask");
    assert.ok(ops.some((op) => op.op === "write") && ops.some((op) => op.op === "suggest"), "ask：有话、有建议墨迹");
    assert.deepEqual([status("n1"), status("n2")], ["done", "doing"], "ask 之后学习路径前进一格");
    ops = await say("idle");
    assert.ok(ops.some((op) => op.op === "newpage") && ops.some((op) => op.op === "ellipse") && ops.some((op) => op.op === "path"), "idle：翻页画牛顿大炮（圆与三条路线）");
    assert.equal(status("n2"), "done");
    ops = await say("lasso", { lasso: [100, 200, 300, 120] });
    const circle = ops.find((op) => op.op === "circle");
    assert.ok(circle, "lasso：圈注学习者的圈");
    assert.deepEqual([circle.x, circle.y, circle.w, circle.h], [100, 200, 300, 120]);
    assert.ok(ops.some((op) => op.op === "write"), "lasso：有回应文字");
    assert.deepEqual([status("n3"), status("n4")], ["done", "doing"]);
    ops = await say("ask");
    assert.equal(ops.length, 1, "剧本走完后只回 see 行，不再往纸上写");
    // 与引力无关的问题播通用剧本（一条曲线 + 插图），同样带 see / plan / progress
    const other = (await req(base, "POST", "/api/notebooks", { purpose: "什么是光合作用？", lang: "zh" })).data;
    const otherTurn = await sse(base, "/api/ai/turn", { notebookId: other.id, pageIndex: 0, trigger: "start" });
    assert.ok(otherTurn.ops.some((op) => op.op === "path" && op.id === "curve"), "非引力问题：开场画那条曲线");
    assert.ok(otherTurn.ops.some((op) => op.op === "plan") && otherTurn.ops.some((op) => op.op === "progress"), "非引力问题的开场同样有 plan 与 progress");
    assert.equal(otherTurn.ops.some((op) => op.op === "ellipse"), false, "非引力问题不播月亮剧本");
    // 英文笔记本走英文剧本
    const en = (await req(base, "POST", "/api/notebooks", { purpose: "Why does the Moon orbit Earth?", lang: "en" })).data;
    const enTurn = await sse(base, "/api/ai/turn", { notebookId: en.id, pageIndex: 0, trigger: "start" });
    assert.ok(enTurn.ops.find((op) => op.op === "plan").title.endsWith("demo path"));
    assert.ok(enTurn.ops.some((op) => op.op === "write" && /^[A-Za-z]/.test(op.text)), "英文笔记本回英文");
    assert.equal(enTurn.ops.some((op) => /[\u4e00-\u9fff]/.test(JSON.stringify(op))), false, "英文剧本不含中文");

    // 2) POST /api/ai/tutor：course × trigger 都回固定 reply，且能过 checkReply
    for (const course of ["gravity", "chemistry", "history"]) for (const trigger of ["observe", "ask", "ink", "circle"]) {
      r = await req(base, "POST", "/api/ai/tutor", { course, trigger, language: "zh", targets: ["earth"], offers: ["orbit"] });
      assert.equal(r.status, 200, `${course}/${trigger}`);
      assert.equal(r.data.model, "Mock");
      assert.ok(r.data.reply?.text?.trim(), `${course}/${trigger}：reply.text 非空`);
      assert.deepEqual(checkReply(r.data.reply, { trigger, targets: ["earth"], offers: ["orbit"] }), r.data.reply, "回放本身就是合法的 tutor 回复");
      assert.equal(r.data.reply.point === "" || r.data.reply.point === "earth", true, "point 只能是给定的 target 或空");
    }
    r = await req(base, "POST", "/api/ai/tutor", { course: "gravity", trigger: "ask", language: "English" });
    assert.match(r.data.reply.text, /^Demo replay/);

    // 3) POST /api/ai/studio：非 discovery 沿用 demoScene；discovery 回放预置场景，audit / synthesis 也有回复
    r = await req(base, "POST", "/api/ai/studio", { phase: "create", request: "影子", scene: null, ink: [], history: [], events: [] });
    assert.equal(r.status, 200);
    assert.equal(r.data.action, "build");
    assert.equal(typeof r.data.code, "string");
    r = await req(base, "POST", "/api/ai/studio", { phase: "review", request: "影子", scene: r.data });
    assert.equal(r.data.action, "keep", "复查沿用当前画面");
    const disc = { engine: "discovery", language: "Chinese", opening: "影子", request: "影子", history: [] };
    r = await req(base, "POST", "/api/ai/studio", { ...disc, phase: "create" });
    assert.equal(r.status, 200, "discovery 不再是 503");
    const scene = r.data;
    assert.equal(scene.action, "build");
    assert.equal(scene.paper, true);
    assert.ok(Array.isArray(scene.probe) && scene.probe.length === 4 && scene.probe.every(Number.isFinite), "预置场景带四数探针");
    for (const k of ["title", "caption", "thread", "principle"]) assert.equal(typeof scene[k], "string");
    assert.ok(scene.title && scene.caption && scene.thread && scene.principle);
    assert.ok(scene.title.includes("预置"), "标题说明这是预置示例");
    assert.ok(scene.caption.startsWith("拖"), "说明文字以手势开头，discovery.js 才能把它当成操作提示");
    // 与真实路径同一道契约：同样的内容经 parseScene 得到同样的结果
    const header = { action: "build", title: scene.title, caption: scene.caption, thread: scene.thread, principle: scene.principle, probe: scene.probe, animate: false };
    const parsed = parseScene(JSON.stringify(header) + "\n" + scene.code, disc);
    for (const k of ["action", "title", "caption", "thread", "principle", "paper", "animate", "probe"]) assert.deepEqual(parsed[k], scene[k], k);
    assert.equal(parseScene(JSON.stringify({ action: "keep", title: scene.title, caption: scene.caption }), { scene, phase: "review" }).action, "keep");
    const frames = runDiscoveryProgram(scene.code);
    assert.ok(frames.every((o) => typeof o === "string" && o.trim() && !/NaN|Infinity|undefined/.test(o)), "每一帧都有合法读数");
    assert.notEqual(frames.at(-1), frames[0], "探针之后读数要变");
    r = await req(base, "POST", "/api/ai/studio", { ...disc, phase: "audit", caption: scene.caption, principle: scene.principle, probe: scene.probe, test: {} });
    assert.equal(r.status, 200);
    assert.equal(r.data.issue, "", "审计对预置场景不挑毛病");
    r = await req(base, "POST", "/api/ai/studio", { ...disc, phase: "synthesis", active: "影子" });
    assert.equal(r.status, 200);
    assert.ok(r.data.text.trim(), "整理发现有内容");

    // 4) POST /api/ai/guide：追问与结课（finish）两种都非空
    const g = (await req(base, "POST", "/api/notebooks", { purpose: "万有引力", guide: "gravity", lang: "zh" })).data;
    r = await req(base, "POST", "/api/ai/guide", { id: g.id, question: "为什么距离变大力变小", step: 1, finish: false });
    assert.equal(r.status, 200);
    assert.ok(r.data.text.trim() && Array.isArray(r.data.sources) && r.data.sources.length > 0, "追问：本地资料回放非空");
    r = await req(base, "POST", "/api/ai/guide", { id: g.id, question: "", step: 4, finish: true });
    assert.equal(r.status, 200);
    assert.equal(r.data.text, courseFor("gravity", "zh").answer, "结课：参考解释非空");

    // 5) POST /api/ai/roam：回放一笔灵感 / 一句回应，都要过 validAction；spark 仍交给本地
    const roam = (await req(base, "POST", "/api/notebooks", { mode: "roam", purpose: "随手写画", title: "漫游", lang: "zh" })).data;
    let recent = [];
    // 顺序有讲究：remix 接在 write 之后，验证「换个想法」会换成另一种工具，不和上一次重复
    for (const [trigger, tool] of [["idle", "sketch"], ["ask", "write"], ["remix", "sketch"], ["lasso", "sketch"], ["correct", "write"]]) {
      for (const canEcho of [true, false]) {
        r = await req(base, "POST", "/api/ai/roam", { notebookId: roam.id, trigger, canEcho, recent, image: "data:image/jpeg;base64,/9j/" }, { Accept: "application/x-ndjson" });
        assert.equal(r.status, 200, trigger);
        assert.ok(r.data.action, `${trigger}：有回放动作`);
        assert.equal(validAction(r.data.action, trigger, canEcho), true, `${trigger}：动作通过 roam.js 的 validAction`);
        assert.equal(repeats(r.data.action, recent.at(-1)), false, `${trigger}：不和上一次重复`);
        assert.equal(r.data.action.tool, tool, `${trigger}：回放「${tool === "sketch" ? "一笔灵感" : "一句回应"}」`);
      }
      recent = [...recent, { tool: r.data.action.tool, text: r.data.action.text, lines: r.data.action.lines }].slice(-6);
    }
    r = await req(base, "POST", "/api/ai/roam", { notebookId: roam.id, trigger: "spark", canEcho: false, recent: [] });
    assert.equal(r.status, 200);
    assert.equal(r.data.action, null, "spark 没有合法回放，保持 action:null 让前端走本地");

    // 6) POST /api/ai/draw：回放一幅完整插图（frame + 多条 path），前端按原路径画出来
    const art = await sse(base, "/api/ai/draw", { notebookId: nb.id, subject: "月亮", w: 400, h: 400 });
    assert.equal(art.status, 200);
    assert.ok(art.ops.length >= 5, "不止一条线");
    assert.equal(art.ops[0].op, "frame");
    assert.ok(art.ops.slice(1).every((op) => op.op === "path" && op.d));
    assert.deepEqual(art.events.slice(-1), ["done"]);

    // 7) POST /api/notebooks/:id/reflect：演示态下也能走通，写出的 profile 与真实路径同构
    await req(base, "PUT", `/api/notebooks/${nb.id}`, { plan: st.plan, log: st.log });
    r = await req(base, "POST", `/api/notebooks/${nb.id}/reflect`);
    assert.equal(r.status, 200, "reflect 不再因为没有 Key 报错");
    assert.equal(r.data.ok, true);
    assert.ok(Array.isArray(r.data.changes) && r.data.changes.length >= 2 && r.data.changes.every((c) => typeof c === "string" && c.trim()));
    assert.ok(r.data.changes[0].includes("3/4"), "changes 写的是这本笔记本的实际进度");
    assert.ok(r.data.changes.some((c) => c.includes("演示模式")), "changes 说明这是演示模式，不假装学到东西");
    assert.equal(/真棒|太棒|做得好|优秀|great|excellent|well done/i.test(r.data.changes.join(" ")), false, "没有空洞表扬");
    const profile = r.data.profile;
    assert.equal(typeof profile.text, "string");
    assert.ok(profile.text.includes("## 演示记录") && profile.text.includes(nb.title));
    assert.ok(Array.isArray(profile.history) && profile.history.at(-1).notebook === nb.title);
    assert.deepEqual(profile.history.at(-1).changes, r.data.changes);
    assert.ok(Number.isFinite(new Date(profile.updatedAt).getTime()));
    assert.deepEqual((await req(base, "GET", "/api/profile")).data, profile, "档案已落盘");
    r = await req(base, "POST", `/api/notebooks/${nb.id}/reflect`);
    assert.equal(profile.history.length + 1, r.data.profile.history.length, "再合一次，历史追加一条");
    assert.equal(r.data.profile.text.split("## 演示记录").length, 2, "演示记录一节不重复堆叠");
  } finally {
    await stopServer(child);
    for (const d of [dataDir, vaultDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  }
});
