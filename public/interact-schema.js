// Module 3 · DIS-0（Dynabook Interactive Spec）零依赖校验器 / lint / 确定性干跑（M4）。
// 纯函数，浏览器与 Node 都能 import；不执行模型生成的代码，只认声明式 JSON。
// 依据：docs/改造计划-7.md M4；_work/plan-z/B4-Module3-动态互动生成技术.md §6.3 / §7.1 / §7.2。

export const DIS_VERSION = "dyna.interactive/0";
export const DIS_TEMPLATES = [
  "predict-gate-sim", "source-card", "error-diagnosis",
  "vary-one", "timeline", "question-role", "construct-diagram", "paired-comparison",
];   // 八模板：T1 预测门控 / T3 史料卡 / T10 错例诊断 + 变量滑杆 / 时间线 / 角色质询 / 画图诊断 / 配对比较
export const DIS_SUBJECTS = ["physics", "chemistry", "history", "generic"];
export const DIS_KINDS = ["draw", "text", "number", "symbol"];
export const DIS_REVEAL = ["sim", "curve", "cards", "timeline", "table", "annotate"];
export const DIS_PEN = ["line", "poly", "circle", "dot", "arc", "arrow", "text"];
export const DIS_PRESETS = new Set(["preset://orbit-three-cases", "preset://source-card", "preset://error-diagnosis"]);
export const DIS_LIMITS = { bytes: 24 * 1024, strings: 6000, copyUnits: 200, prompt: 60, respond: 80, goal: 80, label: 24, hint: 40, maxTextChars: 200, maxArt: 40, maxControls: 2 };

const COLOR = /#[0-9a-fA-F]{3,8}(?![0-9a-fA-F])|rgba?\(|hsla?\(/;
const BANNED = /分数|得分|答对|答错|答对了|答错了|正确|错误|太棒了|真棒|你真棒|棒极了|真聪明|很聪明|积分|闯关|关卡|掌握|等级|满分|不及格|score|grade|mastered|correct answer|wrong answer|great job|smart|积分|模型|大模型|LLM|GPT|Claude|DeepSeek|MiniMax|Qwen|GLM|通义|文心|我看了你写的/gi;
const FORBIDDEN_KEYS = /mastery|evidence|score|grade|rating|selfRating|password|token|apiKey/i;
const idOK = (x) => typeof x === "string" && /^[a-zA-Z0-9_-]{1,32}$/.test(x);
const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
const only = (o, keys) => isObj(o) && Object.keys(o).every((k) => keys.includes(k));
const str = (x) => typeof x === "string" && x.trim().length > 0;
const int = (x) => Number.isInteger(x);
const num = (x) => typeof x === "number" && Number.isFinite(x);
const cjk = (s) => (String(s).match(/[\u3400-\u9fff]/g) || []).length;
const words = (s) => (String(s).match(/[A-Za-z]+/g) || []).length;

// 「字」的口径沿用 synthesisPrompt：中文按字、英文按词，各算 1 个单位。
export function copyUnits(text) { return cjk(text) + words(text); }
export function stringLengths(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringLengths(v, out);
  else if (isObj(value)) for (const v of Object.values(value)) stringLengths(v, out);
  return out;
}

function push(errors, path, rule, message) { errors.push({ path, rule, message }); }

// 手绘指令（art / fallback.static.art）：只用钢笔词表，坐标落在 0..1000 × 0..620 的示意画布内。
function checkArt(list, add, base) {
  if (!Array.isArray(list) || list.length > DIS_LIMITS.maxArt) { add(base, "max", `art 不超过 ${DIS_LIMITS.maxArt} 条`); return; }
  for (const [i, cmd] of list.entries()) {
    const p = `${base}[${i}]`;
    if (!isObj(cmd) || !DIS_PEN.includes(cmd.op)) { add(p, "enum", "art 只能用钢笔词表 line/poly/circle/dot/arc/arrow/text"); continue; }
    for (const [k, v] of Object.entries(cmd)) {
      if (k === "op" || k === "dash") continue;
      if (k === "text") { if (!str(v) || copyUnits(v) > 40) add(p + ".text", "length", "art 文字必填且不超过 40 字"); continue; }
      if (!num(v) || v < -1 || v > 1001) add(p + "." + k, "range", "art 坐标要落在纸内");
    }
  }
}

