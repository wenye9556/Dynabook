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
  mastery-history.mjs           # 掌握度每日快照（同日覆盖）
  backup.mjs                    # 备份导出 / 合并导入（含 masteryHistory）
  demo-seed.mjs                 # 演示数据种子 seedDemo()：脚本、/api/demo/seed、/api/demo/enter 共用
  trash.mjs                     # 回收站：删掉的笔记本挪进 data/trash/，保留 30 天（列表 / 恢复 / 彻底删除）
public/
  map.html / map.js / map.css
  teacher.html / teacher.js / teacher.css
  p0.css / p0-ui.js / p0-validate.js / graph-view.js
  shell.js / shell.css          # 应用壳（第二轮）：导航、演示徽标、Service Worker 注册
data/learners/local/
  evidence.jsonl                # append-only 账本
  notes.json                    # 个人笔记
  assignments.json              # 导入的复习任务
  mastery-history.json          # 掌握度每日快照
data/demo.json                  # 运行时演示态开关 {active, updatedAt}（进入 / 退出演示时写）
data/trash/                      # 回收站：<删除时刻的毫秒>-<笔记本 id>.json 与 .meta.json，保留 30 天，不进备份
scripts/
  lint-vault.mjs                # 知识库校验（字段/先修无环/别名/悬空链接/guide-map 覆盖）
  seed-demo.mjs                 # 生成本地演示数据（lib/demo-seed.mjs 的薄壳）
  qa-shots.mjs                  # 三端截图 + console 巡检
  check-full.mjs                # npm run check:full 的后半段：自建临时服务后调用 qa-shots
test/
  p0-vault.test.mjs
  p0-mastery.test.mjs
  p0-packages.test.mjs
  p0-api.test.mjs               # 真实起服务：guide PUT 同步、重启、任务闭环、400/413/路径穿越/原型污染
  p0-backup.test.mjs / p0-history.test.mjs / p0-i18n.test.mjs / p0-art.test.mjs
  content-physics-chem.test.mjs / content-history.test.mjs   # 内容审计的回归锁
  mock-coverage.test.mjs / p0-demo-seed.test.mjs            # 演示模式：七个调用点的回放、种子与进入 / 退出
  shell.test.mjs / pwa.test.mjs / red-lines.test.mjs        # 应用壳、Service Worker 与安装引导、红线加锁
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
  - `sourceType`: `guide_step | exposure | reflection | review_self | classroom_self | teacher_confirm`（`classroom_self` 是课堂里学生点了「把这次作答记下来」才入账的自评，2026-12-25 起）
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
- 权重：`strength × independenceFactor × decay`；`strength`: guide_step 1.0 / reflection 0.75 / review_self 0.55 / classroom_self 0.55 / teacher_confirm 0.65；`independenceFactor`: independent 1.0 / after_feedback 0.8 / self_report 0.8 / teacher_review 1.0；`decay = 0.5^(days/21)`。
- `score = Σ(value×weight)/Σ(weight)`；`confidence = 1 - exp(-Σweight / 2.2)`。
- 状态：
  - `unseen`：无有效 confirmed 证据
  - `misconception`：自身或关联误解处于激活态（优先显示）
  - `insufficient`：confidence < 0.30
  - `emerging`：score < 0.70 或 confidence < 0.45
  - `secure`：score ≥ 0.70 且 confidence ≥ 0.45，且至少一条 `guide_step` 的 `correct/corrected` 证据
  - `transfer`：score ≥ 0.88 且 confidence ≥ 0.65，且至少一条 `guide_step` 的 `correct/independent` 证据，且计分证据落在至少 2 个本地日期、或有至少 2 种不是学生自述的来源（2026-12-25 起；同一天反复自评堆不出来）
  - **只有 `review_self` / `classroom_self` / `teacher_confirm` / `reflection` 证据（没有任何 `guide_step` 的 `correct/corrected`）时，最高为 `emerging`，不能单独达到“基本掌握”。**
