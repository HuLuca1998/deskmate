import assert from "node:assert/strict";
import { test } from "node:test";
import { tick, tree } from "./dispatch-harness.test.ts";

/** Deskmate 自己请来看事的子对话（目标的验收角色，adr-026 §3.14） */

test("验收角色：拿到它最后说的话就归档；不通知上级、不记调用、没有派活工具，上级看不了也发不了话", async () => {
  const t = await tree();
  const said = await t.dispatch.review(t.lead, "TASK:echo verdict");
  assert.equal(said, "done verdict");
  const r = t.sessions.all().find((s) => s.parent === t.lead);
  assert.ok(r);
  assert.equal(r.role, "~reviewer");
  assert.equal(r.job, "done");
  assert.notEqual(r.archivedAt, undefined);
  assert.deepEqual(t.dispatch.tools(r.id), []);
  await tick(60);
  assert.deepEqual(t.boxed(t.lead), []);
  assert.deepEqual(
    t.told(t.lead).filter((e) => e.type === "notice"),
    [],
  );
  assert.deepEqual(t.roles.view().stats, {});
  for (const name of ["peek", "stop"])
    assert.match(
      String((await t.call(t.lead, name, { id: r.id })).error),
      /No such helper/,
    );
  t.sessions.shutdown();
});

test("验收角色要权限：一律不给，不找上级也不找主人", async () => {
  const t = await tree();
  const said = await t.dispatch.review(t.lead, "TASK:perm");
  assert.match(String(said), /cancelled/);
  assert.deepEqual(t.owner.list(), []);
  assert.deepEqual(t.boxed(t.lead), []);
  t.sessions.shutdown();
});

test("验收角色到点没回：算没验成，它被停掉并归档，不占树上的名额", async () => {
  const t = await tree({ reviewMs: 80 });
  assert.equal(await t.dispatch.review(t.lead, "TASK:hold r"), undefined);
  const r = t.sessions.all().find((s) => s.parent === t.lead);
  assert.equal(r?.job, "failed");
  assert.equal(t.sessions.busy(r?.id ?? ""), false);
  assert.notEqual(r?.archivedAt, undefined);
  t.agents.release("r");
  t.sessions.shutdown();
});
