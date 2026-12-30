import {trace} from './lesson-gravity.js';
import {readBackLabel, READ_BACK_BOX} from './read-back.js';

function accentOf(beat) {
  const css = getComputedStyle(document.body);
  return css.getPropertyValue(`--${beat[0] === 'H' ? 'subject-history-ink' : beat[0] === 'C' ? 'teal' : 'subject-physics-ink'}`).trim();
}

// 下方三格（初笔 / 取证 / 后笔）、代笔文字与读回行：r3 前五拍与第六拍共用，位置与 r2 审定画法一致。
export function paintFrames(c, p, lang, colors) {
  const ink = colors.ai, s = (z, e) => (lang === 'zh' ? z : e);
  const accent = accentOf(p.beat), line = getComputedStyle(document.body).getPropertyValue('--line-strong').trim();
  function label(t, x, y, n = 36, color = ink, m = 1100) { c.fillStyle = color; c.font = `${n}px KaiTi, 'Segoe Print', serif`; c.fillText(t, x, y, m); }
  function frame(y, name, active) { c.strokeStyle = active ? accent : line; c.lineWidth = active ? 4 : 2; c.strokeRect(45, y, 1110, 280); label(name, 72, y + 46, 39, accent); }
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

// Same witnesses as lesson-cards.js; diagrams are teaching models, not historical artifacts or experiments.
export function paintCard(c, p, lang, colors) {
  const zh = lang === 'zh', s = (z, e) => zh ? z : e;
  const accent = accentOf(p.beat);
  const line = getComputedStyle(document.body).getPropertyValue('--line-strong').trim(), ink = colors.ai;
  const route = p.reading?.intent;
  function label(t, x, y, n = 36, color = ink, m = 1100) { c.fillStyle = color; c.font = `${n}px KaiTi, 'Segoe Print', serif`; c.fillText(t, x, y, m); }
  function path(pts, color = ink, dash = []) { c.beginPath(); c.setLineDash(dash); c.strokeStyle = color; c.lineWidth = 4; pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); c.setLineDash([]); }
  function dot(x, y, r, filled = false) { c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI); c.strokeStyle = ink; c.fillStyle = ink; c.lineWidth = 3; filled ? c.fill() : c.stroke(); }
  c.save();
  label(s('教学示意', 'Teaching diagram'), 55, 92, 38, accent);
  if (p.beat[0] === 'H') {
    const dates = p.beat === 'H4' && route === 'b' ? [44, 43, 31] : p.beat === 'H2' && route === 'b' ? [43, 31] : p.beat === 'H1' && route === 'a' ? [44, 43] : p.beat === 'H4' && route === 'a' || p.beat === 'H5' && route ? [44, 27] : p.beat === 'H1' ? [44] : [];
    if (dates.length) {
      path([[165, 425], [1050, 425]], accent); path([[1023, 408], [1050, 425], [1023, 442]], accent);
      for (const [i, year] of dates.entries()) {
        const x = 220 + i * 760 / Math.max(1, dates.length - 1);
        dot(x, 425, 10, true); label(s(`前 ${year} 年`, `${year} BCE`), x - 90, 380);
      }
      label(s('时间向右 · 非等距', 'Time moves right · not to scale'), 165, 500, 35);
    } else {
      const left = p.beat === 'H2' ? s('提问者', 'Questioner') : p.beat === 'H3' ? s('起因', 'Cause') : s('我的主张', 'My claim');
      const right = p.beat === 'H2' ? s('证人', 'Witness') : p.beat === 'H3' ? s('权力变化', 'Shift in power') : s('证据', 'Evidence');
      c.strokeStyle = line; c.strokeRect(125, 290, 340, 190); c.strokeRect(735, 290, 340, 190);
      label(left, 155, 395, 40, ink, 280); label(right, 765, 395, 40, ink, 280); path([[490, 390], [710, 390]], accent, [12, 8]);
    }
  } else if (p.beat[0] === 'C') {
    const densities = route === 'a' && ['C1', 'C3'].includes(p.beat);
    const equal = route === 'b' && p.beat === 'C3';
    const moments = (route === 'b' && p.beat === 'C1') || (route === 'a' && p.beat === 'C2');
    const saltControl = p.beat === 'C2' && route === 'b';
    const micro = p.beat === 'C4' && route || p.beat === 'C5' && route;
    const names = densities ? ['0.92', '1.10'] : equal ? ['0.92', '1.00'] : moments ? [s('刚搅完', 'Just stirred'), s('静置后', 'After standing')] : p.beat === 'C3' ? ['0.92', '1.10'] : p.beat === 'C4' ? [s('盐水', 'Salt water'), s('油水', 'Oil and water')] : p.beat === 'C5' && route === 'b' ? [s('乳化油水', 'Emulsion'), s('糖水', 'Sugar water')] : p.beat === 'C5' ? [s('油水', 'Oil and water'), s('加洗涤剂', 'With detergent')] : [s('盐水', 'Salt water'), s('油水', 'Oil and water')];
    [180, 695].forEach((x, i) => {
      path([[x, 245], [x, 530], [x + 320, 530], [x + 320, 245]]); path([[x + 4, 325], [x + 316, 325]], line);
      label(names[i], x + 12, 232, 40, accent, 306);
      if (densities || equal && !i || moments && i || saltControl && i) path([[x + 4, densities && i ? 480 : 377], [x + 316, densities && i ? 480 : 377]], accent, [10, 9]);
      if (moments && !i || micro || equal && i) for (const [j, [a, b]] of [[48, 367], [112, 420], [235, 379], [267, 478], [61, 490], [171, 460]].entries()) {
        if (equal && i) { dot(x + a, b, 9); continue; }
        if (p.beat === 'C4' && !i) label(j % 2 ? '−' : '+', x + a, b, 33, ink);
        else dot(x + a, b, p.beat === 'C5' && route === 'b' && i ? 5 : 15, i === 1 && p.beat === 'C5' && route === 'b');
      }
    });
    label(s('不按实际比例', 'Not to scale'), 180, 606, 36);
  } else {
    const x = 466, y = 160, r = 207;
    const coords = ([a, b]) => [x + r * (a - 475) / 278, y + r * (b - 176) / 278];
    c.save(); c.beginPath(); c.rect(38, 118, 1124, 470); c.clip();
    dot(x, y + r, .77 * r); dot(x, y, 9, true);
    if (p.beat === 'P4' && !route) {
      // The launch condition is known; trajectories appear only after the student's claim.
      path([[x, y], [x + 155, y]], line, [10, 7]);
    } else {
      const speeds = p.beat === 'P4' ? [1.3, 1.5] : [1];
      speeds.forEach((n, i) => path(trace([n, 0]).line.map(coords), i ? accent : ink, i ? [4, 9] : [15, 11]));
      if (p.beat === 'P3' || (p.beat === 'P2' && route === 'b')) for (const [i, a] of [0.6, 1.85].entries()) {
        if (i === 1 && route !== 'b') continue;
        const u = x + r * Math.sin(a), v = y + r * (1 - Math.cos(a)); dot(u, v, 9, true); label(i ? 'B' : 'A', u + 14, v + 3);
      }
      if (p.beat === 'P5' && route === 'a' && ['explain', 'done'].includes(p.step)) path([[x, y], [1100, y]], accent, [5, 12]);
      if (p.beat === 'P5' && route === 'b') { label(s('人 · 舱', 'Person · craft'), x + 40, y + 40); }
    }
    c.restore();
    label(p.beat === 'P4' ? s('同一发射点 · 只显示局部', 'Same launch point · partial view') : s('中心引力模型 · 忽略阻力和自转', 'Central-force model · no drag or rotation'), 75, 625, 36);
  }
  c.restore();
  paintFrames(c, p, lang, colors);
}
