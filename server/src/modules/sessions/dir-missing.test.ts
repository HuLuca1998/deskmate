import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { items, setup, until } from "./harness.test.ts";

/**
 * 项目的文件夹不在了（被删、挪走）：不去起 agent 进程，直说文件夹不在了。
 * 真去 spawn 的话 Node 只报「spawn <命令> ENOENT」，让人以为是 agent 没装。
 */

const errors = (h: ReturnType<typeof setup>, id: string) =>
  items(h.sessions, id).flatMap((i) =>
    i.kind === "error" ? [[i.errorKey, i.detail]] : [],
  );

test("说话时文件夹不在了：记一条 dirMissing 带路径，这一轮收尾，没去起进程", async () => {
  const h = setup(undefined, undefined, 20);
  const p = await h.projects.add();
  const meta = await h.sessions.create(p?.id ?? "", "codex");
  await until(() => h.sessions.list()[0]?.status === "ready");
  // 进程闲着被收掉之后文件夹没了
  await until(() => h.sessions.list()[0]?.status === "idle");
  fs.rmSync(h.work, { recursive: true, force: true });
  const launched = h.agents.seen.env.length;
  h.sessions.send(meta.id, "hello");
  await until(() =>
    h.sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  assert.deepEqual(errors(h, meta.id), [["err.chat.dirMissing", h.work]]);
  assert.equal(h.agents.seen.env.length, launched, "没有再起进程");
  h.sessions.shutdown();
});

test("新建对话时文件夹就不在：对话标成出错，原因是 dirMissing；别的启动失败照旧是 agentFailed", async () => {
  const h = setup();
  const p = await h.projects.add();
  fs.rmSync(h.work, { recursive: true, force: true });
  const gone = await h.sessions.create(p?.id ?? "", "codex");
  await until(() => h.sessions.list()[0]?.status === "error");
  assert.equal(h.sessions.list()[0]?.error, "err.chat.dirMissing");
  assert.deepEqual(errors(h, gone.id), [["err.chat.dirMissing", h.work]]);
  assert.equal(h.agents.seen.env.length, 0, "没有起进程");
  // 文件夹在、是 agent 自己起不来的：还是原来那条
  fs.mkdirSync(h.work, { recursive: true });
  h.agents.faults.newSession = "not logged in";
  const failed = await h.sessions.create(p?.id ?? "", "codex");
  await until(() => errors(h, failed.id).length > 0);
  assert.equal(errors(h, failed.id)[0]?.[0], "err.chat.agentFailed");
  h.sessions.shutdown();
});

test("对话有自己的工作区、目录还在，但项目的文件夹没了：一样不起进程，说的是项目那个文件夹", async () => {
  const h = setup();
  const p = await h.projects.add();
  const lead = await h.sessions.create(p?.id ?? "", "codex");
  await until(() => h.sessions.list().some((s) => s.status === "ready"));
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "space-"));
  fs.rmSync(h.work, { recursive: true, force: true });
  const launched = h.agents.seen.env.length;
  const child = await h.sessions.create(p?.id ?? "", "codex", {
    parent: lead.id,
    cwd: own,
  });
  await until(() => errors(h, child.id).length > 0);
  assert.deepEqual(errors(h, child.id), [["err.chat.dirMissing", h.work]]);
  assert.equal(h.agents.seen.env.length, launched, "没有再起进程");
  h.sessions.shutdown();
});
