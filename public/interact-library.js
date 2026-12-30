// Module 3 · 内置互动库 L1（M4）：首批三模板 T1 预测门控·轨道模拟 / T3 史料卡 / T10 错例诊断卡，各中英一份。
// 每条都是声明式 DIS-0 实例：学生先写 → 门控揭示 → 按所写分支 → 静态降级；不含脚本、不写证据、不打分。
// 全部通过 public/interact-schema.js 的 validateDis / lintDis / dryRunDis（test/module3-dis.test.mjs 锁定）。

const box = (x, y, w, h) => ({ x, y, w, h });
const pair = (zh, en) => ({ zh, en });

const T1_ZH = {
  spec: "dyna.interactive/0",
  template: "predict-gate-sim",
  subject: "physics",
  language: "zh",
  goal: "先说出速度与轨道形状的猜想，再用轨道模拟对照",
  elicit: {
    prompt: "从山顶水平抛出一颗小卫星：先画你猜的轨迹，再写一句理由。",
    inputs: [
      { id: "path", kind: "draw", label: "我猜的轨迹", minPoints: 12, box: box(60, 90, 880, 400) },
      { id: "reason", kind: "text", label: "理由", minChars: 4, maxChars: 80, box: box(60, 510, 880, 80) },
    ],
    minInk: 1,
    hint: "先想：速度小一点，它会往哪边偏？",
  },
  expect: {
    branches: [
      { id: "falls", label: "会落回地面", match: { local: { keywords: ["落", "掉", "摔"] } } },
      { id: "orbit", label: "会绕起来", match: { local: { keywords: ["绕", "圈", "圆"] } } },
      { id: "escape", label: "会飞出去", match: { local: { keywords: ["飞", "甩", "出去"] } } },
    ],
    misconceptions: [{ id: "need-push", label: "以为要一直推着才运动", match: { local: { regex: "推着|没力就不动" } } }],
    unread: { respond: "没看清你写的，能再写一句吗？它会往哪边偏。" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "path.minPoints>=12 && reason.chars>=4",
    kind: "sim",
    params: { kernel: "orbit", surface: 0.77, penUnit: 202, speedRange: [0, 2], speedStep: 0.02 },
    overlay: ["path"],
    controls: [{ kind: "slider", key: "speed", range: [0, 2], step: 0.02, label: "速度" }],
    maxTextChars: 60,
  },
  branches: [
    { when: "expect:falls", respond: "你写的「{input:reason}」猜它会掉回来。把速度加大，看哪一刻不再落地。" },
    { when: "expect:orbit", respond: "你写的「{input:reason}」猜它会绕。把速度调到 1，看轨道是圆还是椭圆。" },
    { when: "expect:escape", respond: "你写的「{input:reason}」猜它会飞走。看速度多大才真的飞走。" },
    { when: "misconception:need-push", respond: "你写的「{input:reason}」提到要推着。看飞行时力画在哪。" },
    { when: "unread", respond: "没看清你写的，能再写一句吗？它会往哪边偏。" },
  ],
  next: { question: "地球质量变成 4 倍，刚好绕起来的速度会变吗？", template: "predict-gate-sim" },
  fallback: { static: { artRef: "preset://orbit-three-cases", caption: "三种速度下的三条轨道", question: "哪一条会绕回来？为什么？" } },
  inkRefs: [{ input: "path", usage: "overlay" }, { input: "reason", usage: "classify" }],
  audit: { factsRef: "vault://phy.grav.mass_acceleration", limits: "示意图，忽略空气阻力与地形" },
  anim: { eink: "static" },
};

const T1_EN = {
  spec: "dyna.interactive/0",
  template: "predict-gate-sim",
  subject: "physics",
  language: "en",
  goal: "State a guess about speed and orbit shape, then compare it with the orbit simulation",
  elicit: {
    prompt: "Throw a small satellite horizontally from a hilltop: sketch the path you expect, then give one reason.",
    inputs: [
      { id: "path", kind: "draw", label: "My predicted path", minPoints: 12, box: box(60, 90, 880, 400) },
      { id: "reason", kind: "text", label: "Reason", minChars: 4, maxChars: 80, box: box(60, 510, 880, 80) },
    ],
    minInk: 1,
    hint: "Think: with less speed, which way does it bend?",
  },
  expect: {
    branches: [
      { id: "falls", label: "It falls back", match: { local: { keywords: ["fall", "drop", "land"] } } },
      { id: "orbit", label: "It orbits", match: { local: { keywords: ["orbit", "circle", "round"] } } },
      { id: "escape", label: "It flies away", match: { local: { keywords: ["fly", "escape", "leave"] } } },
    ],
    misconceptions: [{ id: "need-push", label: "Thinks a constant push is needed", match: { local: { regex: "push|stops? without force" } } }],
    unread: { respond: "I could not read your reason. Could you add one line on which way it bends?" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "path.minPoints>=12 && reason.chars>=4",
    kind: "sim",
    params: { kernel: "orbit", surface: 0.77, penUnit: 202, speedRange: [0, 2], speedStep: 0.02 },
    overlay: ["path"],
    controls: [{ kind: "slider", key: "speed", range: [0, 2], step: 0.02, label: "Speed" }],
    maxTextChars: 60,
  },
  branches: [
    { when: "expect:falls", respond: "You wrote 「{input:reason}」 and guessed it falls back. Raise the speed and watch when it stops landing." },
    { when: "expect:orbit", respond: "You wrote 「{input:reason}」 and guessed it orbits. Set the speed to 1: is the path a circle or an ellipse?" },
    { when: "expect:escape", respond: "You wrote 「{input:reason}」 and guessed it escapes. See how fast it must be to really leave." },
    { when: "misconception:need-push", respond: "You wrote 「{input:reason}」 about needing a push. Watch where the force on the satellite is drawn." },
    { when: "unread", respond: "I could not read your reason. Could you add one line on which way it bends?" },
  ],
  next: { question: "If Earth had four times the mass, would the circular speed change?", template: "predict-gate-sim" },
  fallback: { static: { artRef: "preset://orbit-three-cases", caption: "Three orbits at three speeds", question: "Which one comes back around? Why?" } },
  inkRefs: [{ input: "path", usage: "overlay" }, { input: "reason", usage: "classify" }],
  audit: { factsRef: "vault://phy.grav.mass_acceleration", limits: "Teaching model; ignores air drag and terrain" },
  anim: { eink: "static" },
};

const T3_ZH = {
  spec: "dyna.interactive/0",
  template: "source-card",
  subject: "history",
  language: "zh",
  goal: "先判断史料说明了什么、作者立场可能在哪，再翻面看来源与对照材料",
  elicit: {
    prompt: "读这段史料：它说明了什么？你怀疑作者的什么立场？",
    inputs: [
      { id: "claim", kind: "text", label: "说明了什么", minChars: 4, maxChars: 60, box: box(60, 430, 880, 80) },
      { id: "doubt", kind: "text", label: "我怀疑的立场", minChars: 4, maxChars: 60, box: box(60, 520, 880, 80) },
    ],
    minInk: 1,
    hint: "先看谁写的、写给谁看的。",
  },
  expect: {
    branches: [
      { id: "notices", label: "注意到作者立场", match: { local: { keywords: ["立场", "作者", "偏向", "夸大", "美化"] } } },
      { id: "restates", label: "只复述了内容", match: { local: { keywords: ["说明", "记载", "他说", "内容", "意思是"] } } },
      { id: "modern", label: "用今天的标准", match: { local: { keywords: ["今天", "现在", "应该", "不合理", "落后"] } } },
    ],
    misconceptions: [{ id: "treats-as-whole", label: "把摘录当成全文", match: { local: { regex: "全文|原话|没有删改|完整" } } }],
    unread: { respond: "没看清你写的，能再写一句吗？比如作者站在谁那边。" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "claim.chars>=4 && doubt.chars>=4",
    kind: "cards",
    params: {
      front: "史料摘录：前 43 年，后三头同盟经立法获得五年非常权力。",
      back: {
        source: "教学摘录，非原话；依据 Appian《内战记》与 Plutarch《Cicero》的课堂改写。",
        stance: "作者可能偏向某一方；摘录只保留支持其一面的句子。",
        context: "前 43 年，元老院与将领之间的权力争夺仍在继续。",
        contrast: "对照：前 44 年凯撒遇刺后，元老院仍在，但军队听令于将领。",
        tags: ["史实", "解释", "示意"],
      },
    },
    maxTextChars: 120,
  },
  branches: [
    { when: "expect:notices", respond: "你写的「{input:claim}」注意到立场。翻面看作者写给谁。" },
    { when: "expect:restates", respond: "你写的「{input:claim}」复述了内容。翻面看来源与对照。" },
    { when: "expect:modern", respond: "你写的「{input:claim}」用了今天的眼光。翻面看当时读者。" },
    { when: "misconception:treats-as-whole", respond: "你写的「{input:claim}」当成全文。这是摘录，翻面看删了什么。" },
    { when: "unread", respond: "没看清你写的，能再写一句吗？比如作者站在谁那边。" },
  ],
  next: { question: "换一条材料：它能挑战你刚才的判断吗？", template: "source-card" },
  fallback: { static: { artRef: "preset://source-card", caption: "史料卡：正面摘录，背面出处与立场", question: "这段摘录可能漏掉了谁的声音？" } },
  inkRefs: [{ input: "claim", usage: "classify" }, { input: "doubt", usage: "classify" }],
  audit: { sourceRef: "docs/内容审计.md §5（Appian《内战记》4.7、Plutarch《Cicero》48）", factsRef: "vault://hist.rome.form_vs_power", limits: "课堂摘录，非全文；解释性内容已标注" },
  anim: { eink: "static" },
};

const T3_EN = {
  spec: "dyna.interactive/0",
  template: "source-card",
  subject: "history",
  language: "en",
  goal: "Judge what an excerpt shows and where the author's stance may lie, then flip for origin and contrast",
  elicit: {
    prompt: "Read this source excerpt: what does it show, and which stance of the author do you doubt?",
    inputs: [
      { id: "claim", kind: "text", label: "What it shows", minChars: 4, maxChars: 60, box: box(60, 430, 880, 80) },
      { id: "doubt", kind: "text", label: "Stance I doubt", minChars: 4, maxChars: 60, box: box(60, 520, 880, 80) },
    ],
    minInk: 1,
    hint: "First ask who wrote it and for whom.",
  },
  expect: {
    branches: [
      { id: "notices", label: "Noticed the author's stance", match: { local: { keywords: ["stance", "author", "bias", "glorify", "written for"] } } },
      { id: "restates", label: "Only restated content", match: { local: { keywords: ["shows", "records", "says", "content", "means"] } } },
      { id: "modern", label: "Judged by today's views", match: { local: { keywords: ["today", "now", "should", "unfair", "backward"] } } },
    ],
    misconceptions: [{ id: "treats-as-whole", label: "Treats the excerpt as the whole text", match: { local: { regex: "whole text|exact words|nothing cut|complete" } } }],
    unread: { respond: "I could not read your note. Could you add who the author sides with?" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "claim.chars>=4 && doubt.chars>=4",
    kind: "cards",
    params: {
      front: "Excerpt: in 43 BCE a law gave the Second Triumvirate extraordinary powers for five years.",
      back: {
        source: "Classroom excerpt, not a quotation; adapted from Appian and Plutarch.",
        stance: "The writer may favor one side; the excerpt keeps only lines that support it.",
        context: "In 43 BCE the struggle between the Senate and generals continued.",
        contrast: "Contrast: after Caesar's death in 44 BCE the Senate remained, but armies obeyed generals.",
        tags: ["fact", "interpretation", "model"],
      },
    },
    maxTextChars: 120,
  },
  branches: [
    { when: "expect:notices", respond: "You wrote 「{input:claim}」 and noticed stance. Flip: who was it written for?" },
    { when: "expect:restates", respond: "You wrote 「{input:claim}」 restating content. Flip for the source and contrast." },
    { when: "expect:modern", respond: "You wrote 「{input:claim}」 judging by today. Flip: who could read it then?" },
    { when: "misconception:treats-as-whole", respond: "You wrote 「{input:claim}」 as the whole text. It is an excerpt; flip to see what is cut." },
    { when: "unread", respond: "I could not read your note. Could you add who the author sides with?" },
  ],
  next: { question: "Try another source: does it challenge the claim you just made?", template: "source-card" },
  fallback: { static: { artRef: "preset://source-card", caption: "Source card: excerpt on the front, origin and stance on the back", question: "Whose voice might this excerpt leave out?" } },
  inkRefs: [{ input: "claim", usage: "classify" }, { input: "doubt", usage: "classify" }],
  audit: { sourceRef: "docs/内容审计.md §5 (Appian, Civil Wars 4.7; Plutarch, Cicero 48)", factsRef: "vault://hist.rome.form_vs_power", limits: "Classroom excerpt, not the full text; interpretation is labelled" },
  anim: { eink: "static" },
};

const T10_ZH = {
  spec: "dyna.interactive/0",
  template: "error-diagnosis",
  subject: "generic",
  language: "zh",
  goal: "从一段解答里找出出问题的那一步，并说出依据",
  elicit: {
    prompt: "读这位同学的解答：哪一步出了问题？写出那一步和你的依据。",
    inputs: [
      { id: "step", kind: "text", label: "出问题的步骤", minChars: 2, maxChars: 40, box: box(60, 430, 880, 80) },
      { id: "fix", kind: "text", label: "该改的地方", minChars: 2, maxChars: 40, box: box(60, 520, 880, 80) },
    ],
    minInk: 1,
    hint: "从第一步开始，逐句检查。",
  },
  expect: {
    branches: [
      { id: "points", label: "指出了一步", match: { local: { keywords: ["第二步", "代入", "单位", "方向", "符号"] } } },
      { id: "vague", label: "只说了全错", match: { local: { keywords: ["不知道", "全错", "都错", "没懂", "不会"] } } },
      { id: "partial", label: "说了一半", match: { local: { keywords: ["部分", "一半", "有些", "可能"] } } },
    ],
    misconceptions: [{ id: "blames-careless", label: "只怪粗心", match: { local: { regex: "粗心|马虎|不认真|看错" } } }],
    unread: { respond: "没看清你写的，能再写一句吗？指出第几步。" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "step.chars>=2 && fix.chars>=2",
    kind: "annotate",
    params: {
      problem: "卫星绕地球做圆周运动。同学写：①速度沿轨道；②受一个向外的力推着它转；③所以合力为零。",
      markStep: 2,
      note: "第 ② 步把「有速度」当成了「有力推着」；圆周运动需要指向圆心的合力。",
      fix: "先画受力：只受指向地心的引力，再判断运动方向如何改变。",
    },
    maxTextChars: 80,
  },
  branches: [
    { when: "expect:points", respond: "你写的「{input:step}」指向了一步。看排线处，依据对得上吗？" },
    { when: "expect:vague", respond: "你写的「{input:step}」说全错。先只圈一步：哪步最先走偏？" },
    { when: "expect:partial", respond: "你写的「{input:step}」说了一半。补一句：这步为何走偏？" },
    { when: "misconception:blames-careless", respond: "你写的「{input:step}」提到粗心。看那一步缺了哪个条件。" },
    { when: "unread", respond: "没看清你写的，能再写一句吗？指出第几步。" },
  ],
  next: { question: "换一段解答：这次先查哪一步？", template: "error-diagnosis" },
  fallback: { static: { artRef: "preset://error-diagnosis", caption: "错例卡：一段解答，一步被圈出", question: "你会从哪一步开始检查？" } },
  inkRefs: [{ input: "step", usage: "classify" }, { input: "fix", usage: "classify" }],
  audit: { factsRef: "vault://phy.grav.mass_acceleration", limits: "课堂错例，为讨论而写，不对应任何真实学生" },
  anim: { eink: "static" },
};

const T10_EN = {
  spec: "dyna.interactive/0",
  template: "error-diagnosis",
  subject: "generic",
  language: "en",
  goal: "Find the step that goes wrong in a worked solution and say why",
  elicit: {
    prompt: "Read this classmate's solution: which step went wrong? Name the step and your reason.",
    inputs: [
      { id: "step", kind: "text", label: "Step that went wrong", minChars: 2, maxChars: 40, box: box(60, 430, 880, 80) },
      { id: "fix", kind: "text", label: "What to change", minChars: 2, maxChars: 40, box: box(60, 520, 880, 80) },
    ],
    minInk: 1,
    hint: "Check the steps one by one from the start.",
  },
  expect: {
    branches: [
      { id: "points", label: "Named one step", match: { local: { keywords: ["step 2", "substitute", "units", "direction", "sign"] } } },
      { id: "vague", label: "Only said all wrong", match: { local: { keywords: ["no idea", "all wrong", "lost", "don't know"] } } },
      { id: "partial", label: "Said it partly", match: { local: { keywords: ["partly", "half", "maybe", "some"] } } },
    ],
    misconceptions: [{ id: "blames-careless", label: "Blames carelessness only", match: { local: { regex: "careless|sloppy|misread|didn.t look" } } }],
    unread: { respond: "I could not read your note. Could you name the step number?" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "step.chars>=2 && fix.chars>=2",
    kind: "annotate",
    params: {
      problem: "A satellite moves in a circle. A student writes: (1) velocity is along the path; (2) an outward force pushes it around; (3) so the net force is zero.",
      markStep: 2,
      note: "Step 2 treats speed as a push; circular motion needs a net force towards the centre.",
      fix: "Draw the force first: only gravity towards Earth's centre; then judge how direction changes.",
    },
    maxTextChars: 80,
  },
  branches: [
    { when: "expect:points", respond: "You wrote 「{input:step}」 pointing to a step. Does the marked step match your reason?" },
    { when: "expect:vague", respond: "You wrote 「{input:step}」 saying all wrong. Circle just one step first: where does it first drift?" },
    { when: "expect:partial", respond: "You wrote 「{input:step}」 partly. Add why that step drifts." },
    { when: "misconception:blames-careless", respond: "You wrote 「{input:step}」 about carelessness. Which condition is missing there?" },
    { when: "unread", respond: "I could not read your note. Could you name the step number?" },
  ],
  next: { question: "Try another solution: which step would you check first?", template: "error-diagnosis" },
  fallback: { static: { artRef: "preset://error-diagnosis", caption: "Error card: a solution with one step marked", question: "Which step would you check first?" } },
  inkRefs: [{ input: "step", usage: "classify" }, { input: "fix", usage: "classify" }],
  audit: { factsRef: "vault://phy.grav.mass_acceleration", limits: "Classroom example written for discussion; not a real student" },
  anim: { eink: "static" },
};

// ---------------- 第二批五模板（M5）：变量滑杆 / 时间线 / 角色质询 / 画图诊断 / 配对比较 ----------------
// 与首批三模板同口径：声明式 DIS-0、先写后看、按所写分支、静态降级、中英成对；不写证据、不打分。

const VARY_ZH = {
  spec: "dyna.interactive/0",
  template: "vary-one",
  subject: "physics",
  language: "zh",
  goal: "只改速度：先画新轨道、写变与不变，再拉滑杆对照",
  elicit: {
    prompt: "速度从 1 倍加到 1.3 倍：先画新轨道，再写哪项变、哪项不变。",
    inputs: [
      { id: "path", kind: "draw", label: "我猜的新轨道", minPoints: 10, box: box(60, 90, 880, 280) },
      { id: "pred", kind: "text", label: "变与不变", minChars: 4, maxChars: 60, box: box(60, 400, 880, 90) },
    ],
    minInk: 1,
    hint: "先想：1.3 倍时轨道会变成什么样？",
  },
  expect: {
    branches: [
      { id: "same", label: "引力大小不变，只速度变", match: { local: { keywords: ["引力不变", "引力大小不变", "引力不会变", "引力没变", "只变速度", "只速度变"] } } },
      { id: "escape", label: "会飞出去", match: { local: { keywords: ["飞出去", "逃", "离开"] } } },
      { id: "falls", label: "会落回来", match: { local: { keywords: ["落回来", "掉", "落地"] } } },
    ],
    misconceptions: [{ id: "force-grows", label: "以为速度快了引力也变大", match: { local: { regex: "越快.*引力.*(?:变|增)大|速度.*(?:变|增)大.*引力.*(?:变|增)大" } } }],
    unread: { respond: "没看清。能写一句：引力变不变？" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "path.minPoints>=10 && pred.chars>=4",
    kind: "sim",
    params: { kernel: "orbit", surface: 0.77, penUnit: 202, speedRange: [0.4, 1.6], speedStep: 0.02 },
    overlay: ["path"],
    controls: [{ kind: "slider", key: "speed", range: [0.4, 1.6], step: 0.02, label: "速度" }],
    maxTextChars: 60,
  },
  branches: [
    { when: "expect:same", respond: "你写的「{input:pred}」说引力不变。拉到 1.3：轨道飞出画面，读数仍「仍受束缚」——离屏不是逃逸。" },
    { when: "expect:escape", respond: "你写的「{input:pred}」猜它会飞走。看 1.3 倍时离地球多远。" },
    { when: "expect:falls", respond: "你写的「{input:pred}」猜它会落回来。看 1.3 倍轨道怎么弯。" },
    { when: "misconception:force-grows", respond: "你写的「{input:pred}」说越快力越大。看引力画在哪。" },
    { when: "unread", respond: "没看清。能写一句：引力变不变？" },
  ],
  next: { question: "1.3 倍时轨道飞出画面：补一句「离屏 ≠ 逃逸」的限定。", template: "vary-one" },
  fallback: { static: { artRef: "preset://orbit-three-cases", caption: "三种速度的三条轨道", question: "1.3 倍速度会飞走吗？" } },
  inkRefs: [{ input: "path", usage: "overlay" }, { input: "pred", usage: "classify" }],
  audit: { factsRef: "vault://phy.grav.mass_acceleration", limits: "归一化圆轨道近似；忽略空气阻力与地形；画面边界不是引力边界" },
  anim: { eink: "static" },
};

const VARY_EN = {
  spec: "dyna.interactive/0",
  template: "vary-one",
  subject: "physics",
  language: "en",
  goal: "Change only speed: sketch the new path, write what changes and what stays, then test",
  elicit: {
    prompt: "Speed goes from 1x to 1.3x: sketch the new path, then write what changes and what stays.",
    inputs: [
      { id: "path", kind: "draw", label: "My new path", minPoints: 10, box: box(60, 90, 880, 280) },
      { id: "pred", kind: "text", label: "Changes and stays", minChars: 4, maxChars: 60, box: box(60, 400, 880, 90) },
    ],
    minInk: 1,
    hint: "Think: what shape will the orbit have at 1.3x?",
  },
  expect: {
    branches: [
      { id: "same", label: "Gravity stays the same", match: { local: { keywords: ["gravity stays", "gravity unchanged", "same gravity", "only speed"] } } },
      { id: "escape", label: "It escapes", match: { local: { keywords: ["escape", "fly away", "leave"] } } },
      { id: "falls", label: "It falls back", match: { local: { keywords: ["fall", "drop", "land"] } } },
    ],
    misconceptions: [{ id: "force-grows", label: "Thinks faster means stronger pull", match: { local: { regex: "faster\\s+(?:speed\\s+)?(?:means?|makes?|gives?)\\s+(?!not\\b)(?:a\\s+)?stronger|speed.*(?:means?|gives?)\\s+more gravity" } } }],
    unread: { respond: "I could not read it. Does gravity change?" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "path.minPoints>=10 && pred.chars>=4",
    kind: "sim",
    params: { kernel: "orbit", surface: 0.77, penUnit: 202, speedRange: [0.4, 1.6], speedStep: 0.02 },
    overlay: ["path"],
    controls: [{ kind: "slider", key: "speed", range: [0.4, 1.6], step: 0.02, label: "Speed" }],
    maxTextChars: 60,
  },
  branches: [
    { when: "expect:same", respond: "You wrote 「{input:pred}」: gravity stays. Slide to 1.3: the path leaves the frame, readout still says Bound — off-screen is not escape." },
    { when: "expect:escape", respond: "You wrote 「{input:pred}」: it escapes. See how far 1.3x gets." },
    { when: "expect:falls", respond: "You wrote 「{input:pred}」: it falls back. Watch how 1.3x bends." },
    { when: "misconception:force-grows", respond: "You wrote 「{input:pred}」: faster means stronger pull. Where is gravity drawn?" },
    { when: "unread", respond: "I could not read it. Does gravity change?" },
  ],
  next: { question: "At 1.3x the path leaves the frame: add one qualification: off-screen is not escape.", template: "vary-one" },
  fallback: { static: { artRef: "preset://orbit-three-cases", caption: "Three orbits at three speeds", question: "Does 1.3x escape?" } },
  inkRefs: [{ input: "path", usage: "overlay" }, { input: "pred", usage: "classify" }],
  audit: { factsRef: "vault://phy.grav.mass_acceleration", limits: "Normalised circular-orbit model; ignores air drag and terrain; frame edge is not a gravity edge" },
  anim: { eink: "static" },
};

const TIMELINE_ZH = {
  spec: "dyna.interactive/0",
  template: "timeline",
  subject: "history",
  language: "zh",
  goal: "从年份卡里找出最早以立法改变权力格局的那一年",
  elicit: {
    prompt: "哪一年最早以立法形式改变权力格局，能挑战「元老院还在＝共和恢复」？写年份与依据。",
    inputs: [{ id: "year", kind: "text", label: "年份与依据", minChars: 4, maxChars: 80, box: box(60, 470, 880, 90) }],
    minInk: 1,
    hint: "先看哪一年权力换了手。",
  },
  expect: {
    branches: [
      { id: "y43", label: "前 43 年", match: { local: { regex: "(?:前\\s*43\\s*年(?!\\s*之?前)|(?<!before\\s)43\\s*BCE)" } } },
      { id: "y44", label: "前 44 年", match: { local: { regex: "(?:前\\s*44\\s*年|44\\s*BCE|(?:前\\s*43\\s*年?|43\\s*BCE)\\s*(?:之?前)|before\\s+43\\s*BCE)" } } },
      { id: "y27", label: "前 27 年", match: { local: { regex: "(?:前\\s*27\\s*年|27\\s*BCE)" } } },
      { id: "y31", label: "前 31 年", match: { local: { regex: "(?:前\\s*31\\s*年|31\\s*BCE)" } } },
    ],
    misconceptions: [{ id: "senate-only", label: "只看元老院在不在", match: { local: { regex: "元老院.*就够了|只看.*元老院|senate.*enough" } } }],
    unread: { respond: "没看清。能写出年份与一句依据吗？" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "year.chars>=4",
    kind: "timeline",
    params: { events: [
      { year: 44, label: "凯撒遇刺" },
      { year: 43, label: "后三头同盟经立法获非常权力" },
      { year: 31, label: "亚克兴海战" },
      { year: 27, label: "屋大维称奥古斯都" },
    ] },
    maxTextChars: 100,
  },
  branches: [
    { when: "expect:y43", respond: "你写的「{input:year}」指向前 43 年。看这一年谁拿到非常权力。" },
    { when: "expect:y44", respond: "你写的「{input:year}」指向前 44 年：刺杀者想恢复共和，军队却听将领；次年立法才是制度转折。" },
    { when: "expect:y27", respond: "你写的「{input:year}」指向前 27 年。往前看前 43 年。" },
    { when: "expect:y31", respond: "你写的「{input:year}」指向前 31 年。看前 43 年已经立法给了非常权力。" },
    { when: "misconception:senate-only", respond: "你写的「{input:year}」只看元老院。看前 43 年军队听谁。" },
    { when: "unread", respond: "没看清。能写出年份与一句依据吗？" },
  ],
  next: { question: "如果只保留元老院还在这一条，你能推出共和恢复吗？", template: "timeline" },
  fallback: { static: {
    caption: "四个年份：前 44、43、31、27 年",
    question: "哪一年权力先换了手？",
    art: [
      { op: "line", x: 80, y: 300, u: 920, v: 300 },
      { op: "dot", x: 170, y: 300, r: 8 }, { op: "dot", x: 370, y: 300, r: 8 },
      { op: "dot", x: 590, y: 300, r: 8 }, { op: "dot", x: 810, y: 300, r: 8 },
      { op: "text", x: 110, y: 260, text: "前 44 年" }, { op: "text", x: 310, y: 260, text: "前 43 年" },
      { op: "text", x: 530, y: 260, text: "前 31 年" }, { op: "text", x: 750, y: 260, text: "前 27 年" },
    ],
  } },
  inkRefs: [{ input: "year", usage: "classify" }],
  audit: { sourceRef: "docs/内容审计.md §5；Appian《内战记》、Plutarch《Cicero》、Cassius Dio", factsRef: "vault://hist.rome.form_vs_power", limits: "课堂时间线，非等距；史实与解释分标；以立法形式限定最早" },
  anim: { eink: "static" },
};

const TIMELINE_EN = {
  spec: "dyna.interactive/0",
  template: "timeline",
  subject: "history",
  language: "en",
  goal: "Find the earliest year that changed power by law and challenges the Republic claim",
  elicit: {
    prompt: "Which year first changed power by law and challenges 'the Senate remains, so the Republic returned'? Give the year and a reason.",
    inputs: [{ id: "year", kind: "text", label: "Year and reason", minChars: 4, maxChars: 80, box: box(60, 470, 880, 90) }],
    minInk: 1,
    hint: "First look at when power changed hands.",
  },
  expect: {
    branches: [
      { id: "y43", label: "43 BCE", match: { local: { regex: "(?:(?<!before\\s)43\\s*BCE|in\\s+43\\b)" } } },
      { id: "y44", label: "44 BCE", match: { local: { regex: "(?:44\\s*BCE|in\\s+44\\b|before\\s+43\\s*BCE)" } } },
      { id: "y27", label: "27 BCE", match: { local: { regex: "(?:27\\s*BCE|in\\s+27\\b)" } } },
      { id: "y31", label: "31 BCE", match: { local: { regex: "(?:31\\s*BCE|in\\s+31\\b)" } } },
    ],
    misconceptions: [{ id: "senate-only", label: "Looks only at the Senate", match: { local: { regex: "senate.*enough|only.*senate" } } }],
    unread: { respond: "I could not read it. Could you give the year and a reason?" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "year.chars>=4",
    kind: "timeline",
    params: { events: [
      { year: 44, label: "Caesar assassinated" },
      { year: 43, label: "Triumvirate gains extraordinary powers by law" },
      { year: 31, label: "Battle of Actium" },
      { year: 27, label: "Octavian named Augustus" },
    ] },
    maxTextChars: 100,
  },
  branches: [
    { when: "expect:y43", respond: "You wrote 「{input:year}」: 43 BCE. See who gained extraordinary powers." },
    { when: "expect:y44", respond: "You wrote 「{input:year}」: 44 BCE. The assassins wanted the Republic back, but armies obeyed generals; 43 BCE by law was the turn." },
    { when: "expect:y27", respond: "You wrote 「{input:year}」: 27 BCE. Look back to 43 BCE." },
    { when: "expect:y31", respond: "You wrote 「{input:year}」: 31 BCE. In 43 BCE law already gave extraordinary powers." },
    { when: "misconception:senate-only", respond: "You wrote 「{input:year}」 on the Senate only. Whose armies were these?" },
    { when: "unread", respond: "I could not read it. Could you give the year and a reason?" },
  ],
  next: { question: "With only 'the Senate remained', could you prove the Republic returned?", template: "timeline" },
  fallback: { static: {
    caption: "Four years: 44, 43, 31, 27 BCE",
    question: "When did power first change hands by law?",
    art: [
      { op: "line", x: 80, y: 300, u: 920, v: 300 },
      { op: "dot", x: 170, y: 300, r: 8 }, { op: "dot", x: 370, y: 300, r: 8 },
      { op: "dot", x: 590, y: 300, r: 8 }, { op: "dot", x: 810, y: 300, r: 8 },
      { op: "text", x: 110, y: 260, text: "44 BCE" }, { op: "text", x: 310, y: 260, text: "43 BCE" },
      { op: "text", x: 530, y: 260, text: "31 BCE" }, { op: "text", x: 750, y: 260, text: "27 BCE" },
    ],
  } },
  inkRefs: [{ input: "year", usage: "classify" }],
  audit: { sourceRef: "docs/内容审计.md §5; Appian, Civil Wars; Plutarch, Cicero; Cassius Dio", factsRef: "vault://hist.rome.form_vs_power", limits: "Classroom timeline, not to scale; fact and interpretation labelled; by-law limits the earliest" },
  anim: { eink: "static" },
};

const ROLE_ZH = {
  spec: "dyna.interactive/0",
  template: "question-role",
  subject: "history",
  language: "zh",
  goal: "向前 43 年的西塞罗提一个他能回答的问题，看他能见证到什么程度",
  elicit: {
    prompt: "向前 43 年（遇害前）的西塞罗提一个问题：他能对元老院说什么？",
    inputs: [{ id: "q", kind: "text", label: "我的问题", minChars: 6, maxChars: 80, box: box(60, 470, 880, 90) }],
    minInk: 1,
    hint: "先想：他那年能靠谁？",
  },
  expect: {
    branches: [
      { id: "army", label: "问到军队听谁的", match: { local: { keywords: ["军队", "士兵", "军团", "兵权"] } } },
      { id: "senate", label: "问到元老院表决", match: { local: { keywords: ["元老院", "表决", "投票", "议事"] } } },
      { id: "wealth", label: "问到财产与名单", match: { local: { keywords: ["财产", "没收", "名单", "公敌"] } } },
    ],
    misconceptions: [{ id: "omniscient", label: "以为他能预知后来", match: { local: { regex: "西塞罗死后|他死后|后来怎样|最后结果|27\\s*年|奥古斯都" } } }],
    unread: { respond: "没看清。能写一个具体的问题吗？" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "q.chars>=6",
    kind: "cards",
    params: {
      front: "西塞罗（前 106–前 43）：元老院议员、演说家；前 43 年被列入公敌名单遇害。",
      back: {
        source: "教学拟写，非原话；依据 Plutarch《Cicero》与 Appian《内战记》。",
        stance: "他主张元老院权威，但军队听令于将领。",
        context: "前 43 年，后三头同盟经立法获五年非常权力。",
        contrast: "对照（解释）：元老院仍在开会，表决已难约束军队。",
        tags: ["史实", "解释", "拟写"],
      },
    },
    maxTextChars: 100,
  },
  branches: [
    { when: "expect:army", respond: "你写的「{input:q}」问到军队。翻面看他能靠谁。" },
    { when: "expect:senate", respond: "你写的「{input:q}」问到元老院。翻面看表决的边界。" },
    { when: "expect:wealth", respond: "你写的「{input:q}」问到名单与财产。翻面看他那年的处境。" },
    { when: "misconception:omniscient", respond: "你写的「{input:q}」提到后来。他知道的只到前 43 年。" },
    { when: "unread", respond: "没看清。能写一个具体的问题吗？" },
  ],
  next: { question: "换一个人：前 43 年的普通罗马农民能见证什么？", template: "question-role" },
  fallback: { static: { artRef: "preset://source-card", caption: "角色卡：西塞罗的职位与处境", question: "他当时能决定什么？" } },
  inkRefs: [{ input: "q", usage: "classify" }],
  audit: { sourceRef: "docs/内容审计.md §5；Plutarch《Cicero》48、Appian《内战记》4.7", factsRef: "vault://hist.rome.form_vs_power", limits: "教学拟写，非西塞罗原话；对照句标解释" },
  anim: { eink: "static" },
};

const ROLE_EN = {
  spec: "dyna.interactive/0",
  template: "question-role",
  subject: "history",
  language: "en",
  goal: "Ask Cicero in 43 BCE a question he could answer, and see what he could witness",
  elicit: {
    prompt: "Ask Cicero before he was killed in 43 BCE one question: what could he say to the Senate?",
    inputs: [{ id: "q", kind: "text", label: "My question", minChars: 6, maxChars: 80, box: box(60, 470, 880, 90) }],
    minInk: 1,
    hint: "Think: whom could he rely on that year?",
  },
  expect: {
    branches: [
      { id: "army", label: "Asks whose armies obeyed", match: { local: { keywords: ["army", "armies", "soldiers", "legions"] } } },
      { id: "senate", label: "Asks about the Senate vote", match: { local: { keywords: ["senate", "vote", "debate"] } } },
      { id: "wealth", label: "Asks about property and lists", match: { local: { keywords: ["property", "confiscation", "list", "proscription"] } } },
    ],
    misconceptions: [{ id: "omniscient", label: "Expects him to know later events", match: { local: { regex: "after his death|after Cicero|later|eventually|27\\s*BCE|Augustus" } } }],
    unread: { respond: "I could not read it. Could you write one specific question?" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "q.chars>=6",
    kind: "cards",
    params: {
      front: "Cicero (106-43 BCE): senator and orator; proscribed and killed in 43 BCE.",
      back: {
        source: "Classroom reconstruction, not his words; based on Plutarch and Appian.",
        stance: "He defended the Senate's authority, but armies obeyed generals.",
        context: "In 43 BCE the Second Triumvirate gained extraordinary powers for five years by law.",
        contrast: "Contrast (interpretation): the Senate still met, but its votes could not bind armies.",
        tags: ["fact", "interpretation", "reconstruction"],
      },
    },
    maxTextChars: 100,
  },
  branches: [
    { when: "expect:army", respond: "You wrote 「{input:q}」 on armies. Flip: whom could he rely on?" },
    { when: "expect:senate", respond: "You wrote 「{input:q}」 on the Senate. Flip: what could its votes do?" },
    { when: "expect:wealth", respond: "You wrote 「{input:q}」 on lists and property. Flip: his situation that year." },
    { when: "misconception:omniscient", respond: "You wrote 「{input:q}」 about later events. He knew only up to 43 BCE." },
    { when: "unread", respond: "I could not read it. Could you write one specific question?" },
  ],
  next: { question: "Switch roles: what could an ordinary Roman farmer witness in 43 BCE?", template: "question-role" },
  fallback: { static: { artRef: "preset://source-card", caption: "Role card: Cicero's office and situation", question: "What could he decide then?" } },
  inkRefs: [{ input: "q", usage: "classify" }],
  audit: { sourceRef: "docs/内容审计.md §5; Plutarch, Cicero 48; Appian, Civil Wars 4.7", factsRef: "vault://hist.rome.form_vs_power", limits: "Classroom reconstruction, not Cicero's words; contrast line labelled interpretation" },
  anim: { eink: "static" },
};

const DIAGRAM_ZH = {
  spec: "dyna.interactive/0",
  template: "construct-diagram",
  subject: "physics",
  language: "zh",
  goal: "画出圆轨道上卫星受到的力，再写它为什么一直在下落却没落地",
  elicit: {
    prompt: "卫星在圆轨道上绕地球：画出它受到的力，再写一句它一直在下落——为什么没落到地面？",
    inputs: [
      { id: "force", kind: "draw", label: "受力图", minPoints: 12, box: box(60, 90, 880, 300) },
      { id: "why", kind: "text", label: "为什么没落地", minChars: 4, maxChars: 60, box: box(60, 420, 880, 90) },
    ],
    minInk: 1,
    hint: "先画箭头，再写箭头指向哪。",
  },
  expect: {
    branches: [
      { id: "gravity-in", label: "只受指向地心的引力", match: { local: { keywords: ["只受引力", "只受重力", "指向地心", "只有引力"] } } },
      { id: "two-forces", label: "画了向外与向内的两个力", match: { local: { keywords: ["向外", "两个力", "推着", "向心力"] } } },
      { id: "none", label: "以为不受力", match: { local: { keywords: ["不受力", "没有力", "合力为零", "平衡"] } } },
    ],
    misconceptions: [{ id: "centrifugal", label: "以为有向外的离心力", match: { local: { regex: "离心力|向外推|甩出去" } } }],
    unread: { respond: "没看清。能写一句它受什么力吗？" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "force.minPoints>=12 && why.chars>=4",
    kind: "cards",
    params: {
      front: "你的受力图与理由",
      back: {
        source: "教学示意，非实验数据。",
        stance: "圆轨道上只受指向地心的引力；速度沿切线。",
        context: "引力只改变速度方向，不改变速率；它一直在下落，只是地面在弯离。",
        contrast: "对照：若没有引力，卫星沿切线做直线运动。",
        tags: ["示意"],
      },
    },
    maxTextChars: 80,
  },
  branches: [
    { when: "expect:gravity-in", respond: "你写的「{input:why}」指向地心。翻面看速度与力的方向。" },
    { when: "expect:two-forces", respond: "你写的「{input:why}」画了两个力。翻面看只该剩哪个。" },
    { when: "expect:none", respond: "你写的「{input:why}」说合力为零。翻面看它为何转弯。" },
    { when: "misconception:centrifugal", respond: "你写的「{input:why}」提到离心力。翻面看受力图该画什么。" },
    { when: "unread", respond: "没看清。能写一句它受什么力吗？" },
  ],
  next: { question: "如果引力突然消失，卫星会怎样运动？", template: "construct-diagram" },
  fallback: { static: { artRef: "preset://orbit-three-cases", caption: "圆轨道：引力指向地心，速度沿切线", question: "受力箭头该指向哪里？" } },
  inkRefs: [{ input: "force", usage: "overlay" }, { input: "why", usage: "classify" }],
  audit: { factsRef: "vault://phy.grav.mass_acceleration", limits: "教学示意，非实验数据" },
  anim: { eink: "static" },
};

const DIAGRAM_EN = {
  spec: "dyna.interactive/0",
  template: "construct-diagram",
  subject: "physics",
  language: "en",
  goal: "Draw the force on a satellite in a circular orbit, then explain why it keeps falling but never lands",
  elicit: {
    prompt: "A satellite orbits Earth in a circle: draw the force on it, then write why it keeps falling but never hits the ground.",
    inputs: [
      { id: "force", kind: "draw", label: "Force diagram", minPoints: 12, box: box(60, 90, 880, 300) },
      { id: "why", kind: "text", label: "Why it never lands", minChars: 4, maxChars: 60, box: box(60, 420, 880, 90) },
    ],
    minInk: 1,
    hint: "Draw the arrow first, then say where it points.",
  },
  expect: {
    branches: [
      { id: "gravity-in", label: "Only gravity towards the centre", match: { local: { keywords: ["centre", "center", "only gravity"] } } },
      { id: "two-forces", label: "Drew outward and inward forces", match: { local: { keywords: ["outward", "two forces", "pushing"] } } },
      { id: "none", label: "Thinks no force acts", match: { local: { keywords: ["no force", "zero net force", "balanced"] } } },
    ],
    misconceptions: [{ id: "centrifugal", label: "Thinks an outward centrifugal force acts", match: { local: { regex: "centrifugal|pushed out|flung out" } } }],
    unread: { respond: "I could not read it. What force acts on it?" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "force.minPoints>=12 && why.chars>=4",
    kind: "cards",
    params: {
      front: "Your force diagram and reason",
      back: {
        source: "Teaching model, not experimental data.",
        stance: "In a circular orbit only gravity towards the centre acts; velocity is along the tangent.",
        context: "Gravity changes the direction of velocity, not its speed; it keeps falling while the ground curves away.",
        contrast: "Contrast: without gravity the satellite moves in a straight line along the tangent.",
        tags: ["model"],
      },
    },
    maxTextChars: 80,
  },
  branches: [
    { when: "expect:gravity-in", respond: "You wrote 「{input:why}」 towards the centre. Flip: force and velocity." },
    { when: "expect:two-forces", respond: "You wrote 「{input:why}」 with two forces. Flip: which one stays?" },
    { when: "expect:none", respond: "You wrote 「{input:why}」 zero net force. Flip: why does it turn?" },
    { when: "misconception:centrifugal", respond: "You wrote 「{input:why}」 about centrifugal force. Flip: what to draw." },
    { when: "unread", respond: "I could not read it. What force acts on it?" },
  ],
  next: { question: "If gravity vanished, how would the satellite move?", template: "construct-diagram" },
  fallback: { static: { artRef: "preset://orbit-three-cases", caption: "Circular orbit: gravity points to the centre, velocity along the tangent", question: "Where should the force arrow point?" } },
  inkRefs: [{ input: "force", usage: "overlay" }, { input: "why", usage: "classify" }],
  audit: { factsRef: "vault://phy.grav.mass_acceleration", limits: "Teaching model, not experimental data" },
  anim: { eink: "static" },
};

const PAIRED_ZH = {
  spec: "dyna.interactive/0",
  template: "paired-comparison",
  subject: "chemistry",
  language: "zh",
  goal: "比较两杯油水：先画界面，再写哪项不变",
  elicit: {
    prompt: "左杯油 0.92、水 1.00；右杯假想油 1.00、水 1.00（仍不互溶）。先画界面，再写哪项不变。",
    inputs: [
      { id: "boundary", kind: "draw", label: "两杯界面", minPoints: 12, box: box(60, 90, 880, 300) },
      { id: "same", kind: "text", label: "哪项不变", minChars: 2, maxChars: 60, box: box(60, 420, 880, 90) },
    ],
    minInk: 1,
    hint: "先画两条分界线，再比位置。",
  },
  expect: {
    branches: [
      { id: "same-layer", label: "油仍在上层", match: { local: { keywords: ["油在上", "上层", "浮在上面", "仍在上"] } } },
      { id: "moved", label: "界面位置变了", match: { local: { regex: "(?:界面|分界)(?![^，。；,;]*(?:不|没|未)).*(?:变|移|上升|下降|更低|更高)" } } },
      { id: "dissolve", label: "以为会溶", match: { local: { keywords: ["会溶", "溶掉", "变成溶液"] } } },
    ],
    misconceptions: [{ id: "density-equals-dissolve", label: "以为密度相同就会溶", match: { local: { regex: "密度.*(?:一样|相同).*(?:就|会|应该)(?:溶|混合)" } } }],
    unread: { respond: "没看清。能写哪一项不变吗？" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "boundary.minPoints>=12 && same.chars>=2",
    kind: "table",
    params: {
      cols: ["项", "左杯", "右杯"],
      rows: [
        ["油密度", "0.92", "1.00（假想）"],
        ["水密度", "1.00", "1.00"],
        ["界面", "油在上", "仍分两层"],
        ["是否溶解", "不溶", "不溶（思想实验）"],
      ],
    },
    maxTextChars: 80,
  },
  branches: [
    { when: "expect:same-layer", respond: "你写的「{input:same}」说油在上。看右杯是否仍分两层。" },
    { when: "expect:moved", respond: "你写的「{input:same}」说界面变。看右杯：密度相同，仍分两层。" },
    { when: "expect:dissolve", respond: "你写的「{input:same}」说会溶。看密度不决定溶不溶。" },
    { when: "misconception:density-equals-dissolve", respond: "你写的「{input:same}」说密度相同就溶。看右杯仍分层。" },
    { when: "unread", respond: "没看清。能写哪一项不变吗？" },
  ],
  next: { question: "如果油的密度变成 1.05、水仍是 1.00，它会沉下去吗？", template: "paired-comparison" },
  fallback: { static: {
    caption: "两杯油水：油密度改到与水相同（思想实验），仍不互溶、仍分两层",
    question: "哪一项不变？",
    art: [
      { op: "line", x: 160, y: 120, u: 160, v: 420 }, { op: "line", x: 160, y: 420, u: 420, v: 420 },
      { op: "line", x: 420, y: 420, u: 420, v: 120 }, { op: "line", x: 160, y: 230, u: 420, v: 230 },
      { op: "line", x: 560, y: 120, u: 560, v: 420 }, { op: "line", x: 560, y: 420, u: 820, v: 420 },
      { op: "line", x: 820, y: 420, u: 820, v: 120 }, { op: "line", x: 560, y: 260, u: 820, v: 260 },
      { op: "text", x: 200, y: 105, text: "0.92 / 1.00" }, { op: "text", x: 600, y: 105, text: "1.00 / 1.00" },
    ],
  } },
  inkRefs: [{ input: "boundary", usage: "overlay" }, { input: "same", usage: "classify" }],
  audit: { factsRef: "vault://chem.mixture.density_layering", limits: "思想实验与示意，非真实实验数据；右杯油密度 1.00 为假想" },
  anim: { eink: "static" },
};

const PAIRED_EN = {
  spec: "dyna.interactive/0",
  template: "paired-comparison",
  subject: "chemistry",
  language: "en",
  goal: "Compare two oil-water cups: draw the boundary first, then write what stays the same",
  elicit: {
    prompt: "Left: oil 0.92, water 1.00; right: imaginary oil 1.00, water 1.00 (still immiscible). Draw boundaries, then name what stays the same.",
    inputs: [
      { id: "boundary", kind: "draw", label: "Two boundaries", minPoints: 12, box: box(60, 90, 880, 300) },
      { id: "same", kind: "text", label: "What stays the same", minChars: 2, maxChars: 60, box: box(60, 420, 880, 90) },
    ],
    minInk: 1,
    hint: "Draw two boundary lines first, then compare their height.",
  },
  expect: {
    branches: [
      { id: "same-layer", label: "Oil still floats on top", match: { local: { keywords: ["oil on top", "still on top", "floats"] } } },
      { id: "moved", label: "The boundary moved", match: { local: { regex: "(?:boundary|position)(?![^.,;]*(?:not|no|never|unchanged|stays?))[^.,;]*(?:moved?|moves?|shift(?:s|ed)?|ris(?:e|es|en)|fall(?:s|en)?|chang(?:e|es|ed))" } } },
      { id: "dissolve", label: "Thinks it dissolves", match: { local: { keywords: ["dissolves", "will dissolve", "solution forms"] } } },
    ],
    misconceptions: [{ id: "density-equals-dissolve", label: "Thinks equal density means it dissolves", match: { local: { regex: "(?:same|equal) density.*(?:will|would|should|must)\\s+(?!not\\b)(?:dissolve|mix)" } } }],
    unread: { respond: "I could not read it. What stays the same?" },
  },
  reveal: {
    gate: "after-ink",
    gateRule: "boundary.minPoints>=12 && same.chars>=2",
    kind: "table",
    params: {
      cols: ["Item", "Left", "Right"],
      rows: [
        ["Oil density", "0.92", "1.00 (imaginary)"],
        ["Water density", "1.00", "1.00"],
        ["Boundary", "oil on top", "still two layers"],
        ["Dissolves", "no", "no (thought experiment)"],
      ],
    },
    maxTextChars: 80,
  },
  branches: [
    { when: "expect:same-layer", respond: "You wrote 「{input:same}」: oil on top. See whether the right cup still has two layers." },
    { when: "expect:moved", respond: "You wrote 「{input:same}」: boundary moved. Same density, still two layers." },
    { when: "expect:dissolve", respond: "You wrote 「{input:same}」: dissolves. Density does not decide that." },
    { when: "misconception:density-equals-dissolve", respond: "You wrote 「{input:same}」: same density dissolves. The right cup still separates." },
    { when: "unread", respond: "I could not read it. What stays the same?" },
  ],
  next: { question: "If the oil density became 1.05 while water stays 1.00, would it sink?", template: "paired-comparison" },
  fallback: { static: {
    caption: "Two oil-water cups: oil density set equal to water (thought experiment); still immiscible, still two layers",
    question: "What stays the same?",
    art: [
      { op: "line", x: 160, y: 120, u: 160, v: 420 }, { op: "line", x: 160, y: 420, u: 420, v: 420 },
      { op: "line", x: 420, y: 420, u: 420, v: 120 }, { op: "line", x: 160, y: 230, u: 420, v: 230 },
      { op: "line", x: 560, y: 120, u: 560, v: 420 }, { op: "line", x: 560, y: 420, u: 820, v: 420 },
      { op: "line", x: 820, y: 420, u: 820, v: 120 }, { op: "line", x: 560, y: 260, u: 820, v: 260 },
      { op: "text", x: 200, y: 105, text: "0.92 / 1.00" }, { op: "text", x: 600, y: 105, text: "1.00 / 1.00" },
    ],
  } },
  inkRefs: [{ input: "boundary", usage: "overlay" }, { input: "same", usage: "classify" }],
  audit: { factsRef: "vault://chem.mixture.density_layering", limits: "Thought experiment and model, not experimental data; right-cup oil density 1.00 is imaginary" },
  anim: { eink: "static" },
};

export const library = [T1_ZH, T1_EN, T3_ZH, T3_EN, T10_ZH, T10_EN, VARY_ZH, VARY_EN, TIMELINE_ZH, TIMELINE_EN, ROLE_ZH, ROLE_EN, DIAGRAM_ZH, DIAGRAM_EN, PAIRED_ZH, PAIRED_EN];

const SUBJECT_ALIAS = { physics: "physics", chemistry: "chemistry", history: "history", generic: "generic", gravity: "physics" };

// 按学科 + 语言取 L1 实例：历史取 T3，物理取 T1，其余（含化学）取 T10；传 template 时按模板取（找不到回默认）。
export function pickActivity(subject, lang = "zh", template) {
  const s = SUBJECT_ALIAS[subject] || "generic";
  const l = lang === "en" ? "en" : "zh";
  if (typeof template === "string" && template) {
    const hit = library.find((a) => a.template === template && a.language === l);
    if (hit) return hit;
  }
  const chosen = s === "history" ? "source-card" : s === "physics" ? "predict-gate-sim" : "error-diagnosis";
  return library.find((a) => a.template === chosen && a.language === l) || null;
}
// 互动卡页的模板清单：按语言列出全部八模板（顺序与 DIS_TEMPLATES 一致）。
export function templatesFor(lang = "zh") {
  const l = lang === "en" ? "en" : "zh";
  return library.filter((a) => a.language === l).sort((a, b) => DIS_ORDER.indexOf(a.template) - DIS_ORDER.indexOf(b.template));
}
const DIS_ORDER = ["predict-gate-sim", "vary-one", "construct-diagram", "source-card", "timeline", "question-role", "paired-comparison", "error-diagnosis"];
// 与合并计划 §7.3 八类模板的对应关系（实现沿用了首批 M4 的模板 id，避免改既有测试与已存数据）。
export const PLAN_TEMPLATE = {
  "predict-gate-sim": "predict_reveal", "vary-one": "vary_one", "construct-diagram": "construct_diagram",
  "source-card": "sort_evidence", "timeline": "timeline", "question-role": "question_role",
  "paired-comparison": "paired_comparison", "error-diagnosis": "counterexample",
};
export const ACTIVITY_META = {
  "predict-gate-sim": pair("T1 预测门控 · 轨道模拟", "T1 Predict-gate orbit"),
  "source-card": pair("T3 史料卡 · 先判断再翻面", "T3 Source card · judge, then flip"),
  "error-diagnosis": pair("T10 错例诊断卡", "T10 Error diagnosis card"),
  "vary-one": pair("变量滑杆 · 先预测再拉滑杆", "Vary one · predict, then slide"),
  "timeline": pair("时间线 · 年份卡找最早证据", "Timeline · earliest challenge"),
  "question-role": pair("角色质询 · 向历史人物提问", "Question a role · ask, then flip"),
  "construct-diagram": pair("画图诊断 · 受力图与理由", "Construct a diagram · force and reason"),
  "paired-comparison": pair("配对比较 · 两杯油水哪项不变", "Paired comparison · what stays the same"),
};
