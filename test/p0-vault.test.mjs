import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import {
  DEFAULT_VAULT_DIR, loadVault, validateVault, parseCard, extractWikilinks,
  getNodeDetail, computeVaultVersion,
} from "../lib/vault.mjs";
import { loadGuideMap, validateGuideMap } from "../lib/guide-map.mjs";
import { guides } from "../public/guide-data.js";

function tmpVault() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "dynabook-vault-"));
}

function card(overrides = {}, body = "") {
  const fm = {
    id: "test.node.one",
    type: "concept",
    title: "测试节点一",
    subject: "physics",
    stage: "高中",
    summary: "摘要",
    aliases: [],
    prerequisites: [],
    confusable_with: [],
    cross_links: [],
    sources: ["测试来源"],
    rubric: [{ level: "explain", criterion: "能解释" }],
    ...overrides,
  };
  return `---\n${YAML.stringify(fm).trimEnd()}\n---\n\n${body || "# " + fm.title}\n`;
}

function writeCard(dir, id, overrides = {}, body = "") {
  const d = path.join(dir, "concepts", "test");
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${id}.md`), card({ id, ...overrides }, body), "utf8");
}

test("real vault has 27 valid nodes and complete guide mapping", () => {
  const v = validateVault(DEFAULT_VAULT_DIR);
  assert.equal(v.ok, true, JSON.stringify(v.issues));
  assert.deepEqual(v.counts, { total: 27, concept: 17, method: 4, misconception: 6 });
  const vault = loadVault(DEFAULT_VAULT_DIR);
  assert.equal(vault.nodes.length, 27);
  assert.ok(vault.edges.some((e) => e.type === "prerequisite"));
  assert.ok(vault.edges.some((e) => e.type === "cross"));
  assert.ok(vault.edges.some((e) => e.type === "targets"));
  assert.ok(vault.edges.some((e) => e.type === "confusable"));
  assert.ok((vault.backlinks.get("phy.grav.distance_inverse_square") || []).length > 0);
  const g = validateGuideMap(loadGuideMap(), guides, vault);
  assert.equal(g.ok, true, JSON.stringify(g.issues));
  assert.equal(vault.version, computeVaultVersion(DEFAULT_VAULT_DIR));
});

test("wikilink parser handles aliases and skips empty targets", () => {
  const links = extractWikilinks("a [[phy.a|别名]] b [[chem.b]] [[|空]]");
  assert.deepEqual(links, [
    { target: "phy.a", alias: "别名" },
    { target: "chem.b", alias: null },
  ]);
  assert.throws(() => parseCard("no frontmatter"), /frontmatter/);
});

test("vault validator detects prerequisite cycles", () => {
  const dir = tmpVault();
  writeCard(dir, "test.a", { title: "A", prerequisites: ["test.b"] });
  writeCard(dir, "test.b", { title: "B", prerequisites: ["test.a"] });
  const v = validateVault(dir);
  assert.equal(v.ok, false);
  assert.ok(v.issues.some((i) => i.code === "prerequisite_cycle"));
});

test("vault validator detects alias conflicts and duplicate titles", () => {
  const dir = tmpVault();
  writeCard(dir, "test.a", { title: "节点 A", aliases: ["共享别名"] });
  writeCard(dir, "test.b", { title: "节点 A", aliases: ["共享别名"] });
  const v = validateVault(dir);
  const codes = v.issues.map((i) => i.code);
  assert.ok(codes.includes("alias_conflict"));
  assert.ok(codes.includes("duplicate_title"));
});

test("vault validator detects dangling links, bad YAML and missing fields", () => {
  const dir = tmpVault();
  writeCard(dir, "test.a", { title: "A", prerequisites: ["test.missing"], confusable_with: ["test.ghost"] }, "[[test.nope|坏链]]");
  const d = path.join(dir, "concepts", "test");
  fs.writeFileSync(path.join(d, "test.bad.md"), "---\nid: [unclosed\n---\nbody\n", "utf8");
  writeCard(dir, "test.c", { title: "C", sources: [] });
  const v = validateVault(dir);
  const codes = v.issues.map((i) => i.code);
  assert.ok(codes.includes("dangling_prerequisite"));
  assert.ok(codes.includes("dangling_confusable"));
  assert.ok(codes.includes("dangling_wikilink"));
  assert.ok(codes.includes("bad_yaml"));
  assert.ok(codes.includes("missing_sources"));
});

test("node detail exposes backlinks, outgoing links and edges", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  const detail = getNodeDetail(vault, "phy.grav.distance_inverse_square");
  assert.ok(detail);
  assert.ok(detail.backlinks.length > 0);
  assert.ok(detail.outgoing.some((x) => x.target === "phy.grav.point_mass_model"));
  assert.ok(detail.edges.some((e) => e.type === "prerequisite"));
  assert.equal(getNodeDetail(vault, "not.exists"), null);
});

test("guide map validator reports missing steps and uncovered choices", () => {
  const vault = loadVault(DEFAULT_VAULT_DIR);
  const map = structuredClone(loadGuideMap());
  map.guides.gravity.steps[1].choices = { "三分之一": { misconceptionId: "mis.phy.distance_linear" } };
  delete map.guides.chemistry.steps[2];
  const g = validateGuideMap(map, guides, vault);
  assert.equal(g.ok, false);
  assert.ok(g.issues.some((i) => i.code === "choice_coverage" && i.guide === "gravity"));
  assert.ok(g.issues.some((i) => i.code === "missing_step" && i.guide === "chemistry"));
});
