import assert from "node:assert/strict";
import { test } from "node:test";
import { describeFetchError, parseSseData } from "./downstream.ts";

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
