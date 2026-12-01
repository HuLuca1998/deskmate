import assert from "node:assert/strict";
import { test } from "node:test";
import { bundleOf } from "./install.ts";

test("认得出自己在不在 .app 里", () => {
  assert.equal(
    bundleOf("/Applications/Deskmate.app/Contents/MacOS/Electron"),
    "/Applications/Deskmate.app",
  );
  assert.equal(
    bundleOf("/Users/x/My Apps/Deskmate.app/Contents/MacOS/Electron"),
    "/Users/x/My Apps/Deskmate.app",
  );
  // 开发态：node_modules 里的 Electron.app 也是 .app，但那不是我们的包，由调用方用 app.isPackaged 挡
  assert.equal(bundleOf("/usr/local/bin/node"), null);
});
