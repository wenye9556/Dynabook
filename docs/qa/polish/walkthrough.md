# 主控走查日志（2026-12-23 · 打磨清单的证据）

> 三双眼睛（设计师 / 老师 / 学生）走查时留下的**数值与截图**。截图都在本目录：`demo/` 演示模式与首启引导，`polish/` 打磨项前后对比，`eink/` 墨水屏，`shell/` 应用壳，`pwa/` 安装与离线。
> 走查方式：无头 Edge + CDP（照 `scripts/qa-shots.mjs` 的写法），对着一个「临时数据目录 + vault 副本 + `--mock` + 演示种子」的服务跑；不碰真实的 `data/`。
> 每张截图采集时都同时收集 console / 异常；下文写「0 报错」的步骤，采集时 console 为空。

## 1. 应用壳（B 流落地后，主控验收）

| 检查 | 结果 | 证据 |
|---|---|---|
| 六个装壳页在 1440 / 1024 / 390 都有导航 | 成立；桌面展开 200px、平板收起 72px、手机底部 tab 56px | `../index/map/teacher/report/help/lab-*.png`（`docs/qa/` 根目录 39 张基线） |
| 书架页 `body` 左让位 | 桌面 `padding-left = 200px` | 走查脚本读 `getComputedStyle` |
| 打开笔记本后壳被移除 | 1440 / 1024 / 390：`#shell` 不存在，`padding-left = 0`、`padding-bottom = 0`，`data-page = immersive-notebook` | `demo/demo-newton-*.png` |
| 互动课进行中不装壳 | `lab.html#gravity`：`#shell` 不存在，`data-page = immersive-lab` | `polish/g-lab-gravity-1440.png` |
| 地图的全屏抽屉盖住底部 tab（手机） | 打开抽屉后取点 (195, 820) 与 (195, 40) 都命中 `#nodeDrawer` | `shell/map-drawer-over-tabs-390.png` |
| 桌面无横向溢出 | `scrollWidth / innerWidth = 1440 / 1440` | — |
| 手机「整理」菜单 | 可开；「最近删除」按钮 228×44；Esc 可关 | `polish/g-shelf-menu-390.png` |
| 手机书架头部收成一行 | `.shelf-actions` 高 44px；tab 栏 56px | `polish/g-shelf-covers-390.png` |
| 导航去重 | 书架头部不再有「学习地图」「使用帮助」；map / teacher / report 顶栏不再有 `.brand` / `.topnav`；help 页不再有回书架入口 | `test/shell.test.mjs`「导航去重」 |
| `check:full` | 39 张截图 0 个页面有 console 错误 | `../report.json` |

B 流的子代理在收尾阶段触到用量上限，没有交回报告；上表由主控接手验收。接手时它留下两项自己的测试是红的，都是**测试的误报**（HTML 注释里提到了 “shell.js”“回到书架”，被正则当成真实引用），产品代码无误；改为匹配前先剥掉注释后 14 项全绿。

## 2. 墨水屏（`?eink=1`）

| 检查 | 结果 | 证据 |
|---|---|---|
| 壳 | 背景纯白 `rgb(255,255,255)`、未选中项纯黑 `rgb(0,0,0)`、无过渡 | `eink/eink-index-1440.png`、`eink-map-390.png` |
| 书架封面与选课线稿 | 白底黑线 | `eink/eink-index-*.png`、`eink-lab-390.png` |
| 教师端、地图手机卡片流 | 纯黑白 | `eink/eink-teacher-1440.png`、`eink-map-390.png` |

## 3. 演示模式（C 流落地 + 打磨 G1）

