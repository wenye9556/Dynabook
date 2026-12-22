// 校验 guide-map.json 是否覆盖三本引导课的每一步、每个选项与最终解释。
import fs from "node:fs";
import path from "node:path";
import { guides as defaultGuides } from "../public/guide-data.js";
import { DEFAULT_VAULT_DIR } from "./vault.mjs";

export const DEFAULT_GUIDE_MAP_FILE = path.join(DEFAULT_VAULT_DIR, "_meta", "guide-map.json");

export function loadGuideMap(file = DEFAULT_GUIDE_MAP_FILE) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function validateGuideMap(map, guides = defaultGuides, vault = null) {
  const issues = [];
  const add = (code, message, extra = {}) => issues.push({ level: "error", code, message, ...extra });
  const nodes = vault?.byId || null;
  const has = (id) => (nodes ? nodes.has(id) : true);
  const typeOf = (id) => (nodes ? nodes.get(id)?.type : null);

  if (!map || typeof map !== "object") {
    add("bad_guide_map", "guide-map 必须是对象");
    return { ok: false, issues };
  }
  const mapGuides = map.guides || {};
  for (const key of Object.keys(mapGuides)) {
    if (!guides[key]) add("unknown_guide", `guide-map 包含不存在的课程：${key}`);
  }
  for (const [key, guide] of Object.entries(guides)) {
    const gm = mapGuides[key];
    if (!gm) { add("missing_guide", `guide-map 缺少课程：${key}`, { guide: key }); continue; }
    if (!Array.isArray(gm.steps)) { add("bad_steps", `${key} 缺少 steps 数组`, { guide: key }); continue; }
    if (gm.steps.length !== guide.steps.length) {
      add("step_count", `${key} 的 steps 数量 (${gm.steps.length}) 与课程 (${guide.steps.length}) 不一致`, { guide: key });
    }
    for (let i = 0; i < guide.steps.length; i++) {
      const step = guide.steps[i];
      const sm = gm.steps.find((s) => s && s.index === i);
      if (!sm) { add("missing_step", `${key} 缺少第 ${i} 步映射`, { guide: key, step: i }); continue; }
      const expectedKind = i === 0 ? "exposure" : "performance";
      if (sm.kind !== expectedKind) add("bad_step_kind", `${key} 第 ${i} 步 kind 应为 ${expectedKind}`, { guide: key, step: i });
      if (!sm.conceptId || !has(sm.conceptId)) add("missing_concept", `${key} 第 ${i} 步 conceptId 不存在：${sm.conceptId}`, { guide: key, step: i });
      else if (nodes && typeOf(sm.conceptId) !== "concept") add("concept_type", `${key} 第 ${i} 步 conceptId 必须是 concept：${sm.conceptId}`, { guide: key, step: i });
      if (!sm.choices || typeof sm.choices !== "object" || Array.isArray(sm.choices)) {
        add("missing_choices", `${key} 第 ${i} 步缺少 choices 映射`, { guide: key, step: i });
        continue;
      }
      const expectedChoices = [...step.choices].sort();
      const mappedChoices = Object.keys(sm.choices).sort();
      if (JSON.stringify(expectedChoices) !== JSON.stringify(mappedChoices)) {
        add("choice_coverage", `${key} 第 ${i} 步选项未完整覆盖`, { guide: key, step: i, expected: expectedChoices, got: mappedChoices });
      }
      for (const [choice, meta] of Object.entries(sm.choices)) {
        if (!meta || typeof meta !== "object") { add("bad_choice_meta", `${key} 第 ${i} 步选项 ${choice} 映射必须是对象`, { guide: key, step: i }); continue; }
        if (meta.misconceptionId) {
          if (!has(meta.misconceptionId)) add("missing_misconception", `${key} 第 ${i} 步选项 ${choice} 的误解不存在：${meta.misconceptionId}`, { guide: key, step: i });
          else if (nodes && typeOf(meta.misconceptionId) !== "misconception") add("misconception_type", `${key} 第 ${i} 步选项 ${choice} 的 misconceptionId 类型不对`, { guide: key, step: i });
        }
        if (i > 0 && step.correct !== undefined && step.choices[step.correct] === choice && meta.misconceptionId) {
          add("correct_choice_misconception", `${key} 第 ${i} 步正确选项不应映射到误解`, { guide: key, step: i });
        }
      }
    }
    if (!gm.reflection || !Array.isArray(gm.reflection.conceptIds) || gm.reflection.conceptIds.length === 0) {
      add("missing_reflection", `${key} 缺少 reflection.conceptIds`, { guide: key });
    } else {
      for (const id of gm.reflection.conceptIds) if (!has(id)) add("missing_reflection_concept", `${key} 最终解释概念不存在：${id}`, { guide: key });
    }
    const sug = gm.reflection?.suggestion;
    const validGroups = (g) => Array.isArray(g) && g.length > 0 && g.every((x) => Array.isArray(x) && x.length > 0 && x.every((k) => typeof k === "string" && k.trim()));
    if (!sug || !validGroups(sug.groups) || !sug.text) {
      add("missing_suggestion", `${key} 缺少有效的 reflection.suggestion`, { guide: key });
    }
    if (sug?.groupsEn !== undefined && !validGroups(sug.groupsEn)) {
      add("bad_suggestion_en", `${key} 的 reflection.suggestion.groupsEn 不合法`, { guide: key });
    }
    if (sug?.textEn !== undefined && typeof sug.textEn !== "string") {
      add("bad_suggestion_en", `${key} 的 reflection.suggestion.textEn 不合法`, { guide: key });
    }
  }
  return { ok: issues.length === 0, issues };
}
