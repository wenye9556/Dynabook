# Dynabook P0 · 学习地图与证据驱动复习 Demo

> 目标：在现有三门引导课（物理·万有引力 / 化学·溶解与分层 / 历史·凯撒之后）之上，跑通一条完整、可审计、单用户本地的学习闭环：
>
> **vault → 引导课证据同步 → 掌握度/复习 → 学生学习地图 → 导出学习包 → 教师导入/布置/导出任务包 → 学生导入/复习/确认 → 再导出 → 家长只读**

## 1. 范围

### 做
- Obsidian 兼容的本地 Markdown 知识库：27 个官方节点（4 个跨科方法 + 17 个概念 + 6 个误解），双向链接、反链、类型化关系（先修/易混/跨学科/目标）。
- 追加式证据账本（JSONL）与学习者模型：掌握状态、置信度、误解、待确认建议、简化复习排序。
- 学生端 `/map.html`：固定三列学习地图 + 方法带 + 误解 + 个人笔记层；节点证据抽屉；今日复习；个人笔记；导出学习包；导入老师任务包。
- 教师/家长端 `/teacher.html`：导入学习包（或载入本机示例）、学生概览、证据查看、布置复习并导出任务包；家长只读视图。
- Librarian 精简闭环：学生个人笔记“提议收录” → `vault/_staging/proposals.json` → 教师通过/拒绝 → 通过时原子写入官方 vault；巡检/健康检查由 `scripts/lint-vault.mjs` 完成。
- 单用户本地：无账号、无云同步；教师与学生各自设备，通过 JSON 学习包/任务包异步流转。

### 不做（P0 边界）
- 账号系统、云同步、实时同步、班级看板。
- 完整学科大纲或全量 K-12 图谱；只做三门现有引导课的薄切片。
- 力导向图、缩放画布、重前端框架（Next.js/React/Postgres）。
- 自动判定开放式答案的最终掌握结论；开放式解释只给待确认建议。
- 教师端跨设备提案审核：Librarian 提案审核是同一本地服务/同一 vault 上的角色演示；跨设备只做学习包与任务包。
- 服务端角色鉴权：`--lan` 模式下访问口令可调用全部 API；教师/家长只读是**前端角色视图**，不是权限边界。Demo 建议在本机或各自设备各自运行。

## 2. 目录

```text
vault/
  _meta/guide-map.json          # 三本引导课步骤/选项/最终解释 → 节点映射
  _staging/proposals.json       # Librarian 待审核提案（运行时生成，gitignore）
  concepts/physics/*.md         # 物理概念 + 误解
  concepts/chemistry/*.md       # 化学概念 + 误解
  concepts/history/*.md         # 历史概念 + 误解
  concepts/cross/*.md           # 跨科方法
lib/
  vault.mjs                     # Markdown/YAML 解析、反链、边、校验
  mastery.mjs                   # 证据投影、掌握度、复习队列（纯函数）
  evidence.mjs                  # 账本读写、追加、确认/拒绝、复习提交
  guide-sync.mjs                # 引导课证据同步队列（schedule/drain）
  notes.mjs                     # 个人笔记 + Librarian 提案审核
  assignments.mjs               # 任务导入/完成
  report.mjs                    # 学习包导出/校验/家长摘要
public/
  map.html / map.js / map.css
  teacher.html / teacher.js / teacher.css
  p0.css / p0-ui.js / p0-validate.js / graph-view.js
data/learners/local/
  evidence.jsonl                # append-only 账本
  notes.json                    # 个人笔记
  assignments.json              # 导入的复习任务
scripts/
  lint-vault.mjs                # 知识库校验（字段/先修无环/别名/悬空链接/guide-map 覆盖）
  seed-demo.mjs                 # 生成本地演示数据
test/
  p0-vault.test.mjs
  p0-mastery.test.mjs
  p0-packages.test.mjs
  p0-api.test.mjs               # 真实起服务：guide PUT 同步、重启、任务闭环、400/413/路径穿越/原型污染
```

## 3. Vault 契约

- 文件名 = 稳定 `id`（如 `phy.grav.distance_inverse_square.md`）；正文用 `[[id|显示名]]`，Obsidian 可直接打开。
- `id` 规则：`^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$`，长度 ≤ 80。
- `type`: `concept | method | misconception`
- `subject`: `physics | chemistry | history | cross`
- 必填：`id, type, title, subject, stage, summary, sources, rubric, aliases, prerequisites, confusable_with, cross_links`；`misconception` 额外必填 `targets`。
- `cross_links`: `[{to, relation, rationale}]`，`to` 必须是 method 节点；`relation ∈ {applies, exemplifies, analogy, related}`。
- 校验（`lib/vault.mjs` / `scripts/lint-vault.mjs`）：
  - YAML 可解析；必填字段齐全；枚举合法；id 与文件名一致且唯一；
  - 先修图无环；prerequisites/confusable_with/cross_links/targets/正文 wikilinks 目标存在；
  - 别名全局唯一，且不与任何 id/title 冲突；
  - sources/rubric 非空；misconception 必须有 targets。
