// 打开一本已经不在的笔记本（被删除、链接过期）或连不上本地服务时，给一句看得懂的提示。
// guide.html 与 discovery.html 共用（两个页面都靠 ?id= 打开笔记本）。
// 原先的做法是 location.replace("/") 再 throw：页面白屏一闪、控制台留一片红，学生不知道发生了什么。
// 返回 true = 服务在、只是这本笔记本没了（调用方可以稍后自动回书架）；false = 连不上服务（停在提示页，给出链接）。
import { readPreferredLang } from "./i18n.js";

// 提示用哪种语言：与全站同一套优先级——网址 ?lang > 本设备选过的语言；两处都没有时才退回浏览器语言。纯函数，便于测试。
export function goneLang({ search, storage, browser } = {}) {
  const picked = readPreferredLang(search, storage);
  if (picked) return picked;
  return /^en/i.test(browser || "") ? "en" : "zh";
}

export function showGoneNote(nb) {
  let storage = null, browser = "";
  try { storage = localStorage; } catch {}
  try { browser = navigator?.language || ""; } catch {}
  const en = goneLang({ search: location.search, storage, browser }) === "en";
  document.documentElement.lang = en ? "en" : "zh-CN";
  document.title = nb ? (en ? "Notebook not found · Dynabook" : "笔记本不在了 · Dynabook") : (en ? "Can’t reach Dynabook" : "连不上 Dynabook");
  // guide.html 的内容都在 <main> 里；discovery.html 没有 main，就把 header 以外的内容都收起来
  const main = document.querySelector("main");
  if (main) main.replaceChildren();
  else for (const el of document.body.children) if (el.tagName !== "HEADER" && !/^(SCRIPT|STYLE)$/.test(el.tagName)) el.style.display = "none";
  const note = document.createElement("p");
  note.className = "gone-note";
  note.setAttribute("role", "alert");
  note.textContent = nb
    ? (en ? "This notebook is no longer here. It may have been deleted." : "这本笔记本已经不在了，可能被删除了。")
    : (en ? "Cannot reach Dynabook. Double-click 启动Dynabook.bat on the computer first, then reopen this page." : "连不上 Dynabook。请先在电脑上双击「启动Dynabook.bat」，再重新打开这一页。");
  const back = document.createElement("a");
  back.href = "/";
  back.textContent = en ? "Back to the shelf" : "回书架";
  note.append(" ", back);
  (main || document.body).append(note);
  return Boolean(nb);
}
