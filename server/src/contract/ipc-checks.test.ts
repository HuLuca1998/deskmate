import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DOCK_MAX_BYTES,
  readAppInfo,
  readFrameStats,
  readSavedDock,
  readUiCommand,
} from "./ipc-checks.ts";

const stats = {
  label: "menu",
  frames: 20,
  medianMs: 13.3,
  maxMs: 14,
  slowFrames: 0,
  waitMs: 4,
};

test("帧耗时：好的收下，缺项、越界、标签乱写的丢掉", () => {
  assert.deepEqual(readFrameStats(stats), stats);
  assert.equal(readFrameStats({ ...stats, frames: -1 }), undefined);
  assert.equal(readFrameStats({ ...stats, maxMs: Number.NaN }), undefined);
  assert.equal(readFrameStats({ ...stats, label: "<script>" }), undefined);
  assert.equal(readFrameStats({ ...stats, slowFrames: "0" }), undefined);
  assert.equal(readFrameStats({ ...stats, waitMs: undefined }), undefined);
  assert.equal(readFrameStats(null), undefined);
  assert.equal(readFrameStats([stats]), undefined);
});

test("主进程的指令：只认那几种", () => {
  assert.deepEqual(readUiCommand({ type: "open-settings" }), {
    type: "open-settings",
  });
  assert.deepEqual(readUiCommand({ type: "open-settings", tab: "look" }), {
    type: "open-settings",
    tab: "look",
  });
  assert.deepEqual(readUiCommand({ type: "reset-dock", extra: 1 }), {
    type: "reset-dock",
  });
  assert.equal(readUiCommand({ type: "rm -rf" }), undefined);
  assert.equal(readUiCommand("open-settings"), undefined);
});

test("存下来的版面：外形对、面板都认识才收", () => {
  const good = { grid: { root: {} }, panels: { home: {}, menu: {} } };
  assert.equal(readSavedDock(good, ["home", "menu"]), good);
  assert.equal(readSavedDock(good, ["home"]), null);
  assert.equal(readSavedDock({ grid: {}, panels: {} }, ["home"]), null);
  assert.equal(readSavedDock({ panels: { home: {} } }, ["home"]), null);
  assert.equal(readSavedDock("{}", ["home"]), null);
  assert.equal(readSavedDock(null, ["home"]), null);
});

test("存下来的版面：大得离谱的不收", () => {
  const huge = {
    grid: { pad: "x".repeat(DOCK_MAX_BYTES) },
    panels: { home: {} },
  };
  assert.equal(readSavedDock(huge, ["home"]), null);
});

test("主人和版本：两项都是字符串才收", () => {
  assert.deepEqual(readAppInfo({ owner: "luca", version: "0.1.0" }), {
    owner: "luca",
    version: "0.1.0",
  });
  assert.equal(readAppInfo({ owner: "", version: "0.1.0" }), undefined);
  assert.equal(readAppInfo({ owner: "luca" }), undefined);
  assert.equal(
    readAppInfo({ owner: "x".repeat(300), version: "1" }),
    undefined,
  );
  assert.equal(readAppInfo(null), undefined);
});
