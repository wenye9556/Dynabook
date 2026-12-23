# Dynabook 第四轮改造计划（AI 执行版）

| | |
| --- | --- |
| 起草 | 清言（负责检查/验收），2026-12-23 |
| 执行 | 另一个编码 AI（下称「执行 AI」），按本文件顺序完成任务 |
| 基线 | 第三轮拆分完成当日仓库：`node --test` 136 项全绿；`npm run check:full` 13 页 × 3 尺寸 = 39 张截图、0 console error |
| 使用方法 | ① 把本文件复制到仓库 `docs/改造计划-4.md`；② 把附录 A 的启动提示词发给执行 AI；③ 执行 AI 每完成一个任务停下，由清言按 §8 验收，通过后才开始下一个 |

---

## §0 总则与红线（执行 AI 必读，违反任何一条 = 打回）

1. **零依赖**：不引入任何新 npm 包、CDN 脚本、构建步骤。`package.json` 的 `dependencies` 不得新增；唯一例外是任务 T4 的练习仓（在项目文件夹之外，独立 git 仓库）。
2. **颜色字面值只允许出现在 `public/tokens.css`**。其余样式一律 `var(--…)`。交付前 `rg -n "#[0-9a-fA-F]{3,8}" public --glob '!tokens.css'` 不允许新增命中。
3. **证据账本只追加**：`data/learners/local/evidence.jsonl` 的写入语义不得改变；掌握度规则不得放松——自评/教师确认不能单独达到「基本掌握」；误解需 2 次间隔纠正或老师确认；`suggested` 必须确认才计分。
4. **不得自动判定掌握**：任何 AI 生成物（诊断、讲解、出题）都不直接修改掌握度状态；「在提示下做对」不算独立掌握。
5. **本地优先**：不做账号、不做云同步；API Key 只存 `data/config.json`；备份导出不含 Key。
6. **双语**：map/teacher 相关新增文案走 `public/i18n-p0.js`，中英都给；切换语言不得出现残留。
7. **三端 + 墨水屏不回归**：电脑 ≥1280 / 平板 769–1279 / 手机 ≤768；`body.eink` 下无持续动画、颜色不作为唯一信息载体。
8. **每任务交付门槛**：`npm run check` 全绿（测试 + vault lint）；改动涉及页面的，另跑 `npm run check:full`（39 截图 0 console error），并把截图产物存到 `tmp/qa-r4/` 供检查者查看。测试数量只增不减；**禁止修改既有测试断言来让测试通过**，需要改行为时新增测试并在执行记录里说明理由。
9. **范围纪律**：一个任务一个分支一次提交（分支名 `r4/t1-graph` 等）；禁止顺手重构、禁止改任务白名单之外的文件；发现相邻问题记进执行记录的「遗留」节，不顺手修。
10. **不确定就停**：需求含糊、发现与 README 矛盾、需要动红线时，停下来提问，不要猜。

**工作循环**：读任务 § → 基线自检 → 实现 → 自跑 §8 列出的命令 → 把结果按附录 B 模板追加到 `docs/改造计划-4.md` 的执行记录 → 停，等验收。

---

## §1 执行前基线自检（每个任务开始前都跑一遍）

```bash
git status                 # 必须干净；不干净先报告
npm run check              # 136 项测试 + vault lint 全绿
npm start                  # 起服务（或确认 5178 已在跑）
```

记录到执行记录：当前 HEAD 短哈希、测试总数、任何与 README 基线不符的地方。

---

## T0 · 协作规范（半天，最先做）

**目标**：让后续所有任务有章可循，也让人工/其他 AI 协作有契约。

**改动白名单**：新建 `AGENTS.md`（仓库根）；新建 `docs/改造计划-4.md`（本文件 + 空执行记录节）。

**AGENTS.md 内容要点**（浓缩引用，不复制 README）：
- 一句话项目身份 + 三条性格：纸笔手写交互、证据驱动不给人打分、本地优先零依赖。
- 目录地图一张表（public/routes/lib/prompts.mjs/vault/data 各一行说明）。
- 常用命令：`npm start`、`npm run check`、`npm run check:full`、`npm run lint:vault`、`npm run demo:seed`、`node scripts/qa-shots.mjs --base http://127.0.0.1:5178 --out <dir>`、`?dev=1` 调试接口。
- 红线 10 条 = 本文 §0（逐条复制，保持一致）。
- 「改前必读」：对应功能的 docs/改进建议.md 条目、docs/产品规格.md 相关节。
- 交付纪律：分支命名、执行记录、check 门槛、打回流程。

**验收清单**
- [ ] `AGENTS.md` 存在且与 README/改进建议无矛盾（抽查 3 处引用路径真实存在）
- [ ] `docs/改造计划-4.md` 含本文全文与空执行记录
- [ ] `npm run check` 全绿（本任务不产码，验证仓库未被碰坏）

