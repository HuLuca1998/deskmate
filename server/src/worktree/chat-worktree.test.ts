import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { branchNameOk } from "../contract/chat/branch-name.ts";
import {
  isRepo,
  listBranches,
  openChatSpace,
  remoteDefault,
  renameChatBranch,
} from "./chat-worktree.ts";

/**
 * 主对话的工作区（adr-031 §3、§4）用真 git 测：一个裸仓库当 origin，一个克隆当项目。
 * 关心的是：从远端最新的基础分支开、不跟踪基础分支、远端默认分支读得对、开不出来不乱来。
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

/** origin（裸仓库，默认分支 main，另有 develop）和克隆出来的项目 */
function repos() {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "chatwt-")),
  );
  const origin = path.join(root, "origin.git");
  const seed = path.join(root, "seed");
  fs.mkdirSync(seed);
  git(seed, "init", "-q");
  fs.writeFileSync(path.join(seed, "a.txt"), "1");
  git(seed, "add", "-A");
  git(seed, "commit", "-qm", "one");
  git(seed, "branch", "develop");
  git(root, "clone", "-q", "--bare", seed, origin);
  const project = path.join(root, "project");
  git(root, "clone", "-q", origin, project);
  return { root, origin, seed, project };
}

test("分支名：常见写法能过；空的、以 - 开头、带 .. 的、以 .lock 结尾的不行", () => {
  for (const ok of ["main", "feature/x-1", "release/1.2", "deskmate/chat-ab12"])
    assert.ok(branchNameOk(ok), ok);
  for (const bad of [
    "",
    "-x",
    "a..b",
    "x.lock",
    "a//b",
    "/a",
    "a/",
    "a b",
    "a~1",
    3,
  ])
    assert.equal(branchNameOk(bad), false, String(bad));
});

test("远端默认分支、分支清单：认 origin/HEAD，本地和远端的合在一起去重", async () => {
  const { project, root } = repos();
  assert.equal(await isRepo(project), true);
  assert.equal(await isRepo(root), false);
  assert.equal(await remoteDefault(project), "main");
  assert.deepEqual(await listBranches(project), ["develop", "main"]);
});

test("没有 origin 的仓库：基础分支就是当前所在的分支", async () => {
  const { seed } = repos();
  git(seed, "checkout", "-q", "develop");
  assert.equal(await remoteDefault(seed), "develop");
});

test("开工作区：先拉远端，从 origin 上最新的基础分支开；新分支不跟踪基础分支", async () => {
  const { root, seed, origin, project } = repos();
  // 远端多了一个提交，项目这边还没拉
  fs.writeFileSync(path.join(seed, "b.txt"), "2");
  git(seed, "add", "-A");
  git(seed, "commit", "-qm", "two");
  git(seed, "push", "-q", origin, "main");
  const newest = git(seed, "rev-parse", "HEAD");
  const dir = path.join(root, "spaces", "p1", "chat-1");
  const got = await openChatSpace(project, dir, "deskmate/chat-1", "main");
  assert.deepEqual(got, { dir, branch: "deskmate/chat-1", base: "main" });
  assert.equal(git(dir, "rev-parse", "HEAD"), newest);
  assert.equal(
    git(dir, "rev-parse", "--abbrev-ref", "HEAD"),
    "deskmate/chat-1",
  );
  // 没有上游：git push 不会推到 main 上
  assert.throws(() => git(dir, "rev-parse", "--abbrev-ref", "@{upstream}"));
  // 项目目录自己没被动
  assert.equal(git(project, "rev-parse", "--abbrev-ref", "HEAD"), "main");
});

test("开不出来：抛错带原因——基础分支找不到的才提基础分支，别的带 git 自己报的那一行；不留半截目录", async () => {
  const { root, project } = repos();
  const dir = (n: string) => path.join(root, "spaces", n);
  await assert.rejects(
    openChatSpace(project, dir("a"), "deskmate/a", "nope"),
    /^Error: base branch "nope" was not found/,
  );
  assert.equal(fs.existsSync(dir("a")), false);
  assert.ok(await openChatSpace(project, dir("b"), "deskmate/b", "develop"));
  // 分支被另一个工作区占着：git 的原话带回来，和基础分支没关系就不提它
  await assert.rejects(
    openChatSpace(project, dir("c"), "deskmate/b", "main"),
    (err: Error) => {
      assert.match(err.message, /^git: fatal: .*deskmate\/b.* already /);
      assert.doesNotMatch(err.message, /base branch/);
      return true;
    },
  );
  assert.equal(fs.existsSync(dir("c")), false);
  await assert.rejects(
    openChatSpace(project, dir("d"), "-bad", "main"),
    /^Error: "-bad" is not a valid branch name/,
  );
  await assert.rejects(
    openChatSpace(project, dir("e"), "deskmate/e", "a..b"),
    /^Error: "a\.\.b" is not a valid branch name/,
  );
});

test("换分支名：工作区里换得了；重名就不换", async () => {
  const { root, project } = repos();
  const dir = path.join(root, "spaces", "x");
  await openChatSpace(project, dir, "deskmate/chat-x", "main");
  assert.equal(
    await renameChatBranch(dir, "deskmate/chat-x", "deskmate/fix-login-ab12"),
    "deskmate/fix-login-ab12",
  );
  assert.equal(
    git(dir, "rev-parse", "--abbrev-ref", "HEAD"),
    "deskmate/fix-login-ab12",
  );
  assert.equal(
    await renameChatBranch(dir, "deskmate/fix-login-ab12", "main"),
    undefined,
  );
});

test("重开：目录是被直接删掉的（没经 git，登记还在）也接得上原来的分支，不落到主检出", async () => {
  const { root, project } = repos();
  const dir = path.join(root, "spaces", "p1", "chat-7");
  assert.ok(await openChatSpace(project, dir, "deskmate/chat-7", "main"));
  fs.writeFileSync(path.join(dir, "wip.txt"), "x");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "work in progress");
  const mine = git(dir, "rev-parse", "HEAD");
  // 主人腾磁盘：直接删目录。git 那边的登记还留着
  fs.rmSync(dir, { recursive: true, force: true });
  assert.match(git(project, "worktree", "list"), /chat-7/, "登记还在");
  const again = await openChatSpace(project, dir, "deskmate/chat-7", "main");
  assert.deepEqual(again, { dir, branch: "deskmate/chat-7", base: "main" });
  assert.equal(git(dir, "rev-parse", "HEAD"), mine, "原来的提交还在");
});

test("重开：目录清掉了、分支还在，就接上原来的分支，上面没合回去的提交跟着回来", async () => {
  const { root, project } = repos();
  const dir = path.join(root, "spaces", "p1", "chat-9");
  assert.ok(await openChatSpace(project, dir, "deskmate/chat-9", "main"));
  fs.writeFileSync(path.join(dir, "wip.txt"), "x");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "work in progress");
  const mine = git(dir, "rev-parse", "HEAD");
  git(project, "worktree", "remove", "--force", dir);
  assert.equal(fs.existsSync(dir), false);
  const again = await openChatSpace(project, dir, "deskmate/chat-9", "main");
  assert.deepEqual(again, { dir, branch: "deskmate/chat-9", base: "main" });
  assert.equal(git(dir, "rev-parse", "HEAD"), mine, "原来的提交还在");
});
