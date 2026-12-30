// r3 新增拍的图（art 描述符）：timeline / cups / boxes / orbit；下方三格与读回行沿用 paintFrames。
// 所有图都是教学示意，不按实际比例；日期、液层与分散单位只画描述符里给出的内容。
// M6 可视化升级：卡片 / 胶囊 / 液体填充 / 地球底色统一由 sketch.js 绘制，取色只从 tokens.css。
import { paintFrames } from './lesson-art.js';
import { palette, text, pill, pillWidth, panel, line, arrow, dot, circle, accentOf } from './sketch.js';

const PARTICLE_POS = [[48, 367], [112, 420], [235, 379], [267, 478], [61, 490], [171, 460]];

export function paintArt(c, beat, p, lang, colors) {
  const art = (p.reading && beat.routes?.[p.reading.intent]?.art) || beat.art || { kind: 'boxes' };
  const zh = lang === 'zh', s = (z, e) => (zh ? z : e);
  const P = palette(), ink = colors.ai, accent = accentOf(beat.id);
  const textOf = (pair) => (typeof pair === 'string' ? pair : pair?.[lang] ?? pair?.zh ?? '');
  c.save();
  pill(c, s('教学示意', 'Teaching diagram'), 46, 44, { size: 26, fg: P.paper, bg: accent, padX: 16, padY: 7 });
  if (art.kind === 'timeline') {
    const dates = art.dates || [];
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
  } else if (art.kind === 'cups') {
    [art.left, art.right].forEach((cup, i) => {
      const x = i === 0 ? 180 : 695, top = 245, bottom = 530, w = 320;
      panel(c, x + 4, 325, w - 8, bottom - 327, { fill: accent, alpha: 0.08, r: 10 });
      c.save(); c.strokeStyle = ink; c.lineWidth = 4; c.lineJoin = 'round';
      c.beginPath(); c.moveTo(x, top); c.lineTo(x, bottom - 16); c.quadraticCurveTo(x, bottom, x + 16, bottom);
      c.lineTo(x + w - 16, bottom); c.quadraticCurveTo(x + w, bottom, x + w, bottom - 16); c.lineTo(x + w, top); c.stroke();
      c.restore();
      line(c, x + 4, 325, x + w - 4, 325, P.lineStrong, 2.5);
      const name = textOf(cup.name), nw = pillWidth(c, name, 30, 14);
      pill(c, name, x + w / 2 - nw / 2, top - 58, { size: 30, fg: accent, bg: P.paper3, stroke: accent, padX: 14, padY: 7 });
      if (cup.layer) line(c, x + 6, cup.layer, x + w - 6, cup.layer, accent, 3.5, [10, 9]);
      if (cup.content === 'ions') PARTICLE_POS.forEach(([a, b], j) => { circle(c, x + a, b - 11, 15, { stroke: ink, lw: 2.5 }); text(c, j % 2 ? '−' : '+', x + a, b - 1, 26, ink, { align: 'center' }); });
      else if (cup.content === 'dots') PARTICLE_POS.forEach(([a, b]) => dot(c, x + a, b, 14, ink));
      else if (cup.content === 'fine') PARTICLE_POS.forEach(([a, b]) => dot(c, x + a, b, 8, ink));
      else if (cup.content === 'smallDrops') PARTICLE_POS.forEach(([a, b]) => dot(c, x + a, b, 6, ink));
    });
    text(c, s('不按实际比例', 'Not to scale'), 180, 606, 31, P.muted, { maxW: 600 });
  } else if (art.kind === 'orbit') {
    // 中心引力示意：地球 + 圆轨道 + 月亮（轨道上）+ 苹果（自由下落）。
    const x = 466, y = 160, r = 207;
    c.save(); c.beginPath(); c.rect(38, 108, 1124, 492); c.clip();
    circle(c, x, y + r, 0.77 * r, { fill: accent, fillAlpha: 0.16, stroke: accent, lw: 3 });
    circle(c, x, y + r, r, { stroke: ink, lw: 4 });
    dot(c, x, y, 11, ink);
    line(c, 730, 392, 900, 392, ink, 3.5);
    dot(c, 800, 250, 8, ink);
    line(c, 800, 262, 800, 382, ink, 3.5, [10, 8]);
    c.restore();
    text(c, s('月亮', 'Moon'), x + 18, y + 10, 32, ink, { maxW: 120 });
    text(c, s('地球', 'Earth'), x, y + r + 12, 32, accent, { align: 'center', maxW: 180 });
    text(c, s('苹果', 'Apple'), 820, 258, 32, ink, { maxW: 120 });
    text(c, s('示意 · 相对地面，忽略自转和空气阻力', 'Model · relative to the ground; ignore rotation and air drag'), 75, 625, 31, P.muted, { maxW: 1040 });
  } else {
    // boxes：两块对照牌，标题 + 一行说明；箭头只表示“对照/推断”，不表示因果方向。
    const side = (x, pair) => {
      const parts = textOf(pair).split('·').map((t) => t.trim());
      panel(c, x, 285, 340, 200, { fill: P.paper2, stroke: P.lineStrong, lw: 3, r: 16 });
      panel(c, x + 22, 312, 6, 146, { fill: accent, r: 3 });
      text(c, parts[0], x + 44, 382, 38, ink, { maxW: 276 });
      if (parts[1]) text(c, parts.slice(1).join(' · '), x + 44, 432, 25, P.muted, { maxW: 276 });
    };
    side(125, art.left); side(735, art.right);
    arrow(c, 492, 388, 708, 388, accent, 4, 16);
  }
  c.restore();
  paintFrames(c, p, lang, colors);
}
