import {guides,courseFor} from "./guide-data.js";
import {sketch} from "./guide-art.js";
import {hasArt,artEnabled,mountArt} from "./rome/art-render.js";
import {showGoneNote} from "./nb-gone.js";
import {readPreferredLang, rememberLang} from "./i18n.js";

// ── 可在进程内单独测试的几段纯函数（页面脚本顶层直接操作页面，测试里把它们从源码里取出来跑）──
// 课文、示意图标注、课内按钮与提示、课内追问时模型的回答语言都跟界面语言（DECISIONS：tmp/polish/DECISIONS.md 第 4 节「引导课课文跟界面语言」）。
// 界面语言只有两种：en，其余一律按中文。
export function uiLangOf(lang){
  return lang==="en"?"en":"zh";
}
// 追问请求体：比原先多带一个界面语言字段，服务端据此选课的资料与回答语言；没带时服务端仍按笔记本语言（既有调用不变）
export function askBody(fields,uiLang){
  return {id:fields.id,question:fields.question,step:fields.step,finish:fields.finish,uiLang};
}
// 作答记录：存进 journey 的一直是「笔记本语言」下的选项文字——lib/guide-sync.mjs 靠它反查选项下标，把作答写进证据账本。
// 不能改成界面语言：界面语言 ≠ 笔记本语言时，存下的文字在那份语言的选项表里对不上，作答证据与误解触发都会入不了账。
export function recordChoice(choices,i){
  return {choice:i,selected:choices[i]};
}
// 界面上显示的那句：按选项下标换成当前显示的语言（两种语言的选项一一对应、顺序相同）。
// 旧记录 / 演示种子只存了文字、没有下标：先按笔记本语言的那句反查下标；都对不上就原样显示存下的文字。
export function choiceShown(record,storedChoices,shownChoices){
  const i=Number.isInteger(record?.choice)?record.choice:storedChoices.indexOf(record?.selected);
  return i>=0&&shownChoices[i]||record?.selected||"";
}
// 对话里每条回答下面的一行小字：谁回答的 · 依据了课里的哪几条资料。落款跟着界面语言换（换语言之前存的对话里是当时那种语言，两个方向都换得回来）；
// 历史课的依据是教学示意图的编号，不是史料——如实说明，不让学生把它当成原始证据（内容审计 2026-12-23）。
export function chatNote(item,tr,history){
  const names={"本地资料":"Local notes","AI 同桌":"AI deskmate"};
  const name=Object.keys(names).find(zh=>zh===item.model||names[zh]===item.model);
  const refs=(item.sources||[]).join(" / ");
  const sources=history?tr("教学示意图 ","Illustrations ")+refs+tr("（不是史料）"," (illustration, not a primary source)"):refs;
  return (name?tr(name,names[name]):item.model||"")+(sources?" · "+sources:"");
}

// 墨水屏模式：本机设置（dyna.eink）或地址 ?eink=1 时挂到 body（样式见 guide.css 的 body.eink）
if(localStorage.getItem("dyna.eink")==="1"||new URLSearchParams(location.search).get("eink")==="1")document.body.classList.add("eink");
// 墨水屏，或系统开了「减少动态效果」：本页一律不播动画，直接呈现结果（红线 7）
const still=document.body.classList.contains("eink")||matchMedia("(prefers-reduced-motion: reduce)").matches;

