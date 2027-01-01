// 牛顿大炮（互动课第 1 课）· 一关一屏、一次只给一步（r7/lesson-steps-physics）。
// 四拍：起步（画一支箭 → 落地 → 猜为什么）→ 绕行（画到虚线末端 → 轨道 → 解释）→ 关引力（关掉重放 → 直线 → 比较）→ 逃逸（画更长 → 一去不回 → 一句话）。
// 控件按拍出现；每拍飞行结束后手写区才打开，写够了「下一步」才亮；另给「先跳过这一步」保证无死路。
// 物理引擎（orbit.js）不动。文件上半部分是不碰 DOM 的纯函数（拍的顺序 / 每拍显示什么 / 每拍说什么 / 读存档），测试直接调。
import {surface,origin,penUnit,velocity,fly} from "./orbit.js";
import {logInteraction as ix} from "./interaction-log.js";

export const STORAGE="dynabook.lesson.gravity";   // 进度存档（拍、阶段、四拍笔迹）。飞行记录与挑战仍用旧键 dyna.flights / dyna.missions，旧存档照常读
export const LAST=4;                               // 四拍（0 起步 · 1 绕行 · 2 关引力 · 3 逃逸）走完后的「成果」
export const PHASES=["fly","write","ready"];      // 拍内三步：等飞 → 飞完了、手写区打开 → 写好了、「下一步」亮
const ESCAPE=Math.SQRT2;                          // 逃逸速度 = √2 ≈ 1.41 × 圆轨道速度（orbit.js 以圆轨道速度为 1）
const ORBIT=new Set(["circle","ellipse","wide","escape"]), KINDS=new Set(["hit",...ORBIT,"straight","return"]);

// 拍的状态机（纯函数，不改传入的对象）。flight：飞行结束 → 开手写；written：写好了 → 下一步亮；next / skip：进入下一拍。
// 在本阶段无效的事件原样返回（例如写好了之后再飞一次，不会退回手写）。走完四拍停在 LAST。
export function nextBeat({beat,phase},event){
  if(beat>=LAST)return {beat:LAST,phase:"ready"};
  if(event==="flight"&&phase==="fly")return {beat,phase:"write"};
  if(event==="written"&&phase==="write")return {beat,phase:"ready"};
  if((event==="next"&&phase==="ready")||event==="skip")return beat+1>=LAST?{beat:LAST,phase:"ready"}:{beat:beat+1,phase:"fly"};
  return {beat,phase};
}

// 这一拍里，什么样的飞行算「做完了这一步」：飞行结束就打开手写区。
// 起步：飞过就行（通常是落地）；绕行：没落地（圆 / 椭圆 / 远轨道 / 逃逸）；关引力：直线；逃逸：一去不回。
export const opensWriting=(beat,kind)=>beat===0?KINDS.has(kind):beat===1?ORBIT.has(kind):beat===2?kind==="straight":beat===3&&kind==="escape";
// 等飞时的「路标」（起点红圈 + 这一刻的虚线参考箭头）什么时候画：这一关还在等一次合格的飞行，且此刻没有正在播的飞行——
// 刚进这一关、上一支没成功落了地、笔正画着，都要看得见「这次画到哪里」；飞行播着、写与记下了的阶段不画。
export const guideShown=(phase,flight)=>phase==="fly"&&!(flight&&flight.elapsed<flight.duration);

// 每一拍、每个阶段该显示哪些控件（顺序 = 出场顺序）。控件在侧栏里按 data-step 藏着，走到哪拍到哪。
// 暂停 / 重放 / 清空记录：第 1 拍飞行之后；显示方向：第 2 拍写好后；地球引力：第 3 拍；进度条：第 4 拍逃逸之后；挑战与飞行记录：最后一拍之后。
export function controlsFor(beat,phase){
  const out=[];
  if(beat>0||phase!=="fly")out.push("flight");
  if(beat>1||(beat===1&&phase==="ready"))out.push("vectors");
  if(beat>=2)out.push("gravity");
  if(beat>3||(beat===3&&phase!=="fly"))out.push("time");
  if(beat>=LAST)out.push("results");
  return out;
}

