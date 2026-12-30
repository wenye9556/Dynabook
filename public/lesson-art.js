import { trace } from './lesson-gravity.js';
import { readBackLabel, READ_BACK_BOX } from './read-back.js';
import { palette, text, wrap, pill, pillWidth, panel, line, arrow, dot, circle, accentOf } from './sketch.js';

// 下方三格（初笔 / 取证 / 后笔）、代笔文字与读回行：r3 前五拍与第六拍共用，位置与 r2 审定画法一致。
export function paintFrames(c, p, lang, colors) {
  const ink = colors.ai, s = (z, e) => (lang === 'zh' ? z : e);
  const P = palette(), accent = accentOf(p.beat), lineC = P.lineStrong;
  function label(t, x, y, n = 36, color = ink, m = 1100) { text(c, t, x, y, n, color, { maxW: m }); }
  function frame(y, name, active) {
    panel(c, 45, y, 1110, 280, { fill: P.paper2, stroke: active ? accent : lineC, lw: active ? 4 : 2, r: 14, alpha: active ? 0.9 : 0.55 });
    pill(c, name, 64, y + 14, { size: 27, fg: active ? P.paper : accent, bg: active ? accent : P.paper3, stroke: active ? accent : P.line, padX: 14, padY: 6 });
  }
  c.save();
  frame(655, s('初笔 · 我的想法', 'First · my idea'), p.step === 'reason');
  frame(955, s('取证 · 我来检验', 'Test · check the evidence'), p.step === 'test');
  frame(1255, s('后笔 · 我的依据', 'Now · my reasoning'), p.step === 'explain');
  for (const [i, slot] of ['reason', 'test', 'explain'].entries()) {
    // DOM transcript above the sheet keeps the full text readable; ink is painted afterwards.
    if (p.words[slot] && !p.items.some(st => st.slot === slot)) {
      const words = [...p.words[slot]];
      const lines = []; let current = ''; c.font = "35px KaiTi, 'Segoe Print', serif";
      for (const ch of words) { if (ch === '\n' || c.measureText(current + ch).width > 995) { lines.push(current); current = ''; } if (ch !== '\n') current += ch; }
      if (current) lines.push(current);
      const samples = lines.slice(0, 4); if (lines.length > 4) samples[3] += '…';
      samples.forEach((row, j) => label(row, 82, READ_BACK_BOX.studentTextTop+i*300+j*48, 35, colors.user, 995));
    }
  }
  // 读回上纸：确认之后，用黑笔在初笔框标题行右侧写「我读到：…」；学生红字从下一行（754）开始，互不覆盖。
  if (p.reading?.quote) label(readBackLabel(p.reading.quote,lang), 560, 701, 28, ink, 580);
  c.restore();
}

const PARTICLE_POS = [[48, 367], [112, 420], [235, 379], [267, 478], [61, 490], [171, 460]];

