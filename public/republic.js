import {gesture,clamp} from "./gesture.js";
import {hasArt,artEnabled,artSVG,artSlotHTML,hydrateArt} from "./rome/art-render.js";

// 第 1 页写完猜想后的一次性点选（可选）：本机不认手写内容，学生点一下最接近的意思，末页回看时带回。
export const guessOptions=(s)=>[
  s("元老院会重新掌权","The Senate would take charge again"),
  s("带兵的将领会掌权","A general with an army would take power"),
  s("说不好","Hard to say")];

export function republic({$,say:s,state,save,shell},causes,events){
  const sh=shell||{};   // 内容测试不经外壳直接调用：逐步呈现的调用全部静默
  const bottom=s("权力如何重新分配？","Who takes power now?");
  const clues=[
    s("土地与财富的分配，会因一人离场而自动改变吗？","Did removing one man redistribute land and wealth?"),
    s("老兵仍需安置。谁能给他们土地和报酬？","Veterans still needed land. Who could reward them?"),
    s("元老院各派与将领的权力竞争还在继续。","Rival senators and commanders continued to compete.")
  ];
  const coords=[133,400,667];
  // 凯撒胸像：有矢量（H01）且未回退时，用嵌套矢量替换旧图（H01 为居中胸像，按圆形 bust 裁切放大铺满）
  const bust=hasArt("H01")&&artEnabled()
    ?artSVG("H01").replace(' class="art-svg"','').replace('preserveAspectRatio="xMidYMid meet"','preserveAspectRatio="xMidYMid slice"').replace(/^<svg /,'<svg x="310" y="23" width="180" height="195" ')
    :`<image href="rome/H01.jpg" x="310" y="23" width="180" height="195" preserveAspectRatio="xMidYMid slice" clip-path="url(#bust)"/>`;
  const painting=hasArt("H02")&&artEnabled()?artSlotHTML("H02","Caesar"):`<img class="art" src="rome/H02.jpg" alt="Caesar">`;
  // 逐步呈现（r7/lesson-steps）：进页面只有凯撒肖像和一句话；划过之后三张问题卡才逐个出现（data-step，外壳按步揭示）。
  // 「回到遇刺前」「查看后世画作」原是与问题卡同款的两个宽按钮，学生分不清哪个是学习内容、哪个是工具——
  // 改成划像之后才出现的小字链接（重划一次 / 看后人的画）。两处文案一字不改（内容审计测试锁定）。
  // 键盘可达（r7/lesson-steps-polish）：肖像是可聚焦的「按钮」（Enter / 空格 = 划一道）；问题卡的可聚焦属性在 init() 里补
  // （卡片的开标签被 test/lesson-steps.test.mjs 逐字锁定，不改 HTML）。
  const html=`<svg viewBox="0 0 800 447" class="diagram" id="puzzle">
    <defs><clipPath id="bust"><circle cx="400" cy="108" r="79"/></clipPath></defs>
    <g id="rays" stroke="#7e94a8" stroke-width="2" stroke-dasharray="6 5">
      ${coords.map(x=>`<path d="M400 169 L${x} 260"/>`).join("")}</g>
    <g id="person" tabindex="0" role="button" aria-label="${s("划掉凯撒","Strike out Caesar")}"><circle cx="400" cy="108" r="86" stroke="#203043" fill="#fffef9" stroke-width="2"/>
    <g id="portrait" clip-path="url(#bust)">${bust}</g>
    <text x="400" y="224">${s("凯撒","Caesar")}</text></g>
    <text id="year44" x="400" y="105">${s("公元前 44 年","44 BCE")}</text>
    <text id="after44" x="400" y="143">${s("凯撒遇刺","Caesar assassinated")}</text>
    ${coords.map((x,i)=>`<g id="cause${i}" class="cause" data-step="cause${i}"><rect x="${x-120}" y="257" width="240" height="70" rx="10" stroke="#215987" stroke-width="2" fill="#f4f8fb"/><text x="${x}" y="300">${causes[i][0]}</text></g>`).join("")}
    <g id="remaining"><path stroke="#b43d30" fill="none" stroke-width="2" d="M133 327 L315 385 M400 327V385 M667 327 L485 385"/><text x="400" y="420">${bottom}</text></g>
    <path id="cross" fill="none" stroke="#b43d30" stroke-width="6" stroke-linecap="round"/></svg>
    <p id="clue" class="result" aria-live="polite"></p>
    <div class="links" data-step="tools" hidden><button id="restore" class="link">${s("重划一次","Strike again")}</button><button id="compare" class="link">${s("后人是怎么画这一幕的？","How did later artists paint this?")}</button></div>
    <figure id="painting" hidden>${painting}<figcaption>${s("后世的艺术重构，不能当作现场记录。","A later reconstruction, not eyewitness evidence.")}</figcaption></figure>
    <div class="meaning" data-step="meaning" hidden><p>${s("你的猜想更接近哪一个？（可不选）","Which is closest to your guess? (optional)")}</p><div class="row choices" id="guessRow">${guessOptions(s).map(g=>`<button>${g}</button>`).join("")}</div></div>`;
  function init(){
    const svg=$("puzzle"),person=$("person"),cards=[0,1,2].map(i=>$("cause"+i));
    let start,stroke,hits,choice;
    // 键盘可达：Enter / 空格 = 用笔划一道（一条穿过肖像的红杠），走与手划同一个 strike()；键盘触发时焦点跟着挪到第一张卡
    const KEY_CROSS="M314 42 L400 104 L486 174";
    const press=(el,fn)=>el.addEventListener?.("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault?.();fn()}});
    // 肖像划过之后就不再是按钮（再按没有意义，读屏也不该再报一个按不动的按钮），「重划一次」之后恢复；卡片出来之后才进 Tab 顺序
    const strikeLabel=s("划掉凯撒","Strike out Caesar");
    const syncPerson=()=>{
      const on=!state.struck;
      person.setAttribute?.("tabindex",on?"0":"-1");
      if(on){person.setAttribute?.("role","button");person.setAttribute?.("aria-label",strikeLabel)}
      else{person.removeAttribute?.("role");person.removeAttribute?.("aria-label")}
    };
    cards.forEach((c,i)=>{c.setAttribute?.("role","button");c.setAttribute?.("tabindex",c.classList.contains("on")?"0":"-1");press(c,()=>choose(i))});
    press(person,()=>{if(!state.struck)strike(KEY_CROSS,true)});
    syncPerson();
    // 每一步只留一句老师的话：没划 → 划了没点卡 → 点了没写 → 写完了
    const line=()=>sh.lead?.(!state.struck
      ?s("用笔在凯撒的肖像上划一道，把他从这幅图里去掉。","Strike a line through Caesar's portrait: take him out of this picture.")
      :!state.sawCause?s("人没了，可这三件事一件也没消失。点开一项，看看它说的是什么。","He is gone, yet none of these three problems went with him. Tap one to see what it means.")
      :sh.done?.()?s("猜想记下了。带着它去问问当时的人。","Your guess is noted. Take it to someone who was there.")
      :s("猜一猜：失去凯撒后，谁会掌权？把第一反应写在下面。","Now guess: who holds power after Caesar? Write your first thought below."));
    // 看过一张卡之后手写区才出现；点「写好了」收下猜想，再给出「更接近哪一个」的点选和下一步
    const openGuess=()=>sh.write?.({
      prompt:s("猜一猜，失去凯撒后，谁会掌权？","Who might hold power next?"),
      receipt:s("✓ 你的猜想记下了。最后一页会带你回来看它。","✓ Your guess is noted. The last page will bring it back."),
      onDone:()=>{sh.show?.("meaning",0.3);sh.next?.("ask");line()}});
    const markGuess=()=>[...$("guessRow").children].forEach((b,j)=>{b.classList.toggle("on",j===state.guess);b.setAttribute?.("aria-pressed",String(j===state.guess))});
    const markChoice=i=>cards.forEach((c,j)=>{c.classList.toggle("chosen",j===i);c.setAttribute?.("aria-pressed",String(j===i))});
    function choose(i){
      state.factor=i;state.sawCause=true;save();
      markChoice(i);
      $("clue").textContent="✓ "+clues[i];
      openGuess();line();
    }
    // 划过肖像：学生画的那道红杠留在纸上（不再擦掉），肖像变淡、盖上年份；三张卡逐个出现，最后才是两个小链接
    function strike(path,keyboard){
      state.struck=true;state.cross=path;state.cardsOut=true;save();
      svg.classList.add("struck");$("cross").setAttribute("d",path);syncPerson();   // 键盘划的那道也要立刻上纸（手划的红杠在 move 里已经画了）
      cards.forEach(c=>c.setAttribute?.("tabindex","0"));
      ["cause0","cause1","cause2"].forEach((n,i)=>sh.show?.(n,i*0.4,keyboard&&i===0?{focus:true}:undefined));
      sh.show?.("tools",1.3);
      line();
    }
    svg.classList.toggle("struck",Boolean(state.struck));
    if(state.struck)$("cross").setAttribute("d",state.cross||"");
    if(state.sawCause&&state.factor!=null){
      markChoice(state.factor);
      $("clue").textContent="✓ "+clues[state.factor];
      openGuess();
    }
    line();
    gesture(svg,{
      begin(p){
        start=p;hits=false;stroke="M"+p.x+" "+p.y;
        // 卡片出来之后才认卡片上的点按（含「重划一次」之后：卡还在，仍可点）
        choice=state.cardsOut?coords.findIndex(x=>Math.abs(p.x-x)<121&&p.y>=250&&p.y<=340):-1;
      },
      move(p){
        if(choice!==-1||state.struck)return;
        stroke+=" L"+p.x+" "+p.y;
        if(Math.hypot(p.x-400,p.y-108)<76)hits=true;
        $("cross").setAttribute("d",stroke);
      },
      finish(p){
        if(choice!==-1){choose(choice);return}
        if(state.struck)return;
        const length=Math.hypot(p.x-start.x,p.y-start.y);
        const t=clamp(((400-start.x)*(p.x-start.x)+(108-start.y)*(p.y-start.y))/(length*length||1),0,1);
        const distance=Math.hypot(start.x+t*(p.x-start.x)-400,start.y+t*(p.y-start.y)-108);
        if(length>65&&(hits||distance<70))strike(stroke);
        else $("cross").setAttribute("d","");
      },cancel(){$("cross").setAttribute("d",state.struck?state.cross||"":"")}
    });
    // 「重划一次」：肖像恢复成可按的按钮；从键盘上点的（click 的 detail 为 0）把焦点送回肖像，接着就能按 Enter 再划
    $("restore").onclick=ev=>{state.struck=false;state.cross="";save();svg.classList.remove("struck");$("cross").setAttribute("d","");syncPerson();line();if(ev?.detail===0)person.focus?.()};
    $("compare").onclick=()=>{$("painting").hidden=!$("painting").hidden;hydrateArt($("painting"));$("compare").setAttribute?.("aria-expanded",String(!$("painting").hidden))};
    [...$("guessRow").children].forEach((b,i)=>b.onclick=()=>{state.guess=i;save();markGuess()});
    markGuess();
  }
  return {html,init};
}

export function chronology({$,say:s,state,save,shell},events){
  const sh=shell||{};
  const order=[2,0,3,1], slots=[103,301,499,697];
  const html=`<svg viewBox="0 0 800 252" class="diagram" id="chronology">
  <path d="M44 183 H758" stroke="#6a88a3" stroke-width="2" stroke-dasharray="5 5"/>
  ${slots.map((x,i)=>`<rect id="slot${i}" x="${x-91}" y="155" width="182" height="84" rx="7" fill="#fffef9" stroke="#215987" stroke-dasharray="5 5"/><text x="${x}" y="219">${s("前 "+events[i][0],events[i][0]+" BCE")}</text>`).join("")}
  ${order.map((i,j)=>`<g id="event${i}" transform="translate(${slots[j]} 54)">
    <rect x="-91" y="-40" width="182" height="80" rx="8" fill="#fff5df" stroke="#997648"/>
    <text style="font-size:19px" y="6">${s(events[i][1],["Assassination","Triumvirate","Actium","Principate"][i])}</text></g>`).join("")}
  </svg>
  <div class="row"><button id="shuffle">${s("重新排","Try again")}</button><button id="reveal">${s("查看顺序","Show order")}</button></div>
  <p id="dateHint" class="result" aria-live="polite"></p><div id="evidence"></div>`;
  function init(){
    const svg=$("chronology");
    const done=state.placed||=[];
    let index;
    // 放对第一件之后手写区才出现；写完「哪件事最能改变你的猜想」点「写好了」，下一步才亮
    const doneLine=s("记下了。带着这件事，去最后一页把原因连起来。","Noted. Take this event to the last page and connect the causes.");
    const line=()=>sh.lead?.(sh.done?.()&&done.length?doneLine:done.length?s("放对了一件，点它能看到证据。哪件事最能改变你的猜想？写在下面。","One is placed. Tap it to see the evidence. Which event challenges your first idea? Write it below."):s("把上方事件拖到对应的年份。","Drag each event onto its year."));
    const openWriting=()=>sh.write?.({prompt:s("哪件事最能改变你的猜想？","Which event challenges your first idea?"),receipt:s("✓ 记下了。","✓ Noted."),onDone:()=>{line();sh.next?.()}});
    function show(i){
      const [year,name,id,description]=events[i];
      const vector=hasArt(id)&&artEnabled();
      $("evidence").innerHTML=`<div class="guest">${vector?artSlotHTML(id,name):`<img class="art" src="rome/${id}.${id[0]==="D"?"png":"jpg"}" alt="${name}">`}<div><strong>${s("前 "+year+" 年",year+" BCE")} · ${name}</strong><p>${description}</p></div></div>`;
      hydrateArt($("evidence"));
    }
    function draw(){
      events.forEach((e,i)=>{
        const placed=done.includes(i), node=$("event"+i);
        node.setAttribute("transform",placed?`translate(${slots[i]} 142)`:`translate(${slots[order.indexOf(i)]} 54)`);
        node.classList.toggle("placed",placed);
      });
      $("dateHint").textContent=done.length===4?s("从左往右点事件，重看证据。","Tap each event to revisit the evidence."):
        s("把上方事件拖到对应的年份。","Drag an event to its date.")+"  "+done.length+" / 4";
      save();
    }
    // 键盘等价（r7/lesson-keyboard-history）：没放好的事件卡是可聚焦的按钮。回车 / 空格 = 拿起，卡落到年份槽上（从它此刻
    // 头顶上那一列开始）；← / → 在四个年份槽之间挪，脚下的槽加粗，提示区（aria-live）报出年份；回车 / 空格 = 放下，
    // 走与松手同一个 drop()：放对 → 证据 + 手写区，放错 → 回原处 + 早了 / 晚了的提示；Esc = 放回原处。
    // 放好的卡也能聚焦：回车 / 空格 = 重看证据（与点它相同）。指针手势的判定一字不改。
    let cursor=-1;   // 拿着时脚下的年份槽；没拿 = -1
    const carrying=()=>cursor>=0;
    function putBack(){
      cursor=-1;
      [0,1,2,3].forEach(k=>$("slot"+k).classList.toggle("here",false));
    }
    function carryTo(j){
      cursor=clamp(j,0,3);
      $("event"+index).setAttribute("transform",`translate(${slots[cursor]} 142)`);
      [0,1,2,3].forEach(k=>$("slot"+k).classList.toggle("here",k===cursor));
      $("dateHint").textContent=s("要放在前 "+events[cursor][0]+" 年。左右箭头换年份，回车放下，Esc 放回原处。","Place at "+events[cursor][0]+" BCE. Left and right arrows change the year, Enter places it, Esc puts it back.");
    }
    function pick(i){
      index=i;svg.append($("event"+i));   // 与拖拽一样：拿着的卡浮在最上层
      carryTo(order.indexOf(i));
      $("event"+i).focus?.();             // 挪到最上层会把焦点弄丢：拿起来之后焦点回到卡上，← / → / 回车 / Esc 都落在卡上
    }
    // 松手 / 回车放下都走这里：target = 落在哪个年份槽（-1 = 没落在槽上）
    function drop(target){
      putBack();
      if(target===index){done.push(index);draw();show(index);openWriting();line()}
      else{
        draw();
        if(target>=0)$("dateHint").textContent=index>target?s("这件事发生得更晚，再往右试试。","It happened later. Try further right."):s("这件事发生得更早，再往左试试。","It happened earlier. Try further left.");
      }
    }
    events.forEach((e,i)=>{
      const node=$("event"+i);
      node.setAttribute?.("role","button");node.setAttribute?.("tabindex","0");
      node.addEventListener?.("keydown",ev=>{
        if(carrying()){
          if(ev.key==="ArrowLeft"||ev.key==="ArrowRight"){ev.preventDefault?.();carryTo(cursor+(ev.key==="ArrowRight"?1:-1))}
          else if(ev.key==="Enter"||ev.key===" ")drop(cursor);
          else if(ev.key==="Escape"||ev.key==="Tab"){putBack();draw()}
          return;
        }
        if(ev.key!=="Enter"&&ev.key!==" ")return;
        ev.preventDefault?.();
        if(done.includes(i))show(i);else pick(i);
      });
    });
    draw();if(done.length)show(done.at(-1));
    line();if(done.length)openWriting();
    gesture(svg,{
      begin(p){
        const j=slots.findIndex(x=>Math.abs(p.x-x)<96);
        if(j<0)return false;
        if(p.y>100){if(done.includes(j))show(j);return false}
        index=order[j];if(done.includes(index))return false;
        if(carrying())putBack();   // 键盘正拿着时又去拖：先放下手里那张（判定不变）
        svg.append($("event"+index));
      },
      move(p){$("event"+index).setAttribute("transform",`translate(${clamp(p.x,91,709)} ${clamp(p.y,40,210)})`)},
      finish(p){drop(p.y>102?slots.findIndex(x=>Math.abs(p.x-x)<98):-1)},cancel:draw
    });
    $("shuffle").onclick=()=>{done.length=0;$("evidence").replaceChildren();draw();line()};
    $("reveal").onclick=()=>{done.splice(0,done.length,0,1,2,3);draw();show(0);openWriting();line()};
  }
  return {html,init};
}
