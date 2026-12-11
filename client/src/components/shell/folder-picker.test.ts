import assert from "node:assert/strict";
import { test } from "node:test";
import { folderDisplayName, normalizePathInput, pathBreadcrumbs, visibleWindow } from "./folder-picker.ts";

test("normalizePathInput: 整理空白、引号并按 home 展开 ~", () => {
  assert.equal(normalizePathInput("   ", "/Users/luca"), undefined);
  assert.equal(normalizePathInput(' "" ', "/Users/luca"), undefined);
  assert.equal(normalizePathInput("  '/tmp/my folder'  ", "/Users/luca"), "/tmp/my folder");
  assert.equal(normalizePathInput('"/var/tmp/demo"', "/Users/luca"), "/var/tmp/demo");
  assert.equal(normalizePathInput("~", "/Users/luca"), "/Users/luca");
  assert.equal(normalizePathInput("~/", "/Users/luca"), "/Users/luca");
  assert.equal(normalizePathInput("~/work/deskmate", "/Users/luca"), "/Users/luca/work/deskmate");
  assert.equal(normalizePathInput("~/work", "/Users/luca/"), "/Users/luca/work");
  // ~username 不是当前用户目录，原样保留
  assert.equal(normalizePathInput("~other/work", "/Users/luca"), "~other/work");
  // 未提供 home 时不展开 ~
  assert.equal(normalizePathInput("~/work"), "~/work");
});

test("pathBreadcrumbs 与 folderDisplayName: 拆分 POSIX 与 Windows 路径", () => {
  assert.deepEqual(pathBreadcrumbs("/"), [{ label: "/", path: "/" }]);
  assert.deepEqual(pathBreadcrumbs("/Users/luca/work/"), [
    { label: "/", path: "/" },
    { label: "Users", path: "/Users" },
    { label: "luca", path: "/Users/luca" },
    { label: "work", path: "/Users/luca/work" },
  ]);
  assert.equal(folderDisplayName("/"), "/");
  assert.equal(folderDisplayName("/Users/luca/work/"), "work");

  assert.deepEqual(pathBreadcrumbs("C:\\Users\\luca\\repo"), [
    { label: "C:\\", path: "C:\\" },
    { label: "Users", path: "C:\\Users" },
    { label: "luca", path: "C:\\Users\\luca" },
    { label: "repo", path: "C:\\Users\\luca\\repo" },
  ]);
  assert.equal(folderDisplayName("C:\\"), "C:\\");
  assert.equal(folderDisplayName("C:\\Users\\luca\\repo"), "repo");
});

test("visibleWindow: 计算虚拟列表起止与偏移，处理空表和超大列表", () => {
  assert.deepEqual(visibleWindow(0, 360, 0, 36), { start: 0, end: 0, totalHeight: 0, offsetY: 0 });
  assert.deepEqual(visibleWindow(0, 360, 5, 36, 4), { start: 0, end: 5, totalHeight: 180, offsetY: 0 });

  // 1000 项滚到中部：只渲染视口 + 上下缓冲
  const mid = visibleWindow(3600, 360, 1000, 36, 5);
  assert.equal(mid.start, 95);
  assert.equal(mid.end, 115);
  assert.equal(mid.totalHeight, 36000);
  assert.equal(mid.offsetY, 95 * 36);

  // 滚过头时钳制在末尾
  const bottom = visibleWindow(999999, 360, 1000, 36, 5);
  assert.equal(bottom.end, 1000);
  assert.equal(bottom.start, 985);

  // 首次尚未量出视口高度时用保底高度，保证首帧就有内容
  const firstFrame = visibleWindow(0, 0, 100, 40, 4);
  assert.equal(firstFrame.start, 0);
  assert.ok(firstFrame.end >= 10 && firstFrame.end <= 20);
});
