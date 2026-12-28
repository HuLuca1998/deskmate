import { execFile } from "node:child_process";
import { childEnv } from "../env/child-env.ts";

/**
 * 用系统的 git 拉插件（docs/adr-009-外来插件与热安装.md §4）：开发机上都有 git，
 * 私有仓库直接用主人自己 git 的凭证。不引 JS 写的 git 实现。
 */

export interface GitRunner {
  /** 浅克隆到 dest（dest 必须还不存在），回装到的提交号 */
  clone(source: string, ref: string | undefined, dest: string): Promise<string>;
  /** 只问远端最新的提交号，不下载代码（查更新用）；ref 缺省看默认分支 */
  head?(source: string, ref: string | undefined): Promise<string>;
}

/** 拉一个插件最多等多久：仓库里只有打包好的产物，正常几秒 */
const TIMEOUT_MS = 120_000;
/** 查更新只问一句远端，等不了这么久：慢了就当这次没查到 */
const HEAD_TIMEOUT_MS = 20_000;

function run(
  args: string[],
  cwd?: string,
  timeout = TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        timeout,
        maxBuffer: 1024 * 1024,
        env: {
          // 主人 shell 的那份（adr-018 §1）：按它的 PATH 找 git，凭证助手（gh 之类）、代理也在里面
          ...childEnv(),
          // 要凭证又没配好时直接失败，不在后台卡着等输入
          GIT_TERMINAL_PROMPT: "0",
          GIT_ASKPASS: "",
          SSH_ASKPASS: "",
        },
      },
      (err, stdout, stderr) => {
        if (err)
          reject(
            new Error(
              (stderr || err.message).trim().split("\n").slice(-2).join(" "),
            ),
          );
        else resolve(stdout.trim());
      },
    );
  });
}

export const systemGit: GitRunner = {
  async clone(source, ref, dest) {
    await run([
      // ext:: 能执行任意命令，外人给的地址一律不许走它
      "-c",
      "protocol.ext.allow=never",
      "clone",
      "--depth",
      "1",
      "--quiet",
      "--no-tags",
      ...(ref ? ["--branch", ref] : []),
      "--",
      source,
      dest,
    ]);
    const commit = await run(["rev-parse", "HEAD"], dest);
    if (!/^[0-9a-f]{40}$/.test(commit))
      throw new Error(`unexpected commit id: ${commit}`);
    return commit;
  },
  async head(source, ref) {
    const out = await run(
      [
        "-c",
        "protocol.ext.allow=never",
        "ls-remote",
        "--",
        source,
        // 附注 tag 剥出来的那一行要单独点名才会给
        ...(ref ? [ref, `${ref}^{}`] : ["HEAD"]),
      ],
      undefined,
      HEAD_TIMEOUT_MS,
    );
    const commit = pickRemoteCommit(out, ref);
    if (!commit) throw new Error(`ref not found: ${ref ?? "HEAD"}`);
    return commit;
  },
};

/**
 * 从 ls-remote 的输出里挑出 ref 指的提交：
 * 没给 ref 看 HEAD；给了先认分支，再认 tag（附注 tag 取 `^{}` 那一行剥出来的提交，和克隆下来的 HEAD 一致）。
 */
export function pickRemoteCommit(
  output: string,
  ref: string | undefined,
): string | undefined {
  const refs = new Map<string, string>();
  for (const line of output.split("\n")) {
    const [sha, name] = line.trim().split("\t");
    if (sha && name && /^[0-9a-f]{40}$/.test(sha)) refs.set(name, sha);
  }
  const names = ref
    ? [`refs/heads/${ref}`, `refs/tags/${ref}^{}`, `refs/tags/${ref}`]
    : ["HEAD"];
  for (const name of names) {
    const sha = refs.get(name);
    if (sha) return sha;
  }
  return undefined;
}
