import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { gitInfo } from "../chat/environment.ts";
import { ProjectFiles } from "../chat/project-files.ts";
import { childEnv, setChildEnv } from "../env/child-env.ts";
import { fingerprint } from "../modules/goals/probe.ts";
import { systemGit } from "../plugins/git.ts";
import { runGit } from "./git-run.ts";

/**
 * Deskmate 自己跑 git 用主人 shell 的那份环境（adr-018 §1、补记 2026-12-28），和 agent、MCP 下游、插件进程同一份。
 * 以前是裸 `git` 加 app 自己的环境：从程序坞启动时 PATH 只有系统的几个目录，git 只装在 Homebrew 里的机器上
 * 会打到 /usr/bin/git 的空壳（没装 Xcode 命令行工具时它只弹安装提示）。
 * 那种机器这里造不出来，测的是：登记一份子进程环境，PATH 最前面放一个假 git，五处调用起的都是它、拿到的是登记的那份。
 */

const MARK = "from-owner-shell";

/** 登记一份环境：PATH 最前面是一个假 git（记下自己拿到的环境再转给真的 git），外加一个只有这份环境里才有的变量 */
function ownerShell(t: TestContext) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "gitenv-")),
  );
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  // 一次调用记一个文件（按进程号）：有几处是几条 git 并行跑的，往同一个文件里追加会写串
  const log = path.join(root, "calls");
  fs.mkdirSync(log);
  const real = execFileSync("/bin/sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim();
  fs.writeFileSync(
    path.join(bin, "git"),
    `#!/bin/sh\nprintf '%s\\t%s' "$DESKMATE_TEST_SHELL_MARK" "$PATH" > "${log}/$$"\nexec "${real}" "$@"\n`,
    { mode: 0o755 },
  );
  const repo = path.join(root, "repo");
  fs.mkdirSync(repo);
  const git = (...args: string[]) =>
    execFileSync(real, ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd: repo,
      stdio: "ignore",
    });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, "a.txt"), "1");
  git("add", "-A");
  git("-c", "commit.gpgsign=false", "commit", "-qm", "one");
  const before = childEnv();
  const wanted = `${bin}${path.delimiter}${before.PATH ?? ""}`;
  setChildEnv({ ...before, PATH: wanted, DESKMATE_TEST_SHELL_MARK: MARK });
  t.after(() => {
    setChildEnv(before);
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    repo,
    /** 从上次取之后，假 git 被叫了几次；每次拿到的都得是登记的那份环境 */
    calls(): number {
      const files = fs.readdirSync(log).map((name) => path.join(log, name));
      for (const file of files) {
        assert.equal(fs.readFileSync(file, "utf8"), `${MARK}\t${wanted}`);
        fs.rmSync(file);
      }
      return files.length;
    },
  };
}

test("开关工作区的 git（runGit）：按登记的子进程环境的 PATH 找 git；显式给了环境的照旧用给的", async (t) => {
  const h = ownerShell(t);
  const got = await runGit("query", ["rev-parse", "--is-inside-work-tree"], {
    cwd: h.repo,
  });
  assert.equal(got.stdout.toString().trim(), "true");
  assert.equal(h.calls(), 1);
  await runGit("query", ["rev-parse", "HEAD"], {
    cwd: h.repo,
    env: process.env,
  });
  assert.equal(h.calls(), 0, "给了环境：没走登记的那份");
});

test("环境信息、@ 文件列表、目标的工作区指纹、拉插件：起的都是登记的环境里的 git", async (t) => {
  const h = ownerShell(t);
  assert.deepEqual(await gitInfo(h.repo), { branch: "main", worktree: false });
  assert.ok(h.calls() > 0, "环境信息（chat/environment.ts）");

  const hits = await new ProjectFiles().search(h.repo, "");
  assert.deepEqual(hits, [{ path: "a.txt" }]);
  assert.ok(h.calls() > 0, "@ 文件列表（chat/project-files.ts）");

  assert.match(await fingerprint(h.repo), /^[0-9a-f]{16,}$/);
  assert.ok(h.calls() > 0, "工作区指纹（modules/goals/probe.ts）");

  const head = await systemGit.head?.(h.repo, undefined);
  assert.match(head ?? "", /^[0-9a-f]{40}$/);
  assert.ok(h.calls() > 0, "查插件更新（plugins/git.ts）");
  const dest = path.join(h.root, "cloned");
  assert.equal(
    await systemGit.clone(`file://${h.repo}`, undefined, dest),
    head,
  );
  assert.ok(h.calls() > 0, "拉插件（plugins/git.ts）");
});
