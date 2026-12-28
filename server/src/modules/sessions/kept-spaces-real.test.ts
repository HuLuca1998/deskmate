import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git, realSpaces } from "../../testing/real-spaces.ts";

/**
 * 项目设置里「留着的工作区」（adr-031 §5、补记 2026-12-28），真装配、真 git：
 * - 点了删除就得删得掉：git 那头删不了的（仓库里已经没有这个工作区的登记、项目的文件夹挪走了），
 *   以前接口照回成功和原清单，那一行永远删不掉。
 */

/** 开一个对话、在它的工作区里留一个没提交的文件、归档：工作区不干净，留着 */
async function keptOne(h: Awaited<ReturnType<typeof realSpaces>>) {
  const { id, dir } = await h.open();
  fs.writeFileSync(path.join(dir, "wip.txt"), "x");
  await h.sessions.update(id, { archived: true });
  assert.ok(fs.existsSync(dir), "不干净：留着");
  return { id, dir, branch: h.sessions.raw(id)?.branch ?? "" };
}

test("删除留着的：仓库里已经没有这个工作区的登记（项目重新克隆过），照样删得掉，分支一起删", async () => {
  const h = await realSpaces();
  try {
    const { dir, branch } = await keptOne(h);
    fs.rmSync(path.join(h.project, ".git", "worktrees"), { recursive: true });
    assert.throws(
      () => git(h.project, "worktree", "remove", "--force", dir),
      /is not a working tree/,
      "git 自己删不了它",
    );
    assert.deepEqual(
      (await h.sessions.keptSpaces(h.pid)).map((k) => k.dir),
      [dir],
    );
    assert.deepEqual(await h.sessions.deleteKeptSpace(h.pid, dir), []);
    assert.equal(fs.existsSync(dir), false);
    assert.equal(git(h.project, "branch", "--list", branch), "");
  } finally {
    await h.dispose();
  }
});

test("删除留着的：项目的文件夹挪走了，照样删得掉", async () => {
  const h = await realSpaces();
  try {
    const { id, dir } = await keptOne(h);
    fs.renameSync(h.project, `${h.project}-moved`);
    const list = await h.sessions.keptSpaces(h.pid);
    assert.deepEqual(
      list.map((k) => [k.dir, k.session, k.state]),
      [[dir, id, "failed"]],
      "还列着，标成查不了",
    );
    assert.deepEqual(await h.sessions.deleteKeptSpace(h.pid, dir), []);
    assert.equal(fs.existsSync(dir), false);
  } finally {
    await h.dispose();
  }
});

test("删除留着的：目录真删不掉（没权限）就报错带路径，不装作删了；能删了再点就删掉", {
  skip: process.getuid?.() === 0 && "root 不受目录权限限制",
}, async () => {
  const h = await realSpaces();
  const { dir } = await keptOne(h);
  const parent = path.dirname(dir);
  try {
    fs.chmodSync(parent, 0o555);
    await assert.rejects(
      h.sessions.deleteKeptSpace(h.pid, dir),
      (err: unknown) => {
        const e = err as { def?: { code: number; key: string } } & {
          params?: unknown;
        };
        assert.equal(e.def?.key, "err.chat.spaceNotRemoved");
        assert.equal(e.def?.code, 50215);
        assert.deepEqual(e.params, { path: dir });
        return true;
      },
    );
    assert.ok(fs.existsSync(dir));
    fs.chmodSync(parent, 0o755);
    assert.deepEqual(await h.sessions.deleteKeptSpace(h.pid, dir), []);
    assert.equal(fs.existsSync(dir), false);
  } finally {
    fs.chmodSync(parent, 0o755);
    await h.dispose();
  }
});
