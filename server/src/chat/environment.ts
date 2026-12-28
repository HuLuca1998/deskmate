import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { childEnv } from "../env/child-env.ts";

/**
 * 对话面板右上角环境信息里要现查的几样（adr-017 §8）：git 分支和是不是工作树、项目里给 agent 的指令文件。
 * 查不到就不给（不是 git 仓库、没装 git），不报错。
 */

/** 给 agent 的指令文件：几家 agent 各认各的 */
export const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"];

function git(cwd: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    // 环境用主人 shell 的那份（adr-018 §1）：按它的 PATH 找 git
    execFile(
      "git",
      ["-C", cwd, ...args],
      { timeout: 3000, env: childEnv() },
      (err, out) => resolve(err ? undefined : out.trim()),
    );
  });
}

export async function gitInfo(
  dir: string,
): Promise<{ branch: string; worktree: boolean } | undefined> {
  // symbolic-ref 认得刚 init、还没提交的分支；游离 HEAD 时它失败，退回提交号
  const [named, gitDir, common] = await Promise.all([
    git(dir, ["symbolic-ref", "--short", "-q", "HEAD"]),
    git(dir, ["rev-parse", "--absolute-git-dir"]),
    git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  ]);
  if (gitDir === undefined) return undefined;
  const branch = named ?? (await git(dir, ["rev-parse", "--short", "HEAD"]));
  if (branch === undefined) return undefined;
  // 工作树的 git 目录在主仓库的 .git/worktrees/<名字> 下，和共用目录不是同一个
  const worktree =
    gitDir !== undefined &&
    common !== undefined &&
    path.resolve(gitDir) !== path.resolve(common);
  return { branch, worktree };
}

export function instructionFiles(dir: string): string[] {
  return INSTRUCTION_FILES.filter((name) => {
    try {
      return fs.statSync(path.join(dir, name)).isFile();
    } catch {
      return false;
    }
  });
}

/** 这台电脑的名字：去掉 .local 之类的后缀 */
export function hostName(): string {
  return os.hostname().replace(/\.local$/, "");
}
