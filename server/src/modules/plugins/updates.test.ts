import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readPluginUpdates } from "../../contract/plugins/updates.ts";
import { pickRemoteCommit, systemGit } from "../../plugins/git.ts";
import { checkUpdates } from "./updates.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

test("ls-remote 输出：没给 ref 看 HEAD；给了先认分支，再认附注 tag 剥出来的提交", () => {
  const out = [
    `${A}\tHEAD`,
    `${B}\trefs/heads/v1`,
    `${C}\trefs/tags/v1`,
    `${A}\trefs/tags/v1^{}`,
  ].join("\n");
  assert.equal(pickRemoteCommit(out, undefined), A);
  assert.equal(
    pickRemoteCommit(out, "v1"),
    B,
    "同名时分支优先，和 git clone --branch 一致",
  );
  const tagsOnly = [
    `${C}\trefs/tags/v2`,
    `${A}\trefs/tags/v2^{}`,
    `${B}\trefs/tags/v3`,
  ].join("\n");
  assert.equal(pickRemoteCommit(tagsOnly, "v2"), A, "附注 tag 取 ^{} 那一行");
  assert.equal(pickRemoteCommit(tagsOnly, "v3"), B, "轻量 tag 直接用");
  assert.equal(pickRemoteCommit(tagsOnly, "nope"), undefined);
  assert.equal(
    pickRemoteCommit("garbage\tHEAD\n", undefined),
    undefined,
    "提交号不像样的不认",
  );
});

test("查更新：并发问、按原顺序回；一个没问到只在它那一项带 error", async () => {
  let running = 0;
  let peak = 0;
  const got = await checkUpdates(
    [
      { id: "a", source: "s-a", commit: A },
      { id: "b", source: "s-b", ref: "main", commit: B },
      { id: "c", source: "s-c", commit: C },
      { id: "d", source: "s-d", commit: A },
      { id: "e", source: "s-e", commit: A },
    ],
    async (source, ref) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      if (source === "s-c") throw new Error("could not read from remote");
      if (source === "s-b") assert.equal(ref, "main", "按装时的 ref 问");
      return source === "s-a" ? A : C;
    },
  );
  assert.deepEqual(
    got.map((g) => [g.id, g.hasUpdate, g.error ?? null]),
    [
      ["a", false, null],
      ["b", true, null],
      ["c", false, "could not read from remote"],
      ["d", true, null],
      ["e", true, null],
    ],
  );
  assert.ok(peak > 1 && peak <= 4, `同时最多 4 个，实际 ${peak}`);
  assert.deepEqual(await checkUpdates([], async () => A), []);
});

test("收的一端：坏项丢掉、hasUpdate 自己算，不信对面给的", () => {
  assert.deepEqual(
    readPluginUpdates([
      { id: "ok", commit: A, latest: B, hasUpdate: false },
      { id: "same", commit: A, latest: A, hasUpdate: true },
      { id: "err", commit: A, error: "x".repeat(500) },
      { id: "Bad Id", commit: A },
      { id: "short", commit: "abc" },
      { id: "ok", commit: A, latest: C },
      "junk",
    ]).map((u) => [u.id, u.hasUpdate, u.error?.length ?? 0]),
    [
      ["ok", true, 0],
      ["same", false, 0],
      ["err", false, 200],
    ],
  );
  assert.deepEqual(readPluginUpdates({}), []);
});

test("真 git：对着本地仓库问到的就是克隆下来会装的那个提交（默认分支、分支、附注 tag）", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-head-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: dir },
    )
      .toString()
      .trim();
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(dir, "a"), "1");
  git("add", "a");
  git("commit", "-q", "-m", "one");
  const first = git("rev-parse", "HEAD");
  git("tag", "-a", "v1", "-m", "v1");
  fs.writeFileSync(path.join(dir, "a"), "2");
  git("commit", "-q", "-am", "two");
  const second = git("rev-parse", "HEAD");
  const head = systemGit.head;
  assert.ok(head);
  assert.equal(await head(dir, undefined), second);
  assert.equal(await head(dir, "main"), second);
  assert.equal(
    await head(dir, "v1"),
    first,
    "附注 tag 剥到提交，不是 tag 对象",
  );
  await assert.rejects(head(dir, "missing"), /ref not found/);
});
