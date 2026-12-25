// 演示模式：不调用模型，回放固定内容（从 server.mjs 拆出，M3-1）。
// 两种进入方式：① 命令行 --mock（MOCK_FLAG，锁死，界面不给退出）；② 运行时演示态 data/demo.json（没有任何 Key 时可一键进入 / 退出）。
// isMock() = MOCK_FLAG || demoActive()（在 lib/store.mjs）。全部回放都只在 if (isMock()) 分支里，真实调用路径一行不动。
//
// 【T3.1 mock 覆盖审计】七个调用点在演示态下的现状（改造前 → 改造后；契约由 test/mock-coverage.test.mjs 锁定）：
//   POST /api/ai/turn               改造前只有 start / reply 两段：start 没有 see / plan / progress，lasso / ask / idle 都回同一段 reply
//                                   → start：see + plan + progress + 标题 + 一条线 + 插图 + 小问题（中 / 英）；之后每个触发各回一段并推进学习路径
//   POST /api/ai/tutor              改造前直接 503 offline → 按 course × trigger 回放固定 reply（过 checkReply），200
//   POST /api/ai/studio             非 discovery 引擎原本就有 demoScene 回放；discovery 引擎改造前 503
//                                   → discovery 回放一个预置场景（与模型输出同格式，过 parseScene），audit / synthesis 也有固定回复
//   POST /api/ai/guide              本地资料回放：finish → 参考解释，追问 → 排第一的本地资料，两种都非空 → 不变，补测试锁定
//   POST /api/ai/roam               改造前 {action:null, reason:"demo"}，前端退回本地几何 → 回放一笔灵感（sketch）/ 一句回应（write），过 validAction；
//                                   spark 等没有合法回放的触发仍返回 action:null
//   POST /api/ai/draw               改造前回放 frame + 一条曲线 → 回放一幅完整小插图（frame + 多条 path），前端按原路径画出来
//   POST /api/notebooks/:id/reflect 改造前直接走真实模型，没有 Key 时报错 → 回放一份按笔记本目的与实际进度写的档案更新（不写空洞表扬）
// 说明：演示态下书架的漫游照常请求这里（app.js roamTurn 对 cfg.mock 例外）；没有合适回放的触发返回 action:null（reason "demo"），
// 前端退回本地接画。test/mock-coverage.test.mjs 直接请求验证回放动作合法。
import { writeJson, PROFILE_FILE } from "./store.mjs";
import { sendJson } from "./http.mjs";
import { parseScene } from "../studio.mjs";
import { checkReply } from "../tutor.mjs";

