import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS } from "../../chat/agents/index.ts";
import {
  COMPACT_KEY,
  compactChoices,
  readCompactAt,
} from "../../contract/chat/compact.ts";
import { setup, until } from "./harness.test.ts";

const turns = (h: ReturnType<typeof setup>, id: string) =>
  h.sessions.get(id).events.filter((e) => e.type === "turnEnd").length;

/** 这一次起进程带的压缩线 */
const lineOf = (env: Record<string, string> | undefined) =>
  JSON.parse(env?.CODEX_CONFIG ?? "{}").model_auto_compact_token_limit;

test("压缩线的读法和给主人挑的几档", () => {
  assert.equal(readCompactAt("200000"), 200_000);
  assert.equal(readCompactAt(50_000), 50_000);
  for (const bad of ["49999", 49_999, 2_000_001, "20%", 1.5, null, undefined])
    assert.equal(readCompactAt(bad), undefined);
  // 25.8 万的窗口：30 万、40 万不给
  assert.deepEqual(compactChoices(258_400), [100_000, 150_000, 200_000]);
  // 100 万窗口的：够得着大的几档；475k 的给到 400k
  assert.deepEqual(
    compactChoices(1_048_576),
    [200_000, 300_000, 400_000, 500_000, 800_000],
  );
  assert.deepEqual(
    compactChoices(475_000),
    [100_000, 150_000, 200_000, 300_000, 400_000],
  );
  assert.equal(compactChoices().at(-1), 400_000);
  // 角色里按数写的也列出来，不重复、按大小排
  assert.deepEqual(
    compactChoices(258_400, 120_000),
    [100_000, 120_000, 150_000, 200_000],
  );
  assert.equal(compactChoices(258_400, 150_000).length, 3);
});

test("codex 的压缩线和主人自己的 CODEX_CONFIG、关自带子 agent 的那一项并在一起", () => {
  const base = {
    CODEX_CONFIG: JSON.stringify({ model: "x", agents: { a: 1 } }),
  };
  const native = AGENTS.codex.noNativeAgentsEnv?.(base);
  const env = AGENTS.codex.compactEnv?.(90_000, { ...base, ...native });
  assert.deepEqual(JSON.parse(env?.CODEX_CONFIG ?? ""), {
    model: "x",
    agents: { a: 1, enabled: false },
    model_auto_compact_token_limit: 90_000,
  });
});

test("改了压缩线：下一句话前重起进程、接上同一个会话；没改不重起；回自动就不带", async () => {
  const h = setup();
  const p = await h.projects.add();
  assert.ok(p);
  const { id } = await h.sessions.create(p.id, "codex");
  await until(() => h.sessions.list()[0]?.status === "ready");
  const say = async () => {
    const n = turns(h, id);
    h.sessions.send(id, "hello");
    await until(() => turns(h, id) === n + 1);
  };
  await say();
  const acp = h.sessions.raw(id)?.acpId;
  assert.equal(lineOf(h.agents.seen.env.at(-1)), undefined);
  const first = h.agents.seen.env.length;
  const meta = await h.sessions.update(id, { compactAt: 100_000 });
  assert.equal(meta.compactAt, 100_000);
  // 改的当下不动进程，等下一句
  assert.equal(h.agents.seen.env.length, first);
  await say();
  assert.equal(h.agents.seen.env.length, first + 1);
  assert.equal(lineOf(h.agents.seen.env.at(-1)), 100_000);
  assert.equal(h.sessions.raw(id)?.acpId, acp);
  assert.ok(h.agents.log.includes(`resume ${acp}`));
  await say();
  assert.equal(h.agents.seen.env.length, first + 1);
  const back = await h.sessions.update(id, { compactAt: null });
  assert.equal(back.compactAt, undefined);
  await say();
  assert.equal(lineOf(h.agents.seen.env.at(-1)), undefined);
  assert.ok(!h.sessions.get(id).events.some((e) => e.type === "error"));
});

test("agy 不认压缩线：用量过线时，发下一句话之前先替主人压一次、补一张卡；没过线不压", async () => {
  const h = setup(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      installed: async () => true,
    },
  );
  const p = await h.projects.add();
  assert.ok(p);
  // 角色、派活带来的 chosen 一样算数
  const { id } = await h.sessions.create(p.id, "agy", {
    chosen: { [COMPACT_KEY]: "100000" },
  });
  await until(() => h.sessions.list()[0]?.status === "ready");
  const say = async (used: number, text = "hello") => {
    const raw = h.sessions.raw(id);
    assert.ok(raw);
    raw.usage = { used, size: 1_000_000 };
    const n = turns(h, id);
    h.sessions.send(id, text);
    await until(() => turns(h, id) === n + 1);
  };
  const cards = () =>
    h.sessions
      .get(id)
      .events.flatMap((e) =>
        e.type === "tool" && e.tool.id.startsWith("compact-")
          ? [e.tool.status]
          : [],
      );
  await say(99_999);
  assert.deepEqual(cards(), []);
  await say(100_000);
  // 紧挨着的两次更新，记录里并成一条，剩最后的状态
  assert.equal(cards().at(-1), "completed");
  assert.deepEqual(h.agents.seen.prompts.slice(-2), ["/compact", "hello"]);
  const before = cards().length;
  // 主人点「立即压缩」：发的就是这一句，也有卡，不会压两次
  await say(10, "/compact");
  assert.ok(cards().length > before);
  assert.equal(h.agents.seen.prompts.filter((t) => t === "/compact").length, 2);
  assert.equal(h.agents.seen.prompts.at(-1), "/compact");
});

test("切了模型：见过它的窗口就马上按见过的显示，不等下一句；没见过的照 agent 上次报的", async () => {
  let windows: Record<string, number> = {};
  const seen: unknown[] = [];
  const h = setup(undefined, undefined, undefined, {
    chosenFor: () => ({}),
    observe: () => {},
    icon: () => undefined,
    catalogOf: () => ({ fetchedAt: 1, options: [], efforts: [], windows }),
    observeWindow: (agent, _config, size) => seen.push([agent, size]),
  });
  const p = await h.projects.add();
  assert.ok(p);
  const { id } = await h.sessions.create(p.id, "codex");
  await until(() => h.sessions.list()[0]?.status === "ready");
  h.sessions.send(id, "hello");
  await until(() => turns(h, id) === 1);
  assert.deepEqual(seen, [["codex", 1000]]);
  assert.equal(h.sessions.get(id).meta.usage?.size, 1000);
  // 假 agent 没有模型这一项：补上，当作主人刚切到 sol
  h.sessions.raw(id)?.config.push({
    id: "model",
    name: "Model",
    category: "model",
    value: "sol",
    choices: [],
  });
  windows = { astra: 258_400 };
  assert.equal(h.sessions.get(id).meta.usage?.size, 1000);
  windows = { astra: 258_400, sol: 475_000 };
  assert.equal(h.sessions.get(id).meta.usage?.size, 475_000);
});
