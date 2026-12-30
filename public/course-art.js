// r3 新增拍的图（art 描述符）：timeline / cups / boxes 三种；下方三格与读回行沿用 paintFrames。
// 所有图都是教学示意，不按实际比例；日期、液层与分散单位只画描述符里给出的内容。
import { paintFrames } from './lesson-art.js';

const PARTICLE_POS = [[48, 367], [112, 420], [235, 379], [267, 478], [61, 490], [171, 460]];

export function paintArt(c, beat, p, lang, colors) {
  const art = (p.reading && beat.routes?.[p.reading.intent]?.art) || beat.art || { kind: 'boxes' };
  const zh = lang === 'zh', s = (z, e) => (zh ? z : e);
  const ink = colors.ai;
  const css = getComputedStyle(document.body);
  const accent = css.getPropertyValue(`--${beat.id[0] === 'H' ? 'subject-history-ink' : beat.id[0] === 'C' ? 'teal' : 'subject-physics-ink'}`).trim();
  const line = css.getPropertyValue('--line-strong').trim();
  function label(t, x, y, n = 36, color = ink, m = 1100) { c.fillStyle = color; c.font = `${n}px KaiTi, 'Segoe Print', serif`; c.fillText(t, x, y, m); }
  function path(pts, color = ink, dash = []) { c.beginPath(); c.setLineDash(dash); c.strokeStyle = color; c.lineWidth = 4; pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); c.setLineDash([]); }
  function dot(x, y, r, filled = false) { c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI); c.strokeStyle = ink; c.fillStyle = ink; c.lineWidth = 3; filled ? c.fill() : c.stroke(); }
  const text = (pair) => (typeof pair === 'string' ? pair : pair?.[lang] ?? pair?.zh ?? '');
  c.save();
  label(s('教学示意', 'Teaching diagram'), 55, 92, 38, accent);
  if (art.kind === 'timeline') {
    const dates = art.dates || [];
    path([[165, 425], [1050, 425]], accent); path([[1023, 408], [1050, 425], [1023, 442]], accent);
    for (const [i, year] of dates.entries()) {
      const x = 220 + i * 760 / Math.max(1, dates.length - 1);
      dot(x, 425, 10, true); label(s(`前 ${year} 年`, `${year} BCE`), x - 90, 380);
    }
    label(s('时间向右 · 非等距', 'Time moves right · not to scale'), 165, 500, 35);
  } else if (art.kind === 'cups') {
    [art.left, art.right].forEach((cup, i) => {
      const x = i === 0 ? 180 : 695;
      path([[x, 245], [x, 530], [x + 320, 530], [x + 320, 245]]); path([[x + 4, 325], [x + 316, 325]], line);
      label(text(cup.name), x + 12, 232, 40, accent, 306);
      if (cup.layer) path([[x + 4, cup.layer], [x + 316, cup.layer]], accent, [10, 9]);
      if (cup.content === 'ions') PARTICLE_POS.forEach(([a, b], j) => label(j % 2 ? '−' : '+', x + a, b, 33, ink));
      else if (cup.content === 'dots') PARTICLE_POS.forEach(([a, b]) => dot(x + a, b, 15));
      else if (cup.content === 'fine') PARTICLE_POS.forEach(([a, b]) => dot(x + a, b, 8));
      else if (cup.content === 'smallDrops') PARTICLE_POS.forEach(([a, b]) => dot(x + a, b, 6, true));
    });
    label(s('不按实际比例', 'Not to scale'), 180, 606, 36);
  } else if (art.kind === 'orbit') {
    // 中心引力示意：地球 + 圆轨道 + 月亮（轨道上）+ 苹果（自由下落）。
    const x = 466, y = 160, r = 207;
    c.save(); c.beginPath(); c.rect(38, 118, 1124, 470); c.clip();
    dot(x, y + r, 0.77 * r); dot(x, y, 9, true);
    c.beginPath(); c.arc(x, y + r, r, 0, 2 * Math.PI); c.strokeStyle = ink; c.lineWidth = 4; c.stroke();
    dot(800, 250, 8, true);
    path([[800, 258], [800, 330]], ink, [10, 8]);
    c.restore();
    label(s('月亮', 'Moon'), x + 16, y + 6, 32);
    label(s('地球', 'Earth'), x - 36, y + r + 14, 32);
    label(s('苹果', 'Apple'), 818, 254, 32);
    label(s('示意 · 相对地面，忽略自转和空气阻力', 'Model · relative to the ground; ignore rotation and air drag'), 75, 625, 32);
  } else {
    // boxes：两块对照牌，标题 + 一行说明；箭头只表示“对照/推断”，不表示因果方向。
    const side = (x, pair) => {
      const parts = text(pair).split('·').map((t) => t.trim());
      c.strokeStyle = line; c.lineWidth = 3; c.strokeRect(x, 290, 340, 190);
      label(parts[0], x + 30, 380, 40, ink, 280);
      if (parts[1]) label(parts.slice(1).join(' · '), x + 30, 428, 26, ink, 280);
    };
    side(125, art.left); side(735, art.right);
    path([[490, 390], [710, 390]], accent, [12, 8]);
  }
  c.restore();
  paintFrames(c, p, lang, colors);
}
