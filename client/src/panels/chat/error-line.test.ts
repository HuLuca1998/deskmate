import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { errorLine } from "./chat-panels.ts";

/** 对话里出错的那一行（items.tsx 的 ErrorRow）：标题不把没填的占位符露给主人，细节露全了就不再给展开 */

const failed = (detail: string) => `agent 没能启动或回应：${detail}`;
const exited = () => "agent 进程退出了，下一句话会重新连上。";

test("词条带细节的：标题里填第一行；只有一行就不用展开，多行、太长的才给全文", () => {
  assert.deepEqual(errorLine(failed, "spawn codex-acp ENOENT"), {
    title: "agent 没能启动或回应：spawn codex-acp ENOENT",
    more: false,
  });
  assert.deepEqual(errorLine(failed, "Error: boom\n  at a.js:1\n"), {
    title: "agent 没能启动或回应：Error: boom",
    more: true,
  });
  const long = errorLine(failed, "x".repeat(500));
  assert.equal(long.more, true);
  assert.ok(long.title.endsWith("…") && long.title.length < 230, long.title);
});

test("没有细节：不剩半句带冒号的话，也没有可展开的", () => {
  for (const none of [undefined, "", "  \n "])
    assert.deepEqual(errorLine(failed, none), { title: "agent 没能启动或回应", more: false });
  assert.deepEqual(
    errorLine((d) => `The agent failed to start or respond: ${d}`, undefined),
    { title: "The agent failed to start or respond", more: false },
  );
});

test("词条不带细节的：标题照旧，细节放在下面展开", () => {
  assert.deepEqual(errorLine(exited, "exit 1"), { title: exited(), more: true });
  assert.deepEqual(errorLine(exited, undefined), { title: exited(), more: false });
});

test("会记进对话的出错词条只用 {{detail}} 这一个占位符（ErrorRow 只填得了它），中英都是", () => {
  // 服务端记进对话的出错键：chat/live.ts、chat/live-launch.ts 的 failure()
  const keys = ["agentFailed", "agentExited", "contextLost", "dirMissing"];
  for (const locale of ["zh-CN", "en-US"]) {
    const file = new URL(`../../i18n/locales/${locale}/messages.json`, import.meta.url);
    const chat = JSON.parse(fs.readFileSync(file, "utf8")).err.chat as Record<string, string>;
    for (const key of keys) {
      const text = chat[key];
      assert.equal(typeof text, "string", `${locale} 有 err.chat.${key}`);
      const holes = [...(text ?? "").matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
      assert.deepEqual(
        holes.filter((h) => h !== "detail"),
        [],
        `${locale} err.chat.${key}`,
      );
      // 填上之后一个占位符都不剩
      const said = errorLine((d) => (text ?? "").replaceAll("{{detail}}", d), "/gone/dir").title;
      assert.ok(!said.includes("{{"), said);
    }
  }
});
