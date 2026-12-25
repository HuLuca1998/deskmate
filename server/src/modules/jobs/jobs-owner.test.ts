import assert from "node:assert/strict";
import fs from "node:fs";
import type http from "node:http";
import { test } from "node:test";
import { readEnvelope } from "../../contract/api/envelope.ts";
import { ROUTES } from "../../contract/api/routes.ts";
import { EventHub } from "../../http/events-hub.ts";
import { Router } from "../../http/router.ts";
import { createApiServer, listen } from "../../http/server.ts";
import { until } from "../sessions/harness.test.ts";
import { jobsApi } from "./api.ts";
import { world } from "./jobs-harness.test.ts";

/** 主人在界面上管活单（adr-036 §12）：管理者的连接撤了、没人能评分关单时，主人自己关得掉 */

const TOKEN = "j".repeat(32);

async function serve(w: Awaited<ReturnType<typeof world>>) {
  const router = new Router();
  router.addAll(jobsApi(w.jobs));
  const server: http.Server = createApiServer({
    token: TOKEN,
    router,
    events: new EventHub(),
  });
  const base = `http://127.0.0.1:${await listen(server)}`;
  const call = async (
    route: { method: string; path: string },
    body?: unknown,
  ) => {
    const res = await fetch(base + route.path, {
      method: route.method,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, env: readEnvelope(await res.json()) };
  };
  return { call, close: () => server.close() };
}

test("主人关单：不用评分；在跑的先停；干净的工作区解锁并删掉、对话归档；找不到的回错", async () => {
  const w = await world({ git: true });
  const api = await serve(w);
  try {
    const r = await w.call("jobs__start", {
      role: "worker",
      task: "TASK:hold o",
    });
    const s = String(r.session);
    await until(
      () =>
        w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold o"))
          ? true
          : undefined,
      3000,
    );
    const job = w.store.jobs.find((j) => j.id === r.job);
    assert.ok(job?.workspace?.own);
    const dir = job.workspace.dir;
    assert.ok(fs.existsSync(dir));
    // 管理者的连接撤了：没人能评分，管理者那条关单的路走不通
    w.jobs.deleteManager(w.m.id);
    const bad = await api.call(ROUTES.jobsCloseJob, { job: "nope" });
    assert.notEqual(bad.env?.code, 0);
    const ok = await api.call(ROUTES.jobsCloseJob, { job: job.id });
    assert.equal(ok.env?.code, 0, JSON.stringify(ok.env));
    assert.equal(job.life, "closed");
    assert.equal(job.rating, undefined, "没评分也关了");
    assert.deepEqual(job.leases, []);
    assert.equal(fs.existsSync(dir), false, "干净的工作区收掉了");
    assert.notEqual(w.ctx.sessions.raw(s)?.archivedAt, undefined, "对话归档了");
    // 再关一次不出错
    assert.equal(
      (await api.call(ROUTES.jobsCloseJob, { job: job.id })).env?.code,
      0,
    );
  } finally {
    api.close();
  }
});

test("主人关单：工作区里有没提交的改动就原样留着", async () => {
  const w = await world({ git: true });
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo x",
  });
  const job = w.store.jobs.find((j) => j.id === r.job);
  assert.ok(job?.workspace?.own);
  await until(() => (job.life === "idle" ? true : undefined), 3000);
  fs.writeFileSync(`${job.workspace.dir}/wip.txt`, "x");
  await w.jobs.ownerClose({ job: job.id });
  assert.equal(job.life, "closed");
  assert.equal(fs.existsSync(`${job.workspace.dir}/wip.txt`), true);
});
