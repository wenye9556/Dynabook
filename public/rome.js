import {republic,chronology,guessOptions} from "./republic.js";
import {hasArt,artEnabled,artSlotHTML} from "./rome/art-render.js";
// 有矢量数据且未用 ?romeart=0 回退 → 占位（由 seminar.js 渲染后统一 hydrateArt 挂载）；否则旧位图
function art(id,alt){
  if(hasArt(id)&&artEnabled())return artSlotHTML(id,alt);
  return `<img class="art" src="rome/${id}.${id[0]==="D"?"png":"jpg"}" alt="${alt}">`;
}
// 逐步呈现（r7/lesson-steps）：五页都声明 steps:true，由 seminar.js 的外壳按步揭示；每页代码只管「这一步做完，下一步是什么」。
// 文案（史实、拟写标注、提示与解释）一字不改，内容审计测试（test/content-history.test.mjs）照常锁定。
export function rome({state,save,render,$,say:s,shell}){
  const sh=shell||{};   // 内容测试不经外壳直接调用：逐步呈现的调用全部静默
  const causes=[
    [s("社会不平等","Inequality"),"D02",s("财富与土地集中，普通农民的困境加剧了社会矛盾。","Wealth and land concentrated in fewer hands. Small farmers faced mounting pressures.")],
    [s("军权个人化","Military power"),"D03",s("士兵的奖赏和土地越来越依赖将领。私人忠诚可能压过对共和国的忠诚。","Soldiers depended on commanders for rewards and land. Personal loyalty could outweigh loyalty to the Republic.")],
    [s("政治冲突","Political conflict"),"D04",s("竞争者诉诸威胁和暴力，协商与制度约束受到削弱。","Threats and violence undermined negotiation and institutional checks.")]
  ];
  const events=[
    [44,s("凯撒遇刺","Caesar assassinated"),"H02",s("刺杀者希望恢复共和秩序，权力之争仍在继续。","The conspirators hoped to restore the Republic. The struggle for power continued.")],
    [43,s("后三头同盟","Second Triumvirate"),"D05",s("屋大维、安东尼和雷必达结成政治同盟。西塞罗在这一年遇害。","Octavian, Antony and Lepidus formed an alliance. Cicero was killed that year.")],
    [31,s("亚克兴海战","Actium"),"H05",s("屋大维一方击败了安东尼和克娄巴特拉的军队。","Octavian’s forces defeated those of Antony and Cleopatra.")],
    [27,s("元首制","Principate"),"H06",s("屋大维获称奥古斯都，掌握主导权，部分共和制度继续存在。","Octavian received the title Augustus. Republican institutions remained, but he held dominant power.")]
  ];
  if(state.page===0)return {
    title:s("01 · 公元前 44 年，罗马","01 · Rome, 44 BCE"),
    ...republic({$,say:s,state,save,shell},causes),
    prompt:s("猜一猜，失去凯撒后，谁会掌权？","Who might hold power next?"),
    guide:s("划掉凯撒，共和国就能恢复吗？","Cross out Caesar. Does the Republic recover?"),
    explain:s("写下你的第一反应。最后一页会带回这段笔迹，看看你的解释发生了什么变化。","Write down your hunch. You’ll revisit this handwriting at the end."),
    steps:true};
  if(state.page===1)return {
    title:s("02 · 请教西塞罗","02 · Meet Cicero"),
    // 三个预设问题先藏起来（data-step）：学生先写下自己想问的，点「写好了」之后才出现
    // 「听他说」（data-speak）：用本机语音读西塞罗此刻的回答；本机没有语音就不出现（由外壳统一处理）
    html:`<div class="guest">${art("H03","Cicero")}<div><h2>${s("西塞罗","Cicero")}</h2><small>106–43 BCE</small>
      <div class="read-row"><p id="voice" aria-live="polite">${s("我们试着让不同机构分享权力。如果有人能带着军队进入政坛，谁还能约束他？","We tried to share power. Who could restrain a man who brought an army into politics?")}</p><button class="link" type="button" data-speak="#voice" aria-label="${s("听他说","Hear him")}" hidden>${s("听他说","Hear him")}</button></div></div></div>
      <small>${s("教学拟写，非史料原话。","Dramatized dialogue, not a quotation.")}</small>
      <div id="questions" class="row choices" data-step="questions" hidden><button>${s("谁制定法律？","Who passed laws?")}</button><button>${s("你害怕什么？","What did you fear?")}</button><button>${s("后来呢？","What came next?")}</button></div>
      <div data-step="institutions" hidden>${art("D01",s("元老院、执政官和公民大会","Senate, consuls and assemblies"))}</div>`,
    steps:true,
    init(){
      const replies=[
        s("公民大会可以投票表决法案。元老院影响很大，但罗马并非只有元老院说了算。","Citizens voted on bills in assemblies. The Senate had influence, yet it could not decide everything."),
        s("我担心人们用军队替代辩论。即使凯撒死了，带兵的人依然能威胁对手。","I feared that armies would replace debate. Even after Caesar died, commanders could threaten their rivals."),
        s("【本子旁白】西塞罗死于公元前 43 年。他无法见证后来的海战和元首制。去时间线查证吧。","Notebook guide · Cicero died in 43 BCE. He could not witness Actium or the Principate. Check the timeline.")];
      const askLine=s("你的问题更接近哪一个？点一个，听他怎么答。","Which of these is closest to your question? Tap one to hear his answer.");
      const afterAsk=s("他的话只到前 43 年。下一页看看，哪些问题在他死后还在。","His words stop in 43 BCE. On the next page, see which problems outlived him.");
      const buttons=[...$("questions").children];
      // 问到「谁制定法律」时，三机构的示意图才画出来（原来一进页面就和问题按钮一起摆着）
      buttons.forEach((b,i)=>b.onclick=()=>{
        buttons.forEach(el=>{el.classList.toggle("on",el===b);el.setAttribute?.("aria-pressed",String(el===b))});
        $("voice").textContent=replies[i];
        state.asked=i;save();
        if(i===0)sh.show?.("institutions",0.3);
        sh.next?.();sh.lead?.(afterAsk);
      });
      if(state.asked!=null){
        buttons[state.asked]?.classList.toggle("on",true);
        buttons[state.asked]?.setAttribute?.("aria-pressed","true");
        $("voice").textContent=replies[state.asked]||"";
        if(state.asked===0)sh.show?.("institutions");
        sh.next?.();
      }
      // 写之前先说给同桌听（只是教学提示：产品不录音、不做语音识别），接在引导句后面、同一段
      const sayFirst=s("先说给同桌听，再写下来。","Say it to your neighbour first, then write.");
      sh.lead?.(state.asked!=null?afterAsk:s("西塞罗，元老院的一员。先听他说一句，再写下你最想问他的问题。","Cicero, a senator. Hear him out, then write the question you most want to ask him.")+sayFirst);
      sh.write?.({prompt:s("你最想问他什么？","What would you ask him?"),receipt:s("✓ 你的问题记下了。","✓ Your question is noted."),
        onDone:()=>{sh.show?.("questions",0.2);sh.lead?.(state.asked!=null?afterAsk:askLine)}});
    },
    prompt:s("你最想问他什么？","What would you ask him?"),
    guide:s("谁能制约谁？","Who could check whom?"),
    explain:s("元老院、执政官和公民大会分担权力。西塞罗是共和制度的支持者，代表了当时的一种立场。","The Senate, consuls and assemblies shared power. Cicero defended republican institutions. His is one perspective."),
    steps:true};
  if(state.page===2){
    const index=state.factor||0;
    return {title:s("03 · 刺杀后依旧存在的问题","03 · What survived the assassination?"),
      html:`<div class="row choices">${causes.map(([name],i)=>`<button class="${index===i?"on":""}" data-factor="${i}">${name}</button>`).join("")}</div>
      ${art(causes[index][1],causes[index][0])}<p class="result">${causes[index][2]}</p>
      <p>${s("哪一条线索最直接支持这幅图？","Which clue most directly supports this diagram?")}</p>
      <div class="row choices" id="evidenceChoice">${[s("老兵向将领要土地","Veterans turn to generals for land"),s("政敌用暴力压制对方","Rivals intimidate opponents"),s("大地产扩张，小农失地","Estates grow, smallholders lose land")].map(t=>`<button>${t}</button>`).join("")}</div>
      <p id="reason" role="status"></p>`,
      steps:true,
      prompt:s("写两个关键词，用箭头连接它们。","Link two of your own keywords with an arrow."),
      guide:s("点开三幅图，找出它们之间的关系。","Explore the three images. How do these problems interact?"),
      explain:s("例如，争取土地的诉求如何影响士兵对将领的忠诚？这三幅图是一种常见的解释框架，各项压力起了多大作用，史家仍有争论。","How might the need for land affect soldiers’ loyalty to commanders? These diagrams show one common explanation; historians still debate how much each pressure mattered."),
      init(){
        const studied=state.studied||=[];
        // 找到第一条直接线索之后，手写区才出现（原来一进页面就摆着）
        const found=studied.length>=1;
        document.querySelectorAll("[data-factor]").forEach(b=>{
          if(studied.includes(+b.dataset.factor))b.textContent="✓ "+b.textContent;
          b.onclick=()=>{state.factor=+b.dataset.factor;save();render()};
        });
        [...$("evidenceChoice").children].forEach((b,i)=>b.onclick=()=>{
          const id=[1,2,0][i];
          if(id===index){
            if(!studied.includes(id)){studied.push(id);save();render()}
            $("reason").textContent=s("✓ 找到了最直接的线索。","✓ Direct match.")+" "+studied.length+" / 3";
          }else $("reason").textContent=s("有关联，但它更直接指向","Related, but it points more directly to ")+causes[id][0];
        });
        const doneLine=s("关键词记下了。下一页，把事件放回时间线。","Your keywords are noted. Next, place the events on the timeline.");
        sh.lead?.(sh.done?.()?doneLine:found?s("用两个关键词和一个箭头，把其中两幅图连起来。","Link two of the pictures with two keywords and an arrow."):s("一幅一幅点开看。哪一条线索最直接支持这幅图？","Open them one by one. Which clue most directly supports this picture?"));
        if(found)sh.write?.({prompt:s("写两个关键词，用箭头连接它们。","Link two of your own keywords with an arrow."),receipt:s("✓ 关键词和箭头记下了。","✓ Your keywords and arrow are noted."),onDone:()=>{sh.lead?.(doneLine);sh.next?.()}});
      }};
  }
  if(state.page===3){
    return {title:s("04 · 接下来的十七年","04 · The next seventeen years"),
      ...chronology({$,say:s,state,save,shell},events),
      steps:true,
      prompt:s("哪件事最能改变你的猜想？","Which event challenges your first idea?"),
      guide:s("把每件事拖到时间线上，看看权力去了哪里。","Place events on the timeline. Where did power go?"),
      explain:s("日期按公元前排列，数字越小，时间越晚。观察军队和政治权力由谁掌握。","BCE years count down. Track control of armies and political power.")};
  }
  const links=state.links||=[];
  const cards=causes.map(c=>c[0]).concat(s("内战与政治动荡","Civil wars and instability"),s("走向元首制","Towards the Principate"));
  const coords=[[135,52],[400,52],[665,52],[400,209],[400,347]];
  const count=links.length;
  const guideText=count===4?s("如果只去掉凯撒，哪些连线还在？","Remove Caesar. Which links remain?"):s("用笔把三个原因连向动荡，再从动荡连向结果。","Draw from each cause to instability, then from instability to the outcome.");
  // 回看：自己最初的猜想和关键词放在最上面（原来压在最底下），连线之后才写一句话
  const guess=guessOptions(s);
  const recall=[0,2].filter(i=>state.ink[i].length).map(i=>`<div class="recall"><small>${i===0?s("最初的猜想","First prediction"):s("我的关键词","My keywords")}${i===0&&state.guess!=null?" · "+s("你当时选的是","You chose then")+s("「"," “")+guess[state.guess]+s("」","”"):""}</small><canvas class="hand" data-hand="${i}"></canvas></div>`).join("");
  return {title:s("05 · 把原因连起来","05 · Connect the causes"),
    steps:true,
    html:`${recall}<svg viewBox="0 0 800 405" id="map">
      <defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5 0 10Z" fill="#215987"/></marker></defs>
      ${links.map(i=>`<path d="M${coords[i][0]} ${coords[i][1]+35} L400 ${coords[i===3?4:3][1]-37}" marker-end="url(#tip)" stroke="#215987" stroke-width="4"/>`).join("")}
      ${cards.map((label,i)=>`<g id="node${i}" transform="translate(${coords[i].join(" ")})"><rect x="${i<3?-119:-175}" y="-35" width="${i<3?238:350}" height="70" rx="10" stroke="#215987" fill="${links.includes(i)?"#e4f2ec":"#fffef9"}"/><text y="8" text-anchor="middle" fill="#203043" font-size="23">${label}</text></g>`).join("")}
      <path id="wire" stroke="#203043" stroke-width="3" fill="none"/></svg>
      <div class="row"><p id="count" class="result" aria-live="polite">${count} / 4</p><button id="unlink">${s("清除连线","Reset links")}</button></div>`,
    prompt:s("现在用一句话回答开头的问题。","Answer the opening question in one sentence."),
    guide:guideText,
    explain:s("连线表示促成因素。多种压力互相影响，元首制只是可能结果之一。","Arrows show contributing factors. These pressures interacted. The outcome was not inevitable."),
    init(){
      $("unlink").onclick=()=>{state.links=[];save();render()};
      const doneLine=s("写好了。可以把这份笔记打印出来，或存成 PDF。","All set. Print these notes or save them as a PDF.");
      // 连线之后手写区打开、还没写：多提醒半句「先说给同桌听」（只是教学提示，不录音、不做识别），接在引导句后面、同一段
      const sayFirst=s("先说给同桌听，再写下来。","Say it to your neighbour first, then write.");
      sh.lead?.(sh.done?.()?doneLine:guideText+(count?sayFirst:""));
      // 回看块的两块手写按「图片」报给读屏（名称按页算：第 1 页是最初的猜想，第 3 页是关键词）。
      // 画布的开标签被 test/lesson-steps.test.mjs 逐字锁定，所以在这里补属性而不改 HTML
      for(const el of globalThis.document?.querySelectorAll?.("[data-hand]")||[]){
        el.setAttribute?.("role","img");
        el.setAttribute?.("aria-label",+el.dataset.hand===0?s("最初的猜想（手写）","First prediction (handwritten)"):s("我的关键词（手写）","My keywords (handwritten)"));
      }
      // 连上第一条线之后手写区才出现；写完点「写好了」，「打印笔记」才亮
      if(count)sh.write?.({prompt:s("现在用一句话回答开头的问题。","Answer the opening question in one sentence."),receipt:s("✓ 你的回答记下了。","✓ Your answer is noted."),onDone:()=>{sh.lead?.(doneLine);sh.next?.("print")}});
      const map=$("map");
      let src=-1,pointer=null;   // src = 选中的原因 / 动荡（键盘选中，或指针正从哪个框拉线）；没选 = -1
      function point(e){
        const pt=map.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY;
        return pt.matrixTransform(map.getScreenCTM().inverse());
      }
      // 键盘等价（r7/lesson-keyboard-history）：五个框都是可聚焦的按钮（结果框只在选中了原因时才进 Tab 顺序）。
      // 原因 / 动荡上回车 / 空格 = 选中：框加粗、线头指到它该连的框、焦点挪过去；在那个框上回车 / 空格 = 连线，
      // 走与松手同一个 settle()，连上后焦点回到原因上；落在别的框上 = 与松手落在框外同一句话；Esc = 取消。
      // 连上的框 aria-pressed=true。指针手势的判定一字不改。
      const nodes=cards.map((_,i)=>$("node"+i)),targetOf=i=>i===3?4:3;   // 三个原因连向动荡，动荡连向元首制
      function sync(){
        nodes.forEach((g,i)=>{
          g.setAttribute?.("role","button");g.setAttribute?.("tabindex",i===4&&src<0?"-1":"0");
          if(i<4)g.setAttribute?.("aria-pressed",String(links.includes(i)));
          g.classList?.toggle("picked",i===src);
        });
        if(src<0)$("count").textContent=links.length+" / 4";
      }
      function clearPick(){src=-1;$("wire").removeAttribute("d");sync()}
      function cancelPick(){const from=src;clearPick();nodes[from]?.focus?.()}
      // 松手 / 回车确认都走这里：hit = 线的另一头落在该连的那个框里
      function settle(hit){
        const from=src;src=-1;$("wire").removeAttribute("d");
        if(!hit){sync();$("count").textContent=s("试着把线画进下一个框。","End inside the next box.");return}
        if(!links.includes(from))links.push(from);
        save();render();sync();
        return from;
      }
      nodes.forEach((g,i)=>g.addEventListener?.("keydown",e=>{
        if(e.key==="Escape"){if(src>=0){e.preventDefault?.();cancelPick()}return}
        if(e.key!=="Enter"&&e.key!==" ")return;
        if(src>=0){
          e.preventDefault?.();
          if(i===src)cancelPick();
          else{const from=settle(i===targetOf(src));if(from!=null)$("node"+from)?.focus?.()}
          return;
        }
        if(i===4)return;   // 结果框只是连线的另一头：没有选中原因时按了没反应
        e.preventDefault?.();
        src=i;
        $("wire").setAttribute("d","M"+coords[i].join(" ")+" L"+coords[targetOf(i)].join(" "));
        $("count").textContent=s("已选中「"+cards[i]+"」，回车连到「"+cards[targetOf(i)]+"」，Esc 取消。","Selected “"+cards[i]+"”. Press Enter to link it to “"+cards[targetOf(i)]+"”; Esc cancels.");
        sync();nodes[targetOf(i)].focus?.();
      }));
      sync();
      map.onpointerdown=e=>{
        if(pointer!==null)return;
        const {x,y}=point(e);
        const hit=coords.findIndex(([a,b],i)=>i<4&&Math.abs(x-a)<(i<3?120:175)&&Math.abs(y-b)<46);
        if(hit<0)return;
        if(src>=0)clearPick();   // 键盘正选着时又去拖：先取消（判定不变）
        src=hit;pointer=e.pointerId;map.setPointerCapture(pointer);
      };
      map.onpointermove=e=>{
        if(e.pointerId!==pointer)return;
        const p=point(e);$("wire").setAttribute("d","M"+coords[src].join(" ")+" L"+p.x+" "+p.y);
      };
      map.onpointerup=map.onpointercancel=map.onlostpointercapture=e=>{
        if(e.pointerId!==pointer)return;
        pointer=null;
        if(e.type!=="pointerup"){clearPick();return}
        const p=point(e),[a,b]=coords[src===3?4:3];
        settle(Math.abs(p.x-a)<185&&Math.abs(p.y-b)<54);
      };
    }};
}
