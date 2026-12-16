import assert from "node:assert/strict";
import test from "node:test";
import { isExternalHttpUrl } from "./external-url.ts";

test("isExternalHttpUrl 放行 http 和 https 外链（含本地回环地址）", () => {
  assert.equal(isExternalHttpUrl("http://127.0.0.1:8765/"), true);
  assert.equal(isExternalHttpUrl("http://localhost:3000/suppliers"), true);
  assert.equal(isExternalHttpUrl("https://github.com/org/repo"), true);
  assert.equal(isExternalHttpUrl("HTTP://EXAMPLE.COM/path?a=1#top"), true);
});

test("isExternalHttpUrl 拒绝非 http(s) 协议与非法地址", () => {
  for (const bad of [
    "",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,<h1>x</h1>",
    "mailto:a@b.com",
    "ftp://example.com/file",
    "/relative/path",
    "not a url",
  ]) {
    assert.equal(isExternalHttpUrl(bad), false, bad);
  }
});
