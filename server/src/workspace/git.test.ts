import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { GitReader } from "./git.ts";
import { apiCode, fixture } from "./test-fixture.ts";

test("GitReader：真实仓库读操作、ref 校验、删除文件 diff", async (t) => {
  const f = fixture(t);
  f.init();
  f.write("file", "before\n");
  f.commit();
  const reader = new GitReader({});
  const r = await reader.repo(f.root);
  assert.equal(r.root, f.root);
  assert.equal(r.toplevel, f.root);
  assert.equal(r.gitDir, path.join(f.root, ".git"));
  assert.equal(r.linked, false);
  assert.equal((await reader.log(r))[0]?.subject, "initial");
  assert.equal((await reader.refs(r))[0]?.name, "main");
  assert.equal((await reader.worktrees(r))[0]?.path, f.root);
  assert.deepEqual(await reader.stashes(r), []);
  f.write("file", "after\n");
  assert.equal((await reader.status(r)).files[0]?.path, "file");
  assert.equal((await reader.numstat(r))[0]?.added, 1);
  assert.match((await reader.diff(r, "file")).patch, /-before\n\+after/);
  assert.equal((await reader.diff(r, "file", { maxBytes: 5 })).truncated, true);
  f.git("add", ".");
  assert.equal((await reader.numstat(r, { staged: true })).length, 1);
  assert.match(
    (await reader.diff(r, "file", { staged: true })).patch,
    /\+after/,
  );
  rmSync(path.join(f.root, "file"));
  assert.match((await reader.diff(r, "file")).patch, /deleted file/);
  for (const ref of ["-x", "bad ref", "x".repeat(201)])
    await assert.rejects(reader.log(r, { ref }), apiCode(40001, "ref"));
  assert.equal((await reader.log(r, { ref: "HEAD", skip: 1 })).length, 0);
  await assert.rejects(reader.diff(r, "../file"), apiCode(40005));
});
test("GitReader：子目录状态和 numstat 限制范围，仓库级操作拒绝", async (t) => {
  const f = fixture(t);
  f.init();
  mkdirSync(path.join(f.root, "sub"));
  f.write("outside", "a\n");
  f.write("sub/inside", "a\n");
  f.commit();
  f.write("outside", "b\n");
  f.write("sub/inside", "b\n");
  const reader = new GitReader({});
  const r = await reader.repo(path.join(f.root, "sub"));
  assert.equal(r.subdir, true);
  assert.deepEqual(
    (await reader.status(r)).files.map((x) => x.path),
    ["sub/inside"],
  );
  assert.deepEqual(
    (await reader.numstat(r)).map((x) => x.path),
    ["sub/inside"],
  );
  const diff = await reader.diff(r, "inside");
  assert.match(diff.patch, /sub\/inside/);
  assert.doesNotMatch(diff.patch, /outside/);
  for (const operation of [
    () => reader.log(r),
    () => reader.refs(r),
    () => reader.worktrees(r),
    () => reader.stashes(r),
  ])
    await assert.rejects(operation, apiCode(42205));
});
test("GitReader：链接工作树 gitDir 与 commonDir 分离，非仓库拒绝", async (t) => {
  const f = fixture(t);
  const other = fixture(t);
  f.init();
  f.write("a", "a");
  f.commit();
  const linked = path.join(other.root, "linked");
  f.git("worktree", "add", "-b", "linked", linked);
  const reader = new GitReader({});
  const r = await reader.repo(linked);
  assert.equal(r.linked, true);
  assert.equal(r.commonDir, path.join(f.root, ".git"));
  assert.notEqual(r.gitDir, r.commonDir);
  assert.equal((await reader.status(r)).branch.head, "linked");
  await assert.rejects(reader.repo(other.root), apiCode(42205));
});

test("GitReader：子目录单文件 diff 不包含同目录的另一个文件", async (t) => {
  const f = fixture(t);
  f.init();
  mkdirSync(path.join(f.root, "sub"));
  f.write("sub/first", "first-before\n");
  f.write("sub/second", "second-before\n");
  f.commit();
  f.write("sub/first", "first-after\n");
  f.write("sub/second", "second-after\n");
  const reader = new GitReader({});
  const r = await reader.repo(path.join(f.root, "sub"));
  const { patch } = await reader.diff(r, "first");
  assert.match(patch, /first-after/);
  assert.doesNotMatch(patch, /second/);
});
