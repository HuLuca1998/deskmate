import assert from "node:assert/strict";
import { test } from "node:test";
import { COMPACT_KEY } from "../../contract/chat/compact.ts";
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
  const errors = () =>
    events().flatMap((e) => (e.type === "error" ? [e.key] : []));
  return { h, id, say, ready, errors };
}

const lineOf = (env: Record<string, string> | undefined) =>
  JSON.parse(env?.CODEX_CONFIG ?? "{}").model_auto_compact_token_limit;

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

test("主人只在 shell 里、项目环境变量里写的 CODEX_CONFIG：并进去，不冲掉", async () => {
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
    if (from === "shell") h.agents.shell.CODEX_CONFIG = base;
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
