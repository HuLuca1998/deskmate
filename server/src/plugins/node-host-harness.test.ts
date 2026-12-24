import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { testCore } from "../testing/core.ts";

/** 插件宿主测试共用的那一套：真 core、装上测试插件、经 HTTP 转页面调用（这里没有测试，只给别的测试文件用） */

const FIXTURE = path.join(
  import.meta.dirname,
  "..",
  "testing",
  "fixture-plugin",
);

/** 「取仓库」= 把本地目录拷过去 */
const copyGit = {
  clone: async (source: string, _ref: string | undefined, dest: string) => {
    fs.cpSync(source, dest, { recursive: true });
    return "0".repeat(40);
  },
};

export async function withPlugin(
  opts: { main?: string; warmMs?: number } = {},
) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-src-"));
  fs.cpSync(FIXTURE, src, { recursive: true });
  if (opts.main) fs.writeFileSync(path.join(src, "main.js"), opts.main);
  const core = await testCore({
    git: copyGit,
    ...(opts.warmMs !== undefined ? { pluginWarmMs: opts.warmMs } : {}),
  });
  const staged = (await core.services.plugins.inspect(src, undefined)) as {
    token: string;
  };
  await core.services.plugins.install(staged.token);
  const post = async (route: string, body: unknown) => {
    const res = await fetch(`${core.endpoint.base}${route}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${core.endpoint.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    return (await res.json()) as {
      code: number;
      data: unknown;
      params?: Record<string, unknown>;
    };
  };
  const relay = (method: string, params: unknown, frame = "f1") =>
    post("/api/v1/plugins/relayPageCall", {
      id: "bench",
      method,
      params,
      frame,
    });
  const call = (method: string, params?: unknown) =>
    relay("call", { method, params: params ?? null });
  const ping = async () => {
    const r = await call("ping", 1);
    assert.equal(r.code, 0, JSON.stringify(r));
    return r.data as { pid: number; pong: unknown };
  };
  return {
    core,
    relay,
    call,
    post,
    ping,
    running: () => core.services.pluginHost.isRunning("bench"),
    async dispose() {
      await core.dispose();
      fs.rmSync(src, { recursive: true, force: true });
    },
  };
}

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const until = async (ok: () => boolean, ms = 3000) => {
  for (let t = 0; t < ms && !ok(); t += 20) await delay(20);
  return ok();
};
