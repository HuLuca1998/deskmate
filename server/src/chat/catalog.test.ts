import assert from "node:assert/strict";
import { test } from "node:test";
import * as acp from "@agentclientprotocol/sdk";
import type { AgentCatalog } from "../contract/chat/agents.ts";
import { effortOf } from "../contract/chat/agents.ts";
import type { ConfigOption } from "../contract/chat/views.ts";
import type { Launch } from "./acp/process.ts";
import {
  chosenFrom,
  freshConfig,
  mergeObserved,
  probeCatalog,
  validDefaults,
} from "./catalog.ts";

const m = acp.methods;
const choices = (...v: string[]) => v.map((value) => ({ value, name: value }));
const opt = (
  id: string,
  category: string,
  value: string,
  values: string[],
): ConfigOption => ({
  id,
  name: id,
  category,
  value,
  choices: choices(...values),
});

/** 仿实测：思考等级跟着模型变，orchestrator 没有思考等级 */
const LEVELS: Record<string, string[] | undefined> = {
  big: ["low", "medium", "high", "xhigh"],
  small: ["low", "medium"],
  orch: undefined,
};

/** 进程内的假 agent：model 三个、思考等级按模型变、还有一个 mode */
function fakeAgent(
  opts: {
    die?: boolean;
    caps?: { delete?: object; close?: object };
    failDelete?: boolean;
  } = {},
) {
  const calls: string[] = [];
  let killed = 0;
  const launch: Launch = () => {
    let model = "big";
    const exits: ((d: string) => void)[] = [];
    const config = () => {
      const out: acp.SessionConfigOption[] = [
        {
          id: "model",
          name: "Model",
          category: "model",
          type: "select",
          currentValue: model,
          options: Object.keys(LEVELS).map((v) => ({ value: v, name: v })),
        },
        {
          id: "mode",
          name: "Mode",
          category: "mode",
          type: "select",
          currentValue: "ask",
          options: [
            { value: "ask", name: "Ask" },
            { value: "auto", name: "Auto" },
          ],
        },
      ];
      const levels = LEVELS[model];
      if (levels)
        out.splice(1, 0, {
          id: "effort",
          name: "Effort",
          category: "thought_level",
          type: "select",
          currentValue: levels[0] as string,
          options: levels.map((v) => ({ value: v, name: v })),
        });
      return out;
    };
    const app = acp
      .agent({ name: "fake" })
      .onRequest(m.agent.initialize, () => ({
        protocolVersion: acp.PROTOCOL_VERSION,
        agentCapabilities: {
          sessionCapabilities: opts.caps ?? { delete: {}, close: {} },
        },
        agentInfo: { name: "fake", version: "9.9.9" },
      }))
      .onRequest(m.agent.session.delete, (ctx) => {
        calls.push(`delete ${ctx.params.sessionId}`);
        if (opts.failDelete) throw new Error("no such session");
        return {};
      })
      .onRequest(m.agent.session.close, (ctx) => {
        calls.push(`close ${ctx.params.sessionId}`);
        return {};
      })
      .onRequest(m.agent.session.new, (ctx) => {
        calls.push(`new ${ctx.params.cwd} mcp=${ctx.params.mcpServers.length}`);
        if (opts.die) {
          for (const cb of exits) cb("no login");
          throw new Error("auth required");
        }
        return { sessionId: "s1", configOptions: config() };
      })
      .onRequest(m.agent.session.setConfigOption, (ctx) => {
        calls.push(`set ${ctx.params.configId}=${String(ctx.params.value)}`);
        if (ctx.params.configId === "model") model = String(ctx.params.value);
        return { configOptions: config() };
      });
    return {
      target: app,
      kill: () => {
        killed++;
      },
      onExit: (cb) => exits.push(cb),
    };
  };
  return { launch, calls, killed: () => killed };
}

test("拉模型表：每个模型切一遍记下思考等级，没有的记 null；版本、时间都记上，用完关进程", async () => {
  const fake = fakeAgent();
  const cat = await probeCatalog({
    launch: fake.launch,
    spec: { command: "fake", args: [] },
    cwd: "/tmp/x",
    version: "1.0.0",
    now: () => 42,
  });
  assert.equal(cat.fetchedAt, 42);
  assert.equal(cat.version, "9.9.9");
  assert.deepEqual(
    cat.options.map((o) => `${o.id}=${o.value}`),
    ["model=big", "effort=low", "mode=ask"],
  );
  assert.deepEqual(
    cat.efforts.map((e) => [
      e.model,
      e.option?.choices.map((c) => c.value) ?? null,
    ]),
    [
      ["big", ["low", "medium", "high", "xhigh"]],
      ["small", ["low", "medium"]],
      ["orch", null],
    ],
  );
  assert.deepEqual(fake.calls, [
    "new /tmp/x mcp=0",
    "set model=big",
    "set model=small",
    "set model=orch",
    "delete s1",
  ]);
  assert.equal(fake.killed(), 1);
});

