# 三端验收截图矩阵（docs/qa）

由 `npm run check:full -- --out docs/qa --allow-docs` 生成（2026-12-27 第六轮 T5 刷新到 15 页 45 张；2026-12-30 M5 加入 `activity.html` 刷新到 16 页 48 张）：自建「临时数据目录 + vault 副本 + `--mock`」服务（随机端口），先 `POST /api/demo/seed` 种一份演示数据，再由 `scripts/qa-shots.mjs`（本机 Edge 无头 + CDP，零依赖）打开 16 个页面 × 3 尺寸（2026-12-23 起的清单补入了 `teacher.html?demo=1` 与 `discovery.html`）。全程不读写仓库的 `data/` 与 `vault/`。

- 生成命令：`npm run check:full -- --out docs/qa --allow-docs`（会先跑一遍 `npm run check`；`--out` 指向 `docs/` 之下必须带 `--allow-docs`）。只要截图：先起一个临时实例（按 [测试指南.md](../../测试指南.md) §16.2，可加 `--mock`），再 `node scripts/qa-shots.mjs --base http://127.0.0.1:<端口> --out docs/qa --allow-docs`——`--base` 与 `--out` 没有默认值，不要指向正在使用的实例。
- 结果清单：`report.json`，每页的 console 错误 / 异常——本次 48 张，0 个页面有错。
- 文件名：`<页面>-<宽度>.png`。`1440` 电脑（1440×900）；`1024` 平板竖屏（1024×1366）；`390` 手机竖屏（390×844）。
- 数据是 `--mock` 服务加演示种子，所以每张图都处于演示态：书架有 `--mock` 横幅，装壳页的导航上有「演示回放」徽标（手机是 tab 栏上方的细带），书架上是三本学完的引导课（封面「物理 / 化学 / 历史 · 引导课 · 5 页」）。
- 截图脚本预置了「安装 → 以后再说」，根目录的图里看不到安装入口；Service Worker 照常注册与接管，仍被巡检。

下表的 ✓ 表示该尺寸的截图存在且 0 console 错误。

| # | 页面 | 文件名前缀 | 1440 电脑 | 1024 平板竖屏 | 390 手机 |
|---|---|---|---|---|---|
| 1 | 书架 `index.html`（导航壳 + 演示横幅 + 三本引导课封面） | `index.html-` | ✓ | ✓ | ✓ |
| 2 | 首启引导第一屏 `index.html?onboard=1` | `index.html-onboard-1-` | ✓ | ✓ | ✓ |
| 3 | 学习地图 `map.html`（知识地图 / 学习轨迹切换） | `map.html-` | ✓ | ✓（单学科列 + 缩放按钮） | ✓（卡片流） |
| 4 | 教师 / 家长端 `teacher.html` | `teacher.html-` | ✓ | ✓ | ✓（摘要视图） |
| 5 | 可打印报告 `report.html` | `report.html-` | ✓ | ✓ | ✓ |
| 6 | 使用帮助 `help.html`（视频 `preload="none"`） | `help.html-` | ✓ | ✓ | ✓ |
| 7 | 自由实验室 `studio.html` | `studio.html-` | ✓ | ✓ | ✓（操作条置底、说明折叠） |
| 8 | 互动课选课页 `lab.html`（三门课卡片） | `lab.html-` | ✓ | ✓ | ✓ |
| 9 | 牛顿大炮 `lab.html#gravity` | `lab.html-gravity-` | ✓ | ✓ | ✓ |
| 10 | 盐、油与水 `lab.html#chemistry` | `lab.html-chemistry-` | ✓ | ✓ | ✓（手机粒子减半） |
| 11 | 凯撒之后的罗马 `lab.html#history` | `lab.html-history-` | ✓ | ✓（画布上 / 控件下 + 收起控件） | ✓（一次性横屏提示） |
| 12 | 历史引导课 `guide.html?id=seed-history` | `guide.html-id-seed-history-` | ✓ | ✓ | ✓（单栏） |
| 13 | 物理引导课 `guide.html?id=seed-gravity` | `guide.html-id-seed-gravity-` | ✓ | ✓ | ✓（单栏） |
| 14 | 教师端载入演示 `teacher.html?demo=1` | `teacher.html-demo-1-` | ✓ | ✓ | ✓（摘要视图） |
| 15 | 自由探索 `discovery.html`（演示种子本） | `discovery.html-id-seed-discovery-` | ✓ | ✓ | ✓ |
| 16 | 互动卡 `activity.html`（Module 3 DIS 渲染页：T1 预测门控，`--mock` 下回内置库） | `activity.html-` | ✓ | ✓ | ✓ |

## polish/：主控走查证据

`polish/` 不是巡检脚本的产物。它是 2026-12-23 主控走查（设计师 / 老师 / 学生三双眼睛）时，用无头 Edge + CDP 对着「临时数据目录 + vault 副本 + `--mock` + 演示种子」的服务采的：42 张截图 + 1 份端到端报告，每张截图采集时同时收集 console / 异常。数值与结论在 [polish/walkthrough.md](polish/walkthrough.md)，发现与取舍在 [打磨清单.md](../打磨清单.md)。

| 子目录 | 内容 | 对应 |
|---|---|---|
| `demo/` | 首启引导三屏（中 / 英）、引力类问题的开场、建议墨迹、牛顿大炮页（三宽度） | 演示模式；打磨清单 G1 |
| `polish/` | 书架封面、互动课选课页与课程页、漫游回放、合上笔记本的 toast、打开已删除笔记本的提示、手机「整理」菜单、自由实验室的模型名 | 打磨项的前后对比；G2–G6、G9 |
| `eink/` | `?eink=1` 下的书架、选课页、地图、教师端 | 墨水屏；G8 |
| `shell/` | 地图抽屉盖住手机 tab、教师端（平板 / 手机 / 家长视图）、报告页（手机） | 应用壳 |
| `pwa/` | 安装入口三形态、帮助页的安装按钮、离线与停服后的书架与地图、`e2e-report.json` | PWA |

## 旧图已清理（2026-12-23）

第一轮的 12 张 `guide.html-id=<uuid>-*.png`（4 组 × 3 宽度）已按用户确认的清理清单 D13 删除（见 [清理清单.md](../清理清单.md) §5）；根目录现在就是上表 16 页 × 3 尺寸 = **48 张**基线（2026-12-30 起），没有其他散图。删除后 `npm run check:full -- --out docs/qa` 重跑 0 console 错误、退出码 0。

## 静态截图覆盖不到的

交互态仍需手工验证：平板侧栏抽屉、双指缩放、回收站对话框、时间线事件抽屉、教师端 LAN 横幅、报告打印预览、`?romeart=0` 回退、`?eink=1`；第二轮加上应用壳（折叠记忆、沉浸态只有返回）、「整理」菜单、首启引导与进入 / 退出演示、安装到桌面与离线。步骤见根目录 [测试指南.md](../../测试指南.md) 第 13–16 节。各任务执行时已用 CDP 交互脚本或无头浏览器逐项实测：第一轮见 `docs/archive/改造计划-第一轮.md` 执行记录，第二轮见 [polish/walkthrough.md](polish/walkthrough.md)。

- 旧位图 `public/rome/*.png|jpg` 暂保留作 `?romeart=0` 回退，通过验收后可按计划 T2.4 删除。
