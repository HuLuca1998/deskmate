import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_WORKBENCH } from "../../contract/workbench.ts";
import { JsonFile } from "../../store/json-file.ts";
import { DockService, WORKBENCH_KEEP } from "./service.ts";

/** 只放内存的存盘：写进去的下次读得回来 */
function memoryFile(initial: unknown = null) {
  let value = initial;
  const file = new JsonFile(undefined, "x.json");
  file.read = () => value;
  file.write = (v: unknown) => {
    value = JSON.parse(JSON.stringify(v));
  };
  return { file, peek: () => value };
}

const state = (size: number) => ({
  v: 1,
  slots: { "ws/tree": { dock: "left", size } },
  layout: { grid: { root: {} }, panels: { chat: {}, "ws/tree": {} } },
});

test("工作台版面按对话各存各的，没存过的是只有对话", () => {
  const { file } = memoryFile();
  const dock = new DockService(memoryFile().file, file);
  assert.deepEqual(dock.getWorkbench("a"), EMPTY_WORKBENCH);
  assert.equal(dock.saveWorkbench("a", state(240)), true);
  assert.equal(dock.saveWorkbench("b", state(300)), true);
  assert.equal(dock.getWorkbench("a").slots["ws/tree"]?.size, 240);
  assert.equal(dock.getWorkbench("b").slots["ws/tree"]?.size, 300);
  // 重开 app：从盘上读回来还在
  assert.equal(
    new DockService(memoryFile().file, file).getWorkbench("b").slots["ws/tree"]
      ?.size,
    300,
  );
});

test("对话 id 不对不存；存回「只有对话、没记过位置」等于删掉", () => {
  const { file, peek } = memoryFile();
  const dock = new DockService(memoryFile().file, file);
  assert.equal(dock.saveWorkbench("../x", state(240)), false);
  assert.equal(dock.saveWorkbench(undefined, state(240)), false);
  dock.saveWorkbench("a", state(240));
  dock.saveWorkbench("a", { v: 1, slots: {} });
  assert.deepEqual((peek() as { sessions: object }).sessions, {});
});

test("超过上限挤掉最久没存过的", () => {
  let now = 0;
  const { file } = memoryFile();
  const dock = new DockService(memoryFile().file, file, () => ++now);
  for (let i = 0; i <= WORKBENCH_KEEP; i++)
    dock.saveWorkbench(`s${i}`, state(240));
  assert.deepEqual(dock.getWorkbench("s0"), EMPTY_WORKBENCH);
  assert.equal(dock.getWorkbench("s1").slots["ws/tree"]?.size, 240);
  assert.equal(
    dock.getWorkbench(`s${WORKBENCH_KEEP}`).slots["ws/tree"]?.size,
    240,
  );
});

test("盘上的东西是坏的：当没存过，不抛", () => {
  for (const bad of [
    "x",
    { v: 2 },
    { v: 1, sessions: [1] },
    { v: 1, sessions: { "a/b": {}, ok: 3 } },
  ]) {
    const dock = new DockService(memoryFile().file, memoryFile(bad).file);
    assert.deepEqual(dock.getWorkbench("ok"), EMPTY_WORKBENCH);
  }
});
