import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { webFile } from "./web-files.ts";

const base = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "web-files-")),
);
const dir = path.join(base, "client");
fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html>");
fs.writeFileSync(path.join(dir, "assets", "a.js"), "1");
fs.writeFileSync(path.join(dir, "notes.txt"), "x");
fs.writeFileSync(path.join(base, "secret.js"), "s");
fs.symlinkSync(path.join(base, "secret.js"), path.join(dir, "link.js"));

test("发界面：根路径是入口页，目录里认得类型的文件照发", () => {
  assert.equal(webFile(dir, "/"), path.join(dir, "index.html"));
  assert.equal(webFile(dir, "/index.html"), path.join(dir, "index.html"));
  assert.equal(webFile(dir, "/assets/a.js"), path.join(dir, "assets", "a.js"));
});

test("发界面：越出目录、编码绕过、指到外面的符号链接都不发", () => {
  assert.equal(webFile(dir, "/../secret.js"), undefined);
  assert.equal(webFile(dir, "/%2e%2e/secret.js"), undefined);
  assert.equal(webFile(dir, "/assets/../../secret.js"), undefined);
  assert.equal(webFile(dir, "/link.js"), undefined);
  assert.equal(webFile(dir, "/%E0%A4%A"), undefined);
  assert.equal(webFile(dir, "/a%00.js"), undefined);
});

test("发界面：不认识的类型、不存在的、目录本身不发（接口路径因此落回接口）", () => {
  assert.equal(webFile(dir, "/notes.txt"), undefined);
  assert.equal(webFile(dir, "/nope.js"), undefined);
  assert.equal(webFile(dir, "/assets"), undefined);
  assert.equal(webFile(dir, "/api/v1/app/getInfo"), undefined);
});
