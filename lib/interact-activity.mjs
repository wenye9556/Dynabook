// Module 3 · 互动活动解析（M4）：L1 内置库 + （配了在线能力时）L3 现场生成，任何失败都回落到同目标静态实例。
// 这一层不写证据账本、不碰掌握度、不保存外发图；失败不抛给页面，返回 {activity, source, fallback, reason}。
import { validateDis, lintDis, dryRunDis, DIS_VERSION, DIS_TEMPLATES } from '../public/interact-schema.js';
import { pickActivity } from '../public/interact-library.js';

export const ACTIVITY_REASONS = ['offline', 'key', 'timeout', 'invalid', 'lint', 'dryrun', 'unreadable'];

export function activityPrompt(subject, lang, template) {
  const zh = lang !== 'en';
  return [
    zh ? '你是共笔课的互动设计者。只输出一个 JSON 对象，不要代码、不要 Markdown、不要解释。' : 'You design short interactive tasks for a paper notebook. Output one JSON object only: no code, no Markdown, no prose.',
    zh ? `规范：spec="${DIS_VERSION}"；template ∈ ${JSON.stringify(DIS_TEMPLATES)}${template ? `，且固定为 "${template}"` : ""}；subject="${subject}"；language="${lang}"。` : `Schema: spec="${DIS_VERSION}"; template in ${JSON.stringify(DIS_TEMPLATES)}${template ? `, fixed to "${template}"` : ""}; subject="${subject}"; language="${lang}".`,
    zh
      ? '必填：goal（≤80 字）、elicit{prompt≤60 字, inputs≥1（draw 要 minPoints，text 要 minChars/maxChars 与 box）, minInk≥1}、expect{branches≥2（每条 id/label/match.local 的 keywords 或 regex）, unread{respond}}、reveal{gate:"after-ink", gateRule:"<输入id>.minPoints>=n && <输入id>.chars>=n", kind, params, maxTextChars}、branches（覆盖每条分支与 unread，respond≤80 字且必须用「{input:输入id}」引用学生写的内容）、fallback.static{artRef 用 preset://orbit-three-cases | preset://source-card | preset://error-diagnosis 或 art≤40 条, caption, question}、inkRefs、anim{eink:"static"}。'
      : 'Required: goal (<=80 units), elicit{prompt<=60, inputs>=1 (draw needs minPoints; text needs minChars/maxChars and box), minInk>=1}, expect{branches>=2 (id/label/match.local keywords or regex), unread{respond}}, reveal{gate:"after-ink", gateRule:"<inputId>.minPoints>=n && <inputId>.chars>=n", kind, params, maxTextChars}, branches (cover every branch and unread; respond<=80 units and must cite the student with "{input:inputId}"), fallback.static{artRef preset://orbit-three-cases | preset://source-card | preset://error-diagnosis or art<=40, caption, question}, inkRefs, anim{eink:"static"}.',
    zh ? '禁止：分数、对错评价、掌握度、证据、颜色字面值、脚本或 HTML、任何模型/厂商名。学生必须先写、门控后才揭示。' : 'Forbidden: scores, right/wrong verdicts, mastery, evidence, colour literals, scripts or HTML, model or vendor names. The student writes first; the reveal stays gated.',
  ].join('\n');
}

// 从模型输出里取第一个 JSON 对象（去掉 think 标签与代码围栏；截断或多余逗号直接判读不出）。
export function extractActivityJson(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '');
  const a = clean.indexOf('{'), b = clean.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(clean.slice(a, b + 1)); } catch { return null; }
}

// 候选校验：解析 → 学科/语言一致 → 结构 → lint → 干跑。任何一步失败都返回原因，不修不猜。
export function checkActivity(raw, subject, lang, template) {
  const value = extractActivityJson(raw);
  if (!value) return { ok: false, reason: 'unreadable' };
  if (value.subject !== subject || value.language !== lang || (template && value.template !== template)) return { ok: false, reason: 'invalid' };
  if (validateDis(value).length) return { ok: false, reason: 'invalid' };
  if (lintDis(value).length) return { ok: false, reason: 'lint' };
  if (!dryRunDis(value).ok) return { ok: false, reason: 'dryrun' };
  return { ok: true, activity: value };
}

// generate：在线生成函数（system prompt → 原始文本）；不传或为 null 表示当前离线/未配预算。
export async function resolveActivity({ subject, lang, template, generate }) {
  const local = pickActivity(subject, lang, template);
  if (!local) return null;
  if (typeof generate !== 'function') return { activity: local, source: 'library', fallback: true, reason: 'offline' };
  let raw;
  try { raw = await generate(activityPrompt(subject, lang, template)); }
  catch (e) { return { activity: local, source: 'library', fallback: true, reason: e?.code === 'timeout' ? 'timeout' : 'key' }; }
  const checked = checkActivity(raw, subject, lang, template);
  if (checked.ok) return { activity: checked.activity, source: 'generated', fallback: false };
  return { activity: local, source: 'library', fallback: true, reason: checked.reason };
}
