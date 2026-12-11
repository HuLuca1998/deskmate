import { execFile } from "node:child_process";
import { readFile, unlink } from "node:fs/promises";

/** 读取 ps 给出的启动时间，供登记和清理时核对 PID。 */
export function readStartTime(pid: number): Promise<string> {
  return new Promise((resolve) => {
    try {
      execFile("ps", ["-o", "lstart=", "-p", String(pid)], (err, stdout) =>
        resolve(err ? "" : stdout.trim()),
      );
    } catch {
      resolve(""); // 沙箱也可能在创建 ps 进程时同步拒绝。
    }
  });
}

/** EPERM 也表示 PID 存在。 */
export function isMissingProcess(err: unknown): boolean {
  return (
    err instanceof Error && (err as NodeJS.ErrnoException).code === "ESRCH"
  );
}

interface RunChild {
  key: string;
  pid: number;
  started: string;
}

function isPid(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 1 &&
    value <= 2 ** 31 - 1
  );
}

function isRunChild(value: unknown): value is RunChild {
  return (
    typeof value === "object" &&
    value !== null &&
    "key" in value &&
    typeof value.key === "string" &&
    "pid" in value &&
    isPid(value.pid) &&
    "started" in value &&
    typeof value.started === "string"
  );
}

function isRunFile(
  value: unknown,
): value is { version: 1; owner: number; children: RunChild[] } {
  return (
    typeof value === "object" &&
    value !== null &&
    "version" in value &&
    value.version === 1 &&
    "owner" in value &&
    isPid(value.owner) &&
    "children" in value &&
    Array.isArray(value.children) &&
    value.children.every(isRunChild)
  );
}

function exists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return !isMissingProcess(err);
  }
}

/** 只清理登记文件里 PID 和启动时间仍匹配的残留进程。 */
export async function reapOrphans(
  runFile: string,
  log?: (line: string) => void,
): Promise<number> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(runFile, "utf8"));
  } catch {
    return 0; // 没有可信的登记记录。
  }
  if (!isRunFile(raw) || exists(raw.owner)) return 0;

  let killed = 0;
  for (const { key, pid, started } of raw.children) {
    if (
      pid === process.pid ||
      !started ||
      !exists(pid) ||
      (await readStartTime(pid)) !== started
    )
      continue;
    try {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        process.kill(pid, "SIGKILL"); // 旧进程可能没有自己的进程组。
      }
      killed++;
    } catch (err) {
      if (!isMissingProcess(err)) log?.(`reap ${key} (${pid}): ${String(err)}`);
    }
  }
  await unlink(runFile).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") log?.(`reap ${runFile}: ${err.message}`);
  });
  return killed;
}
