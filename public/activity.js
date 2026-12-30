// Module 3 · 互动卡渲染页（M5）：把声明式 DIS-0 实例画到同一张纸上。
// 学生先在框里画 / 写 → 门控够了才点「写好了」→ 按所写分路给出回应 → 揭示对照（sim / cards / annotate / timeline / table / curve）。
// 不执行模型代码、不写证据账本、不打分；离线或接口失败时直接回落到本地内置库。
// M6 可视化升级：统一用 sketch.js 的卡片 / 胶囊 / 箭头笔触，取色只从 tokens.css。
// 2026-12-30 纸面输入调整：去掉全部打字输入框，所有框（含原 text/number/symbol 输入）都在纸上手写或画；
// DIS 数据与 gateRule 不改，页面按手写笔画数判定「写够没有」，具体意思由学生点「我来标意思」标。
import { pickActivity, templatesFor, ACTIVITY_META } from './interact-library.js';
import { gateOpen, classifyLocal } from './interact-schema.js';
import { fly } from './orbit.js';
import { getLang, readPreferredLang } from './i18n.js';
import { palette, text, wrap, pill, pillWidth, panel, roundPath, line, polyline, arrow, dot, circle, handFont } from './sketch.js';
import { logInteraction as ix } from './interaction-log.js';

const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);
let lang = readPreferredLang(location.search, localStorage) || (getLang() === 'en' ? 'en' : 'zh');
const L = (zh, en) => (lang === 'en' ? en : zh);
const W = 1200, H = 1600;
const REVEAL = { x: 50, y: 1010, w: 1100, h: 490 };
const KINDS = ['sim', 'cards', 'annotate', 'timeline', 'table', 'curve'];

const canvas = $('actPaper'), note = $('actNote'), nextEl = $('actNext'), inputsEl = $('actInputs'), controlsEl = $('actControls');
const doneBtn = $('actDone'), undoBtn = $('actUndo'), labelBtn = $('actLabel'), hintBtn = $('actHint'), againBtn = $('actAgain'), flipBtn = $('actFlip');
const pickEl = $('actPick'), templatesEl = $('actTemplates'), titleEl = $('actTitle'), sourceEl = $('actSource');

let activity = null, source = 'library', fallback = true, reason = 'offline', loadSeq = 0;
let stepAt = Date.now();
const st = { ink: {}, text: {}, lastSlot: null, manual: null, revealed: false, branch: null, flipped: false, controls: {}, showFallback: Q.get('fallback') === '1' };

if (Q.get('eink') === '1' || localStorage.getItem('dyna.eink') === '1') document.body.classList.add('eink');
document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';

