import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IDLE_PROGRESS,
  readUpdateState,
  type UpdateState,
} from "./update-state.ts";

const good: UpdateState = {
  info: {
    currentVersion: "0.1.0",
    repo: null,
    latestVersion: null,
    hasUpdate: false,
    pending: [{ version: "0.1.1", notes: "修了", publishedAt: "", url: "" }],
    pendingMore: 0,
    checkedAt: null,
    checkError: null,
    canApply: false,
    checking: false,
  },
  progress: IDLE_PROGRESS,
};

test("更新状态：好的照收", () => {
  assert.deepEqual(readUpdateState(good), good);
  const withMsg = {
    ...good,
    info: {
      ...good.info,
      checkError: { key: "err.update.github", params: { status: 502 } },
    },
    progress: {
      ...good.progress,
      message: { key: "update.progress.downloading", params: {} },
    },
  };
  assert.deepEqual(readUpdateState(withMsg), withMsg);
});

test("更新状态：有一项不对就整份不收", () => {
  const bad = [
    null,
    { info: good.info },
    { ...good, info: { ...good.info, hasUpdate: "yes" } },
    { ...good, info: { ...good.info, repo: 3 } },
    { ...good, info: { ...good.info, pending: [{ version: 1 }] } },
    { ...good, progress: { ...good.progress, phase: "exploding" } },
    { ...good, progress: { ...good.progress, downloaded: -1 } },
    {
      ...good,
      progress: { ...good.progress, total: Number.POSITIVE_INFINITY },
    },
  ];
  for (const raw of bad) assert.equal(readUpdateState(raw), undefined);
});