test("拉模型表的临时会话：能删就删，只能关就关，都不支持不动；删失败不影响结果", async () => {
  const run = async (fake: ReturnType<typeof fakeAgent>) => {
    const cat = await probeCatalog({
      launch: fake.launch,
      spec: { command: "fake", args: [] },
      cwd: "/tmp/x",
      version: "1.0.0",
    });
    assert.equal(cat.efforts.length, 3);
    return fake.calls.filter(
      (c) => !c.startsWith("set ") && !c.startsWith("new "),
    );
  };
  assert.deepEqual(await run(fakeAgent({ caps: { close: {} } })), ["close s1"]);
  assert.deepEqual(await run(fakeAgent({ caps: {} })), []);
  assert.deepEqual(await run(fakeAgent({ failDelete: true })), ["delete s1"]);
});

test("拉模型表：卡住超时、agent 出错，都报错，并带上 agent 退出时说的话", async () => {
  const stuck = acp
    .agent({ name: "stuck" })
    .onRequest(m.agent.initialize, () => new Promise<never>(() => {}));
  let killed = 0;
  await assert.rejects(
    probeCatalog({
      launch: () => ({ target: stuck, kill: () => killed++, onExit: () => {} }),
      spec: { command: "fake", args: [] },
      cwd: "/tmp/x",
      version: "1",
      timeoutMs: 50,
    }),
    /timed out/,
  );
  assert.equal(killed, 1, "超时也关进程");
  const dying = fakeAgent({ die: true });
  await assert.rejects(
    probeCatalog({
      launch: dying.launch,
      spec: { command: "fake", args: [] },
      cwd: "/tmp/x",
      version: "1",
    }),
    /Internal error\nno login/,
  );
});

const CAT: AgentCatalog = {
  fetchedAt: 1,
  version: "1",
  options: [
    opt("model", "model", "big", ["big", "small", "orch"]),
    opt("effort", "thought_level", "low", ["low", "medium", "high", "xhigh"]),
    opt("mode", "mode", "ask", ["ask", "auto"]),
  ],
  efforts: [
    {
      model: "big",
      option: opt("effort", "thought_level", "low", [
        "low",
        "medium",
        "high",
        "xhigh",
      ]),
    },
    {
      model: "small",
      option: opt("effort", "thought_level", "low", ["low", "medium"]),
    },
    { model: "orch", option: null },
  ],
};

test("默认值按模型表检查：模型得在表里，思考等级按默认模型能选的档，别的项得在选项里", () => {
  assert.deepEqual(
    validDefaults(CAT, { model: "small", effort: "medium", mode: "auto" }),
    {
      model: "small",
      effort: "medium",
      mode: "auto",
    },
  );
  assert.deepEqual(
    validDefaults(CAT, { model: "small", effort: "xhigh" }),
    { model: "small" },
    "small 没有 xhigh",
  );
  assert.deepEqual(
    validDefaults(CAT, { effort: "xhigh" }),
    { effort: "xhigh" },
    "没设模型按 agent 自己的 big",
  );
  assert.deepEqual(
    validDefaults(CAT, { model: "orch", effort: "low" }),
    { model: "orch" },
    "orch 没有思考等级",
  );
  assert.deepEqual(
    validDefaults(CAT, { model: "gone", mode: "nope", other: "x" }),
    {},
  );
  assert.deepEqual(
    validDefaults(undefined, { model: "gone" }),
    { model: "gone" },
    "没缓存原样留着",
  );
});

test("思考等级那一项：agent 自己的当前模型没有思考等级时，从别的模型的记录里认出来", () => {
  const cat: AgentCatalog = {
    ...CAT,
    options: [
      opt("model", "model", "orch", ["big", "small", "orch"]),
      CAT.options[2] as ConfigOption,
    ],
  };
  assert.deepEqual(validDefaults(cat, { model: "big", effort: "high" }), {
    model: "big",
    effort: "high",
  });
  assert.deepEqual(
    validDefaults(cat, { effort: "high" }),
    {},
    "按 orch 看没有思考等级",
  );
});

