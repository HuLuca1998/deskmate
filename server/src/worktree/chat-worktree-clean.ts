import { execFile } from "node:child_process";
import fs from "node:fs";
import { branchNameOk } from "../contract/chat/branch-name.ts";
import type { SpaceReport } from "../contract/chat/views.ts";
import { runGit } from "./git-run.ts";

/**
 * 主对话的工作区什么时候能清（adr-031 §5，product.md 第 147 条「干净才自动清」）：
 * 没有没提交的改动（未跟踪的也算），而且分支上的提交都已进基础分支——本地或 origin 上的包含它；
 * 或者推送过、远端分支后来被删了（squash 合并的 PR，祖先关系看不出已合进）。一个提交都没有的直接算干净。
 */

const out = async (cwd: string, args: string[], timeoutMs?: number) =>
  (
    await runGit("query", args, { cwd, ...(timeoutMs ? { timeoutMs } : {}) })
  ).stdout
    .toString("utf8")
    .trim();

const ok = (cwd: string, args: string[], timeoutMs?: number) =>
  out(cwd, args, timeoutMs).then(
    () => true,
    () => false,
  );

const lines = (s: string) => (s ? s.split("\n") : []);

const LIST_MAX = 20;

/** 查一个工作区：先拉一下远端的基础分支（限时，失败不要紧），再看改动和提交 */
export async function inspectChatSpace(
  repo: string,
  dir: string,
  base: string,
  /** 清单里一个项目只拉一次远端：后面几个传 false */
  fetch = true,
  /**
   * 开工作区时记下的那个分支（归档时要删的是它）。工作区现在不在它上面时（agent 切走了、分离了 HEAD），
   * 光看 HEAD 干净不够：它自己还有没进基础分支的提交就算没合并，不然删分支就把提交丢了
   */
  recorded?: string,
): Promise<SpaceReport> {
  if (!fs.existsSync(dir)) return { state: "gone", changes: [], commits: [] };
  try {
    const branch = await out(dir, [
      "symbolic-ref",
      "--quiet",
      "--short",
      "HEAD",
    ]).catch(() => "");
    const changes = lines(await out(dir, ["status", "--porcelain"]));
    if (fetch && branchNameOk(base))
      await runGit("write", ["fetch", "--quiet", "origin", base], {
        cwd: repo,
        timeoutMs: 15_000,
      }).catch(() => undefined);
    const targets = [`refs/remotes/origin/${base}`, `refs/heads/${base}`];
    const have: string[] = [];
    for (const t of targets)
      if (await ok(repo, ["rev-parse", "--verify", "--quiet", `${t}^{commit}`]))
        have.push(t);
    if (have.length === 0) return { state: "failed", changes, commits: [] };
    let merged = false;
    for (const t of have)
      if (await ok(dir, ["merge-base", "--is-ancestor", "HEAD", t]))
        merged = true;
    const commits = merged
      ? []
      : lines(
          await out(dir, [
            "log",
            "--format=%s",
            `${have[0]}..HEAD`,
            `-${LIST_MAX}`,
          ]),
        );
    if (!merged && commits.length > 0 && branch)
      merged = await squashMerged(dir, branch, have);
    if (
      recorded &&
      recorded !== branch &&
      branchNameOk(recorded) &&
      (await ok(repo, [
        "rev-parse",
        "--verify",
        "--quiet",
        `refs/heads/${recorded}^{commit}`,
      ]))
    ) {
      let inBase = false;
      for (const t of have)
        if (
          await ok(repo, [
            "merge-base",
            "--is-ancestor",
            `refs/heads/${recorded}`,
            t,
          ])
        )
          inBase = true;
      if (!inBase) {
        const left = lines(
          await out(repo, [
            "log",
            "--format=%s",
            `${have[0]}..refs/heads/${recorded}`,
            `-${LIST_MAX}`,
          ]),
        );
        if (left.length > 0)
          return {
            state: changes.length > 0 ? "dirty" : "unmerged",
            branch: recorded,
            changes: changes.slice(0, LIST_MAX),
            commits: left,
          };
      }
    }
    const report = {
      ...(branch ? { branch } : {}),
      changes: changes.slice(0, LIST_MAX),
      commits: merged ? [] : commits,
    };
    if (changes.length > 0) return { state: "dirty", ...report };
    return {
      state: merged || commits.length === 0 ? "clean" : "unmerged",
      ...report,
    };
  } catch {
    return { state: "failed", changes: [], commits: [] };
  }
}

