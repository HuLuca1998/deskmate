import { type ChildProcess, execFile, spawn } from "node:child_process";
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

/**
 * 原地替换：新的先整份拷到旁边（要几秒的是这一步，这时旧的还原样在用），拷完再两次改名换进去。
 * 以前是先把旧的挪开再拷：拷的那几秒里断电、被强退，留下的是半个 .app，旧的又不在原位，app 就打不开了。
 * 现在只有两次改名之间那一瞬间旧的不在原位；哪一步失败都把旧的放回去。
 */
export async function replace(fresh: string, bundle: string): Promise<void> {
  const old = `${bundle}.old-${process.pid}`;
  const next = `${bundle}.new-${process.pid}`;
  const fail = (err: unknown) =>
    new ApiError(ERRORS.updateReplace, {
      detail: err instanceof Error ? err.message : String(err),
    });
  fs.rmSync(old, { recursive: true, force: true });
  fs.rmSync(next, { recursive: true, force: true });
  try {
    await run("/usr/bin/ditto", [fresh, next]);
  } catch (err) {
    fs.rmSync(next, { recursive: true, force: true });
    throw fail(err);
  }
  fs.renameSync(bundle, old);
  try {
    fs.renameSync(next, bundle);
  } catch (err) {
    fs.renameSync(old, bundle);
    fs.rmSync(next, { recursive: true, force: true });
    throw fail(err);
  }
  fs.rmSync(old, { recursive: true, force: true });
}

/**
 * 等旧进程退出后打开新的 .app，并确认它真的起来了（没起来隔一秒再开，最多 5 次）。
 * 用一个脱离出去的 sh 等：自己退出了就没人能拉起自己了。每一步记进 logs/relaunch.log，
 * 「更新后没重启」时能查到卡在哪一步。参数都按位置传（$1…），不拼进命令里，免得路径里的空格、引号出事。
 */
export const RELAUNCH_SCRIPT = `pid=$1; app=$2; log=$3; opener=$4; checks=$5; pause=$6; tick=$7; exe="$app/Contents/MacOS/"
say() { printf '%s %s\\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$log"; }
say "waiting for pid $pid to exit, then open $app"
n=0
while kill -0 "$pid" 2>/dev/null; do
  n=$((n + 1))
  if [ "$n" -ge 600 ]; then say "pid $pid still running after 120s, opening anyway"; break; fi
  sleep 0.2
done
say "pid $pid gone"
try=1
while [ "$try" -le 5 ]; do
  sleep "$pause"
  out=$("$opener" "$app" 2>&1)
  say "open try $try exit $? $out"
  w=0
  while [ "$w" -lt "$checks" ]; do
    if pgrep -f -- "$exe" >/dev/null 2>&1; then say "new version is running"; exit 0; fi
    sleep "$tick"
    w=$((w + 1))
  done
  try=$((try + 1))
done
say "gave up: new version did not start"
exit 1`;

/** 测试换掉 open、把等的时间调短；正式用默认：每次开完最多看 5 秒（tick 0.5 秒看一次，看 checks 10 次），隔 pause 1 秒再开 */
export interface RelaunchOptions {
  log?: string;
  opener?: string;
  checks?: number;
  pause?: number;
  tick?: number;
}

export function relaunchAfterExit(
  bundle: string,
  pid: number,
  opts: RelaunchOptions = {},
): ChildProcess {
  const args = [
    String(pid),
    bundle,
    opts.log ?? "/dev/null",
    opts.opener ?? "/usr/bin/open",
    String(opts.checks ?? 10),
    String(opts.pause ?? 1),
    String(opts.tick ?? 0.5),
  ];
  const child = spawn("/bin/sh", ["-c", RELAUNCH_SCRIPT, "relaunch", ...args], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return child;
}
