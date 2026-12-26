import {startStage} from "./stage.js";
import {readPreferredLang} from "./i18n.js";
const $=id=>document.getElementById(id);
const DEV=new URLSearchParams(location.search).get("dev")==="1";
// 界面语言与全站同一套优先级（public/i18n.js）：网址 ?lang > 本设备选过的语言；两处都没有时以服务端配置为准（见文件末尾）。
// 这里先按前两处套一次，英文用户不会先闪一屏中文。
let EN=readPreferredLang(location.search,localStorage)==="en";
const T=(zh,en)=>EN?en:zh;
const world=$("world"),overlay=$("overlay"),ctx=world.getContext("2d"),pen=overlay.getContext("2d");
const storage="dynabook-studio-1";
const initial=()=>({scene:null,history:[],events:[],ink:[],round:0});
// 读出存在这台设备上的进度。结构不对（旧版本留下的、被改过的）就当没存过，不让它把后面的初始化带崩。纯函数，便于测试。
export function readProgress(raw){
  const shape=v=>!!v&&typeof v==="object"&&Array.isArray(v.history)&&v.history.every(h=>!!h&&typeof h==="object")&&Array.isArray(v.events)&&Array.isArray(v.ink)&&Number.isInteger(v.round);
  let saved;
  try{saved=JSON.parse(raw)}catch{return null}
  if(!shape(saved?.book))return null;
  return {book:saved.book,past:Array.isArray(saved.past)?saved.past.filter(shape):[]};
}
let book=initial(),past=[],stage,controller,paused=false,writing=true,active=null,broken="";
let saved=null;
try{saved=readProgress(localStorage.getItem(storage))}catch{}
if(saved){book=saved.book;past=saved.past}
function save(){
  try{localStorage.setItem(storage,JSON.stringify({book,past}))}
  catch{$("alert").textContent=T("这台设备的存储空间不足，当前进度没有保存。","Not enough space on this device; the current progress was not saved.")}
}
function checkpoint(){
  past.push(structuredClone(book));
  past=past.slice(-8);
}
function log(message){
  const li=document.createElement("li");
  li.textContent=message;
  $("log").append(li);
  $("log").scrollTop=$("log").scrollHeight;
}
function rawLog(message){
  const box=$("rawLog"); if(!box)return;
  const li=document.createElement("li");
  li.textContent=message;
  box.append(li);
  box.scrollTop=box.scrollHeight;
}
// 红线 11：把技术性错误映射成学习者语言；原始 message 只进 console 与开发日志（?dev=1）
function friendly(raw){
  const s=String(raw||"");
  // 服务端已经翻成学习者语言的几句（Key 不对 / 找不到模型或接口 / 没写出完整的场景 / 等得太久）：原样显示
  if(/Key 不能用|key doesn’t work|找不到这个模型或接口|model or endpoint|没有写出完整的场景|didn’t finish this time|等得太久|took too long/i.test(s))return s;
  if(/没有配置|没有 Key|还没有填 Key|no key|api key/i.test(s))return T("还没有填 Key：请到「设置」里填一个，或先看演示。","No key yet: add one in Settings, or try the demo.");
  if(/DEEPSEEK_API_KEY|自由实验室需要|自由实验室现在还不能用|还没有接通/i.test(s))return T("自由实验室现在还不能用：请让这台电脑的主人到「设置」里选「自定义接口」，把接口地址、模型和 Key 填好，再重新打开 Dynabook。想先看看效果，可以从书架进入演示模式。","The open studio can't run yet: ask the owner of this computer to choose “Custom endpoint” in Settings and fill in the address, model and key, then reopen Dynabook. To see it first, enter the demo from the shelf.");
  if(/超时|timeout|timed out/i.test(s))return T("这次等得太久了，请再试一次。","That took too long. Please try again.");
  if(/failed to fetch|fetch failed|networkerror|load failed/i.test(s))return T("连不上 Dynabook：请先在电脑上双击「启动Dynabook.bat」，再刷新这一页。","Can’t reach Dynabook: start it on the computer first, then reload this page.");
  if(/场景太大|too large|too big/i.test(s))return T("这个场景太大了，请新开一页再试。","This scene is too big. Start a new page and try again.");
  return T("这次没有成功，请再试一次。","That didn't work. Please try again.");
}
const human=message=>Object.assign(new Error(message),{user:true});
function setMode(value){
  writing=value||!book.scene;
  $("pen").setAttribute("aria-pressed",writing);
  $("play").setAttribute("aria-pressed",!writing);
  overlay.style.cursor=writing?"crosshair":"grab";
}
function drawInk(){
  pen.clearRect(0,0,1000,620);
  pen.lineCap=pen.lineJoin="round";
  pen.strokeStyle="#151515";
  pen.lineWidth=3;
  for(const stroke of book.ink){
    pen.beginPath();
    for(const [x,y] of stroke)pen.lineTo(x,y);
    pen.lineTo(stroke.at(-1)[0]+.1,stroke.at(-1)[1]);
    pen.stroke();
  }
  $("empty").hidden=!!(book.scene||book.ink.length);
  $("undo").disabled=!!controller||!book.ink.length;
}
function display(scene=book.scene){
  $("title").textContent=scene?.title||T("想试点什么？","What would you like to try?");
  $("caption").textContent=scene?.caption||T("写下一个问题，看笔记本一笔笔画出解释。动手试一试，或者接着追问。","Write a question and watch the notebook draw it out step by step. Try it, or ask a follow-up.");
  $("source").textContent=scene?.code||"";
  $("ideas").hidden=!!scene;
  $("chapter").textContent=T("探索手记","Sketchbook")+"　/　"+String(book.round).padStart(2,"0");
  $("send").textContent=scene?T("接着探索　↗","Keep exploring　↗"):T("开始探索　↗","Explore　↗");
  $("send").hidden=!!controller;
  $("cancel").hidden=!controller;
  for(const id of ["fresh","question","review","play","pen"])$(id).disabled=!!controller;
  $("back").disabled=!!controller||!past.length;
  $("pause").disabled=!!controller||!scene;
  $("replay").disabled=!!controller||!scene?.paper;
  $("pause").textContent=paused?T("继续播放","Resume"):T("暂停","Pause");
  drawInk();
}
function render(frame){
  ctx.clearRect(0,0,1000,620);
  ctx.drawImage(frame,0,0);
}
function resume(replay=false){
  stage?.stop();
  if(!book.scene||paused||controller)return;
  const current=book.scene;
  stage=startStage({...current,resume:true,replay},(frame,state,t)=>{
    render(frame);
    current.state=state;
    current.elapsed=t;
  },err=>{
    broken=err;
    console.warn("[studio]",err);
    $("alert").textContent=T("画面停住了。点「接着探索」再试一次。","The drawing stopped. Press Explore again to retry.");
    rawLog("运行错误 · "+err);
  });
}
// 「创作记录」里之前几轮的标题：随界面语言换（配置返回后语言若变了，这里重画一遍）
function renderHistory(){
  $("log").replaceChildren();
  $("rawLog")?.replaceChildren();
  for(const h of book.history){log(T("回顾：","Earlier: ")+h.title);rawLog(h.request+" → "+h.title)}
}
function restore(next){
  stage?.stop();
  if(!next||!Array.isArray(next.history))next=initial();   // 传进来的不是一份进度（旧版本存下的过去版本）就从新的一页开始
  book=next;
  broken="";
  paused=false;
  ctx.clearRect(0,0,1000,620);
  $("alert").textContent="";
  $("status").textContent=T("准备就绪","Ready");
  $("question").value="";
  renderHistory();
  setMode(!book.scene);
  display();
  resume();
  save();
}
$("fresh").onclick=()=>{if(book.scene||book.ink.length)checkpoint();restore(initial())};
$("back").onclick=()=>restore(past.pop());
$("pause").onclick=()=>{paused=!paused;if(paused)stage?.stop();else resume();display()};
$("play").onclick=()=>setMode(false);
$("replay").onclick=()=>{if(!controller&&book.scene?.paper){paused=false;display();resume(true)}};
$("pen").onclick=()=>setMode(true);
$("undo").onclick=()=>{book.ink.pop();drawInk();save()};
window.addEventListener("pagehide",save);
function pointer(ev){
  if(controller||active!==null&&active!==ev.pointerId)return;
  const type=ev.type==="pointercancel"?"up":ev.type.slice(7);
  if(type==="down"){
    if(active!==null)return;
    active=ev.pointerId;
    overlay.setPointerCapture(active);
    if(writing)book.ink.push([]);
  }else if(active===null)return;
  const rect=overlay.getBoundingClientRect();
  const x=Math.round((ev.clientX-rect.left)*1000/rect.width);
  const y=Math.round((ev.clientY-rect.top)*620/rect.height);
  if(writing){
    const stroke=book.ink.at(-1);
    if(stroke && (!stroke.length||Math.hypot(x-stroke.at(-1)[0],y-stroke.at(-1)[1])>2))stroke.push([x,y]);
    drawInk();
  }else if(!paused){
    stage?.push({type,x,y});
    if(type!=="move")book.events=book.events.concat({type,x,y}).slice(-20);
  }
  if(type==="up"){active=null;save()}
}
for(const name of ["down","move","up","cancel"])overlay.addEventListener("pointer"+name,pointer);

