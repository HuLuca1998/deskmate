import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpTransport } from "../contract/mcp.ts";
import { Downstream } from "./downstream.ts";
import { type Conn, Downstreams } from "./downstreams.ts";

/**
 * MCP 服务出错时给主人看的原因（adr-016 §6）：进程还活着时的失败（握手超时、对面回 JSON-RPC 错误、一行太长），
 * 真正的原因是那条错误，stderr 最后几行只附在后面；只有进程退了，stderr 才是原因。
 * 以前一律 stderr 优先：服务启动时往 stderr 打一句日志，就把「timeout: initialize」盖成了那句日志。
 */

/** 起一段 node 脚本当 stdio 下游（真进程） */
const stdio = (script: string): McpTransport => ({
  kind: "stdio",
  command: process.execPath,
  args: ["-e", script],
  env: {},
});

/** 下游的生死那一层，接真的连接 */
function real() {
  return new Downstreams({
    open: async (_id, t) => t,
    connect: (t, onExit, id) => new Downstream(t, onExit, { id }),
    starting: () => {},
    settled: () => {},
  });
}

/** 每来一个带 id 的请求就调 reply(消息) */
const onRequest = (reply: string) => `
  let buf = "";
  process.stdin.on("data", (c) => {
    buf += c;
    let nl;
    while ((nl = buf.indexOf("\\n")) >= 0) {
      const m = JSON.parse(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      if (m.id !== undefined) { ${reply} }
    }
  });
`;

test("进程还活着、握手被对面拒了（JSON-RPC 错误）：原因是对面回的那句，stderr 的日志只附在后面", async () => {
  const d = real();
  // 启动时往 stderr 打一句日志（很多服务都这样）；隔一会儿再回错误，保证那句日志先到
  const script = `
    process.stderr.write("Server starting on stdio\\n");
    ${onRequest(`setTimeout(() => process.stdout.write(JSON.stringify({
      jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "Unsupported protocol version" },
    }) + "\\n"), 150);`)}
  `;
  try {
    await d.ensure("a", "srv", stdio(script));
    assert.equal(d.get("a")?.status, "error");
    assert.equal(
      d.get("a")?.error,
      "Unsupported protocol version\nServer starting on stdio",
    );
  } finally {
    d.stop("a");
  }
});

test("握手超时、进程还活着：原因是超时，不是 stderr 上那句日志", async () => {
  // 真的握手超时要等 30 秒，这里换成假连接：start 抛的就是 downstream.ts 里超时抛的那个错
  const d = new Downstreams({
    open: async (_id, t) => t,
    connect: (): Conn => ({
      start: async () => {
        throw new Error("timeout: initialize");
      },
      listTools: async () => [],
      callTool: async () => ({}) as never,
      close: () => {},
      lastError: () => "Server running on stdio",
    }),
    starting: () => {},
    settled: () => {},
  });
  await d.ensure("a", "srv", stdio(""));
  assert.equal(
    d.get("a")?.error,
    "timeout: initialize\nServer running on stdio",
  );
  d.stop("a");
  // stderr 上什么都没有：就是那条错误，后面不拖东西
  const quiet = new Downstreams({
    open: async (_id, t) => t,
    connect: (): Conn => ({
      start: async () => {
        throw new Error("timeout: initialize");
      },
      listTools: async () => [],
      callTool: async () => ({}) as never,
      close: () => {},
      lastError: () => "",
    }),
    starting: () => {},
    settled: () => {},
  });
  await quiet.ensure("a", "srv", stdio(""));
  assert.equal(quiet.get("a")?.error, "timeout: initialize");
  quiet.stop("a");
});

test("进程退了：原因是 stderr 最后几行；stderr 上什么都没有就说退出码", async () => {
  const d = real();
  try {
    await d.ensure(
      "a",
      "srv",
      stdio(
        `process.stderr.write("Error: Cannot find module 'x'\\n"); process.exit(1);`,
      ),
    );
    assert.equal(d.get("a")?.error, "Error: Cannot find module 'x'");
    await d.ensure("b", "srv", stdio("process.exit(3)"));
    assert.equal(d.get("b")?.error, "exit 3");
  } finally {
    d.stop("a");
    d.stop("b");
  }
});

test("进程还活着、一行太长被当成坏了：原因是「line too long」，stderr 的日志附在后面", async () => {
  let reason: string | undefined;
  const script = `
    process.stderr.write("booting\\n");
    setTimeout(() => process.stdout.write("x".repeat(4 * 1024 * 1024 + 10)), 150);
    setInterval(() => {}, 1000);
  `;
  const conn = new Downstream(stdio(script), (r) => {
    reason = r;
  });
  try {
    await assert.rejects(conn.start(), /^Error: line too long\nbooting$/);
    assert.equal(reason, "line too long\nbooting");
  } finally {
    conn.close();
  }
});
