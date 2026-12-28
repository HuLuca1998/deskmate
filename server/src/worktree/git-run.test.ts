import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { ApiError } from "../contract/api/errors.ts";
import { gitEnv, runGit } from "./git-run.ts";

/** 每个测试独占真实临时目录，失败时也清理。 */
function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "dm-ws-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.email=t@t",
        "-c",
        "user.name=t",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      {
        cwd: root,
        env: gitEnv(process.env),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  const write = (name: string, value: string | Buffer) =>
    writeFileSync(path.join(root, name), value);
  const init = () => {
    git("init", "-q", "-b", "main");
  };
  const commit = (message = "initial") => {
    git("add", ".");
    git("commit", "-qm", message);
  };
  return { root, git, write, init, commit };
}
/** 断言宿主错误码及可选字段。 */
function apiCode(code: number) {
  return (e: unknown) => e instanceof ApiError && e.def.code === code;
}

test("git 环境：清除全部 GIT_*，保留普通环境和用户配置", () => {
  const base = {
    PATH: "/bin",
    GIT_DIR: "/wrong",
    GIT_WORK_TREE: "/wrong",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    SSH_ASKPASS: "evil",
  };
  const env = gitEnv(base);
  assert.equal(env.GIT_DIR, undefined);
  assert.equal(env.GIT_CONFIG_COUNT, undefined);
  assert.equal(env.GIT_CONFIG_NOSYSTEM, undefined);
  assert.equal(env.GIT_CONFIG_GLOBAL, undefined);
  assert.equal(env.PATH, base.PATH);
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(env.SSH_ASKPASS, "/usr/bin/false");
  assert.equal(base.GIT_DIR, "/wrong");
});
test("git 环境：调用方 GIT_DIR 不得改变项目仓库", async (t) => {
  const f = fixture(t);
  f.init();
  f.write("own", "1");
  f.commit();
  const result = await runGit("query", ["rev-parse", "--show-toplevel"], {
    cwd: f.root,
    env: { ...process.env, GIT_DIR: "/somewhere/else" },
  });
  assert.equal(result.stdout.toString().trim(), f.root);
});
test("git 安全：仓库 fsmonitor 程序不会执行", async (t) => {
  const f = fixture(t);
  f.init();
  f.write("file", "a");
  f.commit();
  const marker = path.join(f.root, "marker");
  f.write("monitor", `#!/bin/sh\ntouch '${marker}'\nprintf 'token\\0'\n`);
  chmodSync(path.join(f.root, "monitor"), 0o755);
  f.git("config", "core.fsmonitor", path.join(f.root, "monitor"));
  await runGit("query", ["status", "--porcelain=v2"], { cwd: f.root });
  assert.equal(existsSync(marker), false, "core.fsmonitor 必须被禁用");
});
test("git 运行：超时、输出截断、stderr 末行和启动失败", async (t) => {
  const f = fixture(t);
  const fake = path.join(f.root, "fake-git");
  const script = (body: string) => {
    f.write("fake-git", `#!/bin/sh\n${body}\n`);
    chmodSync(fake, 0o755);
  };
  script("exec sleep 5");
  await assert.rejects(
    runGit("query", [], { cwd: f.root, git: fake, timeoutMs: 200 }),
    apiCode(50401),
  );
  script("printf '1234567890'");
  const result = await runGit("query", [], {
    cwd: f.root,
    git: fake,
    maxBytes: 5,
  });
  assert.equal(result.stdout.toString(), "12345");
  assert.equal(result.truncated, true);
  script("printf 'first\\nlast detail\\n\\n' >&2; exit 4");
  await assert.rejects(
    runGit("query", [], { cwd: f.root, git: fake }),
    (e) =>
      e instanceof ApiError &&
      e.def.code === 50211 &&
      e.params.detail === "last detail",
  );
  // 末行太长：留头留尾。git 的报错常是「fatal: 干什么 '<很长的路径>': 原因」，原因在最后
  const tail = ": Permission denied";
  script(
    `printf '${"x".repeat(20000)}\\nfatal: cannot create ${"y".repeat(300)}${tail}\\n' >&2; exit 1`,
  );
  await assert.rejects(
    runGit("query", [], { cwd: f.root, git: fake }),
    (e) =>
      e instanceof ApiError &&
      e.params.detail ===
        `fatal: cannot create ${"y".repeat(78)}…${"y".repeat(100 - tail.length)}${tail}`,
  );
  script("printf 'short and whole\\n' >&2; exit 1");
  await assert.rejects(
    runGit("query", [], { cwd: f.root, git: fake }),
    (e) => e instanceof ApiError && e.params.detail === "short and whole",
  );
  await assert.rejects(
    runGit("query", [], { cwd: f.root, git: `${fake}-missing` }),
    apiCode(50211),
  );
});
