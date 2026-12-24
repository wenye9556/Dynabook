// HS 语言同步：书架 / 笔记本页与地图等页面用同一套语言优先级（网址 ?lang > 本设备选过的语言 > 服务端配置），
// 在任何页面切过语言，回到书架 / 笔记本都跟着走（红线 6：切换语言不得残留）。只增不改。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readPreferredLang, rememberLang } from "../public/i18n.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const fakeStorage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, dump: () => Object.fromEntries(m) };
};

test("语言优先级：网址 ?lang > 本设备选过的语言 > 没有（调用方退回服务端配置）", () => {
  assert.equal(readPreferredLang("?lang=en", fakeStorage({ "dyna.lang": "zh" })), "en", "网址优先");
  assert.equal(readPreferredLang("?dev=1&lang=zh", fakeStorage({ "dyna.lang": "en" })), "zh", "location.search 不含锚点");
  assert.equal(readPreferredLang("?lang=en&dev=1", fakeStorage({ "dyna.lang": "zh" })), "en", "lang 不在末尾也认");
  assert.equal(readPreferredLang("", fakeStorage({ "dyna.lang": "en" })), "en", "其次本设备选过的");
  assert.equal(readPreferredLang("?dev=1", fakeStorage({ "dyna.lang": "zh" })), "zh");
  assert.equal(readPreferredLang("", fakeStorage()), null, "都没选过 → null");
  assert.equal(readPreferredLang("?lang=fr", fakeStorage({ "dyna.lang": "ja" })), null, "不认识的值忽略");
  assert.equal(readPreferredLang("", null), null, "没有本地存储不抛错");
  assert.equal(readPreferredLang(undefined, { getItem() { throw new Error("denied"); } }), null, "本地存储被禁用不抛错");
});

test("记住本设备选的语言：写入本地存储；网址带 ?lang 时摘掉它，其余参数与锚点保留", () => {
  const storage = fakeStorage();
  const replaced = [];
  const history = { replaceState: (_s, _t, u) => replaced.push(u) };
  assert.equal(rememberLang("en", { storage, history, url: "http://127.0.0.1:5178/index.html?dev=1&lang=zh#shelf" }), "en");
  assert.deepEqual(storage.dump(), { "dyna.lang": "en" });
  assert.deepEqual(replaced, ["/index.html?dev=1#shelf"], "摘掉 lang，保留 dev 与锚点");
  assert.equal(rememberLang("zh", { storage, history, url: "http://127.0.0.1:5178/index.html" }), "zh");
  assert.equal(replaced.length, 1, "网址没带 lang 就不动网址");
  assert.equal(storage.dump()["dyna.lang"], "zh");
  assert.equal(rememberLang("en", {}), "en", "没有本地存储、没有 history 也不抛错");
});

test("书架 / 笔记本页接上了这套优先级：读语言时先看本设备，两处切换都会记住", () => {
  assert.ok(APP.includes("setLang(readPreferredLang(location.search, localStorage) || cfg.lang)"), "loadShelf：网址 > 本设备 > 服务端配置");
  assert.ok(!APP.includes("setLang(cfg.lang);"), "不再只认服务端配置");
  assert.match(APP, /\$\("#btnLang"\)\.onclick = async \(\) => \{\s*const next = getLang\(\) === "en" \? "zh" : "en";\s*rememberLang\(next\);/, "语言按钮：先记住再存服务端");
  assert.ok(APP.includes('rememberLang($("#langSel").value);'), "设置里的语言下拉同样记住");
  assert.match(APP, /rememberLang\(\$\("#langSel"\)\.value\);[^\n]*\r?\n\s*const saved = await api\("\/api\/config", \{ method: "POST", body: \{\s*lang: \$\("#langSel"\)\.value/, "照旧把语言存给服务端");
});
