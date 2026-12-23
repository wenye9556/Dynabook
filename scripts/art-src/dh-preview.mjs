// scripts/art-src/dh-preview.mjs
// 目检辅助（不产生提交物）：把指定 id 用 public/rome/art-render.js 渲染成静态 SVG，
// 写入 tmp/dh-<id>.html 并用本机 Edge 无头截图到 tmp/dh-<id>.png（仅本地自查用）。
// 用法：node scripts/art-src/dh-preview.mjs D01 D02 ...
import {writeFileSync, mkdirSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {resolve, dirname} from "node:path";
import {artSVG} from "../../public/rome/art-render.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const tmp = resolve(root, "tmp");
mkdirSync(tmp, {recursive: true});
for(const id of process.argv.slice(2)){
  const svg = artSVG(id, {animate: false});
  if(!svg){ console.log("missing art:", id); continue; }
  const html = `<!doctype html><meta charset=utf-8><style>body{margin:0;background:#fbfaf6}svg{width:1000px;height:620px;display:block}</style>` + svg;
  const f = resolve(tmp, `dh-${id}.html`), png = resolve(tmp, `dh-${id}.png`);
  writeFileSync(f, html);
  execFileSync(EDGE, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--window-size=1000,620", `--screenshot=${png}`, pathToFileURL(f).href], {stdio: "ignore"});
  console.log("shot:", png);
}