- 误解解除：`triggered` 后，需 2 次「算数的」confirmed `resolved`（`review_self`，或误解节点上的 `classroom_self`）——第一次总算数，之后每条要与上一次算数的相隔 **≥ 20 小时且不在同一个本地日期**（`lib/mastery.mjs` 的 `countSpacedResolutions`，按服务端所在机器的日历；2026-12-25 起，原先只看是不是两个 UTC 日期），或 1 次 `teacher_confirm` 的 `resolved`（老师确认一次即可，不需要间隔；2026-12-26 起先验后写——在只读账本上重放，确认能解除才入账，否则 409 `misconception_confirm_ineffective`、不写任何证据）；复习或课堂自评写的那句话是整句「不知道」时，无论自评哪一档都按 `incorrect` 入账、不算一次纠正；记录 `resolvedBy`（`spaced_review` / `teacher`）。只有 1 次时仍为激活态并显示 `resolutionCount: 1`。误解节点的 `evidenceCount` 统计触发/纠正记录；概念节点的 `evidenceCount` 只统计计分证据。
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
| POST | `/api/review/submit` | 提交复习自评，追加 review_self 证据；自评不是「还不稳」且回答不是整句「不知道」时才算完成任务。响应带 `taskCompleted`（这次有没有完成任务）与 `notYet`；不算完成的那次证据照常入账、任务留在今日复习 |
| POST | `/api/misconceptions/confirm-fixed` | 老师确认某个误解已纠正：`{nodeId, by?, note?}`（`by` 默认 `teacher`，只有老师能确认）。先补同步引导课作答，再追加一条 `teacher_confirm` 的 `resolved` 证据，误解随即解除；已解除的再确认 409、不是误解节点或备注不合规 400，报错带 `code`（400 `teacher_only` / `note_too_long` / `unsafe_text` / `not_a_misconception`，404 `misconception_not_found`，409 `misconception_not_active` / `misconception_already_confirmed` / `misconception_confirm_ineffective`）。先验后写：这次确认解除不了误解时回 `misconception_confirm_ineffective`、不写证据（2026-12-26）。只追加（2026-12-25 起；教师端「确认已纠正」按钮 2026-12-26 起，仅本机学习包 + 教师视图） |
| POST | `/api/evidence/classroom` | 课堂自评入账：`{notebookId, nodeId, selfRating, note?, turn?}`。只有学生在课堂里点了「把这次作答记下来」才会发；入账为已确认的自述证据 `classroom_self`（分量与复习自评相同，不能单独达到「基本掌握」）；同一笔记本同一回合只记一条；在误解节点上自评「能讲清楚」记为一次纠正，写整句「不知道」时无论自评哪一档都按 `incorrect` 入账、不算纠正。报错带 `code`：400 `notebook_id_invalid` / `self_rating_invalid` / `note_too_long` / `unsafe_text`，404 `notebook_not_found` / `node_not_found`（只认知识库里真实存在的知识点）（2026-12-25 起；课堂页入口 2026-12-26 起：侧栏「把这次作答记下来」，选知识点与自评后提交） |
| POST | `/api/assignments/import` | 导入任务包（≤2MB） |
| GET | `/api/export/report` | 导出学习包 |
| GET/POST/PUT/DELETE | `/api/personal-notes...` | 个人笔记 CRUD |
| POST | `/api/personal-notes/:id/propose` | 生成官方收录提案 |
| GET | `/api/librarian/proposals` | 本地待审核提案列表 |
| POST | `/api/librarian/proposals/:id/approve` | 审核通过并原子发布 |
| POST | `/api/librarian/proposals/:id/reject` | 拒绝提案 |
| GET | `/api/mastery/history` | 掌握度每日快照（`data/learners/local/mastery-history.json`，同日覆盖）按日期升序返回 `{history:[…]}` |
| GET | `/api/data/export` | 导出备份 JSON（笔记本 / 证据账本 / 笔记 / 任务 / 档案 / 掌握度每日快照 `masteryHistory`），**不含 config 与任何 Key** |
| POST | `/api/data/import` | 合并导入备份（按 id 幂等；`masteryHistory` 只补本地缺少的日期），返回 `{ok, notebooks, evidence, notes, assignments, masteryHistory, profile}` 各类导入统计 |
| GET | `/api/config` | 额外返回 `lan`（是否以 `--lan` 启动，供教师端显示“非服务端权限边界”横幅），以及演示模式的四个字段：`mock`（当前是否处于演示态）、`firstRun`（`data/config.json` 不存在且不是 `--mock` 启动；只读判断，不写文件）、`mockLocked`（以 `--mock` 启动）、`demoActive`（运行时演示态开着） |
| GET | `/api/notebooks` | 列表项额外透传 `thumbnail`（笔记本缩略图 data URL，仅展示用）与 `guide`（引导课本是哪一门：`gravity` / `chemistry` / `history`，其余 `null`；书架据此给引导课本画封面） |
| POST | `/api/demo/seed` | 只种演示数据，不改演示态；幂等。返回 `{ok, appended, firstTime, counts}`。`npm run check:full` 用它给截图准备数据 |
| POST | `/api/demo/enter` | 进入演示：已配置任何 Key 返回 409；否则写 `data/demo.json` `{active:true}` 并种演示数据。此后七个模型调用点全部走回放，不调模型 |
| POST | `/api/demo/exit` | 退出演示：只写 `data/demo.json` `{active:false}`，不删任何数据。返回 `{ok, demoActive, mock}` |

2026-12-25 起新增的回收站接口（`routes/notebooks.mjs`，逻辑在 `lib/trash.mjs`）：`DELETE /api/notebooks/:id` 不再直接删文件，而是把笔记本整本挪进 `data/trash/`（保留 30 天，访问时清理过期条目）；`GET /api/trash` 列表、`POST /api/trash/:id/restore` 恢复（书架上已有同 id 的回 409）、`DELETE /api/trash/:id` 彻底删除。证据、掌握度快照、档案一律不动，回收站不进备份。另外两处：`PUT /api/notebooks/:id` 可带整数 `rev`（比已存的旧回 409 `stale_save`，不带则行为不变）；`POST /api/config` 换到别的主机又没带新 Key 时回 400 `baseurl_needs_key`，配置一字不动。书架「最近删除」2026-12-26 起直接读写这份回收站（保留 30 天、不限本数；恢复 / 彻底删除 / 清空都要二次确认）；页面每次保存都带 `rev`，遇到 409 `stale_save` 取回服务端的版本号后用最新内容再存。

