import assert from "node:assert/strict";
import test from "node:test";
import { sourceKey } from "./source.ts";

test("同一个仓库的几种写法算同一个来源；不同的仓库、不同的主机不算", () => {
  const same = [
    "https://github.com/a/b",
    "https://github.com/a/b.git",
    "https://GitHub.com/a/b/",
    "git@github.com:a/b.git",
    "ssh://git@github.com/a/b.git",
    "ssh://git@github.com:22/a/b",
  ];
  assert.deepEqual([...new Set(same.map(sourceKey))], ["github.com/a/b"]);
  assert.notEqual(
    sourceKey("https://github.com/a/b"),
    sourceKey("https://github.com/a/c"),
  );
  assert.notEqual(
    sourceKey("https://github.com/a/b"),
    sourceKey("https://gitlab.com/a/b"),
  );
  assert.notEqual(
    sourceKey("https://github.com/a/b"),
    sourceKey("https://github.com/A/b"),
    "路径分大小写",
  );
  assert.equal(sourceKey("/Users/me/plugin/"), sourceKey("/Users/me/plugin"));
  assert.notEqual(
    sourceKey("/Users/me/plugin"),
    sourceKey("/Users/me/plugin2"),
  );
});
