// 第五轮打磨 · 备份导入的原子性与恢复后的档案（审计 server-09 / tooling-06 / server-06 的服务端半）。
// 进程内用例直接调 lib/backup.mjs；起服务的用例一律临时数据目录 + vault 副本 + 随机端口 + --mock
// （写法同 test/p0-backup.test.mjs），不碰真实 data/、vault/ 与 5178。
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { exportBackup, importBackup, BACKUP_SCHEMA } from "../lib/backup.mjs";
import { appendEvidence, readLedger, readProjected } from "../lib/evidence.mjs";
import { listNotes } from "../lib/notes.mjs";
import { listAssignments } from "../lib/assignments.mjs";
import { assignmentsFile, evidenceFile, masteryHistoryFile, notebooksDir, notesFile, profileFile } from "../lib/config.mjs";
import { recordMasterySnapshot, listMasteryHistory } from "../lib/mastery-history.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const T = "2026-12-20T08:00:00.000Z";
// 每个用例建的临时目录都登记在 made 里，用例结束时删干净（t.after(cleanupMade)），不在系统临时目录里留东西
const made = [];
const tmp = (p = "dynabook-polish-backup-") => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); made.push(d); return d; };
const cleanupMade = () => { for (const d of made.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function ev(overrides = {}) {
  return {
    kind: "evidence",   // 学习包里的证据来自账本，都带 kind
    conceptId: "phy.grav.distance_inverse_square",
    sourceType: "guide_step",
    sourceRef: {},
    outcome: "correct",
    independence: "independent",
    strength: 1,
    confidence: 0.9,
    quote: "飞得更远",
    status: "confirmed",
    verification: "auto",
    createdAt: T,
    dedupeKey: "polish|backup|1",
    ...overrides,
  };
}
function nb(id, overrides = {}) {
  return { id, title: `本子 ${id}`, purpose: "测试", plan: null, pages: [{ items: [] }], log: [], createdAt: T, updatedAt: T, ...overrides };
}
const note = (id) => ({ id, title: `笔记 ${id}`, subject: "physics", content: "内容", links: [], createdAt: T, updatedAt: T });
// cleanAssignment 现行规则：id 与 nodeId 都是不含点的 id（应用自己存下的任务其实没有 nodeId 字段——那是另一条遗留，不在本文件范围）
const assignment = (id) => ({ id, nodeId: "phy_grav_distance", title: "任务", createdAt: T });
const snapshot = (date, explored = 3) => ({
  generatedAt: `${date}T08:00:00.000Z`, vaultVersion: "v1",
  summary: { concepts: { explored, total: 17, mastered: 1 } },
  states: { phy_grav_distance: { state: "emerging", score: 0.6, confidence: 0.4, evidenceCount: 1, pendingCount: 0 } },
});
function writeNb(dataDir, book) {
  fs.mkdirSync(notebooksDir(dataDir), { recursive: true });
  fs.writeFileSync(path.join(notebooksDir(dataDir), `${book.id}.json`), JSON.stringify(book), "utf8");
}

// 把数据目录整棵树拍成「相对路径 → 内容」（目录记成 null），用来断言被拒绝的导入没有留下任何文件
function snapshotDir(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const name of fs.readdirSync(d).sort()) {
      const abs = path.join(d, name), r = rel ? `${rel}/${name}` : name;
      if (fs.statSync(abs).isDirectory()) { out[r] = null; walk(abs, r); }
      else out[r] = fs.readFileSync(abs);
    }
  };
  if (fs.existsSync(dir)) walk(dir, "");
  return out;
}

// 「这台电脑」原有的数据：一本笔记本、一条证据、一个任务、一份档案、一天的快照
function seedLocal(dataDir) {
  writeNb(dataDir, nb("nb-old", { updatedAt: "2026-12-18T08:00:00.000Z" }));
  appendEvidence([ev({ id: "ev-local", dedupeKey: "local|1" })], { dataDir });
  fs.mkdirSync(path.dirname(notesFile(dataDir)), { recursive: true });
  fs.writeFileSync(assignmentsFile(dataDir), JSON.stringify({ version: 1, assignments: [assignment("a-old")] }), "utf8");
  fs.writeFileSync(profileFile(dataDir), JSON.stringify({ text: "本机档案", history: [], updatedAt: "2026-12-19T08:00:00.000Z" }), "utf8");
  recordMasterySnapshot({ dataDir, now: new Date("2026-12-19T08:00:00.000Z"), mastery: snapshot("2026-12-19"), vaultVersion: "v1" });
}

