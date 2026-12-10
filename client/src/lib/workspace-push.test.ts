import assert from "node:assert/strict";
import test from "node:test";
import type { PushFile, PushPreview } from "../../../server/src/contract/workspace-push.ts";
import {
  buildPushFileTree,
  classifyPushFile,
  collectDirPaths,
  computeVirtualSlice,
  extraPushCount,
  flattenPushFileTree,
  formatPushCount,
  formatRelativeCommitTime,
  pickActivePush,
  shortCommitOid,
} from "./workspace-push.ts";

test("formatPushCount handles boundaries, 999 cap, and non-positive values", () => {
  assert.equal(formatPushCount(0), "0");
  assert.equal(formatPushCount(-5), "0");
  assert.equal(formatPushCount(Number.NaN), "0");
  assert.equal(formatPushCount(22), "22");
  assert.equal(formatPushCount(999), "999");
  assert.equal(formatPushCount(1000), "999+");
  assert.equal(formatPushCount(2500), "999+");
});

test("extraPushCount computes truncated remainder without going negative", () => {
  assert.equal(extraPushCount(250, 200), 50);
  assert.equal(extraPushCount(22, 22), 0);
  assert.equal(extraPushCount(10, 20), 0);
  assert.equal(extraPushCount(5, -3), 5);
});

test("shortCommitOid returns first 7 characters", () => {
  assert.equal(shortCommitOid("0123456789abcdef0123456789abcdef01234567"), "0123456");
});

test("pickActivePush always selects head of queue", () => {
  assert.equal(pickActivePush([]), undefined);
  const oid = "a".repeat(40);
  const first: PushPreview = {
    requestId: "req-1",
    plugin: "bench",
    project: { id: "p1", name: "alpha" },
    branch: "main",
    remote: "origin",
    remoteBranch: "main",
    localOid: oid,
    remoteOid: null,
    ahead: [],
    aheadTotal: 0,
    behind: 0,
    files: [],
    filesTotal: 0,
  };
  const second: PushPreview = { ...first, requestId: "req-2", project: { id: "p2", name: "beta" } };
  assert.equal(pickActivePush([first, second])?.requestId, "req-1");
  assert.equal(pickActivePush([second])?.requestId, "req-2");
});

test("buildPushFileTree compacts single-child directories, counts files, sorts dirs before files, and marks binaries", () => {
  const files: PushFile[] = [
    { path: "README.md", added: 4, deleted: 1 },
    { path: "docs/dev/platform/admin/guide.md", added: 10, deleted: 0 },
    { path: "server/config/app.go", added: 12, deleted: 3 },
    { path: "server/config/validate.go", added: 5, deleted: 2 },
    { path: "server/internal/tables/logo.png", added: null, deleted: null },
    { path: ".agents/skills/demo/SKILL.md", added: 8, deleted: 1, origPath: ".agents/skills/old/SKILL.md" },
  ];

  const tree = buildPushFileTree(files);
  // Top level: 3 directories (.agents/skills/demo, docs/dev/platform/admin, server), then 1 root file (README.md)
  assert.equal(tree.length, 4);
  assert.equal(tree[0]?.kind, "dir");
  assert.equal(tree[1]?.kind, "dir");
  assert.equal(tree[2]?.kind, "dir");
  assert.equal(tree[3]?.kind, "file");

  const agentsDir = tree[0];
  assert.equal(agentsDir?.kind, "dir");
  if (agentsDir?.kind === "dir") {
    assert.equal(agentsDir.name, ".agents/skills/demo");
    assert.equal(agentsDir.path, ".agents/skills/demo");
    assert.equal(agentsDir.fileCount, 1);
    assert.equal(agentsDir.children.length, 1);
    const skillFile = agentsDir.children[0];
    assert.equal(skillFile?.kind, "file");
    if (skillFile?.kind === "file") {
      assert.equal(skillFile.origPath, ".agents/skills/old/SKILL.md");
      assert.equal(skillFile.fileKind, "doc");
    }
  }

  const docsDir = tree[1];
  if (docsDir?.kind === "dir") {
    assert.equal(docsDir.name, "docs/dev/platform/admin");
    assert.equal(docsDir.fileCount, 1);
  }

  const serverDir = tree[2];
  if (serverDir?.kind === "dir") {
    assert.equal(serverDir.name, "server");
    assert.equal(serverDir.fileCount, 3);
    assert.equal(serverDir.children.length, 2);
    const configDir = serverDir.children[0];
    const tablesDir = serverDir.children[1];
    assert.equal(configDir?.kind, "dir");
    assert.equal(tablesDir?.kind, "dir");
    if (configDir?.kind === "dir") {
      assert.equal(configDir.name, "config");
      assert.equal(configDir.path, "server/config");
      assert.equal(configDir.fileCount, 2);
    }
    if (tablesDir?.kind === "dir") {
      // internal -> tables compacted into internal/tables
      assert.equal(tablesDir.name, "internal/tables");
      assert.equal(tablesDir.path, "server/internal/tables");
      assert.equal(tablesDir.fileCount, 1);
      const binFile = tablesDir.children[0];
      assert.equal(binFile?.kind, "file");
      if (binFile?.kind === "file") {
        assert.equal(binFile.binary, true);
        assert.equal(binFile.added, null);
        assert.equal(binFile.fileKind, "image");
      }
    }
  }
});

