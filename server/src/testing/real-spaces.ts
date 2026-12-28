import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { testCore } from "./core.ts";

/**
 * 对话工作区的整条线用真东西测（adr-031 §4–§5）：真装配（testCore）、真 git——一个裸仓库当 origin，
 * 一个克隆当项目，对话的工作区开在临时数据目录的 worktrees/ 下面；对话那头是进程内的假 agent。
 * 假的 ChatSpaces 测不到的正是这些：git 在不存在的目录里起不来、登记和目录对不上时 git 怎么报。
 */

export const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "-c",
      "init.defaultBranch=main",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

export async function until<T>(
  fn: () => T | undefined | false,
  ms = 5000,
): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const got = fn();
    if (got) return got;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

export async function realSpaces() {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "spaces-")),
  );
  const seed = path.join(root, "seed");
  fs.mkdirSync(seed);
  git(seed, "init", "-q");
  fs.writeFileSync(path.join(seed, "a.txt"), "1");
  git(seed, "add", "-A");
  git(seed, "commit", "-qm", "one");
  git(root, "clone", "-q", "--bare", seed, path.join(root, "origin.git"));
  const project = path.join(root, "project");
  git(root, "clone", "-q", path.join(root, "origin.git"), project);
  const core = await testCore({ homeDir: path.join(root, "home") });
  const { projects, sessions } = core.services.chat;
  const added = await projects.add(project);
  if (!added) throw new Error("project was not added");
  const status = (id: string) =>
    sessions.list().find((s) => s.id === id)?.status;
  return {
    root,
    project,
    pid: added.id,
    projects,
    sessions,
    status,
    /** 新开一个主对话：等工作区开好、进程起来，回它的编号和工作区目录 */
    async open(): Promise<{ id: string; dir: string }> {
      const meta = await sessions.create(added.id, "codex");
      await until(() => status(meta.id) === "ready");
      const dir = sessions.raw(meta.id)?.cwd;
      if (!dir) throw new Error("no worktree was opened");
      return { id: meta.id, dir };
    },
    /** 对话里 Deskmate 记的说明 */
    notices(id: string): string[] {
      return sessions
        .get(id)
        .events.flatMap((e) => (e.type === "notice" ? [e.text] : []));
    },
    /** 对话里记的出错条目的键 */
    errors(id: string): string[] {
      return sessions
        .get(id)
        .events.flatMap((e) => (e.type === "error" ? [e.key] : []));
    },
    async dispose(): Promise<void> {
      await core.dispose();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
