import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionsApi } from "./api.ts";
import { setup, until } from "./harness.test.ts";

/** 归档（product.md 第 90 条 2026-12-04 追加）：关进程、留记录、存得住；取消归档、再说话都回到活跃 */

test("归档：记下时间、关掉进程，跑到一半的一轮算停下（不记出错），记录和挂载留着；重启后还是归档的", async () => {
  const { root, projects, sessions, owner, mounts } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  sessions.send(meta.id, "perm");
  await until(() => owner.list()[0]);
  const before = Date.now();
  const archived = await sessions.update(meta.id, { archived: true });
  assert.ok((archived.archivedAt ?? 0) >= before, "记下归档时间");
  assert.equal(archived.status, "idle", "进程关了");
  assert.equal(owner.list().length, 0, "没答的卡片收掉");
  // 一轮跑到一半归档：卡片和这一轮都算停下，不记成出错
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const events = sessions.get(meta.id).events;
  assert.deepEqual(
    events.flatMap((e) => (e.type === "answer" ? [e.state] : [])),
    ["cancelled"],
  );
  assert.deepEqual(
    events.flatMap((e) => (e.type === "turnEnd" ? [e.stop] : [])),
    ["cancelled"],
  );
  assert.equal(
    events.some((e) => e.type === "error"),
    false,
  );
  assert.equal(
    mounts.filter((m) => m.startsWith("removed")).length,
    0,
    "挂载不撤",
  );
  const again = await sessions.update(meta.id, { archived: true });
  assert.equal(again.archivedAt, archived.archivedAt, "再归档一次不改时间");
  sessions.shutdown();

  const reopened = setup(root).sessions;
  assert.equal(reopened.list()[0]?.archivedAt, archived.archivedAt);
  assert.ok(reopened.get(meta.id).events.length > 0, "记录还在");
});

test("取消归档去掉时间；归档的对话再说话也回到活跃并照常跑一轮", async () => {
  const { projects, sessions } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await sessions.update(meta.id, { archived: true });
  const back = await sessions.update(meta.id, { archived: false });
  assert.equal(back.archivedAt, undefined);
  assert.equal("archivedAt" in back, false, "不留空字段");

  await sessions.update(meta.id, { archived: true });
  const sent = sessions.send(meta.id, "hello");
  assert.equal(sent.archivedAt, undefined);
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  sessions.shutdown();
});

test("接口：archived 只认布尔值", async () => {
  const { projects, sessions } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  const api = sessionsApi(sessions);
  const call = (archived: unknown) =>
    api.sessionsUpdate({ body: { id: meta.id, archived } } as never);
  await assert.rejects(async () => call("yes"), /invalid|40001/);
  await assert.rejects(async () => call(1), /invalid|40001/);
  assert.ok(((await call(true)) as { archivedAt?: number }).archivedAt);
  sessions.shutdown();
});

test("起进程途中归档：不再往下接（agent 那边不新建会话），进程关掉", async () => {
  const { projects, sessions, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  // create 回来时握手还在路上
  await sessions.update(meta.id, { archived: true });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(
    agents.log.filter((l) => l.startsWith("new")),
    [],
    "归档后没有接着新建会话",
  );
  assert.equal(sessions.get(meta.id).meta.status, "idle");
});

test("删掉一个正在跑的对话：之后空闲到点不出错（定时器不再找已经删了的对话）", async () => {
  const errors: unknown[] = [];
  const onError = (err: unknown) => errors.push(err);
  process.on("uncaughtException", onError);
  try {
    const { projects, sessions, owner } = setup(undefined, undefined, 20);
    const p = await projects.add();
    const meta = await sessions.create(p?.id ?? "", "codex");
    sessions.send(meta.id, "perm");
    await until(() => owner.list()[0]);
    sessions.delete(meta.id);
    await new Promise((r) => setTimeout(r, 80));
    assert.deepEqual(errors, []);
  } finally {
    process.off("uncaughtException", onError);
  }
});

test("归档带着不对的配置项：报错，什么都不变（进程不关、不算归档）", async () => {
  const { projects, sessions } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.get(meta.id).meta.status === "ready");
  await assert.rejects(
    sessions.update(meta.id, {
      archived: true,
      config: { id: "mode", value: "nope" },
    }),
    /invalid/,
  );
  const now = sessions.get(meta.id).meta;
  assert.equal(now.archivedAt, undefined);
  assert.equal(now.status, "ready", "进程还连着");
});
