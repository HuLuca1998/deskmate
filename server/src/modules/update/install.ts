import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";

/**
 * 装新版：解包、查形状、原地替换 .app、退出后拉起新版（照 acpp 的做法，见 docs/adr-006-版本与更新.md）。
 * 解包和拷贝用系统自带的 ditto：它保留签名和扩展属性。只在 macOS 上用。
 */

const run = promisify(execFile);

/** 当前进程所在的 .app；不在 .app 里（开发态）就是 null，只能看不能装 */
export function bundleOf(execPath: string): string | null {
  const at = execPath.lastIndexOf(".app/Contents/MacOS/");
  return at < 0 ? null : execPath.slice(0, at + ".app".length);
}

/** 解开下载包，找到里面的 .app 并查形状：要有可执行文件和 Deskmate 自己的 package.json */
export async function unpack(zip: string, dir: string): Promise<string> {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  await run("/usr/bin/ditto", ["-xk", zip, dir]);
  const name = fs.readdirSync(dir).find((n) => n.endsWith(".app"));
  if (!name) throw new ApiError(ERRORS.updateBadBundle);
  const bundle = path.join(dir, name);
  const pkg = path.join(bundle, "Contents/Resources/app/package.json");
  if (
    !fs.existsSync(path.join(bundle, "Contents/MacOS")) ||
    !fs.existsSync(pkg)
  ) {
    throw new ApiError(ERRORS.updateBadBundle);
  }
  return bundle;
}

/** 原地替换：旧的先挪开，拷进新的；拷失败就把旧的挪回来 */
export async function replace(fresh: string, bundle: string): Promise<void> {
  const old = `${bundle}.old-${process.pid}`;
  fs.rmSync(old, { recursive: true, force: true });
  fs.renameSync(bundle, old);
  try {
    await run("/usr/bin/ditto", [fresh, bundle]);
  } catch (err) {
    fs.rmSync(bundle, { recursive: true, force: true });
    fs.renameSync(old, bundle);
    throw new ApiError(ERRORS.updateReplace, {
      detail: err instanceof Error ? err.message : String(err),
    });
  }
  fs.rmSync(old, { recursive: true, force: true });
}

/**
 * 等这个进程退出后打开新的 .app。用一个脱离出去的 sh 等：自己退出了就没人能拉起自己了。
 * 路径作为参数传进去（$0），不拼进命令里，免得路径里的空格、引号出事。
 */
export function relaunchAfterExit(bundle: string, pid: number): void {
  const script = `while kill -0 ${pid} 2>/dev/null; do sleep 0.2; done; open "$0"`;
  spawn("/bin/sh", ["-c", script, bundle], {
    detached: true,
    stdio: "ignore",
  }).unref();
}
