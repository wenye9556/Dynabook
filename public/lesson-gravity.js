// 高中物理必修第二册第七章：中心引力、圆周运动。GM=r=1，v圆=1；忽略阻力和自转。
// 与牛顿大炮共用 orbit.js。无引力对照只从同一发射点重发，不模拟中途撤力。
import { velocity, fly } from './orbit.js';
import { classify, getCard, lessonBeats } from './lesson-cards.js';

export const launch = [475, 176];
export const radius = 278;
export const steps = ['launch','predict','reason','test','explain','done'];
export const tasks = {
  orbit_without_gravity: 'draw_no_gravity',
  gravity_turns_velocity: 'mark_two_velocities',
  net_force_zero: 'predict_zero_net_force',
  question: 'confirm_question', unclear: 'confirm_object'
};
export const ratings = ['not_yet','getting_there','explain'];
export const nodeId = 'phy.grav.mass_acceleration';
export const idOK = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(x);
export const uid = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), x => x.toString(16).padStart(8,'0')).join('');
export function freshPage(id, reference = false) {
  return {id, items:[], step:reference ? 'reason':'launch', reference, words:{}, reading:null, record:null};
}
export function coursePages(spec,makeId=uid) {
  const beats=lessonBeats(spec);
  return beats ? beats.map(beat=>({...freshPage(makeId(),beat!=='P1'),beat})) : [freshPage(makeId())];
}
export function speed(pg) {
  if (pg.reference) return [1,0];
  const s = pg.items.find(it => it.slot === 'launch');
  if (!s) return null;
  const [x,y] = s.pts[0];
  if (Math.hypot(x-launch[0],y-launch[1]) > 65) return null;
  const v = velocity(s.pts);
  return v && v[0] > 0 && v[1] === 0 ? v : null;
}
export function focus(pg) {
  return pg.items.filter(it => it.slot === 'reason');
}
export function hasInput(pg, slot = pg.step) {
  return Boolean(pg.words[slot]?.trim() || pg.items.some(i => i.slot === slot));
}
// 本机规则只为明确表述提出可纠正的候选。疑问/双否定不能当作无引力断言。
export function localIntent(text) {
  const s = text.trim().toLowerCase();
  if (/[?？]|吗|为什么|是不是|^(why|what|does|is|would|how)\b/.test(s)) return 'question';
  if (/并非|不是|并不|不代表|未必|不一定|没有改变|不会改变|不改变|\b(not|isn't|isn’t|doesn't|doesn’t)\b|但|却|\bbut\b/.test(s)) return 'unclear';
  if (/抵消|合力.{0,3}(零|0)|cancel|zero net force|net force is zero/.test(s)) return 'net_force_zero';
  if (/没(有)?(了)?(引力|重力)|不受(地球)?(引力|重力)|无引力|\b(no|without|zero) gravity\b/.test(s)) return 'orbit_without_gravity';
  if (/引力|重力|gravity|gravitational/.test(s) && /改变|转向|方向|弯|向心|地心|仍|一直|还(有|受)|受引力|direction|turn|curv|bend|still/.test(s)) return 'gravity_turns_velocity';
  return 'unclear';
}
export function cardFor(pg) { return pg.beat!=='P2' && getCard(pg.beat) || null; }
export function interpret(pg,quote) { return cardFor(pg) ? classify(pg.beat,quote) : localIntent(quote); }
export function taskFor(pg,intent) {
  if (!cardFor(pg)) return tasks[intent];
  return ['a','b'].includes(intent) ? pg.beat+'_'+intent : 'confirm_object';
}
export function reading(pg, quote, origin, intent = interpret(pg,quote)) {
  return {quote, origin, intent, taskId:taskFor(pg,intent), refs:focus(pg).map(s => s.id)};
}
export function point([x,y]) { return [launch[0]+radius*x, launch[1]+radius*(1+y)]; }
export function trace(v, gravity=true) {
  const {kind,path} = fly(v,gravity);
  return {kind, line:path.map(point)};
}
export function prediction(pg) {
  const mark = pg.items.find(i => i.slot === 'predict');
  if (!mark) return 'path';
  const [x,y] = mark.pts.at(-1);
  if (x <= launch[0]+20) return 'horizontal';
  return Math.abs(y-launch[1]) < 30 ? 'curvature' : 'path';
}

const only = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every(k => keys.includes(k));
export function validPages(pages, spec={scriptVersion:'r1',subject:'gravity'}) {
  const beats=lessonBeats(spec);
  if (!beats && (spec.scriptVersion!=='r1'||spec.subject!=='gravity')) return false;
  if (beats && pages?.length!==beats.length) return false;
  const seen = new Set();
  const unique = id => idOK(id) && !seen.has(id) && !!seen.add(id);
  return Array.isArray(pages) && pages.length > 0 && pages.length <= 32 && pages.every((p,index) => {
    if (!only(p,['id','items','step','reference','words','reading','record','beat']) || p.beat!==beats?.[index] || !unique(p.id) ||
        !steps.includes(p.step) || p.reference !== (beats ? p.beat!=='P1' : index > 0) || !Array.isArray(p.items) ||
        !only(p.words,['predict','reason','test','explain']) || !Object.values(p.words).every(t => typeof t==='string' && t.length<=400)) return false;
    if (!p.items.every(i => only(i,['id','t','who','slot','pts','w','kind','created']) && unique(i.id) &&
      i.who==='user' && i.t==='stroke' && i.kind==='ink' && steps.slice(0,-1).includes(i.slot) &&
      Number.isFinite(i.created) && i.w>0 && i.w<=12 && Number.isFinite(i.w) && Array.isArray(i.pts) && i.pts.length &&
      i.pts.every(pt => Array.isArray(pt) && pt.length===3 && pt.every(x=>Number.isFinite(x) && Math.abs(x)<10000)))) return false;
    const stage = steps.indexOf(p.step);
    if (p.reference && stage < 2 || stage>0 && !speed(p) || stage>=2 && !p.reference && !hasInput(p,'predict')) return false;
    if (p.items.some(i => steps.indexOf(i.slot)>stage) || Object.keys(p.words).some(k=>steps.indexOf(k)>stage)) return false;
    const r = p.reading;
    if (stage>=3) {
      const allowed=cardFor(p) ? ['a','b'] : ['orbit_without_gravity','gravity_turns_velocity','net_force_zero'];
      if ((!cardFor(p) && speed(p)?.[0]!==1) || !only(r,['quote','origin','intent','taskId','refs']) || !['local','live','manual','ink'].includes(r.origin) ||
          !allowed.includes(r.intent) || r.taskId!==taskFor(p,r.intent) || !hasInput(p,'reason') || typeof r.quote!=='string' || !r.quote.trim() || r.quote.length>400 ||
          JSON.stringify(r.refs)!==JSON.stringify(focus(p).map(s=>s.id))) return false;
    } else if (r!==null) return false;
    if (stage>=4 && !hasInput(p,'test') || stage===5 && !hasInput(p,'explain')) return false;
    return p.record===null || (!beats && stage===5 && only(p.record,['rating','note','status']) && ratings.includes(p.record.rating) &&
      p.record.note===p.words.explain?.trim() && !!p.record.note && ['pending','saved'].includes(p.record.status));
  });
}
