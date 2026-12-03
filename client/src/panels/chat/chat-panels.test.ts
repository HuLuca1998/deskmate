import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chatPanelId,
  formatTokenCount,
  isChatPanelId,
  relativeTimeParts,
  savedChatPanels,
  sessionIdFromPanel,
  sortConfigOptions,
  usagePercent,
} from "./chat-panels.ts";

test("chatPanelId / isChatPanelId / sessionIdFromPanel", () => {
  const id = chatPanelId("s-123");
  assert.equal(id, "chat:s-123");
  assert.equal(isChatPanelId(id), true);
  assert.equal(isChatPanelId("chat:"), false);
  assert.equal(isChatPanelId("home"), false);
  assert.equal(sessionIdFromPanel(id), "s-123");
  assert.equal(sessionIdFromPanel("home"), undefined);
});

test("savedChatPanels: 只挑出 chat:* 面板", () => {
  assert.deepEqual(savedChatPanels({ panels: { home: {}, menu: {}, "chat:a1": {}, "chat:": {}, pluginDemo: {} } }), [
    "chat:a1",
  ]);
  assert.deepEqual(savedChatPanels(null), []);
});

test("relativeTimeParts: 刚刚 / 分钟 / 小时 / 天", () => {
  const now = 1_700_000_000_000;
  assert.deepEqual(relativeTimeParts(now - 20_000, now), { key: "justNow" });
  assert.deepEqual(relativeTimeParts(now - 5 * 60_000, now), { key: "minutes", count: 5 });
  assert.deepEqual(relativeTimeParts(now - 3 * 3600_000, now), { key: "hours", count: 3 });
  assert.deepEqual(relativeTimeParts(now - 2 * 86_400_000, now), { key: "days", count: 2 });
});

test("sortConfigOptions: model / mode / thought_level 排在前面", () => {
  const sorted = sortConfigOptions([
    { id: "speed", name: "Speed", category: "speed", value: "fast", choices: [] },
    { id: "thought", name: "Thought", category: "thought_level", value: "high", choices: [] },
    { id: "mode", name: "Mode", category: "mode", value: "auto", choices: [] },
    { id: "model", name: "Model", category: "model", value: "gpt-5", choices: [] },
  ]);
  assert.deepEqual(
    sorted.map((o) => o.id),
    ["model", "mode", "thought", "speed"],
  );
});

test("formatTokenCount & usagePercent", () => {
  assert.equal(formatTokenCount(500), "500");
  assert.equal(formatTokenCount(32_400), "32.4k");
  assert.equal(formatTokenCount(200_000), "200k");
  assert.equal(formatTokenCount(1_250_000), "1.3M");
  assert.equal(usagePercent(50, 200), 25);
  assert.equal(usagePercent(300, 200), 100);
  assert.equal(usagePercent(10, 0), 0);
});
