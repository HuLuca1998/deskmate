import fs from "node:fs";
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