- 图谱边：`prerequisite`（先修→后继）、`cross`（概念→方法）、`targets`（误解→概念）、`confusable`（双向去重）、`personal_link`（个人笔记→官方节点）。正文 wikilinks 用于反链与详情，不全部画进主图。

## 4. 证据账本与掌握度

### 账本
`data/learners/local/evidence.jsonl`，每行一个事件，只追加：

- **evidence 事件**
  `{kind:"evidence", id, dedupeKey, learnerId, conceptId, sourceType, sourceRef, outcome, independence, strength, confidence, quote, status, verification, suggestion?, createdAt, modelVersion}`
  - `sourceType`: `guide_step | exposure | reflection | review_self | teacher_confirm`
  - `outcome`: `correct | corrected | partial | incorrect | observed | triggered | resolved`
  - `independence`: `independent | after_feedback | self_report | teacher_review | not_applicable`
  - `status`: 初始为 `confirmed`（选择/复习）或 `suggested`（开放解释建议）
  - `dedupeKey` 全局唯一；重复同步直接跳过。
- **decision 事件**
  `{kind:"decision", id, evidenceId, decision:"confirm"|"reject"|"supersede", by:"learner"|"teacher"|"system", at, note?}`
  - 不原地修改 evidence 的 `status`；投影时按事件顺序折叠，最后一条 decision 生效。
  - 只允许对仍为 `suggested` 的证据 confirm/reject；重复审核返回 409。

### 引导课同步规则
- guide notebook `PUT` 后**异步入队**，不阻塞保存；`/api/graph`、`/api/export/report` 等读取前 `await drain()` 并同步全部 guide notebook 兜底。
- 幂等键按 **learner 级别**（不含 notebookId）：
  - exposure：`learner|guide|step|exposure`
  - performance：`learner|guide|step|performance|0|normalize(firstAttempt)`（`attemptIndex` 固定为 0）
  - misconception：`learner|guide|step|misconception|<misId>|0|normalize(firstAttempt)`
  - reflection：`learner|guide|reflection|normalize(answer)`
- `createdAt` 取首次同步时间，不使用 notebook.updatedAt。
- step 0（预测）：只记 `exposure`，不触发误解，不参与掌握度计分。
- step 1–3：
  - `passed === true`：记一条 performance：首次答对 → `correct/independent`；首次答错后通过 → `corrected/after_feedback`。
  - 首次答错且选项映射到误解：记 `triggered`（即使后来通过也保留，需后续解除）。
  - 从未通过但有尝试：只记 `exposure` + 误解 `triggered`，不记 performance。
- 英文笔记本：`attempts` 里是英文选项文本，按**选项下标**映射回中文 `guide-map` 的 `misconceptionId` 与正确项；最终解释使用 `suggestion.groupsEn / textEn` 评估。
- 最终解释：按 `guide-map.json` 关键词组生成 `correct/partial/incorrect` 建议，状态 `suggested`，等待确认；不直接计分。新答案会 supersede 同一 guide 的旧 pending 建议。

### 掌握度规则（P0，可解释的简化模型）
- 只统计 `status === "confirmed"` 且非 exposure 的证据。
- `outcome` 分值：`correct=1.0, corrected=0.55, partial=0.5, incorrect=0.15, resolved=1.0`；`triggered` 单独处理。
- 权重：`strength × independenceFactor × decay`；`strength`: guide_step 1.0 / reflection 0.75 / review_self 0.55 / teacher_confirm 0.65；`independenceFactor`: independent 1.0 / after_feedback 0.8 / self_report 0.8 / teacher_review 1.0；`decay = 0.5^(days/21)`。
- `score = Σ(value×weight)/Σ(weight)`；`confidence = 1 - exp(-Σweight / 2.2)`。
- 状态：
  - `unseen`：无有效 confirmed 证据
  - `misconception`：自身或关联误解处于激活态（优先显示）
  - `insufficient`：confidence < 0.30
  - `emerging`：score < 0.70 或 confidence < 0.45
  - `secure`：score ≥ 0.70 且 confidence ≥ 0.45，且至少一条 `guide_step` 的 `correct/corrected` 证据
  - `transfer`：score ≥ 0.88 且 confidence ≥ 0.65，且至少一条 `guide_step` 的 `correct/independent` 证据
  - **只有 `review_self` / `teacher_confirm` / `reflection` 证据时，最高为 `emerging`，不能单独达到“基本掌握”。**