// 纸面统一排版（画布 1200×1600 坐标系，左 50 / 右 1150 一条线对齐）：
// 题面卡 → 题干材料卡（只放动笔前该读到的材料，不泄 markStep / back 等答案）→ 手写/画图框（分配剩余高度）→ 对照区。
// computeLayout 为纯函数：浏览器传真实 canvas 测宽，测试可传近似测宽，保证行数与卡片高度一致、框不重叠。
let laidOut = new Map(), lastLayout = null;
function computeLayout(a, lang, measure) {
  const L = (zh, en) => (lang === 'en' ? en : zh);
  const PANEL_X = 50, PANEL_W = 1100, PROMPT_Y = 188, REVEAL_Y = 1010, GAP = 16;
  const countLines = (str, maxW, size, maxLines = 6) => {
    const tokens = String(str || '').match(/[A-Za-z0-9'’.,;:!?()\-]+|\s+|[\s\S]/gu) || [];
    let cur = '', lines = 0;
    for (const t of tokens) {
      if (measure(cur + t, size) > maxW && cur.trim()) { lines++; cur = t.trimStart(); } else cur += t;
    }
    if (cur.trim()) lines++;
    return Math.max(1, Math.min(maxLines, lines));
  };

  // 动笔前必须看到却原来藏在揭示后的题干材料（通病修正）。
  const rp = a.reveal?.params || {};
  let rawMat = null;
  if (a.template === 'source-card' && typeof rp.front === 'string' && rp.front.trim()) {
    rawMat = { kind: 'text', pill: L('题干材料 · 史料摘录', 'Material · source excerpt'), text: rp.front.replace(/^\s*史料摘录[:：]\s*/, ''), foot: rp.back?.source || '' };
  } else if (a.template === 'error-diagnosis' && typeof rp.problem === 'string' && rp.problem.trim()) {
    rawMat = { kind: 'text', pill: L('题干材料 · 同学的解答', 'Material · classmate working'), text: rp.problem, foot: '' };
  } else if (a.template === 'timeline' && Array.isArray(rp.events) && rp.events.length >= 2) {
    rawMat = { kind: 'events', pill: L('题干材料 · 年份卡', 'Material · year cards'), events: rp.events };
  } else if (a.template === 'question-role' && typeof rp.front === 'string' && rp.front.trim()) {
    rawMat = { kind: 'text', pill: L('题干材料 · 对话人物', 'Material · who you ask'), text: rp.front, foot: rp.back?.source || '' };
  }

  const promptLines = countLines(a.elicit?.prompt || '', PANEL_W - 80, 34, 4);
  const promptH = promptLines * 44 + 40;
  const prompt = { x: PANEL_X, y: PROMPT_Y, w: PANEL_W, h: promptH };

  let material = null;
  if (rawMat) {
    const my = prompt.y + prompt.h + GAP, innerX = PANEL_X + 20, innerW = PANEL_W - 40;
    if (rawMat.kind === 'text') {
      const ml = countLines(rawMat.text, innerW, 28, 4);
      const firstBase = my + 84, lastTextBase = firstBase + (ml - 1) * 38;
      let h = lastTextBase - my + 24, footLines = 0, footY = 0;
      if (rawMat.foot) {
        footLines = countLines(rawMat.foot, innerW, 21, 2);
        footY = lastTextBase + 60;
        h = (footY - my) + (footLines - 1) * 28 + 20;
      }
      material = { ...rawMat, x: PANEL_X, y: my, w: PANEL_W, h, innerX, innerW, textBase: firstBase, textLines: ml, footY, footLines };
    } else {
      const n = rawMat.events.length, g = 14, cw = (innerW - (n - 1) * g) / n;
      const labelSize = cw < 190 ? 20 : 23;
      let ml = 1;
      for (const e of rawMat.events) ml = Math.max(ml, countLines(e.label, cw - 20, labelSize, 3));
      const cy = my + 58, labelRel = 78, cardH = labelRel + (ml - 1) * 28 + 18;
      material = { ...rawMat, x: PANEL_X, y: my, w: PANEL_W, h: (cy - my) + cardH + 16, innerX, innerW, cardY: cy, cardW: cw, cardH, cardGap: g, labelSize, labelRel, labelLines: ml };
    }
  }

  // 手写/画图框：水平沿用 DIS 相对位置与宽度映射到 [50, 1150]，标准框恰好铺满整宽、与题面/材料/对照卡同边。
  const inputsY0 = (material ? material.y + material.h : prompt.y + prompt.h) + 18;
  const inputsY1 = REVEAL_Y - 18;
  const bandH = Math.max(120, inputsY1 - inputsY0);
  const inputs = a.elicit?.inputs || [], n = inputs.length, sx = 1100 / 880;
  const boxes = new Map();
  if (n === 1) {
    const h = Math.min(bandH, 320), y = inputsY0 + (bandH - h) / 2, b = inputs[0].box || { x: 60, w: 880 };
    boxes.set(inputs[0].id, { x: PANEL_X + (b.x - 60) * sx, y, w: b.w * sx, h });
  } else if (n > 1) {
    const weights = inputs.map((inp) => (inp.kind === 'draw' ? Math.max(inp.box?.h || 300, 240) : Math.max((inp.box?.h || 80) * 1.6, 160)));
    const sumW = weights.reduce((s, w) => s + w, 0), usable = Math.max(80 * n, bandH - 16 * (n - 1));
    let y = inputsY0;
    inputs.forEach((inp, idx) => {
      const h = idx === n - 1 ? Math.max(80, inputsY1 - y) : (usable * weights[idx] / sumW);
      const b = inp.box || { x: 60, w: 880 };
      boxes.set(inp.id, { x: PANEL_X + (b.x - 60) * sx, y, w: b.w * sx, h });
      y += h + 16;
    });
  }
  return { prompt, promptLines, material, boxes };
}
// ==== 布局结束 ====
const mapBox = (inp) => laidOut.get(inp.id) || { x: 50, y: 400, w: 1100, h: 160 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 页面固定文案（按钮 / 标题 / 无障碍标签）都按界面语言设置，英文界面不留中文。
function applyChrome() {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.title = 'Dynabook · ' + L('互动卡', 'Interactive cards');
  if (!activity) titleEl.textContent = L('互动卡', 'Interactive cards');
  doneBtn.textContent = L('写好了', 'Done');
  undoBtn.textContent = L('撤销一笔', 'Undo stroke');
  hintBtn.textContent = L('给一点提示', 'A hint');
  againBtn.textContent = L('换一张', 'Another card');
  labelBtn.textContent = L('我来标意思', 'I’ll label it');
  templatesEl.setAttribute('aria-label', L('互动模板', 'Interactive templates'));
  canvas.setAttribute('aria-label', L('互动纸面', 'Interactive paper'));
}

// ---------------- 状态与门控 ----------------
function stateOf() {
  const out = {};
  for (const inp of activity.elicit.inputs) {
    const ink = st.ink[inp.id] || { points: 0, strokes: [] };
    if (inp.kind === 'draw') out[inp.id] = { minPoints: ink.points, points: ink.points };
    else {
      // 手写框：每画一笔折算 2 字当量（不依赖设备采样点密度）；学生标过意思时取标签字数。
      const strokes = Array.isArray(ink.strokes) ? ink.strokes.length : 0;
      const labelChars = (st.text[inp.id] || '').trim().length;
      out[inp.id] = { chars: Math.max(strokes * 2, labelChars) };
    }
  }
  return out;
}
const supported = () => Boolean(activity) && KINDS.includes(activity.reveal?.kind) && typeof activity.reveal?.params === 'object' && (activity.reveal.kind !== 'sim' || activity.reveal.params.kernel === 'orbit');
const subjectForRequest = (a) => (a.subject === 'generic' || !['physics', 'chemistry', 'history'].includes(a.subject) ? 'physics' : a.subject);

// ---------------- 画布 ----------------
function draw() {
  const c = canvas.getContext('2d');
  const P = palette();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, W, H);
  c.fillStyle = P.paper; c.fillRect(0, 0, W, H);
  c.save(); c.strokeStyle = P.line; c.globalAlpha = 0.2; c.lineWidth = 1;
  for (let y = 120; y < H; y += 56) { c.beginPath(); c.moveTo(40, y); c.lineTo(W - 40, y); c.stroke(); }
  c.restore();
  if (!activity) { text(c, L('正在取互动卡…', 'Loading the card…'), 60, 200, 38, P.ink, { maxW: 1080 }); return; }
  const meta = ACTIVITY_META[activity.template]?.[lang] || activity.template;
  pill(c, meta, 50, 36, { size: 26, fg: P.paper, bg: P.accent, padX: 16, padY: 8 });
  wrap(c, activity.goal, 50, 116, 1100, 44, 34, P.soft, 2);
  lastLayout = computeLayout(activity, lang, (s, size) => {
    c.save(); c.font = handFont(size); const w = c.measureText(String(s ?? '')).width; c.restore(); return w;
  });
  laidOut = lastLayout.boxes;
  const pr = lastLayout.prompt;
  panel(c, pr.x, pr.y, pr.w, pr.h, { fill: P.paper2, stroke: P.line, lw: 2, r: 16 });
  panel(c, pr.x + 18, pr.y + 20, 6, pr.h - 40, { fill: P.accent, r: 3 });
  wrap(c, activity.elicit.prompt, pr.x + 40, pr.y + 54, pr.w - 80, 44, 34, P.ink, lastLayout.promptLines);
  if (lastLayout.material) drawMaterial(c, P, lastLayout.material);
  for (const inp of activity.elicit.inputs) drawInput(c, inp, P);
  if (st.revealed) {
    if (st.showFallback || !supported()) drawFallback(c, P);
    else drawReveal(c, P);
  } else {
    panel(c, REVEAL.x, REVEAL.y, REVEAL.w, REVEAL.h, { stroke: P.lineStrong, lw: 3, r: 18, dash: [12, 10] });
    const cx = REVEAL.x + REVEAL.w / 2;
    circle(c, cx, REVEAL.y + 164, 38, { fill: P.paper3, stroke: P.accent, lw: 3 });
    text(c, '✎', cx, REVEAL.y + 178, 42, P.accent, { align: 'center' });
    text(c, L('写完后点「写好了」', 'Finish writing, then tap Done'), cx, REVEAL.y + 268, 34, P.ink, { align: 'center', maxW: 900 });
    text(c, L('这里会出现对照：图、卡或表。', 'Your comparison appears here: a diagram, card or table.'), cx, REVEAL.y + 316, 27, P.muted, { align: 'center', maxW: 900 });
  }
  const foot = fallback ? L('本机练习卡 · 不记入证据、不打分', 'Local practice card · no evidence, no grade') : L('按你的问题生成 · 不记入证据、不打分', 'Generated for your question · no evidence, no grade');
  dot(c, 62, 1554, 6, P.muted);
  text(c, foot, 78, 1562, 24, P.muted, { maxW: 1060 });
}

function drawMaterial(c, P, m) {
  panel(c, m.x, m.y, m.w, m.h, { fill: P.paper, stroke: P.lineStrong, lw: 2, r: 14 });
  pill(c, m.pill, m.x + 16, m.y + 12, { size: 22, fg: P.paper, bg: P.accent, padX: 13, padY: 5, maxW: m.w - 32 });
  if (m.kind === 'text') {
    wrap(c, m.text, m.innerX, m.textBase, m.innerW, 38, 28, P.ink, m.textLines);
    if (m.foot && m.footLines) wrap(c, m.foot, m.innerX, m.footY, m.innerW, 28, 21, P.muted, m.footLines);
  } else {
    m.events.forEach((e, i) => {
      const x = m.innerX + i * (m.cardW + m.cardGap);
      panel(c, x, m.cardY, m.cardW, m.cardH, { fill: P.paper2, stroke: P.line, lw: 1.5, r: 12 });
      const yl = yearLabel(e.year), pw = pillWidth(c, yl, 24, 12);
      pill(c, yl, x + (m.cardW - pw) / 2, m.cardY + 10, { size: 24, fg: P.accent, bg: P.paper3, stroke: P.line, padX: 12, padY: 5, maxW: m.cardW - 20 });
      wrap(c, e.label, x + m.cardW / 2, m.cardY + m.labelRel, m.cardW - 20, 28, m.labelSize, P.ink, m.labelLines, { align: 'center' });
    });
  }
}

function drawInput(c, inp, P) {
  const b = mapBox(inp);
  const ink = st.ink[inp.id];
  const hasInk = Boolean(ink && ink.points > 0);
  panel(c, b.x, b.y, b.w, b.h, { fill: P.paper2, stroke: hasInk ? P.accent : P.lineStrong, lw: hasInk ? 3 : 2.5, r: 14 });
  pill(c, '✎ ' + inp.label, b.x + 14, b.y + 12, { size: 24, fg: P.paper, bg: P.accent, padX: 13, padY: 6, maxW: b.w - 28 });
  if (!hasInk) {
    const ph = inp.kind === 'draw' ? L('在这里画 · 鼠标、手指或笔都行', 'Sketch here · mouse, finger or pen') : L('在这里写或画 · 鼠标、手指或笔都行', 'Write or draw here · mouse, finger or pen');
    text(c, ph, b.x + b.w / 2, b.y + b.h / 2 + 16, inp.kind === 'draw' ? 28 : 27, P.muted, { align: 'center', maxW: b.w - 60 });
  }
  if (ink) for (const s of ink.strokes) polyline(c, s, P.user, 5.5);
  if (inp.kind !== 'draw' && (st.text[inp.id] || '').trim()) {
    text(c, '✓ ' + L('已标意思', 'Meaning set'), b.x + b.w - 16, b.y + 36, 21, P.accent, { align: 'right', maxW: 200 });
  }
}

function drawReveal(c, P) {
  panel(c, REVEAL.x, REVEAL.y, REVEAL.w, REVEAL.h, { fill: P.paper2, stroke: P.line, lw: 2.5, r: 18 });
  pill(c, L('对照结果', 'What the model shows'), 68, 1024, { size: 24, fg: P.paper, bg: P.accent, padX: 14, padY: 6 });
  const R = { x: 70, y: 1078, w: 1060, h: 400 };
  const kind = activity.reveal.kind;
  if (kind === 'sim') drawSim(c, P, R);
  else if (kind === 'cards') drawCards(c, P, R);
  else if (kind === 'annotate') drawAnnotate(c, P, R);
  else if (kind === 'timeline') drawTimeline(c, P, R);
  else if (kind === 'table') drawTable(c, P, R);
  else if (kind === 'curve') drawCurve(c, P, R);
  else drawFallback(c, P);
}

const kindLabel = (k) => ({
  hit: L('落到地面', 'Hits Earth'), circle: L('圆轨道', 'Circular orbit'), ellipse: L('椭圆轨道', 'Ellipse'),
  escape: L('逃逸', 'Escape'), wide: L('仍受束缚', 'Bound'), return: L('将返回', 'Returns'), straight: L('直线', 'Straight'),
}[k] || k);
const kindTone = (k, P) => (k === 'hit' ? P.red : k === 'escape' ? P.amber : k === 'return' ? P.teal : k === 'circle' || k === 'wide' || k === 'ellipse' ? P.green : P.accent);

function drawSim(c, P, R) {
  const p = activity.reveal.params;
  const range = Array.isArray(p.speedRange) ? p.speedRange : [0, 2];
  const v = clamp(Number(st.controls.speed ?? clamp(1, range[0], range[1])), range[0], range[1]);
  const { path, kind } = fly([v, 0], true);
  const cx = R.x + R.w / 2, cy = R.y + R.h / 2 + 8, rad = Math.min(R.h / 2 - 14, 166);
  const earthR = (p.surface || 0.77) * rad;
  c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
  circle(c, cx, cy, rad, { stroke: P.line, lw: 2, dash: [4, 9] });
  circle(c, cx, cy, earthR, { fill: P.accent, fillAlpha: 0.15, stroke: P.accent, lw: 3 });
  text(c, L('地球', 'Earth'), cx, cy + 10, 28, P.accent, { align: 'center', maxW: earthR * 1.6 });
  polyline(c, path.map(([x, y]) => [cx + x * rad, cy + y * rad]), P.accent, 5);
  const sx = cx, sy = cy - rad;
  arrow(c, sx, sy, sx + 58, sy, P.soft, 4, 14);
  text(c, 'v', sx + 68, sy + 9, 27, P.soft, { maxW: 60 });
  arrow(c, sx, sy + 12, sx, sy + 60, P.accent, 4, 14);
  text(c, 'F', sx + 12, sy + 50, 27, P.accent, { maxW: 60 });
  circle(c, sx, sy, 9, { fill: P.accent });
  circle(c, sx, sy, 16, { stroke: P.accent, lw: 2 });
  c.restore();
  pill(c, `v = ${v.toFixed(2)} × ${L('圆速', 'circular speed')}`, R.x + 14, R.y + 12, { size: 26, fg: P.ink, bg: P.paper3, stroke: P.line, padX: 16, padY: 8 });
  pill(c, kindLabel(kind), R.x + 14, R.y + R.h - 56, { size: 27, fg: P.paper, bg: kindTone(kind, P), padX: 18, padY: 9 });
  if (Array.isArray(activity.reveal.overlay) && activity.reveal.overlay.length) text(c, L('上方红笔框 = 你的预测', 'Red box above = your sketch'), R.x + R.w - 14, R.y + 40, 23, P.muted, { align: 'right', maxW: 420 });
}

function drawCards(c, P, R) {
  const p = activity.reveal.params;
  panel(c, R.x + 30, R.y + 6, R.w - 60, R.h - 12, { fill: P.paper, stroke: P.lineStrong, lw: 2.5, r: 18 });
  panel(c, R.x + 46, R.y + 30, 6, R.h - 60, { fill: P.accent, r: 3 });
  if (!st.flipped) {
    wrap(c, p.front || '', R.x + 80, R.y + 88, R.w - 156, 50, 36, P.ink, 5);
    text(c, L('翻面看来源、立场与对照', 'Flip to see source, stance and contrast'), R.x + 80, R.y + R.h - 28, 24, P.muted, { maxW: R.w - 160 });
  } else {
    const b = p.back || {};
    const rows = [[L('来源', 'Source'), b.source], [L('立场', 'Stance'), b.stance], [L('背景', 'Context'), b.context], [L('对照', 'Contrast'), b.contrast]];
    let y = R.y + 50;
    for (const [k, v] of rows) {
      if (!v) continue;
      pill(c, k, R.x + 74, y, { size: 21, fg: P.accent, bg: P.paper3, stroke: P.line, padX: 12, padY: 4 });
      const bottom = wrap(c, v, R.x + 224, y + 24, R.w - 300, 29, 24, P.ink, 2);
      y = Math.max(bottom, y + 34) + 6;
    }
    if (Array.isArray(b.tags) && b.tags.length) {
      let tx = R.x + 74;
      const ty = Math.min(y + 2, R.y + R.h - 42);
      for (const t of b.tags) { const r = pill(c, t, tx, ty, { size: 21, fg: P.muted, bg: P.paper3, stroke: P.line, padX: 12, padY: 4 }); tx += r.w + 8; }
    }
  }
}

function drawAnnotate(c, P, R) {
  const p = activity.reveal.params;
  let y = wrap(c, p.problem || '', R.x + 14, R.y + 44, R.w - 28, 42, 30, P.ink, 4);
  y = Math.max(y, R.y + 150);
  pill(c, L(`✎ 被圈出的第 ${p.markStep} 步`, `✎ Step ${p.markStep} is marked`), R.x + 14, y + 6, { size: 26, fg: P.user, bg: P.paper, stroke: P.user, lw: 2, padX: 16, padY: 8 });
  y += 68;
  pill(c, L('注', 'Note'), R.x + 14, y, { size: 22, fg: P.accent, bg: P.paper3, stroke: P.line, padX: 12, padY: 5 });
  const y2 = wrap(c, p.note || '', R.x + 104, y + 26, R.w - 124, 34, 26, P.ink, 2);
  const y3 = Math.max(y2, y + 42) + 12;
  pill(c, L('改', 'Fix'), R.x + 14, y3, { size: 22, fg: P.paper, bg: P.accent, padX: 12, padY: 5 });
  wrap(c, p.fix || '', R.x + 104, y3 + 26, R.w - 124, 34, 26, P.ink, 2);
}

const yearLabel = (y) => (y < 0 ? (lang === 'zh' ? `前 ${-y} 年` : `${-y} BCE`) : (lang === 'zh' ? `${y} 年` : `${y} CE`));

function drawTimeline(c, P, R) {
  // 时间轴从左到右升序排列（公元前 -44 在 -43 左边），与「时间向右」一致；胶囊、圆点、事件卡同中线，卡片收在框内。
  const events = [...(activity.reveal.params.events || [])].sort((x, y) => Number(x.year) - Number(y.year));
  const n = events.length, cardW = Math.max(70, Math.min(236, (R.w - 48 - (n - 1) * 14) / n));
  const totalSpan = n * cardW + (n - 1) * 14, left0 = R.x + (R.w - totalSpan) / 2;
  const step = n > 1 ? cardW + 14 : 0, y = R.y + 158;
  const centers = events.map((_, i) => (n === 1 ? R.x + R.w / 2 : left0 + cardW / 2 + step * i));
  arrow(c, centers[0] - cardW / 2 + 12, y, centers[n - 1] + cardW / 2 - 12, y, P.accent, 4, 14);
  for (let i = 0; i < n; i++) {
    const e = events[i], cx = centers[i];
    const label = yearLabel(e.year), w = pillWidth(c, label, 26, 13);
    pill(c, label, cx - w / 2, y - 76, { size: 26, fg: P.accent, bg: P.paper3, stroke: P.line, padX: 13, padY: 7, maxW: cardW });
    dot(c, cx, y, 10, P.accent);
    line(c, cx, y + 10, cx, y + 26, P.lineStrong, 2);
    panel(c, cx - cardW / 2, y + 26, cardW, 124, { fill: P.paper, stroke: P.line, lw: 2, r: 12 });
    wrap(c, e.label, cx, y + 56, cardW - 20, 28, n > 5 ? 21 : 24, P.ink, 3, { align: 'center' });
  }
  text(c, L('时间向右 · 非等距', 'Time moves right · not to scale'), R.x + 16, R.y + R.h - 12, 22, P.muted, { maxW: 420 });
}

function drawTable(c, P, R) {
  const { cols, rows } = activity.reveal.params;
  const header = Array.isArray(cols) && cols.length ? cols : null;
  const cells = header ? [header, ...rows] : rows;
  const nCols = Math.max(...cells.map((r) => r.length));
  const rowH = Math.min(68, (R.h - 12) / cells.length), colW = R.w / nCols, totalH = rowH * cells.length;
  panel(c, R.x, R.y, R.w, totalH, { fill: P.paper, stroke: P.lineStrong, lw: 2.5, r: 12 });
  if (header) {
    c.save(); roundPath(c, R.x, R.y, R.w, rowH, 12); c.clip(); c.globalAlpha = 0.14; c.fillStyle = P.accent; c.fillRect(R.x, R.y, R.w, rowH); c.restore();
  }
  for (let r = 1; r < cells.length; r++) line(c, R.x, R.y + r * rowH, R.x + R.w, R.y + r * rowH, P.line, 1.5);
  for (let k = 1; k < nCols; k++) line(c, R.x + k * colW, R.y + (header ? rowH : 0), R.x + k * colW, R.y + totalH, P.line, 1.5);
  for (let r = 0; r < cells.length; r++) for (let k = 0; k < cells[r].length; k++) {
    const isHead = r === 0 && header;
    text(c, String(cells[r][k] ?? ''), R.x + k * colW + 14, R.y + r * rowH + rowH / 2 + 9, isHead ? 25 : 24, isHead ? P.accent : P.ink, { maxW: colW - 28 });
  }
}

function drawCurve(c, P, R) {
  const { points, xLabel, yLabel } = activity.reveal.params;
  const x0 = R.x + 70, x1 = R.x + R.w - 40, y0 = R.y + R.h - 40, y1 = R.y + 20;
  for (let i = 1; i <= 3; i++) {
    line(c, x0, y0 - ((y0 - y1) * i) / 4, x1, y0 - ((y0 - y1) * i) / 4, P.line, 1);
    line(c, x0 + ((x1 - x0) * i) / 4, y0, x0 + ((x1 - x0) * i) / 4, y1, P.line, 1);
  }
  arrow(c, x0, y0, x1, y0, P.lineStrong, 2, 11);
  arrow(c, x0, y0, x0, y1, P.lineStrong, 2, 11);
  const pts = points.map(([px, py]) => [x0 + px * (x1 - x0), y0 - py * (y0 - y1)]);
  polyline(c, pts, P.accent, 4.5);
  for (const [px, py] of pts) dot(c, px, py, 4.5, P.accent);
  if (xLabel) text(c, xLabel, x1 - 6, y0 + 30, 22, P.muted, { align: 'right', maxW: 220 });
  if (yLabel) text(c, yLabel, x0 + 10, y1 + 4, 22, P.muted, { maxW: 220 });
}

function drawArt(c, cmds, P, R) {
  const ax = (x) => R.x + (x / 1000) * R.w, ay = (y) => R.y + (y / 620) * R.h;
  for (const cmd of cmds || []) {
    if (!cmd || typeof cmd !== 'object') continue;
    if (cmd.op === 'line') line(c, ax(cmd.x), ay(cmd.y), ax(cmd.u), ay(cmd.v), P.ink, 3);
    else if (cmd.op === 'dot') dot(c, ax(cmd.x), ay(cmd.y), Math.max(2, (cmd.r || 6) * (R.w / 1000)), P.ink);
    else if (cmd.op === 'circle') circle(c, ax(cmd.x), ay(cmd.y), Math.max(3, (cmd.r || 20) * (R.w / 1000)), { stroke: P.ink, lw: 3 });
    else if (cmd.op === 'arrow') arrow(c, ax(cmd.x), ay(cmd.y), ax(cmd.u), ay(cmd.v), P.ink, 3, 14);
    else if (cmd.op === 'arc') {
      c.save(); c.beginPath(); c.arc(ax(cmd.x), ay(cmd.y), Math.max(3, (cmd.r || 20) * (R.w / 1000)), Number(cmd.a || 0), Number(cmd.b || Math.PI * 2)); c.strokeStyle = P.ink; c.lineWidth = 3; c.stroke(); c.restore();
    } else if (cmd.op === 'poly' && Array.isArray(cmd.pts) && cmd.pts.length >= 2) {
      polyline(c, cmd.pts.map(([px, py]) => [ax(px), ay(py)]), P.ink, 3);
    } else if (cmd.op === 'text') {
      text(c, String(cmd.text ?? ''), ax(cmd.x), ay(cmd.y), Math.max(18, (cmd.size || 26) * (R.w / 1000)), P.ink, { maxW: Math.max(60, R.x + R.w - ax(cmd.x) - 4) });
    }
  }
}

function drawPreset(c, P, R, ref) {
  if (ref === 'preset://orbit-three-cases') {
    const cx = R.x + R.w * 0.68, cy = R.y + 190, rad = 96;
    circle(c, cx, cy, 0.77 * rad, { fill: P.accent, fillAlpha: 0.15, stroke: P.accent, lw: 2.5 });
    text(c, L('地球', 'Earth'), cx, cy + 9, 24, P.accent, { align: 'center' });
    [0.6, 1, 1.4].forEach((v, i) => {
      const { path, kind } = fly([v, 0], true);
      const col = i === 1 ? P.accent : P.soft, dash = i === 1 ? undefined : [6, 6];
      c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
      polyline(c, path.map(([x, y]) => [cx + x * rad, cy + y * rad]), col, i === 1 ? 4.5 : 2.5, { dash });
      c.restore();
      const ly = R.y + 74 + i * 68;
      line(c, R.x + 40, ly, R.x + 96, ly, col, i === 1 ? 4.5 : 2.5, dash);
      text(c, `${v}×`, R.x + 112, ly + 9, 28, i === 1 ? P.accent : P.ink, { maxW: 80 });
      text(c, kindLabel(kind), R.x + 184, ly + 9, 23, P.muted, { maxW: 180 });
    });
  } else if (ref === 'preset://source-card') {
    panel(c, R.x + 120, R.y + 14, R.w - 240, R.h - 110, { fill: P.paper, stroke: P.lineStrong, lw: 2.5, r: 16 });
    pill(c, L('史料卡', 'Source card'), R.x + 156, R.y + 40, { size: 24, fg: P.paper, bg: P.accent, padX: 14, padY: 6 });
    text(c, '“', R.x + R.w - 190, R.y + 116, 84, P.line, { align: 'center' });
    for (let i = 0; i < 4; i++) {
      const y = R.y + 124 + i * 44, x2 = R.x + R.w - 190 - (i % 2 ? 90 : 20);
      line(c, R.x + 160, y, x2, y, P.lineStrong, 3);
    }
    let tx = R.x + 156;
    for (const t of [L('史实', 'Fact'), L('解释', 'Interpretation'), L('拟写', 'Reconstruction')]) { const r = pill(c, t, tx, R.y + R.h - 78, { size: 21, fg: P.muted, bg: P.paper3, stroke: P.line, padX: 12, padY: 5 }); tx += r.w + 8; }
  } else if (ref === 'preset://error-diagnosis') {
    panel(c, R.x + 130, R.y + 14, R.w - 260, R.h - 110, { fill: P.paper, stroke: P.lineStrong, lw: 2.5, r: 16 });
    for (let i = 0; i < 3; i++) {
      const y = R.y + 86 + i * 52;
      dot(c, R.x + 176, y - 8, 15, P.accent, { fill: false, lw: 2 });
      text(c, String(i + 1), R.x + 176, y - 1, 20, P.accent, { align: 'center' });
      line(c, R.x + 204, y - 8, R.x + R.w - 190 - (i === 1 ? 120 : 20), y - 8, P.lineStrong, 3);
    }
    c.save(); c.strokeStyle = P.user; c.lineWidth = 4; c.beginPath(); c.ellipse(R.x + R.w / 2, R.y + 136, 190, 26, -0.03, 0, 2 * Math.PI); c.stroke(); c.restore();
    text(c, L('这一步错了', 'This step is wrong'), R.x + R.w / 2, R.y + 190, 26, P.user, { align: 'center' });
  }
}

function drawFallback(c, P) {
  panel(c, REVEAL.x, REVEAL.y, REVEAL.w, REVEAL.h, { fill: P.paper2, stroke: P.line, lw: 2.5, r: 18 });
  pill(c, L('静态卡', 'Static card'), 68, 1024, { size: 24, fg: P.paper, bg: P.accent, padX: 14, padY: 6 });
  const R = { x: 70, y: 1078, w: 1060, h: 400 };
  const fb = activity.fallback.static;
  if (fb.artRef) drawPreset(c, P, R, fb.artRef);
  else if (Array.isArray(fb.art)) drawArt(c, fb.art, P, R);
  let y = R.y + R.h - 78;
  y = wrap(c, fb.caption, R.x + 10, y, R.w - 20, 30, 26, P.ink, 1);
  wrap(c, fb.question, R.x + 10, y + 6, R.w - 20, 30, 26, P.accent, 1);
}

// ---------------- 分支与文案 ----------------
const fillInputs = (str) => String(str || '').replace(/\{input:([a-zA-Z0-9_-]+)\}/g, (_, id) => {
  const t = (st.text[id] || '').trim();
  if (t) return t;
  return L('（手写的，没逐字认出）', '(handwritten, not read word by word)');
});
const fallbackText = () => `${activity.fallback.static.caption} ${activity.fallback.static.question}`;

function showBranch() {
  if (!st.revealed || !activity) return;
  if (!st.branch) {
    const said = activity.elicit.inputs.filter((i) => i.kind !== 'draw').map((i) => st.text[i.id] || '').join(' ');
    st.branch = st.manual ? { kind: st.manual.kind, id: st.manual.id } : classifyLocal(activity, { text: said });
  }
  const when = st.branch.kind === 'unread' ? 'unread' : `${st.branch.kind}:${st.branch.id}`;
  const br = (activity.branches || []).find((b) => b.when === when);
  note.textContent = fillInputs(br ? br.respond : activity.expect.unread.respond);
}

function reveal() {
  if (!activity || !gateOpen(activity, stateOf())) return;
  ix('reveal', { step: activity.template, slot: 'activity' });
  st.revealed = true; st.branch = null;
  st.showFallback = Q.get('fallback') === '1' || !supported();
  if (st.showFallback) note.textContent = fallbackText(); else showBranch();
  pickEl.hidden = true; pickEl.replaceChildren();
  draw(); refreshDock();
}

function refreshDock() {
  const open = Boolean(activity) && gateOpen(activity, stateOf());
  doneBtn.hidden = !activity || st.revealed;
  doneBtn.disabled = !open;
  undoBtn.hidden = !activity || st.revealed || !Object.values(st.ink).some((r) => r.strokes && r.strokes.length);
  hintBtn.hidden = !activity || st.revealed || !activity.elicit.hint;
  againBtn.hidden = !activity || !st.revealed;
  flipBtn.hidden = !(activity && st.revealed && !st.showFallback && activity.reveal.kind === 'cards');
  flipBtn.textContent = st.flipped ? L('看正面', 'Front') : L('翻面', 'Flip');
  const textInk = Boolean(activity) && activity.elicit.inputs.some((i) => i.kind !== 'draw' && (st.ink[i.id]?.points || 0) > 0 && !(st.text[i.id] || '').trim());
  labelBtn.hidden = !activity || !(textInk || (st.revealed && st.branch?.kind === 'unread'));
  labelBtn.textContent = L('我来标意思', 'I’ll label it');
  const nq = st.revealed && !st.showFallback ? activity?.next?.question : '';
  nextEl.hidden = !nq;
  nextEl.textContent = nq ? L('下一问：', 'Next: ') + nq : '';
}

function openPick() {
  if (!activity) return;
  pickEl.replaceChildren();
  const p = document.createElement('p');
  p.textContent = L('你这一笔想说的是哪一种意思？选一个最接近的；原笔保留。', 'Which meaning did your marks express? Pick the closest; your ink stays.');
  pickEl.append(p);
  const add = (kind, id, label) => {
    const b = document.createElement('button'); b.type = 'button'; b.id = 'actPick-' + id; b.textContent = label;
    b.onclick = () => pickManual(kind, id, label); pickEl.append(b);
  };
  for (const b of activity.expect.branches) add('expect', b.id, b.label);
  for (const m of activity.expect.misconceptions || []) add('misconception', m.id, m.label);
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.id = 'actPickCancel';
  cancel.textContent = L('都不对，我再写', 'None — I will write it');
  cancel.onclick = () => { pickEl.hidden = true; pickEl.replaceChildren(); };
  pickEl.append(cancel);
  pickEl.hidden = false;
}

function pickManual(kind, id, label) {
  const textInputs = activity.elicit.inputs.filter((i) => i.kind !== 'draw');
  const inked = textInputs.filter((i) => (st.ink[i.id]?.points || 0) > 0);
  for (const inp of (inked.length ? inked : textInputs)) st.text[inp.id] = label;
  if (!gateOpen(activity, stateOf())) {
    note.textContent = L('先在框里写或画几笔，再标意思。', 'Write or sketch a few strokes in the box first, then label it.');
    return;
  }
  ix('reading_confirm', { origin: 'manual', intent: String(id).slice(0, 32), quote: String(label).slice(0, 40), step: activity.template, slot: 'activity' });
  st.manual = { kind, id }; st.branch = { kind, id }; st.revealed = true; st.showFallback = false;
  pickEl.hidden = true; pickEl.replaceChildren();
  showBranch(); draw(); refreshDock();
}

// ---------------- DOM ----------------
function renderInputs() {
  inputsEl.replaceChildren();
  if (!activity) return;
  for (const inp of activity.elicit.inputs) {
    const s = document.createElement('span');
    s.className = 'chip'; s.dataset.input = inp.id;
    s.textContent = (inp.kind === 'draw'
      ? L('✎ 在纸上框内画：', '✎ Draw in the box on the paper: ')
      : L('✎ 在纸上框内写或画：', '✎ Write or draw in the box on the paper: ')) + inp.label;
    inputsEl.append(s);
  }
}
function defaultControl(c) {
  const [a, b] = c.range || [0, 1];
  if (c.key === 'speed' && a <= 1.3 && 1.3 <= b) return 1.3;
  return clamp(1, a, b);
}
function renderControls() {
  controlsEl.replaceChildren();
  if (!activity) return;
  for (const c of activity.reveal.controls || []) {
    const wrapEl = document.createElement('label');
    const span = document.createElement('span'); span.textContent = c.label;
    const input = document.createElement('input'); input.type = 'range'; input.id = 'act-ctl-' + c.key;
    input.min = c.range[0]; input.max = c.range[1]; input.step = c.step; input.value = st.controls[c.key];
    const val = document.createElement('output'); val.textContent = Number(st.controls[c.key]).toFixed(2);
    input.oninput = () => { st.controls[c.key] = Number(input.value); val.textContent = Number(input.value).toFixed(2); draw(); };
    wrapEl.append(span, input, val); controlsEl.append(wrapEl);
  }
}
function updateChips() {
  for (const b of templatesEl.children) b.setAttribute('aria-pressed', activity && b.dataset.template === activity.template ? 'true' : 'false');
  if (activity) titleEl.textContent = ACTIVITY_META[activity.template]?.[lang] || L('互动卡', 'Interactive card');
}
function renderChips() {
  templatesEl.replaceChildren();
  for (const a of templatesFor(lang)) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.template = a.template;
    b.textContent = ACTIVITY_META[a.template]?.[lang] || a.template;
    b.onclick = () => load(a.template, a.subject === 'generic' ? 'physics' : a.subject);
    templatesEl.append(b);
  }
}

async function load(template, subject) {
  const seq = ++loadSeq;
  cur = null; stepAt = Date.now();
  st.ink = {}; st.text = {}; st.manual = null; st.revealed = false; st.branch = null; st.flipped = false; st.controls = {};
  st.showFallback = Q.get('fallback') === '1';
  note.textContent = ''; nextEl.hidden = true; pickEl.hidden = true; pickEl.replaceChildren(); controlsEl.replaceChildren();
  const body = { v: 1, subject, lang };
  if (template) body.template = template;
  let data = null;
  try {
    const res = await fetch('/api/ai/lesson-activity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) data = await res.json();
  } catch { data = null; }
  if (seq !== loadSeq) return;   // 连续切换模板：旧响应回来时不能覆盖新卡
  if (data?.activity) {
    activity = data.activity; source = data.source; fallback = Boolean(data.fallback); reason = data.reason || '';
  } else {
    // 服务不可用 / 接口失败：用同一份本地内置库，离线也能看互动卡。
    activity = pickActivity(subject, lang, template); source = 'library'; fallback = true; reason = 'offline';
  }
  if (!activity) { note.textContent = L('没有找到这张互动卡。', 'No card found.'); draw(); refreshDock(); return; }
  for (const c of activity.reveal.controls || []) st.controls[c.key] = defaultControl(c);
  st.lastSlot = null;
  note.textContent = L('在纸上的框里直接写或画；写够后点「写好了」，也可以先点「我来标意思」告诉我你写的意思。', 'Write or draw directly in the boxes on the paper. Tap Done when ready, or tap I’ll label it to tell me what you meant.');
  sourceEl.textContent = fallback ? L('本机练习卡', 'Local practice card') : L('为你的问题生成', 'Generated for your question');
  applyChrome();
  renderInputs(); renderControls(); updateChips(); draw(); refreshDock();
  if (st.showFallback) { st.revealed = true; note.textContent = fallbackText(); draw(); refreshDock(); }
}

// ---------------- 指针：在框内手写 ----------------
function toPaper(e) {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
}
function hitInput(x, y) {
  if (!activity) return null;
  for (const inp of [...activity.elicit.inputs].reverse()) {
    const b = mapBox(inp);
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return inp;
  }
  return null;
}
let cur = null;
canvas.addEventListener('pointerdown', (e) => {
  if (!activity || st.revealed) return;
  const [x, y] = toPaper(e), inp = hitInput(x, y);
  if (!inp) return;
  const ref = (st.ink[inp.id] ||= { points: 0, strokes: [] });
  const stroke = [[x, y]]; ref.strokes.push(stroke); ref.points += 1;
  st.lastSlot = inp.id;
  cur = { id: inp.id, stroke, ref, pointerType: e.pointerType || 'mouse', startedAt: Date.now() };
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  e.preventDefault(); draw(); refreshDock();
});
canvas.addEventListener('pointermove', (e) => {
  if (!cur) return;
  const [x, y] = toPaper(e), last = cur.stroke[cur.stroke.length - 1];
  if (Math.hypot(x - last[0], y - last[1]) < 1.5) return;
  cur.stroke.push([x, y]); cur.ref.points += 1; draw();
});
const endStroke = () => {
  if (!cur) return;
  const { id, pointerType, startedAt } = cur;
  cur = null; refreshDock();
  if (activity) ix('ink_burst', { slot: id, step: activity.template, pointerType, strokes: 1, firstStrokeMs: Math.max(0, startedAt - stepAt) });
};
canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);
canvas.addEventListener('lostpointercapture', endStroke);

// ---------------- 绑定 ----------------
function undoInk() {
  if (!activity || st.revealed) return;
  const withInk = activity.elicit.inputs.filter((i) => (st.ink[i.id]?.strokes || []).length > 0);
  if (!withInk.length) return;
  const target = withInk.find((i) => i.id === st.lastSlot) || withInk[withInk.length - 1];
  const id = target.id, ref = st.ink[id];
  ref.strokes.pop();
  ref.points = ref.strokes.reduce((n, s) => n + s.length, 0);
  if (!ref.strokes.length) { delete st.ink[id]; delete st.text[id]; }
  ix('revision', { action: 'undo', slot: id, step: activity.template });
  draw(); refreshDock();
}
doneBtn.onclick = reveal;
undoBtn.onclick = undoInk;
hintBtn.onclick = () => { if (activity?.elicit.hint) { note.textContent = activity.elicit.hint; ix('hint', { level: 1, step: activity.template, slot: 'activity' }); } };
labelBtn.onclick = () => (pickEl.hidden ? openPick() : (pickEl.hidden = true, pickEl.replaceChildren()));
againBtn.onclick = () => { if (activity) load(activity.template, subjectForRequest(activity)); };
flipBtn.onclick = () => { st.flipped = !st.flipped; draw(); refreshDock(); };

applyChrome();
renderChips();
const startTpl = Q.get('template');
const startSubject = ['physics', 'chemistry', 'history'].includes(Q.get('subject')) ? Q.get('subject') : 'physics';
const entry = startTpl ? templatesFor(lang).find((a) => a.template === startTpl) : null;
load(entry ? entry.template : null, entry ? (entry.subject === 'generic' ? 'physics' : entry.subject) : startSubject);

// 调试钩子（仅 ?dev=1，界面不可见）：供回归测试按实际框位落笔、核对对齐与材料框。
if (Q.get('dev') === '1') {
  window.__actLayout = () => ({
    inputs: activity ? activity.elicit.inputs.map((inp) => ({ id: inp.id, kind: inp.kind, ...mapBox(inp) })) : [],
    material: lastLayout?.material ? { x: lastLayout.material.x, y: lastLayout.material.y, w: lastLayout.material.w, h: lastLayout.material.h } : null,
    prompt: lastLayout?.prompt ? { ...lastLayout.prompt } : null,
    reveal: { ...REVEAL },
  });
}
