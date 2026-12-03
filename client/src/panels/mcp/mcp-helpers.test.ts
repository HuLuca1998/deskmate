import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServerView, McpToolView } from "../../../../server/src/contract/mcp.ts";
import {
  approvalMixed,
  consumeMcpFocus,
  focusMcpServer,
  formatMcpError,
  isUnpinnedRunner,
  matchesServerQuery,
  parseArgsLines,
  parseKeyValues,
  subscribeMcpFocus,
} from "./mcp-helpers.ts";

const makeTool = (overrides: Partial<McpToolView> = {}): McpToolView => ({
  name: "list_issues",
  description: "List GitHub issues",
  enabled: true,
  effect: "read",
  approval: "ask",
  exposedAs: "github__list_issues",
  ...overrides,
});

test("isUnpinnedRunner：识别 npx / uvx 是否钉住 @数字 版本", () => {
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "npx", args: ["-y", "@example/github-mcp"], env: {} }),
    true,
    "scoped 包未带版本号应提示",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "npx", args: ["-y", "@example/github-mcp@latest"], env: {} }),
    true,
    "@latest 不是 @数字 版本号应提示",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "npx", args: ["-y", "@example/github-mcp@1.4.2"], env: {} }),
    false,
    "钉住 @1.4.2 不提示",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "/opt/homebrew/bin/uvx", args: ["mcp-server-fetch"], env: {} }),
    true,
    "带路径的 uvx 未钉版本应提示",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "uvx", args: ["mcp-server-fetch@0.6.1"], env: {} }),
    false,
    "uvx 钉住版本不提示",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "stdio", command: "node", args: ["server.js"], env: {} }),
    false,
    "非 npx/uvx 命令不提示",
  );
  assert.equal(
    isUnpinnedRunner({ kind: "http", url: "https://mcp.example.com/mcp", headers: {} }),
    false,
    "http 服务不提示",
  );
});

test("approvalMixed：有工具和服务默认值不同才算混设", () => {
  assert.equal(approvalMixed({ approval: "ask", tools: [] }), false);
  assert.equal(approvalMixed({ approval: "auto", tools: [makeTool({ approval: "auto" })] }), false);
  assert.equal(
    approvalMixed({
      approval: "ask",
      tools: [makeTool({ approval: "ask" }), makeTool({ name: "b", approval: "auto" })],
    }),
    true,
  );
});

test("formatMcpError：err. 开头按 messages 翻，其余原样保留", () => {
  const t = (key: string) => (key === "messages:err.mcp.secretMissing" ? "还有密钥没填。" : key);
  assert.deepEqual(formatMcpError("err.mcp.secretMissing", t), { text: "还有密钥没填。", raw: false });
  assert.deepEqual(formatMcpError("ENOENT: npx not found", t), { text: "ENOENT: npx not found", raw: true });
});

test("parseArgsLines 与 parseKeyValues：按行拆参数并保留空值环境变量", () => {
  assert.deepEqual(parseArgsLines(" -y \n\n  @pkg/demo@1.0.0 \r\n /tmp/my folder "), [
    "-y",
    "@pkg/demo@1.0.0",
    "/tmp/my folder",
  ]);
  assert.deepEqual(
    parseKeyValues([
      { key: " TOKEN ", value: "abc" },
      { key: "", value: "ignored" },
      { key: "FLAG", value: "" },
    ]),
    { TOKEN: "abc", FLAG: "" },
  );
});

test("matchesServerQuery：按服务信息、来源或工具名筛选", () => {
  const server: McpServerView = {
    id: "owner/gh",
    name: "GitHub",
    description: "Manage repositories",
    source: { kind: "owner" },
    kind: "stdio",
    target: "npx -y @example/gh@1.0.0",
    enabled: true,
    approval: "ask",
    status: "ready",
    secrets: [],
    tools: [makeTool({ title: "Create Issue", name: "create_issue", exposedAs: "gh__create_issue" })],
  };
  assert.equal(matchesServerQuery(server, "我加的", ""), true);
  assert.equal(matchesServerQuery(server, "我加的", "github"), true);
  assert.equal(matchesServerQuery(server, "我加的", "我加的"), true);
  assert.equal(matchesServerQuery(server, "我加的", "create issue"), true);
  assert.equal(matchesServerQuery(server, "我加的", "gh__create_issue"), true);
  assert.equal(matchesServerQuery(server, "我加的", "weather"), false);
});

test("focusMcpServer：通知监听方且消费一次后清空", () => {
  let called = 0;
  const off = subscribeMcpFocus(() => {
    called++;
  });
  focusMcpServer("plugin:demo/tools");
  assert.equal(called, 1);
  assert.equal(consumeMcpFocus(), "plugin:demo/tools");
  assert.equal(consumeMcpFocus(), undefined);
  off();
});
