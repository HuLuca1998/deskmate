import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldShowDock } from "./dock-visibility.ts";

test("客户端开着时显示 Dock；关闭收进灵动岛时隐藏 Dock", () => {
  assert.equal(
    shouldShowDock({
      clientOpen: true,
      islandVisible: true,
      menubarVisible: true,
      selfCheck: false,
    }),
    true,
  );
  assert.equal(
    shouldShowDock({
      clientOpen: false,
      islandVisible: true,
      menubarVisible: true,
      selfCheck: false,
    }),
    false,
  );
  assert.equal(
    shouldShowDock({
      clientOpen: false,
      islandVisible: false,
      menubarVisible: true,
      selfCheck: false,
    }),
    false,
  );
});

test("兜底：灵动岛和菜单栏图标都不可见时，关闭客户端仍保留 Dock 图标", () => {
  assert.equal(
    shouldShowDock({
      clientOpen: false,
      islandVisible: false,
      menubarVisible: false,
      selfCheck: false,
    }),
    true,
  );
});

test("自查模式下不隐藏 Dock 图标", () => {
  assert.equal(
    shouldShowDock({
      clientOpen: false,
      islandVisible: true,
      menubarVisible: false,
      selfCheck: true,
    }),
    true,
  );
});
