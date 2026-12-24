import assert from "node:assert/strict";
import { test } from "node:test";
import { tick, tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";

/** 归档从主对话发起、往下递归（adr-026 §3.10）：先补评分，再逐层归档。装配见 dispatch-harness.test.ts */

/** 假 agent 收到「要归档了，请补评分」的那一轮话有几次 */
const asked = (t: { agents: { seen: { prompts: string[] } } }) =>
  t.agents.seen.prompts.filter((p) => p.includes("is being archived")).length;

/** 派出两个下级、等它们交活、等上级被叫醒的那一轮也结束 */
async function twoDone(t: Awaited<ReturnType<typeof tree>>) {
  const a = await t.start(t.lead, "TASK:echo a", "reviewer");
  const b = await t.start(t.lead, "TASK:echo b", "reviewer");
  await until(() => (t.roles.unrated(t.lead).length === 2 ? true : undefined));
  await until(() => t.told(t.lead)[0]);
  await until(() => (t.sessions.busy(t.lead) ? undefined : true));
  await tick();
  return { a, b };
}

const archivedAt = (t: Awaited<ReturnType<typeof tree>>, id: string) =>
  t.sessions.raw(id)?.archivedAt;

test("归档主对话：先请它给没打分的下级补评分，等这一轮结束再把下级一起归档；评了的记上，没评的照常归档", async () => {
  const t = await tree({ rateMs: 5000 });
  const { a, b } = await twoDone(t);
  const archiving = t.sessions.update(t.lead, { archived: true });
  await until(() => (asked(t) === 1 ? true : undefined));
  // 那一轮话里列着两个下级；这时谁都还没归档，主对话的进程还开着
  const words = t.told(t.lead).at(-1)?.text ?? "";
  assert.match(words, /agents__rate/);
  assert.ok(words.includes(a) && words.includes(b));
  assert.equal(archivedAt(t, t.lead), undefined);
  assert.equal(archivedAt(t, a), undefined);
  // 主 agent 这一轮里只评了一个
  assert.deepEqual(await t.call(t.lead, "rate", { id: a, score: 70 }), {
    rated: a,
    score: 70,
  });
  t.agents.release("archive");
  // 还有一个没评：再请一次，说明上一次没算数，只列没评的那个；这次还不评就照常归档
  await until(() => (asked(t) === 2 ? true : undefined));
  const again = t.told(t.lead).at(-1)?.text ?? "";
  assert.match(again, /still unrated/);
  assert.ok(again.includes(b) && !again.includes(a));
  assert.doesNotMatch(words, /still unrated/);
  await until(() =>
    t.agents.seen.prompts.filter((p) => p.includes("is being archived"))
      .length === 2
      ? true
      : undefined,
  );
  t.agents.release("archive");
  await archiving;
  assert.equal(asked(t), 2);
  for (const id of [t.lead, a, b])
    assert.equal(typeof archivedAt(t, id), "number", id);
  assert.equal(t.roles.call(a)?.score, 70);
  assert.equal(t.roles.call(b)?.score, undefined);
  assert.deepEqual(t.roles.view().stats.reviewer, {
    calls: 2,
    rated: 1,
    average: 70,
  });
  // 进程都关了
  for (const s of t.sessions.list()) assert.equal(s.status, "idle", s.id);
  t.sessions.shutdown();
});

test("补评分的那一轮迟迟不结束：到点就照常归档，不卡住", async () => {
  const t = await tree({ rateMs: 60 });
  const { a, b } = await twoDone(t);
  await t.sessions.update(t.lead, { archived: true });
  assert.equal(asked(t), 1);
  for (const id of [t.lead, a, b])
    assert.equal(typeof archivedAt(t, id), "number", id);
  assert.equal(t.roles.unrated(t.lead).length, 2);
  t.sessions.shutdown();
});

test("往下递归：每一层由派它的那个 agent 补评分，最底层的也归档", async () => {
  const t = await tree({ rateMs: 5000 });
  const mid = await t.start(t.lead, "TASK:hold m");
  await t.holding("m");
  const leaf = await t.start(mid, "TASK:echo leaf");
  await until(() => (t.roles.call(leaf)?.result === "done" ? true : undefined));
  t.agents.release("m");
  await until(() => (t.roles.call(mid)?.result === "done" ? true : undefined));
  await until(() => t.told(t.lead)[0]);
  await until(() => (t.sessions.busy(t.lead) ? undefined : true));
  await tick();
  const archiving = t.sessions.update(t.lead, { archived: true });
  // 先问主对话（给中间层打分），放行后再问中间层（给最底层打分）
  await until(() => (asked(t) === 1 ? true : undefined));
  assert.ok(t.told(t.lead).at(-1)?.text.includes(mid));
  await t.call(t.lead, "rate", { id: mid, score: 60 });
  t.agents.release("archive");
  await until(() => (asked(t) === 2 ? true : undefined));
  assert.ok(t.told(mid).at(-1)?.text.includes(leaf));
  await t.call(mid, "rate", { id: leaf, score: 90 });
  t.agents.release("archive");
  await archiving;
  for (const id of [t.lead, mid, leaf])
    assert.equal(typeof archivedAt(t, id), "number", id);
  assert.equal(t.roles.call(mid)?.score, 60);
  assert.equal(t.roles.call(leaf)?.score, 90);
  t.sessions.shutdown();
});

test("归档时还在干活的下级：先停掉（记成被停）再归档；没有下级、下级都评过的不多发那一轮话", async () => {
  const t = await tree({ rateMs: 60 });
  const child = await t.start(t.lead, "TASK:hold w");
  await t.holding("w");
  await t.sessions.update(t.lead, { archived: true });
  assert.equal(t.sessions.raw(child)?.job, "stopped");
  assert.equal(t.roles.call(child)?.result, "stopped");
  assert.equal(typeof archivedAt(t, child), "number");
  // 被停的也算交了活、没评分：问过一次
  assert.equal(asked(t), 1);
  // 没有下级的对话：归档不发那一轮话
  const lone = (await t.sessions.create(t.project.id, "codex")).id;
  await t.sessions.update(lone, { archived: true });
  assert.equal(asked(t), 1);
  t.sessions.shutdown();
});

test("下级都评过了：归档不再问，直接逐层归档", async () => {
  const t = await tree({ rateMs: 5000 });
  const { a, b } = await twoDone(t);
  await t.call(t.lead, "rate", { id: a, score: 50 });
  await t.call(t.lead, "rate", { id: b, score: 60 });
  await t.sessions.update(t.lead, { archived: true });
  assert.equal(asked(t), 0);
  for (const id of [t.lead, a, b])
    assert.equal(typeof archivedAt(t, id), "number", id);
  t.sessions.shutdown();
});

test("第一次就都评完了：不再请第二次", async () => {
  const t = await tree({ rateMs: 5000 });
  const { a, b } = await twoDone(t);
  const archiving = t.sessions.update(t.lead, { archived: true });
  await until(() => (asked(t) === 1 ? true : undefined));
  for (const id of [a, b]) await t.call(t.lead, "rate", { id, score: 60 });
  t.agents.release("archive");
  await archiving;
  assert.equal(asked(t), 1);
  t.sessions.shutdown();
});

test("恢复主对话：跟着它一起被归档的下级一起回来；主人在那之前单独归档过的不动", async () => {
  const t = await tree({ rateMs: 200 });
  const { a, b } = await twoDone(t);
  // 主人先单独归档了 b
  await t.sessions.update(b, { archived: true });
  await t.sessions.update(t.lead, { archived: true });
  assert.notEqual(archivedAt(t, a), undefined);
  assert.equal(t.sessions.raw(a)?.archivedWith, t.lead);
  assert.equal(t.sessions.raw(b)?.archivedWith, undefined);
  await t.sessions.update(t.lead, { archived: false });
  assert.equal(archivedAt(t, t.lead), undefined);
  assert.equal(archivedAt(t, a), undefined, "跟着归档的下级一起恢复");
  assert.equal(t.sessions.raw(a)?.archivedWith, undefined);
  assert.notEqual(archivedAt(t, b), undefined, "单独归档的那个还归档着");
  t.sessions.shutdown();
});
