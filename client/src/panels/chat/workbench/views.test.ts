import assert from "node:assert/strict";
import { test } from "node:test";
import { isViewKey } from "../../../../../server/src/contract/workbench.ts";
import { ENV_VIEW, GOAL_VIEW, sessionViews, TASKS_VIEW } from "./views.ts";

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