- 误解解除：`triggered` 后，需 2 次**不同 UTC 日期**的 confirmed `resolved`（`review_self`），或 1 次 `teacher_confirm` 的 `resolved`；记录 `resolvedBy`（`spaced_review` / `teacher`）。只有 1 次时仍为激活态并显示 `resolutionCount: 1`。误解节点的 `evidenceCount` 统计触发/纠正记录；概念节点的 `evidenceCount` 只统计计分证据。
- 复习排序：老师未完成任务优先；其后 `misconception`（到期/激活）→ 到期复习（按 dueAt）→ `insufficient/emerging` → 其他。简化间隔：misconception 0 天、insufficient 1 天、emerging 2 天、secure 7 天、transfer 14 天。

## 5. 个人笔记、Librarian、任务与学习包

- 个人笔记存 `data/learners/local/notes.json`；`layer:"personal"`，可链接多个官方 `conceptId`；**不参与官方掌握度**。
- 提议收录：`POST /api/personal-notes/:id/propose` 生成 `new_node` 提案到 `vault/_staging/proposals.json`，记录 `baseVaultVersion`；教师 `approve` 时校验乐观版本、目标路径白名单、草案合法且不冲突，tmp+rename 原子写入官方节点；`reject` 只改提案状态。重复审核 409，版本过期 409。
- 任务包 `dynabook.assignment-pack.v1`：`{schemaVersion, exportedAt, teacherName, assignments[]}`；每个 assignment 含 `id, title, createdBy{role,name}, conceptIds[], taskType, prompt, successCriteria, dueAt, status, ...`。导入时 2MB 上限、枚举/长度校验、未知 conceptId 拒收、危险 HTML 片段拒收；已存在 id 幂等跳过。
- 学习包 `dynabook.learning-report.v1`：`{schemaVersion, exportedAt, reportId, learner, graph, mastery, evidence, assignments, personalNotes, parentSummary}`。不包含手写原稿/聊天全文，只含学习证据引用与摘要。导入端校验 schema/枚举/长度/节点引用/危险片段，只用 `textContent` 渲染。

## 6. API 摘要

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/graph` | 同步后返回官方节点+边+个人笔记+掌握状态+摘要+最近证据 |
| GET | `/api/graph/node/:id` | 节点详情+证据+待确认建议+反链+关联节点 |
| POST | `/api/evidence/confirm` | confirm/reject 一条 pending 建议 |
| POST | `/api/evidence/sync` | 手动同步全部 guide notebook |
| GET | `/api/review/queue` | 今日复习队列（老师任务+系统建议） |
| POST | `/api/review/submit` | 提交复习自评，追加 review_self 证据；完成任务 |
| POST | `/api/assignments/import` | 导入任务包（≤2MB） |
| GET | `/api/export/report` | 导出学习包 |
| GET/POST/PUT/DELETE | `/api/personal-notes...` | 个人笔记 CRUD |
| POST | `/api/personal-notes/:id/propose` | 生成官方收录提案 |
| GET | `/api/librarian/proposals` | 本地待审核提案列表 |
| POST | `/api/librarian/proposals/:id/approve` | 审核通过并原子发布 |
| POST | `/api/librarian/proposals/:id/reject` | 拒绝提案 |

## 7. Demo 流程（验收脚本）

1. `npm run demo:seed` 生成示例证据、个人笔记、待审核提案。
2. 打开 `/map.html`：看三科地图、节点证据、待确认建议、个人笔记；确认一条建议；导出学习包 `learning-report.json`。
3. 打开 `/teacher.html`：导入学习包（或“载入本机学习包”）；查看概览/证据；选择概念布置复习并导出任务包 `assignment-pack.json`。
4. 回到 `/map.html`：导入任务包；在“今日复习”完成老师任务并自评；再次导出学习包。
5. 回到 `/teacher.html`：重新导入更新后的学习包，看到任务完成与新证据；切“家长视图”看只读摘要；在“知识库维护”通过/拒绝提案。

## 8. 运行

```bash
npm install
npm run demo:seed        # 可选：生成演示数据
npm start                # http://localhost:5178
# 学生端  http://localhost:5178/map.html
# 教师端  http://localhost:5178/teacher.html
# 同机演示快捷入口：http://localhost:5178/teacher.html?demo=1 （自动载入本机学习包）
npm test                 # 全部测试
npm run lint:vault       # 校验 vault 与 guide-map
```
