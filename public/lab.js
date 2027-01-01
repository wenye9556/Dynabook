import {mountCannon} from "./cannon.js";
import {setShell} from "./shell.js";
import {readPreferredLang, rememberLang} from "./i18n.js";
export const $ = id=>document.getElementById(id);
// 本页的界面语言，与全站同一套优先级（public/i18n.js）：网址 ?lang > 本设备选过的语言（dyna.lang）。
// 再往下是本页自己的两档，都在服务端配置之前：早年只在本页记过的选择（旧键 lab.lang——不再写，只当旧选择，
// 排在网址与本设备之后，免得盖过更新的选择），以及服务端配置说英文后记在本标签页里的值（见文件末尾）。纯函数，便于测试。
export function readLabLang(search, storage, session) {
  const site = readPreferredLang(search, storage);
  if (site) return { lang: site, fromUrl: typeof search === "string" && new URLSearchParams(search).get("lang") === site };
  const pick = v => v === "en" || v === "zh" ? v : null;
  let v = null;
  try { v = pick(storage?.getItem?.("lab.lang")); } catch {}
  if (!v) try { v = pick(session?.getItem?.("lab.cfgLang")); } catch {}
  return v ? { lang: v, fromUrl: false } : null;
}
const picked = readLabLang(location.search, localStorage, sessionStorage);
const en = picked?.lang === "en";
// 网址里带着 ?lang 进来（分享链接、照卡片输入的地址）：记到本设备，之后点导航去的页面才跟得上（walk-03）
if (picked?.fromUrl) rememberLang(en ? "en" : "zh");
export const say=(zh,eng)=>en?eng:zh;
export const eink=localStorage.getItem("dyna.eink")==="1" || location.search.includes("eink=1");
document.body.classList.toggle("eink",eink);
document.documentElement.classList.toggle("eink",eink);   // 页面短于视口时（如选课页），<html> 的底色也会露出来，墨水屏下要一并转白
document.documentElement.lang=en?"en":"zh-CN";
$("lang").textContent=say("English","中文");
// 切换语言：写全站共用的本设备键、摘掉网址里的 ?lang、刷新（与书架 / 地图 / 帮助同一做法）
$("lang").onclick=()=>{rememberLang(en?"zh":"en");location.reload()};
// 课名与书架上的课程行逐字一致（i18n.js 的 labGravity / labChem / labRome）
const lessons=[
 ["gravity",say("牛顿大炮","Newton’s cannon"),say("炮弹能绕地球一圈吗？","Can a cannonball orbit Earth?")],
 ["chemistry",say("盐、油与水","Salt, oil & water"),say("盐和油，谁溶进了水？","Why does salt dissolve but oil doesn’t?")],
 ["history",say("凯撒之后的罗马","Rome after Caesar"),say("凯撒死后，共和国为何没能复兴？","Why didn’t Caesar’s death save the Republic?")]
];
// 选课卡上的「你会做什么」与科目小线稿。线稿（viewBox 120×80，纯描边）：大炮 = 山顶 + 三条路线；溶解 = 两只烧杯；
// 罗马 = 一根立柱 + 一条年代轴。动作描述取自各课第一页学生真正要做的事。
const pen="0 0 120 80";
const META={
 gravity:{do:say("画一支速度箭头，看炮弹落回地面、绕地球一圈，还是飞出去。","draw a speed arrow and see whether the ball falls back, circles Earth or flies off."),
  art:`<svg viewBox="${pen}" aria-hidden="true"><circle cx="60" cy="106" r="46"/><ellipse cx="60" cy="106" rx="60" ry="58" stroke-dasharray="5 5"/><path d="M52 62 L60 48 L68 62 M60 48 Q78 50 87 72 M60 48 Q86 44 114 22"/><path d="M60 48 L78 36 M78 36 l-7 1 M78 36 l-2 7"/></svg>`},
 chemistry:{do:say("把盐和油拖进水里，搅一搅、等它静置，再想想密度起了什么作用。","drop salt and oil into water, stir, let it settle, then think about density."),
  art:`<svg viewBox="${pen}" aria-hidden="true"><path d="M30 12 v26 l-8 22 a4 4 0 0 0 4 6 h30 a4 4 0 0 0 4-6 l-8-22 v-26 M25 12 h32 M24 44 h34"/><path d="M30 54 h5 M32.5 51.5 v5 M45 58 h5 M47.5 55.5 v5"/><path d="M84 12 v26 l-8 22 a4 4 0 0 0 4 6 h30 a4 4 0 0 0 4-6 l-8-22 v-26 M79 12 h32 M78 34 h34 M78 38 h34"/><circle cx="88" cy="24" r="3"/><circle cx="98" cy="27" r="2.2"/></svg>`},
 history:{do:say("划过凯撒的肖像，把事件拖到年份上，再把原因和结果连起来。","swipe across Caesar’s portrait, drag events onto their years, and connect causes with results."),
  art:`<svg viewBox="${pen}" aria-hidden="true"><path d="M18 12 H50 M22 19 H46 M27 19 V56 M34 19 V56 M41 19 V56 M22 56 H46 M16 64 H52"/><path d="M64 66 H114 M70 59 V73 M84 59 V73 M98 59 V73 M114 57 V75"/></svg>`}
};
// 两种状态（第二轮阶段二 T2.1 / T2.2）：hash 是四节课之一 = 课程进行中，沉浸态 immersive-lab（不装导航壳，只留左上角返回）；
// 否则 = 选课页（lab，装壳）。壳由 setShell 按 <body data-page> 装卸。
const inLesson=/^#(gravity|chemistry|history|distance)$/.test(location.hash);
setShell(inLesson?"immersive-lab":"lab");
const index=Math.max(0,lessons.findIndex(([key])=>location.hash==="#"+key));
const [key,label,title]=lessons[index];
window.addEventListener("hashchange",()=>location.reload());
if(inLesson){
$("tabs").innerHTML=lessons.map(([id,name])=>`<a class="${key===id?"on":""}" href="#${id}">${name}</a>`).join("");
$("number").textContent="0"+(index+1);
document.querySelector("h1").textContent=title;
document.title=label+" · Dynabook";
// 左上角的「返回」：从选课页点进来就回选课页（选课页在 sessionStorage 里留了时间戳，30 分钟内有效）；
// 其余来路（书架的课程行、直接输地址、课内切换 tab 后刷新）都回书架。
const PICKED=Number(sessionStorage.getItem("lab.pickedAt")||0), fromPicker=PICKED&&Date.now()-PICKED<18e5;
$("home").href=fromPicker?"lab.html":"/";
$("home").textContent=fromPicker?say("‹ 互动课","‹ Lessons"):say("‹ Dynabook","‹ Dynabook");
}else{
// 选课页（T2.2）：标题 + 一句副标题 + 三张课程卡（整卡可点，进入对应 hash）+ 一行怎么用。
// 课程名与一句话取自上面的 lessons；卡片上的线稿是下面写死的（不是用户内容），文案一律 textContent。
$("pickerTitle").textContent=say("互动课","Lessons");
$("pickerSub").textContent=say("动手做实验，不用联网，离线也能用。","Hands-on experiments — no internet needed, works offline.");
$("pickerNote").textContent=say("用笔或手指直接在画面上操作。每一页都能手写，最后一页留给你自己的解释。","Use your pen or finger right on the picture. Every page takes handwriting, and the last page is for your own explanation.");
sessionStorage.setItem("lab.pickedAt",String(Date.now()));
document.title=say("互动课","Lessons")+" · Dynabook";
lessons.forEach(([id,name,question],i)=>{
 const card=document.createElement("a");card.className="lesson-card";card.href="#"+id;
 const art=document.createElement("span");art.className="lesson-art";art.innerHTML=META[id].art;   // 只放这里写死的线稿
 const no=document.createElement("span");no.className="lesson-no";no.textContent="0"+(i+1);
 const h=document.createElement("span");h.className="lesson-name";h.textContent=name;
 const q=document.createElement("span");q.className="lesson-q";q.textContent=question;
 const doing=document.createElement("span");doing.className="lesson-do";doing.textContent=say("你会：","You will: ")+META[id].do;
 const off=document.createElement("span");off.className="lesson-offline";
 const offText=document.createElement("span");offText.textContent=say("离线可用","Works offline");
 off.append($("tplOffline").content.cloneNode(true),offText);
 card.append(art,no,h,q,doing,off);$("pickerGrid").append(card);
});
}

