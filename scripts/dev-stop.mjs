#!/usr/bin/env node
/**
 * 精准停止本地隔离的开发实例（product.md 第 87 条）：
 *   1. 只读开发数据目录（默认 ~/.deskmate-dev，或 DESKMATE_HOME）里的 runtime.json
 *   2. 拒绝操作正式版默认目录 ~/.deskmate，绝不误杀用户正在用的 /Applications/Deskmate.app
 *   3. 通过 ps 校验目标 PID 确实是本仓库 server/node_modules/electron 进程后再发 SIGTERM
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const homedir = os.homedir();
const prodHome = path.resolve(homedir, ".deskmate");

function expandTilde(raw) {
  if (raw === "~") return homedir;
  if (raw.startsWith("~/") || raw.startsWith("~\\")) {
    return path.join(homedir, raw.slice(2));
  }
  return raw;
}

const rawHome = process.env.DESKMATE_HOME?.trim();
const devHome = rawHome
  ? path.resolve(expandTilde(rawHome))
  : path.resolve(homedir, ".deskmate-dev");

if (devHome === prodHome) {
  console.error(
    `拒绝停止：${devHome} 是正式版数据目录，dev-stop 严禁触碰正式版 Deskmate。`,
  );
  process.exit(1);
}

const runtimeFile = path.join(devHome, "runtime.json");
if (!fs.existsSync(runtimeFile)) {
  console.log(`开发实例未在运行（没有 ${runtimeFile}）。`);
  process.exit(0);
}

let runtime;
try {
  runtime = JSON.parse(fs.readFileSync(runtimeFile, "utf8"));
} catch {
  fs.rmSync(runtimeFile, { force: true });
  console.log(`已清理损坏的开发态运行文件：${runtimeFile}`);
  process.exit(0);
}

const pid = Number(runtime?.pid);
if (!Number.isInteger(pid) || pid <= 1) {
  fs.rmSync(runtimeFile, { force: true });
  console.log(`已清理无效 PID 的开发态运行文件：${runtimeFile}`);
  process.exit(0);
}

function readCommand(targetPid) {
  try {
    return execFileSync("ps", ["-p", String(targetPid), "-o", "command="], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
}

const cmd = readCommand(pid);
if (!cmd) {
  fs.rmSync(runtimeFile, { force: true });
  console.log(`开发进程 ${pid} 已不在运行，已清理残留 ${runtimeFile}`);
  process.exit(0);
}

const expectedElectron = path.join(ROOT, "server", "node_modules", "electron");
if (
  cmd.includes("/Applications/Deskmate.app") ||
  !cmd.includes(expectedElectron)
) {
  console.error(
    `拒绝停止 PID ${pid}：不是本仓库的开发态 Electron 进程（${cmd.slice(0, 120)}）。`,
  );
  process.exit(1);
}

process.kill(pid, "SIGTERM");
const deadline = Date.now() + 3000;
while (Date.now() < deadline) {
  if (!readCommand(pid)) break;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
}
if (!readCommand(pid)) {
  fs.rmSync(runtimeFile, { force: true });
  console.log(`已精准停止开发实例（PID ${pid}，目录 ${devHome}）。`);
} else {
  console.error(`已发送 SIGTERM 给开发进程 ${pid}，但 3 秒内尚未退出。`);
  process.exit(1);
}