// 老师的一句话：每拍每阶段只留一句（先做什么 → 结果 → 该写了 → 记下了）。只说事实与下一步，不表扬、不判对错。
// opts.flown：手上有没有可重放的飞行（第 3 拍的话要说准）；opts.gravity：引力开关现在开着没（第 4 拍要先把它打开）。
export function beatLead(beat,phase,say,{flown=true,gravity=true}={}){
  if(beat>=LAST)return say("四关都走过了。看看四项挑战和飞行记录，或者去下个实验。","All four steps are done. Review your challenges and flight log, or move on to the next experiment.");
  if(phase==="fly"){
    if(beat===2&&!flown)return say("关掉「地球引力」，再画一支箭。","Turn Gravity off, then draw an arrow.");
    if(beat===3&&!gravity)return say("先把「地球引力」打开，再画到更远的那支虚线箭头。","Turn Gravity back on, then draw to the farther dashed arrow.");
    return [
      say("从山顶向右画一支箭，抬笔就发射。","Draw an arrow to the right from the mountaintop. Lift your pen to launch."),
      say("这次画到虚线箭头的末端，看看会发生什么。","This time draw to the end of the dashed arrow and watch what happens."),
      say("关掉「地球引力」，同一支箭会再飞一次。","Turn Gravity off and the same arrow flies again."),
      say("这次画到更远的那支虚线箭头，长度大约是上一支的 1.4 倍。","This time draw to the farther dashed arrow, about 1.4 times as long as the last one.")][beat];
  }
  if(phase==="write")return [
    say("第一次飞行结束。猜一猜：它为什么会掉下来？写在下面。","The first flight is over. Guess: why does the ball fall? Write it below."),
    say("它绕着地球飞，没有落地。它一直在下落，为什么没落地？写在下面。","It circles Earth without landing. It is falling the whole time, so why doesn’t it land? Write it below."),
    say("没有引力，炮弹走直线。两次飞行，哪里不同？写在下面。","Without gravity the ball flies in a straight line. What is different between the two flights? Write it below."),
    say("它飞出去，不再回来。用一句话写下这一课你发现了什么。","It flies away and never comes back. Write one sentence about what you found in this lesson.")][beat];
  return [
    say("猜想记下了。点「下一步」，试试更长的箭头。","Your guess is noted. Tap Next and try a longer arrow."),
    say("记下了。可以勾选「显示方向」看看两根箭头，再点「下一步」。","Noted. Tick Vectors to see the two arrows, then tap Next."),
    say("记下了。点「下一步」，试着让炮弹一去不回。","Noted. Tap Next and try to send the ball away for good."),
    say("记下了。点「下一步」看看四项挑战和飞行记录。","Noted. Tap Next to see your challenges and flight log.")][beat];
}
// 手写区上方的问题（每拍一问）、写好后出的回执（只说「记下了」）、「下一步」没亮时旁边的一句说明
export const promptFor=(beat,say)=>[
  say("猜一猜：它为什么会掉下来？","Guess: why does it fall?"),
  say("它一直在下落，为什么没落地？","It is falling the whole time. Why doesn’t it land?"),
  say("两次飞行，哪里不同？","What is different between the two flights?"),
  say("用一句话写下：这一课你发现了什么？","In one sentence: what did you find in this lesson?")][beat]||"";
export const receiptFor=(beat,say)=>[
  say("✓ 你的猜想记下了。","✓ Your guess is noted."),
  say("✓ 你的解释记下了。","✓ Your explanation is noted."),
  say("✓ 你的比较记下了。","✓ Your comparison is noted."),
  say("✓ 你的总结记下了。","✓ Your summary is noted.")][beat]||"";
export const nextHint=(beat,phase,say)=>beat>=LAST||phase==="ready"?"":phase==="write"
  ?say("先在框里写几笔。","Write a few strokes in the box first.")
  :say("这一关飞过一次、写完，才能点「下一步」。","Fly once in this step and write, before Next lights up.");

// 读进度存档：坏存档 / 旧存档（没有这个键）/ 缺字段 / 字段类型不对，一律当新存档走，不抛错。
// 存档形如 {beat, phase, ink:[[],[],[],[]]}；ink 里空笔、坏点都丢掉（手写画布画不了它们）。
const cleanInk=strokes=>Array.isArray(strokes)?strokes.filter(st=>Array.isArray(st))
  .map(st=>st.filter(pt=>Array.isArray(pt)&&pt.length===2&&Number.isFinite(pt[0])&&Number.isFinite(pt[1])).map(pt=>[pt[0],pt[1]]))
  .filter(st=>st.length>0):[];
export function loadProgress(raw){
  const fresh=()=>({beat:0,phase:"fly",ink:[[],[],[],[]]});
  let s;
  try{s=typeof raw==="string"?JSON.parse(raw):raw}catch{return fresh()}
  if(!s||typeof s!=="object"||Array.isArray(s))return fresh();
  const beat=Number.isInteger(s.beat)&&s.beat>=0&&s.beat<=LAST?s.beat:0;
  return {beat,phase:beat>=LAST?"ready":PHASES.includes(s.phase)?s.phase:"fly",ink:[0,1,2,3].map(i=>cleanInk(s.ink&&Array.isArray(s.ink)?s.ink[i]:null))};
}

