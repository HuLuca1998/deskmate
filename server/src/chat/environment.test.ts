import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gitInfo, instructionFiles } from "./environment.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-env-"));
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });

test("刚 init、还没提交的仓库也认得分支", async () => {
  const dir = tmp();
  git(dir, "init", "-q", "-b", "trunk");
  assert.deepEqual(await gitInfo(dir), { branch: "trunk", worktree: false });
});

test("游离 HEAD 退回提交号；不是仓库给 undefined", async () => {
  const dir = tmp();
  git(dir, "init", "-q", "-b", "main");
  git(
    dir,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "a",
  );
  git(dir, "checkout", "-q", "--detach");
  const info = await gitInfo(dir);
  assert.match(info?.branch ?? "", /^[0-9a-f]{7,}$/);
  assert.equal(await gitInfo(tmp()), undefined);
});

test("工作树认得出来", async () => {
  const dir = tmp();
  git(dir, "init", "-q", "-b", "main");
  git(
    dir,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "a",
  );
  const wt = path.join(tmp(), "wt");
  git(dir, "worktree", "add", "-q", "-b", "side", wt);
  assert.deepEqual(await gitInfo(wt), { branch: "side", worktree: true });
});

test("只列存在的指令文件", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "AGENTS.md"), "");
  fs.writeFileSync(path.join(dir, "GEMINI.md"), "");
  assert.deepEqual(instructionFiles(dir), ["AGENTS.md", "GEMINI.md"]);
});
