import fs from "node:fs";
import path from "node:path";
import { runGit } from "./git-run.ts";

/**
 * 给派出去的下级单独开的工作区（adr-026 §3.3、§3.10）：一个 git worktree 加一个新分支，从上级现在的 HEAD 开出来。
 * 几个下级并行改代码互不踩；归档时没有没提交的改动、没有没合回去的提交才清掉，有就留着。
 * 这里只有这两个具体操作，没有通用的「跑 git」。
 */

const out = async (cwd: string, args: string[]) =>
  (await runGit("query", args, { cwd })).stdout.toString("utf8").trim();

/** 开一个：repo 是上级干活的目录（得是 git 仓库），dir 是新工作区放哪。不是仓库、开不出来回 false */
export async function addHelperWorktree(
  repo: string,
  dir: string,
  branch: string,
): Promise<boolean> {
  try {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    await runGit("write", ["worktree", "add", "-b", branch, dir, "HEAD"], {
      cwd: repo,
    });
    return true;
  } catch {
    return false;
  }
}

export type DropResult =
  /** 清掉了（工作区和分支） */
  | "removed"
  /** 有没提交的改动：留着 */
  | "dirty"
  /** 分支上有没合回上级那边的提交：留着 */
  | "unmerged"
  /** 目录已经不在了 */
  | "gone"
  /** 查不了、删不掉：留着 */
  | "failed";

/** 收一个：先查再删，查出有东西就不动 */
export async function dropHelperWorktree(
  repo: string,
  dir: string,
  branch: string,
): Promise<DropResult> {
  try {
    if (!fs.existsSync(dir)) {
      await runGit("write", ["worktree", "prune"], { cwd: repo });
      return "gone";
    }
    if ((await out(dir, ["status", "--porcelain"])) !== "") return "dirty";
    const ahead = await out(repo, [
      "rev-list",
      "--count",
      `HEAD..refs/heads/${branch}`,
    ]);
    if (ahead !== "0") return "unmerged";
    await runGit("write", ["worktree", "remove", dir], { cwd: repo });
    await runGit("write", ["branch", "-D", branch], { cwd: repo });
    return "removed";
  } catch {
    return "failed";
  }
}

/** 派遣那一层要的两个操作：工作区都放在 root 下面，分支叫 deskmate/<编号> */
export function helperSpaces(root: string) {
  return {
    async add(repo: string, key: string) {
      const dir = path.join(root, key);
      const branch = `deskmate/${key}`;
      return (await addHelperWorktree(repo, dir, branch))
        ? { dir, branch }
        : undefined;
    },
    drop: dropHelperWorktree,
  };
}
