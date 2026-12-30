import {getLang} from './i18n.js';
import {engineFor} from './course-engine.js';
import {launch, radius, speed, trace, point, uid, freshPage, steps, ratings} from './lesson-gravity.js';
import {surface} from './orbit.js';
import {createQueue, request, drafts, removeDraft} from './lesson-save.js';
import {readBackLabel} from './read-back.js';
import { palette, text as drawText, pill as drawPill, panel as drawPanel, circle as drawCircle } from './sketch.js';
import {logInteraction} from './interaction-log.js';

const $ = id=>document.getElementById(id);
const L = (zh,en)=>getLang()==='en'?en:zh;
const title = ()=>L('共笔课 · 为什么能绕行？','Shared paper · Why orbit?');
const originName = k=>({live:L('在线读回','Online reading'),ink:L('本机识字','Local handwriting'),local:L('本机规则','Local rules'),manual:L('本人标义','My clarification')})[k];
const result = k=>({hit:L('落到地面','Hits Earth'),circle:L('圆轨道','Circular orbit'),ellipse:L('椭圆轨道','Ellipse'),wide:L('仍受束缚 · 只显示一段','Bound · partial view'),escape:L('逃逸 · 只显示一段','Escape · partial view'),return:L('将返回 · 只显示一段','Returns · partial view')})[k];
function button(parent,id,text,run,primary=false) {
  const b=document.createElement('button'); b.type='button'; b.id=id;
  b.className='btn'+(primary?' primary':''); b.textContent=text; b.onclick=run; parent.append(b); return b;
}
function text(parent,str) { const p=document.createElement('p'); p.textContent=str; parent.append(p); return p; }
function dialog(label) {
  // close 事件在下一轮才派发。立即移除旧窗口，避免同名按钮落在已关闭的窗口里。
  document.querySelectorAll('.cp-dialog:not([open])').forEach(el=>el.remove());
  const d=document.createElement('dialog'); d.className='dlg cp-dialog'; d.setAttribute('aria-label',label);
  const h=document.createElement('h3'); h.textContent=label; d.append(h);
  document.body.append(d); d.onclose=()=>d.remove(); d.showModal(); return d;
}
function closeButton(d) {button(d,'cpCancel',L('返回纸面','Back to paper'),()=>d.close());}

export function lessonShelf(open,fail) {
  // r3：三科完整课（六拍、同引擎、数据驱动）；r1 快速试写与 stage 两拍保留原入口。
  const entries=[['cpStart','gravity','r1'],['cpStage','gravity','stage'],['cpGravity','gravity','r3'],['cpHistory','history','r3'],['cpChemistry','chemistry','r3']];
  for (const [id,subject,scriptVersion] of entries) {
    let pending;
    $(id).onclick=async()=>{
      for(const [key] of entries) $(key).disabled=true;
      try {
        const engine=engineFor({subject,scriptVersion});
        const purpose=scriptVersion==='r1'?title():scriptVersion==='stage'?L('三分钟 · 同轨换理由','3 min · Same orbit, new reason'):engine.title(getLang());
        if(pending?.lang!==getLang()) pending={purpose,lang:getLang(),lessonSpec:{subject,scriptVersion,createId:uid()}};
        const b=await request('/api/notebooks',pending);
        pending=null; await open(b.id);
      } catch {fail();} finally {for(const [key] of entries) $(key).disabled=false;}
    };
  }
  let refreshId=0;
  const refresh=async()=>{
    const current=++refreshId;
    const tray=$('cpDrafts'); tray.replaceChildren();
    const list=await drafts().catch(()=>[]);
    if (current!==refreshId) return;
    for(const d of list) {
      const engine=engineFor(d.dialogueLesson);
      if (!engine || !engine.validPages(d.pages)) continue;
      const name=L('恢复为副本 · ','Restore a copy · ')+d.title+' · '+new Date(d.at).toLocaleString();
      const b=button(tray,'recover-'+d.key,name,async()=>{
        b.disabled=true;
        try {await copy(d,open);} catch {fail();} finally {b.disabled=false;}
      });
    }
  };
  return refresh;
}
async function copy(data,open) {
  const {subject,scriptVersion}=data.dialogueLesson || {subject:'gravity',scriptVersion:'r1'};
  const book=await request('/api/notebooks',{purpose:L('副本 · ','Copy · ')+data.title,lang:getLang(),lessonSpec:{subject,scriptVersion,createId:uid()}});
  const pages=data.pages.map(p=>({...p,id:uid(),record:null}));
  await request('/api/notebooks/'+book.id,{pages,pageIndex:data.pageIndex,expectedRev:0,rev:1,sessionId:book.dialogueLesson.sessionId,saveId:uid()},'PUT');
  await removeDraft(data.key).catch(()=>{});
  await open(book.id);
}

