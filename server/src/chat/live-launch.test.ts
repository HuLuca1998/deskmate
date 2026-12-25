import assert from "node:assert/strict";
import { test } from "node:test";
import { codex } from "./agents/codex.ts";
import { launchEnv } from "./live-launch.ts";

test("起 codex 多带的环境：在主人 shell 里那份 CODEX_CONFIG 上并，不把主人自己的设置顶掉", () => {
  const mine = JSON.stringify({ model: "mine", agents: { max: 2 } });
  const env = launchEnv(codex, {
    base: { CODEX_CONFIG: mine, PATH: "/usr/bin" },
    project: { API_BASE: "http://x" },
    bridged: true,
    compactAt: 120_000,
  });
  assert.equal(env?.API_BASE, "http://x");
  assert.equal(env?.PATH, undefined, "底不重复放进去，只放多带的");
  assert.deepEqual(JSON.parse(env?.CODEX_CONFIG ?? "{}"), {
    model: "mine",
    agents: { max: 2, enabled: false },
    model_auto_compact_token_limit: 120_000,
  });
  assert.equal(
    launchEnv(codex, {
      base: {},
      project: undefined,
      bridged: false,
      compactAt: undefined,
    }),
    undefined,
    "没有要多带的就不带",
  );
});
