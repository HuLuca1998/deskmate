import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readBuildInfo } from "./build-info.ts";

const dir = (info?: unknown) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "bi-"));
  if (info !== undefined)
    fs.writeFileSync(path.join(d, "build-info.json"), JSON.stringify(info));
  return d;
};

test("没有 build-info.json：开发态，未配置发布地址", () => {
  const info = readBuildInfo(dir(), {});
  assert.deepEqual(info, {
    repo: null,
    apiBase: "https://api.github.com",
    shell: null,
    packaged: false,
  });
});

test("打包出来的：读发布仓库；写坏的仓库不收", () => {
  assert.equal(readBuildInfo(dir({ repo: "o/r" }), {}).repo, "o/r");
  assert.equal(readBuildInfo(dir({ repo: null }), {}).packaged, true);
  assert.equal(readBuildInfo(dir({ repo: "https://evil/x" }), {}).repo, null);
});

test("环境变量可以临时指一个仓库和 API；API 只认 https 和本机", () => {
  const env = {
    DESKMATE_RELEASE_REPO: "a/b",
    DESKMATE_UPDATE_API: "http://127.0.0.1:8767/",
  };
  const info = readBuildInfo(dir({ repo: "o/r" }), env);
  assert.equal(info.repo, "a/b");
  assert.equal(info.apiBase, "http://127.0.0.1:8767");
  assert.equal(
    readBuildInfo(dir(), { DESKMATE_UPDATE_API: "http://evil.example" })
      .apiBase,
    "https://api.github.com",
  );
});

test("本机指纹只接受 64 位十六进制，缺失或无效为 null", () => {
  const shell = "A".repeat(64);
  assert.equal(readBuildInfo(dir({ shell }), {}).shell, shell.toLowerCase());
  for (const value of [undefined, null, 123, shell.slice(1), "g".repeat(64)])
    assert.equal(readBuildInfo(dir({ shell: value }), {}).shell, null);
});
