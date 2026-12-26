// 帮助页：按需渲染 10 段演示视频（preload="none"），并做简单双语切换。
const $ = (id) => document.getElementById(id);

const VIDEOS = [
  { file: "01-Gravity.mp4", tag: "01", zh: "万有引力 · 复习课", en: "Gravity · review lesson", zhD: "从直觉猜想出发，边讲边画，比较质量与间距。", enD: "Start from a guess and compare mass and distance." },
  { file: "02-Chemistry.mp4", tag: "02", zh: "化学 · 溶解", en: "Chemistry · solubility", zhD: "盐与油分别进入水中，搅拌、静置后再比较。", enD: "Salt and oil in water: stir, settle, then compare." },
  { file: "03-History.mp4", tag: "03", zh: "历史 · 凯撒之后", en: "History · after Caesar", zhD: "从前 44 年讲到前 27 年，追踪权力去了哪里。", enD: "From 44 BCE to 27 BCE: where did power go?" },
  { file: "04-Sketch-Gravity.mp4", tag: "04", zh: "手绘实验 · 万有引力", en: "Sketch lab · gravity", zhD: "拖星体、改质量、看引力大小变化。", enD: "Drag stars, change mass, watch the force change." },
  { file: "05-Gravity-Discovery.mp4", tag: "05", zh: "动手探索 · 万有引力", en: "Discovery · gravity", zhD: "从山顶画一笔，试出圆轨道与逃逸。", enD: "Draw from a mountain top; find orbits and escape." },
  { file: "06-Chemistry-Discovery.mp4", tag: "06", zh: "动手探索 · 盐与油", en: "Discovery · salt & oil", zhD: "把盐和油拖进水杯，搅拌、放大看离子。", enD: "Drag salt and oil into water, stir, zoom to ions." },
  { file: "07-History-Discovery.mp4", tag: "07", zh: "动手探索 · 凯撒之后", en: "Discovery · after Caesar", zhD: "圈出人物、拖动年代轴，追查实权变化。", enD: "Circle figures, drag the timeline, trace power." },
  { file: "08-Agent-Binary.mp4", tag: "08", zh: "AI 现场生成 · 四盏灯与二进制", en: "AI-generated · four lamps & binary", zhD: "约 60 秒：现场生成交互场景并试运行。", enD: "~60s: an interaction is generated and test-run live." },
  { file: "09-Agent-Weaving.mp4", tag: "09", zh: "AI 现场生成 · 织布与交错", en: "AI-generated · weaving", zhD: "约 60 秒：追问后生成新一页并保留笔迹。", enD: "~60s: a follow-up page keeps your ink." },
  { file: "10-Agent-Wrench.mp4", tag: "10", zh: "AI 现场生成 · 扳手与转矩", en: "AI-generated · wrench & torque", zhD: "约 60 秒：拖动、手写并整理发现。", enD: "~60s: drag, handwrite and collect findings." },
];

