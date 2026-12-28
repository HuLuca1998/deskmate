import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS } from "../agents/index.ts";
import { failure, launchEnv } from "../live-launch.ts";
import { CommandMissing, processLauncher } from "./process.ts";
import { loadAcp } from "./sdk.ts";

test("真起进程：压缩线并进登录 shell 里的 CODEX_CONFIG，不看 Deskmate 自己的环境", async () => {
  await loadAcp();
  const shell = { CODEX_CONFIG: '{"model":"x"}' };
  const launch = processLauncher(() => ({
    file: process.execPath,
    env: shell,
  }));
  const env = launchEnv(AGENTS.codex, {
    base: shell,
    project: { FOO: "1" },
    bridged: false,
    compactAt: 90_000,
  });
  // 退出时 stderr 的最后几行会交给 onExit
  const got = await new Promise<string>((done) =>
    launch(
      {
        command: AGENTS.codex.command,
        ...(env ? { env } : {}),
        args: [
          "-e",
          "console.error(process.env.FOO, process.env.CODEX_CONFIG)",
        ],
      },
      process.cwd(),
    ).onExit(done),
  );
  assert.equal(got, '1 {"model":"x","model_auto_compact_token_limit":90000}');
});

test("记着的那份命令已经不在了：不去起，抛 CommandMissing；记进对话的是「命令不在了」带命令名，不是带旧路径的 ENOENT", () => {
  const launch = processLauncher(() => ({
    file: "/nope/old-node/bin/codex-acp",
    env: {},
  }));
  let thrown: unknown;
  try {
    launch({ command: "codex-acp", args: [] }, process.cwd());
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown instanceof CommandMissing);
  const event = failure(thrown);
  assert.deepEqual(
    [event.key, event.detail],
    ["err.chat.commandMissing", "codex-acp"],
  );
  // 「环境」不认识的命令照旧交给 PATH 去找（不是绝对路径，不拦）
  assert.doesNotThrow(() => {
    processLauncher(() => undefined)(
      { command: process.execPath, args: ["-e", ""] },
      process.cwd(),
    ).kill();
  });
});
