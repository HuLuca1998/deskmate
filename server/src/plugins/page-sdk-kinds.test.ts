import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { OPEN_KINDS } from "../contract/open.ts";

/**
 * 页面 sdk 原样发给浏览器、不能 import 约定，「打开」目标的种类在它里面另写了一份。
 * 约定加了新种类（2026-12-14 加 folder 时就漏了这里：宿主送了、页面不收，点文件夹没反应），这条拦下。
 */
test("页面 sdk 认约定里的每一种打开目标", () => {
  const src = fs.readFileSync(
    path.join(import.meta.dirname, "page-sdk.ts"),
    "utf8",
  );
  const body = /function readOpen\([\s\S]*?\n}\n/.exec(src)?.[0] ?? "";
  for (const kind of OPEN_KINDS)
    assert.ok(
      body.includes(`t.kind === "${kind}"`),
      `page-sdk readOpen 不认 ${kind}`,
    );
});
