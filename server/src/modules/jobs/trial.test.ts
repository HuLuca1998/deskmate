import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "../sessions/harness.test.ts";
import { world } from "./jobs-harness.test.ts";

test("对照：同一个 trial 的几路排成一张表，全评完之前蒙着眼", async () => {
  const w = await world();
  const ids: string[] = [];
  for (const tag of ["ta", "tb"]) {
    const r = await w.call("jobs__start", {
      role: "worker",
      task: `TASK:hold ${tag}`,
      workspace: "shared",
      trial: "fix-greet",
    });
    ids.push(String(r.job));
    await until(() =>
      w.ctx.agents.seen.prompts.some((p) => p.includes(`TASK:hold ${tag}`)),
    );
    await w.task(String(r.session), "task__report", {
      summary: "ok",
      items: [{ criterion: "1", status: "done" }],
    });
    w.ctx.agents.release(tag);
  }
  // 另一路不在这个对照里
  await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo x",
    workspace: "shared",
  });
  await until(() => w.events.filter((e) => e.kind === "report").length === 2);
  const list = await w.call("jobs__trial", {});
  assert.deepEqual(list.trials, [
    { trial: "fix-greet", jobs: 2, running: 0, rated: 0 },
  ]);
  const blind = await w.call("jobs__trial", { trial: "fix-greet" });
  assert.equal(blind.blind, true);
  const rows = blind.rows as Record<string, unknown>[];
  assert.deepEqual(
    rows.map((r) => r.row),
    ["A", "B"],
  );
  assert.equal(rows[0]?.delivered, true);
  assert.equal(rows[0]?.agent, undefined);
  assert.equal(rows[0]?.role, undefined);
  for (const job of ids)
    await w.call("jobs__rate", { job, dimensions: { correct: 80 } });
  const open = await w.call("jobs__trial", { trial: "fix-greet" });
  assert.equal(open.blind, false);
  const r0 = (open.rows as Record<string, unknown>[])[0];
  assert.equal(r0?.role, "worker");
  assert.equal(r0?.score, 80);
  assert.ok(r0?.agent);
  const missing = await w.call("jobs__trial", { trial: "nope" });
  assert.match(JSON.stringify(missing), /No job of yours has trial nope/);
});
