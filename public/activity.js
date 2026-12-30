// Module 3 · 互动卡渲染页（M5）：把声明式 DIS-0 实例画到同一张纸上。
// 学生先在框里画 / 写 → 门控够了才点「写好了」→ 按所写分路给出回应 → 揭示对照（sim / cards / annotate / timeline / table / curve）。
// 不执行模型代码、不写证据账本、不打分；离线或接口失败时直接回落到本地内置库。
import { pickActivity, templatesFor, ACTIVITY_META } from './interact-library.js';
import { gateOpen, classifyLocal } from './interact-schema.js';
import { fly } from './orbit.js';
import { getLang, readPreferredLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);
let lang = readPreferredLang(location.search, localStorage) || (getLang() === 'en' ? 'en' : 'zh');
const L = (zh, en) => (lang === 'en' ? en : zh);
const W = 1200, H = 1600;
const IN = { x: 50, y: 300, s: 1.1 };
const REVEAL = { x: 50, y: 1010, w: 1100, h: 490 };
const KINDS = ['sim', 'cards', 'annotate', 'timeline', 'table', 'curve'];

const canvas = $('actPaper'), note = $('actNote'), nextEl = $('actNext'), inputsEl = $('actInputs'), controlsEl = $('actControls');
const doneBtn = $('actDone'), labelBtn = $('actLabel'), hintBtn = $('actHint'), againBtn = $('actAgain'), flipBtn = $('actFlip');
const pickEl = $('actPick'), templatesEl = $('actTemplates'), titleEl = $('actTitle'), sourceEl = $('actSource');

let activity = null, source = 'library', fallback = true, reason = 'offline', loadSeq = 0;
const st = { ink: {}, text: {}, manual: null, revealed: false, branch: null, flipped: false, controls: {}, showFallback: Q.get('fallback') === '1' };

if (Q.get('eink') === '1' || localStorage.getItem('dyna.eink') === '1') document.body.classList.add('eink');
document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';

const mapBox = (b) => ({ x: IN.x + b.x * IN.s, y: IN.y + b.y * IN.s, w: b.w * IN.s, h: b.h * IN.s });