// 插画师回放：彗星、带环的星球和一条虚线轨道（frame 声明画框，其余都是 path；闭合路径可以带排线，星环分前后两半夹住星球）
const MOCK_ART = [
  {op:"frame",w:400,h:400},
  {op:"path",d:"M 40 200 A 160 100 0 1 0 360 200 A 160 100 0 1 0 40 200",width:2,dashed:true},
  {op:"path",d:"M 130 200 A 70 26 0 0 1 270 200",width:2.5},
  {op:"path",d:"M 200 150 A 50 50 0 1 0 200 250 A 50 50 0 1 0 200 150",width:4,fill:"hatch",angle:30,gap:11},
  {op:"path",d:"M 130 200 A 70 26 0 0 0 270 200",width:2.5},
  {op:"path",d:"M 300 68 A 12 12 0 1 0 300 92 A 12 12 0 1 0 300 68",width:3},
  {op:"path",d:"M 290 70 Q 240 40 190 30",width:2},
  {op:"path",d:"M 292 82 Q 245 66 205 62",width:2},
  {op:"path",d:"M 288 90 Q 255 92 225 100",width:2},
  {op:"path",d:"M 90 70 L 110 70 M 100 60 L 100 80",width:2},
  {op:"path",d:"M 322 318 L 340 318 M 331 309 L 331 327",width:2},
];
export async function mockDraw(send, res) {
  for (const op of MOCK_ART) { send("delta", { t: JSON.stringify(op) + "\n" }); await new Promise((r) => setTimeout(r, 40)); }
  send("done", { stop: "end_turn" });
  res.end();
}
// 课堂回放剧本（中 / 英）。开场：see + plan + progress + 标题 + 一幅图 + 小问题；之后 ask / idle / lasso 各回一段
// （建议墨迹 → 翻页 → 提示合上笔记本），并把学习路径往前推一格。回放不读纸上的内容，see 里如实说明。
// 演示是很多人对这门课的第一印象，所以开场分两套、按笔记本目的选：
//   moon  —— 引力 / 月亮 / 轨道类问题：「月亮为什么不会掉到地球上？」
//   curve —— 其余问题：通用的「看这条线」
// moon 剧本的物理结论与人教版物理必修第二册第七章「万有引力与宇宙航行」一致：速度沿轨道切线、引力指向地心；
// 引力消失则沿切线匀速直线飞出（牛顿第一定律）；牛顿大炮——越快落得越远，快到「下落」与「地面弯离」一样快就成了轨道，
// 再快到约 1.4 倍（√2）就逃逸。
// 版式：图上标注的坐标都按几何算过（月亮在轨道 50° 处：圆心 (440, 600)、轨道半径 300；牛顿大炮：圆心 (430, 600)、
// 半径 150、轨道 210、山顶在轨道顶点）。每页的「图 + 问题 / 图 + 图例 + 解释」都收在首屏内——桌面 1440×900 下
// 纸面按宽度缩放，首屏只看得到逻辑坐标 y ≈ 900 以内的部分，放到折叠线以下等于没画。
// 动作只用 app.js 执行器支持的 op。其中 draw 不在 prompts.mjs 当前的老师动作集里（真实模型不会输出它），
// 这里用它让演示走到 /api/ai/draw（插画师）；不需要就删掉 start 里那一行。
const MOCK_SEE = {
  zh: {
    ask: ["你点了「问笔记本」。演示回放不读纸上的内容，接着放上一步。", "又点了一次「问笔记本」。回放继续下一步。"],
    idle: ["你停笔了一会儿。演示回放不读纸上的内容，接着放上一步。", "又停了一会儿。回放继续下一步。"],
    lasso: ["你圈住了一块内容。演示回放不读圈里的字，接着放上一步。", "又圈了一块。回放继续下一步。"],
  },
  en: {
    ask: ["You pressed Ask. The demo replay does not read the page; it continues with the next step.", "You pressed Ask again. The replay goes on."],
    idle: ["You paused. The demo replay does not read the page; it continues with the next step.", "Another pause. The replay goes on."],
    lasso: ["You circled something. The demo replay does not read the circled ink; it continues with the next step.", "Another circle. The replay goes on."],
  },
};
const MOCK_PLAN_TITLE = { zh: " · 演示路径", en: " · demo path" };
const MOCK_CIRCLED = { zh: "你圈的地方", en: "what you circled" };
const MOCK_SCRIPT = {
  zh: {
    curve: {
      plan: ["看开场：线和问题", "试一次建议墨迹", "翻页看圆和箭头", "合上笔记本，回看档案"],
      start: [
        {op:"write",text:"先看这条线",x:90,y:90,size:44,w:640},
        {op:"path",d:"M 120 480 Q 300 120 480 480 T 840 480",width:4,id:"curve",label:"曲线"},
        {op:"write",text:"它会往哪儿走？",x:100,y:190,size:34,w:520},
        {op:"draw",x:880,y:84,w:260,h:260,subject:"彗星、带环的星球和一条虚线轨道",label:"插图"},
        {op:"write",text:"试着把它接下去：在右边画一笔，或写一句你的猜想。",x:100,y:720,size:34,w:520},
      ],
      steps: [
        [
          {op:"suggest",items:[{op:"path",d:"M 840 480 Q 960 320 1080 480",label:"接下去"}]},
          {op:"write",text:"灰色虚线是我接的一笔。点「接受建议」留下它，或点「忽略」。",x:90,y:860,size:30,w:520},
        ],
        [
          {op:"newpage"},
          {op:"write",text:"速度沿切线，引力指向地心。",x:90,y:90,size:40,w:900},
          {op:"ellipse",cx:420,cy:560,r:110,id:"earth",fill:"hatch",angle:45,gap:13},
          {op:"write",text:"地球",x:386,y:682,size:26,w:90},
          {op:"ellipse",around:"earth",r:300,dashed:true,id:"orbit"},
          {op:"ellipse",on:"orbit",at:50,r:34,id:"moon"},
          {op:"write",text:"月亮",x:656,y:280,size:26,w:90},
          {op:"arrow",from:"moon",tangent:"earth",dir:"ccw",len:150,label:"速度"},
          {op:"write",text:"速度",x:392,y:198,size:26,w:90},
          {op:"arrow",from:"moon",to:"earth",label:"引力"},
          {op:"write",text:"引力",x:556,y:402,size:26,w:90},
        ],
        [
          {op:"write",text:"演示路径还剩最后一步：点「合上笔记本」，看看档案怎样更新。",x:90,y:1000,size:32,w:940},
        ],
      ],
    },
    moon: {
      plan: ["看开场：地球、月亮和两支箭头", "先猜一猜：月亮为什么不掉下来", "翻页看牛顿的设想", "合上笔记本，回看档案"],
      start: [
        {op:"write",text:"月亮为什么不会掉到地球上？",x:90,y:90,size:44,w:920},
        {op:"ellipse",cx:440,cy:600,r:110,id:"earth",fill:"hatch",angle:45,gap:13},
        {op:"write",text:"地球",x:404,y:726,size:26,w:90},
        {op:"ellipse",around:"earth",r:300,dashed:true,id:"orbit"},
        {op:"ellipse",on:"orbit",at:50,r:34,id:"moon"},
        {op:"write",text:"月亮",x:680,y:355,size:26,w:90},
        {op:"arrow",from:"moon",tangent:"earth",dir:"ccw",len:150,label:"速度"},
        {op:"write",text:"速度",x:406,y:237,size:26,w:90},
        {op:"arrow",from:"moon",to:"earth",label:"引力"},
        {op:"write",text:"引力",x:456,y:441,size:26,w:90},
        {op:"draw",x:880,y:84,w:260,h:260,subject:"彗星、带环的星球和一条虚线轨道",label:"插图"},
        {op:"write",text:"月亮一直被地球拉着，为什么没有掉到地上？先说说你的猜想。",x:790,y:560,size:32,w:340},
      ],
      steps: [
        [
          {op:"suggest",items:[{op:"path",d:"M 492 252 L 420 192",label:"没有引力时的路线"}]},
          {op:"write",text:"灰色虚线：如果引力突然消失，月亮会沿这条直线一直飞走。",x:790,y:370,size:30,w:340},
        ],
        [
          {op:"newpage"},
          {op:"write",text:"牛顿的设想：从高山上水平发射炮弹",x:90,y:90,size:40,w:920},
          {op:"ellipse",cx:430,cy:600,r:150,id:"earth",fill:"hatch",angle:45,gap:13},
          {op:"write",text:"地球",x:396,y:766,size:26,w:90},
          {op:"path",d:"M 390 452 L 430 390 L 470 452",width:3,id:"mountain"},
          {op:"write",text:"高山",x:310,y:402,size:26,w:90},
          {op:"path",d:"M 430 390 Q 560 400 571 549",width:3},
          {op:"ellipse",around:"earth",r:210,dashed:true,id:"orbit"},
          {op:"path",d:"M 430 390 Q 610 386 840 300",width:3},
          {op:"write",text:"1",x:584,y:558,size:26,w:40},
          {op:"write",text:"2",x:652,y:586,size:26,w:40},
          {op:"write",text:"3",x:852,y:286,size:26,w:40},
          {op:"write",text:"想亲手试？回书架点「牛顿大炮」",x:740,y:372,size:28,w:360},
          {op:"write",text:"1 落回地面\n2 刚好绕地球一圈\n3 飞出去，不再回来",x:740,y:440,size:30,w:360},
          {op:"write",text:"打得越快，落得越远。快到「下落」和「地面弯离」一样快，它就永远掉不到地上。",x:740,y:610,size:30,w:360},
        ],
        [
          {op:"write",text:"演示路径还剩最后一步：点「合上笔记本」，看看档案怎样更新。",x:740,y:190,size:28,w:360},
        ],
      ],
    },
  },
  en: {
    curve: {
      plan: ["See the opening: a line and a question", "Try the suggestion ink", "Turn the page: circles and arrows", "Close the notebook and see your profile"],
      start: [
        {op:"write",text:"First, look at this line",x:90,y:90,size:44,w:640},
        {op:"path",d:"M 120 480 Q 300 120 480 480 T 840 480",width:4,id:"curve",label:"curve"},
        {op:"write",text:"Where does it go next?",x:100,y:190,size:34,w:520},
        {op:"draw",x:880,y:84,w:260,h:260,subject:"a comet, a ringed planet and a dashed orbit",label:"illustration"},
        {op:"write",text:"Continue it: draw a stroke to the right, or write your guess.",x:100,y:720,size:34,w:520},
      ],
      steps: [
        [
          {op:"suggest",items:[{op:"path",d:"M 840 480 Q 960 320 1080 480",label:"continuation"}]},
          {op:"write",text:"The grey dashes are my continuation. Keep it or dismiss it.",x:90,y:860,size:30,w:520},
        ],
        [
          {op:"newpage"},
          {op:"write",text:"Velocity runs along the tangent. Gravity points to the centre.",x:90,y:90,size:40,w:900},
          {op:"ellipse",cx:420,cy:560,r:110,id:"earth",fill:"hatch",angle:45,gap:13},
          {op:"write",text:"Earth",x:376,y:682,size:26,w:110},
          {op:"ellipse",around:"earth",r:300,dashed:true,id:"orbit"},
          {op:"ellipse",on:"orbit",at:50,r:34,id:"moon"},
          {op:"write",text:"Moon",x:650,y:280,size:26,w:110},
          {op:"arrow",from:"moon",tangent:"earth",dir:"ccw",len:150,label:"velocity"},
          {op:"write",text:"velocity",x:332,y:198,size:26,w:140},
          {op:"arrow",from:"moon",to:"earth",label:"gravity"},
          {op:"write",text:"gravity",x:536,y:402,size:26,w:140},
        ],
        [
          {op:"write",text:"One step left in the demo path: close the notebook and see how your profile updates.",x:90,y:1000,size:32,w:940},
        ],
      ],
    },
    moon: {
      plan: ["See the opening: Earth, the Moon and two arrows", "Guess first: why doesn't the Moon fall down?", "Turn the page: Newton's thought experiment", "Close the notebook and see your profile"],
      start: [
        {op:"write",text:"Why doesn't the Moon fall to Earth?",x:90,y:90,size:44,w:920},
        {op:"ellipse",cx:440,cy:600,r:110,id:"earth",fill:"hatch",angle:45,gap:13},
        {op:"write",text:"Earth",x:394,y:726,size:26,w:110},
        {op:"ellipse",around:"earth",r:300,dashed:true,id:"orbit"},
        {op:"ellipse",on:"orbit",at:50,r:34,id:"moon"},
        {op:"write",text:"Moon",x:676,y:355,size:26,w:110},
        {op:"arrow",from:"moon",tangent:"earth",dir:"ccw",len:150,label:"velocity"},
        {op:"write",text:"velocity",x:352,y:237,size:26,w:140},
        {op:"arrow",from:"moon",to:"earth",label:"gravity"},
        {op:"write",text:"gravity",x:438,y:441,size:26,w:140},
        {op:"draw",x:880,y:84,w:260,h:260,subject:"a comet, a ringed planet and a dashed orbit",label:"illustration"},
        {op:"write",text:"The Moon is pulled by Earth all the time. Why doesn't it fall down? Say what you think first.",x:790,y:560,size:32,w:340},
      ],
      steps: [
        [
          {op:"suggest",items:[{op:"path",d:"M 492 252 L 420 192",label:"path without gravity"}]},
          {op:"write",text:"Grey dashes: if gravity switched off, the Moon would fly straight off along this line.",x:790,y:370,size:30,w:340},
        ],
        [
          {op:"newpage"},
          {op:"write",text:"Newton's idea: fire a cannonball sideways from a tall mountain",x:90,y:90,size:40,w:920},
          {op:"ellipse",cx:430,cy:600,r:150,id:"earth",fill:"hatch",angle:45,gap:13},
          {op:"write",text:"Earth",x:392,y:766,size:26,w:110},
          {op:"path",d:"M 390 452 L 430 390 L 470 452",width:3,id:"mountain"},
          {op:"write",text:"hill",x:306,y:402,size:26,w:90},
          {op:"path",d:"M 430 390 Q 560 400 571 549",width:3},
          {op:"ellipse",around:"earth",r:210,dashed:true,id:"orbit"},
          {op:"path",d:"M 430 390 Q 610 386 840 300",width:3},
          {op:"write",text:"1",x:584,y:558,size:26,w:40},
          {op:"write",text:"2",x:652,y:586,size:26,w:40},
          {op:"write",text:"3",x:852,y:286,size:26,w:40},
          {op:"write",text:"Try it yourself: “Newton's cannon” on the shelf.",x:740,y:372,size:28,w:360},
          {op:"write",text:"1  falls back to the ground\n2  just circles Earth\n3  flies off, never to return",x:740,y:440,size:30,w:360},
          {op:"write",text:"The faster the ball, the farther it falls. Fast enough, the ground curves away as fast as it falls: it never lands.",x:740,y:610,size:28,w:360},
        ],
        [
          {op:"write",text:"One step left in the demo path: close the notebook and see how your profile updates.",x:740,y:190,size:28,w:360},
        ],
      ],
    },
  },
};
// 引力 / 月亮 / 轨道类的问题播 moon 剧本，其余播 curve
const MOON_TOPIC = /月|引力|重力|卫星|轨道|行星|moon|gravit|orbit|satellite|planet/i;
const scriptFor = (lang, purpose) => MOCK_SCRIPT[lang][MOON_TOPIC.test(String(purpose || "")) ? "moon" : "curve"];
// 学习路径往前推一格：第一个没完成的节点标 done、下一个标 doing（按笔记本里 plan 的实际状态算；全部完成就不输出）
function mockProgress(nb) {
  const nodes = nb?.plan?.nodes || [], i = nodes.findIndex((n) => n.status !== "done");
  if (i < 0) return [];
  return [{ op: "progress", id: nodes[i].id, status: "done" }, ...(nodes[i + 1] ? [{ op: "progress", id: nodes[i + 1].id, status: "doing" }] : [])];
}
// HS-7：把课堂回放剧本拆成纯函数（返回 ops 列表，不写任何文件、不调模型），供 /api/demo/replay 与 mockTurn 共用。
export function mockTurnLines(body, lang, nb) {
  const script = scriptFor(lang, nb?.purpose), see = MOCK_SEE[lang];
  const trigger = ["start", "ask", "idle", "lasso"].includes(body.trigger) ? body.trigger : "idle";
  // 已经过去几个回合 = 交流记录里「笔记本看到」的条数；三段剧本走完后只回 see 行，不再往纸上写
  const turn = (nb?.log || []).filter((e) => e.who === "see").length;
  let lines;
  if (trigger === "start") {
    const plan = { op: "plan", title: String(nb?.purpose || "").slice(0, 80) + MOCK_PLAN_TITLE[lang], nodes: script.plan.map((name, i) => ({ id: "n" + (i + 1), name, status: i ? "todo" : "doing" })) };
    lines = [{ op: "see", text: lang === "zh" ? "开场" : "Opening" }, plan, { op: "progress", id: "n1", status: "doing" }, ...script.start];
  } else {
    // 同一句话连着出现两遍显得敷衍：第一回合说明「演示回放不读纸」，之后只说「继续下一步」
    lines = [{ op: "see", text: see[trigger][Math.min(turn, 1)] }];
    const b = body.lasso;   // 圈问：先把学习者的圈描一遍（圈注），再照常回放当步剧本
    if (trigger === "lasso" && Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[0] >= 0 && b[1] >= 0 && b[2] > 0 && b[3] > 0 && b[0] + b[2] <= 1200 && b[1] + b[3] <= 1600) {
      const [x, y, w, h] = b.map(Math.round);
      lines.push({ op: "circle", x, y, w, h, label: MOCK_CIRCLED[lang] });
    }
    if (turn < script.steps.length) lines.push(...script.steps[turn], ...mockProgress(nb));
  }
  return lines;
}
export async function mockTurn(body, send, res, lang, nb) {
  const lines = mockTurnLines(body, lang, nb);
  for (const op of lines) {
    const s = JSON.stringify(op) + "\n";
    for (let i = 0; i < s.length; i += 40) { send("delta", { t: s.slice(i, i + 40) }); await new Promise((r) => setTimeout(r, 30)); }
  }
  send("done", { stop: "end_turn", model: "mock" });
  res.end();
}