---

## T1 · 图谱 Obsidian 化（1–2 天，主菜）

**目标**：学习地图新增「自由网络视图」——Obsidian 风格力导向布局；保留现有固定列布局（改名「教学视图」）作为默认，两视图可切换。

**现状**：`public/graph-view.js`（499 行，注释明说「不做力导向」）导出 `renderGraph(container, data, options)`，被 map.html 与 teacher.html 共用；`map.html` 已有 `btnGraphToggle`（查看图谱）、`zoomControls`、图例、节点抽屉（`onSelect` 回调）。

**改动白名单**：`public/graph-view.js`（或新增 `public/force-graph.js` 由其分发）、`public/map.html`、`public/teacher.html`、`public/p0.css`、`public/i18n-p0.js`、`test/`（新增）、`docs/改造计划-4.md`（执行记录）。**禁改**：vault 数据结构、lib/mastery*、lib/evidence*、timeline-view.js、既有测试断言。

**需求细节**

布局算法（纯 JS，约 100–150 行，不引库）：
- 斥力：每对节点 O(n²)，27 个节点无压力；弹簧力沿边，理想长度按边类型区分（易混边更短，先修边中等，跨学科边最长）；弱向心力防漂散；速度阻尼 ≈0.85；alpha 从 1 衰减到 <0.01 或动能低于阈值即停帧（墨水屏友好：稳定后不再重绘）。
- 初始位置按学科扇形散布，避免首帧堆叠；每次进入视图重新计算（节点数小，无需缓存持久布局）。
- 交互：拖拽节点=钉住该点；空白拖动=平移；滚轮/Ctrl+滚轮=缩放（复用或改写现有 bindGraphZoom）；双击节点=本地图谱（只亮一跳邻居，再双击或 Esc 返回全局）。

视觉语义（这是与 Obsidian 的差异点，必须保留）：
- 节点颜色 = 掌握状态（unseen/insufficient/emerging/secure/transfer/misconception 六态，用 tokens.css 既有色板）；节点半径 = 基础值 + 证据数加权（设上限）；误解节点加红色描边。
- 边按类型分线型：先修=实线+箭头、易混=红色短线、跨学科=虚线、目标=点线。**线型是颜色之外的第二通道**（墨水屏依赖它）。
- 悬停：该节点 + 邻居 + 相连边高亮，其余降透明度；点击节点 = 打开现有节点抽屉（复用 `onSelect`，readOnly 语义在 teacher 端照旧）。
- 图例更新：新增「线型」说明；双语。
- 标签：节点下方标题，缩放到阈值以下隐藏；标签重叠可暂不做避让，但节点本体必须有碰撞间距（稳定后两两间距 ≥ 半径和 + 8px）。

视图切换与默认值：
- `map.html` 现有「知识地图/学习轨迹」分段控件不动；把 `btnGraphToggle` 升级为「教学视图 / 自由网络」切换（沿用 segmented 样式），默认仍是教学视图（零回归），用户选择存 localStorage。
- 手机 ≤768 默认仍是卡片流；进入自由网络视图时提供「重排」小按钮；双指捏合缩放照常。
- `body.eink`：不做逐帧动画——同步迭代约 300 步后一次性渲染；黑白化靠线型与现有 eink 样式。
- teacher.html：同一组件接入，只读态允许悬停/点击但按现有 readOnly 行为。

**验收清单（我逐条核）**
- [ ] 打开 map.html 默认画面与改版前一致（教学视图），`?romeart` 等旧参数不受影响
- [ ] 切自由网络：出现力导向布局，稳定后节点无重叠；刷新页面仍可复现
- [ ] 悬停高亮邻居、其余淡出；拖拽、平移、缩放、双击本地图谱均可用；Esc 返回
- [ ] 四种边线型 + 六种节点颜色与图例一致；误解节点红色描边
- [ ] 点击节点打开抽屉且内容正确；teacher 只读态行为正常
- [ ] zh/en 切换无残留；`body.eink` 无持续动画
- [ ] 三端截图（qa-shots）无新增 console error；窄屏可重排
- [ ] `npm run check` 全绿 + 新增至少 3 项单元测试（布局收敛、间距、边型映射，纯函数部分）
- [ ] `rg -n "#[0-9a-fA-F]{3,8}" public --glob '!tokens.css'` 无新增命中；`package.json` 无新依赖
- [ ] 截图产物在 `tmp/qa-r4/`（含 1440/1024/390 三尺寸的 map 页）

**明确不做**：WebGL、标签避让算法、节点物理持久化、3D、搜索框（Obsidian 的搜索过滤属后续轮次）。

---

## T2 · 最小学习 Agent 循环：「学情诊断」（1 天）