const STR = {
  zh: {
    // 标题与导航的可访问名也在这张表里：切换语言时跟着换（lang-09 / walk-19）
    title: "使用帮助 · Dynabook", navAria: "页面导航",
    navStart: "开始使用", navVideos: "演示视频", navDevices: "三端与墨水屏", navInstall: "装到桌面", navMap: "学习地图", navFaq: "常见问题",
    lang: "English",
    eyebrow: "Dynabook · 使用帮助", h1: "会思考、会画画的 AI 学习笔记本",
    lede: "你在纸上写画，笔记本老师在同一张纸上边讲边画。下面按“怎么开始 → 看演示 → 装到桌面 / 换设备 → 看学习记录 → 常见问题”整理。",
    s1t: "打开", s1d: "在电脑上双击「启动Dynabook.bat」，浏览器会自动打开书架。",
    s2t: "先看演示，或填 Key", s2d: "第一次打开会有三步引导。没有 Key 也能一键进入演示：笔记本老师会按固定的剧本边讲边画，学习地图里有示例记录。想让它真的回应你，再到「设置」选择服务商、填 Key（只保存在这台电脑上，不会进备份）。",
    s3t: "开始学习", s3d: "新建一本笔记本写下你想学什么；或者打开三门互动课，直接在画面上动手做实验（不需要 Key）。新建时也可以让 AI 同桌现场设计一个能动手探索的场景（需要先填好 Key）。",
    s4t: "留下证据", s4d: "引导课的作答、复习自评和你写下的解释都会留成一条条证据。在学习地图里，每个“已掌握”都能点回当时的原证据。",
    replayOnboard: "重看首次引导（这是什么 · 演示 · 填 Key）",
    videosTitle: "演示视频", videosSub: "点开才加载，不点不占流量。",
    devicesTitle: "三端与墨水屏",
    // 用过一次笔之后手掌 / 单指误触被忽略（不会画出线），双指捏合缩放仍可用（审计 front1-06，课堂页第二批）；放大后可用左下角的＋ / − 微调
    devTablet: "平板（竖屏优先）", devTabletD: "纸面满屏，工具栏收成侧边悬浮条；学习路径与对话改成可呼出的抽屉。没用过笔的时候，可以双指缩放和拖动；用过一次笔之后，手掌碰到屏幕不会画出线，用双指捏合仍然可以缩放；放大后用纸面左下角的「＋ / −」按钮微调大小。",
    devPhone: "手机", devPhoneD: "单栏纵向：工具栏固定在底部，对话是上滑面板；学习地图变成一节节卡片，教师 / 家长端先看摘要。「漫游模式」最适合手机——随手写画，它接一笔。",
    devPc: "电脑", devPcD: "左边纸面、右边侧栏。快捷键：P 笔 / E 橡皮 / L 圈问 / 空格 问笔记本 / Ctrl+Z 撤销。",
    // 墨水屏：纸面底色其实不变（不再写「纸张纯白」）；开关记在这台设备上，说清怎么退出（walk-14 / walk-15）
    devLan: "局域网（电纸本、平板）", devLanD: "在电脑上用「npm run lan」启动，同一 Wi-Fi 下的设备打开窗口里列出的地址，输入 6 位口令即可。墨水屏设备在「设置」里勾选「墨水屏模式」：笔迹加粗、变成纯黑，界面不再做过渡动画（纸面底色不变）。这个选择会记在这台设备上，换页也保持；想退出，回到「设置」取消勾选，或点地图页上的「墨水屏」按钮。",
    installTitle: "装到桌面 / 手机主屏幕",
    installSub: "Dynabook 可以像普通应用一样从桌面或主屏幕打开，窗口里没有地址栏。它仍然要连着这台电脑上的 Dynabook：打开之前先双击「启动Dynabook.bat」；它没启动时打开，会看到一行提示。",
    insPc: "电脑（Edge / Chrome）", insPcD: "用 Edge 或 Chrome 打开书架，点地址栏右侧的安装图标，或浏览器右上角「…」菜单里的安装应用项。左侧导航底部的「安装到桌面」按钮也是同一个入口。",
    insAndroid: "Android 手机 / 平板", insAndroidD: "用 Chrome 打开电脑给出的地址，点右上角「⋮」菜单 →「安装应用」（旧版 Chrome 叫「添加到主屏幕」）。通过局域网地址打开时可能只有「添加到主屏幕」，图标同样会出现在主屏幕上。",
    insIos: "iPhone / iPad", insIosD: "只能用 Safari：先在电脑上启动局域网模式，让 iPhone 与电脑连同一个 Wi-Fi，用 Safari 打开电脑窗口里列出的地址并输入 6 位口令，然后点底部「分享」→「添加到主屏幕」→「添加」。",
    mapTitle: "学习地图与教师 / 家长端",
    // 计分规则以 lib/mastery.mjs 为准：待确认建议要确认才计分；自评 / 解释分量轻，单靠它们到不了「基本掌握」；
    // 误解要在不同的日子里纠正两次才解除（两次至少相隔约 20 小时），老师也可以在学生用的那台电脑上的教师端点「确认已纠正」
    //（接口 24299e0、按钮 61e03c3；tmp/polish/DECISIONS.md 第 2 节）
    mapStudent: "学生：学习地图", mapStudentD: "每个知识点都能点开看证据、掌握状态与复习建议；「学习轨迹」按日期列出学过什么，并画出掌握度的变化。计分规则：引导课结尾的最终解释会先记成「待确认建议」，你确认之后才计分；复习里的自评和你写的解释会直接记下，但分量较轻，单靠它们到不了「基本掌握」；同一处误解，要在不同的日子里纠正过两次（两次至少相隔约 20 小时）才会解除，老师也可以在学生用的这台电脑上打开教师端，点「确认已纠正」。",
    mapTeacher: "教师 / 家长", mapTeacherD: "导入学生的学习包看分析、布置复习任务、审核学生提议收录的笔记，并导出任务包与可打印的报告。家长视图是只读摘要。",
    mapReport: "可打印报告", mapReportD: "学习报告页按 A4 排版，可以直接打印或存成 PDF，内容与导出的学习包一致。",
    mapBackup: "数据备份", mapBackupD: "「设置」里的“备份数据 / 恢复数据”会导出笔记本、证据、笔记、任务、掌握度趋势与档案；备份文件里没有 Key，也没有任何配置。",
    faqTitle: "常见问题与已知限制",
    // 没填 Key：HS-7 之后自动改放演示回放，不是「不回应」（front1-15）
    q1: "为什么它不回应？", a1: "先看顶部有没有黄色提示。没填 Key 时，笔记本老师不读你写的内容，会自动改放一段预置的演示回放；想让它真的回应你，到「设置」选服务商、填 Key。在别的设备上通过局域网使用时，要先输入口令。",
    // 隐私说明（lang-12 / walk-20）：发了什么、发给谁、什么时候不发、存在哪。以代码为准：routes/ai.mjs 的 aiTurn / reflect / roamTurn、
    // lib/ai-client.mjs 的 buildTurnContext（档案、年龄 / 年级、讲解偏好、笔记本目的与最近交流）、lib/backup.mjs（导出不含 Key）。
    q2: "我写的东西会被发到网上吗？", a2: "笔记本和学习记录都存在这台电脑上，不会同步到云端。只有你请 AI 同桌帮忙时才会发送，接收方是「设置」里选定的模型服务商。每次回应会发送：这一页的截图；「关于我」里的学习者档案（你自己写的介绍，以及填了的年龄 / 年级和讲解偏好）；你在学习地图上的状态概要（还在的误解、比较薄弱的知识点和待办任务，只发名称）；这本笔记本想学什么、学到了哪一步；最近几轮交流。合上笔记本让它更新档案时，会发送档案和这本笔记本里的全部交流；在地图上点「帮我看看这周卡在哪」时，会发送档案和最近的学习记录。Key 只存在这台电脑上，只发给所填的服务商，不会进备份文件。发出去的内容由服务商按它自己的规定处理。",
    q7: "哪些时候完全不会发送？", a7: "没填 Key 的时候，笔记本老师只放演示回放；没填 Key、也没开「快速图文」的时候，漫游全在本机接画——这些都不发送任何内容。三门互动课完全在本机运行。引导课也在本机运行，课里的追问在没配「快速」通道时用本地资料回答。",
    q8: "漫游、「快速图文」和自由实验室呢？", a8: "漫游里你写的字先由这台电脑认出来。只要填了 Key 或开着「快速图文」，认出的字和最近几句交流就会发给服务商；需要它看图时、以及开着「快速图文」时，还会带上这一页的截图和笔迹放大图。「快速图文」、课里的追问和自由实验室走另一条「快速」通道，是这台电脑的主人另外配好的（一般就是「设置」里的「自定义接口」）；没配就不发送，自由实验室也用不了。这几样各发什么：课里的追问发你问的问题、这节课的资料、你在课里每一步的作答记录和最近几句对话，不发截图；自由实验室发当前场景的内容和截图，以及你提的问题。",
    // 放大与缩放（审计 front1-05 / front1-06，课堂页第二批）：用过笔之后双指仍可缩放；快速点两下只有用鼠标才重置缩放
    q3: "手机或墨水屏上觉得字小、线细？", a3: "纸面可以用双指放大，用过笔之后也照样可以；放大后用纸面左下角的「＋ / −」按钮微调。快速点两下纸面，只有用鼠标时才会重置缩放，用手写笔或手指点两下不会。墨水屏设备在「设置」里勾选「墨水屏模式」，笔迹和线条会更粗更黑。",
    // 「教学示意」这个诚实标注保留；措辞与历史课来源行同一口径（2c44cb5：图里的话是想象着写的），不用「台词」「拟写」这类制作术语
    q4: "历史课的图是史料吗？", a4: "不是。那是为教学画的手绘示意图（图里的话是想象着写的），用来帮你理解；课里出现的年份和事件都核对过史书，节点里附了来源。",
    q5: "数据存在哪里？换电脑怎么办？", a5: "笔记本、学习记录和「关于我」里的档案都保存在这台电脑上，不会同步到任何云端。换电脑前到「设置」里“备份数据”，在新电脑上“恢复数据”即可；备份文件里不含 Key。",
    q6: "在别的设备上打不开？", a6: "默认只接受本机访问。要在平板或手机上用，请在电脑上用局域网模式启动（「npm run lan」），设备连同一个 Wi-Fi 并输入窗口里的 6 位口令；打不开时检查防火墙是否放行。",
    // 页脚第一行如实说「存在哪」：原先写「所有数据都留在这台电脑上」，与事实不符——请 AI 同桌帮忙时会把这一页的截图、档案等发给服务商
    // （见上面「我写的东西会被发到网上吗？」）。按 DECISIONS（tmp/polish/DECISIONS.md 第 4 节）改实，并紧跟一行发送说明，不让它被读成「从不发送」
    foot1: "Dynabook · 笔记本和学习记录都存在这台电脑上",
    foot2: "请 AI 同桌帮忙时，这一页的截图、「关于我」里的档案和最近几轮交流会发给你选定的模型服务商。",
    playHint: "点击播放",
  },
  en: {
    title: "Dynabook · Help", navAria: "Page sections",
    navStart: "Getting started", navVideos: "Videos", navDevices: "Devices & e-ink", navInstall: "Install", navMap: "Learning map", navFaq: "FAQ",
    lang: "中文",
    eyebrow: "Dynabook · Help", h1: "A thinking, drawing study notebook",
    lede: "You write on the page; the notebook teacher talks and draws on the same page. This page walks from getting started to the demo, installing, devices, the learning map and FAQ.",
    s1t: "Launch", s1d: "Double-click “启动Dynabook.bat” on the computer. The shelf opens by itself.",
    s2t: "Try the demo, or add a key", s2d: "A three-step intro appears the first time. Without a key you can enter the demo with one tap: the notebook teacher talks and draws from a fixed script, and the learning map has sample records. To get real replies, open Settings, choose a provider and paste a key (kept on this computer only; never included in backups).",
    s3t: "Start learning", s3d: "Start a notebook and write what you want to learn; or open one of the three interactive lessons and experiment right on the picture (no key needed). When creating a notebook you can also let the AI deskmate design a hands-on scene (add a key first).",
    s4t: "Leave evidence", s4d: "Guided answers, self-reviews and your written explanations are kept as evidence. On the learning map, every “mastered” links back to the evidence behind it.",
    replayOnboard: "Replay the intro (what it is · demo · adding a key)",
    videosTitle: "Demo videos", videosSub: "Each video loads only when you press play.",
    devicesTitle: "Tablet, phone & e-ink",
    devTablet: "Tablet (portrait first)", devTabletD: "The paper fills the screen, tools become a floating side rail, and the learning path and chat turn into a drawer. Before a pen has been used, pinch to zoom and drag; after the pen has touched the screen once, a palm resting on the screen leaves no marks and you can still pinch with two fingers to zoom; once zoomed in, use the “＋ / −” buttons in the bottom-left corner of the page to fine-tune.",
    devPhone: "Phone", devPhoneD: "One column: the toolbar docks at the bottom and chat slides up; the learning map becomes cards, and the teacher/parent view leads with a summary. “Roam” suits a phone best — sketch freely and it continues your line.",
    devPc: "Desktop", devPcD: "Paper on the left, panel on the right. Shortcuts: P pen / E eraser / L lasso / Space ask / Ctrl+Z undo.",
    devLan: "LAN (e-ink readers, tablets)", devLanD: "Start the computer with “npm run lan”; devices on the same Wi-Fi open the address shown in its window and enter the 6-digit passcode. On e-ink devices tick “E-ink mode” in Settings: learner ink turns thicker and pure black, and interface transitions stop (the paper keeps its own tint). The choice is remembered on this device and carries across pages; to leave it, untick the box in Settings or tap the “E-ink” button on the Map page.",
    installTitle: "Add to desktop or Home Screen",
    installSub: "Dynabook opens like a regular app, in its own window without an address bar. It still needs Dynabook running on this computer: double-click “启动Dynabook.bat” before opening it. If it is not running, the app says so on a single line.",
    insPc: "Computer (Edge / Chrome)", insPcD: "Open the shelf in Edge or Chrome and click the install icon at the right end of the address bar, or pick the install option in the browser's ⋯ menu. The “Install app” button at the bottom of the left navigation does the same thing.",
    insAndroid: "Android phone / tablet", insAndroidD: "Open the address shown on your computer in Chrome, tap the ⋮ menu → “Install app” (older Chrome calls it “Add to Home screen”). On a LAN address only “Add to Home screen” may be offered; the icon still lands on your Home screen.",
    insIos: "iPhone / iPad", insIosD: "Safari only: start LAN mode on the computer, join the same Wi-Fi, open the address shown in the computer's window, enter the 6-digit passcode, then tap Share → “Add to Home Screen” → “Add”.",
    mapTitle: "Learning map & teacher/parent view",
    mapStudent: "Student: learning map", mapStudentD: "Open any topic to see its evidence, mastery state and review suggestions. The timeline lists what you studied each day and plots how mastery changed. How it counts: the final explanation at the end of a guided lesson is first recorded as a “pending suggestion” and counts only after you confirm it; self-ratings and explanations you write in a review are recorded straight away but carry less weight, and on their own cannot reach “Basically secure”; a misconception is cleared once you have corrected it on two different days (at least about 20 hours apart), or when a teacher opens the teacher page on the computer the student uses and taps “Confirm it’s fixed”.",
    mapTeacher: "Teacher / parent", mapTeacherD: "Import a student's learning pack to analyse, assign reviews, approve notes the student proposed to publish, and export task packs and a printable report. The parent view is read-only.",
    mapReport: "Printable report", mapReportD: "The report page is laid out for A4; print it or save it as a PDF. It matches the exported learning pack.",
    mapBackup: "Backup & restore", mapBackupD: "Backup / restore in Settings export notebooks, evidence, notes, assignments, the mastery trend and the profile — never keys or any settings.",
    faqTitle: "FAQ & known limits",
    q1: "Why doesn't it answer?", a1: "Look for the yellow notice at the top. Without a key the notebook teacher does not read what you write and plays a preset demo replay instead; for real replies, choose a provider and add a key in Settings. On another device over the LAN, enter the passcode first.",
    q2: "Is my work sent to the internet?", a2: "Notebooks and learning records are stored on this computer and never sync to a cloud. Something is sent only when you ask the AI deskmate for help, and it goes to the model provider chosen in Settings. Each reply sends: a picture of this page; the learner profile in “About me” (what you wrote about yourself, plus your age/grade and teaching preferences if you filled them in); a summary of your learning map (misconceptions you still hold, weaker topics and open tasks — names only); what this notebook is meant to teach and how far it has got; and the last few turns. When you close a notebook and it updates the profile, the profile and the whole conversation of that notebook are sent; when you tap “What's been tripping me up this week?” on the map, the profile and recent learning records are sent. Your key is stored on this computer only, goes only to the provider you entered, and never enters a backup file. What happens to sent content is decided by the provider's own rules.",
    q7: "When is nothing sent at all?", a7: "When no key has been added, the notebook teacher only plays a demo replay; with no key and Quick vision off, Free roam continues your line entirely on this device — none of this sends anything. The three interactive lessons run entirely on this device. Guided lessons run on this device too; follow-up questions inside a lesson are answered from local material unless a “quick” channel has been set up.",
    q8: "What about Free roam, Quick vision and the open studio?", a8: "In Free roam, your handwriting is recognised on this computer first. Once a key has been added, or whenever “Quick vision” is on, the recognised words and your last few exchanges are sent to the provider; when it needs to see the page, and whenever “Quick vision” is on, a picture of the page and a close-up of your ink go too. “Quick vision”, follow-up questions in lessons and the open studio use a separate “quick” channel set up by this computer's owner (usually the “Custom endpoint” in Settings); if it is not set up, nothing is sent and the open studio is unavailable. Here is what each of them sends: a follow-up question in a lesson sends your question, the lesson's material, your answers at each step of the lesson and the last few lines of the conversation, with no picture; the open studio sends what is currently on the scene, a picture of it and your question.",
    q3: "Text too small, lines too thin on a phone or e-ink device?", a3: "Pinch to zoom the page — this still works after a pen has been used; to fine-tune, use the “＋ / −” buttons in the bottom-left corner of the page. Double-tapping the page resets the zoom only with a mouse; a quick double tap with a pen or your finger does not. On e-ink devices tick “E-ink mode” in Settings for thicker, blacker strokes.",
    q4: "Are the history pictures primary sources?", a4: "No. They are hand-drawn teaching illustrations (the words in them are imagined) to help you understand; the years and events in the lessons were checked against the sources, which are listed in each topic.",
    q5: "Where is my data? Moving computers?", a5: "Notebooks, learning records and your “About me” profile are stored on this computer and never sync to a cloud. Use Backup in Settings before you move and Restore on the new machine; backup files never contain your key.",
    q6: "Cannot open it from another device?", a6: "By default only this computer can open it. For a tablet or phone, start the computer in LAN mode (“npm run lan”), join the same Wi-Fi and enter the 6-digit passcode shown in its window; if it still fails, check the firewall.",
    foot1: "Dynabook · notebooks and learning records are stored on this computer",
    foot2: "When you ask the AI deskmate for help, a picture of this page, your “About me” profile and the last few turns are sent to the model provider you have chosen.",
    playHint: "Click to play",
  },
};

