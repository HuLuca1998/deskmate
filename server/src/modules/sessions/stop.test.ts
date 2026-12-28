import assert from "node:assert/strict";
import { test } from "node:test";
import { tree } from "./dispatch-harness.test.ts";
import { items, setup, until } from "./harness.test.ts";

/**
 * 「停止」和启动卡住的几处（2026-12-28 走查）：不在一轮里也停得了、轮外起进程卡住到点收掉、
 * 主对话点了停止不被下级的通知叫醒（「停」是刹车）。
 */

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
const errorKeys = (h: ReturnType<typeof setup>, id: string) =>
  items(h.sessions, id).flatMap((i) =>
    i.kind === "error" ? [i.errorKey] : [],
  );

test("不在一轮里时点停止：在等的卡收掉，状态回到就绪（以前点了没反应）", async () => {
  const { projects, sessions, owner } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  try {
    // 网关替别人开的卡：这时没有一轮在跑，状态是「等你答复」
    const asking = sessions.askTool("tok1", {
      title: "Files · search",
      effect: "local",
      args: {},
    });
    await until(() => owner.list()[0]);
    assert.equal(sessions.list()[0]?.status, "waiting");
    // 等主人的卡不带「交给上级」的标记
    const card = sessions.get(meta.id).events.find((e) => e.type === "ask");
    assert.equal(card?.type === "ask" && card.routed, undefined);
    await sessions.cancel(meta.id, true);
    // 被取消的卡对网关是「没答上」
    assert.equal(await asking, "timeout");
    assert.equal(owner.list().length, 0);
    await until(() => sessions.list()[0]?.status === "ready");
  } finally {
    sessions.shutdown();
  }
});

test("新建对话时 agent 握手、建会话一直不回：到点收掉，对话标成出错、说是没启动好；再说话重新起", async () => {
  for (const stuck of ["init", "new"] as const) {
    const h = setup(
      undefined,
      undefined,
      60_000,
      undefined,
      undefined,
      undefined,
      {
        startMs: 60,
      },
    );
    try {
      const p = await h.projects.add();
      if (stuck === "init") h.agents.faults.hangInit = true;
      else h.agents.opening.gate = new Promise(() => {});
      const meta = await h.sessions.create(p?.id ?? "", "codex");
      await until(() => h.sessions.list()[0]?.status === "error");
      assert.equal(h.sessions.list()[0]?.error, "err.chat.startTimeout", stuck);
      assert.deepEqual(errorKeys(h, meta.id), ["err.chat.startTimeout"], stuck);
      // 好了之后再说话：重新起，照常回
      h.agents.faults.hangInit = false;
      delete h.agents.opening.gate;
      h.sessions.send(meta.id, "hello");
      await until(() =>
        h.sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
      );
      assert.ok(
        items(h.sessions, meta.id).some((i) => i.kind === "text"),
        `${stuck}：重新起之后回话了`,
      );
    } finally {
      h.sessions.shutdown();
    }
  }
});

test("主对话点了停止：下级交活的通知不把它叫醒，留在盘上；主人再说话，那一轮结束后照常投", async () => {
  const t = await tree();
  try {
    // 主对话在跑一轮，名下一个下级在干活
    t.sessions.send(t.lead, "TASK:hold lead");
    await t.holding("lead");
    const child = await t.start(t.lead, "TASK:hold kid");
    await t.holding("kid");
    // 主人点停止（接口来的那种）
    await t.sessions.cancel(t.lead, true);
    await until(() => (t.sessions.busy(t.lead) ? undefined : true));
    // 下级交活
    t.agents.release("kid");
    await until(() => t.sessions.raw(child)?.job === "done");
    await tick(120);
    const noticed = () => t.told(t.lead).filter((e) => e.type === "notice");
    assert.equal(noticed().length, 0, "没被叫醒");
    assert.equal(t.sessions.busy(t.lead), false);
    assert.equal(t.boxed(t.lead).length, 1, "通知留在盘上");
    // 主人再说话：这一轮结束后通知照常投
    t.sessions.send(t.lead, "hello");
    const woke = await until(() => noticed()[0]);
    assert.match(woke.text, /"type": "finished"/);
  } finally {
    t.sessions.shutdown();
  }
});

test("别的 agent、Deskmate 自己停的不算刹车：下级交活照常叫醒上级", async () => {
  const t = await tree();
  try {
    t.sessions.send(t.lead, "TASK:hold lead");
    await t.holding("lead");
    const child = await t.start(t.lead, "TASK:hold kid");
    await t.holding("kid");
    await t.sessions.cancel(t.lead);
    await until(() => (t.sessions.busy(t.lead) ? undefined : true));
    t.agents.release("kid");
    await until(() => t.sessions.raw(child)?.job === "done");
    const woke = await until(() =>
      t.told(t.lead).find((e) => e.type === "notice"),
    );
    assert.match(woke.text, /"type": "finished"/);
  } finally {
    t.sessions.shutdown();
  }
});

test("整棵任务树停下：名下在干的下级（连它们各自的下级）都被停、标成被停，不往上报；回停了哪几个", async () => {
  const t = await tree();
  try {
    t.sessions.send(t.lead, "TASK:hold lead");
    await t.holding("lead");
    const kid = await t.start(t.lead, "TASK:hold kid");
    await t.holding("kid");
    const grand = await t.start(kid, "TASK:hold grand");
    await t.holding("grand");
    // 接口做的就是这两步：先停名下的，再停这个对话自己这一轮（算主人点的）
    const stopped = t.sessions.stopTree(t.lead);
    await t.sessions.cancel(t.lead, true);
    assert.deepEqual([...stopped].sort(), [kid, grand].sort());
    await until(() =>
      [t.lead, kid, grand].some((id) => t.sessions.busy(id)) ? undefined : true,
    );
    assert.equal(t.sessions.raw(kid)?.job, "stopped");
    assert.equal(t.sessions.raw(grand)?.job, "stopped");
    await tick(120);
    assert.equal(
      t.told(t.lead).filter((e) => e.type === "notice").length,
      0,
      "被停的不往上报、主对话没被叫醒",
    );
    // 没派过下级的对话：没什么可停的
    assert.deepEqual(t.sessions.stopTree(grand), []);
  } finally {
    t.sessions.shutdown();
  }
});
