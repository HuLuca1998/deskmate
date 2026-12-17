import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { ProjectFiles } from "./project-files.ts";

/** 认一个路径（adr-033 §6、§8）：相对的、绝对的、对话另有工作区的、跑出去的 */
const root = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-refs-")),
);
const home = path.join(root, "proj");
const space = path.join(root, "space");
for (const dir of [home, space]) {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "src", "a.ts"), "1\n");
}
fs.writeFileSync(path.join(home, "only-home.md"), "x\n");
fs.writeFileSync(path.join(root, "outside.txt"), "x\n");
after(() => fs.rmSync(root, { recursive: true, force: true }));

const files = new ProjectFiles();

test("相对路径：文件原样、文件夹补 / 带 dir、绕一圈的收拢", () => {
  assert.deepEqual(files.ref(home, "src/a.ts"), { path: "src/a.ts" });
  assert.deepEqual(files.ref(home, "src"), { path: "src/", dir: true });
  assert.deepEqual(files.ref(home, "src/"), { path: "src/", dir: true });
  assert.deepEqual(files.ref(home, "./src/../src/a.ts"), { path: "src/a.ts" });
});

test("不认：没有的、跑出工作目录的、工作目录本身、空的", () => {
  assert.equal(files.ref(home, "src/none.ts"), undefined);
  assert.equal(files.ref(home, "../outside.txt"), undefined);
  assert.equal(files.ref(home, path.join(root, "outside.txt")), undefined);
  assert.equal(files.ref(home, home), undefined);
  assert.equal(files.ref(home, "."), undefined);
  assert.equal(files.ref(home, "/"), undefined);
});

test("绝对路径：工作目录里的转成相对的", () => {
  assert.deepEqual(files.ref(home, path.join(home, "src", "a.ts")), {
    path: "src/a.ts",
  });
});

test("对话另有工作区：项目目录里的绝对路径按相对路径到工作区里找", () => {
  assert.deepEqual(files.ref(space, path.join(home, "src", "a.ts"), home), {
    path: "src/a.ts",
  });
  // 工作区里没有这个文件就不认
  assert.equal(
    files.ref(space, path.join(home, "only-home.md"), home),
    undefined,
  );
  // 不给项目目录时，项目里的绝对路径不算工作区里的
  assert.equal(files.ref(space, path.join(home, "src", "a.ts")), undefined);
});

test("resolve 用同一套：文字里的 @ 去重、只留认得的", () => {
  assert.deepEqual(
    files.resolve(
      home,
      "看 @src/a.ts 和 @src/a.ts 还有 @src 和 @src/ 和 @nope.ts",
    ),
    [{ path: "src/a.ts" }, { path: "src/", dir: true }],
  );
});