其他只读页面：`map.html` 内的“学习轨迹”时间线（证据按日聚合 + 掌握度趋势）、`report.html`（可打印学习报告，数据来自 `/api/export/report`）、`help.html`（使用帮助与演示视频，视频仅在点击后加载）。

## 7. Demo 流程（验收脚本）

1. `npm run demo:seed` 生成示例证据、个人笔记、待审核提案，以及三本学完的引导课笔记本（`seed-gravity` / `seed-chemistry` / `seed-history`，书架上能看到）。也可以跳过这一步：启动后直接点「先看演示」，进入演示时会种下同一份数据（见第 9 节）。
2. 打开 `/map.html`：看三科地图、节点证据、待确认建议、个人笔记；确认一条建议；导出学习包 `learning-report.json`。
3. 打开 `/teacher.html`：导入学习包（或“载入本机学习包”）；查看概览/证据；选择概念布置复习并导出任务包 `assignment-pack.json`。
4. 回到 `/map.html`：导入任务包；在“今日复习”完成老师任务并自评；再次导出学习包。
5. 回到 `/teacher.html`：重新导入更新后的学习包，看到任务完成与新证据；切“家长视图”看只读摘要；在“知识库维护”通过/拒绝提案。

## 8. 运行

```bash
npm install
npm run demo:seed        # 可选：生成演示数据（三本引导课笔记本、三科证据、个人笔记、待审核提案）
npm start                # http://localhost:5178
# 学生端  http://localhost:5178/map.html
# 教师端  http://localhost:5178/teacher.html
# 同机演示快捷入口：http://localhost:5178/teacher.html?demo=1 （自动载入本机学习包）
npm run check            # 全部测试 + vault 校验（发版前检查的唯一入口）
npm run check:full       # 在 check 之后自建临时服务，跑三端截图与 console 巡检
```

没有配模型 Key 时，书架首次打开可以一键进入演示（见下一节）：进入时自动种好上面这份数据，地图与教师端里就有内容可看。`demo:seed` 的用处是不进演示态也能先有数据。

## 9. 演示模式

演示模式让没有 Key 的人也能把整条闭环走一遍：AI 部分是预置回放（七个模型调用点都不调模型），数据部分由 `lib/demo-seed.mjs` 的 `seedDemo()` 种下。两种进入方式走同一批回放（`lib/store.mjs` 的 `isMock()`；回放代码在 `lib/mock.mjs`）：

| 方式 | 怎么进入 | 能不能退出 | 适用 |
|---|---|---|---|
| 命令行 `--mock` | `node server.mjs --mock` | 不能：界面没有「退出演示」，填了 Key 也不生效；要去掉 `--mock` 重启 | 开发与截图巡检（`npm run check:full` 起的就是这种服务） |
| 运行时演示态 | 书架首启引导的「进入演示」，或未配 Key 提示条上的「先看演示」 | 能：书架横幅或「设置」里的「退出演示」；保存 Key 后自动退出 | 没有 Key 的任何人，正常启动即可 |

- 运行时演示态只能在没有配置任何 Key 时进入（`POST /api/demo/enter` 有 Key 返回 409）。状态存在 `data/demo.json`（每次请求现读），故意不放进 `config.json`——Key 的存取格式不动。
- **数据保留**：`POST /api/demo/exit` 只把 `active` 写成 `false`，不删任何数据。退出后三本学完的引导课还在书架上，示例证据仍能在学习地图里查到；账本只追加。
- **种下什么**：三本学完的引导课笔记本（与真实引导课保存出来的同构，进度按「五页都走完」写）→ 三科引导课证据 → 一条自主复习证据（让「密度与分层」达到基本掌握）→ 两条个人笔记（「乳化剂」「我的记忆：前 44 → 前 27」）→ 一条待审提案（由「乳化剂」发起，供教师端审核演示）。重复运行幂等：证据靠 `dedupeKey`，笔记本靠同 id 文件，笔记靠同标题，提案靠「同笔记已有待审提案」。
- **界面上的标识**：书架有演示横幅；其他装壳页的导航上有「演示回放」徽标；引导层、横幅、toast 与回放内容本身都写明是预置回放，不冒充真实生成。
- 回归：`test/p0-demo-seed.test.mjs`（种子幂等；普通服务上「首启 → 进入演示 → 无 Key 可玩 → 退出 → 回到未配 Key 的正常态」；文案中英双份）、`test/mock-coverage.test.mjs`（七个调用点逐个断言）。手工步骤见根目录 [测试指南.md](../测试指南.md) §16.2。
