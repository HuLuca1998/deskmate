import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { errorLine, replyEnds, stopsAfterError, turnFailed } from "./chat-panels.ts";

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
  const keys = ["agentFailed", "agentExited", "contextLost", "dirMissing", "commandMissing", "startTimeout"];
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

test("上一轮是不是出错收场：只认最后一条是 error 的 stop", () => {
  assert.equal(turnFailed([{ kind: "user" }, { kind: "error" }, { kind: "stop", stop: "error" }]), true);
  assert.equal(turnFailed([{ kind: "stop", stop: "cancelled" }]), false, "主人点的停不算");
  assert.equal(
    turnFailed([{ kind: "stop", stop: "error" }, { kind: "user" }, { kind: "text" }]),
    false,
    "后来又正常说过话",
  );
  assert.equal(turnFailed([]), false);
  assert.equal(turnFailed(undefined), false);
});

test("replyEnds：Deskmate 的通知叫起来的那段回答不挂「重试」（没有主人的原话可重发）", () => {
  const items = [
    { kind: "user", key: "u1", text: "做 X" },
    { kind: "text", key: "a" },
    { kind: "notice", key: "n1", text: "helper finished" },
    { kind: "text", key: "b" },
  ];
  const ends = replyEnds(items, false);
  assert.deepEqual([...ends.keys()], ["a", "b"]);
  assert.equal(ends.get("a")?.text, "做 X");
  assert.equal(ends.get("b"), undefined, "通知之后的回答不带那句更早的话");
});

test("没正常结束的一轮：「重试」挂在那条 stop 上，前面那段正文只留「复制」；通知叫起来的不带原话", () => {
  const items = [
    { kind: "user", key: "u1", text: "做 X" },
    { kind: "text", key: "a" },
    { kind: "stop", key: "s1", stop: "cancelled" },
    { kind: "user", key: "u2", text: "做 Y" },
    { kind: "error", key: "e1" },
    { kind: "stop", key: "s2", stop: "error" },
    { kind: "notice", key: "n1", text: "helper finished" },
    { kind: "stop", key: "s3", stop: "cancelled" },
  ];
  const ends = replyEnds(items, false);
  assert.deepEqual([...ends.keys()], ["a", "s1", "s2", "s3"]);
  assert.equal(ends.get("a"), undefined, "正文只留复制");
  assert.equal(ends.get("s1")?.text, "做 X");
  assert.equal(ends.get("s2")?.text, "做 Y", "一个字没回的出错轮也能重试");
  assert.equal(ends.get("s3"), undefined);
  // 紧跟在出错提示后面的那条不再重复一句话；被停下的照常说「已停止」
  assert.deepEqual([...stopsAfterError(items)], ["s2"]);
});
