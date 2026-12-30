// 共笔课回合引擎（M3）：一套接口，两种脚本来源。
// - r3：读 course-specs.js 的纯 JSON 数据（三科同引擎；读义、分路、任务、校验、提示都在这里）。
// - legacy：r1 快速试写 / stage 两拍 / r2 五拍（旧本与既有回归原样保留，委托给 lesson-gravity.js / lesson-cards.js）。
// 页面存档结构两代一致：{id, items, step, reference, words, reading, record, beat}；r3 只是让 beat 由数据决定。
import * as G from './lesson-gravity.js';
import * as C from './lesson-cards.js';
import { specs } from './course-specs.js';
import { paintCard } from './lesson-art.js';
import { paintArt } from './course-art.js';

const STEPS = G.steps;
const RATINGS = G.ratings;
const only = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k));
const QUESTION = /[?？]|吗|是不是|^(why|how|does|is)\b/i;
const NEGATION = /不是|并非|并不|不代表|\b(not|never|isn’t|isn't)\b/i;

const PROMPTS = {
  launch: { zh: '从圆点向右画一支水平初速箭头。', en: 'Draw a horizontal velocity arrow to the right from the dot.' },
  predict: { zh: '标出你猜的下一个位置，或画出路径。', en: 'Mark where it goes next, or sketch the path.' },
  path: { zh: '看虚线和你的预测。它还受引力吗？写下理由。', en: 'Compare the dashed path to yours. Does gravity still act? Why?' },
  horizontal: { zh: '对照最初一段，向右的速度去哪了？写下你的解释。', en: 'Look at the first stretch. What happens to the rightward motion? Explain.' },
  curvature: { zh: '虚线和你的直线在哪里分开？为什么？', en: 'Where does the dashed path leave your straight line? Why?' },
  reason: { zh: '沿这条圆轨道飞行时，还受引力吗？写下理由。', en: 'Does gravity act in this circular orbit? Give your reason.' },
  draw_no_gravity: { zh: '同样出发，假如没有引力，请画出下一段。', en: 'Same launch, no gravity. Draw the next stretch.' },
  mark_two_velocities: { zh: '在 A、B 两点各标一支速度箭头。', en: 'Draw a velocity arrow at each point, A and B.' },
  predict_zero_net_force: { zh: '如果合力为零，下一段将往哪走？画出来。', en: 'If forces balance, where will it go next? Sketch it.' },
  explain: { zh: '看对照线。哪一处让你改变或坚持原来的想法？', en: 'Check the comparison. What changed your mind or strengthened your case?' },
  done: { zh: '对照最初的理由和最后一笔。仍有疑问也可以先收笔。', en: 'Compare your first reason with your last mark. It’s fine to leave questions open.' },
};
const RESULT = {
  hit: { zh: '落到地面', en: 'Hits Earth' },
  circle: { zh: '圆轨道', en: 'Circular orbit' },
  ellipse: { zh: '椭圆轨道', en: 'Ellipse' },
  wide: { zh: '仍受束缚 · 只显示一段', en: 'Bound · partial view' },
  escape: { zh: '逃逸 · 只显示一段', en: 'Escape · partial view' },
  return: { zh: '将返回 · 只显示一段', en: 'Returns · partial view' },
};
const pick = (pair, lang) => (pair && (pair[lang] ?? pair.zh)) || '';

// ---------------- r3：数据驱动 ----------------
function classifyR3(beat, value) {
  const s = String(value ?? '').trim();
  if (!beat || !s) return 'unclear';
  if (!beat.allowQuestion && QUESTION.test(s)) return 'unclear';
  if (NEGATION.test(s)) return 'unclear';
  const hits = ['a', 'b'].filter((k) => beat.routes[k].re.test(s));
  return hits.length === 1 ? hits[0] : 'unclear';
}

function compile(spec) {
  const beats = spec.beats.map((b) => ({
    ...b,
    routes: {
      a: { ...b.routes.a, re: new RegExp(b.routes.a.pattern, 'i') },
      b: { ...b.routes.b, re: new RegExp(b.routes.b.pattern, 'i') },
    },
  }));
  const byId = new Map(beats.map((b) => [b.id, b]));
  const ids = beats.map((b) => b.id);
  const focus = (pg) => pg.items.filter((i) => i.slot === 'reason');
  const hasInput = (pg, slot = pg.step) => Boolean(pg.words[slot]?.trim() || pg.items.some((i) => i.slot === slot));
  const taskFor = (pg, intent) => (['a', 'b'].includes(intent) ? pg.beat + '_' + intent : 'confirm_object');
  const interpret = (pg, quote) => classifyR3(byId.get(pg.beat), quote);
  const reading = (pg, quote, origin, intent = interpret(pg, quote)) =>
    ({ quote, origin, intent, taskId: taskFor(pg, intent), refs: focus(pg).map((s) => s.id) });
  const engine = {
    kind: 'r3', subject: spec.subject, scriptVersion: spec.scriptVersion,
    course: true, stage: false, beats: ids, steps: STEPS, ratings: RATINGS, nodeId: null,
    title: (lang) => pick(spec.title, lang),
    beat: (id) => byId.get(id) || null,
    cardFor: (pg) => byId.get(pg.beat) || null,
    hints: (pg) => byId.get(pg.beat)?.hints || null,
    focus, hasInput, taskFor, interpret, reading,
    freshPages: (makeId) => beats.map((b) => ({ ...G.freshPage(makeId(), b.gate !== 'launch'), beat: b.id })),
    speed: (pg) => (byId.get(pg.beat)?.gate === 'launch' ? G.speed(pg) : null),
    prediction: (pg) => G.prediction(pg),
    physicsPaint: (pg) => byId.get(pg.beat)?.gate === 'launch',
    paint: (c, pg, lang, colors) => {
      const b = byId.get(pg.beat);
      if (b?.art) paintArt(c, b, pg, lang, colors);
      else paintCard(c, pg, lang, colors);
    },
    route: (pg) => {
      const b = byId.get(pg.beat);
      return b && pg.reading ? b.routes[pg.reading.intent] || null : null;
    },
    choices: (pg, lang) => {
      const b = byId.get(pg.beat);
      return b ? { a: pick(b.routes.a.name, lang), b: pick(b.routes.b.name, lang) } : {};
    },
    taskText: (pg, lang) => { const r = engine.route(pg); return r ? pick(r.task, lang) : ''; },
    prompt: (pg, lang) => {
      const b = byId.get(pg.beat);
      if (!b) return '';
      const k = pg.step;
      if (k === 'launch') return pick(b.prompts?.launch, lang);
      if (k === 'predict') return pick(b.prompts?.predict, lang);
      if (k === 'reason') return pick(b.ask, lang);
      if (k === 'test') { const r = engine.route(pg); return r ? pick(r.task, lang) : ''; }
      if (k === 'explain') return pick(b.reflect, lang);
      if (k === 'done') return pick(spec.done, lang);
      return '';
    },
    resultLabel: (kind, lang) => pick(RESULT[kind], lang),
    recordNode: null,
  };
  engine.validPages = (pages) => {
    if (!Array.isArray(pages) || pages.length !== beats.length || pages.length > 32) return false;
    const seen = new Set();
    const unique = (id) => G.idOK(id) && !seen.has(id) && !!seen.add(id);
    return pages.every((p, index) => {
      const beat = beats[index];
      const gate = beat.gate || 'reason';
      if (!only(p, ['id', 'items', 'step', 'reference', 'words', 'reading', 'record', 'beat']) || p.beat !== beat.id || !unique(p.id) ||
          !STEPS.includes(p.step) || p.reference !== (gate !== 'launch') || !Array.isArray(p.items) ||
          !only(p.words, ['predict', 'reason', 'test', 'explain']) || !Object.values(p.words).every((t) => typeof t === 'string' && t.length <= 400)) return false;
      if (!p.items.every((i) => only(i, ['id', 't', 'who', 'slot', 'pts', 'w', 'kind', 'created']) && unique(i.id) &&
        i.who === 'user' && i.t === 'stroke' && i.kind === 'ink' && STEPS.slice(0, -1).includes(i.slot) &&
        Number.isFinite(i.created) && i.w > 0 && i.w <= 12 && Array.isArray(i.pts) && i.pts.length &&
        i.pts.every((pt) => Array.isArray(pt) && pt.length === 3 && pt.every((x) => Number.isFinite(x) && Math.abs(x) < 10000)))) return false;
      const stage = STEPS.indexOf(p.step);
      if (gate === 'launch') {
        if (stage > 0 && !G.speed(p)) return false;
        if (stage >= 2 && !hasInput(p, 'predict')) return false;
      } else {
        if (stage < 2) return false;
        if (p.items.some((i) => i.slot === 'launch' || i.slot === 'predict') || p.words.predict) return false;
      }
      if (p.items.some((i) => STEPS.indexOf(i.slot) > stage) || Object.keys(p.words).some((k) => STEPS.indexOf(k) > stage)) return false;
      const r = p.reading;
      if (stage >= 3) {
        if (!only(r, ['quote', 'origin', 'intent', 'taskId', 'refs']) || !['local', 'live', 'manual', 'ink'].includes(r.origin) ||
            !['a', 'b'].includes(r.intent) || r.taskId !== beat.id + '_' + r.intent || !hasInput(p, 'reason') ||
            typeof r.quote !== 'string' || !r.quote.trim() || r.quote.length > 400 ||
            JSON.stringify(r.refs) !== JSON.stringify(focus(p).map((s) => s.id))) return false;
      } else if (r !== null) return false;
      if (stage >= 4 && !hasInput(p, 'test')) return false;
      if (stage === 5 && !hasInput(p, 'explain')) return false;
      if (p.record !== null) return false;
      return true;
    });
  };
  return engine;
}

// ---------------- legacy：r1 / stage / r2 ----------------
function legacy(spec) {
  const beats = C.lessonBeats(spec);
  const stage = spec.scriptVersion === 'stage' && spec.subject === 'gravity';
  const course = Boolean(beats);
  const engine = {
    kind: 'legacy', subject: spec.subject, scriptVersion: spec.scriptVersion,
    course, stage, beats, steps: STEPS, ratings: RATINGS,
    nodeId: spec.subject === 'gravity' && spec.scriptVersion === 'r1' ? G.nodeId : null,
    title: (lang) => (course ? C.courses[spec.subject][lang] : ''),
    beat: (id) => C.getCard(id),
    cardFor: (pg) => G.cardFor(pg),
    hints: (pg) => C.getCard(pg.beat)?.hints || null,
    focus: G.focus, hasInput: G.hasInput,
    taskFor: (pg, intent) => G.taskFor(pg, intent),
    interpret: (pg, quote) => G.interpret(pg, quote),
    reading: (pg, quote, origin, intent) => G.reading(pg, quote, origin, intent),
    freshPages: (makeId) => G.coursePages(spec, makeId),
    validPages: (pages) => G.validPages(pages, spec),
    speed: (pg) => G.speed(pg),
    prediction: (pg) => G.prediction(pg),
    physicsPaint: (pg) => !(G.cardFor(pg) && pg.beat !== 'P1'),
    paint: (c, pg, lang, colors) => paintCard(c, pg, lang, colors),
    route: (pg) => { const card = G.cardFor(pg); return card && pg.reading ? card.routes[pg.reading.intent] || null : null; },
    choices: (pg, lang) => {
      const card = G.cardFor(pg);
      return card
        ? { a: pick(card.routes.a.name, lang), b: pick(card.routes.b.name, lang) }
        : { orbit_without_gravity: lang === 'en' ? 'No gravity' : '没有引力', gravity_turns_velocity: lang === 'en' ? 'Gravity still acts' : '引力仍在', net_force_zero: lang === 'en' ? 'Zero net force' : '合力为零' };
    },
    taskText: (pg, lang) => {
      const r = engine.route(pg);
      return r ? pick(r.task, lang) : pick(PROMPTS[pg.reading?.taskId], lang);
    },
    prompt: (pg, lang) => {
      const card = G.cardFor(pg), k = pg.step;
      if (k === 'test') { const r = engine.route(pg); return r ? pick(r.task, lang) : pick(PROMPTS[pg.reading?.taskId], lang); }
      if (k === 'reason' && card) return pick(card.ask, lang);
      if (k === 'explain' && card) return pick(card.reflect, lang);
      if (k === 'reason' && !pg.reference) return pick(PROMPTS[G.prediction(pg)], lang);
      return pick(PROMPTS[k], lang);
    },
    resultLabel: (kind, lang) => pick(RESULT[kind], lang),
    recordNode: spec.subject === 'gravity' && spec.scriptVersion === 'r1' ? G.nodeId : null,
  };
  return engine;
}

const cache = new Map();
export function engineFor(spec) {
  if (!spec || typeof spec !== 'object') return null;
  if (spec.scriptVersion === 'r3') {
    if (typeof spec.subject !== 'string' || !Object.hasOwn(specs, spec.subject)) return null;
    const key = 'r3|' + spec.subject;
    if (cache.has(key)) return cache.get(key);
    const def = specs[spec.subject];
    if (def.subject !== spec.subject || def.scriptVersion !== spec.scriptVersion) return null;
    try {
      const engine = compile(def);
      cache.set(key, engine);
      return engine;
    } catch {
      return null;   // 数据被改坏（非法正则 / 缺字段）时按无法识别处理，页面只读、服务端拒绝
    }
  }
  if (spec.subject === 'gravity' && spec.scriptVersion === 'r1') return legacy(spec);
  if (C.lessonBeats(spec)) return legacy(spec);
  return null;
}

// 当前书架的三科完整课走 r3；r1 / stage / r2 仍可由旧本与回归用例打开。
export const COURSE_VERSION = 'r3';