// 页面固定文案（按钮 / 标题 / 无障碍标签）都按界面语言设置，英文界面不留中文。
function applyChrome() {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.title = 'Dynabook · ' + L('互动卡', 'Interactive cards');
  if (!activity) titleEl.textContent = L('互动卡', 'Interactive cards');
  doneBtn.textContent = L('写好了', 'Done');
  hintBtn.textContent = L('给一点提示', 'A hint');
  againBtn.textContent = L('换一张', 'Another card');
  labelBtn.textContent = L('我来标意思', 'I’ll label it');
  templatesEl.setAttribute('aria-label', L('互动模板', 'Interactive templates'));
  canvas.setAttribute('aria-label', L('互动纸面', 'Interactive paper'));
}
const palette = () => {
  const s = getComputedStyle(document.body), g = (k) => s.getPropertyValue(k).trim();
  return { paper: g('--paper'), paper2: g('--paper-2'), ink: g('--ink'), soft: g('--ink-soft'), muted: g('--muted'), line: g('--line-strong'), accent: g('--accent'), user: g('--ink-user') };
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function text(c, str, x, y, size, color, maxW = 1080) {
  c.save(); c.fillStyle = color; c.font = `${size}px KaiTi, 'Segoe Print', serif`; c.textBaseline = 'alphabetic';
  c.fillText(String(str ?? ''), x, y, maxW); c.restore();
}
// 按字 / 词折行；返回下一行基线。超出行数时末行加省略号（不静默截断学生原文，只截显示）。
function drawWrapped(c, str, x, y, maxW, lineH, size, color, maxLines = 3) {
  c.save(); c.fillStyle = color; c.font = `${size}px KaiTi, 'Segoe Print', serif`; c.textBaseline = 'alphabetic';
  const tokens = String(str || '').match(/[A-Za-z0-9'’.,;:!?()\-]+|\s+|[\s\S]/gu) || [];
  const lines = []; let cur = '';
  for (const t of tokens) {
    if (c.measureText(cur + t).width > maxW && cur.trim()) { lines.push(cur); cur = t.trimStart(); } else cur += t;
  }
  if (cur.trim()) lines.push(cur);
  const use = lines.slice(0, maxLines);
  if (lines.length > maxLines && use.length) use[use.length - 1] = use[use.length - 1].slice(0, -1) + '…';
  use.forEach((ln, i) => c.fillText(ln, x, y + i * lineH, maxW));
  c.restore();
  return y + Math.max(1, use.length) * lineH;
}
function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, w, h, r);
  else { c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
}
function polyline(c, pts, color, width) {
  if (!pts || pts.length < 2) return;
  c.save(); c.strokeStyle = color; c.lineWidth = width; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); c.restore();
}

// ---------------- 状态与门控 ----------------
function stateOf() {
  const out = {};
  for (const inp of activity.elicit.inputs) {
    const ink = st.ink[inp.id] || { points: 0 };
    if (inp.kind === 'draw') out[inp.id] = { minPoints: ink.points, points: ink.points };
    else out[inp.id] = { chars: (st.text[inp.id] || '').trim().length };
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
  c.save(); c.strokeStyle = P.line; c.globalAlpha = 0.22; c.lineWidth = 1;
  for (let y = 120; y < H; y += 56) { c.beginPath(); c.moveTo(40, y); c.lineTo(W - 40, y); c.stroke(); }
  c.restore();
  if (!activity) { text(c, L('正在取互动卡…', 'Loading the card…'), 60, 200, 38, P.ink, 1080); return; }
  const meta = ACTIVITY_META[activity.template]?.[lang] || activity.template;
  text(c, meta, 56, 78, 32, P.accent, 1080);
  drawWrapped(c, activity.goal, 56, 132, 1080, 40, 30, P.ink, 2);
  drawWrapped(c, activity.elicit.prompt, 56, 224, 1080, 44, 34, P.ink, 2);
  for (const inp of activity.elicit.inputs) drawInput(c, inp, P);
  if (st.revealed) {
    if (st.showFallback || !supported()) drawFallback(c, P);
    else drawReveal(c, P);
  } else {
    c.save(); c.setLineDash([12, 10]); c.strokeStyle = P.line; c.lineWidth = 3; c.strokeRect(REVEAL.x, REVEAL.y, REVEAL.w, REVEAL.h); c.restore();
    text(c, L('写完后点「写好了」，这里出现对照。', 'Finish writing, then tap Done to see the comparison.'), REVEAL.x + 70, REVEAL.y + 230, 32, P.muted, REVEAL.w - 140);
  }
  const foot = fallback ? L('本机练习卡 · 不记入证据、不打分', 'Local practice card · no evidence, no grade') : L('按你的问题生成 · 不记入证据、不打分', 'Generated for your question · no evidence, no grade');
  text(c, foot, 56, 1568, 24, P.muted, 1080);
}

function drawInput(c, inp, P) {
  const b = mapBox(inp.box);
  c.save();
  c.strokeStyle = P.line; c.lineWidth = 3; c.strokeRect(b.x, b.y, b.w, b.h);
  text(c, '✎ ' + inp.label, b.x + 14, b.y + 38, 28, P.accent, b.w - 28);
  const ink = st.ink[inp.id];
  if (ink) for (const s of ink.strokes) polyline(c, s, P.user, 5);
  if (inp.kind !== 'draw' && (st.text[inp.id] || '').trim()) {
    drawWrapped(c, st.text[inp.id], b.x + 16, b.y + 88, b.w - 32, 40, 32, P.ink, Math.max(1, Math.floor((b.h - 96) / 40)));
  }
  c.restore();
}

function drawReveal(c, P) {
  c.save(); c.strokeStyle = P.line; c.lineWidth = 3; c.strokeRect(REVEAL.x, REVEAL.y, REVEAL.w, REVEAL.h);
  text(c, L('对照结果', 'What the model shows'), 72, 1056, 30, P.accent, 400);
  c.restore();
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

function drawSim(c, P, R) {
  const p = activity.reveal.params;
  const range = Array.isArray(p.speedRange) ? p.speedRange : [0, 2];
  const v = Number(st.controls.speed ?? clamp(1, range[0], range[1]));
  const cx = R.x + R.w / 2, cy = R.y + R.h / 2, rad = Math.min(R.h / 2 - 8, 168);
  c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
  c.beginPath(); c.arc(cx, cy, (p.surface || 0.77) * rad, 0, 2 * Math.PI); c.strokeStyle = P.line; c.lineWidth = 3; c.stroke();
  const { path, kind } = fly([v, 0], true);
  c.beginPath(); c.strokeStyle = P.accent; c.lineWidth = 4;
  path.forEach(([x, y], i) => { const px = cx + x * rad, py = cy + y * rad; i ? c.lineTo(px, py) : c.moveTo(px, py); });
  c.stroke();
  c.beginPath(); c.arc(cx, cy - rad, 6, 0, 2 * Math.PI); c.fillStyle = P.accent; c.fill();
  c.restore();
  text(c, `v = ${v.toFixed(2)} × ${L('圆速', 'circular speed')}`, R.x + 14, R.y + 36, 28, P.ink, 420);
  text(c, kindLabel(kind), R.x + 14, R.y + R.h - 16, 28, P.ink, 420);
  if (Array.isArray(activity.reveal.overlay) && activity.reveal.overlay.length) text(c, L('你的预测在红笔框里', 'Your sketch stays in red above'), R.x + R.w - 360, R.y + R.h - 16, 24, P.muted, 350);
}

function drawCards(c, P, R) {
  const p = activity.reveal.params;
  c.save(); c.fillStyle = P.paper2; c.strokeStyle = P.line; c.lineWidth = 3;
  roundRect(c, R.x + 40, R.y + 4, R.w - 80, R.h - 8, 16); c.fill(); c.stroke();
  if (!st.flipped) {
    drawWrapped(c, p.front || '', R.x + 84, R.y + 78, R.w - 168, 48, 36, P.ink, 5);
  } else {
    const b = p.back || {};
    const rows = [[L('来源', 'Source'), b.source], [L('立场', 'Stance'), b.stance], [L('背景', 'Context'), b.context], [L('对照', 'Contrast'), b.contrast]];
    let y = R.y + 56;
    for (const [k, v] of rows) {
      if (!v) continue;
      text(c, k, R.x + 84, y, 24, P.accent, 150);
      y = drawWrapped(c, v, R.x + 250, y, R.w - 340, 32, 25, P.ink, 2) + 4;
    }
    if (Array.isArray(b.tags) && b.tags.length) text(c, b.tags.join(' · '), R.x + 84, Math.min(y + 6, R.y + R.h - 22), 24, P.muted, R.w - 168);
  }
  c.restore();
}

function drawAnnotate(c, P, R) {
  const p = activity.reveal.params;
  let y = drawWrapped(c, p.problem || '', R.x + 10, R.y + 44, R.w - 20, 42, 30, P.ink, 4);
  y = Math.max(y, R.y + 150);
  text(c, L(`✎ 被圈出的第 ${p.markStep} 步`, `✎ Step ${p.markStep} is marked`), R.x + 10, y + 14, 28, P.user, R.w - 20);
  y = drawWrapped(c, p.note || '', R.x + 10, y + 58, R.w - 20, 34, 26, P.ink, 2);
  drawWrapped(c, p.fix || '', R.x + 10, y + 4, R.w - 20, 34, 26, P.ink, 2);
}

const yearLabel = (y) => (y < 0 ? (lang === 'zh' ? `前 ${-y} 年` : `${-y} BCE`) : (lang === 'zh' ? `${y} 年` : `${y} CE`));

function drawTimeline(c, P, R) {
  const events = activity.reveal.params.events || [];
  const n = events.length, x0 = R.x + 90, x1 = R.x + R.w - 90, y = R.y + 190;
  c.save(); c.strokeStyle = P.accent; c.lineWidth = 4; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke();
  for (let i = 0; i < n; i++) {
    const e = events[i], x = n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1);
    c.beginPath(); c.arc(x, y, 8, 0, 2 * Math.PI); c.fillStyle = P.accent; c.fill();
    text(c, yearLabel(e.year), x - 70, y - 26, 26, P.ink, 140);
    drawWrapped(c, e.label, x - 72, y + 44, 150, 28, 21, P.ink, 2);
  }
  c.restore();
  text(c, L('时间向右 · 非等距', 'Time moves right · not to scale'), R.x + 10, R.y + R.h - 8, 22, P.muted, 420);
}

function drawTable(c, P, R) {
  const { cols, rows } = activity.reveal.params;
  const header = Array.isArray(cols) && cols.length ? cols : null;
  const cells = header ? [header, ...rows] : rows;
  const nCols = Math.max(...cells.map((r) => r.length));
  const rowH = Math.min(64, (R.h - 10) / cells.length), colW = (R.w - 10) / nCols;
  c.save(); c.strokeStyle = P.line; c.lineWidth = 2;
  for (let r = 0; r <= cells.length; r++) { const y = R.y + r * rowH; c.beginPath(); c.moveTo(R.x, y); c.lineTo(R.x + nCols * colW, y); c.stroke(); }
  for (let k = 0; k <= nCols; k++) { const x = R.x + k * colW; c.beginPath(); c.moveTo(x, R.y); c.lineTo(x, R.y + cells.length * rowH); c.stroke(); }
  c.restore();
  for (let r = 0; r < cells.length; r++) for (let k = 0; k < cells[r].length; k++) {
    text(c, String(cells[r][k] ?? ''), R.x + k * colW + 8, R.y + r * rowH + rowH / 2 + 9, 24, r === 0 && header ? P.accent : P.ink, colW - 16);
  }
}

function drawCurve(c, P, R) {
  const { points, xLabel, yLabel } = activity.reveal.params;
  const x0 = R.x + 70, x1 = R.x + R.w - 40, y0 = R.y + R.h - 40, y1 = R.y + 20;
  c.save(); c.strokeStyle = P.line; c.lineWidth = 2; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y0); c.moveTo(x0, y0); c.lineTo(x0, y1); c.stroke();
  c.strokeStyle = P.accent; c.lineWidth = 4; c.beginPath();
  points.forEach(([px, py], i) => { const x = x0 + px * (x1 - x0), y = y0 - py * (y0 - y1); i ? c.lineTo(x, y) : c.moveTo(x, y); });
  c.stroke(); c.restore();
  if (xLabel) text(c, xLabel, x1 - 90, y0 + 28, 22, P.muted, 180);
  if (yLabel) text(c, yLabel, x0 + 8, y1 + 4, 22, P.muted, 180);
}

function drawArt(c, cmds, P, R) {
  const ax = (x) => R.x + (x / 1000) * R.w, ay = (y) => R.y + (y / 620) * R.h;
  c.save(); c.strokeStyle = P.ink; c.fillStyle = P.ink; c.lineWidth = 3;
  for (const cmd of cmds || []) {
    if (!cmd || typeof cmd !== 'object') continue;
    if (cmd.op === 'line') { c.beginPath(); c.moveTo(ax(cmd.x), ay(cmd.y)); c.lineTo(ax(cmd.u), ay(cmd.v)); c.stroke(); }
    else if (cmd.op === 'dot') { c.beginPath(); c.arc(ax(cmd.x), ay(cmd.y), Math.max(2, (cmd.r || 6) * (R.w / 1000)), 0, 2 * Math.PI); c.fill(); }
    else if (cmd.op === 'circle') { c.beginPath(); c.arc(ax(cmd.x), ay(cmd.y), Math.max(3, (cmd.r || 20) * (R.w / 1000)), 0, 2 * Math.PI); c.stroke(); }
    else if (cmd.op === 'arrow') {
      const x1 = ax(cmd.x), y1 = ay(cmd.y), x2 = ax(cmd.u), y2 = ay(cmd.v), a = Math.atan2(y2 - y1, x2 - x1);
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
      c.beginPath(); c.moveTo(x2, y2); c.lineTo(x2 - 16 * Math.cos(a - 0.4), y2 - 16 * Math.sin(a - 0.4)); c.moveTo(x2, y2); c.lineTo(x2 - 16 * Math.cos(a + 0.4), y2 - 16 * Math.sin(a + 0.4)); c.stroke();
    } else if (cmd.op === 'arc') {
      c.beginPath(); c.arc(ax(cmd.x), ay(cmd.y), Math.max(3, (cmd.r || 20) * (R.w / 1000)), Number(cmd.a || 0), Number(cmd.b || Math.PI * 2)); c.stroke();
    } else if (cmd.op === 'poly' && Array.isArray(cmd.pts) && cmd.pts.length >= 2) {
      c.beginPath(); cmd.pts.forEach(([px, py], i) => (i ? c.lineTo(ax(px), ay(py)) : c.moveTo(ax(px), ay(py)))); c.stroke();
    } else if (cmd.op === 'text') {
      text(c, String(cmd.text ?? ''), ax(cmd.x), ay(cmd.y), Math.max(18, (cmd.size || 26) * (R.w / 1000)), P.ink, Math.max(60, R.x + R.w - ax(cmd.x) - 4));
    }
  }
  c.restore();
}

function drawPreset(c, P, R, ref) {
  c.save();
  if (ref === 'preset://orbit-three-cases') {
    const cx = R.x + R.w / 2, cy = R.y + 170, rad = 104;
    c.beginPath(); c.arc(cx, cy, 0.77 * rad, 0, 2 * Math.PI); c.strokeStyle = P.line; c.lineWidth = 3; c.stroke();
    [0.6, 1, 1.4].forEach((v, i) => {
      const { path } = fly([v, 0], true);
      c.beginPath(); c.strokeStyle = i === 1 ? P.accent : P.soft; c.lineWidth = i === 1 ? 4 : 2.5;
      path.forEach(([x, y], j) => { const px = cx + x * rad, py = cy + y * rad; j ? c.lineTo(px, py) : c.moveTo(px, py); });
      c.stroke();
      text(c, `${v}×`, R.x + 14, R.y + 60 + i * 42, 26, i === 1 ? P.accent : P.soft, 120);
    });
  } else if (ref === 'preset://source-card') {
    c.fillStyle = P.paper2; c.strokeStyle = P.line; c.lineWidth = 3; roundRect(c, R.x + 120, R.y + 20, R.w - 240, R.h - 130, 14); c.fill(); c.stroke();
    for (let i = 0; i < 4; i++) { c.beginPath(); c.strokeStyle = P.line; c.moveTo(R.x + 180, R.y + 86 + i * 44); c.lineTo(R.x + R.w - 180 - i * 30, R.y + 86 + i * 44); c.stroke(); }
    text(c, L('史料卡', 'Source card'), R.x + 150, R.y + 62, 28, P.accent, 200);
  } else if (ref === 'preset://error-diagnosis') {
    c.fillStyle = P.paper2; c.strokeStyle = P.line; c.lineWidth = 3; roundRect(c, R.x + 140, R.y + 20, R.w - 280, R.h - 130, 14); c.fill(); c.stroke();
    for (let i = 0; i < 3; i++) text(c, `${i + 1}. ` + '———'.repeat(4), R.x + 190, R.y + 86 + i * 48, 28, P.ink, R.w - 420);
    c.beginPath(); c.strokeStyle = P.user; c.lineWidth = 4; c.ellipse(R.x + 420, R.y + 134, 110, 26, -0.05, 0, 2 * Math.PI); c.stroke();
  }
  c.restore();
}

function drawFallback(c, P) {
  c.save(); c.strokeStyle = P.line; c.lineWidth = 3; c.strokeRect(REVEAL.x, REVEAL.y, REVEAL.w, REVEAL.h);
  text(c, L('静态卡', 'Static card'), 72, 1056, 30, P.accent, 400); c.restore();
  const R = { x: 70, y: 1078, w: 1060, h: 400 };
  const fb = activity.fallback.static;
  if (fb.artRef) drawPreset(c, P, R, fb.artRef);
  else if (Array.isArray(fb.art)) drawArt(c, fb.art, P, R);
  let y = R.y + R.h - 78;
  y = drawWrapped(c, fb.caption, R.x + 10, y, R.w - 20, 30, 26, P.ink, 1);
  drawWrapped(c, fb.question, R.x + 10, y + 6, R.w - 20, 30, 26, P.accent, 1);
}

// ---------------- 分支与文案 ----------------
const fillInputs = (str) => String(str || '').replace(/\{input:([a-zA-Z0-9_-]+)\}/g, (_, id) => (st.text[id] || '').trim() || L('（你画的）', '(your sketch)'));
const fallbackText = () => `${activity.fallback.static.caption} ${activity.fallback.static.question}`;

function showBranch() {
  if (!st.revealed || !activity) return;
  if (!st.branch) {
    const said = activity.elicit.inputs.filter((i) => i.kind !== 'draw').map((i) => st.text[i.id] || '').join(' ');
    st.branch = classifyLocal(activity, { text: said });
  }
  const when = st.branch.kind === 'unread' ? 'unread' : `${st.branch.kind}:${st.branch.id}`;
  const br = (activity.branches || []).find((b) => b.when === when);
  note.textContent = fillInputs(br ? br.respond : activity.expect.unread.respond);
}

function reveal() {
  if (!activity || !gateOpen(activity, stateOf())) return;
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
  for (const inp of activity.elicit.inputs) if (inp.kind !== 'draw' && !(st.text[inp.id] || '').trim()) st.text[inp.id] = label;
  syncTextInputs();
  if (!gateOpen(activity, stateOf())) {
    note.textContent = L('先在框里画一笔，再标意思。', 'Draw in the box first, then label it.');
    return;
  }
  st.manual = { kind, id }; st.branch = { kind, id }; st.revealed = true; st.showFallback = false;
  pickEl.hidden = true; pickEl.replaceChildren();
  showBranch(); draw(); refreshDock();
}

// ---------------- DOM ----------------
function renderInputs() {
  inputsEl.replaceChildren();
  if (!activity) return;
  for (const inp of activity.elicit.inputs) {
    if (inp.kind === 'draw') {
      const s = document.createElement('span'); s.className = 'chip'; s.dataset.input = inp.id;
      s.textContent = L('✎ 在纸上框内画：', '✎ Draw in the box on the paper: ') + inp.label;
      inputsEl.append(s);
    } else {
      const wrap = document.createElement('label'); wrap.className = 'field'; wrap.dataset.input = inp.id;
      const span = document.createElement('span'); span.textContent = L('写一句：', 'Write: ') + inp.label;
      const input = document.createElement('input'); input.type = 'text'; input.id = 'act-in-' + inp.id;
      input.maxLength = inp.maxChars || 80; input.autocomplete = 'off'; input.value = st.text[inp.id] || '';
      input.setAttribute('aria-label', inp.label);
      input.oninput = () => { st.text[inp.id] = input.value; draw(); refreshDock(); };
      wrap.append(span, input); inputsEl.append(wrap);
    }
  }
}
function syncTextInputs() {
  for (const inp of activity?.elicit.inputs || []) {
    if (inp.kind === 'draw') continue;
    const el = document.getElementById('act-in-' + inp.id);
    if (el && el.value !== (st.text[inp.id] || '')) el.value = st.text[inp.id] || '';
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
    const wrap = document.createElement('label');
    const span = document.createElement('span'); span.textContent = c.label;
    const input = document.createElement('input'); input.type = 'range'; input.id = 'act-ctl-' + c.key;
    input.min = c.range[0]; input.max = c.range[1]; input.step = c.step; input.value = st.controls[c.key];
    const val = document.createElement('output'); val.textContent = Number(st.controls[c.key]).toFixed(2);
    input.oninput = () => { st.controls[c.key] = Number(input.value); val.textContent = Number(input.value).toFixed(2); draw(); };
    wrap.append(span, input, val); controlsEl.append(wrap);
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
  cur = null;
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
    const b = mapBox(inp.box);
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
  cur = { id: inp.id, stroke, ref };
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  e.preventDefault(); draw(); refreshDock();
});
canvas.addEventListener('pointermove', (e) => {
  if (!cur) return;
  const [x, y] = toPaper(e), last = cur.stroke[cur.stroke.length - 1];
  if (Math.hypot(x - last[0], y - last[1]) < 1.5) return;
  cur.stroke.push([x, y]); cur.ref.points += 1; draw();
});
const endStroke = () => { if (cur) { cur = null; refreshDock(); } };
canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);
canvas.addEventListener('lostpointercapture', endStroke);

// ---------------- 绑定 ----------------
doneBtn.onclick = reveal;
hintBtn.onclick = () => { if (activity?.elicit.hint) note.textContent = activity.elicit.hint; };
labelBtn.onclick = () => (pickEl.hidden ? openPick() : (pickEl.hidden = true, pickEl.replaceChildren()));
againBtn.onclick = () => { if (activity) load(activity.template, subjectForRequest(activity)); };
flipBtn.onclick = () => { st.flipped = !st.flipped; draw(); refreshDock(); };

applyChrome();
renderChips();
const startTpl = Q.get('template');
const startSubject = ['physics', 'chemistry', 'history'].includes(Q.get('subject')) ? Q.get('subject') : 'physics';
const entry = startTpl ? templatesFor(lang).find((a) => a.template === startTpl) : null;
load(entry ? entry.template : null, entry ? (entry.subject === 'generic' ? 'physics' : entry.subject) : startSubject);
