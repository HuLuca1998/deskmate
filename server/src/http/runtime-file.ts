import fs from "node:fs";
import net from "node:net";
import path from "node:path";

/**
 * runtime.json：命令行靠它找到正在跑的 app（地址、令牌、进程号，docs/rules/15-api.md §1）。
 * 只有本人可读（0600）；app 退出时删掉。
 */
export interface Runtime {
  port: number;
  token: string;
  pid: number;
  version: string;
  /** 运行形态（packaged 正式版 / dev 开发态） */
  mode?: "packaged" | "dev";
  /** 当前实例使用的专属数据目录 */
  homeDir?: string;
}

export const RUNTIME_FILE = "runtime.json";

export function writeRuntime(dir: string, runtime: Runtime): string {
  const file = path.join(dir, RUNTIME_FILE);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(runtime, null, 2), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

export function removeRuntime(file: string | undefined): void {
  if (file) fs.rmSync(file, { force: true });
}

/**
 * 这个数据目录上是不是真有一个 Deskmate 在跑：回它的进程号，没有回 undefined。
 * 只看「runtime.json 里的进程号还在不在」不够：上次没正常退出（断电、被强杀）文件留着，
 * 那个号后来又被别的进程用了，就每次启动都报「另一个 Deskmate 在用」，要手动删文件才起得来。
 * 所以进程还在时再看它记下的端口有没有人听：听着才算占着，否则当成残留。
 */
export async function runtimeHolder(
  dir: string,
  self = process.pid,
  waitMs = 800,
): Promise<number | undefined> {
  let raw: { pid?: unknown; port?: unknown };
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, RUNTIME_FILE), "utf8"));
  } catch {
    return undefined;
  }
  const { pid, port } = raw;
  if (typeof pid !== "number" || pid === self) return undefined;
  try {
    process.kill(pid, 0);
  } catch {
    return undefined;
  }
  if (typeof port !== "number" || port <= 0 || port > 65535) return undefined;
  const listening = await new Promise<boolean>((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(waitMs, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
  return listening ? pid : undefined;
}
