// Obsidian 兼容的本地知识库：解析、校验、反链与类型化边。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_VAULT_DIR = process.env.DYNA_VAULT_DIR ? path.resolve(process.env.DYNA_VAULT_DIR) : path.join(ROOT, "vault");
export const ID_RE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
export const TYPES = ["concept", "method", "misconception"];
export const SUBJECTS = ["physics", "chemistry", "history", "cross"];
export const RELATIONS = ["applies", "exemplifies", "analogy", "related"];
export const RUBRIC_LEVELS = ["explain", "apply", "transfer", "repair"];

const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g;

export function extractWikilinks(body) {
  const out = [];
  for (const m of String(body || "").matchAll(WIKILINK_RE)) {
    const target = m[1].trim();
    if (!target) continue;
    out.push({ target, alias: (m[2] || "").trim() || null });
  }
  return out;
}

export function parseCard(raw) {
  const text = String(raw ?? "").replace(/^\uFEFF/, "");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) {
    const e = new Error("缺少 YAML frontmatter");
    e.code = "bad_frontmatter";
    throw e;
  }
  let fm;
  try {
    fm = YAML.parse(m[1]);
  } catch (err) {
    const e = new Error("YAML 解析失败：" + err.message);
    e.code = "bad_yaml";
    throw e;
  }
  if (!fm || typeof fm !== "object" || Array.isArray(fm)) {
    const e = new Error("frontmatter 必须是对象");
    e.code = "bad_frontmatter";
    throw e;
  }
  const body = m[2] || "";
  return { frontmatter: fm, body, links: extractWikilinks(body) };
}

function asArray(v) {
  return Array.isArray(v) ? v : [];
}

function normalizeNode(fm, body, links, relFile) {
  return {
    id: String(fm.id ?? ""),
    type: String(fm.type ?? ""),
    title: String(fm.title ?? ""),
    subject: String(fm.subject ?? ""),
    stage: String(fm.stage ?? ""),
    summary: String(fm.summary ?? ""),
    aliases: asArray(fm.aliases).map(String),
    prerequisites: asArray(fm.prerequisites).map(String),
    confusable_with: asArray(fm.confusable_with).map(String),
    targets: asArray(fm.targets).map(String),
    cross_links: asArray(fm.cross_links).map((x) => ({
      to: String(x?.to ?? ""),
      relation: String(x?.relation ?? ""),
      rationale: String(x?.rationale ?? ""),
    })),
    sources: asArray(fm.sources).map(String),
    rubric: asArray(fm.rubric).map((x) => ({
      level: String(x?.level ?? ""),
      criterion: String(x?.criterion ?? ""),
    })),
    body: String(body || "").trim(),
    linkRefs: links,
    layer: "official",
    file: relFile,
  };
}

function walkMarkdown(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, base, out);
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

export function readOfficialFiles(vaultDir = DEFAULT_VAULT_DIR) {
  const conceptsDir = path.join(vaultDir, "concepts");
  return walkMarkdown(conceptsDir, vaultDir)
    .map((file) => ({ file, rel: path.relative(vaultDir, file).replace(/\\/g, "/"), raw: fs.readFileSync(file, "utf8") }))
    .sort((a, b) => a.rel.localeCompare(b.rel));
}

export function computeVaultVersion(vaultDir = DEFAULT_VAULT_DIR) {
  const h = crypto.createHash("sha1");
  for (const f of readOfficialFiles(vaultDir)) {
    h.update(f.rel);
    h.update("\0");
    h.update(f.raw);
    h.update("\0");
  }
  return h.digest("hex").slice(0, 16);
}

