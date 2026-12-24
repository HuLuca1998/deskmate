import assert from "node:assert/strict";
import { test } from "node:test";
import { COMPACT_KEY } from "../../contract/chat/compact.ts";
import { setup, until } from "./harness.test.ts";

const LINE = 100_000;

test("主人只在 shell 里、项目环境变量里写的 CODEX_CONFIG：并进去，不冲掉", async () => {
  const base = JSON.stringify({ model: "x" });
  for (const from of ["shell", "project"] as const) {
    const h = setup(
      undefined,
      undefined,
      undefined,
      undefined,
      () => ({}),
      async (): Promise<Record<string, string>> =>
        from === "project" ? { CODEX_CONFIG: base } : {},
    );
    if (from === "shell") h.agents.shell.CODEX_CONFIG = base;
    const p = await h.projects.add();
    assert.ok(p);
    await h.sessions.create(p.id, "codex", {
      chosen: { [COMPACT_KEY]: String(LINE) },
    });
    const env = await until(() => h.agents.seen.env[0]);
    assert.deepEqual(JSON.parse(env?.CODEX_CONFIG ?? ""), {
      model: "x",
      agents: { enabled: false },
      model_auto_compact_token_limit: LINE,
    });
  }
});
