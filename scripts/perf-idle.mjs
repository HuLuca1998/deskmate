#!/usr/bin/env node
/**
 * 量常驻内存（adr-035 §1、§5.7）：不出窗口——临时数据目录、客户端藏着启动、不开灵动岛，
 * 装上给的插件仓库，闲一阵后把 Deskmate 起的所有进程的「内存」（physical footprint，活动监视器那一列）加起来。
 * 只认自己起的那个进程和它的子孙，不碰正式版。
 *
 *   node scripts/perf-idle.mjs --plugins=<仓库>,<仓库>… [--ref=<分支>] [--idle=60] [--samples=6] [--switches="--js-flags=…"] [--detail]
 *
 * 先 make build（make perf-idle 会先编）。菜单栏会短暂多一个开发版图标，量完就退；Electron 要在普通终端里跑。
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ELECTRON = path.join(ROOT, "server/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const plugins = (arg("plugins", "") || "").split(",").filter(Boolean).map((p) => path.resolve(p));
const ref = arg("ref", "");
const idleS = Number(arg("idle", "60"));
const samples = Number(arg("samples", "6"));

if (!fs.existsSync(path.join(ROOT, "build/server/index.js"))) {
  console.error("先 make build");
  process.exit(1);
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-perf-"));
fs.mkdirSync(path.join(home, "config"), { recursive: true });
fs.writeFileSync(
  path.join(home, "config/settings.json"),
  JSON.stringify({ general: { launchAtLogin: false, startHidden: true, keepAwake: false, hideMenubarIcon: false } }),
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// --switches="--js-flags=…"：试 Chromium / V8 开关时用（空格分开）
const switches = (arg("switches", "") || "").split(" ").filter(Boolean);
const child = spawn(ELECTRON, [path.join(ROOT, "server"), ...switches], {
  cwd: path.join(ROOT, "server"),
  env: { ...process.env, DESKMATE_HOME: home },
  stdio: ["ignore", "pipe", "pipe"],
});
let out = "";
child.stdout.on("data", (b) => {
  out += b;
});
child.stderr.on("data", (b) => {
  out += b;
});

async function cleanup(code) {
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    for (let i = 0; i < 100 && child.exitCode === null; i++) await sleep(50);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(code);
}
process.on("SIGINT", () => void cleanup(130));

/** 这个进程和它的子孙 */
function tree(root) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" })
    .split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] }));
  const keep = new Map([[root, rows.find((r) => r.pid === root)]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows)
      if (!keep.has(r.pid) && keep.has(r.ppid)) {
        keep.set(r.pid, r);
        grew = true;
      }
  }
  return [...keep.values()].filter(Boolean);
}

function footprintMB(pid) {
  try {
    const o = execFileSync("/usr/bin/footprint", ["-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const m = o.match(/Footprint:\s+([\d.]+)\s+(KB|MB|GB)/);
    if (!m) return 0;
    const v = Number(m[1]);
    return m[2] === "KB" ? v / 1024 : m[2] === "GB" ? v * 1024 : v;
  } catch {
    return 0;
  }
}

function label(cmd) {
  const type = cmd.match(/--type=([a-z-]+)/)?.[1];
  if (type === "renderer") return "渲染进程";
  if (type === "gpu-process") return "GPU";
  if (type === "utility") return cmd.includes("network") ? "网络服务" : "utility";
  if (cmd.includes("runner")) return `插件 ${cmd.match(/runner\.(?:js|ts) (\S+)/)?.[1] ?? ""}`.trim();
  if (cmd.includes("media-control") || cmd.includes("perl")) return "media-control";
  if (cmd.startsWith(ELECTRON) && !type) return "主进程";
  return cmd.split(" ")[0].split("/").pop();
}

async function api(base, token, route, body) {
  const res = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

try {
  for (let i = 0; i < 600 && !/DESKMATE_DEV_READY port=(\d+)/.test(out); i++) {
    if (child.exitCode !== null) throw new Error(`起不来：\n${out.slice(-2000)}`);
    await sleep(100);
  }
  const port = Number(/DESKMATE_DEV_READY port=(\d+)/.exec(out)?.[1]);
  if (!port) throw new Error(`没等到 DESKMATE_DEV_READY：\n${out.slice(-2000)}`);
  const { token } = JSON.parse(fs.readFileSync(path.join(home, "runtime.json"), "utf8"));
  const base = `http://127.0.0.1:${port}`;
  for (const dir of plugins) {
    const seen = await api(base, token, "/api/v1/plugins/inspectPlugin", { source: dir, ...(ref ? { ref } : {}) });
    if (seen.code !== 0) throw new Error(`看不了 ${dir}：${JSON.stringify(seen).slice(0, 300)}`);
    const done = await api(base, token, "/api/v1/plugins/installPlugin", { token: seen.data.token });
    if (done.code !== 0) throw new Error(`装不上 ${dir}：${JSON.stringify(done).slice(0, 300)}`);
    console.log(`装上 ${path.basename(dir)}`);
  }
  console.log(`闲 ${idleS} 秒……`);
  await sleep(idleS * 1000);
  const totals = [];
  let last = [];
  for (let s = 0; s < samples; s++) {
    last = tree(child.pid).map((r) => ({ ...r, mb: footprintMB(r.pid), what: label(r.cmd) }));
    const total = last.reduce((a, r) => a + r.mb, 0);
    totals.push(total);
    console.log(`第 ${s + 1} 次：${total.toFixed(1)} MB（${last.length} 个进程）`);
    if (s < samples - 1) await sleep(5000);
  }
  console.log("\n最后一次：");
  for (const r of last.sort((a, b) => b.mb - a.mb)) console.log(`  ${r.what.padEnd(14)} ${r.mb.toFixed(1).padStart(7)} MB  pid ${r.pid}`);
  if (process.argv.includes("--detail")) {
    for (const r of last.filter((x) => x.mb > 40)) {
      const o = execFileSync("/usr/bin/footprint", ["-p", String(r.pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      console.log(`\n${r.what} pid ${r.pid}：\n${o.split("\n").slice(0, 22).join("\n")}`);
    }
  }
  const sorted = [...totals].sort((a, b) => a - b);
  console.log(
    `\nPERF_IDLE min=${sorted[0].toFixed(1)} median=${sorted[Math.floor(sorted.length / 2)].toFixed(1)} max=${sorted.at(-1).toFixed(1)} MB`,
  );
  await cleanup(0);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  await cleanup(1);
}
