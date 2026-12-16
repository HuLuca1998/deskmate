import assert from "node:assert/strict";
import { test } from "node:test";
import { isViewKey } from "../../../../../server/src/contract/workbench.ts";
import { ENV_VIEW, GOAL_VIEW, LAUNCHER_VIEW, parseRemembered, reopenKeys, sessionViews, TASKS_VIEW } from "./views.ts";

test("目标、任务总览、环境信息是宿主自己的工作台视图：没有插件也在，排在插件视图后面，名字合工作台的格式", () => {
  const views = sessionViews([]);
  assert.deepEqual(
    views.map((v) => v.key),
    [GOAL_VIEW.key, TASKS_VIEW.key, ENV_VIEW.key],
  );
  assert.deepEqual(
    views.map((v) => v.builtin),
    ["goal", "tasks", "env"],
  );
  for (const v of views) assert.equal(isViewKey(v.key), true, "工作台存版面时认这个格式，不合格会被当坏数据丢掉");
});

test("子对话没有目标：清单里不列目标视图，任务总览、环境信息照列", () => {
  assert.deepEqual(
    sessionViews([], { main: false }).map((v) => v.key),
    [TASKS_VIEW.key, ENV_VIEW.key],
  );
});

test("reopenKeys：工作台开关再打开时开回上次那些，清单里没了的、启动清单自己都跳过；一个都没有就开启动清单", () => {
  const views = sessionViews([]);
  assert.deepEqual(reopenKeys([TASKS_VIEW.key, "gone/view"], views), [TASKS_VIEW.key]);
  assert.deepEqual(reopenKeys([], views), [LAUNCHER_VIEW.key]);
  assert.deepEqual(reopenKeys(["gone/view", LAUNCHER_VIEW.key], views), [LAUNCHER_VIEW.key]);
  assert.equal(
    views.some((v) => v.hidden),
    false,
    "启动清单不列进「+」和快捷键",
  );
});

test("parseRemembered：本地存储读回来的当 unknown 查，坏的当没有", () => {
  assert.deepEqual(parseRemembered(JSON.stringify(["a/b", 3, "c/d"])), ["a/b", "c/d"]);
  assert.deepEqual(parseRemembered("{not json"), []);
  assert.deepEqual(parseRemembered(JSON.stringify({ a: 1 })), []);
  assert.deepEqual(parseRemembered(null), []);
});
