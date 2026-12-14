import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";

const run = promisify(execFile);

/** 解开小包，确认里面有 app 的入口和包描述。 */
export async function unpackApp(tgz: string, dir: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  const app = path.join(dir, "app");
  try {
    await run("/usr/bin/tar", ["-xzf", tgz, "-C", dir]);
    const [root, pkg, main] = await Promise.all([
      fs.lstat(app),
      fs.lstat(path.join(app, "package.json")),
      fs.lstat(path.join(app, "server/index.js")),
    ]);
    if (root.isDirectory() && pkg.isFile() && main.isFile()) return app;
  } catch {
    // tar 失败或缺文件都按坏包处理。
  }
  throw new ApiError(ERRORS.updateBadBundle);
}

/** 正式安装重签整份 .app，测试可换掉 codesign。 */
export type SignBundle = (bundle: string) => Promise<void>;

const signBundle: SignBundle = async (bundle) => {
  await run("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", bundle]);
};

/** 原地换掉 Resources/app，安装失败时把旧目录挪回去。 */
export async function replaceApp(
  freshAppDir: string,
  bundle: string,
  version: string,
  sign: SignBundle = signBundle,
): Promise<void> {
  const app = path.join(bundle, "Contents/Resources/app");
  const old = `${app}.old-${process.pid}`;
  const plist = path.join(bundle, "Contents/Info.plist");
  let original: Buffer | undefined;
  let backupDir: string | undefined;
  let movedOld = false;
  try {
    // 备份要移出 .app 再签名，否则签名会封存随后要删掉的目录。
    backupDir = await fs.mkdtemp(
      path.join(path.dirname(bundle), ".deskmate-update-"),
    );
    await fs.rename(app, old);
    movedOld = true;
    try {
      await fs.rename(freshAppDir, app);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
      await run("/usr/bin/ditto", [freshAppDir, app]);
    }
    // 第二个键写失败时也要还原第一个键，保留原文件的编码和格式。
    original = await fs.readFile(plist);
    for (const key of ["CFBundleShortVersionString", "CFBundleVersion"]) {
      await run("/usr/bin/plutil", [
        "-replace",
        key,
        "-string",
        version,
        plist,
      ]);
    }
    await fs.rename(old, path.join(backupDir, path.basename(old)));
  } catch (err) {
    let detail = String(err);
    if (movedOld) {
      try {
        await fs.rm(app, { recursive: true, force: true });
        await fs.rename(old, app);
      } catch (rollbackErr) {
        detail += `; rollback: ${String(rollbackErr)}`;
      }
    }
    if (original) {
      try {
        await fs.writeFile(plist, original);
      } catch (restoreErr) {
        detail += `; Info.plist: ${String(restoreErr)}`;
      }
    }
    if (backupDir) await fs.rmdir(backupDir).catch(console.warn);
    throw new ApiError(ERRORS.updateReplace, { detail });
  }
  try {
    await sign(bundle);
  } catch (err) {
    console.warn("update: codesign", err);
  }
  await fs.rm(backupDir, { recursive: true, force: true }).catch(console.warn);
}