// Same witnesses as lesson-cards.js; diagrams are teaching models, not historical artifacts or experiments.
export function paintCard(c, p, lang, colors) {
  const zh = lang === 'zh', s = (z, e) => (zh ? z : e);
  const P = palette(), accent = accentOf(p.beat), lineC = P.lineStrong, ink = colors.ai;
  const route = p.reading?.intent;
  const textOf = (v) => (typeof v === 'string' ? v : v?.[lang] ?? v?.zh ?? '');
  c.save();
  pill(c, s('教学示意', 'Teaching diagram'), 46, 44, { size: 26, fg: P.paper, bg: accent, padX: 16, padY: 7 });
  if (p.beat[0] === 'H') {
    const dates = p.beat === 'H4' && route === 'b' ? [44, 43, 31] : p.beat === 'H2' && route === 'b' ? [43, 31] : p.beat === 'H1' && route === 'a' ? [44, 43] : p.beat === 'H4' && route === 'a' || p.beat === 'H5' && route ? [44, 27] : p.beat === 'H1' ? [44] : [];
    if (dates.length) {
      const y = 370, x0 = 160, x1 = 1040;
      arrow(c, x0, y, x1, y, accent, 4, 14);
      const spacing = dates.length > 1 ? (x1 - x0 - 80) / (dates.length - 1) : 0;
      dates.forEach((year, i) => {
        const x = dates.length > 1 ? x0 + 40 + spacing * i : (x0 + x1) / 2;
        const label = s(`前 ${year} 年`, `${year} BCE`), w = pillWidth(c, label, 30, 16);
        pill(c, label, x - w / 2, y - 92, { size: 30, fg: accent, bg: P.paper3, stroke: accent, padX: 16, padY: 8 });
        line(c, x, y - 26, x, y - 12, accent, 3);
        circle(c, x, y, 19, { fill: P.paper, stroke: accent, lw: 2.5 });
        dot(c, x, y, 11, accent);
      });
      text(c, s('时间向右 · 非等距', 'Time moves right · not to scale'), x0, 462, 31, P.muted, { maxW: 640 });
    } else {
      const left = p.beat === 'H2' ? s('提问者', 'Questioner') : p.beat === 'H3' ? s('起因', 'Cause') : s('我的主张', 'My claim');
      const right = p.beat === 'H2' ? s('证人', 'Witness') : p.beat === 'H3' ? s('权力变化', 'Shift in power') : s('证据', 'Evidence');
      for (const [x, name] of [[125, left], [735, right]]) {
        panel(c, x, 285, 340, 200, { fill: P.paper2, stroke: lineC, lw: 3, r: 16 });
        panel(c, x + 22, 312, 6, 146, { fill: accent, r: 3 });
        text(c, name, x + 44, 392, 38, ink, { maxW: 276 });
      }
      arrow(c, 492, 388, 708, 388, accent, 4, 16);
    }
  } else if (p.beat[0] === 'C') {
    const densities = route === 'a' && ['C1', 'C3'].includes(p.beat);
    const equal = route === 'b' && p.beat === 'C3';
    const moments = (route === 'b' && p.beat === 'C1') || (route === 'a' && p.beat === 'C2');
    const saltControl = p.beat === 'C2' && route === 'b';
    const micro = p.beat === 'C4' && route || p.beat === 'C5' && route;
    const names = densities ? ['0.92', '1.10'] : equal ? ['0.92', '1.00'] : moments ? [s('刚搅完', 'Just stirred'), s('静置后', 'After standing')] : p.beat === 'C3' ? ['0.92', '1.10'] : p.beat === 'C4' ? [s('盐水', 'Salt water'), s('油水', 'Oil and water')] : p.beat === 'C5' && route === 'b' ? [s('乳化油水', 'Emulsion'), s('糖水', 'Sugar water')] : p.beat === 'C5' ? [s('油水', 'Oil and water'), s('加洗涤剂', 'With detergent')] : [s('盐水', 'Salt water'), s('油水', 'Oil and water')];
    [180, 695].forEach((x, i) => {
      const top = 245, bottom = 530, w = 320;
      panel(c, x + 4, 325, w - 8, bottom - 327, { fill: accent, alpha: 0.08, r: 10 });
      c.save(); c.strokeStyle = ink; c.lineWidth = 4; c.lineJoin = 'round';
      c.beginPath(); c.moveTo(x, top); c.lineTo(x, bottom - 16); c.quadraticCurveTo(x, bottom, x + 16, bottom);
      c.lineTo(x + w - 16, bottom); c.quadraticCurveTo(x + w, bottom, x + w, bottom - 16); c.lineTo(x + w, top); c.stroke();
      c.restore();
      line(c, x + 4, 325, x + w - 4, 325, lineC, 2.5);
      const name = textOf(names[i]), nw = pillWidth(c, name, 30, 14);
      pill(c, name, x + w / 2 - nw / 2, top - 58, { size: 30, fg: accent, bg: P.paper3, stroke: accent, padX: 14, padY: 7 });
      if (densities || equal && !i || moments && i || saltControl && i) line(c, x + 6, densities && i ? 480 : 377, x + w - 6, densities && i ? 480 : 377, accent, 3.5, [10, 9]);
      if (moments && !i || micro || equal && i) for (const [j, [a, b]] of PARTICLE_POS.entries()) {
        if (equal && i) { dot(c, x + a, b, 9, ink); continue; }
        if (p.beat === 'C4' && !i) { circle(c, x + a, b - 11, 15, { stroke: ink, lw: 2.5 }); text(c, j % 2 ? '−' : '+', x + a, b - 1, 26, ink, { align: 'center' }); }
        else dot(c, x + a, b, p.beat === 'C5' && route === 'b' && i ? 5 : 15, ink, { fill: i === 1 && p.beat === 'C5' && route === 'b' });
      }
    });
    text(c, s('不按实际比例', 'Not to scale'), 180, 606, 31, P.muted, { maxW: 600 });
  } else {
    const x = 466, y = 160, r = 207;
    const coords = ([a, b]) => [x + r * (a - 475) / 278, y + r * (b - 176) / 278];
    c.save(); c.beginPath(); c.rect(38, 108, 1124, 492); c.clip();
    circle(c, x, y + r, .77 * r, { fill: accent, fillAlpha: 0.16, stroke: accent, lw: 3 });
    circle(c, x, y + r, r, { stroke: ink, lw: 4 });
    dot(c, x, y, 11, ink);
    if (p.beat === 'P4' && !route) {
      // The launch condition is known; trajectories appear only after the student's claim.
      line(c, x, y, x + 155, y, lineC, 4, [10, 7]);
      dot(c, x, y, 11, ink);
    } else {
      const speeds = p.beat === 'P4' ? [1.3, 1.5] : [1];
      speeds.forEach((n, i) => {
        const pts = trace([n, 0]).line.map(coords);
        c.save(); c.strokeStyle = i ? accent : ink; c.lineWidth = i ? 4 : 4.5; c.lineCap = 'round'; c.lineJoin = 'round';
        c.setLineDash(i ? [4, 9] : [15, 11]);
        c.beginPath(); pts.forEach(([px, py], j) => (j ? c.lineTo(px, py) : c.moveTo(px, py))); c.stroke();
        c.restore();
      });
      if (p.beat === 'P3' || (p.beat === 'P2' && route === 'b')) for (const [i, a] of [0.6, 1.85].entries()) {
        if (i === 1 && route !== 'b') continue;
        const u = x + r * Math.sin(a), v = y + r * (1 - Math.cos(a));
        circle(c, u, v, 17, { fill: accent });
        text(c, i ? 'B' : 'A', u, v + 9, 24, P.paper, { align: 'center' });
      }
      if (p.beat === 'P5' && route === 'a' && ['explain', 'done'].includes(p.step)) line(c, x, y, 1100, y, accent, 4, [5, 12]);
      if (p.beat === 'P5' && route === 'b') {
        circle(c, x + 44, y + 44, 26, { stroke: ink, lw: 3 });
        text(c, s('人 · 舱', 'Person · craft'), x + 82, y + 54, 32, ink, { maxW: 240 });
      }
    }
    c.restore();
    text(c, p.beat === 'P4' ? s('同一发射点 · 只显示局部', 'Same launch point · partial view') : s('中心引力模型 · 忽略阻力和自转', 'Central-force model · no drag or rotation'), 75, 625, 31, P.muted, { maxW: 1040 });
  }
  c.restore();
  paintFrames(c, p, lang, colors);
}
