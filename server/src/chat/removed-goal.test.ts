import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { testCore } from "../testing/core.ts";

/** 整套装起来看（真的 createCore）：对话删了、项目移除了，它的目标跟着清——这条线是在装配里接的，单测测不到 */

test("删对话、移除项目：对话的目标一起清，不留在存盘里", async () => {
  const core = await testCore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "goal-"));
  try {
    const { projects, sessions, goals } = core.services.chat;
    const project = await projects.add(dir);
    assert.ok(project);
    const a = await sessions.create(project.id, "codex");
    const b = await sessions.create(project.id, "codex");
    for (const s of [a, b])
      goals.save({ session: s.id, objective: "ship it", criteria: [] });
    assert.ok(goals.get(a.id) && goals.get(b.id), "目标存上了");
    sessions.delete(a.id);
    assert.equal(goals.get(a.id), undefined, "删对话：它的目标没了");
    assert.ok(goals.get(b.id), "别的对话的目标不动");
    projects.delete(project.id);
    assert.equal(goals.get(b.id), undefined, "移除项目：里面对话的目标也没了");
  } finally {
    await core.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