// ---------------- 结构校验（DIS-0 字段表） ----------------
export function validateDis(value) {
  const errors = [];
  const add = (path, rule, message) => push(errors, path, rule, message);
  if (!isObj(value)) { add("", "type", "实例必须是 JSON 对象"); return errors; }
  let text = "";
  try { text = JSON.stringify(value); } catch { add("", "json", "实例不能序列化"); return errors; }
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > DIS_LIMITS.bytes) add("", "size", `整份实例超过 ${DIS_LIMITS.bytes} 字节`);
  const strings = stringLengths(value);
  const total = strings.reduce((n, s) => n + s.length, 0);
  if (total > DIS_LIMITS.strings) add("", "size", `字符串总长超过 ${DIS_LIMITS.strings}`);
  if (COLOR.test(text)) add("", "style", "实例里不得出现颜色字面值");
  if (FORBIDDEN_KEYS.test(text)) add("", "scope", "实例里不得出现掌握度 / 证据 / 评分相关字段");

  const allowedTop = ["spec", "template", "subject", "language", "goal", "elicit", "expect", "reveal", "branches", "next", "fallback", "inkRefs", "art", "audit", "anim"];
  for (const k of Object.keys(value)) if (!allowedTop.includes(k)) add(k, "unknown", "未知字段");
  if (value.spec !== DIS_VERSION) add("spec", "enum", `spec 必须是 ${DIS_VERSION}`);
  if (!DIS_TEMPLATES.includes(value.template)) add("template", "enum", "模板不在注册表里");
  if (!DIS_SUBJECTS.includes(value.subject)) add("subject", "enum", "学科不合法");
  if (!["zh", "en"].includes(value.language)) add("language", "enum", "语言只能是 zh 或 en");
  if (!str(value.goal) || copyUnits(value.goal) > DIS_LIMITS.goal) add("goal", "length", `goal 必填且不超过 ${DIS_LIMITS.goal} 字`);

  // elicit
  const inputs = [];
  if (!isObj(value.elicit)) add("elicit", "type", "elicit 必须是对象");
  else {
    const e = value.elicit;
    if (!only(e, ["prompt", "inputs", "minInk", "hint"])) add("elicit", "unknown", "elicit 有未知字段");
    if (!str(e.prompt) || copyUnits(e.prompt) > DIS_LIMITS.prompt) add("elicit.prompt", "length", `prompt 必填且不超过 ${DIS_LIMITS.prompt} 字`);
    if (!int(e.minInk) || e.minInk < 1) add("elicit.minInk", "range", "minInk 必须是 ≥1 的整数");
    if (e.hint !== undefined && (!str(e.hint) || copyUnits(e.hint) > DIS_LIMITS.hint)) add("elicit.hint", "length", `hint 不超过 ${DIS_LIMITS.hint} 字`);
    if (!Array.isArray(e.inputs) || e.inputs.length < 1) add("elicit.inputs", "min", "至少要有一个输入");
    else for (const [i, inp] of e.inputs.entries()) {
      const p = `elicit.inputs[${i}]`;
      if (!isObj(inp)) { add(p, "type", "输入必须是对象"); continue; }
      if (!only(inp, ["id", "kind", "label", "minPoints", "minChars", "maxChars", "box"])) add(p, "unknown", "输入有未知字段");
      if (!idOK(inp.id)) add(p + ".id", "id", "id 不合法");
      else if (inputs.includes(inp.id)) add(p + ".id", "unique", "输入 id 重复");
      else inputs.push(inp.id);
      if (!DIS_KINDS.includes(inp.kind)) add(p + ".kind", "enum", "输入类型不合法");
      if (!str(inp.label) || copyUnits(inp.label) > DIS_LIMITS.label) add(p + ".label", "length", `label 必填且不超过 ${DIS_LIMITS.label} 字`);
      if (inp.kind === "draw" && (!int(inp.minPoints) || inp.minPoints < 1)) add(p + ".minPoints", "range", "draw 输入要有 ≥1 的 minPoints");
      if (["text", "number", "symbol"].includes(inp.kind)) {
        if (!int(inp.minChars) || inp.minChars < 1) add(p + ".minChars", "range", "文本输入要有 ≥1 的 minChars");
        if (!int(inp.maxChars) || inp.maxChars < inp.minChars || inp.maxChars > 400) add(p + ".maxChars", "range", "maxChars 要 ≥ minChars 且 ≤400");
      }
      const b = inp.box;
      if (!isObj(b) || !["x", "y", "w", "h"].every((k) => num(b[k])) || b.x < 0 || b.y < 0 || b.w < 20 || b.h < 20 || b.x + b.w > 1000 || b.y + b.h > 620) add(p + ".box", "range", "box 要落在 1000×620 的纸内且不小于 20×20");
    }
  }

  // expect
  const branchIds = [], miscIds = [];
  if (!isObj(value.expect)) add("expect", "type", "expect 必须是对象");
  else {
    const x = value.expect;
    if (!only(x, ["branches", "misconceptions", "unread"])) add("expect", "unknown", "expect 有未知字段");
    if (!Array.isArray(x.branches) || x.branches.length < 2) add("expect.branches", "min", "至少要两条分支");
    else for (const [i, b] of x.branches.entries()) {
      const p = `expect.branches[${i}]`;
      if (!isObj(b)) { add(p, "type", "分支必须是对象"); continue; }
      if (!only(b, ["id", "label", "match"])) add(p, "unknown", "分支有未知字段");
      if (!idOK(b.id)) add(p + ".id", "id", "分支 id 不合法");
      else if (branchIds.includes(b.id)) add(p + ".id", "unique", "分支 id 重复");
      else branchIds.push(b.id);
      if (!str(b.label) || copyUnits(b.label) > DIS_LIMITS.label) add(p + ".label", "length", "分支 label 必填且不超过 24 字");
      if (!isObj(b.match) || !isObj(b.match.local) || !only(b.match, ["local", "shape"])) add(p + ".match", "type", "分支要有 match.local");
      else {
        const m = b.match.local;
        if (!only(m, ["regex", "keywords", "shape"])) add(p + ".match.local", "unknown", "match.local 有未知字段");
        if (!str(m.regex) && !(Array.isArray(m.keywords) && m.keywords.length) && !str(m.shape)) add(p + ".match.local", "min", "match.local 至少要有 regex / keywords / shape 之一");
        if (m.regex !== undefined) { try { new RegExp(m.regex); } catch { add(p + ".match.local.regex", "regex", "正则不能编译"); } }
        if (m.keywords !== undefined && (!Array.isArray(m.keywords) || !m.keywords.every((k) => str(k) && k.length <= 24))) add(p + ".match.local.keywords", "type", "keywords 要是短字符串数组");
      }
    }
    if (x.misconceptions !== undefined) {
      if (!Array.isArray(x.misconceptions)) add("expect.misconceptions", "type", "misconceptions 要是数组");
      else for (const [i, m] of x.misconceptions.entries()) {
        const p = `expect.misconceptions[${i}]`;
        if (!isObj(m) || !only(m, ["id", "label", "match"]) || !idOK(m.id) || !str(m.label) || !isObj(m.match) || !isObj(m.match.local)) { add(p, "type", "迷思项要 {id,label,match.local}"); continue; }
        if (miscIds.includes(m.id) || branchIds.includes(m.id)) add(p + ".id", "unique", "迷思 id 重复");
        else miscIds.push(m.id);
        if (m.match.local.regex !== undefined) { try { new RegExp(m.match.local.regex); } catch { add(p + ".match.local.regex", "regex", "正则不能编译"); } }
        if (m.match.local.keywords !== undefined && (!Array.isArray(m.match.local.keywords) || !m.match.local.keywords.every((k) => str(k)))) add(p + ".match.local.keywords", "type", "keywords 不合法");
      }
    }
    if (!isObj(x.unread) || !only(x.unread, ["respond"]) || !str(x.unread.respond) || copyUnits(x.unread.respond) > DIS_LIMITS.respond) add("expect.unread", "required", "unread.respond 必填且不超过 80 字");
  }

  // reveal
  if (!isObj(value.reveal)) add("reveal", "required", "reveal 必填");
  else {
    const r = value.reveal;
    if (!only(r, ["gate", "gateRule", "kind", "params", "overlay", "controls", "maxTextChars"])) add("reveal", "unknown", "reveal 有未知字段");
    if (r.gate !== "after-ink") add("reveal.gate", "enum", "gate 固定为 after-ink");
    if (!str(r.gateRule)) add("reveal.gateRule", "required", "gateRule 必填");
    else {
      const refs = [...r.gateRule.matchAll(/([a-zA-Z0-9_-]+)\.(minPoints|chars|points|minChars)\b/g)].map((m) => m[1]);
      if (!refs.length) add("reveal.gateRule", "ref", "gateRule 至少引用一个输入");
      for (const id of refs) if (!inputs.includes(id)) add("reveal.gateRule", "ref", `gateRule 引用了不存在的输入 ${id}`);
      if (/[;&|`$<>\\]/.test(r.gateRule.replace(/&&/g, "").replace(/[<>]=?/g, ""))) add("reveal.gateRule", "syntax", "gateRule 只允许 <输入>.<字段> 与比较");
    }
    if (!DIS_REVEAL.includes(r.kind)) add("reveal.kind", "enum", "揭示类型不合法");
    if (!isObj(r.params)) add("reveal.params", "type", "reveal.params 必须是对象");
    if (isObj(r.params)) {
      const P = r.params;
      if (r.kind === "sim" && !only(P, ["kernel", "surface", "penUnit", "speedRange", "speedStep"])) add("reveal.params", "unknown", "sim 参数有未知字段");
      if (r.kind === "cards") {
        if (!only(P, ["front", "back"]) || !str(P.front) || copyUnits(P.front) > 80) add("reveal.params.front", "required", "cards 需要 front 文本（≤80 字）");
        if (!isObj(P.back) || !only(P.back, ["source", "stance", "context", "contrast", "tags"])) add("reveal.params.back", "type", "cards.back 字段不合法");
        else {
          for (const k of ["source", "stance", "context", "contrast"]) if (P.back[k] !== undefined && (!str(P.back[k]) || copyUnits(P.back[k]) > 80)) add("reveal.params.back." + k, "length", `${k} 不超过 80 字`);
          if (P.back.tags !== undefined && (!Array.isArray(P.back.tags) || P.back.tags.length > 6 || !P.back.tags.every((t) => str(t) && copyUnits(t) <= 8))) add("reveal.params.back.tags", "type", "tags 要是短标签数组");
        }
      }
      if (r.kind === "timeline") {
        if (!only(P, ["events"]) || !Array.isArray(P.events) || P.events.length < 2 || P.events.length > 8) add("reveal.params.events", "range", "timeline 要有 2–8 个事件");
        else for (const [i, e] of P.events.entries()) {
          if (!isObj(e) || !only(e, ["year", "label"]) || !num(e.year) || e.year < -1000 || e.year > 2100 || !str(e.label) || copyUnits(e.label) > 30) add(`reveal.params.events[${i}]`, "type", "事件要 {year,label}，年份在 -1000..2100");
        }
      }
      if (r.kind === "table") {
        if (!only(P, ["cols", "rows"]) || !Array.isArray(P.rows) || P.rows.length < 1 || P.rows.length > 8) add("reveal.params.rows", "range", "table 要有 1–8 行");
        else {
          const cols = Array.isArray(P.cols) ? P.cols : null;
          if (P.cols !== undefined && (!cols || cols.length < 2 || cols.length > 5 || !cols.every((c) => str(c) && copyUnits(c) <= 12))) add("reveal.params.cols", "type", "cols 要是 2–5 个短标题");
          for (const [i, row] of P.rows.entries()) {
            if (!Array.isArray(row) || row.length < 1 || row.length > 5 || !row.every((c) => typeof c === "string" && copyUnits(c) <= 24)) add(`reveal.params.rows[${i}]`, "type", "每行 1–5 格，每格不超过 24 字");
          }
        }
      }
      if (r.kind === "annotate") {
        if (!only(P, ["problem", "markStep", "note", "fix"]) || !str(P.problem) || copyUnits(P.problem) > 120) add("reveal.params.problem", "required", "annotate 需要 problem（≤120 字）");
        if (!int(P.markStep) || P.markStep < 1 || P.markStep > 12) add("reveal.params.markStep", "range", "markStep 要是 1–12 的整数");
        if (!str(P.note) || copyUnits(P.note) > 80) add("reveal.params.note", "required", "note 必填且不超过 80 字");
        if (!str(P.fix) || copyUnits(P.fix) > 80) add("reveal.params.fix", "required", "fix 必填且不超过 80 字");
      }
      if (r.kind === "curve") {
        if (!only(P, ["points", "xLabel", "yLabel"]) || !Array.isArray(P.points) || P.points.length < 2 || P.points.length > 40) add("reveal.params.points", "range", "curve 要有 2–40 个点");
        else for (const [i, pt] of P.points.entries()) if (!Array.isArray(pt) || pt.length !== 2 || !pt.every((v) => num(v) && v >= 0 && v <= 1)) add(`reveal.params.points[${i}]`, "range", "点要是 0..1 的 [x,y]");
        for (const k of ["xLabel", "yLabel"]) if (P[k] !== undefined && (!str(P[k]) || copyUnits(P[k]) > 24)) add("reveal.params." + k, "length", `${k} 不超过 24 字`);
      }
    }
    if (r.overlay !== undefined && (!Array.isArray(r.overlay) || !r.overlay.every((id) => inputs.includes(id)))) add("reveal.overlay", "ref", "overlay 只能引用存在的输入");
    if (r.controls !== undefined) {
      if (!Array.isArray(r.controls) || r.controls.length > DIS_LIMITS.maxControls) add("reveal.controls", "max", "滑杆最多 2 个");
      else for (const [i, c] of r.controls.entries()) {
        if (!isObj(c) || !only(c, ["kind", "key", "range", "step", "label"]) || c.kind !== "slider" || !idOK(c.key) || !Array.isArray(c.range) || c.range.length !== 2 || !c.range.every(num) || c.range[0] >= c.range[1] || !num(c.step) || c.step <= 0 || !str(c.label)) add(`reveal.controls[${i}]`, "type", "滑杆要 {kind:'slider',key,range:[a,b],step,label}");
      }
    }
    if (!int(r.maxTextChars) || r.maxTextChars < 1 || r.maxTextChars > DIS_LIMITS.maxTextChars) add("reveal.maxTextChars", "range", "maxTextChars 要在 1–200 之间");
  }

  // branches
  if (!Array.isArray(value.branches)) add("branches", "required", "branches 必填");
  else {
    const seen = new Set();
    for (const [i, b] of value.branches.entries()) {
      const p = `branches[${i}]`;
      if (!isObj(b) || !only(b, ["when", "respond", "next"])) { add(p, "type", "分支回应要 {when,respond}"); continue; }
      const m = /^(expect|misconception):([a-zA-Z0-9_-]+)$/.exec(b.when || "");
      if (!m && b.when !== "unread") add(p + ".when", "enum", "when 只能是 expect:<id> / misconception:<id> / unread");
      else if (m) { const pool = m[1] === "expect" ? branchIds : miscIds; if (!pool.includes(m[2])) add(p + ".when", "ref", "when 引用了不存在的 id"); }
      if (b.when === "unread" || m) { if (seen.has(b.when)) add(p + ".when", "unique", "同一条 when 重复"); seen.add(b.when); }
      if (!str(b.respond) || copyUnits(b.respond) > DIS_LIMITS.respond) add(p + ".respond", "length", `respond 必填且不超过 ${DIS_LIMITS.respond} 字`);
    }
    for (const id of [...branchIds.map((x) => "expect:" + x), ...miscIds.map((x) => "misconception:" + x), "unread"]) if (!seen.has(id)) add("branches", "cover", `branches 缺少 ${id}`);
  }

  // next
  if (value.next !== undefined && (!isObj(value.next) || !only(value.next, ["question", "template"]) || !str(value.next.question) || !DIS_TEMPLATES.includes(value.next.template))) add("next", "type", "next 要 {question,template}");

  // fallback
  if (!isObj(value.fallback) || !only(value.fallback, ["static"]) || !isObj(value.fallback.static)) add("fallback", "required", "fallback.static 必填");
  else {
    const s = value.fallback.static;
    if (!only(s, ["artRef", "art", "caption", "question"])) add("fallback.static", "unknown", "fallback.static 有未知字段");
    if (!str(s.caption) || !str(s.question)) add("fallback.static", "required", "静态降级要有 caption 与 question");
    const hasRef = str(s.artRef) && DIS_PRESETS.has(s.artRef);
    const hasArt = Array.isArray(s.art) && s.art.length > 0 && s.art.length <= DIS_LIMITS.maxArt;
    if (!hasRef && !hasArt) add("fallback.static", "ref", "artRef 必须在预置库，或给 ≤40 条手绘指令");
    if (hasArt) checkArt(s.art, add, "fallback.static.art");
  }

  // inkRefs
  const used = new Map();
  if (!Array.isArray(value.inkRefs) || !value.inkRefs.length) add("inkRefs", "required", "inkRefs 必填");
  else for (const [i, r] of value.inkRefs.entries()) {
    const p = `inkRefs[${i}]`;
    if (!isObj(r) || !only(r, ["input", "usage"]) || !inputs.includes(r.input) || !["overlay", "classify", "param"].includes(r.usage)) { add(p, "type", "inkRefs 要 {input,usage}"); continue; }
    used.set(r.input, true);
  }
  for (const id of inputs) if (!used.has(id)) add("inkRefs", "cover", `输入 ${id} 没有被 inkRefs 使用`);

  // art
  if (value.art !== undefined) checkArt(value.art, add, "art");

  // audit / anim
  if (value.subject === "history") {
    if (!isObj(value.audit) || !str(value.audit.sourceRef)) add("audit.sourceRef", "required", "历史课必须带来源定位");
  }
  if (value.audit !== undefined && (!isObj(value.audit) || !only(value.audit, ["factsRef", "limits", "sourceRef"]))) add("audit", "unknown", "audit 有未知字段");
  if (value.anim !== undefined && (!isObj(value.anim) || !only(value.anim, ["eink"]) || !["static", "frames"].includes(value.anim.eink))) add("anim.eink", "enum", "anim.eink 只能是 static 或 frames");
  return errors;
}

// ---------------- 静态规则 lint（B4 §7.1 的 14 条） ----------------
export function lintDis(instance) {
  const errors = [];
  const add = (path, rule, message) => push(errors, path, rule, message);
  if (!isObj(instance)) { add("", "type", "实例必须是对象"); return errors; }
  const text = JSON.stringify(instance);
  const inputs = Array.isArray(instance.elicit?.inputs) ? instance.elicit.inputs : [];
  const inputIds = inputs.map((i) => i.id);
  const branchIds = Array.isArray(instance.expect?.branches) ? instance.expect.branches.map((b) => b.id) : [];

  // 1 必须有学生手写动作
  if (!inputs.length || !inputs.some((i) => DIS_KINDS.includes(i.kind))) add("elicit.inputs", "ink", "至少一个学生输入");
  if (!int(instance.elicit?.minInk) || instance.elicit.minInk < 1) add("elicit.minInk", "ink", "minInk ≥1");
  const refs = new Set((instance.inkRefs || []).map((r) => r.input));
  for (const id of inputIds) if (!refs.has(id)) add("inkRefs", "ink", `输入 ${id} 没有被引用`);
  // 2 必须有门控揭示
  if (instance.reveal?.gate !== "after-ink") add("reveal.gate", "gate", "gate 必须是 after-ink");
  if (!str(instance.reveal?.gateRule) || !/([a-zA-Z0-9_-]+)\.(minPoints|chars|points|minChars)\b/.test(instance.reveal.gateRule)) add("reveal.gateRule", "gate", "gateRule 必须引用输入");
  // 3 分支 ≥2 且覆盖全部 id 与 unread
  if (branchIds.length < 2) add("expect.branches", "branches", "分支至少 2 条");
  const whens = new Set((instance.branches || []).map((b) => b.when));
  for (const id of branchIds) if (!whens.has("expect:" + id)) add("branches", "branches", `缺少 expect:${id}`);
  if (!whens.has("unread")) add("branches", "branches", "缺少 unread");
  // 4 文字量上限
  const copy = [];
  const pushCopy = (p, s) => { if (typeof s === "string") copy.push({ p, s }); };
  pushCopy("elicit.prompt", instance.elicit?.prompt);
  pushCopy("expect.unread.respond", instance.expect?.unread?.respond);
  pushCopy("fallback.static.caption", instance.fallback?.static?.caption);
  pushCopy("fallback.static.question", instance.fallback?.static?.question);
  for (const [i, b] of (instance.branches || []).entries()) pushCopy(`branches[${i}].respond`, b.respond);
  if (str(instance.elicit?.prompt) && copyUnits(instance.elicit.prompt) > DIS_LIMITS.prompt) add("elicit.prompt", "length", "prompt 超过 60 字");
  for (const [i, b] of (instance.branches || []).entries()) if (str(b.respond) && copyUnits(b.respond) > DIS_LIMITS.respond) add(`branches[${i}].respond`, "length", "respond 超过 80 字");
  const units = copy.reduce((n, c) => n + copyUnits(c.s), 0);
  if (units > DIS_LIMITS.copyUnits) add("", "copy", `可见文案合计 ${units} 字，超过 ${DIS_LIMITS.copyUnits}`);
  // 5 禁用词
  const hits = [...text.matchAll(BANNED)];
  if (hits.length) add("", "banned", `出现禁用词：${[...new Set(hits.map((m) => m[0]))].join("、")}`);
  // 6 回应必须引用学生
  for (const [i, b] of (instance.branches || []).entries()) {
    if (b.when === "unread") continue;   // 读不出时的回应本来就没有可引用的内容
    if (!/\{input:[a-zA-Z0-9_-]+\}/.test(b.respond || "") && !/你写的|你猜|你说|you wrote|you said/i.test(b.respond || "")) add(`branches[${i}].respond`, "cite", "回应要引用学生写的内容");
  }
  // 7 数值在域内
  const r = instance.reveal || {};
  if (r.kind === "sim" && r.params?.kernel === "orbit") {
    const p = r.params;
    if (!num(p.surface) || p.surface < 0.5 || p.surface > 1) add("reveal.params.surface", "domain", "surface 要在 0.5–1");
    if (!num(p.penUnit) || p.penUnit < 100 || p.penUnit > 400) add("reveal.params.penUnit", "domain", "penUnit 要在 100–400");
    if (!Array.isArray(p.speedRange) || p.speedRange.length !== 2 || p.speedRange[0] < 0 || p.speedRange[1] > 3 || p.speedRange[0] >= p.speedRange[1]) add("reveal.params.speedRange", "domain", "speedRange 要在 0–3 且递增");
  }
  if (r.kind === "sim" && !["orbit"].includes(r.params?.kernel)) add("reveal.params.kernel", "domain", "未知的模拟内核");
  if (Array.isArray(r.controls) && r.controls.length > DIS_LIMITS.maxControls) add("reveal.controls", "controls", "滑杆最多 2 个");
  // 8 静态降级可用
  const s = instance.fallback?.static;
  if (!isObj(s) || !str(s.caption) || !str(s.question) || (!(str(s.artRef) && DIS_PRESETS.has(s.artRef)) && !(Array.isArray(s.art) && s.art.length))) add("fallback.static", "fallback", "静态降级必须可渲染");
  // 9 双语一致
  const lang = instance.language;
  const probe = instance.elicit?.prompt || "";
  if (lang === "zh" && cjk(probe) < 4) add("language", "bilingual", "zh 实例的题面应是中文");
  if (lang === "en" && cjk(probe) > 0) add("language", "bilingual", "en 实例的题面不应含中文");
  // 10 墨水屏
  if (instance.anim?.eink === "frames" && !s) add("anim", "eink", "frames 也要有静态降级");
  if (instance.anim && !["static", "frames"].includes(instance.anim.eink)) add("anim.eink", "eink", "未知的墨水屏策略");
  // 11 手绘风格
  for (const [i, cmd] of (instance.art || []).entries()) {
    if (!DIS_PEN.includes(cmd.op)) add(`art[${i}]`, "pen", "art 只能用钢笔词表");
    for (const [k, v] of Object.entries(cmd)) if (k !== "op" && k !== "text" && k !== "dash" && (!num(v) || v < -1 || v > 1001)) add(`art[${i}].${k}`, "pen", "art 坐标越出纸面");
  }
  if (COLOR.test(text)) add("", "pen", "不得出现颜色字面值");
  // 12 历史三分类
  if (instance.subject === "history" && !str(instance.audit?.sourceRef)) add("audit.sourceRef", "history", "历史课要来源定位");
  // 13 不越权
  if (FORBIDDEN_KEYS.test(text)) add("", "scope", "不得出现掌握度 / 证据 / 评分字段");
  // 14 体量
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > DIS_LIMITS.bytes) add("", "size", "超过 24KB");
  return errors;
}

// ---------------- 本地分类（L0 形状 + 关键词/正则） ----------------
export function classifyLocal(instance, { text = "", shape = "" } = {}) {
  const s = String(text || "").trim();
  const lower = s.toLowerCase();
  const branches = instance?.expect?.branches || [];
  const misc = instance?.expect?.misconceptions || [];
  const hit = (m) => {
    if (!m || typeof m !== "object") return false;
    if (m.shape && shape && m.shape === shape) return true;
    if (Array.isArray(m.keywords) && m.keywords.some((k) => k && lower.includes(String(k).toLowerCase()))) return true;
    if (typeof m.regex === "string" && m.regex) { try { if (new RegExp(m.regex, "i").test(s)) return true; } catch { return false; } }
    return false;
  };
  for (const m of misc) if (hit(m.match?.local)) return { kind: "misconception", id: m.id };
  const found = branches.filter((b) => hit(b.match?.local));
  return found.length === 1 ? { kind: "expect", id: found[0].id } : { kind: "unread", id: "unread" };
}

// ---------------- 确定性干跑（门控 / 分支 / 降级） ----------------
export function parseGate(rule) {
  if (typeof rule !== "string" || !rule.trim()) return null;
  const terms = [];
  for (const part of rule.split("&&").map((x) => x.trim())) {
    const m = /^([a-zA-Z0-9_-]+)\.(minPoints|chars|points|minChars)\s*(>=|>)\s*(\d+)$/.exec(part);
    if (!m) return null;
    terms.push({ id: m[1], field: m[2], op: m[3], n: Number(m[4]) });
  }
  return terms.length ? terms : null;
}
export function gateOpen(instance, state = {}) {
  const terms = parseGate(instance?.reveal?.gateRule);
  if (!terms) return false;
  return terms.every((t) => {
    const v = Number(state[t.id]?.[t.field] || 0);
    return t.op === ">=" ? v >= t.n : v > t.n;
  });
}
export function dryRunDis(instance) {
  const checks = [];
  const add = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });
  const struct = validateDis(instance);
  const lint = lintDis(instance);
  add("structure", struct.length === 0, struct.map((e) => e.path + ":" + e.message).join("; "));
  add("lint", lint.length === 0, lint.map((e) => e.rule + ":" + e.message).join("; "));
  const terms = parseGate(instance?.reveal?.gateRule);
  add("gate-parsed", Boolean(terms), "gateRule 无法解析");
  if (terms) {
    const empty = {};
    const filled = {};
    for (const inp of instance.elicit?.inputs || []) {
      empty[inp.id] = inp.kind === "draw" ? { minPoints: 0, points: 0 } : { chars: 0 };
      filled[inp.id] = inp.kind === "draw" ? { minPoints: inp.minPoints, points: inp.minPoints } : { chars: inp.minChars };
    }
    add("gate-closed-before-ink", gateOpen(instance, empty) === false, "未写时揭示必须关着");
    add("gate-open-after-ink", gateOpen(instance, filled) === true, "写够后揭示必须打开");
  }
  // 分支：每条有回应，且本地关键词能把自己分到该路
  const whens = new Set((instance.branches || []).map((b) => b.when));
  let cover = true, local = true;
  for (const b of instance.expect?.branches || []) {
    if (!whens.has("expect:" + b.id)) { cover = false; add("branch-missing-" + b.id, false, "缺少回应"); }
    const kw = b.match?.local?.keywords?.[0] || (b.match?.local?.regex ? b.label : null);
    if (kw) {
      const r = classifyLocal(instance, { text: kw, shape: b.match?.shape || "" });
      if (r.kind !== "expect" || r.id !== b.id) { local = false; add("local-" + b.id, false, `样例「${kw}」分到了 ${r.kind}:${r.id}`); }
    }
  }
  for (const m of instance.expect?.misconceptions || []) if (!whens.has("misconception:" + m.id)) { cover = false; add("misc-missing-" + m.id, false, "缺少迷思回应"); }
  if (!whens.has("unread")) { cover = false; add("branch-missing-unread", false, "缺少 unread 回应"); }
  add("branches-covered", cover);
  add("local-classify", local);
  add("unread", str(instance.expect?.unread?.respond), "unread 回应为空");
  const st = instance.fallback?.static;
  add("fallback", isObj(st) && str(st.caption) && str(st.question) && ((str(st.artRef) && DIS_PRESETS.has(st.artRef)) || (Array.isArray(st.art) && st.art.length > 0)), "静态降级不可渲染");
  add("eink", !instance.anim || instance.anim.eink === "static" || Boolean(st), "墨水屏没有静态呈现");
  return { ok: checks.every((c) => c.ok), checks };
}