// 纸面上只铺底图与分步参照，原墨始终由既有 drawItem 最后绘制。（物理发射拍 P1 与旧 r2 物理页用这套画法）
function paint(c,p,colors) {
  const v=speed(p), stage=steps.indexOf(p.step), [x,y]=launch;
  const P=palette(), ink=colors.ai, accent=P.blue, faint=P.lineStrong;
  function line(pts,color=ink,w=4,dash=[]) {
    c.save(); c.strokeStyle=color; c.lineWidth=w; c.lineCap='round'; c.lineJoin='round'; c.setLineDash(dash);
    c.beginPath(); pts.forEach(([a,b],i)=>i?c.lineTo(a,b):c.moveTo(a,b)); c.stroke(); c.restore();
  }
  function label(str,a,b,size=36,color=ink,max=1080) { drawText(c,str,a,b,size,color,{maxW:max}); }
  function arrow(a,b,angle) {
    const at=(l,da=0)=>[a+l*Math.cos(angle+da),b+l*Math.sin(angle+da)];
    const tip=at(130); line([[a,b],tip],accent,5,[10,8]);
    line([at(105,-.12),tip,at(105,.12)],accent,5);
  }
  drawPill(c, L('教学示意 · 忽略阻力和自转','Model · no drag or rotation'), 46, 38, { size: 26, fg: P.paper, bg: accent, padX: 16, padY: 7 });
  drawText(c, L('01   牛顿大炮','01   Newton’s cannon'), 56, 122, 46, accent, { maxW: 560 });
  const cy=y+radius;
  drawCircle(c, x, cy, radius*surface, { fill: accent, fillAlpha: 0.14, stroke: accent, lw: 4 });
  line([[x-49,cy-radius*surface+6],[x,y],[x+49,cy-radius*surface+6]], ink, 4);
  for(let n=-4;n<=4;n++){
    const a=radius*surface, t=n*a/5, h=Math.sqrt(a*a-t*t);
    line([[x-h+8,cy+t],[x+h-8,cy+t]],faint,2);
  }
  drawText(c, L('地球','Earth'), x, cy+14, 40, accent, { align: 'center', maxW: 200 });
  drawCircle(c, x, y, 12, { fill: ink });
  if (stage<2) {
    line([[x,y],[x+425,y]],faint,3,[9,9]);
    for(const n of [1,2,3,4]) line([[x+n*101,y-11],[x+n*101,y+11]],ink,3);
    drawText(c, L('圆速刻度','Circular speed'), x+120, y-26, 31, ink, { maxW: 300 });
  }
  if (v) {
    drawPill(c, 'v₀ = '+v[0].toFixed(2)+' × '+L('圆速','circular speed'), 46, 140, { size: 30, fg: accent, bg: P.paper3, stroke: accent, padX: 16, padY: 8 });
    if (stage>=2) {
      const path=trace(v);
      c.save(); c.beginPath(); c.rect(22,112,1156,658); c.clip();
      line(path.line,ink,5,[16,13]); c.restore();
      label(L('虚线 · ','Dashed · ')+result(path.kind),52,797,36,ink,1040);
    }
    if (stage>=3 && p.reading?.taskId==='mark_two_velocities') {
      for(const [i,a] of [0.6,1.85].entries()) {
        const [u,w]=point([Math.sin(a),-Math.cos(a)]);
        drawCircle(c, u, w, 17, { fill: accent });
        drawText(c, i?'B':'A', u, w+9, 24, P.paper, { align: 'center' });
        if (stage>=4) arrow(u,w,a);
      }
    } else if (stage>=4 && p.beat!=='P1') {
      line([[x,y],[1100,y]],accent,5,[4,10]); label(L('合力为零','Zero net force'),850,148,32,accent,320);
    }
  }
  for (const [key,top,h,caption] of [['reason',830,320,L('我的理由','My reason')],['explain',1190,370,L('我现在想','Now I think')]]) {
    const active=p.step===key;
    drawPanel(c, 48, top, 1104, h, { fill: P.paper2, stroke: active?accent:faint, lw: active?4:2, r: 14, alpha: active?0.9:0.55 });
    drawPill(c, (active?'✎  ':'')+caption, 64, top+12, { size: 27, fg: active?P.paper:accent, bg: active?accent:P.paper3, stroke: active?accent:P.line, padX: 14, padY: 6 });
    const value=p.words[key];
    if (value && (key!=='reason'||!p.items.some(i=>i.slot==='reason'))) {
      c.save(); c.font="37px KaiTi, 'Segoe Print', serif";
      let str='',row=0;
      for(const ch of value) {
        if(c.measureText(str+ch).width>980){label(str,80,top+108+row*49,37,colors.user);str='';row++;}
        if(row>=5){str='…';break;} str+=ch;
      }
      if(row<5)label(str,80,top+108+row*49,37,colors.user);
      c.restore();
    }
  }
  // 读回上纸：确认之后，用黑笔在学生红字旁写「我读到：…」（标题行右侧，不盖住红字）。
  if (p.reading?.quote) label(readBackLabel(p.reading.quote,getLang()),600,879,28,colors.ai,540);
}
function crop(pg,draw) {
  const strokes=pg.items.filter(i=>i.slot==='reason'); let x=1200,y=1600,r=0,b=0;
  for(const s of strokes) for(const [a,h] of s.pts){x=Math.min(x,a); y=Math.min(y,h); r=Math.max(r,a); b=Math.max(b,h);}
  const scale=Math.min(1,1024/Math.max(r-x+32,b-y+32));
  const el=document.createElement('canvas'); el.width=Math.ceil((r-x+32)*scale); el.height=Math.ceil((b-y+32)*scale);
  const c=el.getContext('2d'); c.fillStyle=getComputedStyle(document.body).getPropertyValue('--white'); c.fillRect(0,0,el.width,el.height);
  c.scale(scale,scale); c.translate(16-x,16-y); strokes.forEach(s=>draw(c,s,true));
  return el.toDataURL('image/png');
}

