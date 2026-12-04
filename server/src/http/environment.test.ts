import assert from "node:assert/strict";
import type http from "node:http";
import { after, before, test } from "node:test";
import { readEnvelope } from "../contract/api/envelope.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { readEnvironment } from "../contract/environment.ts";
import { memoryEnvironment } from "../modules/environment/memory.ts";
import { mountEnvironment } from "../modules/environment/router.ts";
import { EventHub } from "./events-hub.ts";
import { Router } from "./router.ts";
import { createApiServer, listen } from "./server.ts";

/** 「环境」的接口（adr-018 §5）：起一个真的本机服务，只挂这个模块，真调一次、含出错 */
const TOKEN = "e".repeat(32);
const events = new EventHub();
const router = new Router();
mountEnvironment(router, memoryEnvironment(events));
let server: http.Server;
let base = "";

before(async () => {
  server = createApiServer({ token: TOKEN, router, events });
  base = `http://127.0.0.1:${await listen(server)}`;
});
after(() => server.close());

async function call(route: { method: string; path: string }, body?: unknown) {
  const res = await fetch(base + route.path, {
    method: route.method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, env: readEnvelope(await res.json()) };
}

test("环境接口：取得到整份状态，形状对得上", async () => {
  const r = await call(ROUTES.environmentGet);
  assert.equal(r.env?.code, 0);
  const view = readEnvironment(r.env?.data);
  assert.ok(view, "回来的能被界面读懂");
  assert.ok((view?.tools.length ?? 0) > 0, "真读到了依赖表");
});

test("环境接口：要装的东西不认识 40001；能认但这里装不了 42203", async () => {
  const bad = await call(ROUTES.environmentRunJobs, {
    jobs: [{ tool: "nope", action: "install" }],
  });
  assert.deepEqual(
    [bad.status, bad.env?.code, bad.env?.params],
    [400, 40001, { field: "jobs" }],
  );
  // 假环境里没有 Homebrew：Antigravity 只能用 brew 装，排不出命令
  const none = await call(ROUTES.environmentPlanJobs, {
    jobs: [{ tool: "agy", action: "install" }],
  });
  assert.deepEqual([none.status, none.env?.code], [422, 42203]);
});

test("环境接口：固定一份不存在的 404 40407", async () => {
  const r = await call(ROUTES.environmentUpdateChoice, {
    tool: "node",
    path: "/nope/node",
  });
  assert.deepEqual([r.status, r.env?.code], [404, 40407]);
});