// 每个包里，排在出问题那一节之前的节都是合法的——按旧实现它们会先落盘，然后才回 400
const BAD_PACKAGES = [
  ["第二本笔记本 id 不合法", { notebooks: [nb("nb-new"), nb("../evil")] }, "笔记本 id 不合法"],
  ["笔记内容不合法", { notebooks: [nb("nb-new")], evidence: [ev({ id: "ev-p1", dedupeKey: "pkg|1" })], notes: [{ ...note("n-new"), content: 123 }] }, "笔记内容不合法"],
  ["任务 nodeId 不合法", { notebooks: [nb("nb-new")], assignments: [{ id: "a-new" }] }, "任务 nodeId 不合法"],
  ["决策类型不合法（证据节内部：证据先追加、决策后才查）", { evidence: [ev({ id: "ev-p1", dedupeKey: "pkg|1" }), { kind: "decision", id: "dec-1", decision: "bogus", evidenceId: "ev-p1" }] }, "决策类型不合法"],
  ["决策人类型不合法（同上）", { evidence: [ev({ id: "ev-p1", dedupeKey: "pkg|1" }), { kind: "decision", id: "dec-1", decision: "confirm", by: "robot", evidenceId: "ev-p1" }] }, "决策人类型不合法"],
  ["档案内容不合法", { notebooks: [nb("nb-new")], evidence: [ev({ id: "ev-p1", dedupeKey: "pkg|1" })], notes: [note("n-new")], profile: { text: 123 } }, "档案内容不合法"],
  ["掌握度快照日期不合法", { notebooks: [nb("nb-new")], evidence: [ev({ id: "ev-p1", dedupeKey: "pkg|1" })], masteryHistory: { "12-20": {} } }, "掌握度快照的日期格式不合法"],
];
const rejected = (message) => (e) => { assert.equal(e.status, 400); assert.equal(e.message, message); return true; };

test("备份导入：后面的条目不合法时回 400 且不留半截结果（数据目录逐字节不变）", async (t) => {
  t.after(cleanupMade);
  // 进程内：七种「前面合法、后面不合法」的包，每一种都对照导入前的整棵目录
  for (const [name, pkg, message] of BAD_PACKAGES) {
    await t.test(`进程内 · ${name}`, () => {
      const dataDir = tmp();
      seedLocal(dataDir);
      const before = snapshotDir(dataDir);
      assert.throws(() => importBackup(pkg, { dataDir }), rejected(message), "回 400 与原来那句人话");
      assert.deepEqual(snapshotDir(dataDir), before, "被拒绝的导入不留下任何文件");
    });
  }
  await t.test("进程内 · 空数据目录：连 notebooks/ 都不该被建出来", () => {
    const empty = tmp();
    assert.throws(() => importBackup(BAD_PACKAGES[0][1], { dataDir: empty }), rejected(BAD_PACKAGES[0][2]));
    assert.deepEqual(snapshotDir(empty), {}, "被拒绝的导入不建目录");
  });

  // 经接口：界面看到的是 400 和同一句人话，磁盘上同样什么都没变
  const dataDir = tmp("dynabook-polish-backup-api-"), vaultDir = copyVault();
  seedLocal(dataDir);
  const port = await freePort();
  const child = await startServer(port, dataDir, vaultDir);
  try {
    const base = `http://127.0.0.1:${port}`;
    for (const [name, pkg, message] of BAD_PACKAGES) {
      await t.test(`接口 · ${name}`, async () => {
        // 每个情形都从同一份初始数据出发，前面情形留下的东西不会替它「顶包」：服务每次请求都现读文件，两个请求之间把目录还原是安全的
        fs.rmSync(dataDir, { recursive: true, force: true });
        seedLocal(dataDir);
        const before = snapshotDir(dataDir);
        const r = await req(base, "POST", "/api/data/import", pkg);
        assert.equal(r.status, 400, `接口回 400，实际 ${JSON.stringify(r.data)}`);
        assert.deepEqual(r.data, { error: message }, "接口回原来那句人话");
        assert.deepEqual(snapshotDir(dataDir), before, "接口导入被拒绝后磁盘逐字节不变");
      });
    }
  } finally {
    await stopServer(child);
  }
});