let lang = "zh", langChosen = false;   // langChosen：这台设备上明确选过语言（地址参数或本地存储）
try {
  // 与地图、书架同一套优先级：网址 ?lang > 本设备选过的语言（本地存储）> 服务端配置
  const fromUrl = new URLSearchParams(location.search).get("lang");
  const stored = localStorage.getItem("dyna.lang");
  const chosen = fromUrl === "en" || fromUrl === "zh" ? fromUrl : stored === "en" || stored === "zh" ? stored : null;
  if (chosen) { lang = chosen; langChosen = true; }
} catch {}

function applyLang() {
  const S = STR[lang];
  document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
  document.title = S.title;   // 标签页标题跟着界面语言走（原先只有 help.html 里写死的中文）
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (S[key] !== undefined) el.textContent = S[key];
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => {   // 可访问名（导航的 aria-label）同样跟着走
    const key = el.dataset.i18nAria;
    if (S[key] !== undefined) el.setAttribute("aria-label", S[key]);
  });
  $("btnLang").textContent = S.lang;
  renderVideos();
}

function renderVideos() {
  const S = STR[lang];
  const grid = $("videoGrid");
  grid.replaceChildren();
  for (const v of VIDEOS) {
    const card = document.createElement("article");
    card.className = "video-card";
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "none";
    video.playsInline = true;
    video.poster = "help-poster.svg";
    video.setAttribute("aria-label", v[lang] || v.zh);
    const src = document.createElement("source");
    src.src = "videos/" + v.file;
    src.type = "video/mp4";
    video.append(src);
    const body = document.createElement("div");
    body.className = "vc-body";
    const tag = document.createElement("span");
    tag.className = "vc-tag";
    tag.textContent = "NO. " + v.tag;
    const h = document.createElement("h3");
    h.textContent = v[lang] || v.zh;
    const p = document.createElement("p");
    p.textContent = v[lang + "D"] || v.zhD;
    body.append(tag, h, p);
    card.append(video, body);
    grid.append(card);
  }
}

