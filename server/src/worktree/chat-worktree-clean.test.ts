import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openChatSpace } from "./chat-worktree.ts";
import { inspectChatSpace, removeChatSpace } from "./chat-worktree-clean.ts";

/**
 * 「干净才自动清」（adr-031 §5，product.md 第 147 条）用真 git 测：裸仓库当 origin，克隆当项目，
 * 从 main 开一个对话工作区，再造出各种情形看判断对不对。判错了要么丢主人的活，要么工作区越堆越多。
 */

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "-c",
      "init.defaultBranch=main",
      ...args,
    ],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

async function space() {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "clean-")),
  );
  const seed = path.join(root, "seed");
  fs.mkdirSync(seed);
  git(seed, "init", "-q");
  fs.writeFileSync(path.join(seed, "a.txt"), "1");
  git(seed, "add", "-A");
  git(seed, "commit", "-qm", "one");
  const origin = path.join(root, "origin.git");
  git(root, "clone", "-q", "--bare", seed, origin);
  const project = path.join(root, "project");
  git(root, "clone", "-q", origin, project);
  const dir = path.join(root, "spaces", "chat-1");
  const got = await openChatSpace(project, dir, "deskmate/chat-1", "main");
  assert.ok(got);
  const commit = (file: string, msg: string) => {
    fs.writeFileSync(path.join(dir, file), msg);
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", msg);
  };
  return { root, origin, project, dir, commit };
}

test("一个提交都没有：干净，删得掉（目录和分支都没了）", async () => {
  const s = await space();
  const r = await inspectChatSpace(s.project, s.dir, "main");
  assert.equal(r.state, "clean");
  assert.equal(r.branch, "deskmate/chat-1");
  assert.equal(await removeChatSpace(s.project, s.dir, r.branch, false), true);
  assert.equal(fs.existsSync(s.dir), false);
  assert.equal(git(s.project, "branch", "--list", "deskmate/chat-1"), "");
});

test("有没提交的改动（未跟踪的也算）：不干净，列出文件", async () => {
  const s = await space();
  fs.writeFileSync(path.join(s.dir, "new.txt"), "x");
  const r = await inspectChatSpace(s.project, s.dir, "main");
  assert.equal(r.state, "dirty");
  assert.deepEqual(r.changes, ["?? new.txt"]);
});

test("有没进 main 的提交：留着，列出提交；合进 origin/main 以后就干净了", async () => {
  const s = await space();
  s.commit("b.txt", "add b");
  const before = await inspectChatSpace(s.project, s.dir, "main");
  assert.equal(before.state, "unmerged");
  assert.deepEqual(before.commits, ["add b"]);
  // 合进远端的 main（快进推上去）
  git(s.dir, "push", "-q", "origin", "HEAD:main");
  const after = await inspectChatSpace(s.project, s.dir, "main");
  assert.equal(after.state, "clean");
  assert.deepEqual(after.commits, []);
});

/** 在远端把这个分支 squash 合进 main（另起一个克隆做），再删掉远端分支：PR 合并后的样子 */
function squashOnRemote(s: { root: string; origin: string }, branch: string) {
  const other = path.join(
    s.root,
    `merge-${Math.random().toString(36).slice(2)}`,
  );
  git(s.root, "clone", "-q", s.origin, other);
  git(other, "merge", "-q", "--squash", `origin/${branch}`);
  git(other, "commit", "-qm", "squashed");
  git(other, "push", "-q", "origin", "main");
  git(s.origin, "branch", "-D", branch);
}

test("squash 合并的 PR：推送过、远端分支被删了、改动也确实进了 main 才算合进；远端分支还在就留着", async () => {
  const s = await space();
  s.commit("c.txt", "add c");
  git(s.dir, "push", "-q", "-u", "origin", "deskmate/chat-1");
  assert.equal(
    (await inspectChatSpace(s.project, s.dir, "main")).state,
    "unmerged",
  );
  squashOnRemote(s, "deskmate/chat-1");
  assert.equal(
    (await inspectChatSpace(s.project, s.dir, "main")).state,
    "clean",
  );
});

