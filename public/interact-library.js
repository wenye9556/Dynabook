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

export const library = [T1_ZH, T1_EN, T3_ZH, T3_EN, T10_ZH, T10_EN];

const SUBJECT_ALIAS = { physics: "physics", chemistry: "chemistry", history: "history", generic: "generic", gravity: "physics" };

// 按学科 + 语言取 L1 实例：历史取 T3，物理取 T1，其余（含化学）取 T10。
export function pickActivity(subject, lang = "zh") {
  const s = SUBJECT_ALIAS[subject] || "generic";
  const l = lang === "en" ? "en" : "zh";
  const template = s === "history" ? "source-card" : s === "physics" ? "predict-gate-sim" : "error-diagnosis";
  return library.find((a) => a.template === template && a.language === l) || null;
}
export const ACTIVITY_META = {
  "predict-gate-sim": pair("T1 预测门控 · 轨道模拟", "T1 Predict-gate orbit"),
  "source-card": pair("T3 史料卡 · 先判断再翻面", "T3 Source card · judge, then flip"),
  "error-diagnosis": pair("T10 错例诊断卡", "T10 Error diagnosis card"),
};
