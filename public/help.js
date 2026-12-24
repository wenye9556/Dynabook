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
    devTablet: "平板（竖屏优先）", devTabletD: "纸面满屏，工具栏收成侧边悬浮条；学习路径与对话改成可呼出的抽屉。双指可以缩放和拖动；用笔落过笔之后，手掌碰到屏幕不会画出线。",
    devPhone: "手机", devPhoneD: "单栏纵向：工具栏固定在底部，对话是上滑面板；学习地图变成一节节卡片，教师 / 家长端先看摘要。「漫游模式」最适合手机——随手写画，它接一笔。",
    devPc: "电脑", devPcD: "左边纸面、右边侧栏。快捷键：P 笔 / E 橡皮 / L 圈问 / 空格 问笔记本 / Ctrl+Z 撤销。",
    devLan: "局域网（电纸本、平板）", devLanD: "在电脑上用「npm run lan」启动，同一 Wi-Fi 下的设备打开窗口里列出的地址，输入 6 位口令即可。墨水屏设备在「设置」里勾选「墨水屏模式」：笔迹加粗纯黑、动画变少、纸张纯白。",
    installTitle: "装到桌面 / 手机主屏幕",
    installSub: "Dynabook 可以像普通应用一样从桌面或主屏幕打开，窗口里没有地址栏。它仍然要连着这台电脑上的 Dynabook：打开之前先双击「启动Dynabook.bat」；它没启动时打开，会看到一行提示。",
    insPc: "电脑（Edge / Chrome）", insPcD: "用 Edge 或 Chrome 打开书架，点地址栏右侧的安装图标，或浏览器右上角「…」菜单里的安装应用项。左侧导航底部的「安装到桌面」按钮也是同一个入口。",
    insAndroid: "Android 手机 / 平板", insAndroidD: "用 Chrome 打开电脑给出的地址，点右上角「⋮」菜单 →「安装应用」（旧版 Chrome 叫「添加到主屏幕」）。通过局域网地址打开时可能只有「添加到主屏幕」，图标同样会出现在主屏幕上。",
    insIos: "iPhone / iPad", insIosD: "只能用 Safari：先在电脑上启动局域网模式，让 iPhone 与电脑连同一个 Wi-Fi，用 Safari 打开电脑窗口里列出的地址并输入 6 位口令，然后点底部「分享」→「添加到主屏幕」→「添加」。",
    mapTitle: "学习地图与教师 / 家长端",
    mapStudent: "学生：学习地图", mapStudentD: "每个知识点都能点开看证据、掌握状态与复习建议；「学习轨迹」按日期列出学过什么，并画出掌握度的变化。你自己写的解释先算“待确认”，你点头确认后才计入掌握。",
    mapTeacher: "教师 / 家长", mapTeacherD: "导入学生的学习包看分析、布置复习任务、审核学生提议收录的笔记，并导出任务包与可打印的报告。家长视图是只读摘要。",
    mapReport: "可打印报告", mapReportD: "学习报告页按 A4 排版，可以直接打印或存成 PDF，内容与导出的学习包一致。",
    mapBackup: "数据备份", mapBackupD: "「设置」里的“备份数据 / 恢复数据”会导出笔记本、证据、笔记、任务、掌握度趋势与档案；备份文件里没有 Key，也没有任何配置。",
    faqTitle: "常见问题与已知限制",
    q1: "为什么它不回应？", a1: "先看顶部有没有黄色提示：没有 Key 时笔记本老师不会回应，可以先看演示或到「设置」填 Key。在别的设备上通过局域网使用时，要先输入口令。",
    q2: "我写的东西会被发到网上吗？", a2: "只有请 AI 同桌回应时才会发送：当前页的截图、你刚写的那块笔迹的放大图、识别出的候选字和最近几轮对话。互动课与漫游的本地接画都在本机计算。学习记录只保存在这台电脑上。",
    q3: "手机或墨水屏上觉得字小、线细？", a3: "纸面可以双指放大。墨水屏设备在「设置」里勾选「墨水屏模式」，笔迹和线条会更粗更黑。",
    q4: "历史课的图是史料吗？", a4: "不是。那是为教学画的手绘示意图（图里的台词是拟写的），用来帮你理解；课里出现的年份和事件都核对过史书，节点里附了来源。",
    q5: "数据存在哪里？换电脑怎么办？", a5: "全部保存在这台电脑上，不会同步到任何云端。换电脑前到「设置」里“备份数据”，在新电脑上“恢复数据”即可。",
    q6: "在别的设备上打不开？", a6: "默认只接受本机访问。要在平板或手机上用，请在电脑上用局域网模式启动（「npm run lan」），设备连同一个 Wi-Fi 并输入窗口里的 6 位口令；打不开时检查防火墙是否放行。",
    foot1: "Dynabook · 所有数据都留在这台电脑上",
    playHint: "点击播放",
  },
  en: {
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
    devTablet: "Tablet (portrait first)", devTabletD: "The paper fills the screen, tools become a floating side rail, and the learning path and chat turn into a drawer. Pinch to zoom and drag; once the pen has touched the screen, palm touches are ignored.",
    devPhone: "Phone", devPhoneD: "One column: the toolbar docks at the bottom and chat slides up; the learning map becomes cards, and the teacher/parent view leads with a summary. “Roam” suits a phone best — sketch freely and it continues your line.",
    devPc: "Desktop", devPcD: "Paper on the left, panel on the right. Shortcuts: P pen / E eraser / L lasso / Space ask / Ctrl+Z undo.",
    devLan: "LAN (e-ink readers, tablets)", devLanD: "Start the computer with “npm run lan”; devices on the same Wi-Fi open the address shown in its window and enter the 6-digit passcode. On e-ink devices tick “E-ink mode” in Settings: thicker black ink, fewer animations, white paper.",
    installTitle: "Add to desktop or Home Screen",
    installSub: "Dynabook opens like a regular app, in its own window without an address bar. It still needs Dynabook running on this computer: double-click “启动Dynabook.bat” before opening it. If it is not running, the app says so on a single line.",
    insPc: "Computer (Edge / Chrome)", insPcD: "Open the shelf in Edge or Chrome and click the install icon at the right end of the address bar, or pick the install option in the browser's ⋯ menu. The “Install app” button at the bottom of the left navigation does the same thing.",
    insAndroid: "Android phone / tablet", insAndroidD: "Open the address shown on your computer in Chrome, tap the ⋮ menu → “Install app” (older Chrome calls it “Add to Home screen”). On a LAN address only “Add to Home screen” may be offered; the icon still lands on your Home screen.",
    insIos: "iPhone / iPad", insIosD: "Safari only: start LAN mode on the computer, join the same Wi-Fi, open the address shown in the computer's window, enter the 6-digit passcode, then tap Share → “Add to Home Screen” → “Add”.",
    mapTitle: "Learning map & teacher/parent view",
    mapStudent: "Student: learning map", mapStudentD: "Open any topic to see its evidence, mastery state and review suggestions. The timeline lists what you studied each day and plots how mastery changed. Your own explanations stay “pending” until you confirm them.",
    mapTeacher: "Teacher / parent", mapTeacherD: "Import a student's learning pack to analyse, assign reviews, approve notes the student proposed to publish, and export task packs and a printable report. The parent view is read-only.",
    mapReport: "Printable report", mapReportD: "The report page is laid out for A4; print it or save it as a PDF. It matches the exported learning pack.",
    mapBackup: "Backup & restore", mapBackupD: "Backup / restore in Settings export notebooks, evidence, notes, assignments, the mastery trend and the profile — never keys or any settings.",
    faqTitle: "FAQ & known limits",
    q1: "Why doesn't it answer?", a1: "Look for the yellow notice at the top: without a key the notebook teacher stays quiet — try the demo or add a key in Settings. On another device over the LAN, enter the passcode first.",
    q2: "Is my work sent to the internet?", a2: "Only when you ask the AI deskmate to respond: a picture of the current page, a close-up of the ink you just wrote, recognised character candidates and the last few turns. Interactive lessons and local sketching run on your device. Learning records stay on this computer.",
    q3: "Text too small, lines too thin on a phone or e-ink device?", a3: "Pinch to zoom the page. On e-ink devices tick “E-ink mode” in Settings for thicker, blacker strokes.",
    q4: "Are the history pictures primary sources?", a4: "No. They are hand-drawn teaching illustrations (the speech in them is imagined) to help you understand; the years and events in the lessons were checked against the sources, which are listed in each topic.",
    q5: "Where is my data? Moving computers?", a5: "Everything stays on this computer; nothing syncs to a cloud. Use Backup before you move and Restore on the new machine.",
    q6: "Cannot open it from another device?", a6: "By default only this computer can open it. For a tablet or phone, start the computer in LAN mode (“npm run lan”), join the same Wi-Fi and enter the 6-digit passcode shown in its window; if it still fails, check the firewall.",
    foot1: "Dynabook · all data stays on this computer",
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
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (S[key] !== undefined) el.textContent = S[key];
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

// 墨水屏参数：?eink=1 或本地设置
try {
  const on = new URLSearchParams(location.search).get("eink") === "1" || localStorage.getItem("dyna.eink") === "1";
  document.body.classList.toggle("eink", on);
} catch {}

applyLang();
// 没在这台设备上明确选过语言时，跟着「设置」里的界面语言走（与书架、地图一致；原先这里只认本地存储和地址参数）
if (!langChosen) fetch("/api/config", { cache: "no-store" }).then((r) => r.json()).then((c) => { if (c && c.lang === "en") { lang = "en"; applyLang(); } }).catch(() => {});
