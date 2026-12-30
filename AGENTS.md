# AGENTS.md · Dynabook 协作契约

> 写给在这个仓库里干活的 AI（以及人）。浓缩引用，不复制 README；冲突时以 [docs/产品规格.md](docs/产品规格.md) 为准。
> 第四轮改造的任务书在 [docs/改造计划-4.md](docs/改造计划-4.md)；本轮全部红线见下方第 4 节（与任务书 §0 逐条一致）。
> **当前轮次（2026-12-30 起）：第七轮 · 可交互手写笔记本 M0–M3，任务书在 [docs/改造计划-7.md](docs/改造计划-7.md)**——任务分支前缀 `r7/`，执行记录追加到该文档末尾；第 4 节的 11 条红线照常适用。历史轮次：第六轮（体检整改，[docs/改造计划-6.md](docs/改造计划-6.md)，分支前缀 `r6/`）、第五轮（黑客松冲刺，[docs/改造计划-5.md](docs/改造计划-5.md)，分支前缀 `hs/`）、第四轮及更早（下文的「第四轮任务书」与 `r4/` 分支名是历史写法）。

## 1. 一句话身份与性格

**Dynabook 是一台「会思考、会画画」的本地学习笔记本**：学生在纸上手写，AI 同桌在同一张 1200×1600 的纸上边讲边画；学习行为沉淀为可审计的证据链（账本 → 掌握度 → 地图），学生、教师、家长围绕同一份知识地图协作。

四条性格：

1. **纸笔手写交互**：AI 输出是 JSON Lines 绘画指令，由手绘引擎逐笔画出；手绘感（楷体、抖动、排线）不许被"现代化"掉。
2. **证据驱动、不给人打分**：没有积分、没有打卡、没有空洞表扬；自评不能单独达标，建议证据必须确认才计分。
3. **本地优先、零依赖零构建**：单进程 Node + 原生 ES Module + 多页面 HTML；不引入框架 / 构建工具 / 图表库 / 手势库 / workbox。
4. **界面只讲学习的事，技术词汇不进界面**（红线 11）：学习者可见的界面不出现代码、协议 / 字段名、路径、HTTP 状态码、原始报错、模型与厂商名、调试入口。

## 2. 目录地图

| 路径 | 职责 |
|---|---|
| `public/` | 前端全部：9 个多页面 HTML（index / lab / guide / studio / discovery / map / teacher / report / help）+ 原生 ES Module + CSS（颜色字面值只在 `tokens.css`）；应用壳 `shell.js` / `shell.css`、手写 Service Worker `sw.js`、图标。无构建步骤，源码即发布物 |
| `routes/` | 服务端路由模块（M3-1 拆出）：`data.mjs`（配置 / 演示端点 / 档案 / 备份）、`notebooks.mjs`（笔记本增删改查、保存版本号与回收站）、`p0.mjs`（地图 / 证据 / 复习 / 任务包 / 报告 / 笔记 / 提案 / 学情诊断 / 老师确认误解已纠正 / 课堂自评）、`ai.mjs`（七个模型调用点 + 反思）、`static.mjs` |
| `lib/` | 服务端模块：P0 后端（`vault` / `guide-map` / `mastery` / `evidence` / `guide-sync` / `notes` / `assignments` / `report` / `service` / `config` / `backup` / `mastery-history` / `demo-seed` / `trash` 回收站）+ 服务端公共模块（`http.mjs` HTTP 工具、`store.mjs` 存储与配置、`ai-client.mjs` 模型客户端与手写识别、`mock.mjs` 演示回放、`lan.mjs` 局域网口令门、`agent-diagnose.mjs` 学情诊断状态机、`review-curve.mjs` 复习间隔旁路对比） |
| `prompts.mjs` | 笔记本老师的系统提示词、反思、上下文模板、错误文案、插画师、漫游、互动课提示词。**提示词正文与输出协议冻结**：不得改写既有提示词；只允许两类改动——① 在文件末尾追加新的常量并带版本注释（如 T3 的诊断提示词、T4 的版本号）；② `ERR` 报错文案表的措辞（它会原样进状态栏 / toast，所以用学习者语言，红线 11），改它要同步依赖原文的测试断言并在执行记录里说明 |
| `vault/` | Obsidian 兼容知识库：27 个节点（17 concept / 4 method / 6 misconception）+ `_meta/guide-map.json` + `_staging/proposals.json`；永不删除 |
| `data/` | 运行时数据（gitignore）：`config.json`（Key 只存这里）、`profile.json`、`notebooks/`、`trash/`（回收站，删掉的笔记本保留 30 天，不进备份）、`learners/local/evidence.jsonl`（只追加）；永不删除 |
| `test/` | `node --test` 测试（62 个文件，以 `ls test/` 为准；用例数以 `npm run check` 的输出为准，只增不减）+ `scripts/lint-vault.mjs`；真起服务的测试一律临时数据目录 + vault 副本 + 随机端口 |
| `scripts/` | `lint-vault.mjs`、`seed-demo.mjs`、`qa-shots.mjs`（无头 Edge + CDP 截图巡检，默认 15 页）、`check-full.mjs`、`eval-golden.mjs`（20 题评测）、`demo-rehearse.mjs`（演示机制彩排）、`review-curve-compare.mjs`（复习间隔只读对比）、`ink-svg.mjs`、`art-src/`（历史课插图生成源） |
| `docs/` | 产品规格（宪法）、架构、验证矩阵、路线图、各轮改造计划（`改造计划-5.md` 为当前任务书，`改造计划-4.md` 及更早各轮保留作历史；每份末尾是执行记录与验收）、检查者交接文档（`验收交接.md`）、内容审计、打磨清单、清理清单、改进建议、功能导览（小白版）、`qa/`（39 张截图基线 + `report.json` + `polish/` 走查证据） |

