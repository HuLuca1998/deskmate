import assert from "node:assert/strict";
import test from "node:test";
import { placeholderManifest, type StagedPlugin } from "../../../../../server/src/contract/plugins/info.ts";
import { stagedUpgradeDiff } from "./plugin-staged-diff.ts";

function makeStaged(overrides: Partial<StagedPlugin> = {}): StagedPlugin {
  const manifest = placeholderManifest("demo-plugin");
  return {
    token: "tok_12345678",
    source: "/tmp/demo-plugin",
    commit: "a".repeat(40),
    manifest: {
      ...manifest,
      permissions: { ...manifest.permissions, tools: true },
      mcp: [
        {
          id: "status",
          name: "Status MCP",
          description: "",
          transport: { kind: "http", url: "https://mcp.example.com/status", headers: {} },
        },
        {
          id: "docs",
          name: "Docs MCP",
          description: "Docs server",
          transport: { kind: "stdio", command: "node", args: ["server.js"], env: {} },
        },
      ],
    },
    ...overrides,
  };
}

test("fresh install has no upgrade diff highlights", () => {
  const diff = stagedUpgradeDiff(makeStaged());
  assert.equal(diff.moreAsked, false);
  assert.equal(diff.addedTools, false);
  assert.equal(diff.addedContext, false);
  assert.equal(diff.addedFreeTools.size, 0);
  assert.equal(diff.grewDataQuota, false);
  assert.equal(diff.changedMcp.size, 0);
  assert.deepEqual(diff.removedMcp, []);
});

test("upgrade marks added tools and only the changed MCP entry", () => {
  const diff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedTools: true,
        mcpChanged: ["docs"],
      },
    }),
  );
  assert.equal(diff.moreAsked, true);
  assert.equal(diff.addedTools, true);
  assert.equal(diff.addedContext, false);
  assert.equal(diff.addedFreeTools.size, 0);
  assert.equal(diff.grewDataQuota, false);
  assert.equal(diff.changedMcp.has("docs"), true);
  assert.equal(diff.changedMcp.has("status"), false);
  assert.deepEqual(diff.removedMcp, []);
});

test("upgrade marks added context, added freeTools, and grewDataQuota individually", () => {
  const ctxDiff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedTools: false,
        mcpChanged: [],
        addedContext: true,
      },
    }),
  );
  assert.equal(ctxDiff.moreAsked, true);
  assert.equal(ctxDiff.addedContext, true);
  assert.equal(ctxDiff.addedFreeTools.size, 0);
  assert.equal(ctxDiff.grewDataQuota, false);

  const freeDiff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedTools: false,
        mcpChanged: [],
        addedFreeTools: ["memory_save", "memory_archive"],
      },
    }),
  );
  assert.equal(freeDiff.moreAsked, true);
  assert.equal(freeDiff.addedContext, false);
  assert.equal(freeDiff.addedFreeTools.has("memory_save"), true);
  assert.equal(freeDiff.addedFreeTools.has("memory_archive"), true);
  assert.equal(freeDiff.addedFreeTools.has("memory_search"), false);
  assert.equal(freeDiff.grewDataQuota, false);

  const quotaDiff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedTools: false,
        mcpChanged: [],
        grewDataQuota: 16,
      },
    }),
  );
  assert.equal(quotaDiff.moreAsked, true);
  assert.equal(quotaDiff.addedContext, false);
  assert.equal(quotaDiff.addedFreeTools.size, 0);
  assert.equal(quotaDiff.grewDataQuota, true);
});

test("upgrade tracks removed MCP ids that are no longer in manifest", () => {
  const diff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedTools: false,
        mcpChanged: ["legacy-mcp"],
      },
    }),
  );
  assert.equal(diff.moreAsked, true);
  assert.equal(diff.changedMcp.has("legacy-mcp"), true);
  assert.deepEqual(diff.removedMcp, ["legacy-mcp"]);
});

test("upgrade with unchanged permissions and MCP does not trigger moreAsked", () => {
  const diff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedTools: false,
        mcpChanged: [],
      },
    }),
  );
  assert.equal(diff.moreAsked, false);
  assert.equal(diff.addedContext, false);
  assert.equal(diff.addedFreeTools.size, 0);
  assert.equal(diff.grewDataQuota, false);
});
