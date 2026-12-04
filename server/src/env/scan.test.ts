import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { classify, findCopies, parseVersion } from "./scan.ts";

const places = {
  home: "/Users/x",
  tools: "/Users/x/.deskmate/tools",
  resources: "/Applications/Deskmate.app/Contents/Resources",
};

test("认来源：Homebrew 的 Cellar 和 Caskroom（cask 的版本取逗号前）", () => {
  assert.deepEqual(
    classify("/opt/homebrew/Cellar/uv/0.11.31/bin/uvx", places),
    {
      source: "brew",
      formula: "uv",
      cask: false,
      pathVersion: "0.11.31",
    },
  );
  assert.deepEqual(
    classify("/opt/homebrew/Caskroom/antigravity-cli/1.5.22,5241/agy", places),
    {
      source: "brew",
      formula: "antigravity-cli",
      cask: true,
      pathVersion: "1.5.22",
    },
  );
  assert.deepEqual(classify("/opt/homebrew/bin/brew", places), {
    source: "brew",
  });
});

test("认来源：npm 全局记下前缀和包名（带 scope 的也认）", () => {
  const nvm = "/Users/x/.nvm/versions/node/v25.6.1";
  assert.deepEqual(
    classify(
      `${nvm}/lib/node_modules/@agentclientprotocol/codex-acp/dist/index.js`,
      places,
    ),
    {
      source: "npm",
      prefix: nvm,
      pkg: "@agentclientprotocol/codex-acp",
    },
  );
  assert.deepEqual(
    classify("/opt/homebrew/lib/node_modules/typescript/bin/tsc", places),
    {
      source: "npm",
      prefix: "/opt/homebrew",
      pkg: "typescript",
    },
  );
});

test("认来源：Deskmate 自己装的、app 自带的、版本管理器、系统、其他", () => {
  assert.deepEqual(
    classify(
      `${places.tools}/npm/lib/node_modules/@openai/codex/bin/codex.js`,
      places,
    ),
    {
      source: "deskmate",
      prefix: `${places.tools}/npm`,
      pkg: "@openai/codex",
    },
  );
  assert.deepEqual(classify(`${places.tools}/node/bin/node`, places), {
    source: "deskmate",
  });
  assert.equal(
    classify(`${places.resources}/media-control/bin/media-control`, places)
      .source,
    "app",
  );
  assert.equal(
    classify("/Users/x/.nvm/versions/node/v22.1.0/bin/node", places).source,
    "nvm",
  );
  assert.equal(
    classify("/Users/x/.volta/tools/image/node/20/bin/node", places).source,
    "volta",
  );
  assert.equal(classify("/usr/bin/git", places).source, "system");
  assert.equal(classify("/usr/local/bin/node", places).source, "other");
});

test("找全每一份：两个目录里软链到同一个文件只算一份，不能执行的不算", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dm-scan-"));
  const a = path.join(root, "a");
  const b = path.join(root, "b");
  const c = path.join(root, "c");
  for (const d of [a, b, c]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(a, "tool"), "#!/bin/sh\n", { mode: 0o755 });
  fs.symlinkSync(path.join(a, "tool"), path.join(b, "tool"));
  fs.writeFileSync(path.join(c, "tool"), "not executable", { mode: 0o644 });
  const found = findCopies("tool", [b, a, c, path.join(root, "missing")], {
    ...places,
    tools: "/none",
  });
  assert.equal(found.length, 1);
  assert.equal(found[0]?.dir, b, "按目录的先后，先看到的那个位置留下");
  assert.equal(found[0]?.real, fs.realpathSync(path.join(a, "tool")));
  fs.rmSync(root, { recursive: true, force: true });
});

test("版本号：从各家 --version 的输出里取", () => {
  assert.equal(parseVersion("@agentclientprotocol/codex-acp 2.13.0"), "2.13.0");
  assert.equal(parseVersion("git version 2.54.0 (Apple Git-157)"), "2.54.0");
  assert.equal(parseVersion("v25.6.1"), "25.6.1");
  assert.equal(parseVersion("Homebrew 7.0.19"), "7.0.19");
  assert.equal(parseVersion("nothing here"), undefined);
});
