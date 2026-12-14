import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readFolderListing } from "../../contract/chat/folders.ts";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { ProjectService } from "./service.ts";

/** 网页里选文件夹（product.md 第 117 条）：服务端把这台电脑上的文件夹一层层列出来 */

const service = () =>
  new ProjectService(new JsonFile(undefined, "p.json"), new EventHub(), {
    pickFolder: async () => undefined,
    reveal: () => {},
    onRemoved: () => {},
  });

test("列文件夹：只列文件夹（指向文件夹的软链也算），不列文件和点开头的，按名字排（数字按大小）；带上一层和个人目录", () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "folders-")),
  );
  for (const d of ["b10", "b2", "a", ".hidden"])
    fs.mkdirSync(path.join(root, d));
  fs.writeFileSync(path.join(root, "file.txt"), "x");
  fs.symlinkSync(path.join(root, "a"), path.join(root, "link-to-a"));
  fs.symlinkSync(path.join(root, "file.txt"), path.join(root, "link-to-file"));
  fs.symlinkSync(path.join(root, "nope"), path.join(root, "dangling"));
  const got = service().folders(root);
  assert.equal(got.path, root);
  assert.equal(got.parent, path.dirname(root));
  assert.equal(got.home, os.homedir());
  assert.deepEqual(
    got.folders.map((f) => f.name),
    ["a", "b2", "b10", "link-to-a"],
  );
  assert.equal(got.folders[1]?.path, path.join(root, "b2"));
  assert.equal(got.truncated, undefined);
  // 过一遍界面那一端的读法：一项不丢
  assert.deepEqual(readFolderListing(JSON.parse(JSON.stringify(got))), got);
});

test("列文件夹：不给路径列个人目录；到顶了没有上一层；相对路径换成绝对的", () => {
  const s = service();
  assert.equal(s.folders().path, os.homedir());
  const top = s.folders(path.parse(os.homedir()).root);
  assert.equal(top.parent, undefined);
  assert.equal(s.folders(".").path, process.cwd());
});

test("列文件夹：不存在的、是文件的报路径不对，不把里面的东西带出来", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "folders-"));
  fs.writeFileSync(path.join(root, "file.txt"), "x");
  for (const bad of [path.join(root, "nope"), path.join(root, "file.txt")])
    assert.throws(() => service().folders(bad), /err\.chat\.badPath/);
});

test("列文件夹：太多只给前一千个并标明没列全", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "folders-"));
  for (let i = 0; i < 1003; i++) fs.mkdirSync(path.join(root, `d${i}`));
  const got = service().folders(root);
  assert.equal(got.folders.length, 1000);
  assert.equal(got.truncated, true);
  assert.equal(got.folders[0]?.name, "d0");
  assert.equal(got.folders[999]?.name, "d999");
});

test("项目里的路径是什么：文件、文件夹（含指向文件夹的软链）、不存在；跑出项目根的一律当不存在", async () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "pathkind-")),
  );
  fs.mkdirSync(path.join(root, "practice", "backup"), { recursive: true });
  fs.writeFileSync(path.join(root, "practice", "todo.md"), "x");
  fs.symlinkSync(path.join(root, "practice"), path.join(root, "link"));
  const s = service();
  const project = await s.add(root);
  assert.ok(project);
  assert.equal(s.pathKind(project.id, "practice"), "dir");
  assert.equal(s.pathKind(project.id, "practice/backup"), "dir");
  assert.equal(s.pathKind(project.id, "link"), "dir");
  assert.equal(s.pathKind(project.id, "practice/todo.md"), "file");
  assert.equal(s.pathKind(project.id, "nope"), "missing");
  assert.equal(s.pathKind(project.id, "../"), "missing");
  assert.equal(s.pathKind(project.id, os.tmpdir()), "missing");
});
