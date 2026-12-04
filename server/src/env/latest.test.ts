import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBrewInfo, pickLts } from "./latest.ts";
import { shaFor, tarballName } from "./node-dist.ts";

test("node 版本表：取第一个 LTS，跳过当前版和坏的", () => {
  const raw = [
    { version: "v27.0.0", lts: false },
    { version: "bad", lts: "X" },
    { version: "v26.14.0", lts: "Krypton" },
    { version: "v24.1.0", lts: "Jod" },
  ];
  assert.deepEqual(pickLts(raw), { version: "v26.14.0" });
  assert.equal(pickLts({}), undefined);
});

test("brew info：formula 取 stable，cask 取逗号前", () => {
  const got = parseBrewInfo({
    formulae: [{ name: "uv", versions: { stable: "0.13.12" } }, { name: 3 }],
    casks: [{ token: "antigravity-cli", version: "1.6.0,999" }],
  });
  assert.deepEqual(
    [...got],
    [
      ["uv", "0.13.12"],
      ["antigravity-cli", "1.6.0"],
    ],
  );
});

test("node 安装包：按芯片挑包名，按包名在 SHASUMS256 里找校验值", () => {
  assert.equal(
    tarballName("v26.14.0", "arm64"),
    "node-v26.14.0-darwin-arm64.tar.gz",
  );
  assert.equal(
    tarballName("v26.14.0", "x64"),
    "node-v26.14.0-darwin-x64.tar.gz",
  );
  const sha = "a".repeat(64);
  const sums = `${"b".repeat(64)}  node-v26.14.0-darwin-x64.tar.gz\n${sha}  node-v26.14.0-darwin-arm64.tar.gz\n`;
  assert.equal(shaFor(sums, "node-v26.14.0-darwin-arm64.tar.gz"), sha);
  assert.equal(shaFor(sums, "node-v26.14.0-linux-x64.tar.gz"), undefined);
});
