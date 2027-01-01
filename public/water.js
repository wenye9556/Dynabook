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
  const cup=x=>`<g transform="translate(${x} 0)">
    <path fill="#dfedf9" d="M-149 217 Q-80 210 0 217 T149 217 V399 Q149 420 126 420 H-126 Q-149 420 -149 399Z"/>
    <path stroke="#203043" stroke-width="3" fill="none" d="M-149 158V399 Q-149 420 -126 420 H126 Q149 420 149 399 V158 M-149 217 Q-80 210 0 217 T149 217"/>
    <g id="liquid${x}"></g></g>`;
  return `<svg viewBox="0 0 800 466" class="diagram" id="bench">
   ${cup(201)}${cup(599)}
   <text x="201" y="456">A</text><text x="599" y="456">B</text>
   <g id="sample0"><circle r="48" fill="#f9fcff" stroke="#688697" stroke-dasharray="5 6"/>${crystalField(particleCount(12))}<text y="77">${s("食盐","Salt")}</text></g>
   <g id="sample1"><circle r="48" fill="#fff9ea" stroke="#b88e4a" stroke-dasharray="5 6"/>${oil}<text y="77">${s("油","Oil")}</text></g>
   </svg><div class="row"><button id="rinse" data-step="rinse" hidden>${s("换两杯清水","Fresh water")}</button><button id="testBoth" data-step="both" hidden>${s("同时放入","Drop both")}</button></div>
   <p class="result" id="benchNote" aria-live="polite"></p>`;
}
// onEvent（可选，r7/lesson-steps-chem）：把「盐入水 salt / 油入水 oil / 点了同时放入 both / 搅了油 stirOil」送出去，每步带 {cup}。
// 不传 onEvent 的调用方行为与返回值都不变；页面代码（solubility.js）只靠它决定何时揭示下一步。
export function mix({$,say:s,eink,onEvent}){
  const glasses=[201,599], contents=[new Set(),new Set()];
  let held,stir;
  const pos=(i,x,y)=>$("sample"+i).setAttribute("transform",`translate(${x} ${y})`);
  const note=text=>$("benchNote").textContent=text;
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
    const text=s("油暂时散成小滴，静置又聚到上层。分散成滴不等于溶解。","Oil disperses into drops and gathers again. Tiny droplets are still a separate phase.");
    // 不做动画时终态就是现在的样子（油膜在上、小滴不见），只更新说明
    if(!noMotion(eink)){
      slick.animate([{opacity:0},{opacity:0,offset:.68},{opacity:1}],{duration:2400});
      drops.forEach((d,j)=>{
        const delta=48+((j*53)%110);
        const t=`translate(${(j*83)%247-123}px,${210+delta}px)`;
        d.animate([{transform:"translate(0px,210px)",opacity:0},{transform:t,opacity:1,offset:.18},{transform:t,opacity:1,offset:.38},{transform:"translate(0px,210px)",opacity:0}],{duration:2400});
      });
    }
    note(text);
    onEvent?.("stirOil",{cup:i});
  }
  function add(i,kind){
    if(contents[i].has(kind)){
      if(kind===1)stirOil(i);
      else note(s("这杯已经放过盐。换杯清水再试。","This cup already contains salt. Try fresh water."));
      return;
    }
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
    note(contents[i].size===2?s("同一杯里，盐的离子散开了，油还在水面。试着用笔搅一搅。","The ions spread while oil stays on top. Stir with your pen."):
      kind?s("用笔在水里搅一搅，松笔后再看。","Stir with your pen, then let the water settle."):s("放大看，盐分成钠离子和氯离子。","Zoom in mentally. Salt separates into sodium and chloride ions."));
    onEvent?.(kind?"oil":"salt",{cup:i});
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
      }else if(stir>=0){
        if(contents[stir].has(1))stirOil(stir);
        else if(contents[stir].has(0)){
          // 不做动画时离子留在原位（抖动的终态），只更新说明
          if(!noMotion(eink))$("liquid"+glasses[stir]).querySelectorAll(".dissolve").forEach((el,i)=>{
            el.animate([{translate:"0 0"},{translate:`${Math.sin(i)*15}px ${Math.cos(i)*12}px`},{translate:"0 0"}],600);
          });
          note(s("搅过之后，离子依然分散在水中。","After stirring, ions remain distributed in water."));
        }else note(s("先把盐或油拖进水里。","Drag a sample into the water first."));
      }
    },
    cancel(){if(held>=0)pos(held,glasses[held],55)}
  });
  $("rinse").onclick=reset;
  $("testBoth").onclick=()=>{reset();add(0,0);add(1,1);onEvent?.("both")};
  reset();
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
  function move(cx,degrees){
    $("ring"+cx).style.transform="rotate("+degrees+"deg)";
    const correct=Math.cos(degrees*Math.PI/180)*(cx===175?1:-1)>.75;
    $("orientation").textContent=correct?
      (cx===175?s("氧端靠近 Na⁺，异号相吸。","Oxygen faces Na⁺. Opposite charges attract."):s("氢端靠近 Cl⁻，异号相吸。","Hydrogens face Cl⁻. Opposite charges attract.")):
      s("松笔后，水分子会转回更有利的朝向。","On release, water tends to turn to a more favorable orientation.");
    const ring=$("ring"+cx);
    clearTimeout(ring.timer);
    // 停一下再转回有利朝向；不做动画时不用过渡，直接到位
    ring.timer=setTimeout(()=>{ring.style.transition=noMotion(eink)?"none":"transform .5s";ring.style.transform="rotate("+(cx===175?0:180)+"deg)"},550);
  }
  gesture(svg,{begin(p){
    active=p.x<360?175:545;
    const ring=$("ring"+active);clearTimeout(ring.timer);ring.style.transition="none";
    angle=active===175?0:180;
  },move:rotate,finish(p){const turned=rotate(p);move(active,angle);if(turned)onEvent?.("turn",{cx:active})},cancel(){move(active,angle)}});
}
