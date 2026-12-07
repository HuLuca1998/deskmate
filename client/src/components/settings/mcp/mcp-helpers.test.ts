import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServerView, McpToolView } from "../../../../../server/src/contract/mcp.ts";
import {
  approvalMixed,
  consumeMcpFocus,
  focusMcpServer,
  formatMcpError,
  isUnpinnedRunner,
  matchesServerQuery,
  matchesToolQuery,
  parseArgsLines,
  parseKeyValues,
  subscribeMcpFocus,
} from "./mcp-helpers.ts";

const makeTool = (overrides: Partial<McpToolView> = {}): McpToolView => ({
  name: "list_issues",
  description: "List repository issues",
  exposedAs: "github__list_issues",
  enabled: true,
  effect: "read",
  approval: "ask",
  ...overrides,
});

test("isUnpinnedRunner：npx / uvx 没钉版本时返回 true，钉了版本或别的命令返回 false", () => {
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "npx", args: ["-y", "@example/github-mcp"], env: {} }),
    true,
    "带 scope 但没有 @数字 版本号仍算未钉版本",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "npx", args: ["-y", "@example/github-mcp@latest"], env: {} }),
    true,
    "@latest 不是钉死的版本号",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "npx", args: ["-y", "@example/github-mcp@1.4.2"], env: {} }),
    false,
    "钉死了版本号则不报警",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "/opt/homebrew/bin/uvx", args: ["mcp-server-fetch"], env: {} }),
    true,
    "带完整路径的 uvx 也认得出来",
  );
  assert.equal(isUnpinnedRunner({ kind: "stdio", command: "uvx", args: ["mcp-server-fetch@0.6.1"], env: {} }), false);
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "node", args: ["server.js"], env: {} }),
    false,
    "非 npx/uvx 命令不报警",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "http", url: "https://mcp.example.com/mcp", headers: {} }),
    false,
    "http 服务不报警",
  );
});

test("approvalMixed：只要有任一工具与服务整体策略不一致就返回 true", () => {
  assert.equal(approvalMixed({ approval: "ask", tools: [] }), false);
  assert.equal(approvalMixed({ approval: "ask", tools: [makeTool({ approval: "ask" })] }), false);
  assert.equal(
    approvalMixed({
      approval: "ask",
      tools: [makeTool({ name: "a", approval: "ask" }), makeTool({ name: "b", approval: "auto" })],
    }),
    true,
  );
});

test("formatMcpError：err. 开头按 messages 翻，其余原样保留", () => {
  const t = (key: string) => (key === "messages:err.mcp.secretMissing" ? "还有密钥没填。" : key);
  assert.deepEqual(formatMcpError("err.mcp.secretMissing", t), { text: "还有密钥没填。", raw: false });
  assert.deepEqual(formatMcpError("ENOENT: npx not found", t), { text: "ENOENT: npx not found", raw: true });
});

test("parseArgsLines 与 parseKeyValues：去掉空行空键，保留合法值", () => {
  assert.deepEqual(parseArgsLines(" -y \n\n @example/pkg@1.0.0 \r\n  "), ["-y", "@example/pkg@1.0.0"]);
  assert.deepEqual(
    parseKeyValues([
      { key: " TOKEN ", value: "secret" },
      { key: "   ", value: "ignored" },
      { key: "EMPTY_VAL", value: "" },
    ]),
    { TOKEN: "secret", EMPTY_VAL: "" },
  );
});

test("matchesToolQuery 与 matchesServerQuery：服务名、来源、目标地址或工具信息均可命中", () => {
  const tool = makeTool({ name: "search_code", title: "代码检索", description: "按关键字搜索代码" });
  assert.equal(matchesToolQuery(tool, ""), true);
  assert.equal(matchesToolQuery(tool, "代码"), true);
  assert.equal(matchesToolQuery(tool, "search_code"), true);
  assert.equal(matchesToolQuery(tool, "calendar"), false);

  const server: McpServerView = {
    id: "owner.github",
    source: { kind: "owner" },
    kind: "http",
    name: "GitHub",
    description: "仓库与议题",
    target: "https://mcp.github.example/mcp",
    enabled: true,
    approval: "ask",
    status: "ready",
    secrets: [],
    tools: [tool],
  };
  assert.equal(matchesServerQuery(server, "我加的", ""), true);
  assert.equal(matchesServerQuery(server, "我加的", "github"), true);
  assert.equal(matchesServerQuery(server, "我加的", "我加"), true);
  assert.equal(matchesServerQuery(server, "我加的", "代码检索"), true);
  assert.equal(matchesServerQuery(server, "我加的", "search_code"), true);
  assert.equal(matchesServerQuery(server, "我加的", "calendar"), false);
});

test("focusMcpServer：通知监听方且消费一次后清空", () => {
  let called = 0;
  const off = subscribeMcpFocus(() => {
    called += 1;
  });
  focusMcpServer("plugin:demo/tools");
  assert.equal(called, 1);
  assert.equal(consumeMcpFocus(), "plugin:demo/tools");
  assert.equal(consumeMcpFocus(), undefined);
  off();
  focusMcpServer("owner.a");
  assert.equal(called, 1);
  assert.equal(consumeMcpFocus(), "owner.a");
});