// 窄屏（手机 / 平板）控件区可折叠：只收起 #controls，不影响 #notes 与画布交互。
const ctlToggle=$("ctlToggle");
function syncToggle(){
  const collapsed=document.body.classList.contains("ctl-collapsed");
  ctlToggle.textContent=(collapsed?"▸ ":"▾ ")+say(collapsed?"展开控件":"收起控件",collapsed?"Show controls":"Hide controls");
  ctlToggle.setAttribute("aria-expanded",String(!collapsed));
}
ctlToggle.onclick=()=>{document.body.classList.toggle("ctl-collapsed");syncToggle()};
syncToggle();

// 历史课：手机竖屏一次性「横屏体验更佳」提示条（可手动关闭，localStorage 记录，不阻塞操作）。
const hint=$("rotateHint");
if(key==="history"||index===2){
  hint.querySelector("span").textContent=say("横屏体验更佳：本课有拖拽、拖年份与连线互动。","Landscape works better: this lesson includes dragging, timelines and connecting.");
  $("rotateClose").textContent=say("知道了","Got it");
  const narrow=matchMedia("(max-width:768px)"),portrait=matchMedia("(orientation:portrait)");
  const syncHint=()=>{hint.hidden=!(narrow.matches&&portrait.matches)||localStorage.getItem("lab.rotateHint")==="1"};
  $("rotateClose").onclick=()=>{localStorage.setItem("lab.rotateHint","1");hint.hidden=true};
  narrow.addEventListener?.("change",syncHint);
  portrait.addEventListener?.("change",syncHint);
  syncHint();
}

// 课程模块是动态加载的：还没存到本机就断网打开时，纸面用一句话说明怎么办，不留空白
const lessonFailed=()=>{
 $("board").innerHTML=`<section class="sheet"><p class="lead">${say("这节课还没存到这台设备上。联网打开一次，以后就能离线用。","This lesson isn’t saved on this device yet. Open it once online, and it will work offline.")}</p></section>`;
};
if (location.hash==="#distance") import("./gravity.js").then(m=>m.mountGravity({$,say,eink})).catch(lessonFailed);
else if (!inLesson) {/* 选课页不挂载课程 */}
else if (!index) mountCannon({$,say,eink});
else import("./seminar.js").then(m=>m.mount(key,{$,say,eink})).catch(lessonFailed);

// 网址、本设备、本页旧选择都没有时才问服务端配置（与书架、地图一致）。服务端说英文：记在本标签页里再重开一次——
// 不写本设备，免得把服务端配置钉死在这台设备上；重开后 readLabLang 读到本标签页里的值，不再问，也就不会循环。
if (!picked) fetch("/api/config").then(r=>r.json()).then(c=>{
  if (c.lang!=="en") return;
  try { sessionStorage.setItem("lab.cfgLang", "en"); } catch { return; }
  location.reload();
}).catch(()=>{});