test("collectDirPaths and flattenPushFileTree respect collapsed directories", () => {
  const files: PushFile[] = [
    { path: "server/config/a.go", added: 1, deleted: 0 },
    { path: "server/internal/tables/b.go", added: 2, deleted: 1 },
    { path: "docs/dev/c.md", added: 3, deleted: 0 },
  ];
  const tree = buildPushFileTree(files);
  const dirs = collectDirPaths(tree);
  assert.deepEqual(dirs, ["docs/dev", "server", "server/config", "server/internal/tables"]);

  // All expanded
  const allOpen = flattenPushFileTree(tree, new Set());
  assert.equal(allOpen.length, 7);
  assert.equal(allOpen[0]?.node.kind, "dir");
  assert.equal(allOpen[0]?.expanded, true);
  assert.equal(allOpen[1]?.depth, 1);

  // Collapse "server" hides both subdirs and their files
  const serverClosed = flattenPushFileTree(tree, new Set(["server"]));
  assert.equal(serverClosed.length, 3); // docs/dev, c.md, server
  assert.equal(serverClosed[2]?.node.path, "server");
  assert.equal(serverClosed[2]?.expanded, false);

  // Collapse all dirs leaves only top-level dirs
  const allClosed = flattenPushFileTree(tree, new Set(dirs));
  assert.equal(allClosed.length, 2);
  assert.deepEqual(
    allClosed.map((r) => r.node.path),
    ["docs/dev", "server"],
  );
});

test("classifyPushFile categorizes common extensions and binaries", () => {
  assert.equal(classifyPushFile("main.go", false), "code");
  assert.equal(classifyPushFile("README.md", false), "doc");
  assert.equal(classifyPushFile("config.yaml", false), "config");
  assert.equal(classifyPushFile("Makefile", false), "config");
  assert.equal(classifyPushFile("index.css", false), "style");
  assert.equal(classifyPushFile("icon.png", true), "image");
  assert.equal(classifyPushFile("data.bin", true), "binary");
  assert.equal(classifyPushFile("notes", false), "other");
});

test("formatRelativeCommitTime buckets seconds, minutes, hours, days, and dates", () => {
  const now = 1_796_800_000; // 2026-12-09
  assert.deepEqual(formatRelativeCommitTime(now - 30, now), { kind: "justNow" });
  assert.deepEqual(formatRelativeCommitTime(now - 180, now), { kind: "minutes", count: 3 });
  assert.deepEqual(formatRelativeCommitTime(now - 7200, now), { kind: "hours", count: 2 });
  assert.deepEqual(formatRelativeCommitTime(now - 86_400 * 5, now), { kind: "days", count: 5 });
  const olderSameYear = formatRelativeCommitTime(now - 86_400 * 30, now);
  assert.equal(olderSameYear.kind, "date");
  if (olderSameYear.kind === "date") {
    assert.match(olderSameYear.text, /^\d{2}-\d{2}$/);
  }
  const prevYear = formatRelativeCommitTime(now - 86_400 * 400, now);
  assert.equal(prevYear.kind, "date");
  if (prevYear.kind === "date") {
    assert.match(prevYear.text, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("computeVirtualSlice calculates visible window and padding", () => {
  assert.deepEqual(computeVirtualSlice(0, 0, 300, 28), { start: 0, end: 0, topPad: 0, bottomPad: 0 });
  const mid = computeVirtualSlice(1000, 2800, 280, 28, 4);
  assert.equal(mid.start, 96);
  assert.equal(mid.end, 114);
  assert.equal(mid.topPad, 96 * 28);
  assert.equal(mid.bottomPad, (1000 - 114) * 28);
});