// 本课全部学习者可见文案（中英成对）。mountCannon 只从这里取字；测试用它在两种语言下各走一遍，锁住「都经 say()」与「英文零中文」。
export function copy(say){
  return {
    names:{
      hit:say("落地","Impact"),circle:say("圆轨道","Circular orbit"),ellipse:say("椭圆轨道","Ellipse"),
      wide:say("远轨道","Wide orbit"),escape:say("逃逸","Escape"),straight:say("直线飞行","Straight line"),return:say("将返回地面","Returns to Earth")
    },
    hints:{
      hit:say("轨迹碰到了地面。试试把箭头画得更长，沿水平方向发射。","The path meets the surface. Try a longer, horizontal arrow."),
      circle:say("你造出了一颗卫星！它在下落，地面也向下弯去。试着关掉引力。","You made a satellite! Earth curves away as it falls. Switch gravity off."),
      ellipse:say("它绕回来了！离地球越近，飞得越快。","It came back around. Notice how it speeds up near Earth."),
      wide:say("它飞出了画面，但仍受引力束缚，会沿椭圆轨道回来。","Out of view, but still bound. It will return on an ellipse."),
      escape:say("它有足够的速度逃离地球。引力仍在改变它的速度。","Fast enough to escape. Gravity is still changing its velocity."),
      straight:say("没有引力，它沿原方向匀速飞行。打开引力，用同一箭头再试。","With gravity off, velocity stays constant. Turn it on and compare."),
      return:say("它会落回地球，画面只展示了前一段。","It will hit Earth later. Only the first part is shown.")
    },
    tasks:[["hit",say("落地","Land")],["circle",say("绕行","Orbit")],["straight",say("关引力","No gravity")],["escape",say("逃逸","Escape")]],
    canvas:say("牛顿大炮画面：从山顶画一支箭，发射炮弹。用键盘时，按回车或空格，按虚线箭头的长度发射。","Newton’s cannon: draw an arrow from the mountaintop to launch. With a keyboard, press Enter or Space to launch at the dashed arrow’s length."),
    hand:say("手写区","Handwriting area"),erase:say("撤一笔","Undo stroke"),done:say("写好了","Done"),next:say("下一步","Next"),skip:say("先跳过这一步","Skip for now"),
    fallback:say("这节课还没存到这台设备上。联网打开一次，以后就能离线用。","This lesson isn’t saved on this device yet. Open it once online, and it will work offline."),
    explain:say("箭头越长，初速越大。画一条线就行，箭头会自动补上。","A longer line means a faster launch. The arrowhead is automatic."),
    speedLabel:say("初速 / 当地圆轨道速度","Initial speed / local circular speed"),
    saved:say("笔迹保存在这台设备的浏览器中。","Handwriting is saved in this browser."),
    shortStroke:say("画长一点，再松笔。","Draw a longer line and lift."),
    watch:say("看，炮弹走的是哪条线？","Watch the path of the cannonball."),
    scrub:say("打开「显示方向」。如果此刻引力消失，炮弹会沿哪根箭头飞？","Turn on vectors. If gravity disappeared now, which arrow would the ball follow?"),
    pause:say("暂停","Pause"),resume:say("继续","Resume"),replay:say("重放","Replay"),clear:say("清空记录","Clear flights"),
    gravity:say("地球引力","Gravity"),vectors:say("显示方向","Vectors"),scrubLabel:say("拖动查看飞行","Scrub flight"),
    nextExperiment:say("下个实验 · 拉远卫星 →","Next · Move the satellite →"),logTitle:say("飞行记录","Flight log"),
    emptyLog:say("试着留下三条不同的轨迹。","Try making three different paths."),
    footnote:say("点记录重放，虚线保留之前的轨迹。忽略空气阻力和地球自转，山高夸大，时间加速。","Tap a flight to replay. Dashes show earlier paths. No air drag or Earth spin; height exaggerated, time sped up."),
    start:say("从这里起笔","Start here"),tryLength:say("试试画到这里","Try this length"),
    thisLength:say("这次画到这里","This time, draw to here"),lastArrow:say("上一支到这里","Last arrow ended here"),
    earth:say("地球","Earth"),solid:say("实线 → 速度方向","Solid → velocity"),dashed:say("虚线 ⇢ 引力方向","Dashes ⇢ gravity")
  };
}