## 3. 常用命令

```bash
npm start                 # node server.mjs，http://localhost:5179（本机模式；默认端口 2026-12-27 第六轮 T6 起由 5178 改为 5179，与基础版快照分开）
npm run check             # 发版前唯一入口：node --test（全量，只增不减）+ vault lint（0 错 0 警，有警告也退出非 0）
npm run check:full        # check + 自建临时服务（mock）跑 15 页 × 3 尺寸 = 45 张截图与 console 巡检，产物 tmp/qa-check；截图没拍全或张数不符即失败；-- --out <目录> 换输出位置，指向 docs/ 须再加 --allow-docs
npm run lint:vault        # 只跑 vault 与 guide-map 校验（有警告也退出非 0）
npm run demo:seed         # 幂等种演示数据（临时目录用 DYNA_DATA_DIR / DYNA_VAULT_DIR 隔离）
node scripts/qa-shots.mjs --base http://127.0.0.1:<端口> --out tmp/qa-shots   # 对已启动服务截图：--base 与 --out 必填（没有默认值），--out 在 docs/ 之下须加 --allow-docs（可选 --sizes "1440x900,1024x1366,390x844"）
npm run eval              # 20 题黄金集：mock 下查回放是否合规、两次是否逐字节一致；-- --live 用真 Key 问 20 次引导课追问，只记几次拿到回复（不评对错），没 Key 退出非 0
node scripts/demo-rehearse.mjs   # 演示机制彩排（临时目录 + mock，不带 Key）；--check <地址,地址> 演示前自检，--scenario lang 换语言走查
```

- 截图巡检默认不碰真实 `data/` 与 `vault/`；第四轮要求把截图存到 `tmp/qa-r4/` 供检查者查看（`npm run check:full -- --out tmp/qa-r4`）。
- 调试接口：页面地址加 `?dev=1` 后，控制台可用 `dyna.write / dyna.sketch / dyna.go / dyna.goLasso / dyna.accept / dyna.dismiss / dyna.newPage / dyna.log / dyna.elements / dyna.replay`（见 [测试指南.md](测试指南.md) §11）。**调试入口不得出现在正常界面**。
- 演示模式：`node server.mjs --mock`（命令行锁死）或首启引导一键进入（运行时演示态 `data/demo.json`）；演示里的 AI 是预置回放，界面处处写明。

