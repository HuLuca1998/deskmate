import assert from "node:assert/strict";
import { test } from "node:test";
import { readChatEvent } from "../contract/chat/events.ts";
import { codex } from "./agents/codex.ts";
import { DirMissing, failure, launchEnv } from "./live-launch.ts";

test("出错记成哪一条：文件夹不在了单说；原因再长也读得回来（留头留尾），不整项丢掉", () => {
  const gone = failure(new DirMissing("/gone/dir"));
  assert.deepEqual(
    [gone.key, gone.detail],
    ["err.chat.dirMissing", "/gone/dir"],
  );
  const plain = failure(new Error("boom"));
  assert.deepEqual([plain.key, plain.detail], ["err.chat.agentFailed", "boom"]);
  // 收的一端（读回存盘、界面收推送）对超长的 detail 是整项不认：长的要先收短
  const long = failure(new Error(`HEAD ${"x".repeat(9000)} TAIL`));
  const back = readChatEvent(JSON.parse(JSON.stringify(long)));
  assert.equal(back?.type, "error");
  const detail = back?.type === "error" ? back.detail : undefined;
  assert.ok(detail, "原因还在");
  assert.ok(
    detail.startsWith("HEAD ") && detail.endsWith(" TAIL"),
    "头尾都留着",
  );
  assert.ok(detail.length <= 4000);
});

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