test("PR 被关掉没合（远端分支删了、改动没进 main）：不当成合并了，留着", async () => {
  const s = await space();
  s.commit("c.txt", "add c");
  git(s.dir, "push", "-q", "-u", "origin", "deskmate/chat-1");
  git(s.origin, "branch", "-D", "deskmate/chat-1");
  const r = await inspectChatSpace(s.project, s.dir, "main");
  assert.equal(r.state, "unmerged");
  assert.deepEqual(r.commits, ["add c"]);
});

test("合并之后又在本地加了提交没推：那个提交还没进 main，留着", async () => {
  const s = await space();
  s.commit("c.txt", "add c");
  git(s.dir, "push", "-q", "-u", "origin", "deskmate/chat-1");
  squashOnRemote(s, "deskmate/chat-1");
  s.commit("d.txt", "one more after the merge");
  assert.equal(
    (await inspectChatSpace(s.project, s.dir, "main")).state,
    "unmerged",
  );
});

test("没推送过的提交不会被当成 squash 合并", async () => {
  const s = await space();
  s.commit("d.txt", "local only");
  assert.equal(
    (await inspectChatSpace(s.project, s.dir, "main")).state,
    "unmerged",
  );
});

test("目录已经没了：gone；不强删时脏的删不掉，强删删得掉", async () => {
  const s = await space();
  fs.writeFileSync(path.join(s.dir, "e.txt"), "x");
  assert.equal(
    await removeChatSpace(s.project, s.dir, "deskmate/chat-1", false),
    false,
  );
  assert.ok(fs.existsSync(s.dir));
  assert.equal(
    await removeChatSpace(s.project, s.dir, "deskmate/chat-1", true),
    true,
  );
  assert.equal(fs.existsSync(s.dir), false);
  assert.equal(
    (await inspectChatSpace(s.project, s.dir, "main")).state,
    "gone",
  );
});

test("基础分支不存在：查不了（failed），不当干净", async () => {
  const s = await space();
  assert.equal(
    (await inspectChatSpace(s.project, s.dir, "nope")).state,
    "failed",
  );
});

test("提交之后把 HEAD 分离到 main：记下的那个分支还有没合并的提交，不算干净；它的分支不会被删", async () => {
  const s = await space();
  s.commit("b.txt", "add b");
  git(s.dir, "switch", "-q", "--detach", "origin/main");
  // 只看 HEAD 是干净的（旧行为）：再带上记下的分支就查得出来
  assert.equal(
    (await inspectChatSpace(s.project, s.dir, "main")).state,
    "clean",
  );
  const r = await inspectChatSpace(
    s.project,
    s.dir,
    "main",
    true,
    "deskmate/chat-1",
  );
  assert.equal(r.state, "unmerged");
  assert.equal(r.branch, "deskmate/chat-1");
  assert.deepEqual(r.commits, ["add b"]);
  assert.ok(git(s.project, "branch", "--list", "deskmate/chat-1"), "分支还在");
});

test("记下的分支已经合进基础分支、工作区切到了别的分支：干净；删的是记下的那个，别的分支不动", async () => {
  const s = await space();
  git(s.project, "branch", "develop", "main");
  git(s.dir, "switch", "-q", "--detach", "origin/main");
  const r = await inspectChatSpace(
    s.project,
    s.dir,
    "main",
    true,
    "deskmate/chat-1",
  );
  assert.equal(r.state, "clean");
  assert.equal(
    await removeChatSpace(s.project, s.dir, "deskmate/chat-1", false),
    true,
  );
  assert.equal(git(s.project, "branch", "--list", "deskmate/chat-1"), "");
  assert.ok(
    git(s.project, "branch", "--list", "develop"),
    "主人自己的分支还在",
  );
});

test("要删的分支已经不在了（agent 自己改了名）：不算删失败", async () => {
  const s = await space();
  git(s.dir, "branch", "-m", "renamed");
  assert.equal(
    await removeChatSpace(s.project, s.dir, "deskmate/chat-1", false),
    true,
  );
  assert.ok(!fs.existsSync(s.dir));
});
