#!/usr/bin/env node
// Module 3 · DIS 干跑（M4）：校验内置互动库每一条的结构 / lint / 确定性干跑，并跑一遍本机分类样例。
// 用法：node scripts/interact-check.mjs [--json]
import { validateDis, lintDis, dryRunDis, classifyLocal } from '../public/interact-schema.js';
import { library } from '../public/interact-library.js';

const asJson = process.argv.includes('--json');
const rows = [];
let bad = 0;
for (const a of library) {
  const v = validateDis(a), l = lintDis(a), d = dryRunDis(a);
  const sampleOf = (b) => b.match?.local?.keywords?.[0] || (b.match?.local?.regex ? b.label : '');
  const samples = (a.expect?.branches || []).map((b) => {
    const t = sampleOf(b);
    return { branch: b.id, text: t, got: classifyLocal(a, { text: t, shape: b.match?.shape || '' }) };
  });
  const ok = v.length === 0 && l.length === 0 && d.ok && samples.every((s) => s.got.kind === 'expect' && s.got.id === s.branch);
  if (!ok) bad++;
  rows.push({ template: a.template, subject: a.subject, language: a.language, ok, structure: v.length, lint: l.length, dry: d.ok, samples: samples.map((s) => `${s.branch}:${s.got.kind === 'expect' ? s.got.id : s.got.kind}`) });
}
if (asJson) console.log(JSON.stringify(rows, null, 2));
else for (const r of rows) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.template.padEnd(18)} ${r.subject.padEnd(8)} ${r.language}  structure=${r.structure} lint=${r.lint} dry=${r.dry}  [${r.samples.join(' ')}]`);
console.log(`${rows.length - bad}/${rows.length} 条内置互动通过结构 / lint / 干跑 / 本地分类`);
process.exit(bad ? 1 : 0);