test("备份导入：合法学习包的合并规则与统计口径不变，重导幂等", (t) => {
  t.after(cleanupMade);
  const dataDir = tmp();
  // 本机已有：两本笔记本、一条证据、一条笔记、一个任务、一份档案、一天的快照
  writeNb(dataDir, nb("nb-old", { updatedAt: "2026-12-18T08:00:00.000Z" }));
  writeNb(dataDir, nb("nb-same", { updatedAt: "2026-12-19T08:00:00.000Z" }));
  appendEvidence([ev({ id: "ev-local", dedupeKey: "local|1" })], { dataDir });
  fs.mkdirSync(path.dirname(notesFile(dataDir)), { recursive: true });
  fs.writeFileSync(notesFile(dataDir), JSON.stringify({ version: 1, notes: [note("n-old")] }), "utf8");
  fs.writeFileSync(assignmentsFile(dataDir), JSON.stringify({ version: 1, assignments: [assignment("a-old")] }), "utf8");
  fs.writeFileSync(profileFile(dataDir), JSON.stringify({ text: "本机档案", history: [], updatedAt: "2026-12-19T08:00:00.000Z" }), "utf8");
  recordMasterySnapshot({ dataDir, now: new Date("2026-12-19T08:00:00.000Z"), mastery: snapshot("2026-12-19"), vaultVersion: "v1" });
  const ledgerBefore = fs.readFileSync(evidenceFile(dataDir));
  const localSnapshot = readJson(masteryHistoryFile(dataDir))["2026-12-19"];

  const pkg = {
    notebooks: [
      nb("nb-old", { updatedAt: "2026-12-20T08:00:00.000Z", title: "更新过的" }),   // 比本地新 → 覆盖
      nb("nb-same", { updatedAt: "2026-12-19T08:00:00.000Z", title: "同一时刻" }),  // 不比本地新 → 跳过
      nb("nb-new"),                                                                // 本地没有 → 导入
    ],
    evidence: [
      ev({ id: "ev-p1", dedupeKey: "pkg|1", status: "suggested" }),
      ev({ id: "ev-dup-key", dedupeKey: "local|1" }),                             // dedupeKey 与本地重复 → 跳过
      ev({ id: "ev-local", dedupeKey: "pkg|another" }),                            // id 与本地重复 → 跳过
      ev({ id: "ev-p3", dedupeKey: "pkg|3" }),
      { kind: "decision", id: "dec-1", decision: "confirm", by: "teacher", evidenceId: "ev-p1", at: T },  // 待确认的建议 → 追加
      { kind: "decision", id: "dec-1", decision: "confirm", evidenceId: "ev-p1" },  // 同一条决策再来一次 → 跳过
      { kind: "decision", id: "dec-2", decision: "reject", evidenceId: "ev-p3" },   // 目标不是待确认的建议 → 跳过
    ],
    notes: [note("n-old"), note("n-new"), note("n-new")],                         // 按 id 去重，包内重复也算
    assignments: [assignment("a-old"), assignment("a-new")],
    profile: { text: "包里的档案", updatedAt: "2026-12-21T08:00:00.000Z", age: "初二", preference: "多图", history: [{ at: T, notebook: "旧本", changes: ["学过一点"] }] },
    masteryHistory: {
      "2026-12-19": snapshot("2026-12-19", 99),   // 本地已有这一天 → 以本地为准
      "2026-12-18": snapshot("2026-12-18"),       // 本地缺 → 补上
    },
  };
  const stats = importBackup(pkg, { dataDir });
  assert.deepEqual(stats, {
    notebooks: { imported: 2, skipped: 1 },
    evidence: { appended: 3, skipped: 4 },
    notes: { imported: 1, skipped: 2 },
    assignments: { imported: 1, skipped: 1 },
    masteryHistory: { imported: 1, skipped: 1 },
    profile: { imported: true },
  });

  assert.equal(readJson(path.join(notebooksDir(dataDir), "nb-old.json")).title, "更新过的");
  assert.equal(readJson(path.join(notebooksDir(dataDir), "nb-same.json")).title, "本子 nb-same");
  assert.ok(fs.existsSync(path.join(notebooksDir(dataDir), "nb-new.json")));
  // 账本只追加：原有的字节原样在前，新事件接在后面；决策落在它处理的那条证据之后
  assert.deepEqual(readLedger({ dataDir }).map((e) => e.id), ["ev-local", "ev-p1", "ev-p3", "dec-1"]);
  assert.ok(fs.readFileSync(evidenceFile(dataDir)).subarray(0, ledgerBefore.length).equals(ledgerBefore), "账本原有内容一字不动");
  const item = readProjected({ dataDir }).items.find((e) => e.id === "ev-p1");
  assert.equal(item.status, "confirmed");
  assert.equal(item.decidedBy, "teacher");
  assert.equal(item.decidedAt, T);
  assert.deepEqual(listNotes({ dataDir }).map((n) => n.id), ["n-old", "n-new"]);
  assert.deepEqual(listAssignments({ dataDir }).map((a) => a.id), ["a-old", "a-new"]);
  const prof = readJson(profileFile(dataDir));
  assert.equal(prof.text, "包里的档案");
  assert.equal(prof.age, "初二");
  assert.equal(prof.preference, "多图");
  const hist = readJson(masteryHistoryFile(dataDir));
  assert.deepEqual(Object.keys(hist).sort(), ["2026-12-18", "2026-12-19"]);
  assert.deepEqual(hist["2026-12-19"], localSnapshot, "同一天以本地为准");
  assert.deepEqual(listMasteryHistory({ dataDir }).map((h) => h.date), ["2026-12-18", "2026-12-19"]);

  // 档案只在导入的更新时覆盖
  assert.equal(importBackup({ profile: { text: "更早的档案", updatedAt: "2026-12-01T08:00:00.000Z" } }, { dataDir }).profile.imported, false);
  assert.equal(readJson(profileFile(dataDir)).text, "包里的档案");

  // 同一个包再导一次：全部跳过，一个文件都不写
  const before = snapshotDir(dataDir);
  const again = importBackup(pkg, { dataDir });
  assert.deepEqual(again, {
    notebooks: { imported: 0, skipped: 3 },
    evidence: { appended: 0, skipped: 7 },
    notes: { imported: 0, skipped: 3 },
    assignments: { imported: 0, skipped: 2 },
    masteryHistory: { imported: 0, skipped: 2 },
    profile: { imported: false },
  });
  assert.deepEqual(snapshotDir(dataDir), before, "重导幂等：数据目录逐字节不变");
});

