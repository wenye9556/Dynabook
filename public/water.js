import {gesture,clamp} from "./gesture.js";
// 手机窄屏（≤768px）粒子/晶体数量减半：只改绘制数量，不改判定逻辑与任何说明文字。
// 非浏览器环境（node 测试）没有 matchMedia，按桌面数量处理。
export const particleCount=n=>(typeof matchMedia==="function"&&matchMedia("(max-width:768px)").matches)?Math.ceil(n/2):n;
// 墨水屏（body.eink，页面会传进来；没传就直接看 body）与系统「减少动态效果」下不做动画：直接呈现终态，只更新说明文字。
// 这几处动画的终态都与起始相同（油滴散开又聚回、离子抖一下回到原位），所以不做动画也不会停在错误的画面上。
// 非浏览器环境（node 测试）没有 matchMedia，按平时处理。
const noMotion=eink=>!!eink||(typeof document!=="undefined"&&document.body.classList.contains("eink"))||(typeof matchMedia==="function"&&matchMedia("(prefers-reduced-motion: reduce)").matches);
// 食盐小碟里的晶体：桌面 12 颗（4 列 × 3 行）保持原样；手机 6 颗时排成 3 列 × 2 行并居中。
function crystalField(n){
  const cols=n<=6?3:4,rows=Math.ceil(n/cols);
  return Array.from({length:n},(_,i)=>`<rect x="${(i%cols)*16-cols*8}" y="${Math.floor(i/cols)*16-rows*8}" width="15" height="15" fill="#bdc9d6" stroke="#203043"/>`).join("");
}
const oil='<path d="M0 -34 Q-45 12 -17 24 Q0 36 17 24 Q45 12 0 -34" fill="#f9dc94" stroke="#684a27" stroke-width="2"/>';
export function bench(s){
  const cup=x=>`<g id="cup${x}" transform="translate(${x} 0)">
    <path fill="#dfedf9" d="M-149 217 Q-80 210 0 217 T149 217 V399 Q149 420 126 420 H-126 Q-149 420 -149 399Z"/>
    <path stroke="#203043" stroke-width="3" fill="none" d="M-149 158V399 Q-149 420 -126 420 H126 Q149 420 149 399 V158 M-149 217 Q-80 210 0 217 T149 217"/>
    <g id="liquid${x}"></g></g>`;
  return `<svg viewBox="0 0 800 466" class="diagram" id="bench">
   ${cup(201)}${cup(599)}
   <text x="201" y="456">A</text><text x="599" y="456">B</text>
   <g id="sample0"><circle r="48" fill="#f9fcff" stroke="#688697" stroke-dasharray="5 6"/>${crystalField(particleCount(12))}<text y="77">${s("食盐","Salt")}</text></g>
   <g id="sample1"><circle r="48" fill="#fff9ea" stroke="#b88e4a" stroke-dasharray="5 6"/>${oil}<text y="77">${s("油","Oil")}</text></g>
   </svg><div class="pick" id="pick" hidden><span id="pickName"></span><button id="pickA" aria-label="${s("放进 A 杯","Into beaker A")}">${s("放进 A 杯","Into beaker A")}</button><button id="pickB" aria-label="${s("放进 B 杯","Into beaker B")}">${s("放进 B 杯","Into beaker B")}</button></div>
   <div class="row"><button id="rinse" data-step="rinse" hidden>${s("换两杯清水","Fresh water")}</button><button id="testBoth" data-step="both" hidden>${s("同时放入","Drop both")}</button></div>
   <p class="result" id="benchNote" aria-live="polite"></p>`;
}
// onEvent（可选，r7/lesson-steps-chem）：把「盐入水 salt / 油入水 oil / 点了同时放入 both / 搅了油 stirOil」送出去，每步带 {cup}。
// 不传 onEvent 的调用方行为与返回值都不变；页面代码（solubility.js）只靠它决定何时揭示下一步。
// restore（可选，r7/lesson-keyboard-chem）：回到页面时按存档把桌面摆回去（见 putBack）；不传时一切照旧。
export function mix({$,say:s,eink,onEvent,restore}){
  const glasses=[201,599], contents=[new Set(),new Set()];
  let held,stir;
  const pos=(i,x,y)=>$("sample"+i).setAttribute("transform",`translate(${x} ${y})`);
  const note=text=>$("benchNote").textContent=text;
  const stirText=s("油暂时散成小滴，静置又聚到上层。分散成滴不等于溶解。","Oil disperses into drops and gathers again. Tiny droplets are still a separate phase.");
  function reset(){
    held=stir=null;
    glasses.forEach((x,i)=>{pos(i,x,55);contents[i].clear();$("liquid"+x).replaceChildren()});
    note(s("把上方的盐或油拖到任意杯中。","Drag salt or oil into either beaker."));
  }
  function stirOil(i){
    const glass=$("liquid"+glasses[i]);
    const slick=glass.querySelector(".slick");
    if(!slick)return;
    const drops=glass.querySelectorAll(".drop");
    slick.getAnimations().forEach(a=>a.cancel());
    drops.forEach(d=>d.getAnimations().forEach(a=>a.cancel()));
    // 不做动画时终态就是现在的样子（油膜在上、小滴不见），只更新说明
    if(!noMotion(eink)){
      slick.animate([{opacity:0},{opacity:0,offset:.68},{opacity:1}],{duration:2400});
      drops.forEach((d,j)=>{
        const delta=48+((j*53)%110);
        const t=`translate(${(j*83)%247-123}px,${210+delta}px)`;
        d.animate([{transform:"translate(0px,210px)",opacity:0},{transform:t,opacity:1,offset:.18},{transform:t,opacity:1,offset:.38},{transform:"translate(0px,210px)",opacity:0}],{duration:2400});
      });
    }
    note(stirText);
    onEvent?.("stirOil",{cup:i});
  }
  function add(i,kind){
    if(contents[i].has(kind)){
      if(kind===1)stirOil(i);
      else note(s("这杯已经放过盐。换杯清水再试。","This cup already contains salt. Try fresh water."));
      return;
    }
    place(i,kind);
    note(afterAdd(i));
    onEvent?.(kind?"oil":"salt",{cup:i});
  }
  // 说明文字按杯里此刻有的东西算：两样都有 / 只有油 / 只有盐（放进样品与复原桌面共用）
  const afterAdd=i=>contents[i].size===2?s("同一杯里，盐的离子散开了，油还在水面。试着用笔搅一搅。","The ions spread while oil stays on top. Stir with your pen."):
    contents[i].has(1)?s("用笔在水里搅一搅，松笔后再看。","Stir with your pen, then let the water settle."):s("放大看，盐分成钠离子和氯离子。","Zoom in mentally. Salt separates into sodium and chloride ions.");
  // 把盐 / 油画进杯里（离子或油膜）：只管画面；说明、事件与「已经放过」的提醒由 add() 管
  function place(i,kind){
    contents[i].add(kind);
    const glass=$("liquid"+glasses[i]);
    if(kind===0){
      const ions=particleCount(12),cols=ions<=6?3:4;
      // 离子标注保持 Na⁺ 与 Cl⁻ 1:1（NaCl 化学式）：偶数列用棋盘交错；奇数列（窄屏 3 列）若再加行偏移会变成 4:2，故不加。
      const tag=j=>(j+(cols%2?0:Math.floor(j/cols)))%2?"Cl⁻":"Na⁺";
      glass.insertAdjacentHTML("beforeend",Array.from({length:ions},(_,j)=>{
        const x=-101+(j%cols)*67+Math.sin(j*5)*6,y=255+Math.floor(j/cols)*62+Math.cos(j*3)*13;
        return `<g class="dissolve" style="--end:translate(${x}px,${y}px);--delay:${j*35}ms">
          <rect x="-7" y="-7" width="14" height="14" fill="#b3c2d1" stroke="#203043"/>
          <text y="6">${tag(j)}</text></g>`;
      }).join(""));
    }else{
      glass.insertAdjacentHTML("beforeend",'<ellipse class="slick" cy="210" rx="77" ry="13" fill="#f7d98b" stroke="#684a27" stroke-width="2"/>'+
        Array.from({length:particleCount(13)},(_,j)=>`<circle class="drop" r="${5+(j%5)}" fill="#f7d98b" stroke="#684a27" opacity="0"/>`).join(""));
    }
  }
  function cup(p){
    return glasses.findIndex(x=>Math.abs(p.x-x)<150&&p.y>155&&p.y<425);
  }
  gesture($("bench"),{
    begin(p){
      held=glasses.findIndex(x=>Math.hypot(x-p.x,55-p.y)<81);
      stir=cup(p);
      return held>=0||stir>=0;
    },
    move(p){
      if(held>=0)pos(held,clamp(p.x,38,762),clamp(p.y,38,400));
    },
    finish(p){
      if(held>=0){
        pos(held,glasses[held],55);
        if(cup(p)>=0)add(cup(p),held);
        else note(s("松笔时要落在杯口以内。","Release inside a beaker."));
      }else if(stir>=0)stirCup(stir);
    },
    cancel(){if(held>=0)pos(held,glasses[held],55)}
  });
  // 在一杯里搅一下（指针松笔与键盘回车都走这里）：有油 → 搅油；只有盐 → 离子抖一下（不做动画时留在原位），说明照常
  function stirCup(i){
    if(contents[i].has(1))stirOil(i);
    else if(contents[i].has(0)){
      if(!noMotion(eink))$("liquid"+glasses[i]).querySelectorAll(".dissolve").forEach((el,j)=>{
        el.animate([{translate:"0 0"},{translate:`${Math.sin(j)*15}px ${Math.cos(j)*12}px`},{translate:"0 0"}],600);
      });
      note(s("搅过之后，离子依然分散在水中。","After stirring, ions remain distributed in water."));
    }else note(s("先把盐或油拖进水里。","Drag a sample into the water first."));
  }
  // 键盘等价（r7/lesson-keyboard-chem）：两碟与两杯可聚焦。碟上回车 / 空格 = 烧杯下方出现一行「放进 A 杯 / 放进 B 杯」，
  // 焦点挪到第一个按钮，说明问「放进哪一杯」；选中 = 放进那杯，走与拖拽松手同一个 add()，焦点回到碟上；
  // Esc 收起、说明复原、焦点回到碟上，焦点离开这一行也收起。杯上回车 / 空格 = 在这杯里搅一下，走与划圈同一个 stirCup()。
  // 指针手势一字不改。
  const dishName=i=>i===0?s("食盐","Salt"):s("油","Oil");   // 行里的名字
  const dishLow=i=>i===0?s("食盐","the salt"):s("油","the oil");  // 句子里的说法（英文小写、带冠词）
  let chosen=-1,before="";
  const row=$("pick"),pickA=$("pickA"),pickB=$("pickB");
  const label=(b,letter)=>b.setAttribute?.("aria-label",s("把"+dishLow(chosen)+"放进 "+letter+" 杯","Put "+dishLow(chosen)+" into beaker "+letter));
  function closePick(){
    if(chosen<0)return;
    chosen=-1;row.hidden=true;note(before);
  }
  function openPick(i){
    closePick();chosen=i;before=$("benchNote").textContent;
    label(pickA,"A");label(pickB,"B");$("pickName").textContent=dishName(i);
    row.hidden=false;
    note(s("把"+dishLow(i)+"放进哪一杯？","Which beaker for "+dishLow(i)+"?"));
    pickA.focus?.();
  }
  const choose=cup=>{const i=chosen;closePick();add(cup,i);$("sample"+i).focus?.()};
  pickA.onclick=()=>choose(0);pickB.onclick=()=>choose(1);
  [pickA,pickB].forEach(b=>b.addEventListener?.("keydown",e=>{if(e.key==="Escape"){e.preventDefault?.();const i=chosen;closePick();$("sample"+i)?.focus?.()}}));
  row.addEventListener?.("focusout",e=>{if(!row.contains?.(e.relatedTarget))closePick()});
  [0,1].forEach(i=>{
    const dish=$("sample"+i);
    dish.setAttribute?.("role","button");dish.setAttribute?.("tabindex","0");
    dish.setAttribute?.("aria-label",s("把"+dishLow(i)+"放进杯里","Put "+dishLow(i)+" into a beaker"));
    dish.addEventListener?.("keydown",e=>{
      if(e.key!=="Enter"&&e.key!==" ")return;
      e.preventDefault?.();
      if(chosen===i)closePick();else openPick(i);
    });
  });
  glasses.forEach((x,i)=>{
    const beaker=$("cup"+x);
    beaker.setAttribute?.("role","button");beaker.setAttribute?.("tabindex","0");
    beaker.setAttribute?.("aria-label",s("在 "+(i?"B":"A")+" 杯里搅一搅","Stir beaker "+(i?"B":"A")));
    beaker.addEventListener?.("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault?.();stirCup(i)}});
  });
  $("rinse").onclick=reset;
  $("testBoth").onclick=()=>{reset();add(0,0);add(1,1);onEvent?.("both")};
  reset();
  if(restore)putBack(restore);
  // 复原桌面：按 [[杯, 样品], …] 静默放入——不送事件、不改存档；刚画进去的离子 / 油膜带着样式表里的入场动画，
  // 这里让它们直接停在终态。说明文字：搅过油用搅过的那句，否则用放入后该有的那句。
  function putBack({cups=[],stirred}){
    for(const [i,kind] of cups){
      place(i,kind);
      try{$("liquid"+glasses[i]).getAnimations?.({subtree:true}).forEach(a=>a.finish())}catch{}
    }
    if(stirred)note(stirText);
    else if(cups.length)note(afterAdd(cups.at(-1)[0]));
  }
}

// onEvent（可选）：松笔时真的转动过（不是点一下）才送出 "turn"，带 {cx}（175 = Na⁺ 侧，545 = Cl⁻ 侧）。不传时行为不变。
export function orient({$,say:s,eink,onEvent}){
  const svg=$("molecules");
  let active,angle;
  function rotate(p){
    const dx=p.x-active-108,dy=p.y-165;
    if(Math.hypot(dx,dy)<8)return false;
    angle=Math.atan2(dy,dx)*180/Math.PI;
    $("ring"+active).style.transform="rotate("+angle+"deg)";
    return true;
  }
  // 朝向判定句（氧端 / 氢端靠近离子 = 有利）：松笔时写在说明里，键盘转动时报给读屏
  function verdict(cx,degrees){
    const correct=Math.cos(degrees*Math.PI/180)*(cx===175?1:-1)>.75;
    return correct?
      (cx===175?s("氧端靠近 Na⁺，异号相吸。","Oxygen faces Na⁺. Opposite charges attract."):s("氢端靠近 Cl⁻，异号相吸。","Hydrogens face Cl⁻. Opposite charges attract.")):
      s("松笔后，水分子会转回更有利的朝向。","On release, water tends to turn to a more favorable orientation.");
  }
  // 读屏：虚线圈（滑杆）此刻的角度与朝向
  function tell(cx,degrees){
    const knob=$("turn"+cx);
    knob.setAttribute?.("aria-valuenow",String(((Math.round(degrees)%360)+360)%360));
    knob.setAttribute?.("aria-valuetext",verdict(cx,degrees));
  }
  function move(cx,degrees){
    $("ring"+cx).style.transform="rotate("+degrees+"deg)";
    $("orientation").textContent=verdict(cx,degrees);
    tell(cx,degrees);
    const ring=$("ring"+cx);
    clearTimeout(ring.timer);
    // 停一下再转回有利朝向；不做动画时不用过渡，直接到位
    ring.timer=setTimeout(()=>{ring.style.transition=noMotion(eink)?"none":"transform .5s";ring.style.transform="rotate("+(cx===175?0:180)+"deg)";tell(cx,cx===175?0:180)},550);
  }
  // 落笔 / 第一次按键 = 拿起：从这个圈此刻的静止角开始
  function start(cx){
    active=cx;
    const ring=$("ring"+active);clearTimeout(ring.timer);ring.style.transition="none";
    angle=active===175?0:180;
  }
  gesture(svg,{begin(p){start(p.x<360?175:545)},move:rotate,finish(p){const turned=rotate(p);move(active,angle);if(turned)onEvent?.("turn",{cx:active})},cancel(){move(active,angle)}});
  // 键盘等价（r7/lesson-keyboard-chem）：虚线圈可聚焦，是一个滑杆。← / → （或 ↑ / ↓）每按一下转 15°；
  // 回车 / 空格 = 松笔：转过才写判定句、才送 turn（与指针松笔同一段）；没转就回车不算（与点一下不算转过一致）；
  // Esc = 放回（与取消手势一样：写判定句、转回去，不送事件）。指针手势一字不改。
  let turned=false;
  [175,545].forEach(cx=>{
    const knob=$("turn"+cx);
    knob.setAttribute?.("tabindex","0");knob.setAttribute?.("role","slider");
    knob.setAttribute?.("aria-label",s("转动水分子","Turn the water molecule"));
    knob.setAttribute?.("aria-valuemin","0");knob.setAttribute?.("aria-valuemax","359");
    tell(cx,cx===175?0:180);
    knob.addEventListener?.("keydown",e=>{
      const step=e.key==="ArrowRight"||e.key==="ArrowDown"?15:e.key==="ArrowLeft"||e.key==="ArrowUp"?-15:0;
      if(e.key==="Escape"){e.preventDefault?.();if(turned){turned=false;move(cx,angle)}return}
      if(e.key==="Enter"||e.key===" "){
        e.preventDefault?.();
        if(turned){turned=false;move(cx,angle);onEvent?.("turn",{cx})}
        return;
      }
      if(!step)return;
      e.preventDefault?.();
      if(!turned)start(cx);   // 第一条按键：与落笔同一个起点
      turned=true;angle+=step;
      $("ring"+cx).style.transform="rotate("+angle+"deg)";
      tell(cx,angle);
    });
  });
}
