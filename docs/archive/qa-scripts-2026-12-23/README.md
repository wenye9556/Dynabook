# 走查与验收脚本（2026-12-23 归档，不再维护）

第二轮收尾时，主控与各子代理用这些一次性脚本生成了 `docs/qa/polish/` 里的证据。它们**不属于构建或测试套件**，留档只是为了说明证据是怎么来的，以及在需要时重跑。都要在仓库根目录执行，并且只对着「临时数据目录 + vault 副本」的服务跑（`launch.mjs` 起的就是这种服务），不碰真实的 `data/`。

| 脚本 | 用途 | 用法 |
|---|---|---|
| `launch.mjs` | 在临时目录起一个后台服务并打印 url（`--mock` 锁死演示态，`--enter` 顺带进入运行时演示态） | `node docs/archive/qa-scripts-2026-12-23/launch.mjs <名字> --mock --enter` |
| `flows.mjs` | 演示模式子代理的 33 步走查（首启引导 → 进入演示 → 新建笔记本 → 合上 → 退出） | `node docs/archive/qa-scripts-2026-12-23/flows.mjs <url> tmp/qa-c [步骤前缀]` |
| `walk.mjs` / `walk2.mjs` / `walk3.mjs` | 主控的三轮走查（壳、沉浸态、墨水屏、地图抽屉；选课页、缺笔记本、studio；书架封面、漫游、英文） | `node docs/archive/qa-scripts-2026-12-23/walk.mjs <url> tmp/qa-g [步骤前缀]` |
| `dbg-roam.mjs` | 定点调试漫游回放（逐秒打印状态与网络请求） | `node docs/archive/qa-scripts-2026-12-23/dbg-roam.mjs <url>` |
| `e2e.mjs` | PWA 端到端：注册 / 预缓存 / 清旧缓存 / 可安装性 / 断网 / 停服（会停掉 `--server-pid` 的服务） | `node docs/archive/qa-scripts-2026-12-23/e2e.mjs --base <url> --server-pid <pid> --out tmp/qa-d` |
| `make-icon.mjs` | 用无头 Edge 把 `public/icon.svg` 渲成 180×180 的 `public/apple-touch-icon.png`（改图标后重跑一次） | `node docs/archive/qa-scripts-2026-12-23/make-icon.mjs` |

`walk*-steps.mjs` 是 `walk*.mjs` 的步骤片段（拼接时用），单独运行没有意义。

日常巡检请用 `npm run check:full`，手工验收步骤见根目录 `测试指南.md` 第 13–16 节。