function buildGraph(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = [];
  const backlinks = new Map();
  const seenConfusable = new Set();
  const addEdge = (e) => {
    if (!byId.has(e.from) || !byId.has(e.to)) return;
    edges.push(e);
  };
  for (const n of nodes) {
    for (const p of n.prerequisites) addEdge({ id: `prereq:${p}->${n.id}`, from: p, to: n.id, type: "prerequisite" });
    for (const t of n.confusable_with) {
      const pair = [n.id, t].sort().join("|");
      if (!seenConfusable.has(pair)) {
        seenConfusable.add(pair);
        addEdge({ id: `confusable:${pair}`, from: n.id, to: t, type: "confusable" });
      }
    }
    for (const x of n.cross_links) {
      addEdge({ id: `cross:${n.id}->${x.to}`, from: n.id, to: x.to, type: "cross", relation: x.relation, rationale: x.rationale });
    }
    if (n.type === "misconception") {
      for (const t of n.targets) addEdge({ id: `targets:${n.id}->${t}`, from: n.id, to: t, type: "targets" });
    }
    for (const l of n.linkRefs) {
      if (l.target !== n.id && byId.has(l.target)) {
        if (!backlinks.has(l.target)) backlinks.set(l.target, []);
        backlinks.get(l.target).push({ from: n.id, title: n.title });
      }
    }
  }
  return { byId, edges, backlinks };
}

export function loadVault(vaultDir = DEFAULT_VAULT_DIR) {
  const files = readOfficialFiles(vaultDir);
  const nodes = [];
  const issues = [];
  for (const f of files) {
    try {
      const { frontmatter, body, links } = parseCard(f.raw);
      nodes.push(normalizeNode(frontmatter, body, links, f.rel));
    } catch (e) {
      issues.push({ level: "error", code: e.code || "parse_error", file: f.rel, message: e.message });
    }
  }
  const { byId, edges, backlinks } = buildGraph(nodes);
  return {
    vaultDir,
    nodes,
    byId,
    edges,
    backlinks,
    parseIssues: issues,
    version: computeVaultVersion(vaultDir),
    loadedAt: new Date().toISOString(),
  };
}

