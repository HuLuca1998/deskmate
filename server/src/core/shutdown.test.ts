import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fakeAgents, until } from "../modules/sessions/harness.test.ts";
import { JsonFile } from "../store/json-file.ts";
import { testCore } from "../testing/core.ts";

/**
 * 退出时的收尾（adr-036、adr-026 2026-12-28 补记）：整套装配起来，一路活单正在跑时退出。
 * 关掉每个对话会让它那一轮以 cancelled 结束：这不是谁取消的，留给下次启动按「重启打断」统一收。
 */

const tick = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function withJob(pending: boolean) {
  const agents = fakeAgents();
  const core = await testCore({ fakeLaunch: agents.launch });
  const chat = core.services.chat;
  assert.ok(core.home);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));
  const project = await chat.projects.add(dir);
  assert.ok(project);
  chat.roles.save(
    { code: "worker", name: "Worker", agent: "codex", intro: "careful" },
    "owner",
  );
  chat.jobs.createManager({ projectId: project.id });
  const token = chat.jobs.engine.store.managers[0]?.token ?? "";
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await chat.jobs.callManager(token, name, args);
    assert.ok(r && !r.isError, r?.text);
    return JSON.parse(r.text) as Record<string, unknown>;
  };
  const r = await call("jobs__start", {
    role: "worker",
    task: "TASK:hold bye",
    workspace: "shared",
  });
  await until(() =>
    agents.seen.prompts.some((p) => p.includes("TASK:hold bye")),
  );
  if (pending)
    await call("jobs__send", {
      job: r.job,
      message: "after this turn",
      mode: "queue",
    });
  const file = path.join(core.home.dataDir, "dispatch", "jobs-v1.json");
  /** 盘上那张活单 */
  const saved = () =>
    (
      JSON.parse(fs.readFileSync(file, "utf8")) as {
        jobs: { life: string; outcome?: string; pending?: string[] }[];
      }
    ).jobs[0];
  return { core, agents, saved };
}

test("退出时活单正在跑：关机途中不把它记成「被取消」，盘上留着在跑，交给下次启动收", async () => {
  const { core, saved } = await withJob(false);
  await core.shutdown(0);
  assert.equal(saved()?.life, "running");
  // 关掉对话后那一轮的结束是晚到的：等它到了、合批的存盘也写了，盘上还是那样
  await tick(400);
  assert.equal(saved()?.life, "running");
  assert.equal(saved()?.outcome, undefined);
  await core.dispose();
});

test("退出时活单正在跑、还有排着的话：不在关机途中再起一轮 agent 进程，那句话留在盘上", async () => {
  const { core, agents, saved } = await withJob(true);
  const launches = agents.seen.env.length;
  const prompts = agents.seen.prompts.length;
  await core.shutdown(0);
  await tick(400);
  assert.equal(agents.seen.env.length, launches, "没有再起进程");
  assert.equal(agents.seen.prompts.length, prompts, "没有再发话");
  assert.equal(saved()?.life, "running");
  assert.equal(saved()?.pending?.length, 1);
  await core.dispose();
});

test("退出前最后再落一次盘：对话收尾之后才写下的东西也在盘上", async () => {
  const core = await testCore();
  assert.ok(core.home);
  const late = new JsonFile(core.home.dataDir, "late.json");
  // 装配里收尾调的就是这个对象上的 shutdown（接口那一层的类型里没有它）
  const chat = core.services.chat as typeof core.services.chat & {
    shutdown(): void;
  };
  const shutdown = chat.shutdown.bind(chat);
  chat.shutdown = () => {
    shutdown();
    late.write({ late: true });
  };
  await core.shutdown(0);
  const file = path.join(core.home.dataDir, "late.json");
  assert.ok(fs.existsSync(file), "没等合批的定时器就写了");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { late: true });
  await core.dispose();
});

test("退出时下级正在干：盘上它还是在干，不在关机途中被标成「被停下」、上级不被叫醒", async () => {
  const agents = fakeAgents();
  const core = await testCore({ fakeLaunch: agents.launch });
  const chat = core.services.chat;
  assert.ok(core.home && chat.dispatch);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));
  const project = await chat.projects.add(dir);
  assert.ok(project);
  chat.roles.save(
    { code: "worker", name: "Worker", agent: "codex", intro: "careful" },
    "owner",
  );
  const lead = (await chat.sessions.create(project.id, "codex")).id;
  const started = await chat.dispatch.call(lead, "agents__start", {
    role: "worker",
    task: "TASK:hold helper",
  });
  assert.ok(started && !started.isError, started?.text);
  const id = String((JSON.parse(started.text) as { id: unknown }).id);
  await until(() =>
    agents.seen.prompts.some((p) => p.includes("TASK:hold helper")),
  );
  const prompts = agents.seen.prompts.length;
  await core.shutdown(0);
  await tick(300);
  const index = JSON.parse(
    fs.readFileSync(
      path.join(core.home.dataDir, "sessions", "index-v1.json"),
      "utf8",
    ),
  ) as { sessions: { id: string; job?: string }[] };
  assert.equal(index.sessions.find((s) => s.id === id)?.job, "working");
  assert.equal(agents.seen.prompts.length, prompts);
  await core.dispose();
});
