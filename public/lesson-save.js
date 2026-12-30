import {uid} from './lesson-gravity.js';

// 每个窗口单独留底；重开时只让本人主动恢复为副本，绝不把未确认的草稿覆盖到主机。
let db;
function database() {
  return db ||= new Promise((resolve,reject)=>{
    const req = indexedDB.open('dyna-lesson',1);
    req.onupgradeneeded = ()=>req.result.createObjectStore('drafts');
    req.onsuccess = ()=>resolve(req.result);
    req.onerror = req.onblocked = ()=>reject(new Error('drafts'));
  });
}
async function draftOp(method,...args) {
  const d = await database();
  return new Promise((resolve,reject)=>{
    const tx = d.transaction('drafts',method==='getAll'?'readonly':'readwrite');
    const req = tx.objectStore('drafts')[method](...args);
    tx.oncomplete = ()=>resolve(req.result);
    tx.onabort = tx.onerror = ()=>reject(tx.error);
  });
}
export const drafts = ()=>draftOp('getAll');
export const removeDraft = key=>draftOp('delete',key);
export async function request(path,body,method='POST',signal,headers={}) {
  const ctl=signal?null:new AbortController();
  const timer=ctl && setTimeout(()=>ctl.abort(),10000);
  try {
    const r = await fetch(path,{method,signal:signal||ctl.signal,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
    if (!r.ok) throw Object.assign(new Error('lesson'),{status:r.status});
    return await r.json();
  } finally {clearTimeout(timer);}
}
export function createQueue(book,notify,send=request,store=draftOp) {
  const key = book.id+':'+uid();
  let seq=0, confirmed=0, running=null, blocked='', pending=null, durable=0;
  const snapshot = ()=>({pages:book.pages,pageIndex:book.pageIndex});
  function mark() {
    const version = ++seq;
    const data = structuredClone(snapshot());
    store('put',{key,id:book.id,rev:book.rev,title:book.title,dialogueLesson:book.dialogueLesson,at:Date.now(),...data},key).then(()=>{
      durable = version;
      if (blocked && seq===version) notify(blocked,true);
    }).catch(()=>{if (confirmed<version) notify('memory',false);});
    if (!blocked) flush(); else notify(blocked,false);
  }
  async function drain() {
    while (confirmed<seq && !blocked) {
      // 回执丢失时先原样重试，包括同一个 saveId；新笔在下一份快照。
      pending ||= {version:seq,body:{sessionId:book.dialogueLesson.sessionId,expectedRev:book.rev,rev:book.rev+1,saveId:uid(),...structuredClone(snapshot())}};
      const {version,body} = pending;
      notify('saving');
      const ac = new AbortController(), timer = setTimeout(()=>ac.abort(),8000);
      try {
        const ack = await send('/api/notebooks/'+book.id,body,'PUT',ac.signal);
        if (!ack.ok || ack.saveId!==body.saveId || ack.rev!==body.rev) throw Error('ack');
        book.rev = ack.rev;
        confirmed = version;
        pending = null;
        if (seq===version) {
          store('delete',key).catch(()=>{});
          notify('saved');
        }
      } catch (err) {
        blocked = [409,404].includes(err.status)?'conflict':err.status===413?'large':'failed';
        notify(blocked,durable===seq);
      } finally { clearTimeout(timer); }
    }
    return confirmed===seq;
  }
  function flush() {
    if (!running) running = drain().finally(()=>{ running=null; if (!blocked && confirmed<seq) flush(); });
    return running;
  }
  return {mark,flush, retry(){blocked='';return flush();}, key,
    get dirty(){return seq!==confirmed;},get local(){return durable===seq;},get blocked(){return blocked;}};
}
