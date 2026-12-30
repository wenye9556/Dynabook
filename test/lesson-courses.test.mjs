import test from 'node:test';
import assert from 'node:assert/strict';
import {cards,sequence,lessonBeats} from '../public/lesson-cards.js';
import {reading,validPages,speed,trace,cardFor} from '../public/lesson-gravity.js';
import {createLesson,lessonSave} from '../lib/lesson-store.mjs';
import {validateTurn,validateAnswer,lessonPrompt} from '../lib/lesson-reader.mjs';

// Independent paraphrases, not the displayed choice labels. First two inputs must diverge.
const pairs={
  H1:['马上复兴','另一位将领','The Senate will rule','A general takes over'],
  H2:['谁能表决？','谁赢了亚克兴海战？','Who can vote?','Who won at Actium?'],
  H3:['土地牵动生计','暴力威胁协商','Land rights matter','Violence matters'],
  H4:['元老院还在','前31年胜利','Senate survived','Victory at Actium'],
  H5:['唯一的结局','可能是原因','The only outcome','It might change'],
  C1:['油轻才不溶','搅匀就溶','Oil floats','Stir it'],
  C2:['油消失了','油会重新分层','It vanished','The layers return'],
  C3:['液体沉底','界面不变','It sinks','The boundary stays'],
  C4:['盐不见了','有带电粒子','Salt is gone','There are particles'],
  C5:['外观就够了','要看分子','It looks clear','Check the molecules'],
  P1:['竖直落下','路越来越弯','Straight down','It bends'],
  P2:['没有引力才绕','引力改变方向','No gravity','Gravity still acts'],
  P3:['速度是切线方向','引力向地心','Velocity is tangent','The force is inward'],
  P4:['出屏就是逃逸','飞得快就没有引力','It left the frame','No gravity'],
  P5:['不受引力','一起下落','No gravity','They fall together']
};
function make(subject,scriptVersion='r2') {
  return createLesson({id:'book',pageIndex:0},{lessonSpec:{subject,scriptVersion,createId:'sample'}});
}
function save(b){return lessonSave(b,{sessionId:b.dialogueLesson.sessionId,expectedRev:b.rev,rev:b.rev+1,saveId:'s'+b.rev,pages:structuredClone(b.pages),pageIndex:b.pageIndex});}
for(const subject of Object.keys(sequence)) test(`G4 ${subject}: five pages, both languages, counterfactuals, empty input, save/reopen`,()=>{
  let book=make(subject);
  assert.deepEqual(book.pages.map(p=>p.beat),sequence[subject]);
  assert.equal(book.pages.length,5);
  for(let i=0;i<5;i++){
    book.pageIndex=i;
    const p=book.pages[i],card=cards[p.beat];
    if(p.beat==='P1'){
      p.items.push({id:'launch',t:'stroke',who:'user',kind:'ink',created:1,w:4,slot:'launch',pts:[[475,176,.5],[576,176,.5]]});
      p.words.predict='先猜';p.step='reason';
    }
    assert.equal(p.reading,null);
    for(const lang of ['zh','en']){
      assert.ok(card.ask[lang] && card.reflect[lang] && card.title[lang]);
      assert.notEqual(card.routes.a.task[lang],card.routes.b.task[lang]);
      assert.notEqual(card.routes.a.evidence[lang],card.routes.b.evidence[lang]);
      if(cardFor(p))assert.ok(lessonPrompt(p,lang).includes(card.ask[lang]));
    }
    const [a,b,enA,enB]=pairs[p.beat].map(s=>reading(p,s,'local'));
    assert.notEqual(a.taskId,b.taskId,p.beat);
    assert.equal(a.taskId,enA.taskId,p.beat);assert.equal(b.taskId,enB.taskId,p.beat);
    assert.equal(reading(p,'…','local').intent,'unclear');
    const req={v:1,kind:'local',notebookId:book.id,rev:book.rev,pageId:p.id,lang:'zh',sessionId:book.dialogueLesson.sessionId,turnId:'trial',refs:[],text:''};
    assert.throws(()=>validateTurn(book,req));
    p.words.reason=req.text=a.quote;
    assert.equal(validateTurn(book,req),p);
    assert.equal(validateAnswer(p,{...req,kind:'text'},{quote:a.quote,intent:a.intent}).taskId,a.taskId);
    assert.throws(()=>validateAnswer(p,req,{quote:'x',intent:'score'}));
    p.step='test';p.reading=a;
    assert.equal(validPages(book.pages,book.dialogueLesson),true);
    p.step='done';assert.throws(()=>save(book));
    p.words.test='标一处证据';p.words.explain='我的限定';book=save(book);
    assert.equal(book.pages[i].reading.taskId,a.taskId);
  }
  assert.equal(book.pages.every(p=>p.record===null),true);
  book.pages[0].reading.taskId='other';assert.throws(()=>save(book));
});
test('G4: incompatible subjects, mixed schemas and cross-subject notes are rejected',()=>{
  assert.throws(()=>make('chemistry','stage'));assert.throws(()=>make('toString'));
  const h=make('history');h.pages[0]=make('chemistry').pages[0];assert.throws(()=>save(h));
  assert.equal(validPages(make('gravity').pages),false);
  assert.equal(lessonBeats({subject:'gravity',scriptVersion:'unknown'}),null);
  assert.equal(Object.keys(cards).length,15);
});
test('G4: historical witness boundary, chemistry assumptions and physical cutoff',()=>{
  assert.match(cards.H2.routes.a.evidence.zh,/拟写.*非史料原话/);
  assert.match(cards.H2.routes.b.evidence.zh,/前 43 年.*前 31 年/);
  assert.match(cards.H1.routes.a.evidence.zh,/前 43 年.*五年/);
  assert.match(cards.C1.routes.a.evidence.zh,/思想实验.*不互溶/);
  assert.match(cards.C1.routes.b.evidence.zh,/不加乳化剂.*静置/);
  assert.match(cards.C5.routes.a.evidence.zh,/油滴/);
  assert.equal(trace([1.3,0]).kind,'wide');assert.equal(trace([1.5,0]).kind,'escape');
});
test('G5: two isolated attempts, same geometry, no evidence records',()=>{
  const b=make('gravity','stage'),[p,q]=b.pages;
  assert.notEqual(p.id,q.id);assert.deepEqual(speed(p),speed(q));assert.deepEqual(speed(p),[1,0]);
  p.words.reason='没有引力';p.reading=reading(p,p.words.reason,'local');p.step='test';
  assert.deepEqual(q.words,{});assert.equal(q.reading,null);assert.equal(q.items.length,0);
  q.words.reason='引力一直改变方向';q.reading=reading(q,q.words.reason,'local');q.step='test';
  assert.deepEqual(save(b).pages.map(x=>x.reading.taskId),['draw_no_gravity','mark_two_velocities']);
  q.record={status:'pending',note:'no',rating:'explain'};assert.throws(()=>save(b));
});