test("新对话的 chosen：模型第一、思考等级第二，别的照原样", () => {
  const chosen = chosenFrom(CAT, {
    mode: "auto",
    effort: "medium",
    model: "small",
  });
  assert.deepEqual(Object.entries(chosen), [
    ["model", "small"],
    ["effort", "medium"],
    ["mode", "auto"],
  ]);
  assert.deepEqual(
    Object.keys(chosenFrom(undefined, { mode: "auto", model: "x" })),
    ["model", "mode"],
  );
});

test("对话里回的配置项并进缓存：选项照新的、value 留缓存的；没出现的项留着；当前模型的思考等级记上", () => {
  const seen: ConfigOption[] = [
    opt("model", "model", "orch", ["big", "small", "orch", "new"]),
    opt("mode", "mode", "auto", ["ask", "auto", "yolo"]),
  ];
  const merged = mergeObserved(CAT, seen);
  assert.deepEqual(
    merged.options.map((o) => `${o.id}=${o.value}:${o.choices.length}`),
    ["model=big:4", "effort=low:4", "mode=ask:3"],
  );
  assert.equal(effortOf(merged, "orch"), null);
  assert.equal(effortOf(merged, "new"), undefined, "没切到过的模型不知道");
  const withLevel = mergeObserved(CAT, [
    opt("model", "model", "new", ["big", "new"]),
    opt("effort", "thought_level", "low", ["low"]),
    opt("extra", "speed", "off", ["off", "on"]),
  ]);
  assert.deepEqual(
    effortOf(withLevel, "new")?.choices.map((c) => c.value),
    ["low"],
  );
  assert.ok(
    withLevel.options.some((o) => o.id === "extra"),
    "新出现的项加上",
  );
  assert.equal(withLevel.efforts.filter((e) => e.model === "new").length, 1);
  const again = mergeObserved(CAT, [
    opt("model", "model", "big", ["big"]),
    opt("effort", "thought_level", "low", ["low"]),
  ]);
  assert.equal(
    again.efforts.filter((e) => e.model === "big").length,
    1,
    "同一个模型换掉旧的，不重复",
  );
  assert.deepEqual(
    effortOf(again, "big")?.choices.map((c) => c.value),
    ["low"],
  );
});

test("没连着进程的对话：选项照模型表最新的，值留对话自己的；思考等级的档跟着对话当前的模型", () => {
  // 对话是旧版 agent 那时建的：模型表里还没有 big，主人当时选的是 small / medium
  const stored = [
    opt("model", "model", "small", ["small", "gone"]),
    opt("effort", "thought_level", "medium", ["low", "medium", "old"]),
    opt("mode", "mode", "auto", ["ask", "auto"]),
    opt("extra", "other", "x", ["x", "y"]),
  ];
  const shown = freshConfig(CAT, stored);
  const of = (id: string) => shown.find((o) => o.id === id);
  // 新出的模型选得到了，下线的不再列；主人选的值不动
  assert.deepEqual(
    of("model")?.choices.map((c) => c.value),
    ["big", "small", "orch"],
  );
  assert.equal(of("model")?.value, "small");
  // 思考等级按 small 的两档，不是模型表当前模型 big 的四档
  assert.deepEqual(
    of("effort")?.choices.map((c) => c.value),
    ["low", "medium"],
  );
  assert.equal(of("effort")?.value, "medium");
  assert.equal(of("mode")?.value, "auto");
  // 模型表里没有的项原样留着
  assert.deepEqual(of("extra"), stored[3]);
});

test("没连着进程的对话：选过的值不在新选项里就落到模型表的值；没有模型表、没有思考等级的模型都原样", () => {
  const stored = [
    opt("model", "model", "gone", ["gone"]),
    opt("effort", "thought_level", "old", ["old"]),
  ];
  const shown = freshConfig(CAT, stored);
  assert.equal(shown[0]?.value, "big");
  assert.equal(shown[1]?.value, "low");
  assert.deepEqual(freshConfig(undefined, stored), stored);
  // orch 没有思考等级：对话里存的那项留着，进程起来后以 agent 报的为准
  const orch = [
    opt("model", "model", "orch", ["orch"]),
    stored[1] as (typeof stored)[number],
  ];
  assert.deepEqual(freshConfig(CAT, orch)[1], stored[1]);
});
