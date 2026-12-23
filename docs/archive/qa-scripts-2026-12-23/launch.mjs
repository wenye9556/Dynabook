// 临时工具：在「临时数据目录 + vault 临时副本 + 随机空闲端口」上起一个后台服务（不碰真实 data/ 与 vault/）
// 用法：node docs/archive/qa-scripts-2026-12-23/launch.mjs <name> [--mock] [--enter] [--key sk-test]
import fs from "node:fs"; import net from "node:net"; import path from "node:path";
import { spawn } from "node:child_process";
const ROOT = process.cwd();
const name = process.argv[2], mock = process.argv.includes("--mock"), enter = process.argv.includes("--enter");
const base = path.join(ROOT, "tmp", "c-run", name);
fs.rmSync(base, { recursive: true, force: true }); fs.mkdirSync(base, { recursive: true });
const dataDir = path.join(base, "data"), vaultDir = path.join(base, "vault");
fs.cpSync(path.join(ROOT, "vault"), vaultDir, { recursive: true });
const port = await new Promise(r => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const out = fs.openSync(path.join(base, "server.log"), "w");
const child = spawn(process.execPath, ["server.mjs", ...(mock ? ["--mock"] : [])], { cwd: ROOT, detached: true,
  env: { ...process.env, PORT: String(port), DYNA_DATA_DIR: dataDir, DYNA_VAULT_DIR: vaultDir, MINIMAX_API_KEY: "", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", DEEPSEEK_API_KEY: "", DYNA_LAN: "" }, stdio: ["ignore", out, out] });
child.unref();
const url = `http://127.0.0.1:${port}`;
for (let i = 0; i < 80; i++) { try { if ((await fetch(url + "/api/config")).ok) break; } catch {} await new Promise(r => setTimeout(r, 150)); }
if (enter) { const r = await fetch(url + "/api/demo/enter", { method: "POST" }); console.log("enter", r.status, (await r.text()).slice(0, 160)); }
fs.writeFileSync(path.join(ROOT, "tmp", "c-run", name + ".json"), JSON.stringify({ pid: child.pid, port, url, dataDir, vaultDir, mock }, null, 1));
console.log(JSON.stringify({ name, pid: child.pid, port, url }));
