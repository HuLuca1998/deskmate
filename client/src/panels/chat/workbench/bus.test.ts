import assert from "node:assert/strict";
import { test } from "node:test";
import { dropWaiting, registerWorkbench, showWhenReady, workbenchOf } from "./bus.ts";

const handle = (log: string[]) => ({
  show: (key: string) => {
    log.push(key);
    return true;
  },
  showing: () => false,
});

test("工作台挂着：马上开；摘掉以后找不到", () => {
  const log: string[] = [];
  const off = registerWorkbench("a", handle(log));
  assert.equal(showWhenReady("a", "ws/tree"), true);
  assert.deepEqual(log, ["ws/tree"]);
  off();
  assert.equal(workbenchOf("a"), undefined);
});

test("工作台还没挂上：留最后一个，挂上就开，只开一次", () => {
  const log: string[] = [];
  showWhenReady("b", "ws/tree");
  showWhenReady("b", "ws/preview");
  registerWorkbench("b", handle(log))();
  assert.deepEqual(log, ["ws/preview"]);
  registerWorkbench("b", handle(log))();
  assert.deepEqual(log, ["ws/preview"]);
});

test("对话面板关了：留着的不要了；旧的工作台晚摘不会摘掉新的", () => {
  const log: string[] = [];
  showWhenReady("c", "ws/tree");
  dropWaiting("c");
  const offOld = registerWorkbench("c", handle(log));
  assert.deepEqual(log, []);
  const fresh = handle(log);
  registerWorkbench("c", fresh);
  offOld();
  assert.equal(workbenchOf("c"), fresh);
});
