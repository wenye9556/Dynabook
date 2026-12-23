// scripts/art-src/dh-d05.mjs
// D05 · 后三头同盟（Second Triumvirate — 43 BCE；同年西塞罗遇害）
// 运行：node scripts/art-src/dh-d05.mjs  （合并写入 public/rome/art-dh.mjs 的 D05）
//
// 构图对照 public/rome/D05.png：
//   标题 "Second Triumvirate — 43 BCE" → 三角构图的三个胸像：上方居中屋大维（青年、短卷发短须、白袍红披布），
//   左下马克·安东尼（卷发卷须、红缨头盔、红披风罩肩），右下雷必达（老者、卷发卷须、托加与披布）；
//   屋大维两侧各一支箭头分别指向安东尼与雷必达，安东尼与雷必达之间是一支双向箭头；三个名字标在各自胸像下方。
// 配色：墨色 + 红（三人的披布/披风、安东尼头盔上的红缨）。
import {INK, RED, makeFrame, frontHead, sideHead, bustOutline, galea, arrow, arrowHead, emit, newPen} from "./dh-kit.mjs";

const pen = newPen("Second Triumvirate — 43 BCE · Octavian, Mark Antony and Lepidus");
const T = {anchor: "middle"};

// ── 标题 ─────────────────────────────────────────────────────────────────────
pen.label("Second Triumvirate — 43 BCE", 500, 48, 38, T);

// ── 上方居中：屋大维（青年，短卷发、短须，白袍 + 斜跨胸前的红披布）──────────────────
{
  const f = makeFrame(pen, 500, 152, 1, 1.04);
  bustOutline(f, {h: 134, spread: 86, w: 3.8});
  f.curve([[-18, 58], [-6, 76], [8, 74], [18, 58]], {w: 2.2});                 // 领口
  f.curve([[-74, 70], [-46, 98], [-14, 114], [10, 126], [26, 136]], {w: 3.2, color: RED});   // 红披布上缘
  f.curve([[-68, 92], [-40, 116], [-12, 130], [4, 138]], {w: 2.4, color: RED});              // 红披布下缘
  f.curve([[-24, 96], [-20, 118], [-14, 134]], {w: 1.8, color: RED});                        // 披布褶
  f.curve([[74, 80], [56, 104], [38, 124]], {w: 2.4});                         // 对侧披风边（止于红披布）
  f.curve([[56, 68], [62, 92], [56, 112]], {w: 1.8});                          // 肩头衣褶
  f.curve([[30, 84], [22, 108], [26, 128]], {w: 1.8});                         // 胸前衣褶
  frontHead(f, {hair: "curly", beard: "short", w: 3.4, hw: .94, lean: true});
}
pen.label("Octavian", 500, 334, 28, T);

// ── 左下：马克·安东尼（卷发卷须，红缨头盔，红披风罩肩，胸甲条纹）────────────────────
{
  const cx = 286, cy = 322, s = .98, f = makeFrame(pen, cx, cy, 1, s);
  bustOutline(f, {h: 138, spread: 88, w: 3.8});
  f.curve([[-70, 72], [-38, 100], [-6, 120], [14, 138]], {w: 3.2, color: RED});    // 红披风上缘
  f.curve([[-78, 94], [-48, 120], [-20, 138]], {w: 2.4, color: RED});              // 红披风下缘
  f.curve([[-44, 100], [-38, 122], [-30, 140]], {w: 1.8, color: RED});             // 披风褶
  f.curve([[-14, 76], [-4, 92], [10, 90], [18, 74]], {w: 2.2});                    // 领口
  f.dot(-62, 84, 6);                                                               // 肩扣
  // 胸甲横条（露在披风右侧）
  f.curve([[26, 100], [50, 94], [72, 92]], {w: 2}); f.curve([[20, 118], [46, 112], [76, 110]], {w: 2});
  f.curve([[16, 134], [40, 130], [74, 128]], {w: 2});
  // 头：卷发卷须 + 头盔 + 红缨扇
  sideHead(f, {hair: "curly", beard: "full", mood: "stern", w: 3.4, mini: true});
  galea(f, {crest: false, w: 3.6});
  f.curve([[-16, -44], [-14, -64], [0, -82], [16, -78], [27, -62], [29, -44]], {closed: true, w: 3.4, color: RED}); // 红缨（盔顶扇）
  f.line(-4, -48, -2, -72, 2.2, {color: RED}); f.line(10, -48, 12, -70, 2.2, {color: RED});
}
pen.label("Mark Antony", 286, 498, 28, T);

// ── 右下：雷必达（老者，卷发卷须，托加 + 披布）────────────────────────────────────
{
  const f = makeFrame(pen, 720, 322, 1, .98);
  bustOutline(f, {h: 142, spread: 88, w: 3.8});
  f.curve([[-76, 74], [-44, 104], [-10, 126], [10, 142]], {w: 3.2, color: RED});   // 披布上缘
  f.curve([[-84, 96], [-54, 124], [-26, 142]], {w: 2.4, color: RED});              // 披布下缘
  f.curve([[-48, 102], [-42, 124], [-34, 142]], {w: 1.8, color: RED});             // 披布褶
  f.curve([[30, 86], [24, 110], [28, 132]], {w: 1.8});                             // 胸前衣褶
  f.curve([[76, 80], [58, 106], [40, 126]], {w: 2.4});                             // 对侧披风边
  f.curve([[-16, 78], [-6, 94], [8, 92], [16, 76]], {w: 2.2});                     // 领口
  f.dot(-70, 86, 6);                                                               // 肩扣
  frontHead(f, {hair: "curly", beard: "full", age: true, w: 3.4, lean: true});
}
pen.label("Lepidus", 720, 498, 28, T);

// ── 同盟的连线：屋大维 → 安东尼、屋大维 → 雷必达、安东尼 ↔ 雷必达 ────────────────────
arrow(pen, 432, 268, 356, 392, {w: 3.4, head: 17, spread: 24});
arrow(pen, 568, 268, 644, 392, {w: 3.4, head: 17, spread: 24});
{
  const y = 446, x0 = 392, x1 = 604;
  pen.line(x0, y, x1, y, 3.4);
  arrowHead(pen, x1, y, x0, y, {w: 3.4, head: 17, spread: 24});
  arrowHead(pen, x0, y, x1, y, {w: 3.4, head: 17, spread: 24});
}

// ── 产出 ─────────────────────────────────────────────────────────────────────
await emit("D05", pen.result());
