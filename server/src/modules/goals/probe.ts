import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { childEnv } from "../../env/child-env.ts";

/**
 * 目标那一套要在项目目录里做的两件事（adr-026 §3.14、§3.15）：跑一条检查命令、取工作区的指纹。
 * 命令是主人写在完成标准里的，用主人的 shell 跑，和主人自己在终端里敲一样；有时限，输出只留尾巴。
 */

const CHECK_MS = 10 * 60_000;
const KEEP = 4000;

/** 跑一条检查：退出码 0 算过；超时、起不来都算没过 */
export function runCheck(
  cwd: string,
  command: string,
  env: Record<string, string | undefined> = process.env,
  timeout = CHECK_MS,
): Promise<{ ok: boolean; tail: string }> {
  return new Promise((resolve) => {
    execFile(
      env.SHELL || "/bin/sh",
      ["-c", command],
      { cwd, env, timeout, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = `${stdout}${stderr}`.trim();
        const why =
          err && (err as { killed?: boolean }).killed ? "\n(timed out)" : "";
        resolve({ ok: !err, tail: `${out.slice(-KEEP)}${why}` });
      },
    );
  });
}

const git = (cwd: string, args: string[]): Promise<string> =>
  new Promise((resolve) => {
    execFile(
      "git",
      args,
      // 环境用主人 shell 的那份（adr-018 §1）：按它的 PATH 找 git，和上面跑检查命令用的是同一份
      {
        cwd,
        timeout: 30_000,
        maxBuffer: 64 * 1024 * 1024,
        env: childEnv(),
      },
      (_err, stdout) => resolve(stdout),
    );
  });

/**
 * 工作区的指纹：当前提交 + 有改动的文件清单 + 改动的内容。内容一样指纹就一样，
 * 用来认「一轮一轮没进展」和「改过来又改回去」。不是 git 仓库的回固定值（那就只看检查过了几条）
 */
export async function fingerprint(cwd: string): Promise<string> {
  const [head, status, diff, fresh] = await Promise.all([
    git(cwd, ["rev-parse", "HEAD"]),
    git(cwd, ["status", "--porcelain"]),
    git(cwd, ["diff", "HEAD"]),
    git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);
  const hash = createHash("sha256")
    .update(head)
    .update("\0")
    .update(status)
    .update("\0")
    .update(diff);
  // 没进 git 的新文件 diff 里看不到内容：从零新建功能的任务，后面几轮都在改自己新建的文件，
  // 不把内容算进来的话指纹一直不变，会被判成「连续几轮没有进展」
  for (const rel of fresh.split("\0").filter(Boolean).slice(0, FRESH_MAX)) {
    hash.update("\0").update(rel).update("\0");
    try {
      const file = path.join(cwd, rel);
      const st = fs.statSync(file);
      if (!st.isFile()) continue;
      // 大文件不读内容，认大小和改的时间
      if (st.size > FRESH_BYTES) hash.update(`${st.size}:${st.mtimeMs}`);
      else hash.update(fs.readFileSync(file));
    } catch {
      // 读的时候正好被删了、没权限：当它没有内容
    }
  }
  return hash.digest("hex").slice(0, 24);
}

/** 没进 git 的新文件最多算这么多个；单个超过这么大的只认大小和时间 */
const FRESH_MAX = 2000;
const FRESH_BYTES = 2 * 1024 * 1024;