// 互动课老师（/api/ai/tutor）的回放：course × trigger（observe / ask / ink / circle）各一句，说这门课里恒成立的提示，并标明是演示回放。
// point / offer / reading 留空：回放看不到学生的实验和手写，不假装指对了地方、读到了字。
const MOCK_TUTOR = {
  zh: {
    gravity: ["演示回放：注意区分沿轨迹的速度和指向地心的引力。", "演示回放：把两次发射放在一起比，每次只改一个条件。", "演示回放：我读不到你写的字，配好 Key 后会先认字再回答。", "演示回放：我看不到圈里的内容，配好 Key 后只解释被圈的部分。"],
    chemistry: ["演示回放：判断有没有溶解，要等静置后看会不会重新分层。", "演示回放：分散成小油滴和溶解是两件事。", "演示回放：我读不到你写的字，配好 Key 后会先认字再回答。", "演示回放：我看不到圈里的内容，配好 Key 后只解释被圈的部分。"],
    history: ["演示回放：把事件的时间顺序和解释它的原因分开记。", "演示回放：日期能定位事件，因果机制才解释它为什么发生。", "演示回放：我读不到你写的字，配好 Key 后会先认字再回答。", "演示回放：我看不到圈里的内容，配好 Key 后只解释被圈的部分。"],
  },
  en: {
    gravity: ["Demo replay: keep the velocity along the path separate from the pull toward Earth's centre.", "Demo replay: put two launches side by side and change one condition at a time.", "Demo replay: I cannot read your handwriting here; with a key set, I read it first.", "Demo replay: I cannot see what you circled here; with a key set, I answer only that part."],
    chemistry: ["Demo replay: to decide whether something dissolved, wait for it to settle and see whether the layers return.", "Demo replay: being broken into small droplets and dissolving are two different things.", "Demo replay: I cannot read your handwriting here; with a key set, I read it first.", "Demo replay: I cannot see what you circled here; with a key set, I answer only that part."],
    history: ["Demo replay: keep the order of events separate from the reasons given for them.", "Demo replay: a date locates an event; a causal mechanism explains why it happened.", "Demo replay: I cannot read your handwriting here; with a key set, I read it first.", "Demo replay: I cannot see what you circled here; with a key set, I answer only that part."],
  },
};
export function mockTutorReply(body) {
  const table = MOCK_TUTOR[typeof body.language === "string" && /^en/i.test(body.language) ? "en" : "zh"][body.course];
  return checkReply({ kind: "reply", text: table[["observe", "ask", "ink", "circle"].indexOf(body.trigger)] }, body);
}