test("备份往返：档案历史的笔记本名与改动经真实接口导出、导入后完整保留", async (t) => {
  t.after(cleanupMade);
  // A：新建一本笔记本并合上——演示回放写出的历史条目与真实路径同构（{at, notebook, changes}）
  const dataA = tmp("dynabook-polish-backup-a-"), vaultA = copyVault();
  const dataB = tmp("dynabook-polish-backup-b-"), vaultB = copyVault();
  let profileA, pkgA;
  const portA = await freePort();
  const a = await startServer(portA, dataA, vaultA);
  try {
    const base = `http://127.0.0.1:${portA}`;
    const created = await req(base, "POST", "/api/notebooks", { purpose: "万有引力为什么会让人掉下来", title: "引力本", motivation: "好奇", depth: "理解", lang: "zh" });
    assert.equal(created.status, 200);
    const closed = await req(base, "POST", `/api/notebooks/${created.data.id}/reflect`);
    assert.equal(closed.status, 200);
    assert.equal(closed.data.ok, true);
    profileA = (await req(base, "GET", "/api/profile")).data;
    const last = profileA.history.at(-1);
    assert.equal(last.notebook, "引力本");
    assert.deepEqual(last.changes, closed.data.changes, "应用写出的历史条目带笔记本名与改动");
    const exp = await req(base, "GET", "/api/data/export");
    assert.equal(exp.status, 200);
    pkgA = exp.data;
    assert.equal(pkgA.schema, BACKUP_SCHEMA);
    assert.deepEqual(pkgA.profile.history, profileA.history, "导出原样带出历史条目");
  } finally {
    await stopServer(a);
  }

  // B：空数据目录（相当于换了电脑），经接口把 A 的学习包导进去
  const portB = await freePort();
  const b = await startServer(portB, dataB, vaultB);
  try {
    const base = `http://127.0.0.1:${portB}`;
    const imp = await req(base, "POST", "/api/data/import", pkgA);
    assert.equal(imp.status, 200, JSON.stringify(imp.data));
    assert.equal(imp.data.ok, true);
    assert.equal(imp.data.profile.imported, true);
    assert.equal(imp.data.notebooks.imported, 1);
    const profileB = (await req(base, "GET", "/api/profile")).data;
    assert.equal(profileB.text, profileA.text, "档案正文回来了");
    assert.equal(profileB.history.length, profileA.history.length, "历史条数不变");
    profileB.history.forEach((h, i) => {
      assert.equal(h.at, profileA.history[i].at);
      assert.equal(h.notebook, profileA.history[i].notebook, `第 ${i + 1} 条：笔记本名保留`);
      assert.deepEqual(h.changes, profileA.history[i].changes, `第 ${i + 1} 条：改动说明保留`);
    });
    // 从 B 再导出一次，历史还是这些
    const expB = await req(base, "GET", "/api/data/export");
    assert.equal(expB.status, 200);
    assert.equal(expB.data.profile.history.length, profileA.history.length);
    expB.data.profile.history.forEach((h, i) => assert.deepEqual([h.at, h.notebook, h.changes], [profileA.history[i].at, profileA.history[i].notebook, profileA.history[i].changes]));
  } finally {
    await stopServer(b);
  }
});

