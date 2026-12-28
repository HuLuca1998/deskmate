import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import { branchNameOk } from "../contract/chat/branch-name.ts";
import { runGit } from "./git-run.ts";

/**
 * 主对话自己的工作区（adr-031 §3、§4）：项目是 git 仓库时，从基础分支在远端的最新提交开一个 worktree 加新分支。
 * 子 agent 的那份在 helper-worktree.ts（从上级的 HEAD 开）；两边放在同一个根下面。
 * 这里只有这几个具体操作，没有通用的「跑 git」。
 */

const out = async (cwd: string, args: string[], timeoutMs?: number) =>
  (
    await runGit("query", args, {
      cwd,
      ...(timeoutMs ? { timeoutMs } : {}),
    })
  ).stdout
    .toString("utf8")
    .trim();

const ok = async (cwd: string, args: string[]) =>
  out(cwd, args).then(
    () => true,
    () => false,
  );

/** 是不是 git 仓库（工作区根或里面的子目录都算） */
export const isRepo = (dir: string) =>
  ok(dir, ["rev-parse", "--is-inside-work-tree"]);

/**
 * 远端的默认分支（origin/HEAD 指着谁）；没有 origin 或没设 HEAD 的，回仓库当前所在的分支。
 * 不是仓库、分离 HEAD 回 undefined
 */
export async function remoteDefault(repo: string): Promise<string | undefined> {
  const head = await out(repo, [
    "symbolic-ref",
    "--quiet",
    "--short",
    "refs/remotes/origin/HEAD",
  ]).catch(() => "");
  if (head.startsWith("origin/")) return head.slice("origin/".length);
  const current = await out(repo, [
    "symbolic-ref",
    "--quiet",
    "--short",
    "HEAD",
  ]).catch(() => "");
  return current || undefined;
}

/** 选基础分支用：本地分支和 origin 上的分支（去掉 origin/ 前缀、去重），按名字排 */
export async function listBranches(repo: string): Promise<string[]> {
  const raw = await out(repo, [
    "for-each-ref",
    "--format=%(refname)",
    "refs/heads",
    "refs/remotes/origin",
  ]).catch(() => "");
  const names = new Set<string>();
  for (const ref of raw.split("\n")) {
    if (ref.startsWith("refs/heads/")) names.add(ref.slice(11));
    else if (ref.startsWith("refs/remotes/origin/")) {
      const name = ref.slice(20);
      if (name !== "HEAD") names.add(name);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

export interface ChatSpace {
  dir: string;
  branch: string;
  base: string;
}

/**
 * 开一个：先拉一下远端的基础分支（限时，失败不要紧），从 origin/<base> 开，远端没有就从本地 <base> 开。
 * 新分支不跟踪基础分支（--no-track）：免得在工作区里一个 git push 推到 main 上。
 * 开不出来抛 Error，message 是拼进对话里那句说明的原因（一行英文）：基础分支找不到的单说（只有这时才提基础分支），
 * git 自己报错的带上它最后一行 stderr。以前一律回 undefined，对话里只能固定说一句「去看项目的基础分支」
 */
export async function openChatSpace(
  repo: string,
  dir: string,
  branch: string,
  base: string,
): Promise<ChatSpace> {
  for (const name of [base, branch])
    if (!branchNameOk(name))
      throw new Error(`"${name}" is not a valid branch name`);
  await runGit("write", ["fetch", "--quiet", "origin", base], {
    cwd: repo,
    timeoutMs: 15_000,
  }).catch(() => undefined);
  const remote = await ok(repo, [
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/remotes/origin/${base}^{commit}`,
  ]);
  const start = remote ? `origin/${base}` : base;
  if (
    !remote &&
    !(await ok(repo, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]))
  )
    throw new Error(`base branch "${base}" was not found locally or on origin`);
  try {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    // 目录被直接删掉（主人腾磁盘、清临时目录）而没经 git 的：登记还在，worktree add 会报
    // 「missing but already registered worktree」，对话就悄悄落到项目的主检出里干。先把目录已经不在的登记清掉
    await runGit("write", ["worktree", "prune"], { cwd: repo }).catch(
      () => undefined,
    );
    // 这个分支已经在了（工作区的目录清掉过、分支留着，现在重开）：接上它，上面没合回去的提交跟着回来。
    // 以前一律 -b 新建，分支还在就必然失败，对话悄悄落到项目目录里
    const had = await ok(repo, [
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/heads/${branch}^{commit}`,
    ]);
    await runGit(
      "write",
      had
        ? ["worktree", "add", dir, branch]
        : ["worktree", "add", "--no-track", "-b", branch, dir, start],
      { cwd: repo },
    );
    return { dir, branch, base };
  } catch (err) {
    throw new Error(reasonOf(err));
  }
}

/** 开不出来的原因：git 报的带上它最后一行 stderr（git-run.ts 已经收到 200 字以内），别的照原话 */
function reasonOf(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.def === ERRORS.gitTimeout) return "git did not finish in time";
    const detail = String(err.params.detail ?? "").trim();
    return detail ? `git: ${detail}` : "git failed";
  }
  return err instanceof Error ? err.message : String(err);
}

/** 第一条消息以后给分支换个看得懂的名字；改不了（重名、已经不在）回 undefined，原名照用 */
export async function renameChatBranch(
  dir: string,
  from: string,
  to: string,
): Promise<string | undefined> {
  if (!branchNameOk(to)) return undefined;
  try {
    await runGit("write", ["branch", "-m", from, to], { cwd: dir });
    return to;
  } catch {
    return undefined;
  }
}
