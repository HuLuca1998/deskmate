import { execFile } from "node:child_process";

/**
 * 用系统的 git 拉插件（docs/adr-009-外来插件与热安装.md §4）：开发机上都有 git，
 * 私有仓库直接用主人自己 git 的凭证。不引 JS 写的 git 实现。
 */

export interface GitRunner {
  /** 浅克隆到 dest（dest 必须还不存在），回装到的提交号 */
  clone(source: string, ref: string | undefined, dest: string): Promise<string>;
}

/** 拉一个插件最多等多久：仓库里只有打包好的产物，正常几秒 */
const TIMEOUT_MS = 120_000;

function run(args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        timeout: TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        env: {
          ...process.env,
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
};
