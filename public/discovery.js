import {startStage} from "./stage.js";
import {showGoneNote} from "./nb-gone.js";
import {readPreferredLang, rememberLang} from "./i18n.js";

const $=id=>document.getElementById(id);
const notebookId=new URLSearchParams(location.search).get("id");
const endpoint="/api/notebooks/"+encodeURIComponent(notebookId);
// 界面语言与全站同一套优先级：网址 ?lang > 本设备选过的语言 > 服务端配置；最后才跟着这本笔记本创建时的语言。
// 笔记本语言只管内容——发给模型与回放的 language、说明文字的标点，都不跟着界面变。
const local=readPreferredLang(location.search,localStorage);
// 服务端配置：网址与本设备都没选时才用得上；右上角的落款也要知道是不是演示态。与取笔记本并行去问
const configRequest=fetch("/api/config").then(r=>r.json()).catch(()=>({}));
let nb=null;
// 地址里没带 id：不必去问服务（问了也是 404，还会在控制台留一条记录），直接按「笔记本不在了」处理
try{nb=notebookId?await fetch(endpoint).then(r=>r.json()):{error:"missing id"}}catch{}
if(!nb||nb.mode!=="discovery"){
  // 笔记本不在了（被删除 / 链接过期）或连不上服务：说清楚再走（见 nb-gone.js）
  if(showGoneNote(nb))setTimeout(()=>location.replace("/"),1800);
  await new Promise(()=>{});   // 服务在、笔记本没了：页面即将跳转；连不上服务：停在提示页。后面的初始化都不再执行
}
const config=await configRequest;
const lang=local||(config.lang==="en"?"en":config.lang==="zh"?"zh":null)||nb.lang;
// 网址里带着 ?lang 进来（分享链接）：记到本设备，之后打开的页面才跟得上（walk-03）
if(local&&new URLSearchParams(location.search).get("lang")===local)rememberLang(local);
const en=lang==="en",t=(z,a)=>en?a:z;
const bookEn=nb.lang==="en";
document.documentElement.lang=en?"en":"zh-CN";
document.title=nb.purpose;
const pages=nb.experiments||[];
const practice=new URLSearchParams(location.search).get("play")==="1";
if(practice){
 nb.experimentIndex=0;
 for(const p of pages){p.state=structuredClone(p.initial);p.ink=[];p.log=[];p.finished=false;p.summary=""}
 $("saved").textContent=t("试用 · 不覆盖原记录","Practice · original notes preserved");
}
let index=nb.experimentIndex??0,stage,writing=false,line,locked=false,queue=Promise.resolve();
const page=()=>pages[index];
const canvas=$("drawing"),ink=$("notes"),c=ink.getContext("2d");
for(const [id,text] of Object.entries({pen:t("✎ 手写","✎ Write"),undo:t("撤一笔","Undo ink"),reset:t("重做实验","Reset experiment"),submit:t("画出来","Explore"),retry:t("重试","Try again"),stop:t("停止生成","Stop")}))$(id).textContent=text;
// 翻页键上只有「‹ ›」两个符号：无障碍名称写清楚是上一页 / 下一页
$("prev").setAttribute("aria-label",t("上一页","Previous page"));
$("forward").setAttribute("aria-label",t("下一页","Next page"));
$("query").placeholder=t("哪一点让你好奇？让笔记本继续画…","What if… Ask for another experiment");
// 右上角落款：演示态下场景是预置回放，不能写 DeepSeek（与 studio.js 读 /api/config 的做法一致）；读不到配置就按真实路径显示
const demoMode=config.mock===true;
$("stamp").textContent=demoMode?t("演示回放 · 探索手记","Demo replay · Sketchbook"):t("探索手记","Sketchbook");
function save(){
 if(practice)return;
 const body=JSON.stringify({experiments:pages,experimentIndex:index});
 $("saved").textContent=t("保存中","Saving");
 queue=queue.then(async()=>{
  const r=await fetch(endpoint,{method:"PUT",headers:{"Content-Type":"application/json"},body});
  if(!r.ok)throw Error();
  $("saved").textContent=t("已保存","Saved");
 }).catch(()=>{$("saved").textContent=t("保存失败","Save failed");$("retry").hidden=false;$("retry").onclick=save});
}
async function agent(payload,signal){
 const r=await fetch("/api/ai/studio",{method:"POST",headers:{"Content-Type":"application/json"},signal,body:JSON.stringify({
  engine:"discovery",language:bookEn?"English":"Chinese",opening:nb.purpose,motivation:nb.motivation,depth:nb.depth,
  history:pages.slice(-5).map(p=>({question:p.question,principle:p.principle,initial:p.initial.observation,measurements:p.log.slice(-12),current:p.state.observation})),...payload
 })});
 const out=await r.json();if(!r.ok)throw Error(out.error||r.statusText);return out
}
// Exercise an isolated copy. Require both a changed frame and a changed observation.
async function tryGesture(scene){
 try{return await testOnce(scene)}catch(e){
  if(!e.targets)throw e;
  for(const p of e.targets){
   try{const probe=[...p,...(scene.probe[0]===scene.probe[2]&&scene.probe[1]===scene.probe[3]?p:scene.probe.slice(2))];const result=await testOnce({...scene,probe});scene.probe=probe;return result}catch{}
  }
  throw e
 }
}
function testOnce(scene){
 if(!scene.probe||scene.action!=="build")throw Error(scene.error||"Supply a working four-number probe and a build.");
 const [x,y,u,v]=scene.probe;
 return new Promise((resolve,reject)=>{
  const buf=document.createElement("canvas");buf.width=1000;buf.height=620;
  const ctx=buf.getContext("2d",{willReadFrequently:true});
  let start,initial,targets=[];
  const worker=startStage({...scene,discovery:true,testing:true,state:{},ink:[]},(frame,s,_,evidence,type)=>{
   if(typeof s.observation!=="string"||!s.observation.trim()||/NaN|Infinity|undefined/.test(s.observation))throw Error("Assign s.observation a valid measurement every frame.");
   ctx.drawImage(frame,0,0);
   if(!start){
    targets=(evidence?.targets||[]).filter(([a,b])=>a>0&&a<1000&&b>0&&b<620).sort(([a,b],[c,d])=>Math.hypot(a-x,b-y)-Math.hypot(c-x,d-y)).slice(0,5).map(([a,b])=>[a,b]);
    initial=s;start=ctx.getImageData(0,0,1000,620).data;
    worker.push({type:"down",x,y});if(x!==u||y!==v)worker.push({type:"move",x:(x+u)/2,y:(y+v)/2});worker.push({type:"up",x:u,y:v});return
   }
   if(type!=="up")return;
   worker.stop();
   const end=ctx.getImageData(0,0,1000,620).data;
   for(let j=0;j<620000;j++){
    if((j%1000===0||j%1000===999||j<1000||j>=619000)&&(start[j*4]<140||end[j*4]<140)){reject(Error("Part of your drawing crosses the paper boundary. Fit ALL geometry within the drawing margins."));return}
   }
   let changed=0;
   for(let i=0;i<end.length;i+=4)if(Math.abs(start[i]-end[i])>80)changed++;
   if(changed<45||initial.observation===s.observation){
    const failure=Error("The test did not change both drawing and s.observation. Check hit area, persistent state and event order. Before: "+initial.observation+" After: "+s.observation);failure.targets=targets;reject(failure);return
   }
   resolve({initial,test:{before:initial.observation,after:s.observation,changed,evidence}})
  },msg=>reject(Error(msg)))
 })
}
function inkLayer(){
 c.clearRect(0,0,1000,620);c.strokeStyle="#164fad";c.lineWidth=3.4;c.lineCap=c.lineJoin="round";
 if(page()&&!writing&&!page().log.length){
 const [x,y,u,v]=page().probe;
 c.save();c.strokeStyle="#444";c.lineWidth=2;c.setLineDash([6,6]);
 c.beginPath();c.arc(x,y,28,0,Math.PI*2);c.stroke();
 if(x!==u||y!==v){
 c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke();c.setLineDash([]);
 const a=Math.atan2(v-y,u-x);
 for(const q of [-.52,.52]){c.beginPath();c.moveTo(u,v);c.lineTo(u-16*Math.cos(a+q),v-16*Math.sin(a+q));c.stroke()}
 }
 c.restore()
}
for(const pts of [...(page()?.ink||[]),line||[]]){
  c.beginPath();for(const [x,y] of pts)c.lineTo(x,y);c.stroke()
 }
}
function instruction(p){
 const [x,y,u,v]=p.probe;
 const tap=x===u&&y===v;
 const main=p.caption.split(/[,;]?\s+(?:then|and)\s+(?=(?:tap|drag|click|pull|slide)\b)|[，；]然后(?=点|拖|按)/i)[0];
 const startsWithDrag=/^(?:drag|slide|pull|拖|拉)/i.test(main);
 const startsWithTap=/^(?:tap|click|press|点|按)/i.test(main);
 const colored=/\b(?:red|green|blue|yellow|purple|orange)\b|[红蓝紫橙绿黄]色/i.test(main);
 if(colored||tap&&startsWithDrag||!tap&&startsWithTap)return tap?t("轻点标出的地方，观察变化。","Tap the marked spot and watch what changes."):t("沿标记方向拖动，观察变化。","Drag along the hint and watch what changes.");
 return main===p.caption?main:main+(bookEn?".":"。")
}
function ui(){
 const p=page(),done=p?.finished,seen=p?.log.length;
 $("question").textContent=p?.question||nb.purpose;
 $("count").textContent=pages.length?(index+1)+" / "+pages.length:"";
 $("number").textContent=done?t("回顾","LOOKING BACK"):t("探索手记","FIELD NOTES");
 $("title").textContent=done?t("我的发现","What I discovered"):p?.title||"";
 $("prompt").textContent=done||!p?"":instruction(p);
 $("observation").textContent=done?"":p?.state.observation||"";
 // 两块画布的描述给读屏：实验画面 = 标题 + 当前读数；盖在上面的一层是手写层
 const reading=done||!p?"":p.state.observation||"";
 canvas.setAttribute("aria-label",t("实验画面：","Experiment drawing: ")+(p?.title||nb.purpose)+(reading?" · "+reading:""));
 ink.setAttribute("aria-label",t("手写层：可以直接在上面写画","Handwriting layer: write or draw right here"));
 $("principle").textContent=seen&&!done?p.principle:"";
 $("response").textContent=done?p.summary:"";
 $("finish").textContent=done?t("继续探索","Keep exploring"):t("整理发现","My findings");
 $("next").hidden=!seen||!p?.thread||done;
 $("next").textContent="↳ "+(p?.thread||"");
 $("pen").setAttribute("aria-pressed",String(writing));
 for(const id of ["pen","undo","reset","submit","prev","forward","finish","next"])$(id).disabled=locked||!p;
 $("prev").disabled=locked||!index;$("forward").disabled=locked||index>=pages.length-1;
 $("undo").disabled=locked||!p?.ink.length;
 $("finish").disabled=locked||!seen;
}
function mount(replay=false){
 stage?.stop();const p=page();writing=!!p.finished;inkLayer();ui();
 $("stage").textContent=p.audits?.at(-1)?t("待核实 · ","Needs verification · ")+p.audits.at(-1):"";
 stage=startStage({code:p.code,state:p.state,ink:[],paper:true,discovery:true,resume:true,replay},(frame,state,_,ev,type)=>{
  canvas.getContext("2d").drawImage(frame,0,0);p.state=state;
  if(type==="up"){
   if(state.observation!==(p.log.at(-1)??p.initial.observation)){
    p.log.push(state.observation);p.log=p.log.slice(-20);p.finished=false
   }
   save();inkLayer();ui()
  }else if(type!=="tick")$("observation").textContent=state.observation;
 },error=>failure(error,()=>generate(p.question,p,error)))
}
function failure(error,retry){
 console.warn("[discovery]",error);
 end();
 locked=false;$("busy").hidden=true;$("stage").textContent=t("这次没有画出能用的实验。点「重试」再试一次。","That attempt didn't produce a working experiment. Tap Try again.");
 $("retry").hidden=false;$("retry").onclick=retry;ui()
}
function status(text){
 $("stage").textContent=page()?text:"";$("busy").hidden=!!page()||!text;$("busy").textContent=text
}
// 生成期间的状态行 = 阶段说明 + 已等待秒数（写法照自由实验室 studio.js），「停止」随时可点；停下时已画好的实验都保留。
// 秒数每秒变一次，就每秒写一次，不多刷
let clock=null,controller=null,started=0,phase="";
const tick=()=>status(phase+" · "+Math.floor((Date.now()-started)/1000)+"s");
function begin(text){
 controller?.abort();
 controller=new AbortController();started=Date.now();phase=text;
 tick();clock=setInterval(tick,1000);
 $("stop").hidden=false;
 return controller.signal;
}
function end(){clearInterval(clock);clock=null;controller=null;$("stop").hidden=true}
function stopped(){
 end();locked=false;$("busy").hidden=true;
 $("stage").textContent=t("已停止。画好的实验都还在，可以重新提问。","Stopped. The experiments already drawn are still here; you can ask again.");ui()
}
async function generate(question,broken,issue){
 if(locked||!question.trim())return;
 locked=true;$("retry").hidden=true;ui();
 let scene=broken,error=issue,audits=[],valid;
 const signal=begin(t("正在构思可以亲手试的实验…","Designing an experiment…"));
 try{
  for(let attempt=0;attempt<4;attempt++){
   if(error){phase=t("根据试画结果修正…","Revising the experiment…");tick()}
   scene=await agent({request:question,scene,phase:error?"repair":"create",error},signal);
   phase=t("试画并验证手势…","Testing the gesture…");tick();
   let result;
   try{result=await tryGesture(scene)}catch(e){error=e.message;if(attempt<3)continue;if(!valid)throw e;break}
   phase=t("检查实验与解释…","Checking the drawing and its explanation…");tick();
   valid={...scene,...result,attempts:attempt+1};
   const audit=await agent({phase:"audit",request:question,caption:scene.caption,principle:scene.principle,probe:scene.probe,test:result.test},signal).catch(e=>{if(signal.aborted)throw e;return {issue:t('检查暂不可用','Review unavailable')}});
   audits.push(audit.issue);
   if(audit.issue){error=audit.issue;if(attempt<3)continue}
   break
  }
  if(valid){
   pages.push({...valid,audits,question,state:structuredClone(valid.initial),ink:[],log:[]});
   index=pages.length-1;end();locked=false;$("query").value="";status("");mount(true);save();return
  }
 }catch(e){if(signal.aborted)return stopped();failure(e,()=>generate(question,broken,issue))}
}
async function finish(){
 const p=page();
 if(p.finished){p.finished=false;writing=false;ui();save();return}
 locked=true;ui();
 const signal=begin(t("对照你的记录…","Comparing your observations…"));
 try{
  const out=await agent({phase:"synthesis",request:nb.purpose,active:p.question},signal);
  p.summary=out.text;p.finished=true;writing=true;end();locked=false;status("");ui();save()
 }catch(e){if(signal.aborted)return stopped();failure(e,finish)}
}
function point(e){
 const r=ink.getBoundingClientRect();
 return [Math.round(Math.max(0,Math.min(1000,(e.clientX-r.left)*1000/r.width))),Math.round(Math.max(0,Math.min(620,(e.clientY-r.top)*620/r.height)))]
}
function handle(e){
 if(locked||!page())return;
 const [x,y]=point(e);
 if(e.type==="pointerdown"){if(!e.isPrimary||e.button!==0)return;ink.setPointerCapture(e.pointerId);if(writing)line=[]}
 else if(!ink.hasPointerCapture(e.pointerId)&&e.type!=="pointercancel")return;
 const type=e.type==="pointercancel"?"up":e.type.slice(7);
 if(!writing){stage.push({type,x,y});return}
 if(!line)return;
 if(line.length<1800)line.push([x,y]);
 if(type==="up"){page().ink.push(line);line=null;save()}
 inkLayer()
}
for(const type of ["pointerdown","pointermove","pointerup","pointercancel"])ink.addEventListener(type,handle);
$("pen").onclick=()=>{writing=!writing;inkLayer();ui()};
$("undo").onclick=()=>{page().ink.pop();inkLayer();ui();save()};
$("reset").onclick=()=>{const p=page();p.state=structuredClone(p.initial);p.finished=false;p.log=[];mount();save()};
$("finish").onclick=finish;
$("stop").onclick=()=>controller?.abort();
$("next").onclick=()=>generate(page().thread);
$("ask").onsubmit=e=>{e.preventDefault();generate($("query").value)};
$("prev").onclick=()=>{index--;mount();save()};
$("forward").onclick=()=>{index++;mount();save()};
if(page())mount();else generate(nb.purpose);
