import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, until } from "./harness.test.ts";

/**
 * 主人排着的话存在服务端、由服务端发（product.md 第 157 条）：界面关着也照发；
 * 被停下、出错收场、app 重启过的按住不发，等主人回来处理。
 */

const said = (h: ReturnType<typeof setup>, id: string) =>
  h.sessions.get(id).events.flatMap((e) => (e.type === "user" ? [e.text] : []));
const ends = (h: ReturnType<typeof setup>, id: string) =>
  h.sessions.get(id).events.filter((e) => e.type === "turnEnd").length;
const queued = (h: ReturnType<typeof setup>, id: string) =>
  (h.sessions.raw(id)?.queued ?? []).map((q) => q.text);

async function fresh(h: ReturnType<typeof setup>) {
  const p = await h.projects.add();
  const meta = await h.sessions.create(p?.id ?? "", "codex");
  await until(() => h.sessions.list()[0]?.status === "ready");
  return meta.id;
}

test("一轮在跑时排两句：这一轮正常结束后服务端自己一句句发，按原来的顺序，不用界面在场", async () => {
  const h = setup();
  try {
    const id = await fresh(h);
    h.sessions.send(id, "TASK:hold a");
    await until(() => h.agents.prompts.length === 1);
    const one = h.sessions.queueSay(id, "one");
    h.sessions.queueSay(id, "two");
    assert.deepEqual(
      one.queued?.map((q) => q.text),
      ["one"],
      "回的元数据里带着排着的",
    );
    assert.deepEqual(queued(h, id), ["one", "two"]);
    assert.deepEqual(said(h, id), ["TASK:hold a"], "还没发");
    h.agents.release("a");
    await until(() => ends(h, id) === 3);
    assert.deepEqual(said(h, id), ["TASK:hold a", "one", "two"]);
    assert.deepEqual(queued(h, id), []);
    assert.equal(h.sessions.raw(id)?.queueHeld, undefined);
  } finally {
    h.sessions.shutdown();
  }
});

test("对话空着、前面也没排着的：不排，直接发；空着却还排着别的，新来的排在后面、排头当场发", async () => {
  const h = setup();
  try {
    const id = await fresh(h);
    h.sessions.queueSay(id, "hello");
    assert.deepEqual(queued(h, id), []);
    await until(() => ends(h, id) === 1);
    assert.deepEqual(said(h, id), ["hello"]);
    // 对话空着、存盘里却还排着一句（没被按住）：再排一句不能让它们一起干等
    const s = h.sessions.raw(id);
    assert.ok(s);
    h.store.put({ ...s, queued: [{ id: "left", text: "left over" }] });
    h.sessions.queueSay(id, "newer");
    await until(() => ends(h, id) === 3);
    assert.deepEqual(said(h, id), ["hello", "left over", "newer"]);
  } finally {
    h.sessions.shutdown();
  }
});

test("这一轮是被停下、出错收场的：排着的按住不发；主人拿回去就不再按着", async () => {
  for (const how of ["cancelled", "error"] as const) {
    const h = setup();
    try {
      const id = await fresh(h);
      h.sessions.send(id, "TASK:hold a");
      await until(() => h.agents.prompts.length === 1);
      h.sessions.queueSay(id, "one");
      h.sessions.queueSay(id, "two");
      if (how === "cancelled") await h.sessions.cancel(id, true);
      // 出错收场：这一轮跑到一半 agent 进程没了
      else h.agents.killAll();
      await until(() => ends(h, id) === 1);
      await new Promise((r) => setTimeout(r, 60));
      assert.deepEqual(said(h, id).length, 1, `${how}：没有自己发`);
      // agent 进程在一轮进行中没了：这一轮当场收尾，不一直挂在「工作中」
      assert.notEqual(h.sessions.list()[0]?.status, "running", how);
      assert.equal(h.sessions.list()[0]?.queueHeld, true, how);
      assert.deepEqual(queued(h, id), ["one", "two"]);
      // 主人回来把它们拿回输入框
      const taken = h.sessions.takeQueued(id);
      assert.deepEqual(
        taken.map((q) => q.text),
        ["one", "two"],
      );
      assert.equal(h.sessions.raw(id)?.queueHeld, undefined);
      assert.equal(h.sessions.raw(id)?.queued, undefined);
    } finally {
      h.sessions.shutdown();
    }
  }
});

test("agent 还在起的时候排的话：起好了就发；app 重启前排着没发的按住不发", async () => {
  const first = setup();
  let open = () => {};
  first.agents.opening.gate = new Promise((r) => {
    open = r;
  });
  const p = await first.projects.add();
  const meta = await first.sessions.create(p?.id ?? "", "codex");
  await until(() => first.sessions.list()[0]?.status === "starting");
  first.sessions.queueSay(meta.id, "early");
  assert.deepEqual(queued(first, meta.id), ["early"]);
  open();
  await until(() => ends(first, meta.id) === 1);
  assert.deepEqual(said(first, meta.id), ["early"]);
  // 再排一句，这一轮没结束就重启
  first.sessions.send(meta.id, "TASK:hold a");
  await until(() => first.agents.prompts.length === 2);
  first.sessions.queueSay(meta.id, "late");
  first.sessions.shutdown();
  first.projects.flush();
  const again = setup(first.root);
  try {
    assert.deepEqual(queued(again, meta.id), ["late"]);
    assert.equal(again.sessions.list()[0]?.queueHeld, true, "重启后按住");
    await new Promise((r) => setTimeout(r, 60));
    assert.ok(!said(again, meta.id).includes("late"), "没有自己发");
  } finally {
    again.sessions.shutdown();
  }
});

test("拿走一句、放回原处：别的还排着，顺序不变；排满了报 queueFull", async () => {
  const h = setup();
  try {
    const id = await fresh(h);
    h.sessions.send(id, "TASK:hold a");
    await until(() => h.agents.prompts.length === 1);
    for (const t of ["one", "two", "three"]) h.sessions.queueSay(id, t);
    const two = h.sessions.raw(id)?.queued?.[1];
    assert.equal(two?.text, "two");
    assert.deepEqual(
      h.sessions.takeQueued(id, two?.id).map((q) => q.text),
      ["two"],
    );
    assert.deepEqual(queued(h, id), ["one", "three"]);
    assert.deepEqual(h.sessions.takeQueued(id, "nope"), []);
    // 引导没送成：放回原来的位置
    h.sessions.queueSay(id, "two", [], 1);
    assert.deepEqual(queued(h, id), ["one", "two", "three"]);
    for (let i = 3; i < 50; i++) h.sessions.queueSay(id, `m${i}`);
    assert.throws(() => h.sessions.queueSay(id, "one too many"), /queueFull/);
    h.sessions.takeQueued(id);
    h.agents.release("a");
    await until(() => ends(h, id) === 1);
  } finally {
    h.sessions.shutdown();
  }
});
