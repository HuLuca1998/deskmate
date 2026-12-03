import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { listen, listenPlan } from "./server.ts";

function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

test("listenPlan：端口段首端口被占时自动顺延到下一个空闲端口", async () => {
  const blocker = http.createServer();
  const basePort = await listen(blocker, 0);
  const candidate = http.createServer();
  try {
    const bound = await listenPlan(candidate, {
      kind: "range",
      start: basePort,
      end: basePort + 2,
    });
    assert.notEqual(bound, basePort);
    assert.ok(bound > 0);
  } finally {
    await close(candidate);
    await close(blocker);
  }
});

test("listenPlan：整段端口都被占时退回随机端口，不阻断启动", async () => {
  const blocker = http.createServer();
  const basePort = await listen(blocker, 0);
  const candidate = http.createServer();
  try {
    const bound = await listenPlan(candidate, {
      kind: "range",
      start: basePort,
      end: basePort,
    });
    assert.notEqual(bound, basePort);
    assert.ok(bound > 0);
  } finally {
    await close(candidate);
    await close(blocker);
  }
});

test("listenPlan：显式 exact 端口被占时直接报 EADDRINUSE", async () => {
  const blocker = http.createServer();
  const basePort = await listen(blocker, 0);
  const candidate = http.createServer();
  try {
    await assert.rejects(
      () => listenPlan(candidate, { kind: "exact", port: basePort }),
      (err: NodeJS.ErrnoException) => err.code === "EADDRINUSE",
    );
  } finally {
    await close(candidate);
    await close(blocker);
  }
});