/**
 * squash 合并看不出祖先关系，只能推断：推送过（设了上游）、远端那个分支没了，
 * **并且**这段改动确实已经在基础分支里（把它并进基础分支什么都不变）。
 * 只看前两条不够：PR 被关掉没合、合并之后又在本地加了提交没推，也是「推送过、远端分支没了」，
 * 当成合并了就会在启动补清时悄悄删掉主人的提交。拿不准的一律留着，让主人在「留着的工作区」里点
 */
async function squashMerged(
  dir: string,
  branch: string,
  bases: readonly string[],
): Promise<boolean> {
  const upstream = await out(dir, [
    "config",
    "--get",
    `branch.${branch}.merge`,
  ]).catch(() => "");
  if (!upstream.startsWith("refs/heads/")) return false;
  try {
    const heads = await out(
      dir,
      ["ls-remote", "--heads", "origin", upstream],
      10_000,
    );
    if (heads !== "") return false;
  } catch {
    // 连不上远端：不当合进了，留着
    return false;
  }
  for (const base of bases) if (await contained(dir, base)) return true;
  return false;
}

/** HEAD 上的改动是不是已经都在 base 里：试着把 HEAD 并进 base，结果和 base 一模一样才算。git 太老、有冲突都算不在 */
async function contained(dir: string, base: string): Promise<boolean> {
  try {
    const merged = await out(dir, ["merge-tree", "--write-tree", base, "HEAD"]);
    const tree = await out(dir, ["rev-parse", `${base}^{tree}`]);
    return tree !== "" && merged.split("\n")[0] === tree;
  } catch {
    return false;
  }
}

/** 删一个：worktree 和它的分支；force 用于主人在「留着的工作区」里点了删除（已经看过会丢什么） */
export async function removeChatSpace(
  repo: string,
  dir: string,
  branch: string | undefined,
  force: boolean,
): Promise<boolean> {
  try {
    if (fs.existsSync(dir))
      await runGit(
        "write",
        ["worktree", "remove", ...(force ? ["--force"] : []), dir],
        { cwd: repo },
      );
    await runGit("write", ["worktree", "prune"], { cwd: repo });
    if (
      branch &&
      branchNameOk(branch) &&
      // 分支已经不在了（agent 自己改了名、删了）：没什么可删的，不算删失败
      (await ok(repo, [
        "rev-parse",
        "--verify",
        "--quiet",
        `refs/heads/${branch}`,
      ]))
    )
      await runGit("write", ["branch", force ? "-D" : "-d", branch], {
        cwd: repo,
      }).catch(async () => {
        // 不强删时 -d 会因「没合进当前 HEAD」拒绝。调用方要保证这个分支本身按基础分支查过是干净的
        //（inspectChatSpace 的 recorded 参数）：只查过 HEAD 就来这里，会把切走之前的提交强删掉
        if (!force)
          await runGit("write", ["branch", "-D", branch], { cwd: repo });
      });
    return true;
  } catch {
    return false;
  }
}

/** 占了多少磁盘（KB），给「留着的工作区」清单看；量不了回 undefined */
export function sizeKb(dir: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    execFile("du", ["-sk", dir], { timeout: 10_000 }, (err, stdout) => {
      const n = Number.parseInt(String(stdout).split("\t")[0] ?? "", 10);
      resolve(err || !Number.isFinite(n) ? undefined : n);
    });
  });
}