export function mountPaper(book,{redraw,resize,draw,colors,leave,open,isWriting,onPhase}) {
  const pg=()=>book.pages[book.pageIndex];
  const tools=$('cpTools'), status=$('cpSave'), help=$('cpHelp'), message=$('cpMessage');
  let caps={}, alive=true, locked=false, generation=0, ctl=null, undoStack=[], redoStack=[], stepAt=Date.now(), inkLogged=new Set();
  const hintLevels=new Map();   // 每页已看到的提示层数（只在内存里，不写进页面存档）
  // 交互事件日志：只记过程（读 / 确认 / 改读 / 揭示 / 落笔），不存手写图像，不进证据账本。
  const ix=(kind,data={})=>logInteraction(kind,{notebookId:book.id,pageId:pg().id,slot:pg().step,step:pg().step,...data});
  const spec=book.dialogueLesson;
  const resolved=engineFor(spec);
  const engine=resolved||engineFor({subject:'gravity',scriptVersion:'r1'});   // 无法识别的旧本：按只读处理
  const course=engine.beats, stage=engine.stage;
  const readonly = spec.v!==1 || !resolved || !engine.validPages(book.pages);
  const clock=$('cpClock'), began=performance.now();
  clock.hidden=!stage;
  function tick(){
    const elapsed=Math.floor((performance.now()-began)/1000);
    clock.textContent=`${Math.floor(elapsed/60)}:${String(elapsed%60).padStart(2,'0')} / 3:00`;
  }
  const timer=stage&&!document.body.classList.contains('eink')?setInterval(tick,1000):null;
  const exportButton=button($('cpRecovery'),'cpExport',L('导出本页副本','Export page copy'),()=>{
    // 标准备份子集；换身份、不继承自评。过大时保留本页原始矢量并说明不能直接重导。
    const date=new Date().toISOString(), id=uid();
    const first=pg().reference?[freshPage(uid())]:[];
    const pages=course ? engine.freshPages(()=>uid()) : [...first,pg()];
    const pageIndex=course?book.pageIndex:first.length;
    pages[pageIndex]={...pg(),id:uid(),record:null};
    const notebook={id,title:L('副本 · ','Copy · ')+book.title,purpose:book.purpose,lang:getLang(),createdAt:date,updatedAt:date,
      rev:0,dialogueLesson:{...spec,sessionId:uid(),createId:uid()},pageIndex,
      pages,log:[],profileNotes:[],plan:null};
    const data=new Blob([JSON.stringify({schema:'dynabook-backup',version:1,notebooks:[notebook]})],{type:'application/json'});
    const link=document.createElement('a');link.href=URL.createObjectURL(data);link.download=`Dynabook-${id}.json`;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
    message.textContent=new Blob([JSON.stringify(notebook)]).size>4194304?L('这页超出恢复上限。请保留导出的原笔，暂时不要关闭。','This page is too large to restore. Keep the exported ink and leave this open.'):
      L('请确认下载完成。可在书架设置中恢复这一页。','Check your download. Restore this page in shelf settings.');
  });
  const queue=createQueue(book,(k,local)=>{
    if (!alive) return;
    status.textContent=({saving:L('正在保存…','Saving…'),saved:L('已保存','Saved'),failed:L('主机未保存','Not saved on host'),memory:L('仅在内存中','In memory only'),conflict:L('版本不同，未覆盖','Conflict · no overwrite'),large:L('本子太大，未保存','Too large to save')})[k]+(local?L(' · 设备有草稿',' · draft on device'):'');
    $('cpRecovery').hidden=!queue.blocked;
  });
  const invalidate=()=>{generation++; ctl?.abort(); ctl=null; message.textContent='';};
  function change(fn) {
    if (locked || readonly) return;
    invalidate(); fn(pg()); queue.mark(); show(); redraw();
  }
  function next(step) {const from=pg().step;change(p=>{p.step=step;undoStack=[];redoStack=[];});stepAt=Date.now();inkLogged.clear();if(from==='predict'&&step==='reason')ix('reveal',{step:'path'});else if(from==='test'&&step==='explain')ix('reveal',{step:'compare'});else if(step==='done'){const p=pg();const norm=s=>String(s||'').replace(/[\s，。、；：！？,.!?;:'"“”‘’]/g,'').toLowerCase();if(p.words.explain)ix('revision',{slot:'explain',action:'final',changed:norm(p.reading?.quote)!==norm(p.words.explain)});else ix('revision',{slot:'explain',action:'final'});}}
  function add(item,meta={}) {
    if (!canWrite()) return;
    const p=pg();
    item.slot=p.step; item.w=5;
    const first=Boolean(meta.pointerType)&&!inkLogged.has(p.id+':'+p.step);
    if(first)inkLogged.add(p.id+':'+p.step);
    change(()=>{p.items.push(item);undoStack.push(item);redoStack=[];});
    if(first)ix('ink_burst',{strokes:1,pointerType:meta.pointerType,firstStrokeMs:Date.now()-stepAt});
    if (p.step==='launch'&&!engine.speed(p)) message.textContent=L('请撤销，再从圆点向右画长一点，尽量水平。','Undo and draw a longer, level arrow from the dot.');
  }
  function canWrite(){ return alive && !readonly && !locked && pg().step!=='done'; }
  function undo(redo=false) {
    const src=redo?redoStack:undoStack;
    if (!canWrite() || !src.length || isWriting()) return;
    const item=src[src.length-1];
    change(p=>{const it=src.pop(); if (redo) p.items.push(it); else p.items=p.items.filter(i=>i.id!==it.id); (redo?undoStack:redoStack).push(it);});
    ix('revision',{slot:item?.slot,action:redo?'redo':'undo'});
  }
  function act(id,label,fn,strong=false) { return button(tools,id,label,()=>{if (!isWriting()&&!locked) fn();},strong); }
  function openEditor(value,accept,label) {
    const d=dialog(label); const input=document.createElement('textarea'); input.id='cpText'; input.maxLength=400;input.rows=4;input.value=value||'';input.setAttribute('aria-label',label);d.append(input);
    button(d,'cpApply',L('写到这里','Write here'),()=>{if(!input.value.trim())return;d.close();accept(input.value.trim());},true);
    closeButton(d);input.focus();
  }
  function writeWords() {
    const key=pg().step;
    openEditor(pg().words[key],value=>{change(p=>{p.words[key]=value;});ix('type',{slot:key,step:key,chars:value.length});},L('代笔 · 写在当前这格','Type in this space'));
  }
  function newAttempt() {
    if (book.pages.length>=32) return;
    change(()=>{book.pages.push(freshPage(uid(),true));book.pageIndex=book.pages.length-1;undoStack=[];redoStack=[];});stepAt=Date.now();inkLogged.clear();
  }
  function compare() {
    ix('compare');
    const d=dialog(course&&!stage?engine.title(getLang()):L('同一初速 · 对照我的两次解释','Same speed · compare my explanations'));
    for (const [i,p] of book.pages.entries()) {
      if (!p.reading) continue;
      text(d,`${i+1} · ${L('初稿','First draft')}（${originName(p.reading.origin)}）：${p.reading.quote}`);
      text(d,engine.taskText(p,getLang()));
      if(p.words.explain || p.items.some(i=>i.slot==='explain')) text(d,`${L('改稿','Revised')}：${p.words.explain || L('（见纸上后笔）','(see your marks on the paper)')}`);
    }
    closeButton(d);
  }
  // 鼠标 / 触屏路径：画完理由后不必打字，直接按意思选一条路；原笔保留，读回记为「本人标义」。
  function chooseMeaning() {
    const p=pg(), choices=engine.choices(p,getLang());
    const d=dialog(L('你这一笔想说的是哪一种意思？','Which meaning did your marks express?'));
    text(d,L('选一个最接近的；选完进入取证，原笔保留。','Pick the closest one; then you move to the evidence task. Your ink stays.'));
    for(const [k,v] of Object.entries(choices)) button(d,'cpPick-'+k,v,()=>{
      d.close(); ix('reading_confirm',{origin:'manual',intent:k,quote:v});
      change(page=>{page.reading=engine.reading(p,v,'manual',k);page.step='test';undoStack=[];redoStack=[];});
      stepAt=Date.now(); inkLogged.clear();
    }, k==='a');
    button(d,'cpManualWrite',L('都不对，我自己写','None of these — I’ll write it'),()=>{d.close();openEditor('',value=>{
      change(page=>{page.words.reason=value;});ix('reading_correct',{origin:'manual',quote:value});confirmReading(engine.reading(pg(),value,'manual'));
    },L('写出这一笔的原意','What did you mean here?'));});
    closeButton(d);
  }
  function confirmReading(r) {
    ix('read_result',{origin:r.origin,intent:r.intent,quote:r.quote});
    const d=dialog(originName(r.origin));
    text(d,L('我读成了：','I read: ')+r.quote);
    const choices=engine.choices(pg(),getLang());
    const hints=engine.hints(pg());
    const commit=c=>{d.close();ix('reading_confirm',{origin:c.origin,intent:c.intent,quote:c.quote});change(p=>{p.reading=c;p.step='test';undoStack=[];redoStack=[];});stepAt=Date.now();inkLogged.clear();};
    if(choices[r.intent]) {
      text(d,L('你的意思是：','Did you mean: ')+choices[r.intent]+'?');
      button(d,'cpConfirm',L('是，继续','Yes, continue'),()=>commit(r),true);
    } else {
      text(d,L('这是一句提问或意思不明确。请改读法，或亲自标出要检验的说法。','Is this a question? Clarify it or choose the claim you want to test.'));
      if(hints?.length) button(d,'cpUnclearHint',L('给一点提示','A small hint'),()=>{d.close();showHint();});
    }
    button(d,'cpCorrect',L('改读法','Correct reading'),()=>{d.close();openEditor(r.quote,value=>{
      change(p=>{p.words.reason=value;});ix('reading_correct',{origin:'manual',quote:value});confirmReading(engine.reading(pg(),value,'manual'));
    },L('只改读法，原笔保留','Correct the reading, keep the ink'));});
    for(const [k,v] of Object.entries(choices)) if(k!==r.intent) button(d,'cp-'+k,v,()=>{ix('reading_correct',{origin:'manual',intent:k,quote:r.quote});commit(engine.reading(pg(),r.quote,'manual',k));});
    closeButton(d);
  }
  // 阶梯提示：只给方向或示范第一步，不揭结论；每页最多两层，按层记进交互事件（不写页面存档）。
  function showHint() {
    const hints=engine.hints(pg()); if(!hints?.length) return;
    const id=pg().id; let level=hintLevels.get(id)||0;
    if(!level){level=1;hintLevels.set(id,level);ix('hint',{level});}
    const d=dialog(L('一点提示','A small hint'));
    const body=text(d,'');
    const more=button(d,'cpMoreHint',L('再提示一点','One more hint'),()=>{},true);
    const paint=()=>{
      body.textContent=hints[level-1][getLang()];
      const done=level>=hints.length;
      more.textContent=done?L('回到纸上写','Back to the paper'):L('再提示一点','One more hint');
      more.onclick=()=>{ if(done){d.close();return;} level++; hintLevels.set(id,level); ix('hint',{level}); paint(); };
    };
    paint(); closeButton(d);
  }
  async function read(kind,payload) {
    invalidate(); const token=generation,p=pg(); ctl=new AbortController();const {signal}=ctl;
    ix('read_request',{origin:kind});
    const timeout=setTimeout(()=>{if(token===generation){invalidate();show();message.textContent=L('没等到回应，请在本机继续。','No reply. Continue locally.');}},12000);
    show();
    try {
      if (!await queue.flush() || queue.dirty) throw Error();
      if (token!==generation) return;
      const body={v:1,kind,...payload,lang:getLang(),pageId:p.id,turnId:uid(),notebookId:book.id,rev:book.rev,sessionId:book.dialogueLesson.sessionId,refs:engine.focus(p).map(s=>s.id)};
      const reply=await request('/api/ai/lesson-turn',body,'POST',signal);
      if (token!==generation) return;
      if (reply.pageId!==p.id || reply.turnId!==body.turnId || reply.rev!==book.rev ||
          JSON.stringify(reply.candidate.refs)!==JSON.stringify(body.refs)) throw Error();
      ctl=null;show();confirmReading(reply.candidate);
    } catch {
      if (token!==generation) return;
      ctl=null; show();
      message.textContent = kind==='ink'
        ? L('没读清这笔字。点「我来标意思」选一个最接近的意思，原笔保留。','Could not read the ink. Tap “I’ll label it” to pick the closest meaning; your ink stays.')
        : L('没有读清。请用键盘写出原意，原笔保留。','Could not read it. Type your meaning; your ink stays.');
    } finally {clearTimeout(timeout);}
  }
  function preview() {
    const value=pg().words.reason;
    const d=dialog(L('只发送这一次？','Send just this once?'));
    text(d,L('只把下方作答与本题说明发给在线同桌。停止不能撤回已发送的内容。','Only this response and task description go to your online partner. Stopping cannot recall them.'));
    const card=engine.cardFor(pg());
    if(card) text(d,[card.ask,card.routes.a.name,card.routes.b.name].map(t=>t[getLang()]).join(' · '));
    const payload=value?{text:value}:{crop:crop(pg(),draw)};
    if(value) text(d,value);else {const img=new Image();img.src=payload.crop;img.alt=L('这次发送的笔迹','Marks to send');d.append(img);}
    button(d,'cpSend',L('同意，仅这次','Send once'),()=>{d.close();read(value?'text':'image',{...payload,consent:true});});
    closeButton(d);
  }
  function show() {
    onPhase?.();
    const p=pg(),k=p.step;
    $('notebook').dataset.readBack=p.reading?.quote?readBackLabel(p.reading.quote,getLang()):'';
    tools.replaceChildren();
    const lang=getLang(), card=engine.cardFor(p), hints=engine.hints(p), route=engine.route(p);
    if(stage) tick();
    const label=stage?L('演示 · 本机计算','Demo · local simulation'):course?(engine.beat(p.beat)?.title[lang]||engine.title(lang)):L('本机计算','Local simulation');
    $('cpOrigin').textContent=label+(p.reading?' · '+originName(p.reading.origin):'');
    $('cpEvidence').hidden=!route;
    $('cpEvidence').textContent=route?.evidence[lang]||'';
    $('cpUndo').disabled=!undoStack.length || locked; $('cpRedo').disabled=!redoStack.length || locked;
    $('cpPage').textContent=`${book.pageIndex+1} / ${book.pages.length}`;
    $('cpPrev').disabled=book.pageIndex===0||locked;$('cpNext').disabled=book.pageIndex===book.pages.length-1||locked;
    $('cpBack').disabled=locked;
    $('cpWords').textContent='';
    if(readonly){help.textContent=L('仅可查看，不能在此版本续写。','View only. This version cannot edit the lesson.');return;}
    const v=engine.speed(p);
    help.textContent=engine.prompt(p,lang);
    if((k==='reason' || k==='predict') && (!card||engine.physicsPaint(p))) help.textContent=(v?'v₀ = '+v[0].toFixed(2)+' × '+L('圆速','circular speed')+' · ':'')+help.textContent;
    if (ctl) {help.textContent=L('正在看这一次的理由…','Reading this reason…');act('cpStop',L('停止','Stop'),()=>{invalidate();show();});return;}
    if(k==='launch') {
      if(v){help.textContent=L('水平向右 · 初速为圆速的 ','Rightward · initial speed is ')+v[0].toFixed(2)+L(' 倍',' × circular speed');act('cpLock',L('画预测','Predict'),()=>next('predict'),true);}
      else if (!p.items.length) for(const n of [0.5,1,1.5]) act('cpSpeed'+n,n+' × '+L('圆速','circular speed'),()=>add({id:uid(),t:'stroke',who:'user',kind:'ink',created:Date.now(),pts:[[...launch,.5],[launch[0]+202*n,launch[1],.5]]}));
    } else if(k==='predict') {
      act('cpReveal',L('对照轨迹','Reveal path'),()=>next('reason'),true).disabled=!engine.hasInput(p);
    } else if(k==='reason') {
      if (!card && v?.[0]!==1) {
        help.textContent=result(trace(v).kind)+' · '+L('写下你看到的差别，再用圆速重试。','Note the difference. Try circular speed next.');
        act('cpCircle',L('另页用圆速','New page · circular speed'),newAttempt,true).disabled=!engine.hasInput(p);
      } else {
        if (engine.focus(p).length && !p.words.reason) act('cpManual',L('我来标意思','I’ll label it'),chooseMeaning);
        if(hints?.length) act('cpHint',L('给一点提示','A small hint'),showHint);
        act('cpRead',p.words.reason?L('核对意思','Check meaning'):L('本机读字','Read locally'),()=>{
          if (p.words.reason) confirmReading(engine.reading(p,p.words.reason,'local'));else read('ink',{});
        },true).disabled=!engine.hasInput(p);
        if(caps.online) act('cpPreview',L('预览后在线读','Preview for online reading'),preview).disabled=!engine.hasInput(p);
      }
    } else if(k==='test') {
      act('cpCheck',L('看看对照','Compare'),()=>next('explain'),true).disabled=!engine.hasInput(p);
      if(!engine.hasInput(p) && hints?.length) act('cpHint',L('给一点提示','A small hint'),showHint);
      if(!engine.hasInput(p)) act('cpRevise',L('改读法','Correct reading'),()=>confirmReading(p.reading));
    } else if (k==='explain') {
      act('cpFinish',L('收笔','Finish'),()=>next('done'),true).disabled=!engine.hasInput(p);
    } else {
      if(!course) act('cpAgain',L('同轨换理由','Same orbit, new reason'),newAttempt,true).disabled=book.pages.length>=32;
      else if(book.pageIndex+1<book.pages.length) act('cpContinue',stage?L('同轨换理由','Same orbit, new reason'):L('下一页','Next page'),()=>flip(1),true);
      act('cpCompare',L('看前后想法','Review reasons'),compare);
      if (!course && caps.record && p.record?.status!=='saved') act('cpRecord',L('自愿记自评','Self-assessment'),record);
      if (!p.record) act('cpResume',L('继续写','Keep writing'),()=>next('explain'));
    }
    if (!['launch','done'].includes(k)) act('cpType',L('键盘代笔','Type here'),writeWords);
    const entries=[[L('预测','Prediction'),p.words.predict],[L('初笔','First'),p.reading?.quote || p.words.reason],
      [L('检验','Test'),p.words.test],[L('后笔','Now'),p.words.explain]];
    for(const [name,value] of entries) if(value) text($('cpWords'),`${name} · ${value}`);
  }
  function record() {
    const p=pg();
    if (!p.words.explain) {message.textContent=L('请先继续写，用键盘写下你愿意记录的终句。','Keep writing and type the final sentence you want to record.');return;}
    const d=dialog(L('只记本人终句与自评','Record only my final words and self-assessment'));
    text(d,p.words.explain);text(d,L('记录会保留，不代表已掌握。只在这句话涉及该知识点时选择。','Records are retained, not proof of mastery. Select only if relevant.'));
    const check=document.createElement('input');check.type='checkbox'; const label=document.createElement('label');label.append(check,L(' 质量与加速度',' Mass and acceleration'));d.append(label);
    const select=document.createElement('select'); select.add(new Option(L('选择自评','Select a rating'),''));
    ratings.forEach((r,i)=>select.add(new Option([L('还不稳','Not yet'),L('有点懂了','Getting there'),L('能解释','I can explain')][i],r)));d.append(select);
    if(p.record){select.value=p.record.rating;check.checked=true;select.disabled=check.disabled=true;}
    const save=button(d,'cpConfirmRecord',L('确认记为自评','Confirm self-assessment'),async()=>{
      if (!check.checked || !select.value || locked) return;
      d.close(); locked=true; invalidate();
      p.record={note:p.words.explain.trim(),rating:select.value,status:'pending'}; queue.mark();show();
      try {
        if (!await queue.flush() || queue.dirty) throw Error();
        const stop=new AbortController();const timer=setTimeout(()=>stop.abort(),8000);
        const r=await request('/api/evidence/classroom',{notebookId:book.id,nodeId:engine.nodeId,turn:'cp:'+p.id,note:p.record.note,selfRating:p.record.rating},'POST',stop.signal,{'X-Lesson-Confirm':'1'}).finally(()=>clearTimeout(timer));
        if (!r.ok) throw Error();
        p.record.status='saved'; queue.mark(); message.textContent=r.duplicate?L('这次已记过。','Already recorded.'):L('已记为自评。','Self-assessment recorded.');
      } catch {message.textContent=L('未确认，请稍后手动重试。','Unconfirmed. Retry manually later.');}
      finally {locked=false;show();}
    });
    check.onchange=select.onchange=()=>{save.disabled=!check.checked||!select.value;};check.onchange();closeButton(d);
  }
  function flip(n){
    if (locked||isWriting()||!book.pages[book.pageIndex+n]) return;
    if(readonly){book.pageIndex+=n;stepAt=Date.now();inkLogged.clear();show();redraw();return;}
    change(()=>{book.pageIndex+=n;undoStack=pg().items.filter(i=>i.slot===pg().step);redoStack=[];});
    stepAt=Date.now();inkLogged.clear();ix('step',{step:pg().step,slot:pg().step});
  }
  $('cpPrev').onclick=()=>flip(-1);$('cpNext').onclick=()=>flip(1);
  $('cpUndo').onclick=()=>undo();$('cpRedo').onclick=()=>undo(true);
  $('cpRetry').onclick=()=>{if(!locked) queue.retry();};
  $('cpCopy').onclick=async()=>{
    if (locked||isWriting()||!queue.blocked) return;
    invalidate();locked=true;show();
    try {await copy({...book,key:queue.key},async id=>{leave();await open(id);});}
    catch {locked=false;show();message.textContent=L('副本没存好，请再试。','Copy not saved. Try again.');}
  };
  $('cpBack').onclick=async()=>{
    if (locked||isWriting())return;
    invalidate();locked=true;show();
    if (await queue.flush() && !queue.dirty) leave();
    else if (queue.local && confirm(L('主机还没保存。保留设备草稿，回到书架？稍后可恢复为副本。','Not saved on the host. Leave a draft on this device and return to the shelf? You can restore a copy later.'))) leave();
    else {locked=false;show();message.textContent=L('请先重试保存或另存副本。','Retry saving or make a copy first.');}
  };
  status.textContent=''; message.textContent='';$('cpRecovery').hidden=true;
  if(!readonly)undoStack=pg().items.filter(i=>i.slot===pg().step);
  show();
  fetch('/api/lesson-capabilities').then(r=>r.ok?r.json():{}).then(c=>{if(alive){caps=c;show();}}).catch(()=>{});
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>{if(alive)resize();}):null;
  observer?.observe($('stage'));
  return {paint:c=>{
    if(readonly)return;
    const p=pg();
    if(engine.physicsPaint(p)) paint(c,p,colors);
    else engine.paint(c,p,getLang(),colors);
  },add,canWrite,undo,readonly,
    phase(){return locked||ctl?'read':pg().step==='done'?'done':'write';},
    start(){if(ctl){invalidate();show();}},
    stop(){invalidate();show();},get dirty(){return queue.dirty;},
    destroy(){alive=false;document.querySelectorAll('.cp-dialog').forEach(el=>el.remove());clearInterval(timer);clock.hidden=true;exportButton.remove();invalidate();observer?.disconnect();for(const id of ['cpPrev','cpNext','cpUndo','cpRedo','cpBack','cpRetry','cpCopy'])$(id).onclick=null;tools.replaceChildren();$('notebook').dataset.readBack='';}
  };
}
