import assert from "node:assert/strict";
import { test } from "node:test";
import { COMPACT_KEY } from "../../contract/chat/compact.ts";
import { childEnv, setChildEnv } from "../../env/child-env.ts";
import { setup, until } from "./harness.test.ts";

/**
 * 压缩和这一轮里别的事撞在一起时（adr-019 补记 2026-12-24）：
 * 主人自己点、带附件、插话、停止、压不动、压完还在线上、起进程途中改线。
 */

const LINE = 100_000;

async function chat(
  agent: "codex" | "agy",
  chosen: Record<string, string> = { [COMPACT_KEY]: String(LINE) },
  opening?: Promise<void>,
) {
  const h = setup(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { installed: async () => true },
  );
  if (opening) h.agents.opening.gate = opening;
  const p = await h.projects.add();
  assert.ok(p);
  const { id } = await h.sessions.create(p.id, agent, { chosen });
  const events = () => h.sessions.get(id).events;
  const turns = () => events().filter((e) => e.type === "turnEnd").length;
  const ready = () => until(() => h.sessions.list()[0]?.status === "ready");
  /** 说一句、等这一轮完，回这一轮里 agent 收到的话 */
  const say = async (
    text: string,
    files: Parameters<typeof h.sessions.send>[3] = [],
  ) => {
    const n = turns();
    const from = h.agents.seen.prompts.length;
    h.sessions.send(id, text, undefined, files);
    await until(() => turns() === n + 1);
    return h.agents.seen.prompts.slice(from);
  };
  const cards = () =>
    events().flatMap((e) =>
      e.type === "tool" && e.tool.id.startsWith("compact-")
        ? [e.tool.status]
        : [],
    );
  const errors = () =>
    events().flatMap((e) => (e.type === "error" ? [e.key] : []));
  const lastStop = () => {
    const e = events().findLast((x) => x.type === "turnEnd");
    return e?.type === "turnEnd" ? e.stop : undefined;
  };
  return { h, id, say, ready, cards, errors, turns, lastStop };
}

/** 让下一次 /compact 停在半路，等测试放行 */
function hold(h: ReturnType<typeof setup>) {
  let open: (stop: string) => void = () => {};
  const gate = new Promise<string>((r) => {
    open = r;
  });
  h.agents.compact.next = () => gate;
  return (stop = "end_turn") => {
    delete h.agents.compact.next;
    open(stop);
  };
}

const lineOf = (env: Record<string, string> | undefined) =>
  JSON.parse(env?.CODEX_CONFIG ?? "{}").model_auto_compact_token_limit;

test("用量已经过线时主人点「立即压缩」：只压一次，下一句也不再压", async () => {
  const c = await chat("agy");
  await c.ready();
  await c.say("use 150000");
  assert.deepEqual(await c.say("/compact"), ["/compact"]);
  // agy 压完不报用量，存着的还是 15 万
  assert.deepEqual(await c.say("hi"), ["hi"]);
});

test("压缩时带着附件：先压缩，附件跟着单独发过去，不丢", async () => {
  for (const agent of ["agy", "codex"] as const) {
    const c = await chat(agent);
    await c.ready();
    const got = await c.say("/compact", [
      { kind: "folder", name: "docs", path: c.h.work },
    ]);
    assert.equal(got[0], "/compact");
    assert.deepEqual(c.h.agents.seen.blocks.slice(-2), [
      ["text"],
      ["resource_link"],
    ]);
  }
});

test("压完还在线上：不每句都压，又长了线的四分之一才再压", async () => {
  const c = await chat("agy");
  await c.ready();
  await c.say("use 150000");
  assert.deepEqual(await c.say("use 140000"), ["/compact", "use 140000"]);
  assert.deepEqual(await c.say("use 164999"), ["use 164999"]);
  assert.deepEqual(await c.say("use 165000"), ["use 165000"]);
  assert.deepEqual(await c.say("use 90000"), ["/compact", "use 90000"]);
  // 降到线下面过：回到老规矩，过线就压
  assert.deepEqual(await c.say("use 100000"), ["use 100000"]);
  assert.deepEqual(await c.say("hi"), ["/compact", "hi"]);
});

test("压完还在线上时主人把线调低：按新的线马上再压", async () => {
  const c = await chat("agy");
  await c.ready();
  await c.say("use 150000");
  await c.say("use 140000");
  await c.h.sessions.update(c.id, { compactAt: 60_000 });
  assert.deepEqual(await c.say("hi"), ["/compact", "hi"]);
});

test("替主人压缩的时候来了插话：等主人那句发出去再送，不撞进 /compact", async () => {
  const c = await chat("agy");
  await c.ready();
  await c.say("use 150000");
  const release = hold(c.h);
  const n = c.turns();
  const from = c.h.agents.seen.prompts.length;
  c.h.sessions.send(c.id, "first");
  await until(() => c.h.agents.seen.prompts.length === from + 1);
  assert.equal(await c.h.sessions.steer(c.id, "second"), "injected");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(c.h.agents.seen.prompts.slice(from), ["/compact"]);
  release();
  await until(() => c.turns() === n + 1);
  assert.deepEqual(c.h.agents.seen.prompts.slice(from), [
    "/compact",
    "first",
    "second",
  ]);
});

test("主人自己点的压缩途中来了插话：压完再送，同一轮里", async () => {
  const c = await chat("agy");
  await c.ready();
  const release = hold(c.h);
  const n = c.turns();
  const from = c.h.agents.seen.prompts.length;
  c.h.sessions.send(c.id, "/compact");
  await until(() => c.h.agents.seen.prompts.length === from + 1);
  assert.equal(await c.h.sessions.steer(c.id, "second"), "injected");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c.h.agents.seen.prompts.length, from + 1);
  release();
  await until(() => c.turns() === n + 1);
  assert.deepEqual(c.h.agents.seen.prompts.slice(from), ["/compact", "second"]);
});