function screenshot(includeInk,source=world){
  const c=document.createElement("canvas");
  c.width=1000;c.height=620;
  const g=c.getContext("2d");
  g.fillStyle="#fffef9";g.fillRect(0,0,1000,620);
  g.drawImage(source,0,0);
  if(includeInk)g.drawImage(overlay,0,0);
  return c.toDataURL("image/jpeg",.85);
}

// Test new code in a separate worker. Commit only after multiple actual frames.
function preview(scene,signal,probe=null){
  return new Promise((resolve,reject)=>{
    let count=0;
    const abort=()=>finish(signal.reason);
    const sandbox=startStage({...scene,testing:true},(frame,state,t,evidence)=>{
      count++;
      if(!probe){
        if(!scene.paper)render(frame);
        else if(count===20)scene.snapshot=screenshot(false,frame);
        scene.elapsed=t;
        if(count===20)finish(null,{state,evidence});
      }else if(count<=10){
        const [x,y,u,v]=probe;
        const f=Math.min(1,(count-1)/8);
        sandbox.push({type:count===1?"down":count===10?"up":"move",x:x+(u-x)*f,y:y+(v-y)*f});
      }else if(count===20){
        finish(null,{image:screenshot(false,frame),state,evidence});
      }
    },error=>finish(new Error(error)));
    function finish(error,state){
      sandbox.stop();
      signal.removeEventListener("abort",abort);
      if(error)reject(error);else resolve(state);
    }
    signal.addEventListener("abort",abort,{once:true});
  });
}
async function studioReply(response){
  if(!response.headers.get("content-type")?.includes("ndjson"))return response.json();
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer="";
  while(true){
    const {value,done}=await reader.read();
    if(done)throw Error("生成连接中断，请重试");
    const parts=(buffer+value).split("\n");
    buffer=parts.pop();
    for(const line of parts){
      const msg=JSON.parse(line);
      if(!msg.draft)return msg;
      $("title").textContent=msg.title||T("正在画图","Drawing…");
      $("caption").textContent=msg.caption;
      $("chapter").textContent=T("初步解释 · 画面生成中","First sketch · drawing");
      $("ideas").hidden=true;
    }
  }
}
async function explore(){
  if(controller||active!==null)return;
  // 输入框空着时替学生补一句请求（随界面语言）：有手写 → 照着手写继续；已有场景 → 解释一个值得追问的新现象
  const request=$("question").value.trim()||(book.ink.length?T("读懂我的手写，按我的意思继续","Read my handwriting and continue"):book.scene?T("根据刚才的操作，解释一个值得追问的新现象","Based on what I just did, explain something worth asking about next"):"");
  if(!request){$("question").focus();return}
  controller=new AbortController();
  const {signal}=controller;
  const previous=world.cloneNode();
  previous.getContext("2d").drawImage(world,0,0);
  stage?.stop();
  $("alert").textContent="";
  display();
  const started=Date.now();
  let status=T("构思中","Thinking"),phase=broken?"repair":"create",error=broken;
  const clock=setInterval(()=>$("status").textContent=status+" · "+Math.floor((Date.now()-started)/1000)+"s",250);
  let scene=book.scene,image=scene||book.ink.length?screenshot(true):null;
  let candidate=null,accepted=false,probeImage,probeResult,drawing;
  const ink=book.ink.slice(-24).map(line=>line.filter((_,i)=>i%Math.ceil(line.length/60)===0));
  try{
    for(let i=1;i<=3;i++){
      status=({create:T("正在画场景","Drawing the scene"),review:T("检查画面","Checking the drawing"),repair:T("调整画面","Adjusting the drawing")})[phase];
      rawLog(status+" · "+i+"/3");
      let action;
      try{
        const response=await fetch("/api/ai/studio",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/x-ndjson"},signal,
          body:JSON.stringify({phase,request,language:EN?"English":"Chinese",scene:phase==='create'&&scene?{...scene,code:undefined,hasProgram:true}:scene,image,ink,history:book.history,events:book.events,error,probeImage,probeResult,drawing})});
        action=await studioReply(response);
        if(!response.ok||action.error&&!action.action)throw Error(action.error||"request failed");
      }catch(err){
        if(!candidate || (signal.aborted && signal.reason!=="use-preview"))throw err;
        if(!signal.aborted){console.warn("[studio]",err);$("alert").textContent=T("复查没有完成，先用刚才试运行的版本。","The review didn't finish; keeping the version that just ran.");rawLog("复查失败 · "+err.message);}
        break;
      }
      if(/^mock$/i.test(action.model||""))$("model").textContent=T("演示回放","Demo replay");
      if(action.action==="retry"){error=action.error;rawLog(error);if(i===3&&candidate)throw human(T("复查没有完成，已保留上一轮。","The review didn't finish; keeping the previous version."));continue}
      if(!["build","keep"].includes(action.action))throw human(T("这次画的场景还不能用，再试一次。","That scene didn't come out usable. Please try again."));
      if(action.action==="keep"){
        if(phase==="create"&&action.caption.trim()===scene?.caption.trim()){
          error="The reply repeated the old caption verbatim. Answer the latest question directly, address any correction and give the examples requested.";
          rawLog("回复重复，重新回答当前问题");
          continue;
        }
        candidate={...scene,title:action.title,caption:action.caption,thread:action.thread};
        log(T("保留了上一版画面","Kept the previous drawing"));
        rawLog(phase==="review"?"模型保留了当前画面":"沿用场景");
        break;
      }
      status=T("试运行","Trying it out");
      $("accept").hidden=true;
      scene={title:action.title,caption:action.caption,thread:action.thread,principle:action.principle,code:action.code,state:book.scene?.state||{},ink,paper:action.paper,animate:action.animate};
      probeImage=probeResult=drawing=undefined;
      if(action.principle)log(action.principle);
      $("empty").hidden=true;
      overlay.style.visibility="hidden";
      try{
        const {state,evidence}=await preview(scene,signal);
        drawing=evidence;
        const snapshot=scene.snapshot;
        delete scene.snapshot;
        if(action.probe && $("review").checked){
          status=T("试一试手势","Trying the gesture");
          const result=await preview({...scene,state,resume:true,testing:true},signal,action.probe);
          probeImage=result.image;
          const unchanged=JSON.stringify(state)===JSON.stringify(result.state)&&snapshot===result.image;
          probeResult={gesture:action.probe,state:result.state,unchanged,drawing:result.evidence};
          if(unchanged&&scene.paper&&/拖|点击|按住|轻点|drag|tap|click/i.test(scene.caption))throw Error("Test gesture had no effect on drawing or state. Check hit target, drag flag and first-frame initialization. Supply a meaningful probe.");
          rawLog("独立测试 · "+action.probe.join(", "));
        }
        candidate={...scene,state};
        image=snapshot||screenshot(false);
        display(candidate);
        $("empty").hidden=true;
        log(T("画好了：","Drew: ")+scene.title);
        rawLog("已运行 20 帧 · "+scene.title);
      }catch(err){
        signal.throwIfAborted();
        phase="repair";error=err.message;rawLog("运行错误 · "+error);log(T("这次没通过，再调整一下","That attempt didn't pass; adjusting"));continue;
      }
      if(!$("review").checked||phase==="review"||i===3)break;
      scene=candidate;
      $("accept").hidden=false;
      phase="review";error="";
    }
    if(!candidate)throw human(T("这次没有成功，请再试一次。","That didn't work. Please try again."));
    if(scene.code!==candidate.code)throw human(T("刚才的修改没有通过检查，已回到上一轮。","That change didn't pass the check; back to the previous version."));
    checkpoint();
    book={scene:candidate,history:[...book.history,{request:request.slice(0,500),title:candidate.title,thread:candidate.thread,caption:candidate.caption}].slice(-8),
      events:[],ink:[],round:book.round+1};
    accepted=true;
    paused=false;
    broken="";
    setMode(false);
    $("question").value="";
    save();
  }catch(err){
    render(previous);
    console.warn("[studio]",err);
    if(!signal.aborted)$("alert").textContent=err.user?err.message:friendly(err.message);
    if(signal.aborted)log(T("已停止","Stopped"));
    rawLog(signal.aborted?"已停止":err.message);
  }finally{
    clearInterval(clock);
    $("status").textContent=(accepted?T("已完成","Done"):T("未更改","Unchanged"))+" · "+Math.round((Date.now()-started)/1000)+"s";
    controller=null;
    $("accept").hidden=true;
    overlay.style.visibility="";
    display();
    resume(accepted&&candidate.code!==past.at(-1)?.scene?.code);
  }
}
$("cancel").onclick=()=>controller?.abort();
$("accept").onclick=()=>controller?.abort("use-preview");
$("question").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();explore()}};
$("send").form.onsubmit=e=>{e.preventDefault();explore()};
$("ideas").onclick=e=>{if(e.target.matches("button")){$("question").value=e.target.textContent;explore()}};
// 窄屏：探索手记折到画布下方（手机默认收起，平板默认展开），点按钮展开 / 收起
function setAside(open){
  $("asideBody").hidden=!open;
  $("asideToggle").setAttribute("aria-expanded",String(open));
}
$("asideToggle").onclick=()=>setAside($("asideBody").hidden);
if(matchMedia("(max-width:768px)").matches)setAside(false);
restore(book);
$("devWrap").hidden=!DEV;
function applyLang(){
  document.documentElement.lang=EN?"en":"zh-CN";
  // 页面上所有固定的字都在这里跟着语言走（studio.html 里的中文只是初始值，英文模式下不能留中文）
  document.title=T("自由实验室 · Dynabook","Open studio · Dynabook");
  $("studioName").textContent=T("自由实验室","Open studio");
  $("back").textContent=T("回到上一版","Previous version");
  $("fresh").textContent=T("新探索","New exploration");
  $("emptyTitle").textContent=T("从一个念头开始","Start with an idea");
  $("emptyText").textContent=T("在这里画几笔，或写下想探索的问题","Sketch here, or write a question to explore");
  $("overlay").setAttribute("aria-label",T("可手写、拖动的实验画布","Experiment canvas you can draw on and drag"));
  $("play").textContent=T("互动","Interact");
  $("pen").textContent="✎ "+T("手写","Draw");
  $("undo").textContent=T("撤一笔","Undo stroke");
  $("replay").textContent=T("重看落笔","Replay strokes");
  $("asideToggleText").textContent=T("探索手记","Sketchbook");
  const ideas=[["换一座山的位置，能让沙漠下雨吗？","If a mountain moved, could it rain in the desert?"],["两枚硬币为什么更容易一正一反？","Why do two coins so often land as one heads, one tails?"],["为什么两个节拍会忽然重合？","Why do two rhythms suddenly line up?"]];
  [...$("ideas").querySelectorAll("button")].forEach((b,i)=>{if(ideas[i])b.textContent=T(ideas[i][0],ideas[i][1])});
  $("question").placeholder=T("写下问题，或留空从刚才的发现继续…","Write a question, or leave it blank to continue from your last discovery…");
  $("question").setAttribute("aria-label",T("你的想法","Your idea"));
  $("accept").textContent=T("使用试运行版本","Use the trial version");
  $("cancel").textContent=T("停止生成","Stop");
  $("recordSummary").textContent=T("创作记录","Creation notes");
  $("sourceSummary").textContent=T("当前场景源码","Scene source code");
  $("reviewLabel").textContent=T("画完后自己再看一眼画面","Review the drawing once before using it");
  $("studioFoot").textContent=T("每轮最多尝试三次，直到画面能用。它走单独的「快速」通道：没配时不发送任何内容，自由实验室也用不了；配了会把当前场景、你提的问题和截图发给你选定的服务商。","Up to three tries per round until the scene works. It uses the separate “quick” channel: if that is not set up, nothing is sent and the open studio is unavailable; once it is, what is on the scene, a picture of it and your question are sent to the provider you have chosen.");
  $("status").textContent=T("准备就绪","Ready");
  display();
}
applyLang();   // 先按网址 / 本设备选过的语言套一次
fetch("/api/config").then(r=>r.json()).then(c=>{
  // 本地没选过语言时才以服务端配置为准（网址 > 本设备 > 服务端配置，与书架 / 地图同一套）
  const next=(readPreferredLang(location.search,localStorage)||c.lang)==="en";
  if(next!==EN){EN=next;renderHistory();applyLang()}   // 「创作记录」里已有的几行跟着换
  $("model").textContent=c.mock?T("演示回放","Demo replay"):T("现场创作","Live studio");   // 不显示厂商 / 模型名
  if(!c.mock&&!c.flashAvailable)$("alert").textContent=T("自由实验室现在还不能用：请让这台电脑的主人到「设置」里选「自定义接口」，把接口地址、模型和 Key 填好，再重新打开 Dynabook。想先看看效果，可以从书架进入演示模式。","The open studio can't run yet: ask the owner of this computer to choose “Custom endpoint” in Settings and fill in the address, model and key, then reopen Dynabook. To see it first, enter the demo from the shelf.");
}).catch(()=>{});
