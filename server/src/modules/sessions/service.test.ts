import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { SessionStore } from "../../chat/store.ts";
import type { ChatEvent } from "../../contract/chat/events.ts";
import { foldChat } from "../../contract/chat/fold.ts";
import { describeForm } from "../../contract/chat/form.ts";
import { items, setup, textOf, until } from "./harness.test.ts";
import { openTurn } from "./session-tree.ts";

/**
 * 整条对话的流程（adr-017）：用进程内的假 agent（harness.test.ts）代替 codex、agy，
 * 走握手、新建、一轮、权限卡、提问表单、停下、进程退出、resume 后重设配置、app 重启后的失效。
 */

test("新对话用这家的默认值（会话建好后设上），agent 回的配置项连同版本交给 agent 设置", async () => {
  const seen: string[] = [];
  const { projects, sessions } = setup(undefined, undefined, undefined, {
    chosenFor: (agent): Record<string, string> =>
      agent === "codex" ? { mode: "auto" } : {},
    observe: (agent, config, version) =>
      seen.push(
        `${agent} ${config.map((c) => `${c.id}=${c.value}`).join(",")} ${version}`,
      ),
    icon: (agent) =>
      agent === "codex" ? "data:image/png;base64,AA==" : undefined,
  });
  const p = await projects.add();
  assert.ok(p);
  await sessions.create(p.id, "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  assert.equal(sessions.list()[0]?.config[0]?.value, "auto");
  assert.deepEqual(seen, ["codex mode=ask 1.2.3", "codex mode=auto 1.2.3"]);
  const listed = await sessions.listAgents();
  assert.equal(
    listed.find((a) => a.id === "codex")?.icon,
    "data:image/png;base64,AA==",
  );
  assert.equal(listed.find((a) => a.id === "agy")?.icon, undefined);
});

test("新建、一轮正文、标题和用量、配置项；没装的 agent 不让建", async () => {
  const { projects, sessions, agents } = setup();
  const p = await projects.add();
  assert.ok(p);
  await assert.rejects(sessions.create(p.id, "agy"), /agentMissing/);
  const meta = await sessions.create(p.id, "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  assert.equal(sessions.list()[0]?.config[0]?.value, "ask");
  // 挂载按 agent 报的 http 挑
  assert.match(agents.log[0] ?? "", /"type":"http"/);
  sessions.send(meta.id, "hello");
  assert.throws(() => sessions.send(meta.id, "again"), /busy/);
  await until(
    () =>
      !sessions.get(meta.id).meta.status.match(/running|starting/) &&
      sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const got = items(sessions, meta.id);
  assert.deepEqual(
    got.map((i) => i.kind),
    ["user", "text"],
  );
  assert.equal(textOf(got[1]), "Hi (ask)");
  const after = sessions.get(meta.id).meta;
  assert.equal(after.title, "打招呼");
  // 主人改过名，agent 再报标题也不盖掉；清空名字后 agent 又能起（找茬 C01）
  await sessions.update(meta.id, { title: "我的名字" });
  sessions.send(meta.id, "hello");
  await until(
    () =>
      sessions.get(meta.id).events.filter((e) => e.type === "turnEnd").length >=
      2,
  );
  assert.equal(sessions.get(meta.id).meta.title, "我的名字");
  await sessions.update(meta.id, { title: "" });
  sessions.send(meta.id, "hello");
  await until(
    () =>
      sessions.get(meta.id).events.filter((e) => e.type === "turnEnd").length >=
      3,
  );
  assert.equal(sessions.get(meta.id).meta.title, "打招呼");
  assert.deepEqual(after.usage, { used: 10, size: 1000 });
  const env = await sessions.environment(meta.id);
  assert.equal(env.agent.version, "1.2.3");
  assert.equal(env.mcpTools, 3);
  sessions.shutdown();
});

test("权限卡：主人答了才继续，答复不对得上请求的拒收", async () => {
  const { projects, sessions, owner } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  sessions.send(meta.id, "perm");
  const req = await until(() => owner.list()[0]);
  assert.equal(req.ask.kind === "permission" && req.ask.input, "rm a.txt");
  await until(() => sessions.get(meta.id).meta.status === "waiting");
  assert.throws(
    () => owner.answer(req.id, { kind: "permission", optionId: "maybe" }),
    /invalid/,
  );
  assert.throws(
    () => owner.answer(req.id, { kind: "form", action: "accept" }),
    /invalid/,
  );
  owner.answer(req.id, { kind: "permission", optionId: "yes" });
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const got = items(sessions, meta.id);
  const group = got.find((i) => i.kind === "tools");
  const tool = group?.kind === "tools" ? group.tools[0] : undefined;
  assert.ok(tool);
  assert.deepEqual(
    [tool.status, tool.output, tool.exit, tool.input],
    ["completed", "removed", 0, "rm a.txt"],
  );
  const ask = got.find((i) => i.kind === "ask");
  assert.equal(ask?.kind === "ask" && ask.state, "answered");
  assert.equal(owner.list().length, 0);
  assert.throws(
    () => owner.answer(req.id, { kind: "permission", optionId: "yes" }),
    /askNotFound/,
  );
  sessions.shutdown();
});

test("提问表单：答复原样交给 agent", async () => {
  const { projects, sessions, owner } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  sessions.send(meta.id, "ask");
  const req = await until(() => owner.list()[0]);
  owner.answer(req.id, {
    kind: "form",
    action: "accept",
    content: { q1: "2" },
  });
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const text = items(sessions, meta.id).find((i) => i.kind === "text");
  assert.equal(textOf(text), 'got {"action":"accept","content":{"q1":"2"}}');
  sessions.shutdown();
});

test("停下：没答的卡片回取消，这一轮以 cancelled 结束", async () => {
  const { projects, sessions, owner, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  sessions.send(meta.id, "wait");
  await until(() => owner.list()[0]);
  await sessions.cancel(meta.id);
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const events = sessions.get(meta.id).events;
  assert.deepEqual(
    events
      .filter((e) => e.type === "answer")
      .map((e) => e.type === "answer" && e.state),
    ["cancelled"],
  );
  assert.equal(
    events.find(
      (e): e is Extract<ChatEvent, { type: "turnEnd" }> => e.type === "turnEnd",
    )?.stop,
    "cancelled",
  );
  assert.ok(agents.log.some((l) => l.includes('"outcome":"cancelled"')));
  sessions.shutdown();
});

test("进程没了：没答的卡片失效；下一句 resume 接上并重设主人选过的配置", async () => {
  const { projects, sessions, owner, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  await sessions.update(meta.id, { config: { id: "mode", value: "auto" } });
  assert.ok(agents.log.includes("set mode=auto"));
  sessions.send(meta.id, "perm");
  await until(() => owner.list()[0]);
  agents.killAll();
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const ask = items(sessions, meta.id).find((i) => i.kind === "ask");
  assert.equal(ask?.kind === "ask" && ask.state, "expired");
  // 进程退出只记一条：不再跟一条「agent 出错」
  assert.deepEqual(
    items(sessions, meta.id)
      .filter((i) => i.kind === "error")
      .map((i) => i.kind === "error" && i.errorKey),
    ["err.chat.agentExited"],
  );
  // 下一句：新进程 resume 旧会话，mode 回到默认后重设成 auto
  sessions.send(meta.id, "hello");
  await until(
    () =>
      sessions.get(meta.id).events.filter((e) => e.type === "turnEnd")
        .length === 2,
  );
  assert.ok(agents.log.includes("resume acp-1"));
  const texts = items(sessions, meta.id).filter((i) => i.kind === "text");
  assert.equal(textOf(texts.at(-1)), "Hi (auto)");
  sessions.shutdown();
});

for (const [name, can, expect] of [
  [
    "只会 load：用 load 接上，回放的旧话不再记一次",
    { load: true },
    "load acp-1",
  ],
  ["resume、load 都不会：告诉主人上下文没了，开个新会话", {}, "new"],
] as const) {
  test(`进程没了再说话，${name}`, async () => {
    const { projects, sessions, agents } = setup(undefined, can);
    const p = await projects.add();
    const meta = await sessions.create(p?.id ?? "", "codex");
    await until(() => sessions.list()[0]?.status === "ready");
    const turns = () =>
      sessions.get(meta.id).events.filter((e) => e.type === "turnEnd").length;
    // 先说过一句：没说过话的会话不去接（compact-turns.test.ts）
    sessions.send(meta.id, "hello");
    await until(() => turns() === 1);
    agents.killAll();
    await until(() => sessions.list()[0]?.status === "idle");
    const before = agents.log.length;
    const said = items(sessions, meta.id).length;
    sessions.send(meta.id, "hello");
    await until(() => turns() === 2);
    const reopened = agents.log.slice(before);
    assert.ok(
      reopened.some((l) => l.startsWith(expect)),
      reopened.join(" | "),
    );
    const got = items(sessions, meta.id).slice(said);
    assert.equal(textOf(got.find((i) => i.kind === "text")), "Hi (ask)");
    assert.equal(
      got.some(
        (i) => i.kind === "error" && i.errorKey === "err.chat.contextLost",
      ),
      expect === "new",
    );
    sessions.shutdown();
  });
}

test("没说过话的对话，app 重启后说第一句：不提「不记得了」；说过话之后再丢的照提", async () => {
  const first = setup();
  const p = await first.projects.add();
  const meta = await first.sessions.create(p?.id ?? "", "codex");
  await until(() => first.sessions.list()[0]?.status === "ready");
  assert.ok(first.sessions.raw(meta.id)?.acpId);
  first.sessions.shutdown();
  first.projects.flush();
  // 同一个数据目录再起一遍，agent 那边不认得那个会话（真 codex 没说过话的会话不落盘）
  const say = async (h: ReturnType<typeof setup>, turns: number) => {
    h.sessions.send(meta.id, "hello");
    await until(
      () =>
        h.sessions.get(meta.id).events.filter((e) => e.type === "turnEnd")
          .length === turns,
    );
    // 真去接过、没接上，才轮得到「提不提」
    assert.ok(h.agents.log.some((l) => l.startsWith("resume")));
    assert.ok(h.agents.log.some((l) => l.startsWith("new")));
    return items(h.sessions, meta.id).filter(
      (i) => i.kind === "error" && i.errorKey === "err.chat.contextLost",
    ).length;
  };
  const again = setup(first.root);
  assert.equal(await say(again, 1), 0);
  again.sessions.shutdown();
  // 这回对话里有过一轮了：接不上就是真丢了
  const third = setup(first.root);
  assert.equal(await say(third, 2), 1);
  third.sessions.shutdown();
});

test("改配置项：不在选项里的拒收", async () => {
  const { projects, sessions } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  await assert.rejects(
    sessions.update(meta.id, { config: { id: "mode", value: "yolo" } }),
    /invalid/,
  );
  sessions.shutdown();
});

test("app 重启：存盘里没答的提问记成失效；记录读得回来", async () => {
  const first = setup();
  const p = await first.projects.add();
  const meta = await first.sessions.create(p?.id ?? "", "codex");
  first.sessions.send(meta.id, "perm");
  await until(() => first.owner.list()[0]);
  first.owner.flush();
  first.sessions.shutdown();
  first.projects.flush();
  // 同一个数据目录再起一遍
  const again = setup(first.root);
  assert.equal(again.owner.list().length, 0);
  const ask = items(again.sessions, meta.id).find((i) => i.kind === "ask");
  assert.equal(ask?.kind === "ask" && ask.state, "expired");
  assert.equal(items(again.sessions, meta.id)[0]?.kind, "user");
  again.sessions.shutdown();
});

test("移除项目：它的对话和 MCP 挂载一起删", async () => {
  const { projects, sessions, mounts } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  projects.delete(p?.id ?? "");
  assert.equal(sessions.list().length, 0);
  assert.ok(mounts.includes("removed tok1"));
  assert.throws(() => sessions.get(meta.id), /sessionNotFound/);
});

test("轮外的话：记成隐含的一轮，期间状态是工作中，安静了补 turnEnd；主人再说话先收尾", async () => {
  const { projects, sessions, pushed } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  sessions.send(meta.id, "aside");
  await until(
    () =>
      sessions.get(meta.id).events.filter((e) => e.type === "turnEnd")
        .length === 1,
  );
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "text"),
  );
  await until(() => sessions.list()[0]?.status === "running");
  const types = () => sessions.get(meta.id).events.map((e) => e.type);
  assert.deepEqual(types(), [
    "user",
    "turnStart",
    "turnEnd",
    "turnStart",
    "text",
  ]);
  assert.equal(foldChat(sessions.get(meta.id).events).running, true);
  // 读的时候会先把攒着的交出去，所以两段正文可能分成两条；叠出来是一段
  await until(() => types().filter((t) => t === "turnEnd").length === 2);
  assert.equal(types().at(-1), "turnEnd");
  assert.equal(sessions.list()[0]?.status, "ready");
  const got = items(sessions, meta.id);
  assert.equal(textOf(got[1]), "later more");
  // 主人在轮外的话没说完时又说话：先补上 turnEnd 再开新的一轮
  sessions.send(meta.id, "aside");
  await until(() => types().filter((t) => t === "turnStart").length === 4);
  sessions.send(meta.id, "hello");
  assert.deepEqual(types().slice(-4), ["text", "turnEnd", "user", "turnStart"]);
  await until(
    () =>
      !foldChat(sessions.get(meta.id).events).running &&
      sessions.list()[0]?.status === "ready",
    3000,
  );
  // 清单的推送同一拍里并成一次。先等上一轮晚到的元数据（用量这类）推完再数，
  // 不然它正好落在两次改名中间会多数一次（verify 满载时出现过）
  await new Promise((r) => setTimeout(r, 200));
  // 单个对话变了只推它那一条（sessions.meta），不推整张清单
  const count = (type: string) => pushed.filter((e) => e.type === type).length;
  const before = {
    meta: count("sessions.meta"),
    all: count("sessions.changed"),
  };
  await sessions.update(meta.id, { title: "a" });
  await sessions.update(meta.id, { title: "b" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(count("sessions.meta") - before.meta, 2);
  assert.equal(count("sessions.changed") - before.all, 0);
  const last = pushed.findLast((e) => e.type === "sessions.meta")?.payload as {
    id: string;
    title: string;
  };
  assert.deepEqual([last.id, last.title], [meta.id, "b"]);
  // 清单本身变了（删掉一个）：推整张
  sessions.delete(meta.id);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(count("sessions.changed") - before.all, 1);
  sessions.shutdown();
});

test("存盘里更早的表单卡（没有 _meta.deskmate）：读出来时按这个对话的 agent 补上提示", async () => {
  const first = setup();
  const p = await first.projects.add();
  const meta = await first.sessions.create(p?.id ?? "", "codex");
  first.sessions.shutdown();
  first.projects.flush();
  const schema = {
    type: "object",
    properties: {
      q: { type: "string", oneOf: [{ const: "a", title: "A" }] },
      q_note: {
        type: "string",
        _meta: { codex: { role: "user_note", questionId: "q" } },
      },
    },
  };
  new SessionStore(path.join(first.root, "sessions")).append(meta.id, [
    {
      t: 1,
      type: "ask",
      id: "old",
      ask: { kind: "form", message: "", schema },
    },
  ]);
  const again = setup(first.root);
  const ask = again.sessions.get(meta.id).events.find((e) => e.type === "ask");
  assert.ok(ask?.type === "ask" && ask.ask.kind === "form");
  assert.equal(describeForm(ask.ask.schema)[1]?.noteFor, "q");
});

test("一轮没收尾、进程却没在跑（app 重启时正好在跑）：打开时补记停下；真在跑的不动", async () => {
  const first = setup();
  const p = await first.projects.add();
  const meta = await first.sessions.create(p?.id ?? "", "codex");
  await until(() => first.sessions.get(meta.id).meta.status === "ready");
  first.sessions.shutdown();
  first.projects.flush();
  new SessionStore(path.join(first.root, "sessions")).append(meta.id, [
    { t: 1, type: "user", text: "hi" },
    { t: 1, type: "turnStart" },
  ]);
  const again = setup(first.root);
  const events = again.sessions.get(meta.id).events;
  assert.deepEqual(events.at(-1), {
    t: events.at(-1)?.t,
    type: "turnEnd",
    stop: "cancelled",
  });
  assert.equal(foldChat(events).running, false);
  assert.equal(
    again.sessions.get(meta.id).events.filter((e) => e.type === "turnEnd")
      .length,
    1,
    "再打开不重复补",
  );
  // 真在跑（等主人答复）的那一轮不补
  again.sessions.send(meta.id, "perm");
  await until(() => again.owner.list()[0]);
  const live = again.sessions.get(meta.id).events;
  assert.equal(live.at(-1)?.type === "turnEnd", false);
  assert.equal(foldChat(live).running, true);
});

test("openTurn：从后往前，先碰到 turnStart 才算没收尾", () => {
  const t = 0;
  assert.equal(openTurn([]), false);
  assert.equal(
    openTurn([
      { t, type: "turnStart" },
      { t, type: "text", text: "x" },
    ]),
    true,
  );
  assert.equal(
    openTurn([
      { t, type: "turnStart" },
      { t, type: "turnEnd", stop: "end_turn" },
      { t, type: "text", text: "x" },
    ]),
    false,
  );
});

test("进程还在起的时候点停止：这句话不再发给 agent，这一轮以 cancelled 结束", async () => {
  const { projects, sessions, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  agents.killAll();
  await until(() => sessions.list()[0]?.status !== "ready");
  // 进程没了：发话会重新起一个；起好之前就停
  sessions.send(meta.id, "hello");
  await sessions.cancel(meta.id);
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  const events = sessions.get(meta.id).events;
  assert.equal(
    events.findLast(
      (e): e is Extract<ChatEvent, { type: "turnEnd" }> => e.type === "turnEnd",
    )?.stop,
    "cancelled",
  );
  assert.ok(!events.some((e) => e.type === "text"), "agent 不该答这一句");
  sessions.shutdown();
});

test("网关要主人点头：在那个对话里开一张权限卡，三个选项各回各的；等不到算没答；没连着进程的没处问", async () => {
  const { projects, sessions, owner } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  const token = "tok1";
  assert.equal(sessions.originOfMount(token)?.session, meta.id);
  const tool = {
    title: "Files · search",
    effect: "local" as const,
    args: { q: "x" },
  };
  for (const [optionId, want] of [
    ["once", "once"],
    ["always", "always"],
    ["deny", "deny"],
  ] as const) {
    const asking = sessions.askTool(token, tool);
    const req = await until(() => owner.list()[0]);
    assert.equal(req.ask.kind, "permission");
    assert.equal(
      req.ask.kind === "permission" && req.ask.title,
      "Files · search",
    );
    assert.equal(sessions.list()[0]?.status, "waiting");
    owner.answer(req.id, { kind: "permission", optionId });
    assert.equal(await asking, want);
  }
  // 主人一直没答：到点收掉这张卡，回「没答」
  assert.equal(await sessions.askTool(token, tool, 20), "timeout");
  assert.equal(owner.list().length, 0);
  assert.equal(await sessions.askTool("nope", tool), undefined);
  const cards = sessions.get(meta.id).events.filter((e) => e.type === "ask");
  assert.equal(cards.length, 4);
  sessions.shutdown();
});
