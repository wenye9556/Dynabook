// 第六轮 T2 · 报告指纹（借鉴 Game-Anything 的 buildDigest，见 docs/改造计划-6.md）：
// 让 reports/*.json 自己说明「这份报告是哪份代码跑出来的」——旧报告冒充当次结论的坑就此可查。
// 三项 { commit, dirty, node } 在同一棵工作树里稳定：不读系统时钟、不含随机值，
// 因此不破坏 eval-golden（mock）与 review-curve-compare「两次运行逐字节一致」的确定性约定；
// 需要时间戳的报告（如彩排）按原有口径自己另带 at 字段。
// dirty 只看代码与测试路径：报告、文档自己的改动不算「代码脏」，否则重生成报告会把自己的指纹污染成 dirty。
// git 不可用（源码包分发等）时 commit 记 "unknown"、dirty 记 null，不报错、不阻塞报告生成。
// 读取约定：报告的 commit 与当前 HEAD 的代码路径无差异且 dirty 为 false → 代表当前代码；
// 否则只当历史参考（核对命令：git diff --stat <报告.commit>..HEAD -- lib routes public scripts server.mjs prompts.mjs）。
import { spawnSync } from "node:child_process";

// 指纹意义上的「代码」：产品源码、提示词、测试、知识库与依赖清单。
export const CODE_PATHS = ["lib", "routes", "public", "scripts", "test", "vault", "server.mjs", "prompts.mjs", "studio.mjs", "tutor.mjs", "discovery.mjs", "package.json", "package-lock.json"];

export function reportFingerprint(cwd = process.cwd()) {
  const git = (args) => {
    try { return spawnSync("git", args, { cwd, encoding: "utf8", timeout: 5000 }); }
    catch { return { status: 1, stdout: "" }; }
  };
  const rev = git(["rev-parse", "--short", "HEAD"]);
  const st = git(["status", "--porcelain", "--", ...CODE_PATHS]);
  return {
    commit: rev.status === 0 && rev.stdout.trim() ? rev.stdout.trim() : "unknown",
    dirty: st.status === 0 ? st.stdout.trim().length > 0 : null,
    node: process.version,
  };
}