test("备份导入：旧备份的档案历史缺 notebook / changes 时照样能导入，补成安全的空值", (t) => {
  t.after(cleanupMade);
  // 应用最早写出的形状 {at, summary}；没有 checksum，也没有掌握度快照
  const dst = tmp();
  const legacy = {
    notebooks: [nb("nb-legacy")],
    evidence: [ev({ id: "ev-legacy", dedupeKey: "legacy|1" })],
    notes: [note("n-legacy")],
    assignments: [assignment("a-legacy")],
    profile: { text: "旧档案", updatedAt: "2026-12-20T08:00:00.000Z", history: [{ at: T, summary: "开始" }, { at: "2026-12-21T08:00:00.000Z" }] },
  };
  const stats = importBackup(legacy, { dataDir: dst });
  assert.equal(stats.profile.imported, true);
  assert.equal(stats.notebooks.imported, 1);
  assert.equal(stats.evidence.appended, 1);
  assert.equal(stats.notes.imported, 1);
  assert.deepEqual(readJson(profileFile(dst)).history, [
    { at: T, summary: "开始", notebook: "", changes: [] },
    { at: "2026-12-21T08:00:00.000Z", summary: "", notebook: "", changes: [] },
  ], "缺的两个字段补成空值，原有的 summary 保留");

  // 带 checksum 的旧形状备份（从只有 {at, summary} 的档案导出）也能导
  const src = tmp();
  fs.writeFileSync(profileFile(src), JSON.stringify({ text: "旧档案", history: [{ at: T, summary: "开始" }], updatedAt: T }), "utf8");
  const pkg = exportBackup({ dataDir: src, now: new Date("2026-12-22T10:00:00.000Z") });
  assert.equal(typeof pkg.checksum, "string");
  const dst2 = tmp();
  assert.doesNotThrow(() => importBackup(pkg, { dataDir: dst2 }));
  assert.deepEqual(readJson(profileFile(dst2)).history, [{ at: T, summary: "开始", notebook: "", changes: [] }]);

  // 新旧混排：新形状原样保留；超长截断、类型不对的收敛成空值；不安全的条目整条丢弃（原有规则）；只留最近 50 条
  const dst3 = tmp();
  // 52 条早先的在前、4 条特殊的在后：只留最近 50 条（早先的本 0–5 被裁掉），其中不安全的那条再整条丢弃 → 49 条
  const history = [
    ...Array.from({ length: 52 }, (_, i) => ({ at: `2026-01-${String((i % 28) + 1).padStart(2, "0")}T08:00:00.000Z`, notebook: `早先的本 ${i}`, changes: [] })),
    { at: T, notebook: "引力本", changes: ["合上《引力本》：学习路径走到 1/2。", "演示模式：没有真实作答，知识状态不作更新。"] },
    { at: "2026-12-21T08:00:00.000Z", notebook: "x".repeat(300), changes: ["ok", 42, "y".repeat(3000)] },
    { at: "2026-12-22T08:00:00.000Z", notebook: 7, changes: "不是数组" },
    { at: "2026-12-23T08:00:00.000Z", notebook: "<script>", changes: [] },
  ];
  importBackup({ profile: { text: "混合", updatedAt: "2026-12-24T08:00:00.000Z", history } }, { dataDir: dst3 });
  const kept = readJson(profileFile(dst3)).history;
  assert.equal(kept.length, 49);
  assert.equal(kept[0].notebook, "早先的本 6", "只留最近 50 条");
  assert.ok(kept.every((h) => typeof h.notebook === "string" && Array.isArray(h.changes)), "每条都有这两个字段，界面不会读到 undefined");
  assert.deepEqual(kept.find((h) => h.notebook === "引力本"), { at: T, summary: "", notebook: "引力本", changes: ["合上《引力本》：学习路径走到 1/2。", "演示模式：没有真实作答，知识状态不作更新。"] }, "新形状原样保留");
  const long = kept.find((h) => h.notebook.startsWith("x"));
  assert.equal(long.notebook, "x".repeat(200), "笔记本名限 200 字");
  assert.deepEqual(long.changes, ["ok", "y".repeat(2000)], "改动每条限 2000 字，不是字符串的丢掉");
  assert.deepEqual(kept.at(-1), { at: "2026-12-22T08:00:00.000Z", summary: "", notebook: "", changes: [] }, "类型不对的收敛成空值");
  assert.equal(kept.some((h) => h.notebook === "<script>"), false, "不安全的条目整条丢弃");
});

