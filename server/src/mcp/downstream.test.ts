import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { Downstream, describeFetchError, parseSseData } from "./downstream.ts";

const fetchFailed = (code?: string, message?: string) =>
  new TypeError("fetch failed", {
    cause: Object.assign(new Error(message ?? "x"), code ? { code } : {}),
  });

test("describeFetchError：连不上、超时换成词条键，别的带上底层原因", () => {
  assert.equal(
    describeFetchError(fetchFailed("ECONNREFUSED")),
    "err.mcp.unreachable",
  );
  assert.equal(
    describeFetchError(fetchFailed("ENOTFOUND")),
    "err.mcp.unreachable",
  );
  const timeout = new Error("timed out");
  timeout.name = "TimeoutError";
  assert.equal(describeFetchError(timeout), "err.mcp.timeout");
  assert.equal(
    describeFetchError(fetchFailed("CERT_HAS_EXPIRED")),
    "fetch failed: CERT_HAS_EXPIRED",
  );
  assert.equal(
    describeFetchError(fetchFailed(undefined, "bad header")),
    "fetch failed: bad header",
  );
  assert.equal(describeFetchError("boom"), "boom");
});

test("parseSseData：按空行分消息，多行 data 拼起来", () => {
  assert.deepEqual(
    parseSseData('event: message\r\ndata: {"a":1}\r\n\r\ndata: x\ndata: y\n\n'),
    ['{"a":1}', "x\ny"],
  );
});

test("stdio 下游往 stdout 打不是对象的 JSON（null、数字、数组）：丢掉，握手照常完成", async () => {
  // 假的下游：先打几行坏东西，再正常回每个带 id 的请求
  const script = `
    process.stdout.write("null\\n42\\n[1]\\n\\"x\\"\\n");
    let buf = "";
    process.stdin.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\\n")) >= 0) {
        const m = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (m.id !== undefined)
          process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [] } }) + "\\n");
      }
    });
  `;
  let exited: string | undefined;
  const d = new Downstream(
    { kind: "stdio", command: process.execPath, args: ["-e", script], env: {} },
    (reason) => {
      exited = reason;
    },
  );
  try {
    await d.start();
    assert.deepEqual(await d.listTools(), []);
    assert.equal(exited, undefined);
  } finally {
    d.close();
  }
});

test("HTTP 下游的会话过期（带着会话号回 404）：当成掉线报上去，好让上面重连", async () => {
  let live = "s1";
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const m = JSON.parse(body) as { id?: number; method: string };
      const sid = req.headers["mcp-session-id"];
      if (m.method !== "initialize" && sid !== live) {
        res.writeHead(404).end();
        return;
      }
      if (m.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      res.writeHead(200, {
        "content-type": "application/json",
        "mcp-session-id": live,
      });
      res.end(
        JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [] } }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  let exited: string | undefined;
  const d = new Downstream(
    { kind: "http", url: `http://127.0.0.1:${port}/mcp`, headers: {} },
    (reason) => {
      exited = reason;
    },
  );
  try {
    await d.start();
    assert.deepEqual(await d.listTools(), []);
    assert.equal(exited, undefined, "正常时不算掉线");
    live = "s2"; // 对面重启了，老会话作废
    await assert.rejects(d.listTools(), /sessionExpired/);
    assert.equal(exited, "err.mcp.sessionExpired");
  } finally {
    d.close();
    server.close();
  }
});
