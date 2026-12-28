import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git, realSpaces, until } from "../../testing/real-spaces.ts";

/**
 * 开工作区失败时对话里那句说明（adr-031 补记 2026-12-28），真装配、真 git：以前固定一句
 * 「see the project's base branch」，git 真正报的错被丢掉——分支被占、目录建不了，主人都被引去看基础分支。
 */

const said = (h: Awaited<ReturnType<typeof realSpaces>>, id: string) =>
  h.notices(id).find((t) => /separate (git )?worktree/.test(t)) ?? "";

test("新对话开不出工作区：基础分支找不到的说基础分支；git 报错的带上 git 的原话，不提基础分支", async () => {
  const h = await realSpaces();
  const own = path.join(h.root, "home", "data", "worktrees", h.pid);
  try {
    // 项目选的基础分支已经不在了
    h.projects.setBase(h.pid, "gone-branch");
    const a = await h.sessions.create(h.pid, "codex");
    await until(() => h.status(a.id) === "ready");
    assert.equal(h.sessions.raw(a.id)?.cwd, undefined, "退回项目目录");
    assert.match(said(h, a.id), /base branch "gone-branch" was not found/);
    assert.match(said(h, a.id), /working directly in the project folder/);

    // 没选基础分支、也跟不出来：origin 没有默认分支，仓库又是分离 HEAD
    h.projects.setBase(h.pid, null);
    git(h.project, "remote", "set-head", "origin", "-d");
    git(h.project, "checkout", "-q", "--detach");
    const n = await h.sessions.create(h.pid, "codex");
    await until(() => h.status(n.id) === "ready");
    assert.equal(h.sessions.raw(n.id)?.cwd, undefined);
    assert.match(said(h, n.id), /\(no base branch could be determined .*\);/);
    git(h.project, "checkout", "-q", "main");

    // 基础分支在，是 git 自己开不出来：这个项目的工作区根写不了
    if (process.getuid?.() !== 0) {
      fs.mkdirSync(own, { recursive: true });
      fs.chmodSync(own, 0o555);
      const b = await h.sessions.create(h.pid, "codex");
      await until(() => h.status(b.id) === "ready");
      assert.equal(h.sessions.raw(b.id)?.cwd, undefined);
      assert.match(said(h, b.id), /\(git: fatal: .*Permission denied\)/);
      assert.doesNotMatch(said(h, b.id), /base branch/);
      fs.chmodSync(own, 0o755);
    }
  } finally {
    if (fs.existsSync(own)) fs.chmodSync(own, 0o755);
    await h.dispose();
  }
});

test("重开不出来（分支被别处占着）：对话里那句带上 git 的原话", async () => {
  const h = await realSpaces();
  try {
    const { id, dir } = await h.open();
    const branch = h.sessions.raw(id)?.branch ?? "";
    // 留一个没合进基础分支的提交再归档：工作区留着，分支也留着
    fs.writeFileSync(path.join(dir, "wip.txt"), "x");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "wip");
    await h.sessions.update(id, { archived: true });
    // 主人自己把工作区目录删了，又在别处把这个分支检出来用
    fs.rmSync(dir, { recursive: true, force: true });
    git(h.project, "worktree", "prune");
    git(h.project, "worktree", "add", "-q", path.join(h.root, "mine"), branch);
    await h.sessions.update(id, { archived: false });
    const text = h.notices(id).find((t) => /could not be recreated/.test(t));
    assert.match(text ?? "", /could not be recreated \(git: fatal: .*already /);
    assert.match(text ?? "", /works directly in the project folder/);
    assert.doesNotMatch(text ?? "", /base branch/);
    assert.equal(h.sessions.raw(id)?.cwd, undefined);
  } finally {
    await h.dispose();
  }
});