export async function mountCannon({$,say,eink}){
  // 手写区复用历史课的 paper / enoughInk（seminar.js）。动态加载：seminar.js 不在离线预缓存清单里，
  // 静态 import 会让预缓存闭包校验失败（test/pwa.test.mjs）；加载不到时与历史课同一句提示，不留空白。
  let hand;
  try{hand=await import("./seminar.js")}catch{
    $("board").innerHTML=`<section class="sheet"><p class="lead">${copy(say).fallback}</p></section>`;
    $("notes").replaceChildren();$("controls").replaceChildren();
    return;
  }
  const {enoughInk,paper}=hand, t=copy(say), {names,hints}=t;
  const ink="#203043", blue=eink?"#111":"#215987", red=eink?"#111":"#b9412e";
  let state=loadProgress(readKey(STORAGE));
  let records=readRecords(), completed=new Set(readMissions()), penSeen=false;
  const saveRecords=()=>writeKey("dyna.flights",JSON.stringify(records));
  const saveProgress=()=>writeKey(STORAGE,JSON.stringify({beat:state.beat,phase:state.phase,ink:state.ink}));
  function readRecords(){
    try{
      const list=JSON.parse(localStorage.getItem("dyna.flights")||"[]");
      return (Array.isArray(list)?list:[]).filter(r=>r&&Array.isArray(r.v)&&r.v.length===2&&r.v.every(Number.isFinite)).map(r=>({v:[r.v[0],r.v[1]],g:r.g!==false})).slice(0,4);
    }catch{return []}
  }
  function readMissions(){
    try{const m=JSON.parse(localStorage.getItem("dyna.missions")||"[]");return Array.isArray(m)?m.filter(k=>typeof k==="string"):[]}catch{return []}
  }
  // 纸面：一句话 → 画布 → 手写区 / 回执 / 「下一步」+「先跳过这一步」。控件与成果在侧栏，按拍揭示（data-step + hidden）。
  $("board").innerHTML=`<section class="sheet"><p class="lead" id="lead" aria-live="polite"></p></section>
    <canvas id="orbit" tabindex="0" role="img" aria-label="${t.canvas}"></canvas>
    <section class="sheet" id="foot" data-step="foot">
      <div class="writing" id="writing" hidden><div><strong id="writePrompt"></strong><span class="writing-tools"><button id="erase">${t.erase}</button><button id="done" class="primary" disabled>${t.done}</button></span></div>
      <canvas class="hand" id="hand" role="img" aria-label="${t.hand}"></canvas></div>
      <p class="receipt" id="receipt" aria-live="polite" tabindex="-1"></p>
      <p class="write-hint" id="nextHint"></p>
      <div class="stepnext" id="stepNext"><button id="nextInline" class="primary" disabled>${t.next}</button></div>
      <div class="links" id="skipRow" data-step="skip"><button class="link" id="skip">${t.skip}</button></div>
    </section>`;
  $("notes").innerHTML=`<p class="explain">${t.explain}</p>
    <div><small>${t.speedLabel}</small><div id="speed" class="metric">—</div></div>
    <p id="feedback" aria-live="polite"></p>
    <small>${t.saved}</small>`;
  $("controls").innerHTML=`<div class="row" id="stepFlight" data-step="flight" hidden><button id="pause"></button><button id="again">${t.replay}</button><button id="clear">${t.clear}</button></div>
    <div class="row choices" id="stepVectors" data-step="vectors" hidden><label><input type="checkbox" id="vectors">${t.vectors}</label></div>
    <div class="row choices" id="stepGravity" data-step="gravity" hidden><label><input type="checkbox" id="toggleGravity" checked>${t.gravity}</label></div>
    <input type="range" id="time" min="0" max="1000" value="0" aria-label="${t.scrubLabel}" data-step="time" hidden>
    <div id="stepResults" data-step="results" hidden><div id="challenges"></div>
      <a class="switch" href="#distance">${t.nextExperiment}</a>
      <h2>${t.logTitle}</h2><div id="history"></div>
      <p class="small">${t.footnote}</p></div>`;
  const canvas=$("orbit"), c=canvas.getContext("2d");
  const [ox,oy]=origin, R=184, cy=oy+R;
  const STEP={flight:$("stepFlight"),vectors:$("stepVectors"),gravity:$("stepGravity"),time:$("time"),results:$("stepResults")};
  let scale=1,dx=0,dy=0,pen=null,points=[],current=null,paused=false,frame=0,elapsed=0,lastTime=0,zoom=1;
  let handInk=null,redrawHand=null;
  const inked=new Set();
  const calm=()=>Boolean(eink)||matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pulse=el=>{if(calm())return;el.classList.remove("step-in");void el.offsetWidth;el.classList.add("step-in")};
  function missions(){
    $("challenges").innerHTML=t.tasks.map(([k,label])=>`<span class="${completed.has(k)?"passed":""}">${completed.has(k)?"✓":"○"} ${label}</span>`).join("");
  }
  const format=v=>Math.hypot(...v).toFixed(2)+" ×";
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(devicePixelRatio||1,2);
    canvas.width=Math.round(w*d); canvas.height=Math.round(h*d);
    scale=Math.min(w/800,h/720); dx=(w-scale*800)/2; dy=(h-scale*720)/2;
    c.setTransform(d*scale,0,0,d*scale,dx*d,dy*d);
    c.lineCap=c.lineJoin="round";
    draw();
  }
  function line(coords,color,width=2,dash=[]){
    c.beginPath();
    for(let i=0;i<coords.length;i++) c.lineTo(...coords[i]);
    c.strokeStyle=color;c.lineWidth=width;c.setLineDash(dash);c.stroke();c.setLineDash([]);
  }
  function dot(x,y,r,fill,border=ink,width=2){
    c.beginPath();c.arc(x,y,r,0,Math.PI*2);
    if(fill){c.fillStyle=fill;c.fill()}
    if(border){c.lineWidth=width;c.strokeStyle=border;c.stroke()}
  }
  function label(text,x,y,color=blue,size=21,align="center"){
    c.textAlign=align;c.font="600 "+size+"px Georgia, KaiTi, serif";c.fillStyle=color;c.fillText(text,x,y);
  }
  function shape(path,fill,stroke=ink,w=2){
    const p=new Path2D(path);c.fillStyle=fill;c.fill(p);c.strokeStyle=stroke;c.lineWidth=w;c.stroke(p);
  }
  function earth(){
    c.save(); c.translate(ox,cy);
    const r=R*surface;
    dot(0,0,r,eink?"white":"#e4eff4",blue,3);
    c.save();c.clip();
    c.strokeStyle=eink?"#aaa":"#bdd3df";c.lineWidth=1.3;
    for(const a of [-80,-40,0,40,80]){
      c.beginPath();c.ellipse(0,a,r,17,0,0,Math.PI*2);c.stroke();
    }
    for(const w of [53,101]){
      c.beginPath();c.ellipse(0,0,w,r,0,0,Math.PI*2);c.stroke();
    }
    const land=eink?"#ddd":"#b7cfc0";
    shape("M-133 -64 L-99 -113 -65 -117 -71 -91 -47 -94 -30 -73 -52 -53 -48 -36 -80 -23 -76 -5 -91 -16 -111 -23 -126 -48 Z M-76 -6 L-49 -5 -20 14 -28 32 -47 51 -61 92 -69 54 -84 22 Z M-9 -42 L-19 -55 -4 -69 35 -85 46 -76 102 -94 136 -46 110 -26 96 -33 79 2 60 -20 35 -24 22 -37 10 -33 Z M-14 -30 L19 -28 35 -6 53 1 38 20 29 53 12 69 1 38 -3 20 -27 13 -34 -9 Z M82 47 L113 37 122 64 102 78 73 70 Z",land,blue,1.8);
    c.restore();
    dot(0,0,4,ink,null);
    label(t.earth,0,108,blue,25);
    c.restore();
    shape("M355 246 L376 229 388 205 407 204 422 230 444 245 Q397 232 355 246Z","#fbf4de");
    for(let i=0;i<5;i++)line([[389+i*6,216+i*3],[374+i*6,234]],"#ac9472",1.6);
    c.save();c.translate(ox,oy);
    const v=pen!==null ? velocity(points) : current?.v;
    if(v)c.rotate(Math.atan2(v[1],v[0]));
    shape("M-42 -6 L0 -5 0 6 -42 9 Q-54 2 -42 -6Z",ink);
    line([[-6,-8],[-6,9]],"#a06131",4);
    dot(-29,11,11,"#e3c48b");dot(-29,11,3,ink);
    c.restore();
  }
  function arrow(v){
    const [x,y]=v, a=Math.atan2(y,x);
    c.save(); c.translate(ox,oy); c.rotate(a);
    const len=Math.hypot(x,y)*penUnit;
    line([[0,0],[len,0]],red,4);
    line([[len-16,-8],[len,0],[len-16,8]],red,4);
    c.restore();
  }
  // 虚线参考箭头：factor 倍圆轨道速度的长度（末端在发射点右 factor × penUnit 处，velocity() 恰好读出这个速度）
  // 路标的字在屏幕上至少 12px：画布跟着纸面宽度缩（手机竖屏只有桌面的四成大），字不能跟着缩到看不清
  const guideText=(n)=>Math.max(n,12/scale);
  function reference(factor,text){
    const end=ox+factor*penUnit;
    line([[ox+19,oy],[end,oy]],red,2.8,[8,8]);
    line([[end-15,oy-9],[end,oy],[end-15,oy+9]],red,3);
    label(text,end+8,oy-28,blue,guideText(18));
  }
  function track(path,n,old){
    c.beginPath();
    for(let i=0;i<=n;i++){
      const [x,y]=path[i];c.lineTo(ox+R*x,cy+R*y);
    }
    c.lineWidth=(old?2.3:3.7)/zoom;c.strokeStyle=old?(eink?"#888":"#8596a2"):red;
    if(old)c.setLineDash([7/zoom,8/zoom]);
    c.stroke();c.setLineDash([]);
  }
  function vector(x,y,angle,color,dashed){
    c.save();c.translate(x,y);c.rotate(angle);c.scale(1/zoom,1/zoom);
    line([[12,0],[85,0]],color,3,dashed?[8,5]:[]);
    line([[72,-6],[85,0],[72,6]],color,3);
    c.restore();
  }
  const cache=new Map();
  function result(rec){
    const key=JSON.stringify(rec);
    if(!cache.has(key)){
      if(cache.size>=8)cache.delete(cache.keys().next().value);
      cache.set(key,fly(rec.v,rec.g));
    }
    return cache.get(key);
  }
  function draw(){
    c.save();c.resetTransform();c.clearRect(0,0,canvas.width,canvas.height);c.restore();
    c.save();c.translate(ox,cy);c.scale(zoom,zoom);c.translate(-ox,-cy);
    for(const r of records){
      if(r===current?.rec)continue;
      const {path}=result(r); track(path,path.length-1,true);
    }
    earth();
    if(current){
      const i=Math.min(current.path.length-1,Math.floor(elapsed/current.duration*(current.path.length-1)));
      track(current.path,i,false);
      for(let j=0;j<i;j+=Math.max(8,Math.round(current.path.length/22))){
        const [x,y]=current.path[j];dot(ox+R*x,cy+R*y,3.2/zoom,blue,null);
      }
      const [x,y]=current.path[i];
      dot(ox+R*x,cy+R*y,8/zoom,ink,"white",2/zoom);
      if($("vectors").checked){
        const [a,b]=current.path[Math.max(0,i-1)], [u,v]=current.path[Math.min(i+1,current.path.length-1)];
        vector(ox+R*x,cy+R*y,Math.atan2(v-b,u-a),blue,false);
        if(current.rec.g)vector(ox+R*x,cy+R*y,Math.atan2(-y,-x),red,true);
        label(t.solid,ox,cy-312/zoom,blue,20/zoom);
        if(current.rec.g)label(t.dashed,ox,cy-283/zoom,red,20/zoom);
      }
    }
    // 等飞阶段路标常在（guideShown）：刚进这一关、上一支没成功、笔正画着，都看得见这一关的虚线参考箭头；手上没有飞行时也画
    const guideOn=!current||guideShown(state.phase,{elapsed,duration:current.duration});
    if(pen!==null){
      if(guideOn)guide();
      line(points,ink,2.7);
      const v=velocity(points);if(v)arrow(v);
    }else if(guideOn)guide();
    else{
      c.globalAlpha=.6;arrow(current.v);c.globalAlpha=1;
    }
    c.restore();
  }
  // 路标单独成函数：画着的时候（笔没抬）也要看得见「这次画到哪里」
  function guide(){
    // 第 1 拍只有起点红圈；第 2 拍起给出虚线参考箭头（末端 = 圆轨道速度）；第 4 拍换成 √2 倍的那支（= 逃逸速度），上一支的长度留一刻度
    dot(ox,oy,17,null,red,2.5);dot(ox,oy,5,red,null);
    label(t.start,ox,140,red,guideText(24));
    line([[ox,151],[ox,172]],red,1.8);
    if(state.beat===3){
      line([[ox+penUnit,oy-12],[ox+penUnit,oy+12]],blue,2.5);
      label(t.lastArrow,ox+penUnit,oy+44,blue,guideText(17));
      reference(ESCAPE,t.thisLength);
    }else if(state.beat>=1)reference(1,t.tryLength);
  }
  function updateButtons(){
    $("time").disabled=!current;
    $("time").value=current?1000*elapsed/current.duration:0;
    $("pause").disabled=!current||elapsed>=current.duration;
    $("pause").textContent=paused?t.resume:t.pause;
    $("again").disabled=!current&&!records.length;
    $("clear").disabled=!records.length;
  }
  function list(){
    $("history").replaceChildren();
    for(const rec of records){
      const b=document.createElement("button");
      b.innerHTML="<span>"+format(rec.v)+"</span><span>"+names[result(rec).kind]+"</span>";
      if(rec===current?.rec)b.className="active";
      b.onclick=()=>{$("toggleGravity").checked=rec.g;launch(rec,false)};
      $("history").append(b);
    }
    if(!records.length)$("history").textContent=t.emptyLog;
    updateButtons();
  }
  function tick(now){
    if(!current||paused)return;
    if(eink && lastTime && now-lastTime<125){frame=requestAnimationFrame(tick);return}
    elapsed=Math.min(current.duration,elapsed+(lastTime?Math.min(180,now-lastTime):16));
    lastTime=now;
    $("time").value=1000*elapsed/current.duration;
    const z=Math.min(1,elapsed/650);
    zoom=1+(current.target-1)*z*z*(3-2*z);
    draw();
    if(elapsed<current.duration)frame=requestAnimationFrame(tick);
    else {
      const k=current.kind;
      completed.add(["ellipse","wide"].includes(k)?"circle":k);
      writeKey("dyna.missions",JSON.stringify([...completed]));
      missions();
      $("feedback").textContent=hints[k];updateButtons();
      // 这一拍的飞行结束：该写了（手写区打开、「下一步」在旁边等）
      if(opensWriting(state.beat,k))advance("flight");
    }
  }
  function launch(rec,add=true){
    cancelAnimationFrame(frame);
    const {path,kind}=result(rec);
    let far=1;
    for(const [x,y] of path)far=Math.max(far,Math.hypot(x,y));
    current={rec,v:rec.v,path,kind,target:Math.min(1,1.68/far),
      duration:Math.max(900,Math.min(5500,path.length*3.1))};
    elapsed=lastTime=0;zoom=1;paused=false;
    $("speed").textContent=format(rec.v);
    $("feedback").textContent=t.watch;
    if(add){records=[rec,...records].slice(0,4);saveRecords()}
    list();draw();frame=requestAnimationFrame(tick);
  }
  function point(e){
    const box=canvas.getBoundingClientRect();
    return [(e.clientX-box.left-dx)/scale,(e.clientY-box.top-dy)/scale];
  }
  canvas.onpointerdown=e=>{
    if(e.pointerType==="pen")penSeen=true;
    if(pen!==null||e.button!==0||(penSeen&&e.pointerType==="touch"))return;
    const [px,py]=point(e);
    // Do not interpret a separately drawn arrowhead as another launch.
    if(current && Math.hypot(px-ox,py-(cy-zoom*R))>80 && Math.hypot(px-ox,py-oy)>80 && elapsed<750)return;
    e.preventDefault();pen=e.pointerId;canvas.setPointerCapture(pen);
    points=[point(e)];cancelAnimationFrame(frame);zoom=1;current=null;draw();
  };
  canvas.onpointermove=e=>{
    if(e.pointerId!==pen)return;
    points.push(point(e));
    const v=velocity(points);
    if(v)$("speed").textContent=format(v);
    draw();
  };
  // 只在正常松笔（pointerup）时提示「画长一点」；取消 / 丢失捕获（手掌压到、系统打断）悄悄收笔，不提示。
  function end(e){
    if(e.pointerId!==pen)return;
    if(e.type==="pointerup")points.push(point(e));
    const v=velocity(points);
    pen=null;points=[];
    if(e.type==="pointerup"&&v)launch({v,g:$("toggleGravity").checked});
    else{draw();list();if(e.type==="pointerup")$("feedback").textContent=t.shortStroke}
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=end;
  // 键盘发射：回车 / 空格 = 按虚线参考箭头的长度发射（第 4 拍是 √2 倍那支，所以只用键盘也能走到逃逸）
  canvas.onkeydown=e=>{
    if(e.key!=="Enter"&&e.key!==" ")return;
    e.preventDefault();
    launch({v:[state.beat===3?ESCAPE:1,0],g:$("toggleGravity").checked});
  };
  // ---- 逐步呈现：拍内三步（等飞 → 写 → 下一步亮）；控件按拍揭示；进度存进 dynabook.lesson.gravity ----
  function lead(){
    $("lead").textContent=beatLead(state.beat,state.phase,say,{flown:records.length>0||Boolean(current),gravity:$("toggleGravity").checked});
  }
  function syncWriting(){
    const ready=state.phase==="ready";
    $("done").disabled=!ready&&!enoughInk(handInk||[]);$("done").hidden=ready;
    $("erase").disabled=ready||!handInk?.length;
  }
  function syncFoot(animate){
    const {beat,phase}=state, last=beat>=LAST, open=!last&&phase!=="fly";
    document.body.dataset.beat=String(beat);document.body.dataset.phase=phase;document.body.dataset.writing=open?"1":"0";
    lead();
    $("foot").hidden=last;
    const opening=open&&$("writing").hidden;
    $("writing").hidden=!open;$("writing").classList.toggle("done",phase==="ready");
    $("receipt").textContent=phase==="ready"?receiptFor(beat,say):"";
    if(open){
      $("writePrompt").textContent=promptFor(beat,say);
      if(handInk!==state.ink[beat]){handInk=state.ink[beat];redrawHand=paper($("hand"),handInk,saveProgress,onInk)}
      if(opening&&animate){pulse($("writing"));$("writing").scrollIntoView?.({block:"nearest",behavior:"smooth"})}
    }
    syncWriting();
    $("nextInline").disabled=phase!=="ready";
    $("nextHint").textContent=nextHint(beat,phase,say);$("nextHint").hidden=!$("nextHint").textContent;
    $("stepNext").hidden=last;$("skipRow").hidden=last||phase==="ready";
  }
  function syncControls(animate){
    // 只揭示不收回：控件沿流程只增不减；刷新后已揭示的直接显示（不播动画）
    for(const name of controlsFor(state.beat,state.phase)){
      const el=STEP[name];
      if(el.hidden){el.hidden=false;if(animate){pulse(el);ix("reveal",{step:"gravity",slot:name})}}
    }
  }
  function onInk(){
    if(!inked.has(state.beat)){inked.add(state.beat);ix("ink_burst",{step:"gravity",slot:"p"+state.beat,strokes:1})}
    syncWriting();
  }
  // 推进一步：按状态机换成新的拍 / 阶段，存档，再把纸面与侧栏同步到新状态
  function advance(event,animate=true){
    const next=nextBeat(state,event);
    if(next.beat===state.beat&&next.phase===state.phase)return;
    const changed=next.beat!==state.beat;
    state={...next,ink:state.ink};saveProgress();
    if(changed)ix("step",{step:"gravity",slot:"b"+state.beat});
    syncFoot(animate);syncControls(animate);
    if(changed&&state.beat<LAST){
      // 新的一关从干净的纸面开始：上一段的画面与缩放收起（飞行记录仍在侧栏，「重放」照常可用），这一关的虚线参考箭头一进来就看得见；
      // 成果页不收——最后一支留在画面上
      cancelAnimationFrame(frame);current=null;elapsed=lastTime=0;zoom=1;paused=false;list();
    }
    if(changed){draw();if(!calm())globalThis.window?.scrollTo?.({top:0,behavior:"smooth"})}
  }
  $("done").onclick=()=>{
    if(state.phase!=="write"||!enoughInk(handInk||[]))return;
    ix("accept",{step:"gravity",slot:"p"+state.beat});
    advance("written");
    $("receipt").focus();   // 「写好了」随即隐藏，焦点挪到回执上，键盘用户不丢位置
  };
  $("erase").onclick=()=>{if(state.phase==="ready"||!handInk?.length)return;handInk.pop();saveProgress();redrawHand();syncWriting()};
  $("nextInline").onclick=()=>{if(state.phase==="ready")advance("next")};
  $("skip").onclick=()=>advance("skip");
  $("vectors").onchange=draw;
  $("toggleGravity").onchange=()=>{
    lead();
    const rec=current?.rec||records[0];
    if(rec)launch({v:rec.v,g:$("toggleGravity").checked});
  };
  $("time").oninput=e=>{
    if(!current)return;
    cancelAnimationFrame(frame);paused=true;
    elapsed=current.duration*Number(e.target.value)/1000;
    const z=Math.min(1,elapsed/650);
    zoom=1+(current.target-1)*z*z*(3-2*z);
    $("feedback").textContent=t.scrub;
    draw();updateButtons();
  };
  $("pause").onclick=()=>{
    paused=!paused;cancelAnimationFrame(frame);lastTime=0;updateButtons();
    if(!paused)frame=requestAnimationFrame(tick);
  };
  $("again").onclick=()=>launch(current?.rec||records[0],false);
  // 只清飞行记录；四项挑战的 ✓ 是课的成果，不清
  $("clear").onclick=()=>{
    cancelAnimationFrame(frame);current=null;records=[];zoom=1;paused=false;
    $("speed").textContent="—";$("feedback").textContent="";saveRecords();list();draw();lead();
  };
  function init(){
    missions();list();resize();syncFoot(false);syncControls(false);
  }
  new ResizeObserver(resize).observe(canvas);
  init();
}
// 存档读写：浏览器禁用存储或配额满了也不让课打不开
function readKey(key){try{return localStorage.getItem(key)}catch{return null}}
function writeKey(key,value){try{localStorage.setItem(key,value)}catch{}}