| 检查 | 结果 | 证据 |
|---|---|---|
| 首启引导三屏（中 / 英） | 全屏、三步、可跳过；手机上主按钮独占一行 | `demo/onboard-1..3-1440.png`、`onboard-en-1-1440.png`、`../index.html-onboard-1-{1440,1024,390}.png` |
| 引力类问题的开场对得上问题 | 「月亮为什么绕着地球转？」→ 开场是地球、轨道、月亮与两支箭头，标题「月亮为什么不会掉到地球上？」 | `demo/demo-opening-1440.png` |
| 标注贴着图形 | 「速度」在切线箭头尖左侧，「引力」在指向地心的箭头旁 | 同上 |
| 首屏完整 | 桌面 1440×900：第一页「图 + 问题」、第二页「牛顿大炮 + 图例 + 解释」都在首屏内 | `demo/demo-ghost-1440.png`、`demo-newton-1440.png` |
| 建议墨迹 | 「如果引力突然消失」的灰色虚线沿切线方向，与箭头共线 | `demo/demo-ghost-1440.png` |
| 侧栏不再复读 | 第一回合「演示回放不读纸上的内容，接着放上一步」，之后「回放继续下一步」 | 走查脚本读 `#seeView` |
| 月亮类笔记本出现「牛顿大炮」入口 | `#openCannon` 可见 | 走查脚本 |
| 合上笔记本的 toast | 三行说明，392×114，两行长度相近（`text-wrap: balance`） | `polish/g-notebook-closed-toast-1440.png` |
| 漫游在演示态有回应 | 「问笔记本」→ 状态「演示回放 · 已回应」，回应写在纸上；圈问 → 回一笔灵感 | `polish/g-roam-ask-1440.png`、`g-roam-ask2-1440.png`、`g-roam-lasso-1440.png`、`g-roam-390.png` |
| 自由实验室的模型名 | 空闲与生成后都显示「演示回放」（原先生成后显示 “Mock”） | `polish/g-studio-demo-1440.png` |
| Agent 生成页的落款 | 「演示回放 · 探索手记」（原先写死 DeepSeek） | 走查脚本读 `#stamp` |

## 4. 打磨项的前后

| 项 | 之前 | 之后 | 证据 |
|---|---|---|---|
| 进入演示后的书架 | 三张「暂无预览」 | 三张封面：线稿 + 科目 + 「引导课 · N 页」；空占位 0 张 | `polish/g-shelf-covers-1440.png`、`g-shelf-covers-390.png` |
| 互动课选择页 | 三张 130px 小卡片 + 一页空白 | 线稿 + 问题 + 「你会：…」+ 离线标记 + 一行怎么用 | `polish/g-lab-picker-{1440,1024,390}.png` |
| 课程页的返回 | 永远回书架 | 从选课页进来回选课页（「‹ 互动课」），直达回书架（「‹ Dynabook」） | 走查脚本读 `#home` 的 `href` 与文字 |
| 打开已删除的笔记本 | 未捕获异常 + 白屏一闪 | 「这本笔记本已经不在了，可能被删除了。回书架」，1.8 秒后自动回去；无未捕获异常 | `polish/g-missing-notebook-guide.png`、`g-missing-notebook-discovery.png` |
| 服务没启动时打开书架 | 文字没套上、没有提示、未捕获的 `Failed to fetch` | 文字齐全 + 一行提示「连不上 Dynabook 服务……」 | `pwa/server-down-index-1440.png` |

## 5. PWA（D 流落地，主控复跑它的端到端脚本）

| 检查 | 结果 | 证据 |
|---|---|---|
| 注册与接管 | `sw.js` activated 并接管页面；预缓存 35 条，无 `/api/`、`/videos/` | `pwa/e2e-report.json` |
| 清旧缓存 | 预埋的 `dynabook-v0` 在 activate 后被删 | 同上 |
| 断网 / 停服后 | `/`、`/map.html`、`/help.html` 仍可打开（传输量 0，全部来自缓存） | `pwa/offline-index-1440.png`、`offline-map-1440.png`、`server-down-index-1440.png` |
| 可安装性 | Edge 的 `getInstallabilityErrors` 返回空 | `pwa/e2e-report.json` |
| 安装入口三形态 | 电脑按钮 113×44、✕ 44×44；平板收起态短字「安装」；手机细带 390×28（在「演示回放」细带之下） | `pwa/install-desktop-1440.png`、`install-tablet-1024.png`、`install-mobile-390.png` |
| 「以后再说」 | 记入 `dyna.installDismissed`，之后不再出现；help 页那一枚仍在 | `test/pwa.test.mjs` |

说明：`docs/qa/` 根目录的 39 张基线截图里看不到安装入口——巡检脚本预置了「以后再说」，让截图稳定；Service Worker 照常注册与接管，仍被巡检。

## 6. 没做到的（如实）

- 真实触屏、实体墨水屏、手机主屏幕图标、安装后的独立窗口：都只能真机目检，本轮没有设备。
- 真实模型的回复质量（有没有废话式表扬、是否照着证据说话）需要 Key 与额度，本轮没有抽查；只审了课程内容与演示回放。
- 自动化断网要用 CDP 对页面**和 Service Worker** 两个目标一并设置，否则 SW 自己的 `fetch` 照样通（D 流实测）。
