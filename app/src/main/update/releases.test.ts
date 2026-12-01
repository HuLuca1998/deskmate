import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isRepo,
  pendingNotes,
  pickAsset,
  readReleases,
  versionLess,
} from "./releases.ts";

test("版本比较逐段按数字比，不按字符串比", () => {
  assert.ok(versionLess("0.1.0", "0.1.1"));
  assert.ok(versionLess("0.9.9", "1.0.0"));
  assert.ok(versionLess("0.2.9", "0.10.0"));
  assert.ok(!versionLess("0.10.0", "0.2.9"));
  assert.ok(!versionLess("1.2.3", "1.2.3"));
});

const release = (tag: string, over: Record<string, unknown> = {}) => ({
  tag_name: tag,
  body: `说明 ${tag}`,
  published_at: "2026-12-01T00:00:00Z",
  html_url: `https://github.com/o/r/releases/${tag}`,
  draft: false,
  prerelease: false,
  assets: [
    {
      name: `Deskmate-${tag.slice(1)}-darwin-arm64.zip`,
      browser_download_url: `https://github.com/o/r/${tag}.zip`,
      size: 10,
    },
  ],
  ...over,
});

test("Releases：草稿、预发布、tag 不对的不算；按版本从新到旧排", () => {
  const list = readReleases([
    release("v0.1.2"),
    release("v0.3.0", { draft: true }),
    release("v0.2.0"),
    release("v0.2.1", { prerelease: true }),
    release("nightly"),
    release("v0.10.0"),
    "junk",
    null,
  ]);
  assert.deepEqual(
    list.map((r) => r.version),
    ["0.10.0", "0.2.0", "0.1.2"],
  );
  assert.deepEqual(readReleases({ message: "Not Found" }), []);
});

test("Releases：下载地址不是 https 的包不收", () => {
  const [r] = readReleases([
    release("v0.2.0", {
      assets: [
        {
          name: "x-darwin-arm64.zip",
          browser_download_url: "file:///etc/passwd",
        },
      ],
    }),
  ]);
  assert.equal(r?.assets.length, 0);
});

test("更新说明：比当前新的每一版，最多 5 条，更早的计数", () => {
  const list = readReleases(
    [
      "v0.1.0",
      "v0.1.1",
      "v0.1.2",
      "v0.1.3",
      "v0.1.4",
      "v0.1.5",
      "v0.1.6",
      "v0.1.7",
    ].map((t) => release(t)),
  );
  const { pending, more } = pendingNotes(list, "0.1.0");
  assert.deepEqual(
    pending.map((n) => n.version),
    ["0.1.7", "0.1.6", "0.1.5", "0.1.4", "0.1.3"],
  );
  assert.equal(more, 2);
  assert.deepEqual(pendingNotes(list, "0.1.7"), { pending: [], more: 0 });
});

test("下载包按芯片架构挑", () => {
  const [r] = readReleases([
    release("v0.2.0", {
      assets: [
        {
          name: "Deskmate-0.2.0-darwin-x64.zip",
          browser_download_url: "https://a/x64.zip",
        },
        {
          name: "Deskmate-0.2.0-darwin-arm64.zip",
          browser_download_url: "https://a/arm.zip",
        },
      ],
    }),
  ]);
  assert.ok(r);
  assert.equal(pickAsset(r, "arm64")?.url, "https://a/arm.zip");
  assert.equal(pickAsset(r, "x64")?.url, "https://a/x64.zip");
  assert.equal(pickAsset(r, "ia32"), undefined);
});

test("发布仓库只认 owner/repo", () => {
  assert.ok(isRepo("someone/deskmate"));
  assert.ok(!isRepo("someone"));
  assert.ok(!isRepo("https://github.com/someone/deskmate"));
  assert.ok(!isRepo("a/b/c"));
  assert.ok(!isRepo(undefined));
});