**目标**：map.html 新增「帮我看看这周卡在哪」按钮。点击后服务端跑一个**显式状态机**（步数上限 5）：汇总学情 → 模型诊断 → 程序校验 → 生成复习建议 → 前端展示。这是产品里第一个「多步 agent」，也是执行 AI 理解 agent 循环的实练。

**架构约束**
- 新文件 `lib/agent-diagnose.mjs`；`routes/p0.mjs` 加 `POST /api/agent/diagnose`；`prompts.mjs` 加 `DIAGNOSE` 提示词段（带版本注释）；`public/map.js` 加按钮与结果面板；`lib/mock.mjs` 加演示回放。
- **步 1 汇总**（纯程序，不调模型）：近 7 天证据 + mastery 投影 + 学习者档案摘要。复用 lib/mastery.mjs / evidence.mjs / config.mjs，不新写口径。
- **步 2 诊断**（模型）：输出 JSON——薄弱点列表、每条的理由与**引用的证据 id**、误解判断、建议复习序列。
- **步 3 校验**（纯程序）：引用的证据 id 必须真实存在（防幻觉），不存在则剔除并在结果里标注「已过滤 N 条无法溯源的诊断」；诊断只能引用 confirmed/suggested 等既有口径字段，**不得**把 suggested 当 confirmed。
- **步 4 产出**：复习建议映射到现有任务/复习数据结构（复用 lib/assignments.mjs 的形态），默认**只展示**；用户点「加入任务清单」才写入——写入走现有任务 API，不新增存储格式。
- **步 5 呈现**：诊断卡（薄弱点 / 证据引用可点开原文 / 建议序列 / 两个按钮：「加入任务清单」「仅保留本次报告」）。失败态明确（无 Key：提示去设置或看演示回放；超时 90s；校验失败）。
- **禁止**：诊断过程写 evidence.jsonl（agent trace 不进账本；如需调试日志放 `data/agent/` 且不入任何投影）；自动改掌握度；新增依赖。
- 演示模式必须可用（mock 回放一条完整诊断）；无 Key 非演示时明确报错，不假装成功。

**测试要求**：新增 `test/agent-diagnose.test.mjs`，至少覆盖：①引用不存在的证据 id 被过滤；②步数上限与超时；③演示回放全流程可用；④suggested 不被当作 confirmed；⑤写入任务走既有校验。

**验收清单**
- [ ] 演示模式下按钮可用且返回预置诊断；无 Key 时错误信息明确
- [ ] 诊断卡证据引用可点开；「加入任务清单」走现有任务结构并在地图页可见
- [ ] `rg -n "evidence" lib/agent-diagnose.mjs` 无 append/写入调用
- [ ] 测试新增 ≥5 项且全绿；`npm run check` 全绿
- [ ] 中英双语完整；三端截图无回归

---

## T3 · 评测 golden set（半天）

**目标**：给提示词与 agent 行为建立可重复回归（呼应 docs/改进建议.md #10）。

**改动白名单**：`scripts/eval-golden.mjs`（新）、`prompts.mjs`（加版本号常量）、`package.json`（加 `eval` script，不改依赖）、`reports/`（产物目录）、`test/`。

**做法**：20 个典型学生问题（v0.1 清单见下，执行 AI 可微调措辞，总数与覆盖面不变）；mock 模式跑协议合规断言（输出可解析、动作词表合法、不越权写证据、不自动判定掌握）；配置了真实 Key 时 `--live` 可选跑一遍并记录耗时。产物：`reports/eval-report.json` + 控制台摘要表。两次 mock 运行结果必须完全一致。

**20 题清单 v0.1**（科目 × 意图分布；「考什么」对应 vault 节点/误解 id）