function hasCycle(prereqs) {
  const state = new Map(); // 0 unvisited, 1 visiting, 2 done
  const stack = [];
  const cycles = [];
  const visit = (id) => {
    state.set(id, 1);
    stack.push(id);
    for (const p of prereqs.get(id) || []) {
      if (!prereqs.has(p)) continue;
      if (state.get(p) === 1) {
        const i = stack.indexOf(p);
        cycles.push([...stack.slice(i), p]);
      } else if (!state.get(p)) visit(p);
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const id of prereqs.keys()) if (!state.get(id)) visit(id);
  return cycles;
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

export function validateVault(vaultDir = DEFAULT_VAULT_DIR) {
  const files = readOfficialFiles(vaultDir);
  const issues = [];
  const add = (level, code, message, extra = {}) => issues.push({ level, code, message, ...extra });
  const parsed = [];
  for (const f of files) {
    try {
      const { frontmatter, body, links } = parseCard(f.raw);
      parsed.push({ ...f, fm: frontmatter, body, links });
    } catch (e) {
      add("error", e.code || "parse_error", e.message, { file: f.rel });
    }
  }

  const seenIds = new Map();
  const seenTitles = new Map();
  const aliasOwner = new Map();

  for (const p of parsed) {
    const fm = p.fm;
    const id = typeof fm.id === "string" ? fm.id : "";
    const base = path.basename(p.file, ".md");
    if (!isNonEmptyString(id)) add("error", "missing_id", "缺少 id", { file: p.rel });
    else if (!ID_RE.test(id)) add("error", "bad_id", `id 格式不合法：${id}`, { file: p.rel, nodeId: id });
    if (id && id !== base) add("error", "id_filename_mismatch", `id (${id}) 与文件名 (${base}) 不一致`, { file: p.rel, nodeId: id });
    if (id) {
      if (seenIds.has(id)) add("error", "duplicate_id", `重复 id：${id}`, { file: p.rel, nodeId: id });
      seenIds.set(id, p.rel);
    }
    for (const [key, label] of [["title", "标题"], ["subject", "学科"], ["stage", "学段"], ["summary", "摘要"]]) {
      if (!isNonEmptyString(fm[key])) add("error", "missing_field", `缺少必填字段 ${key}`, { file: p.rel, nodeId: id });
    }
    if (!TYPES.includes(fm.type)) add("error", "bad_type", `type 不合法：${fm.type}`, { file: p.rel, nodeId: id });
    if (!SUBJECTS.includes(fm.subject)) add("error", "bad_subject", `subject 不合法：${fm.subject}`, { file: p.rel, nodeId: id });
    if (fm.type === "method" && fm.subject !== "cross") add("error", "method_subject", "method 的 subject 必须是 cross", { file: p.rel, nodeId: id });
    if (fm.type !== "method" && fm.subject === "cross") add("error", "cross_subject", "非 method 节点的 subject 不能是 cross", { file: p.rel, nodeId: id });
    if (isNonEmptyString(fm.title)) {
      if (seenTitles.has(fm.title)) add("error", "duplicate_title", `重复标题：${fm.title}`, { file: p.rel, nodeId: id });
      seenTitles.set(fm.title, id);
    }
    for (const key of ["aliases", "prerequisites", "confusable_with", "cross_links", "sources", "rubric"]) {
      if (!Array.isArray(fm[key])) add("error", "bad_array", `${key} 必须是数组`, { file: p.rel, nodeId: id });
    }
    if (fm.type === "misconception" && !Array.isArray(fm.targets)) add("error", "missing_targets", "misconception 缺少 targets 数组", { file: p.rel, nodeId: id });
    if (!Array.isArray(fm.sources) || fm.sources.length === 0 || !fm.sources.every(isNonEmptyString)) {
      add("error", "missing_sources", "sources 必须是非空字符串数组", { file: p.rel, nodeId: id });
    }
    if (!Array.isArray(fm.rubric) || fm.rubric.length === 0) {
      add("error", "missing_rubric", "rubric 不能为空", { file: p.rel, nodeId: id });
    } else {
      fm.rubric.forEach((r, i) => {
        if (!r || typeof r !== "object" || !RUBRIC_LEVELS.includes(r.level) || !isNonEmptyString(r.criterion)) {
          add("error", "bad_rubric", `rubric[${i}] 必须包含合法 level 与非空 criterion`, { file: p.rel, nodeId: id });
        }
      });
    }
    for (const a of asArray(fm.aliases)) {
      if (!isNonEmptyString(a)) { add("error", "bad_alias", "alias 必须是非空字符串", { file: p.rel, nodeId: id }); continue; }
      const key = a.trim().toLowerCase();
      if (aliasOwner.has(key)) add("error", "alias_conflict", `别名冲突：${a} 同时属于 ${aliasOwner.get(key)} 和 ${id}`, { file: p.rel, nodeId: id });
      else aliasOwner.set(key, id);
    }
    if (Array.isArray(fm.cross_links)) {
      fm.cross_links.forEach((x, i) => {
        if (!x || typeof x !== "object" || !isNonEmptyString(x.to) || !RELATIONS.includes(x.relation) || !isNonEmptyString(x.rationale)) {
          add("error", "bad_cross_link", `cross_links[${i}] 需包含 to/relation/rationale`, { file: p.rel, nodeId: id });
        }
      });
    }
  }

  // 引用与类型检查
  const byId = new Map(parsed.map((p) => [p.fm.id, p]));
  for (const p of parsed) {
    const fm = p.fm;
    const id = fm.id;
    for (const p0 of asArray(fm.prerequisites)) {
      if (p0 === id) add("error", "self_prerequisite", "节点不能以自己为先修", { file: p.rel, nodeId: id });
      else if (!byId.has(p0)) add("error", "dangling_prerequisite", `先修目标不存在：${p0}`, { file: p.rel, nodeId: id });
    }
    for (const t of asArray(fm.confusable_with)) {
      if (t === id) add("error", "self_confusable", "节点不能与自己易混", { file: p.rel, nodeId: id });
      else if (!byId.has(t)) add("error", "dangling_confusable", `易混目标不存在：${t}`, { file: p.rel, nodeId: id });
    }
    for (const t of asArray(fm.targets)) {
      if (t === id) add("error", "self_target", "误解不能指向自己", { file: p.rel, nodeId: id });
      else if (!byId.has(t)) add("error", "dangling_target", `targets 目标不存在：${t}`, { file: p.rel, nodeId: id });
    }
    if (fm.type === "misconception" && asArray(fm.targets).length === 0) add("error", "empty_targets", "misconception 至少需要一个 target", { file: p.rel, nodeId: id });
    for (const x of asArray(fm.cross_links)) {
      if (!x?.to) continue;
      const target = byId.get(x.to);
      if (!target) add("error", "dangling_cross_link", `跨学科目标不存在：${x.to}`, { file: p.rel, nodeId: id });
      else if (target.fm.type !== "method") add("error", "cross_link_not_method", `cross_links 目标必须是 method：${x.to}`, { file: p.rel, nodeId: id });
    }
    for (const l of p.links) {
      if (l.target === id) add("warn", "self_wikilink", "正文存在指向自己的 wikilink", { file: p.rel, nodeId: id });
      else if (!byId.has(l.target)) add("error", "dangling_wikilink", `正文 wikilink 目标不存在：${l.target}`, { file: p.rel, nodeId: id });
    }
  }

  // 别名不能与任何 id / 标题冲突
  const ids = new Set(parsed.map((p) => p.fm.id));
  const titles = new Set(parsed.map((p) => p.fm.title));
  for (const [aliasKey, owner] of aliasOwner) {
    for (const p of parsed) {
      const other = p.fm.id;
      const lowerId = String(other || "").toLowerCase();
      const lowerTitle = String(p.fm.title || "").toLowerCase();
      if (owner !== other && (aliasKey === lowerId || aliasKey === lowerTitle)) {
        add("error", "alias_conflict", `别名 ${aliasKey}（属于 ${owner}）与 ${other} 的 id/标题冲突`, { nodeId: owner });
      }
    }
    if (aliasKey === owner.toLowerCase()) add("error", "alias_conflict", `别名不能等于自己的 id：${aliasKey}`, { nodeId: owner });
  }

  // 先修环
  const prereqMap = new Map(parsed.map((p) => [p.fm.id, asArray(p.fm.prerequisites)]));
  for (const cycle of hasCycle(prereqMap)) {
    add("error", "prerequisite_cycle", `先修关系成环：${cycle.join(" → ")}`, { nodeId: cycle[0] });
  }

  issues.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  const errors = issues.filter((i) => i.level === "error");
  return {
    ok: errors.length === 0,
    issues,
    errorCount: errors.length,
    warnCount: issues.length - errors.length,
    counts: { total: parsed.length, ...Object.fromEntries(TYPES.map((t) => [t, parsed.filter((p) => p.fm.type === t).length])) },
    version: computeVaultVersion(vaultDir),
  };
}

export function getNodeDetail(vault, id) {
  const node = vault.byId.get(id);
  if (!node) return null;
  const backlinks = vault.backlinks.get(id) || [];
  const outgoing = node.linkRefs
    .filter((l) => l.target !== id && vault.byId.has(l.target))
    .map((l) => ({ target: l.target, alias: l.alias, title: vault.byId.get(l.target).title }));
  const edges = vault.edges.filter((e) => e.from === id || e.to === id);
  return { node, backlinks, outgoing, edges };
}

export function normalizeNodeForWrite(fm, body) {
  const parsed = parseCard(`---\n${YAML.stringify(fm).trimEnd()}\n---\n\n${String(body || "").trim()}\n`);
  return parsed;
}

export function serializeCard(fm, body) {
  const order = ["id", "type", "title", "subject", "stage", "summary", "aliases", "prerequisites", "confusable_with", "targets", "cross_links", "sources", "rubric"];
  const out = {};
  for (const k of order) if (fm[k] !== undefined) out[k] = fm[k];
  return `---\n${YAML.stringify(out).trimEnd()}\n---\n\n${String(body || "").trim()}\n`;
}
