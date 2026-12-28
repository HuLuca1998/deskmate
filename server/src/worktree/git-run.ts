import { spawn } from "node:child_process";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import { childEnv } from "../env/child-env.ts";

/** git 子进程的受控运行参数。 */
export interface GitRunOptions {
  cwd: string;
  git?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxBytes?: number;
}
/** 保留主人的普通配置，清除调用方的 git 重定向和执行环境。 */
export function gitEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const key of Object.keys(env))
    if (key.startsWith("GIT_")) delete env[key];
  return {
    ...env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "/usr/bin/false",
    SSH_ASKPASS: "/usr/bin/false",
    GIT_OPTIONAL_LOCKS: "0",
  };
}
/** 创建或清理 worktree 的 Git 命令等得久一些 */
const WRITE_TIMEOUT_MS = 120_000;

/**
 * 出错那一行带回去最长这么多。git 的报错常是「fatal: 干什么 '<很长的路径>': 原因」，
 * 只留开头会把最后的原因截掉（实测：…/.git': Per），所以太长时留头留尾
 */
const DETAIL_MAX = 200;
const fit = (line: string) =>
  line.length <= DETAIL_MAX
    ? line
    : `${line.slice(0, DETAIL_MAX / 2 - 1)}…${line.slice(-DETAIL_MAX / 2)}`;

/**
 * 无 shell、限时限量运行独立 worktree 所需的 Git 命令。
 * write 用于创建或清理 worktree，限时更长，并禁用 ext 传输。
 */
export async function runGit(
  kind: "query" | "write",
  args: readonly string[],
  o: GitRunOptions,
): Promise<{ stdout: Buffer; truncated: boolean }> {
  const prefix = [
    "--no-pager",
    "--literal-pathspecs",
    "--no-optional-locks",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "color.ui=false",
    "-c",
    "submodule.recurse=false",
    ...(kind === "write" ? ["-c", "protocol.ext.allow=never"] : []),
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(o.git ?? "git", [...prefix, ...args], {
      cwd: o.cwd,
      // 不给环境就用主人 shell 的那份（adr-018 §1，和 agent、MCP 下游、插件进程同一份）：从程序坞启动时
      // app 自己的 PATH 只有系统的几个目录，git 只装在 Homebrew 里的机器上会打到 /usr/bin/git 的空壳
      env: gitEnv(o.env ?? childEnv()),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = Buffer.alloc(0);
    let truncated = false;
    let settled = false;
    const maxBytes = o.maxBytes ?? 8 * 1024 ** 2;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error !== undefined) reject(error);
      else resolve({ stdout: Buffer.concat(chunks, size), truncated });
    };
    const timer = setTimeout(
      () => {
        child.kill("SIGKILL");
        finish(new ApiError(ERRORS.gitTimeout));
      },
      o.timeoutMs ?? (kind === "write" ? WRITE_TIMEOUT_MS : 10000),
    );
    child.stdout.on("data", (chunk: Buffer) => {
      if (settled || truncated) return;
      const remaining = Math.max(0, maxBytes - size);
      chunks.push(chunk.subarray(0, remaining));
      size += Math.min(remaining, chunk.length);
      if (chunk.length > remaining) {
        truncated = true;
        child.kill("SIGKILL");
        finish();
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = Buffer.concat([stderr, chunk]).subarray(-16384);
    });
    child.on("error", (error) =>
      finish(
        new ApiError(ERRORS.gitFailed, { detail: error.message.slice(0, 200) }),
      ),
    );
    child.on("close", (code) => {
      if (code === 0 || truncated) finish();
      else
        finish(
          new ApiError(ERRORS.gitFailed, {
            exitCode: code ?? -1,
            detail: fit(
              stderr
                .toString()
                .split(/\r?\n/)
                .filter((line) => line.trim())
                .at(-1) ?? "",
            ),
          }),
        );
    });
  });
}