// Agent 现场生成（discovery 引擎）的回放：一个预置的「拖动太阳看树影」场景，写成和模型输出一样的「JSON 头 + 程序正文」，
// 再走 parseScene —— 与真实路径过同一道契约（和 test/studio.test.mjs 里 mock 的 build / review 用例同理）。
// 程序每次被调用都给 s.observation 赋值，所以能通过 discovery.js 的隔离试画（画面和读数都要随探针变化）。
export function demoDiscovery(context) {
  const en = context.language === "English";
  if (context.phase === "audit") return { issue: "" };   // 预置场景核对过，审计不挑毛病
  if (context.phase === "synthesis") return { text: en ?
    "Demo replay: in this example the shadow is longer the further and lower the sun is from the tree, and shortest when the sun is straight above it. It is a sketch that ignores season and latitude. With a real model this summary would use your own readings." :
    "演示回放：这个例子里，太阳离树越偏、越低，影子越长；太阳在正上方时影子最短。这是示意图，没有计入季节和纬度。真实模式下，这里会根据你实际拖动时的读数来总结。" };
  // 读数用「影长 / 树高」的比值，保留一位小数：不依赖屏幕像素，也和画面里的相似三角形对得上——
  // 光线从树顶 (500,340) 画到地面 y=460，树高是 120；80 只是可见树干那一段的长度，不能拿来当树高。
  const T = en
    ? { tree: "shadow", sun: "sun", left: "left", right: "right", down: "straight down", a: "The shadow points ", b: ". Length: about ", c: " times the tree height." }
    : { tree: "树影", sun: "太阳", left: "左", right: "右", down: "正下方", a: "树影朝", b: "，约为树高的 ", c: " 倍" };
  const header = en
    ? { action: "build", title: "Where the shadow points · preset demo", caption: "Drag the sun sideways along its path and watch which way the shadow points and how long it is.", principle: "Light travels in straight lines: the sun, the treetop and the tip of the shadow sit on one line. The higher the sun, the shorter the shadow.", thread: "When the sun is straight above the tree, does the shadow disappear?", probe: [240, 136, 720, 136], animate: false }
    : { action: "build", title: "影子的方向 · 预置示例", caption: "拖动太阳沿水平线左右移动，看树影往哪边倒、有多长。", principle: "光沿直线传播：太阳、树顶和影子末端在同一条线上。太阳越高，影子越短。", thread: "太阳升到树的正上方时，影子会消失吗？", probe: [240, 136, 720, 136], animate: false };
  const code = `const T=${JSON.stringify(T)};
s.x ??= 240;
if(e.type!=="tick")s.x=Math.max(80,Math.min(920,e.x));
const y=110+(s.x-500)**2/2600;
const end=500+120*(500-s.x)/(340-y);
ctx.line(50,460,950,460);
ctx.line(500,460,500,380,5);
ctx.poly([[500,340],[464,405],[536,405],[500,340]]);
ctx.circle(s.x,y,24);
ctx.line(s.x,y,end,460,2,true);
ctx.line(500,460,end,460,9);
ctx.text(T.tree,end,510,27,"center");
ctx.text(T.sun,s.x,y+62,27,"center");
s.observation=T.a+(end<495?T.left:end>505?T.right:T.down)+T.b+(Math.abs(end-500)/120).toFixed(1)+T.c;`;
  return parseScene(JSON.stringify(header) + "\n" + code, context);
}

