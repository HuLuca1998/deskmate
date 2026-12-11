import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { progressOf } from "../contract/chat/tree.ts";
import { EventHub } from "../http/events-hub.ts";
import { taskTree } from "../modules/sessions/tree-view.ts";
import { fakeChatLaunch } from "../selfcheck/chat-agent.ts";
import { seedTeam } from "./seed-team.ts";
import { memoryServices } from "./services.ts";

/** 无头自查的示例数据（DESKMATE_SEED=team）：界面要看的每一种样子都得真的在里面 */

test("示例任务树：主对话有计划和目标，下级里有做完的、在干的（又派了一层）、等上级答的、出错的；角色有评分和按配置的统计", async () => {
  const services = memoryServices(new EventHub(), { launch: fakeChatLaunch });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seed-team-"));
  const project = await services.chat.projects.add(dir);
  assert.ok(project);
  await seedTeam(services.chat, project.id);

  const lead = services.chat.sessions
    .list()
    .find((s) => s.title === "Refactor the billing module");
  assert.ok(lead);
  const tree = taskTree(services.chat.sessions, lead.id);
  assert.equal(tree.plan.length, 5);
  assert.deepEqual(
    tree.children.map((c) => [c.role, c.job, c.step]),
    [
      ["explorer", "done", "Map the current billing flow"],
      ["implementer", "working", "Extract rate calculation"],
      ["implementer", "working", "Add regression tests"],
      ["reviewer", "failed", "Review and merge"],
    ],
  );
  const impl = tree.children[1];
  assert.equal(impl?.plan.length, 3);
  assert.deepEqual(
    impl?.children.map((c) => [c.role, c.job]),
    [["explorer", "done"]],
  );
  // 等上级答权限的那个：它的对话里有一张没答的卡
  const waiting = services.chat.sessions.get(tree.children[2]?.id ?? "");
  assert.ok(waiting.events.some((e) => e.type === "ask"));
  assert.ok(!waiting.events.some((e) => e.type === "answer"));
  const p = progressOf(tree);
  assert.deepEqual([p.total, p.working, p.finished, p.troubled], [8, 2, 2, 1]);

  const goal = services.chat.goals.get(lead.id);
  assert.equal(goal?.status, "paused");
  assert.equal(goal?.criteria.length, 3);
  const view = services.chat.roles.view();
  assert.deepEqual(
    view.roles.map((r) => [r.code, r.by]),
    [
      ["explorer", "owner"],
      ["implementer", "owner"],
      ["reviewer", "owner"],
      ["doc-writer", "agent"],
    ],
  );
  assert.equal(view.stats.explorer?.calls, 2);
  assert.equal(view.stats.explorer?.average, 82);
  assert.ok(
    view.configs.some(
      (c) => c.taskType === "code exploration" && c.rated === 2,
    ),
  );
  assert.ok(view.calls.some((c) => c.ownerScore === 80));
  services.chat.sessions.shutdown();
});
