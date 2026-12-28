import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";
import { AGENTS } from "../../chat/agents/index.ts";
import type { JobEvent } from "../../contract/jobs.ts";
import { JsonFile } from "../../store/json-file.ts";
import { RoleService } from "../roles/service.ts";
import { DispatchService } from "../sessions/dispatch.ts";
import { setup, until } from "../sessions/harness.test.ts";
import { JobService, wireJobHooks } from "./service.ts";
import { JobStore } from "./store.ts";

/**
 * 活单测试共用的装配（这个文件里没有测试）：子 agent 是进程内的假 agent（harness.test.ts），按任务里的 TASK:<做什么> 干活；
 * 它「调 task__* 工具」由测试直接调 jobs.callTask 代替，管理者调 jobs__* 由测试调 jobs.callManager。
 */

void until;

const worlds: { jobs: JobService; ctx: ReturnType<typeof setup> }[] = [];
after(() => {
  for (const w of worlds) {
    w.jobs.shutdown();
    w.ctx.sessions.shutdown();
    w.ctx.agents.killAll();
  }
});

export async function world(
  o: {
    git?: boolean;
    total?: number;
    ceiling?: "ask" | "edit" | "auto" | "full";
    /** 接着这个数据目录里的存盘装（reboot 用）：项目、管理者、活单都读回来，不新建 */
    root?: string;
  } = {},
) {
  let jobs: JobService | undefined;
  const ctx = setup(
    o.root,
    { resume: true },
    60_000,
    undefined,
    (s) => (s.manager ? jobs?.bridge(s) : undefined),
    // 和正式装配一样：起 agent 进程时把活单分到的编号放进环境
    async (s) => (s.manager ? (jobs?.envOf(s.id) ?? {}) : {}),
  );
  if (o.git) {
    const g = (...a: string[]) => execFileSync("git", a, { cwd: ctx.work });
    g("init", "-q", "-b", "main");
    fs.writeFileSync(path.join(ctx.work, "a.txt"), "a\n");
    g("add", "-A");
    g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  }
  const roles = new RoleService(
    new JsonFile(ctx.root, "roles.json"),
    new JsonFile(ctx.root, "calls.json"),
    ctx.events,
  );
  roles.save(
    { code: "worker", name: "Worker", agent: "codex", intro: "careful" },
    "owner",
  );
  const dispatch = new DispatchService({
    sessions: ctx.sessions,
    roles,
    file: new JsonFile(ctx.root, "outbox.json"),
    wakeMs: 15,
    idle: (id, stop) => {
      if (jobs?.isJob(id)) jobs.turnEnd(id, stop);
    },
    spun: (id, why) => jobs?.spun(id, why),
  });
  const project = ctx.projects.list()[0] ?? (await ctx.projects.add());
  assert.ok(project);
  const store = new JobStore({
    jobs: new JsonFile(ctx.root, "jobs.json"),
    events: new JsonFile(ctx.root, "job-events.json"),
    settings: new JsonFile(ctx.root, "job-settings.json"),
  });
  if (o.total) store.saveSettings({ ...store.settings, total: o.total });
  const removed: string[] = [];
  jobs = new JobService({
    store,
    sessions: ctx.sessions,
    roles,
    events: ctx.events,
    projectPath: (id) => {
      try {
        return ctx.projects.get(id).path;
      } catch {
        return undefined;
      }
    },
    worktrees: path.join(ctx.root, "wt"),
    agents: async () => [{ id: "codex", installed: true }],
    probe: async () => ({}),
    machine: () => ({ load1: 0, cores: 8, freePct: 60 }),
    modeFor: (agent, tier) => AGENTS[agent].modeFor?.(tier),
    timing: {
      askWaitMs: 300,
      permWaitMs: 1000,
      tickMs: 60_000,
      resumeMs: 30,
      stopWaitMs: 300,
    },
    mounts: {
      create: () => `tok-${Math.random().toString(36).slice(2, 10)}`,
      remove: (t) => removed.push(t),
      connect: (_t, id) => ({
        connect: "claude mcp add-json deskmate '{}'",
        watch: `deskmate jobs tail --manager ${id}`,
      }),
    },
  });
  wireJobHooks(ctx.sessions, jobs);
  const j = jobs;
  worlds.push({ jobs: j, ctx });
  const m =
    j.state().managers[0] ??
    j.createManager({ projectId: project.id, ceiling: o.ceiling ?? "auto" });
  const token = store.managers[0]?.token ?? "";
  const events: JobEvent[] = [];
  ctx.events.subscribe((e) => {
    if (e.type === "jobs.event") events.push(e.payload as JobEvent);
  });
  /** 管理者调一个工具，回解析好的结果；出错回 { error } */
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await j.callManager(token, name, args);
    assert.ok(r, `${name} is a manager tool`);
    const parsed = JSON.parse(r.text) as Record<string, unknown>;
    return r.isError
      ? { error: (parsed.error as Record<string, unknown>) ?? parsed }
      : parsed;
  };
  /** 子 agent 调一个工具 */
  const task = async (
    session: string,
    name: string,
    args: Record<string, unknown> = {},
  ) => {
    const r = await j.callTask(session, name, args);
    assert.ok(r, `${name} is a task tool`);
    return {
      ...r,
      json: (() => {
        try {
          return JSON.parse(r.text) as Record<string, unknown>;
        } catch {
          return undefined;
        }
      })(),
    };
  };
  return {
    ctx,
    jobs: j,
    dispatch,
    store,
    roles,
    m,
    token,
    call,
    task,
    events,
    project,
    removed,
  };
}

export const kinds = (w: { events: JobEvent[] }) => w.events.map((e) => e.kind);

/**
 * 模拟 app 被杀掉再打开：把这一刻该在盘上的存盘落下去，整个数据目录拷一份，在拷贝上重新装配一套。
 * 旧的那套照旧留着（和新的互不相干，测试结束一起收）；edit 可以在装之前改拷贝里的活单存盘（装成旧版本写的样子）
 */
export async function reboot(
  w: { ctx: { root: string } },
  edit?: (file: { jobs: Record<string, unknown>[] }) => void,
) {
  try {
    JsonFile.flushAll();
  } catch {
    // 别的测试留下的存盘目录没了：不影响这一份
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-"));
  fs.cpSync(w.ctx.root, root, { recursive: true });
  if (edit) {
    const file = path.join(root, "jobs.json");
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    edit(data);
    fs.writeFileSync(file, JSON.stringify(data));
  }
  return world({ root });
}