// 漫游（/api/ai/roam）的回放：sketch 是「一笔灵感」，write 是「一句回应」。sketch 画在 0–100 的小方格里，由画板摆到 focus 旁边。
// 只返回能过 validAction 的动作；spark 等触发没有合适的回放，返回 null，让前端走本地几何。
const MOCK_ROAM = {
  zh: { lines: ["演示回放：真实模式下我会读你的字、接你的画；现在先把纸留给你。", "演示回放：这是一句预置的话，不是根据你的笔迹生成的。"] },
  en: { lines: ["Demo replay: with a real model I would read your words and continue your drawing; for now the page is yours.", "Demo replay: this line is preset, not generated from your ink."] },
  sketches: [
    [[[0,50],[8,34],[17,50],[25,66],[33,50],[42,34],[50,50],[58,66],[67,50],[75,34],[83,50],[92,66],[100,50]]],
    [[[50,4],[59,37],[94,37],[66,58],[76,92],[50,71],[24,92],[34,58],[6,37],[41,37],[50,4]]],
    [[[0,78],[22,38],[40,62],[62,24],[100,78]],[[70,30],[77,22],[86,26],[88,36],[80,42],[71,38],[70,30]]],
  ],
};
export function mockRoamAction(trigger, recent, lang) {
  const S = MOCK_ROAM[lang === "en" ? "en" : "zh"], log = Array.isArray(recent) ? recent : [], last = log.at(-1)?.tool, n = log.length;
  if (trigger === "ask" || trigger === "correct" || trigger === "remix") {
    // 「换个想法」不能和上一次同工具同内容（前端会判重复）：上一次是写字，这次就改画一笔
    if (trigger === "remix" && last === "write") return { tool: "sketch", side: "below", lines: MOCK_ROAM.sketches[n % MOCK_ROAM.sketches.length] };
    return { tool: "write", side: "below", text: S.lines[n % S.lines.length] };
  }
  if (trigger === "idle" || trigger === "lasso") return { tool: "sketch", side: "right", lines: MOCK_ROAM.sketches[n % MOCK_ROAM.sketches.length] };
  return null;
}