test("替主人压缩时被取消：这一轮停下，主人那句和插话都不发；下一句照样先压", async () => {
  const c = await chat("agy");
  await c.ready();
  await c.say("use 150000");
  const release = hold(c.h);
  const n = c.turns();
  const from = c.h.agents.seen.prompts.length;
  c.h.sessions.send(c.id, "first");
  await until(() => c.h.agents.seen.prompts.length === from + 1);
  await c.h.sessions.steer(c.id, "second");
  release("cancelled");
  await until(() => c.turns() === n + 1);
  assert.deepEqual(c.h.agents.seen.prompts.slice(from), ["/compact"]);
  assert.equal(c.lastStop(), "cancelled");
  assert.deepEqual(await c.say("hi"), ["/compact", "hi"]);
});

test("替主人压缩没压成（拒了、报错）：卡片标失败，主人那句照发，不每句都重试", async () => {
  for (const how of [
    async () => "refusal",
    async () => {
      throw new Error("no");
    },
  ]) {
    const c = await chat("agy");
    await c.ready();
    await c.say("use 150000");
    c.h.agents.compact.next = how;
    assert.deepEqual(await c.say("use 150000"), ["/compact", "use 150000"]);
    assert.equal(c.cards().at(-1), "failed");
    assert.equal(c.lastStop(), "end_turn");
    assert.deepEqual(c.errors(), []);
    assert.deepEqual(await c.say("hi"), ["hi"]);
  }
});

test("压缩前面有要附的话（撤回的附言、开场带入）：/compact 单独发，附言留给下一句", async () => {
  const c = await chat("codex", {});
  c.h.sessions.contextPlugins = () => ["memory"];
  c.h.sessions.askContext = async () => ({
    content: [{ type: "text", text: "用 pnpm" }],
  });
  c.h.sessions.receipts = async () => ({ content: [] });
  await c.ready();
  c.h.sessions.recordCall("tok1", {
    id: "g1",
    tool: "memory_save",
    plugin: "memory",
    state: "done",
    view: {
      kind: "receipt",
      receipt: { id: "m1", title: "记住了", changes: [], undo: true },
    },
  });
  await c.h.sessions.undoReceipt(c.id, "g1", "undo");
  // 第一句要先问插件，等 agent 真收到、说完
  c.h.sessions.send(c.id, "/compact");
  await until(() => c.h.agents.seen.prompts.length === 1);
  await until(() => !c.h.sessions.busy(c.id));
  assert.deepEqual(c.h.agents.seen.prompts, ["/compact"]);
  const [next = ""] = await c.say("hi");
  assert.match(
    next,
    /用 pnpm[\s\S]*owner undid your change "记住了"[\s\S]*hi$/,
  );
  assert.deepEqual(await c.say("again"), ["again"]);
});

test("codex 还在起的时候改了压缩线：第一句话用新线，不误报丢了上下文", async () => {
  let open = () => {};
  const c = await chat(
    "codex",
    undefined,
    new Promise((r) => {
      open = r;
    }),
  );
  await until(() => c.h.agents.log.length === 0 && c.h.agents.seen.env[0]);
  assert.equal(c.h.sessions.list()[0]?.status, "starting");
  await c.h.sessions.update(c.id, { compactAt: 200_000 });
  const said = c.say("hello");
  open();
  await said;
  assert.deepEqual(c.h.agents.seen.env.map(lineOf), [LINE, 200_000]);
  // 真 codex 接不上没说过话的会话：直接开新的
  assert.ok(!c.h.agents.log.some((l) => l.startsWith("resume")));
  assert.deepEqual(c.errors(), []);
});

test("还没说过话就改压缩线：开新会话，不去接那个空的", async () => {
  const c = await chat("codex");
  await c.ready();
  await c.h.sessions.update(c.id, { compactAt: 200_000 });
  await c.say("hello");
  assert.ok(!c.h.agents.log.some((l) => l.startsWith("resume")));
  assert.deepEqual(c.errors(), []);
  // 说过话之后再改，接的是同一个会话
  const acp = c.h.sessions.raw(c.id)?.acpId;
  await c.h.sessions.update(c.id, { compactAt: 300_000 });
  await c.say("hello");
  assert.ok(c.h.agents.log.includes(`resume ${acp}`));
});

test("主人只在 shell 里、项目环境变量里写的 CODEX_CONFIG：并进去，不冲掉", async (t) => {
  const base = JSON.stringify({ model: "x" });
  for (const from of ["shell", "project"] as const) {
    const h = setup(
      undefined,
      undefined,
      undefined,
      undefined,
      () => ({}),
      async (): Promise<Record<string, string>> =>
        from === "project" ? { CODEX_CONFIG: base } : {},
    );
    if (from === "shell") {
      const own = childEnv();
      setChildEnv({ ...own, CODEX_CONFIG: base });
      t.after(() => setChildEnv(own));
    }
    const p = await h.projects.add();
    assert.ok(p);
    await h.sessions.create(p.id, "codex", {
      chosen: { [COMPACT_KEY]: String(LINE) },
    });
    const env = await until(() => h.agents.seen.env[0]);
    assert.deepEqual(JSON.parse(env?.CODEX_CONFIG ?? ""), {
      model: "x",
      agents: { enabled: false },
      model_auto_compact_token_limit: LINE,
    });
  }
});
