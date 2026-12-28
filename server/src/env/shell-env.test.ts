import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  childEnvFrom,
  compareVersions,
  joinPath,
  parseEnvBlock,
  readShellEnv,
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
  // 预发布版比同号的正式版旧；两个预发布逐段比；构建信息和 brew 的修订号不算
  assert.ok(compareVersions("1.2.3-beta.1", "1.2.3") < 0);
  assert.ok(compareVersions("0.50.0", "0.50.0-alpha.3") > 0);
  assert.ok(compareVersions("0.50.0-alpha.10", "0.50.0-alpha.3") > 0);
  assert.ok(compareVersions("0.50.0-beta.1", "0.50.0-alpha.9") > 0);
  assert.ok(compareVersions("0.51.0-alpha.1", "0.50.0") > 0);
  assert.equal(compareVersions("1.2.3+build.7", "1.2.3"), 0);
  assert.equal(compareVersions("3.4.1_2", "3.4.1"), 0);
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

test("读 shell 环境：rc 里起过后台进程占着管道时不等它，一对标记到了就用；到点时已经读全的也用", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dm-shell-"));
  // 假 shell：照要求打出环境，然后留一个后台进程占着 stdout 再退出
  const fake = path.join(dir, "fake-shell");
  fs.writeFileSync(fake, '#!/bin/sh\n/bin/sh -c "$2"\nsleep 30 &\nexit 0\n', {
    mode: 0o755,
  });
  const t0 = Date.now();
  const env = await readShellEnv(fake, 20_000);
  assert.ok(env?.PATH, "读到了 PATH");
  // 后台进程活 30 秒、读的限时 20 秒，等了哪个都远超这条线。线放得宽：整套测试并着跑、机器忙时，
  // 光是起这个刚写出来的脚本就用过 3 秒多（原来卡 2.5 秒，make verify 隔三差五挂在这里）
  assert.ok(
    Date.now() - t0 < 10_000,
    `没有等后台进程退出（用了 ${Date.now() - t0}ms）`,
  );
  // 一直不退也不出第二个标记的：到点回没读到
  const hang = path.join(dir, "hang-shell");
  fs.writeFileSync(hang, "#!/bin/sh\nsleep 30\n", { mode: 0o755 });
  assert.equal(await readShellEnv(hang, 300), undefined);
});
