// F3：导入包校验的报错文案——给老师和学生看的话，中英各一份，不出现字段名 / 协议词（红线 11、红线 6）。
// 不碰真实 data/：纯函数，直接调校验器与字典。
import assert from "node:assert/strict";
import test from "node:test";
import { STR, translateWith, setLang, getLang } from "../public/i18n-p0.js";
import { validateAssignmentPack, validateReportPackage, SCHEMA_ASSIGNMENT_PACK } from "../public/p0-validate.js";

const KEYS = Object.keys(STR.zh).filter((k) => k.startsWith("validate."));
// 字段名、协议词、工程说法：这些一律不该出现在给老师 / 学生看的提示里
const TECH = /JSON|schema|assignments|conceptIds|taskType|dueAt|exportedAt|status|graph\.|evidence\[|evidence\.|personalNotes|mastery\.|reportId|learner\.|createdBy|successCriteria|prompt|\[\d+\]|HTML|脚本片段|必须是字符串|必须是对象|必须是数组|枚举|不合法|API|token|\bid\b/i;

test("validate.* copy exists in both languages and is learner language throughout", () => {
  assert.ok(KEYS.length >= 55, `校验文案应覆盖全部报错点（实际 ${KEYS.length} 条）`);
  for (const key of KEYS) {
    assert.ok(Object.prototype.hasOwnProperty.call(STR.en, key), `${key} 缺英文`);
    const zh = translateWith(STR, "zh", key, "某一项", 8);
    const en = translateWith(STR, "en", key, "the item", 8);
    assert.ok(typeof zh === "string" && zh.trim() && !zh.startsWith("validate."), `${key} 中文有值`);
    assert.ok(typeof en === "string" && en.trim() && !en.startsWith("validate."), `${key} 英文有值`);
    assert.doesNotMatch(zh, TECH, `${key} 的中文不应出现字段名 / 协议词：「${zh}」`);
    assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `${key} 的英文不应含中文`);
  }
});

test("validator messages follow the interface language; the judgement itself does not depend on it", () => {
  const prev = getLang();
  const badReport = { schemaVersion: "x", exportedAt: "nope", learner: {}, graph: { nodes: [{ id: "Bad Id!", type: "x", subject: "y" }, 7], edges: [{}] }, mastery: { states: { ghost: {}, "a.b": {} } }, evidence: [1, { id: "" }, { id: "e1", conceptId: "ghost" }, { id: "e2", conceptId: "a.b", sourceType: "x" }], personalNotes: ["x", { title: "<script>" }] };
  const badPack = { schemaVersion: "x", assignments: [{ conceptIds: ["ghost"], taskType: "x", dueAt: "nope", status: "done" }, "not a task"] };
  try {
    setLang("zh");
    assert.deepEqual(validateReportPackage("text").errors, ["这不是学习包文件，请选择学生用 Dynabook 导出的学习包"]);
    assert.deepEqual(validateAssignmentPack("text").errors, ["这不是任务包文件，请重新选择老师发给你的任务包"]);
    const zh = [...validateReportPackage(badReport).errors, ...validateAssignmentPack(badPack, new Set()).errors];
    assert.ok(zh.length >= 12, `这批畸形输入应触发多条校验（实际 ${zh.length}）`);
    assert.ok(zh.some((e) => e.includes("第 1 条证据")) && zh.some((e) => e.includes("第 2 个知识点")) && zh.some((e) => e.includes("版本")), zh.join(" | "));
    for (const e of zh) assert.doesNotMatch(e, TECH, `中文提示出现了技术词：${e}`);
    setLang("en");
    const en = [...validateReportPackage(badReport).errors, ...validateAssignmentPack(badPack, new Set()).errors];
    assert.equal(en.length, zh.length, "两种语言下报错条数相同");
    for (const e of en) assert.doesNotMatch(e, /[\u4e00-\u9fff]/, `英文界面出现了中文：${e}`);
    assert.ok(en.some((e) => /evidence entry 1/.test(e)) && en.some((e) => /knowledge point 2/.test(e)), en.join(" | "));
  } finally { setLang(prev); }
});

test("validator: an unknown knowledge point is reported once per task, without its raw id", () => {
  const prev = getLang();
  try {
    setLang("zh");
    const pack = { schemaVersion: SCHEMA_ASSIGNMENT_PACK, assignments: [{ id: "a1", title: "t", conceptIds: ["nope-1", "nope-2", "phy.grav.law"], taskType: "quiz", prompt: "p" }] };
    const { errors } = validateAssignmentPack(pack, new Set(["phy.grav.law"]));
    assert.equal(errors.length, 1, errors.join(" | "));
    assert.ok(!errors[0].includes("nope") && errors[0].includes("第 1 个任务"), errors[0]);
  } finally { setLang(prev); }
});
