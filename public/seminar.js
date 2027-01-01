import {chemistry} from "./solubility.js";
import {rome} from "./rome.js";
import {hydrateArt,mountArt} from "./rome/art-render.js";
import {logInteraction as ix} from "./interaction-log.js";

// 写够了没有：最长的一笔至少 6 个采样点、合计 12 个点（点一下只有 1 个点，不算写）。纯函数，测试直接调。
export function enoughInk(ink){
  let total=0,longest=0;
  for(const stroke of ink||[]){if(!Array.isArray(stroke))continue;total+=stroke.length;if(stroke.length>longest)longest=stroke.length}
  return longest>=6&&total>=12;
}
// 「下一步」按钮上的字按存档里的键现算，不把文案存进存档：中文里解锁后切到 English，按钮不能还是中文。
const NEXT={next:say=>say("下一步","Next"),ask:say=>say("下一步：问问当时的人","Next: ask someone who was there"),print:say=>say("打印笔记","Print notes")};
export const nextLabel=(id,say)=>(NEXT[id]||NEXT.next)(say);

// 本机朗读（r7/lesson-steps-polish）：只用浏览器自带、装在这台设备上的语音（localService===true），不联网、不向第三方发任何内容。
// 只认 localService===true 且语言对得上的：先找语言完全相同的，再找同一语系的（zh → zh-CN / zh-TW，en → en-GB …）。
// 浏览器不支持、列表为空、本机没有这种语言的语音 → null，调用方据此不显示朗读按钮。
export function localVoice(lang,synth=globalThis.speechSynthesis){
  let list=[];
  try{list=synth?.getVoices?.()||[]}catch{list=[]}
  const norm=v=>String(v||"").trim().toLowerCase().replace(/_/g,"-"),want=norm(lang);
  if(!want||!Array.isArray(list))return null;
  const base=want.split("-")[0],same=v=>{const l=norm(v?.lang);return l===want||l===base||l.startsWith(base+"-")};
  return list.find(v=>v?.localService===true&&norm(v.lang)===want)||list.find(v=>v?.localService===true&&same(v))||null;
}

// 常驻的播报区：#lead 写在纸面上，每次翻页 / 重渲染都会随 #board 重建，读屏软件认不出「老师换了句话」。
// 这个节点挂在 <body> 下只建一次（不放在会被 innerHTML 重建的地方）；文字没变就不写，免得同一句被反复念。
export function announcer(doc){
  let el=null;
  try{el=doc.createElement("p");el.className="sr-only";el.setAttribute("aria-live","polite");doc.body.append(el)}catch{el=null}
  return text=>{if(el&&el.textContent!==text)el.textContent=text};
}
// 揭示一步之后，键盘路径把焦点挪到这一步的第一个可聚焦元素（步本身就是按钮就挪到步上）
const FOCUSABLE='button:not([disabled]),[href],[tabindex]:not([tabindex="-1"]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])';