test("演示回放：恢复备份后的档案（历史条目缺 notebook / changes）合上笔记本回 200 而不是 500", async (t) => {
  t.after(cleanupMade);
  // 旧版本导入后落盘的形状：历史条目只剩 at 与 summary
  const dataDir = tmp("dynabook-polish-backup-reflect-"), vaultDir = copyVault();
  writeNb(dataDir, nb("nb-restored", { title: "恢复回来的本子", purpose: "看看恢复后还能不能合上", depth: "理解" }));
  fs.writeFileSync(profileFile(dataDir), JSON.stringify({ text: "## 基本背景\n恢复回来的档案", history: [{ at: T, summary: "" }], updatedAt: T }), "utf8");
  const port = await freePort();
  const child = await startServer(port, dataDir, vaultDir);
  try {
    const base = `http://127.0.0.1:${port}`;
    const r = await req(base, "POST", "/api/notebooks/nb-restored/reflect");
    assert.equal(r.status, 200, `合上笔记本应成功，实际 ${JSON.stringify(r.data)}`);
    assert.equal(r.data.ok, true);
    assert.ok(Array.isArray(r.data.changes) && r.data.changes.length >= 2);
    assert.equal(r.data.profile.history.length, 2, "缺字段的旧条目保留，新条目接在后面");
    assert.deepEqual(r.data.profile.history[0], { at: T, summary: "" }, "缺字段就当空，不去改写旧条目");
    assert.equal(r.data.profile.history[1].notebook, "恢复回来的本子");
    assert.deepEqual(r.data.profile.history[1].changes, r.data.changes);
    assert.ok(r.data.profile.text.includes("## 演示记录"));
    assert.deepEqual((await req(base, "GET", "/api/profile")).data, r.data.profile, "档案已落盘");
    // 再合一次照样成功
    const again = await req(base, "POST", "/api/notebooks/nb-restored/reflect");
    assert.equal(again.status, 200);
    assert.equal(again.data.profile.history.length, 3);
  } finally {
    await stopServer(child);
  }
});

// ---------- 起一个隔离的 --mock 实例（写法同 test/hs-profile.test.mjs） ----------
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
// vault 用临时副本：只读复制 concepts 与 _meta；_staging 不复制，真实待审核提案不该影响测试
function copyVault() {
  const d = tmp("dynabook-polish-backup-vault-");
  for (const dir of ["concepts", "_meta"]) fs.cpSync(path.join(ROOT, "vault", dir), path.join(d, dir), { recursive: true });
  return d;
}
function startServer(port, dataDir, vaultDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.mjs", "--mock"], {
      cwd: ROOT,
      // 清掉环境里的 Key：演示态的判断必须只看 data/config.json 与环境变量，测试里两者都为空
      env: { ...process.env, PORT: String(port), MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_API_KEY: "", DYNA_LAN: "", DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("server start timeout: " + out)); }, 10000);
    const onData = (d) => { out += d.toString(); if (out.includes("已启动")) { clearTimeout(timer); resolve(child); } };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => { if (!out.includes("已启动")) { clearTimeout(timer); reject(new Error(`server exited ${code}: ${out}`)); } });
  });
}
async function stopServer(child) {
  if (!child) return;
  child.kill();
  await wait(250);
  try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
}
async function req(base, method, urlPath, body) {
  const res = await fetch(base + urlPath, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
