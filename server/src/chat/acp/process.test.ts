import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS } from "../agents/index.ts";
import { agentCommand } from "../start.ts";
import { processLauncher } from "./process.ts";
import { loadAcp } from "./sdk.ts";

test("真起进程：压缩线并进登录 shell 里的 CODEX_CONFIG，不看 Deskmate 自己的环境", async () => {
  await loadAcp();
  const launch = processLauncher(() => ({
    file: process.execPath,
    env: { CODEX_CONFIG: '{"model":"x"}' },
  }));
  const spec = agentCommand(AGENTS.codex, {
    project: { FOO: "1" },
    line: 90_000,
    noNative: false,
  });
  // 退出时 stderr 的最后几行会交给 onExit
  const got = await new Promise<string>((done) =>
    launch(
      {
        ...spec,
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
