// 路由 · static：静态文件与 /videos/*（Range 支持、路径越界 403 在 lib/http.mjs 的 serveStatic）。
import { serveStatic } from "../lib/http.mjs";

export function handleStatic(req, res, pathname) {
  return serveStatic(req, res, pathname);
}
