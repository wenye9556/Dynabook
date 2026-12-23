// 历史课矢量图聚合入口：把 S 系列（正文分镜）与 D/H 系列（事件卡/长期压力图）并为一张表。
// 各分表由 scripts/art-src/*.mjs 生成，渲染统一走 public/rome/art-render.js。
import {ART_S} from "./art-s.mjs";
import {ART_DH} from "./art-dh.mjs";

// 图 id → {meta:{title,viewBox,colors}, strokes:[[d,w,color],...], labels:[{text,x,y,size,anchor,color}]}
export const ART = {...ART_S, ...ART_DH};

export function getArt(id) {
  return Object.prototype.hasOwnProperty.call(ART, id) ? ART[id] : null;
}

export function artIds() {
  return Object.keys(ART);
}