// 合上笔记本的回放：按笔记本的目的、动机、深度和实际走过的学习路径写一份档案更新，结构（profile / history / changes）与真实路径一致。
// 演示模式下没有真实作答，所以只记「学过的范围」，不写掌握判断，也不写表扬；学习者自己写的档案原文保留在前面。
const MOCK_PROFILE_MARK = { zh: "## 演示记录", en: "## Demo sessions" }, MOCK_PROFILE_TAG = { zh: "演示模式", en: "Demo replay" };
export function mockReflect(res, profile, nb, lang) {
  const en = lang === "en", nodes = nb.plan?.nodes || [], done = nodes.filter((n) => n.status === "done").length;
  const path = nodes.length ? `${done}/${nodes.length}` : (en ? "not created yet" : "尚未生成");
  const changes = [
    en ? `Closed "${nb.title}": learning path ${path}.` : `合上《${nb.title}》：学习路径${nodes.length ? "走到 " + path : path}。`,
    en ? "Demo replay: there were no real answers, so knowledge status was not updated." : "演示模式：没有真实作答，知识状态不作更新。",
    ...(nb.depth ? [en ? `Depth wanted: ${nb.depth}.` : `期望深度：${nb.depth}。`] : []),
    ...(nb.motivation ? [en ? `Reason for learning: ${nb.motivation}` : `学习动机：${nb.motivation}`] : []),
  ];
  const own = String(profile.text || "").split(/^## (?:演示记录|Demo sessions)\s*$/m)[0].trim();
  // 旧版本恢复备份后落盘的历史条目没有 changes（只剩 at 与 summary）：缺字段就当空，不让合上笔记本报错
  const sessions = [...(profile.history || []), { changes }].filter((h) => (h?.changes || []).some((c) => typeof c === "string" && c.includes(MOCK_PROFILE_TAG[lang]))).length;
  const section = [
    MOCK_PROFILE_MARK[lang],
    en ? `- Demo replay (preset answers): ${sessions} notebook(s) closed in demo mode. Latest: "${nb.title}", goal "${nb.purpose}", learning path ${path}.`
      : `- 演示模式（预置回放）：合上过 ${sessions} 本笔记本，最近一本是《${nb.title}》，目的「${nb.purpose}」，学习路径${nodes.length ? "走到 " + path : path}。`,
    en ? "- These lines only record what was covered. They are not evidence of mastery." : "- 以上只记录学过的范围，不作为掌握依据。",
  ].join("\n");
  profile.text = own ? own + "\n\n" + section : (en ? "## Background\n(not written yet)\n\n" : "## 基本背景\n（还没有自我介绍）\n\n") + section;
  profile.updatedAt = new Date().toISOString();
  profile.history = [...(profile.history || []), { at: profile.updatedAt, notebook: nb.title, changes }].slice(-50);
  writeJson(PROFILE_FILE, profile);
  return sendJson(res, 200, { ok: true, changes, profile });
}

// ---------- 学情诊断（POST /api/agent/diagnose，第四轮 T3）的回放 ----------
// 做法同上：回放与模型输出同一个结构，之后照常过程序校验（lib/agent-diagnose.mjs 的 verifyDiagnosis）。
// 回放不调模型，而是按步 1 汇总出的真实学情用固定规则拼一份完整诊断：
//   · 引用的证据 id 全部取自传入的 summary.recentEvidence / activeMisconceptions（不写死任何 id）；
//   · 选哪几个知识点只看掌握状态、分数、置信度和账本顺序——同一份数据两次回放逐字相同；
//   · 措辞守同样的规矩：不打分、不表扬，待确认的建议（status 为 suggested）照实写成「待确认」，不当成已确认。
// 回放看不到手写、也不读档案里的细节，卡片上另标「演示回放」。
const MOCK_DIAG = {
  zh: {
    overview: (n, title, clause, k) => `最近有 ${n} 条记录。最值得先看的是「${title}」——${clause}；一共 ${k} 处值得留意。`,
    overviewNone: "最近这段记录里没有明显的卡点，跟着「今日复习」的安排巩固就好。",
    clause: { mis: "先有一个误解要分开", near: "答对了，但紧挨着一个仍在的误解", corrected: "改对之后还没再独立答对", wrong: "最近一次还没做对", exposure: "只有探索记录，还没正式作答", once: "只答对过一次" },
    reasonMis: (q, mis) => `做这一条时先选了「${q}」，触发了一个常见误解（${mis}）。误解还在：先把它和正确的想法分开，再往下学。`,
    reasonNear: (q, mis) => `这一条你答对了（「${q}」），不过它和一个仍在的误解（${mis}）挨得很近，容易混在一起。把它和那个误解放在一起再比一比。`,
    reasonNearExposure: (q, mis) => `这一条最近只有探索记录（「${q}」），还没有正式作答；它又和一个仍在的误解（${mis}）相邻，先分清两者。`,
    reasonCorrected: (q) => `这一条第一次选了「${q}」，看了提示之后才改对，还没有独立答对的记录。`,
    reasonWrong: (q) => `这一条最近一次答的是「${q}」，还没有做对。`,
    reasonExposure: (q) => `最近只在这一条上做了预测和探索（「${q}」），还没有正式作答，证据不够。`,
    reasonOnce: (q) => `这一条有一次答对的记录（「${q}」），但目前只做过这一次，隔一天再回忆一次更稳。`,
    pendingTail: "你写的最终解释还在「待确认」，确认之前不算数。",
    misReason: (target, q, n) => `在「${target}」里先选了「${q}」，这个误解被触发了。${n > 0 ? `已有 ${n} 次纠正记录，还差 1 次间隔复习或老师确认才能解除。` : "还没有纠正记录：需要 2 次间隔纠正，或老师确认，才能解除。"}`,
    titleExplain: (t) => `用自己的话讲清「${t}」`,
    titleCompare: (t) => `分清「${t}」和那个常见误解`,
    promptExplain: (t) => `不看书，用自己的话解释「${t}」的核心意思，并举一个例子或证据。`,
    promptCompare: (m) => `「${m}」这个想法为什么站不住脚？请用一个课堂里的证据或例子说明。`,
    criteriaDefault: "能用自己的话讲清楚，并举出一个例子。",
    whyMis: "这里有仍在的误解，先处理它，后面的内容才站得稳。",
    whyNear: "这里答对了，但旁边有个仍在的误解，顺手把它分清。",
    whyPrereq: "它是后面几条的基础，先复习它。",
    whyNext: "接着上一步，把这一条也回忆一遍。",
  },
  en: {
    overview: (n, title, clause, k) => `${n} records in this window. Start with "${title}" - ${clause}; ${k} places worth a look in all.`,
    overviewNone: "Nothing clearly held you back in these records; follow Today's review and keep consolidating.",
    clause: { mis: "a misconception still needs untangling", near: "answered correctly, but right next to a misconception", corrected: "corrected only after a hint, not yet answered independently", wrong: "the latest answer is not right yet", exposure: "only exploration so far, no real answer yet", once: "answered correctly only once so far" },
    reasonMis: (q, mis) => `On this one the first choice was "${q}", which triggered a common misconception (${mis}). It is still there: separate it from the correct idea before moving on.`,
    reasonNear: (q, mis) => `You answered this one correctly ("${q}"), but it sits close to a misconception that is still active (${mis}), so the two are easy to mix up. Put it side by side with that misconception and compare.`,
    reasonNearExposure: (q, mis) => `This one only has exploration recorded recently ("${q}"), with no real answer yet; it also neighbours a misconception that is still active (${mis}), so start by telling the two apart.`,
    reasonCorrected: (q) => `The first try here was "${q}", corrected only after a hint; there is no independent correct answer yet.`,
    reasonWrong: (q) => `The latest answer here was "${q}", which is not right yet.`,
    reasonExposure: (q) => `Recently this one only has a prediction and exploration recorded ("${q}"); there is no real answer yet, so the evidence is thin.`,
    reasonOnce: (q) => `This one has one correct answer ("${q}"), but only once so far; recalling it again after a day would make it steadier.`,
    pendingTail: " The final explanation is still awaiting confirmation and does not count until then.",
    misReason: (target, q, n) => `In "${target}" the first choice was "${q}", which triggered this misconception. ${n > 0 ? `It has ${n} correction${n > 1 ? "s" : ""} so far; one more spaced review or a teacher's confirmation is still needed to clear it.` : "There is no correction yet: it takes two spaced corrections, or a teacher's confirmation, to clear."}`,
    titleExplain: (t) => `Explain "${t}" in your own words`,
    titleCompare: (t) => `Tell "${t}" apart from the common mix-up`,
    promptExplain: (t) => `Without looking at your notes, explain the core idea of "${t}" in your own words and give one example or piece of evidence.`,
    promptCompare: (m) => `Why does the idea "${m}" not hold up? Use one piece of evidence or an example from the lesson.`,
    criteriaDefault: "You can explain it in your own words and give one example.",
    whyMis: "A misconception is still active here; untangle it first so the rest has solid ground.",
    whyNear: "This one is answered correctly, but a misconception still sits beside it; untangle it while you are here.",
    whyPrereq: "It underpins the steps below, so review it first.",
    whyNext: "Carry on from the previous step and recall this one too.",
  },
};
export function mockDiagnose(summary, lang) {
  const T = MOCK_DIAG[lang === "en" ? "en" : "zh"];
  const states = summary?.states || {};
  const recent = Array.isArray(summary?.recentEvidence) ? summary.recentEvidence : [];
  const active = Array.isArray(summary?.activeMisconceptions) ? summary.activeMisconceptions : [];
  const byId = new Map((summary?.nodes || []).map((n) => [n.id, n]));
  const bare = (title) => String(title || "").replace(/^(误解：|Misconception: )\s*/, "");
  // 误解与知识点的关系分两层：是「在这条知识点上被错答触发」，还是只是按规则与它相邻（答对了 / 没作答）。措辞不能混。
  const triggeredHere = new Map();
  for (const m of active) for (const c of m.triggeredIn || []) if (!triggeredHere.has(c)) triggeredHere.set(c, m);
  const misOf = (id) => {
    const linked = (states[id]?.activeMisconceptionIds || [])[0];
    return (linked && active.find((m) => m.id === linked)) || triggeredHere.get(id) || null;
  };
  const RANK = { misconception: 0, insufficient: 1, emerging: 2 };
  // 薄弱点：停在「有误解待修复 / 证据不足 / 初步理解」的知识点，且最近这段里有它的证据（否则无从引用）；按状态、分数、置信度、id 排，取前 4
  const picked = (summary?.nodes || [])
    .filter((n) => n.type === "concept" && RANK[states[n.id]?.state] !== undefined)
    .map((n) => ({ n, st: states[n.id] }))
    .filter(({ n }) => recent.some((e) => e.conceptId === n.id))
    .sort((a, b) => RANK[a.st.state] - RANK[b.st.state] || a.st.score - b.st.score || a.st.confidence - b.st.confidence || a.n.id.localeCompare(b.n.id))
    .slice(0, 4);
  // 每个知识点引用的证据：作答类在前、探索记录在后，最多 4 条；status 原样保留
  const evidenceFor = (id) => {
    const mine = recent.filter((e) => e.conceptId === id);
    return [...mine.filter((e) => e.sourceType !== "exposure"), ...mine.filter((e) => e.sourceType === "exposure")].slice(0, 4);
  };
  // 作答类证据：引导课作答、复习自评、课堂自评、老师确认。课堂自评与复习自评分量相同（都是学生自评），同等对待；
  // 不列进来的话，只有课堂自评的知识点会被说成「还没有正式作答」。探索记录不算作答。
  const perfOf = (evs) => evs.find((e) => ["guide_step", "review_self", "classroom_self", "teacher_confirm"].includes(e.sourceType));
  const kindOf = (evs) => {
    const perf = perfOf(evs);
    if (!perf) return "exposure";
    if (perf.outcome === "corrected") return "corrected";
    if (perf.outcome === "incorrect" || perf.outcome === "partial") return "wrong";
    return "once";
  };
  // 这一条属于哪种情形
  const caseOf = (n) => {
    if (triggeredHere.has(n.id)) return "mis";
    const kind = kindOf(evidenceFor(n.id));
    if (misOf(n.id)) return kind === "exposure" ? "nearExposure" : kind === "once" ? "near" : kind;
    return kind;
  };
  const REASON = { mis: "reasonMis", near: "reasonNear", nearExposure: "reasonNearExposure", corrected: "reasonCorrected", wrong: "reasonWrong", exposure: "reasonExposure", once: "reasonOnce" };
  const weakPoints = picked.map(({ n, st }) => {
    const evs = evidenceFor(n.id), perf = perfOf(evs), kase = caseOf(n);
    const q = perf?.quote || evs[0]?.quote || "", mis = misOf(n.id);
    let reason = ["mis", "near", "nearExposure"].includes(kase) ? T[REASON[kase]](q, bare(mis?.title)) : T[REASON[kase]](q);
    if (evs.some((e) => e.status === "suggested")) reason += T.pendingTail;
    return { conceptId: n.id, severity: st.state === "misconception" ? "high" : kase === "exposure" ? "medium" : st.state === "insufficient" ? "high" : "low", reason, evidenceIds: evs.map((e) => e.id) };
  });
  const misconceptions = active.slice(0, 3).map((m) => ({
    conceptId: m.id, status: "active",
    reason: T.misReason(m.targetTitles?.[0] || m.targets?.[0] || "", m.evidence?.[0]?.quote || "", m.resolutionCount || 0),
    evidenceIds: (m.evidenceIds || []).slice(0, 3),
  }));
  // 复习顺序：错答触发了误解的先，其次与误解相邻的；同一档里先修关系在前的排前；最多 4 步
  const chosen = new Set(picked.map((x) => x.n.id));
  const ORDER = { mis: 0, near: 1, nearExposure: 1, corrected: 2, wrong: 2, exposure: 2, once: 2 };
  const depends = (n) => (n.prerequisites || []).some((p0) => chosen.has(p0)) ? 1 : 0;
  const sep = T === MOCK_DIAG.zh ? "；" : "; ";
  const rubricOf = (node, level) => (node?.rubric || []).filter((r) => r.level === level).map((r) => r.criterion.replace(/[。.]\s*$/, "")).join(sep);
  const reviewSequence = [...picked]
    .sort((a, b) => ORDER[caseOf(a.n)] - ORDER[caseOf(b.n)] || depends(a.n) - depends(b.n) || a.n.id.localeCompare(b.n.id))
    .slice(0, 4)
    .map(({ n }) => {
      const kase = caseOf(n), mis = misOf(n.id), compare = ["mis", "near", "nearExposure"].includes(kase);
      // 完成标准：比较类先看误解节点的修复标准，讲解类看知识点自己的讲解标准；都没有才用通用的一句
      const criteria = (compare && rubricOf(byId.get(mis.id), "repair")) || rubricOf(n, "explain") || T.criteriaDefault;
      return {
        conceptId: n.id, taskType: compare ? "compare" : "explain",
        title: compare ? T.titleCompare(n.title) : T.titleExplain(n.title),
        prompt: compare ? T.promptCompare(bare(mis.title)) : T.promptExplain(n.title),
        successCriteria: criteria.slice(0, 600),
        why: kase === "mis" ? T.whyMis : compare ? T.whyNear : depends(n) ? T.whyPrereq : T.whyNext,
      };
    });
  const summaryText = weakPoints.length
    ? T.overview(recent.length, picked[0].n.title, T.clause[caseOf(picked[0].n)], weakPoints.length)
    : T.overviewNone;
  return { summary: summaryText.slice(0, 200), weakPoints, misconceptions, reviewSequence };
}
