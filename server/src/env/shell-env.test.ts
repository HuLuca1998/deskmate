import assert from "node:assert/strict";
import { test } from "node:test";
import {
  childEnvFrom,
  compareVersions,
  joinPath,
  parseEnvBlock,
  shellCommand,
} from "./shell-env.ts";

const MARK = /'(__DESKMATE_ENV_[^']+)'/.exec(shellCommand())?.[1] ?? "";

test("读环境：只取标记之间的那段，.zshrc 打的别的字不算", () => {
  assert.ok(MARK.length > 0, "命令里要有标记");
  const out = `Welcome!\n${MARK}PATH=/a:/b\0HOME=/Users/x\0PWD=/tmp\0SHLVL=2\0EMPTY=\0WEIRD=a=b${MARK}\nbye`;
  assert.deepEqual(parseEnvBlock(out), {
    PATH: "/a:/b",
    HOME: "/Users/x",
    EMPTY: "",
    WEIRD: "a=b",
  });
});

test("读环境：标记不成对、或读不出 PATH，都当没读到", () => {
  assert.equal(parseEnvBlock(`${MARK}PATH=/a`), undefined);
  assert.equal(parseEnvBlock(`${MARK}HOME=/x\0${MARK}`), undefined);
  assert.equal(parseEnvBlock("no markers"), undefined);
});

test("版本号比大小：按数字段比，v 前缀不算", () => {
  assert.ok(compareVersions("v22.10.0", "v22.9.1") > 0);
  assert.ok(compareVersions("2.13.0", "2.13") === 0);
  assert.ok(compareVersions("0.155.0", "0.174.0") < 0);
});

test("拼 PATH：去重、去空，先到先得", () => {
  assert.equal(joinPath(["/a", "", "/b"], ["/b", "/c"]), "/a:/b:/c");
});

test("子进程环境：读到了 shell 就用它的变量和 PATH，工具目录排最后", () => {
  const env = childEnvFrom({
    base: {
      PATH: "/usr/bin",
      KEEP: "1",
      KEY: "old",
      npm_config_prefix: "/x",
      NPM_TOKEN_X: "y",
    },
    shell: { PATH: "/nvm/bin:/usr/bin", KEY: "new" },
    fallback: ["/opt/homebrew/bin"],
    tail: ["/tools/node/bin"],
  });
  assert.equal(env.PATH, "/nvm/bin:/usr/bin:/tools/node/bin");
  assert.equal(env.KEEP, "1");
  assert.equal(env.KEY, "new");
  assert.equal(
    env.npm_config_prefix,
    undefined,
    "npm 带进来的变量不给子进程（nvm 见了不肯启用）",
  );
  assert.equal(env.NPM_TOKEN_X, undefined);
});

test("子进程环境：没读到 shell 就用 app 的 PATH 加常见目录兜底", () => {
  const env = childEnvFrom({
    base: { PATH: "/usr/bin" },
    shell: undefined,
    fallback: ["/opt/homebrew/bin", "/usr/bin"],
    tail: ["/tools/node/bin"],
  });
  assert.equal(env.PATH, "/usr/bin:/opt/homebrew/bin:/tools/node/bin");
});
