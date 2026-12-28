import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { JsonFile } from "../../store/json-file.ts";
import { tree } from "../sessions/dispatch-harness.test.ts";
import { until } from "../sessions/harness.test.ts";
import { createGoals } from "./wire.ts";

/** app 重启之后的目标（adr-026 §3.14，product.md 第 128 条 2026-12-28 补记） */

test("重启时还在进行中的目标：启动后收成已停下、写明是重启打断的，落盘；别的状态原样；主人点继续当场发出下一轮", async () => {
  const t = await tree();
  /** 起一份目标服务，读的是同一份存盘：再起一份就是「重启之后」 */
  const boot = () =>
    createGoals({
      file: new JsonFile(t.root, "goals.json"),
      events: t.events,
      sessions: () => t.sessions,
      projects: () => t.projects,
      run: async () => ({ ok: false, tail: "" }),
      fingerprint: async () => "p",
    });
  const before = boot();
  before.save({ session: t.lead, objective: "ship it" });
  const other = (await t.sessions.create(t.project.id, "codex")).id;
  before.save({ session: other, objective: "later" });
  before.act(other, "pause");
  assert.equal(before.get(t.lead)?.status, "active");
  before.flush();

  const after = boot();
  const g = after.get(t.lead);
  assert.equal(g?.status, "blocked");
  assert.equal(g?.reason, "goal.interrupted");
  assert.equal(after.get(other)?.status, "paused", "主人暂停的不动");
  assert.equal(after.get(other)?.reason, undefined);
  // 收成停下这件事本身落了盘
  after.flush();
  const onDisk = JSON.parse(
    fs.readFileSync(path.join(t.root, "goals.json"), "utf8"),
  ) as { goals: { session: string; status: string }[] };
  assert.equal(
    onDisk.goals.find((x) => x.session === t.lead)?.status,
    "blocked",
  );

  // 主人点「继续」：回到进行中，当场发出一轮
  const told = t.told(t.lead).length;
  const resumed = after.act(t.lead, "resume");
  assert.equal(resumed?.status, "active");
  assert.equal(resumed?.reason, undefined);
  await until(() => (t.told(t.lead).length > told ? true : undefined));
  assert.equal(after.get(t.lead)?.turns, 1);
  t.sessions.shutdown();
});