$("btnLang").addEventListener("click", () => {
  lang = lang === "zh" ? "en" : "zh";
  try { localStorage.setItem("dyna.lang", lang); } catch {}
  // 网址里若带着 ?lang=…，摘掉它，否则刷新后又变回去（其余参数与锚点保留）——与地图页切换语言的做法一致
  try {
    const u = new URL(location.href);
    if (u.searchParams.has("lang")) { u.searchParams.delete("lang"); history.replaceState(null, "", u.pathname + u.search + u.hash); }
  } catch {}
  applyLang();
});

// 墨水屏参数：?eink=1 开启、?eink=0 退出（网址带了参数就记到本设备，换页也保持）；都不带时读本设备记下的开关
try {
  const param = new URLSearchParams(location.search).get("eink");
  const on = param === "1" ? true : param === "0" ? false : localStorage.getItem("dyna.eink") === "1";
  if (param === "1" || param === "0") localStorage.setItem("dyna.eink", on ? "1" : "0");
  document.body.classList.toggle("eink", on);
} catch {}

// 首屏语言：help.html 头部的脚本在正文画出来之前挂了 data-lang-pending 记号（先不画中文底稿），语言一定下来就摘掉它
const reveal = () => { try { document.documentElement.removeAttribute("data-lang-pending"); } catch {} };

applyLang();
reveal();   // 网址 / 本设备已经明确了语言：正文此刻就是这门语言，立即显示
// 没在这台设备上明确选过语言时，跟着「设置」里的界面语言走（与书架、地图一致；原先这里只认本地存储和地址参数）；
// 成功、失败都放出正文——最坏情况是先按中文底稿显示，不会一直空着
if (!langChosen) fetch("/api/config", { cache: "no-store" }).then((r) => r.json()).then((c) => { if (c && c.lang === "en") { lang = "en"; applyLang(); } }).catch(() => {}).finally(reveal);
