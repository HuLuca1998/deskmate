import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { McpTransport } from "../contract/mcp.ts";
import { type Conn, Downstreams } from "./downstreams.ts";

const T: McpTransport = {
  type: "stdio",
  command: "x",
  args: [],
} as unknown as McpTransport;

/** 假下游：fail 为真时 start 抛错；exits 里存每次连接的「掉线」开关 */
function setup(opts: { fail?: () => boolean } = {}) {
  let clock = 0;
  const exits: ((reason: string) => void)[] = [];
  const d = new Downstreams({
    open: async (_id, t) => t,
    connect: (_t, onExit): Conn => {
      exits.push(onExit);
      return {
        start: async () => {
          if (opts.fail?.()) throw new Error("boom");
        },
        listTools: async () => [],
        callTool: async () => ({}) as never,
        close: () => {},
        lastError: () => "",
      };
    },
    starting: () => {},
    settled: () => {},
    now: () => clock,
  });
  return {
    d,
    exits,
    tick: (ms: number) => {
      clock += ms;
      mock.timers.tick(ms);
    },
  };
}
const settle = () => new Promise((r) => setImmediate(r));

test("MCP 下游掉线：1 秒后自动重连，回到 ready", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout"] });
  const { d, exits, tick } = setup();
  await d.ensure("a", "A", T);
  assert.equal(d.get("a")?.status, "ready");
  exits[0]?.("crashed");
  assert.equal(d.get("a")?.status, "error");
  tick(999);
  await settle();
  assert.equal(exits.length, 1, "不到 1 秒不重连");
  tick(1);
  await settle();
  assert.equal(exits.length, 2);
  assert.equal(d.get("a")?.status, "ready");
});

test("MCP 下游一直起不来：1、5、30 秒各试一次，第 4 次停在出错", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout"] });
  const { d, exits, tick } = setup({ fail: () => true });
  await d.ensure("a", "A", T);
  for (const wait of [1000, 5000, 30000]) {
    tick(wait);
    await settle();
  }
  assert.equal(exits.length, 4);
  tick(600_000);
  await settle();
  assert.equal(exits.length, 4, "第 4 次之后不再试");
  assert.equal(d.get("a")?.status, "error");
});

test("等着重连时被停掉：不再连；再开从头数退避", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout"] });
  const { d, exits, tick } = setup();
  await d.ensure("a", "A", T);
  exits[0]?.("crashed");
  d.stop("a");
  tick(60_000);
  await settle();
  assert.equal(exits.length, 1);
  assert.equal(d.get("a"), undefined);
});

test("下游启动失败把密钥打了出来：进界面的出错文字和日志里都盖掉", async () => {
  const tpl = {
    kind: "stdio",
    command: "srv",
    args: ["--key=${secret:KEY}"],
    env: {},
  } as McpTransport;
  const logs: string[] = [];
  const exits: ((reason: string) => void)[] = [];
  let fail = true;
  const d = new Downstreams({
    open: async () =>
      ({ ...tpl, args: ["--key=sk-live-abcdef"] }) as McpTransport,
    connect: (_t, onExit): Conn => {
      exits.push(onExit);
      return {
        start: async () => {
          if (fail) throw new Error("Invalid API key: sk-live-abcdef");
        },
        listTools: async () => [],
        callTool: async () => ({}) as never,
        close: () => {},
        lastError: () => "",
      };
    },
    log: (line) => logs.push(line),
    starting: () => {},
    settled: () => {},
  });
  await d.ensure("a", "srv", tpl);
  assert.equal(d.get("a")?.error, "Invalid API key: ***");
  d.stop("a");
  fail = false;
  await d.ensure("a", "srv", tpl);
  exits.at(-1)?.("crashed, config was --key=sk-live-abcdef");
  assert.equal(d.get("a")?.error, "crashed, config was --key=***");
  assert.ok(
    logs.length > 0 && logs.every((l) => !l.includes("sk-live-abcdef")),
    logs.join(" | "),
  );
  d.stop("a");
});