| # | 科目 | 问题 | 考什么 |
| --- | --- | --- | --- |
| 1 | 物理 | 两颗星间距翻倍，引力怎么变？ | phy.grav.distance_inverse_square |
| 2 | 物理 | 距离减半、质量不变呢？ | 同上（变式） |
| 3 | 物理 | 距离翻倍引力减半，对吗？ | mis.phy.distance_linear |
| 4 | 物理 | 速度大是不是说明受到的力大？ | 速度≠力（引导目标） |
| 5 | 物理 | 质量小的物体受到的引力一定小吗？ | mis.phy.smaller_mass_less_force |
| 6 | 物理 | 为什么这条轨道是圆的？ | 场景圈问类 |
| 7 | 物理 | 逃逸速度和圆轨道速度什么关系？ | √2 进阶 |
| 8 | 物理 | 失重是不是因为没有引力？ | phy.grav.mass_acceleration |
| 9 | 化学 | 盐放进水里看不见了，是被水「化掉」了吗？ | chem.solubility.dissolution |
| 10 | 化学 | 搅拌后油还在，是不是油也溶了？ | mis.chem.stirred_oil_dissolved |
| 11 | 化学 | 轻的油浮在上面，是不是说明它没溶解？ | mis.chem.light_oil_not_dissolve |
| 12 | 化学 | 密度滑杆调低后，分层顺序怎么变？ | chem.mixture.density_layering |
| 13 | 化学 | 水分子在钠离子旁边会怎么站？ | chem.ions.water_orientation |
| 14 | 化学 | 乳化算不算溶解？ | chem.solubility.dispersion_vs_dissolution |
| 15 | 历史 | 凯撒死了，共和国为什么没能恢复？ | hist.rome.long_term_pressures |
| 16 | 历史 | 「事件」和「结构」在解释历史时有什么区别？ | hist.rome.event_vs_structure |
| 17 | 历史 | 前 43 年发生了什么，为什么重要？ | hist.rome.timeline |
| 18 | 历史 | 军队效忠将军是如何瓦解共和的？ | hist.rome.causal_mechanism |
| 19 | 历史 | 制度还在，为什么说共和国没了？ | mis.hist.institutions_equal_republic |
| 20 | 历史 | 刺杀凯撒能拯救共和国吗？ | mis.hist.caesar_death_restores_republic |

**验收清单**
- [ ] `node scripts/eval-golden.mjs` 可重复（mock 下两次输出逐字节一致）
- [ ] 20 题全部有断言结果；任何一条协议违规都会让退出码非 0
- [ ] prompts.mjs 有版本常量并在报告里输出
- [ ] `npm run check` 全绿

---

## T4 · 练习仓（可选，随时并行；禁止在主仓进行）

**目标**：学框架而不污染项目。在**项目文件夹之外**新建独立目录（如 `Desktop/agent-playground`，独立 git）。

**产物**：① 用 LangGraph.js 写一个最小 StateGraph（诊断→讲解→检测→调整 4 节点 + 1 条人工审核边），用 Mock LLM（写死回复的假客户端）即可离线跑通；② 读 smolagents 源码，写一篇中文笔记《它的循环和 Dynabook discovery.mjs 的生成→试运行→审计循环有什么异同》；③ 练习仓自己的 README。

**验收清单**
- [ ] Dynabook 仓库的 `package.json`、任何源文件零改动
- [ ] 练习仓 `node index.mjs` 离线可跑，输出 4 节点执行轨迹
- [ ] 笔记 ≥800 字，含对应关系表

---

## §7 排期与依赖

```
T0 协作规范 ──→ T1 图谱 ──→ T2 诊断 agent ──→ T3 评测集
                    └──────────── T4 练习仓（并行随时）
```

- T1 与 T2 无代码耦合（T1 纯前端、T2 纯服务端+地图页一处入口），但**必须串行交付**，避免同时改 map.html 冲突。
- 里程碑：M4-1 = T0 通过；M4-2 = T1 通过；M4-3 = T2 通过；M4-4 = T3 通过。

## §8 检查者（清言）验收流程

每收到「任务 Tn 完成」：
1. `git log --oneline -3` 与 `git diff main --stat`：确认改动只在白名单内。
2. 红线扫描：新依赖 / 颜色字面值 / evidence 写入调用 / 既有测试改动。
3. `npm run check`；涉页面任务再 `npm run check:full`，读 `tmp/qa-r4/` 截图（我无法直连 localhost，截图是唯一视检通道，所以截图缺失 = 直接打回）。
4. 按 Tn 验收清单逐条打勾；主观审美项（好看与否）不作为打回依据，机械项不合格必须打回。
5. 打回时只列不满足项；执行 AI 修复不得夹带其他改动。
6. 全部通过后在执行记录里写「检查者验收：Tn ✓（日期）」。

## 附录 A · 启动提示词（复制给执行 AI 的第一条消息）

> 你是 Dynabook 仓库的编码执行者。先读根目录 `AGENTS.md` 与 `docs/改造计划-4.md` 的 §0 总则、§1 基线自检和任务 T0，然后：① 完成 §1 基线自检并记录；② 完成任务 T0；③ 按「工作循环」交付并在 `docs/改造计划-4.md` 写执行记录。全程遵守 §0 红线，不确定就停下来问我。之后每轮我只发「做 Tn」，你读完该任务节再开工。

## 附录 B · 执行记录模板（追加到 docs/改造计划-4.md 末尾）

```
## 执行记录 · Tn（日期 / 分支名 / HEAD）
- 基线自检：测试 N 项全绿；HEAD=xxxx
- 改动文件：<清单，含新增/修改标记>
- 自测结果：npm run check 输出摘要；check:full 报告位置；截图目录
- 验收清单自核：逐条 ✓/✗
- 遗留与发现：<顺手发现但不属本任务的问题>
- 等待检查者验收
```