const $=id=>document.getElementById(id);
const id=new URLSearchParams(location.search).get("id");
const endpoint="/api/notebooks/"+encodeURIComponent(id);
// 界面语言与全站同一套优先级：网址 ?lang > 本设备选过的语言 > 服务端配置。网址与本设备都没选时才用得上服务端配置，
// 所以先记下「要不要问」，与取笔记本并行去问，不拖慢首屏。
const local=readPreferredLang(location.search,localStorage);
const askConfig=local?null:fetch("/api/config").then(r=>r.json()).then(c=>c.lang==="en"?"en":c.lang==="zh"?"zh":null).catch(()=>null);
let nb=null;
// 地址里没带 id：不必去问服务（问了也是 404，还会在控制台留一条记录），直接按「笔记本不在了」处理
try{nb=id?await fetch(endpoint).then(res=>res.json()):{error:"missing id"}}catch{}
if(!nb||nb.mode!=="guide"||!guides[nb.guide]){
  // 笔记本不在了（被删除 / 链接过期）或连不上服务：说清楚再走（见 nb-gone.js）
  if(showGoneNote(nb))setTimeout(()=>location.replace("/"),1800);
  await new Promise(()=>{});   // 服务在、笔记本没了：页面即将跳转；连不上服务：停在提示页。后面的初始化都不再执行
}
// 界面语言：local > 服务端配置 > 这本笔记本创建时的语言。
// 课文、示意图上的标注与课内追问的回答都跟着它（DECISIONS 4：引导课课文跟界面语言）；笔记本语言只留着写作答记录（见 recordChoice）。
const lang=local||await askConfig||nb.lang;
// 网址里带着 ?lang 进来（分享链接）：记到本设备，之后打开的页面才跟得上（walk-03）
if(local&&new URLSearchParams(location.search).get("lang")===local)rememberLang(local);
const en=lang==="en";
// 追问时告诉服务端这一页的界面语言：回答用它
const uiLang=uiLangOf(lang);
const tr=(zh,eng)=>en?eng:zh;
const CJK=/[\u4e00-\u9fff]/;
document.documentElement.lang=en?"en":"zh-CN";
// 两处无障碍名称随界面语言走（guide.html 里的中文只是初始值）
$("steps").setAttribute("aria-label",tr("学习进度","Lesson steps"));
$("notes").setAttribute("aria-label",tr("本页手写","Your handwriting on this page"));
const mode=new URLSearchParams(location.search).get("view");
if(mode==="explore" || (!mode&&!nb.journey)){
  const {explore}=await (nb.guide==="gravity"?import("./fall.js"):import("./inquiry.js"));
  // 墨水屏 / 减少动态效果：手绘实验的动画循环在实验模块里（fall.js / inquiry.js），靠 requestAnimationFrame 逐帧推进进度。
  // 这里把「下一帧」改成直接落在动画结束之后——循环只画一次终态就停（手绘实验页上只有这两个模块用到它）。
  if(still)window.requestAnimationFrame=cb=>{queueMicrotask(()=>cb(performance.now()+1e6));return 0};
  // 手绘实验页上的字全部跟着界面语言：实验模块按 nb.lang 决定换行方式与文档语言，给它一份 lang 换成界面语言的本子（其余不变，也不写回）
  explore({nb:{...nb,lang},endpoint,tr});
}else{
  const back=document.createElement("a");
  back.href="?id="+encodeURIComponent(id)+"&view=explore";
  back.textContent=tr("回到手绘实验","Sketch lab");
  $("book").after(back);
// 页面上固定的字跟着界面语言走（guide.html 里的中文只是初始值）
for(const [id,label] of Object.entries({prev:tr("上一页","Back"),pen:"✎ "+tr("手写","Write"),play:tr("重看落笔","Replay"),undo:tr("撤一笔","Undo"),print:tr("打印小结","Print notes")}))$(id).textContent=label;
document.querySelector("summary").textContent=tr("向笔记本提问","Ask Dynabook");
$("reflection").placeholder=tr("用自己的话说说看…","Write your explanation…");
$("query").placeholder=tr("写下此刻的问题","Your question");
document.querySelector("#chat button").textContent=tr("提问","Ask");
// 课文（课名、每一步、回顾）跟界面语言。另取一份「笔记本语言」的课（stored）只用来写作答记录——存盘格式与原先完全一样，证据入账不受界面语言影响
const guide=courseFor(nb.guide,lang),stored=courseFor(nb.guide,nb.lang),end=guide.steps.length;
// 课文与界面语言不一样时（只可能是这门课还没有英文版，英文界面下退回了中文课文）：给课文所在的几块标上语言，读屏按课文的语言读
const courseEn=guide!==guides[nb.guide];
if(courseEn!==en)for(const k of ["steps","question","title","prompt","controls","observation","ask","answers","feedback","review"])$(k).lang=courseEn?"en":"zh-CN";
const journey=nb.journey||{page:0,record:[],chat:[],answer:"",done:false};
const j=journey;
const pageNames=[...guide.steps.map(s=>s.title),tr("回顾","Review")];
let writing=false,active=null,timer,queue=Promise.resolve(),busy=false,artHandle=null;
const record=()=>j.record[j.page]??={selection:0,visited:[0],attempts:[]};
const page=()=>nb.pages[j.page]??={items:[]};
function add(parent,tag,text){
  const el=document.createElement(tag);
  el.textContent=text;parent.append(el);return el;
}
function save(){
  $("saved").textContent=tr("保存中…","Saving…");
  const nodes=pageNames.map((name,i)=>({name,id:"s"+i,status:j.done||j.record[i]?.passed?"done":j.page===i?"doing":"todo"}));
  const body=JSON.stringify({pages:nb.pages,journey:j,pageIndex:j.page,plan:{title:guide.title,nodes}});
  const task=queue.then(async()=>{
    const response=await fetch(endpoint,{method:"PUT",headers:{"Content-Type":"application/json"},body});
    if(!response.ok)throw Error("保存失败");
    $("saved").textContent=tr("已保存","Saved");
  });
  queue=task.catch(()=>$("saved").textContent=tr("保存失败，请重试","Couldn’t save. Try again."));
  return task;
}
async function leave(){try{await save();location.href="/"}catch{$("notice").textContent=tr("保存失败，请检查连接后重试。","Couldn’t save. Check that Dynabook is running, then try again.")}}
$("home").onclick=e=>{e.preventDefault();leave()};
function go(i){
  if(busy||i<0||i>end||i>0&&!j.record[i-1]?.passed)return;
  j.page=i;writing=false;render();save();
}
function select(i){
  const step=guide.steps[j.page],r=record();
  if(!step?.labels||i===r.selection||busy)return;
  r.selection=i;
  if(!r.visited.includes(i))r.visited.push(i);
  render(false);save();
}
function answer(i){
  if(busy)return;
  const step=guide.steps[j.page],r=record();
  if(r.passed)return;
  Object.assign(r,recordChoice(stored.steps[j.page].choices,i));r.attempts.push(r.selected);
  r.passed=step.correct===undefined||i===step.correct;
  render(false);save();
}
function draw(animate){
  clearInterval(timer);
  if(still)animate=false;   // 墨水屏 / 减少动态效果：不播落笔动画，直接呈现画好的样子（红线 7）
  const step=guide.steps[j.page],r=record();
  // 历史课图片步骤：有矢量数据且未用 ?romeart=0 回退时走矢量（落笔动画），否则保持旧 PNG 逻辑
  const key=step.images?.[r.selection];
  const vector=!!key&&hasArt(key)&&artEnabled();
  if(!vector&&artHandle){artHandle.cancel();artHandle=null;$("art").replaceChildren();}
  $("drawing").hidden=!!step.images;
  $("image").hidden=!step.images||vector;
  $("art").hidden=!vector;
  $("play").hidden=still||!!step.images&&!vector;
  // 历史课的插图是教学示意（图里的话是想象着写的），不是原始史料：图下如实说明（内容审计 2026-12-23）。
  // 这一栏只说学生需要知道的——这是哪一张、它是教学示意图、图里的话是想象着写的；不写制作过程的内部叫法（DECISIONS 4）
  const artNote=tr(" · 教学示意图（话是想象着写的）"," · teaching illustration (words imagined)");
  if(step.images&&vector){
    artHandle=mountArt($("art"),key,{animate});
    $("source").textContent=tr("历史插图 ","History illustration ")+key+artNote;
  }else if(step.images){
    $("image").src="rome/"+key+".png";
    $("image").alt=step.observations?.[r.selection]||step.title;
    $("source").textContent=tr("历史插图 ","History illustration ")+key+artNote;
  }else{
    $("source").textContent=guide.source;
    const paint=sketch($("drawing"),step.visual,j.page,r.selection,en);
    if(!animate||still)paint(1);
    else{
      const start=performance.now();
      paint(.02);timer=setInterval(()=>{
        const f=Math.min(1,(performance.now()-start)/2100);
        paint(f);if(f===1)clearInterval(timer);
      },125);
    }
  }
  $("pen").setAttribute("aria-pressed",writing);
  $("notes").style.cursor=writing?"crosshair":step.visual==="pair"&&j.page===1?"grab":"default";
  redraw();
}
function redraw(){
  const g=$("notes").getContext("2d");
  g.strokeStyle="#1756b3";
  g.clearRect(0,0,1000,620);g.lineWidth=3;g.lineCap=g.lineJoin="round";
  for(const item of page().items){
    g.beginPath();for(const pt of item.points)g.lineTo(...pt);g.stroke();
  }
  $("undo").disabled=!page().items.length;
}
$("pen").onclick=()=>{writing=!writing;draw(false)};
$("play").onclick=()=>draw(true);
$("undo").onclick=()=>{page().items.pop();redraw();save()};
function pointer(e){
  if(busy)return;
  const b=$("notes").getBoundingClientRect(),x=Math.round((e.clientX-b.left)*1000/b.width),y=Math.round((e.clientY-b.top)*620/b.height);
  if(e.type==="pointerdown"&&active===null){
    if(!writing&&!(guide.steps[j.page]?.visual==="pair"&&j.page===1&&Math.abs(y-270)<92&&Math.abs(x-(375+220*record().selection))<80))return;
    active=e.pointerId;$("notes").setPointerCapture(active);
    if(writing)page().items.push({points:[[x,y]]});
  }
  if(active!==e.pointerId)return;
  if(writing){
    const points=page().items.at(-1).points,[a,c]=points.at(-1);
    if(Math.hypot(a-x,c-y)>2)points.push([x,y]);
    redraw();
  }else select(Math.max(0,Math.min(2,Math.round((x-375)/220))));
  if(e.type==="pointerup"||e.type==="pointercancel"){active=null;save()}
}
for(const name of ["down","move","up","cancel"])$("notes").addEventListener("pointer"+name,pointer);
function render(animate=true){
  const i=j.page,step=guide.steps[i],r=record();
  page();clearInterval(timer);
  $("steps").replaceChildren();
  pageNames.forEach((name,k)=>{
    const btn=add($("steps"),"button",(j.record[k]?.passed||j.done?"✓ ":"0"+(k+1)+"  ")+name);
    btn.setAttribute("aria-current",i===k);btn.disabled=busy||k>0&&!j.record[k-1]?.passed;
    btn.onclick=()=>go(k);
  });
  $("question").textContent=guide.question;
  $("number").textContent=en?"NOTEBOOK    /    0"+(i+1)+"   OF   05":"学习手记　/　0"+(i+1)+"　共 "+pageNames.length+" 页";
  $("prev").disabled=i===0||busy;
  $("controls").replaceChildren();$("answers").replaceChildren();
  for(const k of ["sheet","tools"])$(k).hidden=!step;
  for(const k of ["review","conclude"])$(k).hidden=!!step;
  for(const k of ["observation","ask","feedback","response","notice"])$(k).textContent="";
  $("print").hidden=!!step||!j.done;
  $("next").disabled=busy;
  if(step){
    $("title").textContent=step.title;
    $("prompt").textContent=step.prompt;
    for(const [k,label] of (step.labels||[]).entries()){
      const btn=add($("controls"),"button",(r.visited.includes(k)?"✓ ":"")+label);
      btn.setAttribute("aria-pressed",r.selection===k);btn.onclick=()=>select(k);
    }
    $("observation").textContent=step.observations?.[r.selection]||"";
    const ready=!step.labels||step.labels.length===r.visited.length;
    $("ask").textContent=ready?step.ask||"":en?"Explore each option to compare.":"还有 "+(step.labels.length-r.visited.length)+" 处没看过，点上面的选项比较一下。";
    if(ready)step.choices.forEach((choice,k)=>{
      const btn=add($("answers"),"button",choice);btn.setAttribute("aria-pressed",k===r.choice);
      btn.onclick=()=>answer(k);btn.disabled=busy;
    });
    $("feedback").textContent=step.reply[r.choice]||"";
    $("next").disabled=!r.passed||busy;
    $("next").textContent=en?(i===end-1?"Review   →":"Next   →"):i===end-1?"整理发现　→":"下一页　→";
    draw(animate);
  }else{
    $("title").textContent=en?(j.done?"Final thought":"In your own words"):j.done?"写在最后":"用自己的话说说看";
    $("prompt").textContent=guide.reflect;
    const box=$("review");box.replaceChildren();
    add(box,"strong",guide.formula);
    // 学生当时点的那一项：记录里存的是笔记本语言，这里按选项下标换成界面语言显示
    const chosen=k=>choiceShown(j.record[k],stored.steps[k].choices,guide.steps[k].choices);
    add(box,"p",tr("我起初的选择　","My first idea   ·   ")+chosen(0));
    for(let k=1;k<end;k++)add(box,"p",guide.steps[k].ask+"　"+chosen(k)+tr("。",""));
    add(box,"p",guide.summary);
    if(j.done){add(box,"p",tr("我的解释　","My answer   ·   ")+j.answer).className="learner";add(box,"small",guide.source)}
    $("reflection").hidden=j.done;
    $("reflection").value=j.answer;
    $("response").textContent=j.done?guide.answer:"";
    $("next").textContent=en?(j.done?"Done   ·   Back to shelf":"Save my answer   →"):j.done?"完成 · 回书架":"写下结论　→";
    $("next").disabled=busy||(!j.done&&!j.answer.trim());
  }
  $("messages").replaceChildren();
  for(const item of j.chat.filter(m=>m.step===i)){
    const box=item.finish?$("response"):$("messages");
    if(!item.finish)add(box,"p",tr("我　","Me   ·   ")+item.question).className="learner";
    add(box,"p",item.text);
    add(box,"small",chatNote(item,tr,nb.guide==="history"));
  }
}
$("reflection").oninput=e=>{j.answer=e.target.value;$("next").disabled=!j.answer.trim();save()};
$("print").onclick=()=>window.print();
$("prev").onclick=()=>go(j.page-1);
$("next").onclick=async()=>{
  if(j.page<end)return go(j.page+1);
  if(j.done)return leave();
  if(!j.answer.trim())return;
  j.done=true;record().passed=true;render(false);
  await ask(j.answer,true);
};
async function ask(question,finish=false){
  if(busy||!question.trim())return;
  busy=true;$("next").disabled=true;
  $("notice").textContent=tr("正在对照本页资料…","Checking the evidence…");
  let error="";
  try{
    await save();
    const result=await fetch("/api/ai/guide",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(askBody({id,question,step:j.page,finish},uiLang))});
    const reply=await result.json().catch(()=>({}));
    if(!result.ok){
      // 服务端那句是给这次请求的说明，能用就用；英文界面下它若还是中文（服务端只备了中文的一句），换成本页的英文说法
      const own=typeof reply.error==="string"&&reply.error.length<=200&&!(en&&CJK.test(reply.error));
      throw Object.assign(Error(own?reply.error:result.status===503?tr("AI 同桌这次没有回答上来，可以再试一次。笔记和本地小结都已经保留。","The AI deskmate didn’t answer this time. You can try again. Your notes and summary are kept."):tr("暂时无法回答","Couldn’t answer right now.")),{user:true});
    }
    j.chat.push({...reply,question,step:j.page,finish});
    if(!finish)$("query").value="";
    await save();
  }catch(e){
    // 界面上只放学习者语言：带 user 标记的（服务端给的人话）原样用；fetch 直接受阻是连不上服务；其余是浏览器 / 代码原始报错，换成人话、原文进 console
    error=e.user?e.message:e instanceof TypeError?tr("连不上 Dynabook：请先在电脑上双击「启动Dynabook.bat」，再刷新这一页。","Can’t reach Dynabook: start it on the computer first, then reload this page."):tr("这次没有完成，请刷新页面再试一次。","That didn’t finish. Please refresh the page and try again.");
    if(!e.user)console.warn("[guide]",e);
  }
  finally{busy=false;render(false);$("notice").textContent=error}
}
$("chat").onsubmit=e=>{e.preventDefault();ask($("query").value)};
$("book").textContent=document.title=guide.title;
render();
await save();
}