export function mount(key,ctx){
  const {$,say}=ctx;
  const storage="dynabook.lesson."+key;
  // 存档损坏或浏览器禁用存储：当作新存档走，不给空白页
  let state=null;
  try{state=JSON.parse(localStorage.getItem(storage)||"null")}catch{state=null}
  state=state&&typeof state==="object"?state:{page:0,ink:[[],[],[],[],[]]};
  if(!Array.isArray(state.ink)||state.ink.length<5){const old=Array.isArray(state.ink)?state.ink:[];state.ink=[0,1,2,3,4].map(i=>Array.isArray(old[i])?old[i]:[])}
  if(!Number.isInteger(state.page)||state.page<0||state.page>4)state.page=0;
  const save=()=>{try{localStorage.setItem(storage,JSON.stringify(state))}catch{}};
  // 逐步呈现（r7/lesson-steps）：每页记「揭示过哪些步、手写区开过没、写好没、下一步解锁没」。
  // 旧存档没有 steps 字段 → 每页从头走一遍，笔迹（state.ink）照旧保留。只有声明 steps:true 的页走这条路。
  const progress=()=>{const all=state.steps||(state.steps={});return all[state.page]||(all[state.page]={shown:[],opened:false,done:false,next:""})};
  const calm=()=>document.body.classList.contains("eink")||matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scrollInto=el=>{if(el&&!calm())el.scrollIntoView({block:"nearest",behavior:"smooth"})};
  let lesson=null,onWritten=null,receiptText="";
  // 常驻播报区：老师每句话同时写进去（#lead 自己不再带 aria-live，免得念两遍）
  const announce=announcer(document);
  // 本机朗读：有本机语音才出「读给我听」；点了才读，绝不自动播。语音列表是异步到的（voiceschanged），到了再刷新一次按钮
  const synth=globalThis.speechSynthesis||null;
  let voice=null;
  const refreshVoice=()=>{voice=localVoice(say("zh","en"),synth)};
  const quiet=()=>{try{synth?.cancel()}catch{}};
  function speak(text){
    refreshVoice();
    if(!voice||!synth||!text)return;
    try{
      synth.cancel();
      const u=new SpeechSynthesisUtterance(text);
      u.voice=voice;u.lang=voice.lang;u.rate=0.9;   // 语速稍慢，语言跟界面
      synth.speak(u);
    }catch{}
  }
  // 纸面上凡标了 data-speak="#id" 的按钮：点一下读那个元素此刻的文字；本机没有语音就整个不出现（不占位、不报错）
  function syncSpeak(){
    refreshVoice();
    for(const b of $("board")?.querySelectorAll?.("[data-speak]")||[]){
      b.hidden=!voice;
      b.onclick=()=>speak($(b.dataset.speak.slice(1))?.textContent||"");
    }
  }
  try{synth?.addEventListener?.("voiceschanged",syncSpeak)}catch{}
  window.addEventListener?.("pagehide",quiet);

  function reveal(name,animate,focus){
    const root=$("board");if(!root?.querySelectorAll)return;
    let last=null;
    for(const el of root.querySelectorAll(`[data-step="${name}"]`)){
      el.hidden=false;el.classList.add("on");
      if(animate){el.classList.add("step-in");for(const slot of el.querySelectorAll?.(".art-slot[data-art]")||[])mountArt(slot,slot.dataset.art,{animate:!calm()});last=el}
    }
    if(focus){const step=root.querySelector?.(`[data-step="${name}"]`);const t=step?.matches?.(FOCUSABLE)?step:step?.querySelector?.(FOCUSABLE);try{t?.focus?.()}catch{}}
    if(animate)scrollInto(last);   // 只有交互中刚揭示的才滚到可见；重渲染放回的步（animate=false）不动视口
  }
  function unlock(id,animate){
    const st=progress();
    if(!st.next){st.next=id||"next";save();if(animate)ix("reveal",{step:key,slot:"next"})}
    const row=$("stepNext"),btn=$("nextInline"),side=$("next");if(!row||!btn||!side)return;
    row.hidden=false;btn.textContent=nextLabel(st.next,say);btn.classList.add("primary");side.classList.add("primary");
    if(animate&&!calm()){row.classList.add("step-in");scrollInto(row)}
  }
  // 「写好了」：笔迹够了才亮；写过一次就收下，按钮让位给回执，「撤一笔」同时停用（收下的就是这一版）。
  function syncWriting(){
    const st=progress(),ok=enoughInk(state.ink[state.page]),done=$("done"),hint=$("writeHint"),erase=$("erase");if(!done||!hint)return;
    done.disabled=!ok||st.done;done.hidden=st.done;hint.hidden=ok||st.done;if(erase)erase.disabled=st.done;
  }
  const shell={
    // 老师的一句话：写在纸面上、正在操作的东西上方，每步只留一句；同时写进常驻播报区给读屏。
    lead(text){const el=$("lead");if(el)el.textContent=text;announce(String(text||""))},
    // 揭示一步（HTML 元素取消 hidden；SVG 里的卡片加 on）。delay 秒后出现，用来做逐个落笔的节奏；
    // 已经揭示过的步（刷新或重渲染）直接显示、不重播动画、不动视口。
    // opts.focus：只有键盘路径才传 true——把焦点挪到这一步的第一个可聚焦元素；鼠标 / 触屏路径不抢焦点。
    show(name,delay=0.01,opts={}){
      const st=progress(),fresh=!st.shown.includes(name),focus=opts?.focus===true;
      if(fresh){st.shown.push(name);save();ix("step",{step:key,slot:name})}
      if(fresh&&delay&&!calm())setTimeout(()=>reveal(name,true,focus),delay*1000);else reveal(name,fresh&&!calm(),focus);
    },
    shown:name=>progress().shown.includes(name),
    done:()=>progress().done,
    // 打开手写区：学生先写，点「写好了」才收；收下后由 onDone 揭示后面的步。
    // 存档只记「开过」，提示语与回执每次由页面给——文案不进存档，切换语言不留残留。
    write(opts={}){
      const st=progress(),w=$("writing"),receipt=$("receipt");if(!w||!receipt)return;
      const opening=!st.opened;st.opened=true;if(opening)save();
      if(opts.onDone)onWritten=opts.onDone;
      w.hidden=false;$("writePrompt").textContent=opts.prompt||lesson?.prompt||"";
      receiptText=opts.receipt||"";
      receipt.textContent=st.done?receiptText:"";
      syncWriting();
      if(opening&&!calm()){w.classList.add("step-in");scrollInto(w)}
      if(st.done)onWritten?.()
    },
    next(id="next"){unlock(id,true)},
  };

  function render(){
    const page=state.page;
    quiet();   // 翻页、重渲染、「回到第一页」都在这里：上一句还没读完也不接着读
    lesson=(key==="chemistry"?chemistry:rome)({...ctx,state,save,render,shell});
    const stepped=Boolean(lesson.steps),st=stepped?progress():null;
    onWritten=null;
    // 老师的一句话旁边一个「读给我听」（data-speak，有本机语音才出现）；#lead 自己不带 aria-live，播报交给常驻的 sr-only 区
    $("board").innerHTML=`<section class="sheet"><h2>${lesson.title}</h2>${stepped?`<div class="read-row"><p class="lead" id="lead">${lesson.guide}</p><button class="link" type="button" data-speak="#lead" aria-label="${say("读给我听","Read aloud")}" hidden>${say("读给我听","Read aloud")}</button></div>`:""}${lesson.html}
      <div class="writing" id="writing"${stepped&&!st.opened?" hidden":""}><div><strong id="writePrompt">${lesson.prompt}</strong><span class="writing-tools"><button id="erase">${say("撤一笔","Undo stroke")}</button>${stepped?`<button id="done" class="primary" disabled>${say("写好了","Done")}</button>`:""}</span></div>
      ${stepped?`<p class="write-hint" id="writeHint" hidden>${say("先在框里写几笔。","Write a few strokes in the box first.")}</p>`:""}
      <canvas class="hand" id="hand" aria-label="${say("手写区","Handwriting area")}" role="img"></canvas></div>
      ${stepped?`<p class="receipt" id="receipt" aria-live="polite" tabindex="-1"></p><div class="stepnext" id="stepNext" hidden><button id="nextInline"></button></div>`:""}
    </section>`;
    // 挂载本页所有 [data-art] 占位（幂等；?romeart=0 时内部直接返回）。墨水屏 / 降低动态效果时不播落笔动画
    hydrateArt($("board"),{animate:!calm()});
    syncSpeak();
    // 逐步页：引导句上纸（#lead），侧栏只留页码、背景说明与翻页
    $("notes").innerHTML=`<small>0${page+1} / 05</small>${stepped?"":`<p class="lead">${lesson.guide}</p>`}<p class="${stepped?"explain":""}">${lesson.explain}</p>`;
    $("controls").innerHTML=`<div class="row"><button id="prev" ${page===0?"disabled":""}>${say("上一页","Back")}</button>
      <button class="${stepped?"":"primary"}" id="next">${page===4?say("打印笔记","Print notes"):say("下一页","Next")}</button></div>
      <small>${say("笔迹保存在这台设备的浏览器中。","Handwriting is saved in this browser.")}</small>
      <button id="restart">${say("回到第一页","First page")}</button>`;
    const go=i=>{state.page=i;save();render();window.scrollTo(0,0)};
    const forward=()=>page===4?window.print():go(page+1);
    $("prev").onclick=()=>go(page-1);
    $("next").onclick=forward;
    $("restart").onclick=()=>go(0);
    const ink=state.ink[page];
    const redraw=paper($("hand"),ink,save,()=>{if(!stepped)return;if(!st.inked){st.inked=true;ix("ink_burst",{step:key,slot:"p"+page,strokes:1})}syncWriting()});
    $("erase").onclick=()=>{if(progress().done)return;ink.pop();save();redraw();syncWriting()};
    document.querySelectorAll("[data-hand]").forEach(el=>paper(el,state.ink[+el.dataset.hand]));
    if(stepped){
      $("nextInline").onclick=forward;
      $("done").onclick=()=>{
        const s=progress();if(s.done||!enoughInk(ink))return;
        s.done=true;save();ix("accept",{step:key,slot:"p"+page});
        const receipt=$("receipt");receipt.textContent=receiptText;
        if(!calm())receipt.classList.add("step-in");
        syncWriting();receipt.focus();   // 「写好了」随即隐藏，焦点挪到回执上，键盘用户不丢位置
        onWritten?.();
      };
      // 先把走过的步原样放回（不重播动画、不动视口），再让本页代码接着往下走
      for(const name of st.shown)reveal(name,false);
      if(st.next)unlock(st.next,false);
    }
    lesson.init?.();
  }
  render();
}

// Notes remain paths in notebook coordinates, independent of screen orientation.
export function paper(canvas,ink,save,onInk){
  canvas.width=1600;canvas.height=320;
  const c=canvas.getContext("2d");
  c.lineWidth=5;c.strokeStyle="#20242a";c.lineJoin=c.lineCap="round";
  function draw(){
    c.clearRect(0,0,1600,320);
    for(const stroke of ink){
      c.beginPath();
      for(const pt of stroke)c.lineTo(...pt);
      c.lineTo(stroke.at(-1)[0]+.1,stroke.at(-1)[1]);
      c.stroke();
    }
  }
  draw();
  if(!save)return;
  let id=null;
  function append(e){
    if(e.pointerId!==id)return;
    const b=canvas.getBoundingClientRect();
    ink.at(-1).push([Math.round(1600*(e.clientX-b.left)/b.width),Math.round(320*(e.clientY-b.top)/b.height)]);
    draw();onInk?.();
  }
  canvas.onpointerdown=e=>{
    if(id!==null||e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);id=e.pointerId;ink.push([]);append(e);
  };
  canvas.onpointermove=append;
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if(id===e.pointerId){id=null;save()}
  };
  return draw;
}