## 4. 红线（第四轮 §0，逐条复制，违反任何一条 = 打回）

1. **零依赖**：不引入任何新 npm 包、CDN 脚本、构建步骤。`package.json` 的 `dependencies` 不得新增；唯一例外是任务 T5 的练习仓（在项目文件夹之外，独立 git 仓库）。
2. **颜色字面值只允许出现在 `public/tokens.css`**。其余样式一律 `var(--…)`。交付前 `rg -n "#[0-9a-fA-F]{3,8}" public --glob '!tokens.css'` 不允许新增命中。**写明的例外（2026-12-27 第六轮 T3 实测修订，合计 12 行 15 处：14 处相对基础版为新增、1 处持平，均早于本条存在）**：① 全部 9 个页面 `<head>` 里的 `<meta name="theme-color" content="#ece8de">`（浏览器壳色在样式表加载前就要用，且属性值无法写 `var()`；基础版原本一个都没有）；② `sw.js` 离线兜底页 2 行内联样式的 5 个色值（离线兜底必须自包含，拿不到 tokens.css）；③ `index.html` 内联 SVG 的 `stroke` 属性 1 处（SVG 属性而非样式表，与基础版持平）。这三类之外仍不允许新增命中（基础版遗留的画布课颜色、`app.js` 里冻结的截图语义色 SNAP、生成的矢量手绘数据 `public/rome/art*.mjs` 是存量，按「不允许新增」口径执行）；例外若要扩大，按红线 10 先停下来问。
3. **证据账本只追加**：`data/learners/local/evidence.jsonl` 的写入语义不得改变；掌握度规则不得放松——自评/教师确认不能单独达到「基本掌握」；误解需 2 次间隔纠正或老师确认；`suggested` 必须确认才计分。
4. **不得自动判定掌握**：任何 AI 生成物（诊断、讲解、出题）都不直接修改掌握度状态；「在提示下做对」不算独立掌握。
5. **本地优先**：不做账号、不做云同步；API Key 只存 `data/config.json`；备份导出不含 Key。
6. **双语**：map/teacher 相关新增文案走 `public/i18n-p0.js`，中英都给；切换语言不得出现残留。
7. **三端 + 墨水屏不回归**：电脑 ≥1280 / 平板 769–1279 / 手机 ≤768；`body.eink` 下无持续动画、颜色不作为唯一信息载体。
8. **每任务交付门槛**：`npm run check` 全绿（测试 + vault lint）；改动涉及页面的，另跑 `npm run check:full`（15 页 × 3 尺寸 = 45 截图 0 console error；2026-12-23 起补入 `teacher.html?demo=1` 与 `discovery.html`），并把截图产物存到 `tmp/qa-r4/` 供检查者查看。测试数量只增不减；**禁止修改既有测试断言来让测试通过**，需要改行为时新增测试并在执行记录里说明理由。
9. **范围纪律**：一个任务一个分支一次提交（分支名 `r4/t1-audit` 等）；禁止顺手重构、禁止改任务白名单之外的文件；发现相邻问题记进执行记录的「遗留」节，不顺手修。
10. **不确定就停**：需求含糊、发现与 README 矛盾、需要动红线时，停下来提问，不要猜。
11. **界面纯净性（代码是代码，项目是项目）**：学习者可见的界面（含全部对话框、横幅、toast、错误提示、title/aria 文案）**不得出现任何与学习无关的技术内容**——代码片段、协议/字段名（JSON、evidence、sourceType、localStorage 等）、文件名与路径、HTTP 状态码、原始报错与堆栈、模型与厂商名（DeepSeek/MiniMax/Claude）、调试入口、TODO/占位文本。错误文案用学习者语言 + 下一步指引，技术细节进 console 与执行记录。允许保留的例外（且必须用学习者语言表述）：设置页的服务商/Key/接口配置（属配置必需）、帮助页的设备安装与配对说明（属操作文档）、「演示回放」「待核实」「教学示意」类产品语义标注。新增任何用户可见文案必须中英双语，并在执行记录附**新增/改写文案清单**（位置 + 文案 + 语气说明）交检查者逐条核。

