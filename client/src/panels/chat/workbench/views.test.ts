import assert from "node:assert/strict";
import { test } from "node:test";
import { isViewKey } from "../../../../../server/src/contract/workbench.ts";
import { sessionViews, TASKS_VIEW } from "./views.ts";

test("任务总览是宿主自己的工作台视图：没有插件也在，排在插件视图后面，名字合工作台的格式", () => {
  const views = sessionViews([]);
  assert.deepEqual(
    views.map((v) => v.key),
    [TASKS_VIEW.key],
  );
  assert.equal(TASKS_VIEW.builtin, "tasks");
  assert.equal(isViewKey(TASKS_VIEW.key), true, "工作台存版面时认这个格式，不合格会被当坏数据丢掉");
  assert.equal(views.at(-1)?.key, TASKS_VIEW.key);
});
