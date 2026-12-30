// 读回上纸（M0）：把学生原话裁成一行，贴在初笔框标题行右侧，用 AI 墨色（黑）画；学生自己的红字从下一行开始，互不覆盖。
export const READ_BACK_BOX = { x: 560, y: 701, size: 28, maxWidth: 580, studentTextTop: 754 };

export function readBackLine(quote, lang = "zh") {
  const s = String(quote ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const max = lang === "zh" ? 18 : 32;
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

export function readBackLabel(quote, lang = "zh") {
  const line = readBackLine(quote, lang);
  if (!line) return "";
  return (lang === "zh" ? "我读到：" : "I read: ") + line;
}
