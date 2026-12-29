import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {freshPage, speed, trace, localIntent, reading, nodeId, validPages, launch, prediction} from '../public/lesson-gravity.js';
import {createQueue} from '../public/lesson-save.js';
import {createLesson,lessonSave} from '../lib/lesson-store.mjs';
import {validateAnswer,validateTurn} from '../lib/lesson-reader.mjs';
import {exportBackup,importBackup} from '../lib/backup.mjs';

const book=()=>createLesson({id:'cp-book',title:'test',pages:[],pageIndex:0},{lessonSpec:{subject:'gravity',scriptVersion:'r1',createId:'new1'}});
const mark=(slot,id,n=202)=>({slot,id,t:'stroke',kind:'ink',who:'user',w:5,created:0,pts:[[...launch,.5],[launch[0]+n,launch[1],.5]]});
function example(){
  const b=book(),p=b.pages[0];
  p.step='reason'; p.items.push(mark('launch','s1'),mark('predict','s2'),mark('reason','s3'));
  p.words.reason='没有引力才绕';
  return b;
}
function payload(b){return {sessionId:b.dialogueLesson.sessionId,pages:structuredClone(b.pages),pageIndex:0,expectedRev:b.rev,rev:b.rev+1,saveId:'write-'+b.rev};}

test('G1 · 原墨坐标、水平初速档位、发射和预测分离',()=>{
  for(const [n,kind] of [[12,null],[101,'hit'],[202,'circle'],[262.6,'wide'],[303,'escape']]){
    const p=freshPage('p');p.items=[mark('launch','arrow',n),mark('predict','guess',303)];
    const v=speed(p);assert.equal(v && trace(v).kind,kind);
    if (v) assert.equal(trace(v,false).kind,'straight');
    assert.equal(prediction(p),'curvature');
    p.items[1].pts[1]=[475,400,.5];assert.equal(prediction(p),'horizontal');
    p.items[0].pts[0][0]=30;assert.equal(speed(p),null);
  }
});
test('G2 · 同轨相斥、同义、否定与疑问，不依赖答案关键词命中',()=>{
  const p=example().pages[0];
  for(const s of ['没有引力才绕','不受重力','no gravity','without gravity']) assert.equal(reading(p,s,'local').taskId,'draw_no_gravity');
  for(const s of ['引力一直改变方向','Gravity still acts','引力使速度转向']) assert.equal(reading(p,s,'local').taskId,'mark_two_velocities');
  for(const s of ['没有引力吗？','Does gravity still act?']) assert.equal(localIntent(s),'question');
  for(const s of ['不是因为没有引力','not without gravity','']) assert.equal(localIntent(s),'unclear');
  assert.equal(localIntent('合力为零'),'net_force_zero');
});
test('G2 · 引用、授权、字面原意、旧版本和多余模型字段必须逐项拦截',()=>{
  const b=example(),p=b.pages[0];
  const req={v:1,kind:'text',text:p.words.reason,consent:true,lang:'zh',turnId:'t',sessionId:b.dialogueLesson.sessionId,pageId:p.id,rev:0,refs:['s3']};
  assert.equal(validateTurn(b,req),p);
  for(const patch of [{consent:false},{pageId:'other'},{rev:1},{refs:['s2']},{refs:['s3','s4']},{text:''},{kind:'image',text:undefined,crop:'bad'}]) assert.throws(()=>validateTurn(b,{...req,...patch}));
  const answer={intent:'orbit_without_gravity',quote:p.words.reason};
  assert.equal(validateAnswer(p,req,answer).taskId,'draw_no_gravity');
  for(const patch of [{quote:'有引力'},{intent:'mastered'},{score:1},{taskId:'next'},{origin:'live'}]) assert.throws(()=>validateAnswer(p,req,{...answer,...patch}));
  assert.equal(validateAnswer(p,req,{...answer,intent:'gravity_turns_velocity'}).intent,'unclear');
});
test('G3 · 不允许无版、同版异文、回退、挟带授权、损坏角色、超出导入容量',()=>{
  const b=example(), a=payload(b),stored=lessonSave(b,a);
  assert.equal(lessonSave(stored,structuredClone(a)),stored);
  for(const patch of [{expectedRev:undefined},{saveId:'other'},{rev:0},{pages:book().pages},{consent:true},{sessionId:'another'}]) assert.throws(()=>lessonSave(stored,{...a,...patch}));
  const bad=payload(stored);bad.pages[0].items[0].who='ai';assert.throws(()=>lessonSave(stored,bad));
  const big=payload(stored);big.pages[0].items[2].pts=Array(250000).fill([1045.5,1034.5,.5]);
  assert.throws(()=>lessonSave(stored,big),{status:413});
});
test('G3 · 回执丢失重试同一保存，不能用第一次回执清除新笔',async()=>{
  const b=book(),sent=[],ops=[];
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const q=createQueue(b,()=>{},async(_,body)=>{
    sent.push(body);
    if (sent.length===1){await wait;throw Error('lost');}
    return {ok:true,rev:body.rev,saveId:body.saveId};
  },async op=>{ops.push(op);});
  q.mark();b.pages[0].items.push(mark('launch','x'));q.mark();release();
  assert.equal(await q.flush(),false);assert.ok(q.dirty);assert.deepEqual(ops,['put','put']);
  assert.equal(await q.retry(),true);assert.equal(sent[0],sent[1]);assert.equal(sent[2].pages[0].items.length,1);
  assert.equal(b.rev,2);assert.equal(q.dirty,false);assert.equal(ops.at(-1),'delete');
});
test('G3 · 已删除或异端冲突不自动重试，不覆盖待存笔迹',async()=>{
  for(const status of [404,409]){
    let count=0;const ops=[];const b=book();
    const q=createQueue(b,()=>{},async()=>{count++;throw {status};},async(type,d)=>{ops.push([type,d]);});
    q.mark();await q.flush();b.pages[0].items.push(mark('launch','y'));q.mark();await q.flush();
    assert.equal(q.blocked,'conflict');assert.equal(count,1);assert.equal(ops.at(-1)[1].pages[0].items[0].id,'y');
  }
});
test('G3 · 整本备份重导，保留原笔、题面、稳定引用与自评回执，导入不写新证据',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cp-backup-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const vaultDir=path.join(dir,'vault');fs.cpSync('vault',vaultDir,{recursive:true});
  const source={dataDir:path.join(dir,'a'),vaultDir},target={dataDir:path.join(dir,'b'),vaultDir};
  const b=example(),p=b.pages[0];p.step='done';p.words.test='切线';p.words.explain='加速度朝向地心';
  p.reading=reading(p,p.words.reason,'local');p.record={note:p.words.explain,rating:'getting_there',status:'saved'};
  b.pages.push(freshPage('try2',true));assert.equal(validPages(b.pages),true);
  const f=path.join(source.dataDir,'notebooks');fs.mkdirSync(f,{recursive:true});fs.writeFileSync(path.join(f,b.id+'.json'),JSON.stringify(b));
  const pkg=exportBackup(source);importBackup(pkg,target);const again=exportBackup(target);
  assert.deepEqual(again.notebooks,pkg.notebooks);assert.deepEqual(again.evidence,[]);
  assert.equal(nodeId,'phy.grav.mass_acceleration');
});