## 5. 改前必读

- 任何改动先读 [docs/产品规格.md](docs/产品规格.md)（第 3 节三支柱、第 5 节非目标、第 6 节六维质量总纲、第 9 节术语表）；与规格冲突先改规格再动代码。
- 动掌握度规则（`lib/mastery.mjs`、`lib/evidence.mjs`）之前，先读 [docs/架构.md](docs/架构.md) 第 5 节的现行口径：误解的两次纠正至少间隔 20 小时且在不同本地日期，老师确认一次即解除；「可迁移」要计分证据落在至少 2 个日期或有至少 2 种非自述来源；复习写「不知道」或自评「还不稳」不算完成任务。逐项证据见 [docs/验证矩阵.md](docs/验证矩阵.md) D20–D23。第 4 节红线 3 写的是下限，不随口径细化而放松。
- 对应功能的候选与做法查 [docs/改进建议.md](docs/改进建议.md)（P0/P1/P2 编号与放行条件），现状地图查 [docs/架构.md](docs/架构.md)，逐项验收状态查 [docs/验证矩阵.md](docs/验证矩阵.md)，里程碑与放行条件查 [docs/路线图.md](docs/路线图.md)。
- 涉及面向学生的事实性陈述：必须过 [docs/内容审计.md](docs/内容审计.md) 第 6 节「六把尺」（先有来源再有结论、物理可复算、化学有教材、历史分清三类、回归锁跟着修复走），并跑 `node --test test/content-physics-chem.test.mjs test/content-history.test.mjs`。
- 历史课插图改文字：改 `scripts/art-src/<id>.mjs` 再运行它重新生成，不手改 `public/rome/art-*.mjs`。
- 第五轮任务书（当前）：[docs/改造计划-5.md](docs/改造计划-5.md)（门 G0–G2、HS-0–HS-10、§7 执行与验收纪律、§8 执行记录模板）。第四轮任务书（历史）：[docs/改造计划-4.md](docs/改造计划-4.md)（§0 总则与红线、§1 基线自检、T0–T5、§8 验收流程、附录 A/B）。

## 6. 交付纪律

- **分支与提交**：一个任务一个分支、一次提交，分支名 `r4/t0-agents`、`r4/t1-audit`、`r4/t2-graph`、`r4/t3-diagnose`、`r4/t4-eval` 等（第五轮为 `hs/…`）；提交前确认改动只在任务白名单内。
- **执行记录**：每个任务完成后按当前任务书的记录模板（第六轮：[docs/改造计划-6.md](docs/改造计划-6.md) §4；第五轮：[docs/改造计划-5.md](docs/改造计划-5.md) §8；第四轮及以前：[docs/改造计划-4.md](docs/改造计划-4.md) 附录 B）把结果追加到该文档末尾的「执行记录」（基线自检、改动文件、自测结果、验收清单自核、新增/改写文案清单、遗留与发现、等待检查者验收）。
- **自检门槛**：`npm run check` 全绿；涉页面任务另跑 `npm run check:full -- --out tmp/qa-r4`；红线 11 词表扫描在设置页与帮助页之外零新增命中；新增/改写文案中英双语齐全。
- **停止与打回**：每完成一个任务停下，等检查者按 §8 验收；打回时只列不满足项，修复不得夹带其他改动；通过后由检查者在执行记录写「检查者验收：Tn ✓（日期）」。
- **不确定就停**：需求含糊、与 README 矛盾、需要动红线或扩大白名单时，先提问，不猜。
- **两条经验（2026-12-23，原检查者抽查时提出）**：① `npm run check` 失败必须让命令链中止——不要把检查和提交用 `;` 串在一起（要 `检查 → 通过才提交`）；② `tmp/` 下的草稿不要用 `*.test.mjs`、`test-*.mjs`、`*-test.mjs` 这类名字，也不要放进名为 `test` 的目录——`node --test` 扫描整个仓库，`.gitignore` 对它不起作用。
