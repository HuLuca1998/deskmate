import assert from "node:assert/strict";
import test from "node:test";
import { placeholderManifest, type StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";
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
  assert.equal(diff.addedWorkspace.size, 0);
  assert.equal(diff.changedMcp.size, 0);
  assert.deepEqual(diff.removedMcp, []);
});

test("upgrade marks added tools and only the changed MCP entry", () => {
  const diff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedHosts: ["https://new.example.com"],
        addedMedia: false,
        addedTools: true,
        mcpChanged: ["docs"],
      },
    }),
  );
  assert.equal(diff.moreAsked, true);
  assert.equal(diff.addedHosts.has("https://new.example.com"), true);
  assert.equal(diff.addedTools, true);
  assert.equal(diff.changedMcp.has("docs"), true);
  assert.equal(diff.changedMcp.has("status"), false);
  assert.deepEqual(diff.removedMcp, []);
});

test("upgrade tracks removed MCP ids that are no longer in manifest", () => {
  const diff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedHosts: [],
        addedMedia: false,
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
        addedHosts: [],
        addedMedia: false,
        addedTools: false,
        addedWorkspace: [],
        mcpChanged: [],
      },
    }),
  );
  assert.equal(diff.moreAsked, false);
  assert.equal(diff.addedWorkspace.size, 0);
});

test("upgrade marks addedWorkspace capabilities and sets moreAsked", () => {
  const diff = stagedUpgradeDiff(
    makeStaged({
      upgrade: {
        from: "b".repeat(40),
        addedHosts: [],
        addedMedia: false,
        addedTools: false,
        addedWorkspace: ["git"],
        mcpChanged: [],
      },
    }),
  );
  assert.equal(diff.moreAsked, true);
  assert.equal(diff.addedWorkspace.has("git"), true);
  assert.equal(diff.addedWorkspace.has("files"), false);
});
