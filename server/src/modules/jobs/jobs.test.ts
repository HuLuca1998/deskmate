import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { AGENTS } from "../../chat/agents/index.ts";
import type { JobEvent } from "../../contract/jobs.ts";
import { JsonFile } from "../../store/json-file.ts";
import { RoleService } from "../roles/service.ts";
import { DispatchService } from "../sessions/dispatch.ts";
import { setup, until } from "../sessions/harness.test.ts";
import { JobService, wireJobHooks } from "./service.ts";
import { JobStore } from "./store.ts";

/**
 * 外部管理者派活（adr-036）：子 agent 是进程内的假 agent（harness.test.ts），按任务里的 TASK:<做什么> 干活；
 * 它「调 task__* 工具」由测试直接调 jobs.callTask 代替，管理者调 jobs__* 由测试调 jobs.callManager。
 */

const worlds: { jobs: JobService; ctx: ReturnType<typeof setup> }[] = [];
after(() => {
  for (const w of worlds) {
    w.jobs.shutdown();
    w.ctx.sessions.shutdown();
    w.ctx.agents.killAll();
  }
});

async function world(o: { git?: boolean; total?: number } = {}) {
  let jobs: JobService | undefined;
  const ctx = setup(undefined, { resume: true }, 60_000, undefined, (s) =>
    s.manager ? jobs?.bridge(s) : undefined,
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
  void dispatch;
  const project = await ctx.projects.add();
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
  const m = j.createManager({ projectId: project.id, ceiling: "auto" });
  const token = j.state().managers[0] ? (store.managers[0]?.token ?? "") : "";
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

const kinds = (w: { events: JobEvent[] }) => w.events.map((e) => e.kind);

test("管理者的挂载只拿派活的工具；健康检查给出挂监视的命令", async () => {
  const w = await world();
  assert.ok(w.jobs.isManagerToken(w.token));
  assert.equal(w.jobs.isManagerToken("nope"), false);
  const names = w.jobs.managerTools().map((t) => t.name);
  assert.ok(names.includes("jobs__start") && names.includes("jobs__rate"));
  const h = await w.call("jobs__health");
  assert.match(String(h.watch), /jobs tail --manager m_/);
  assert.equal(
    w.jobs.callManager(w.token, "agents__start", {}),
    undefined,
    "派遣自己的工具不给管理者",
  );
});

test("派活：角色要对、立刻返回、子 agent 的规矩里写明它是谁、怎么往上说话", async () => {
  const w = await world();
  const bad = await w.call("jobs__start", { role: "nope", task: "x" });
  assert.equal((bad.error as { code: string }).code, "E_ROLE");
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold h1",
    label: "fix-1",
    workspace: "shared",
  });
  assert.equal(r.state, "running");
  const session = String(r.session);
  assert.ok(w.jobs.isJob(session));
  const prompt = await until(() =>
    w.ctx.agents.seen.prompts.find((p) => p.includes("TASK:hold h1")),
  );
  assert.match(prompt, /from your lead \(the manager\)/);
  // 规矩经系统提示词（假 agent 认 systemPrompt 时）或拼在第一句话前面
  assert.match(prompt, /task__ask/);
  assert.match(prompt, /You are a helper assigned directly by your lead/);
  // 同一个标签再派一次回已有的那一路
  const again = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo x",
    label: "fix-1",
  });
  assert.equal(again.job, r.job);
  w.ctx.agents.release("h1");
});

test("提问：挂着等答案、太长和「等着」的默认做法被拒；管理者答了就作为工具结果回去", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold q",
    workspace: "shared",
  });
  const s = String(r.session);
  await until(() =>
    w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold q")),
  );
  const long = await w.task(s, "task__ask", {
    question: "x".repeat(201),
    options: ["a", "b"],
    recommend: "a",
    default_action: "go",
  });
  assert.equal(long.isError, true);
  assert.match(long.text, /Too long/);
  const waiting = await w.task(s, "task__ask", {
    question: "which?",
    options: ["a", "b"],
    recommend: "a",
    default_action: "wait for approval",
  });
  assert.equal(waiting.isError, true);
  const asked = w.task(s, "task__ask", {
    question: "Change the public API?",
    options: ["yes", "no"],
    recommend: "no",
    no_default: true,
  });
  const ev = await until(() => w.events.find((e) => e.kind === "ask"));
  assert.equal(ev.level, "wake");
  assert.match(ev.line, /ASK r1 · no default · Change the public API\?/);
  assert.ok(ev.line.length <= 480);
  const st = await w.call("jobs__status", { job: r.job });
  assert.equal(st.state, "needs_input");
  await w.call("jobs__answer", { job: r.job, request_id: "r1", decision: "2" });
  const got = await asked;
  assert.equal(got.json?.answered, true);
  assert.match(String(got.json?.answer), /2 \(= no\)/);
  w.ctx.agents.release("q");
});

test("没人答：按默认做法走；没默认的提醒它别等", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold d",
    workspace: "shared",
  });
  const s = String(r.session);
  const a = await w.task(s, "task__ask", {
    question: "Q?",
    options: ["a", "b"],
    recommend: "a",
    default_action: "do a",
  });
  assert.equal(a.json?.answered, false);
  assert.match(String(a.json?.note), /Take your default_action now/);
  const b = await w.task(s, "task__ask", {
    question: "Q2?",
    options: ["a", "b"],
    recommend: "a",
    no_default: true,
  });
  assert.match(String(b.json?.note), /Finish everything that does not depend/);
  w.ctx.agents.release("d");
});

test("交活：一轮只一条事件；有报告是 REPORT，没报告是 no_report；结果分三栏", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold rep",
    workspace: "shared",
  });
  const s = String(r.session);
  await until(() =>
    w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold rep")),
  );
  const rep = await w.task(s, "task__report", {
    summary: "fixed it",
    items: [{ criterion: "1", status: "done", evidence: "a.txt" }],
    for_lead: ["decide X"],
  });
  assert.equal(rep.isError, false);
  w.ctx.agents.release("rep");
  const ev = await until(() => w.events.find((e) => e.kind === "report"));
  assert.match(ev.line, /REPORT 1\/1 done · unverified/);
  assert.match(ev.line, /for you: decide X/);
  const res = await w.call("jobs__result", { job: r.job });
  assert.equal((res.reported as { given: boolean }).given, true);
  assert.equal(res.outcome, "unverified");
  assert.ok(res.observed);
  // 续派一轮，不交报告
  await w.call("jobs__send", { job: r.job, message: "TASK:echo again" });
  const ended = await until(() =>
    w.events.find((e) => e.kind === "turn_ended"),
  );
  assert.match(ended.line, /TURN_ENDED no_report/);
  assert.equal(
    kinds(w).filter((k) => k === "report" || k === "turn_ended").length,
    2,
  );
});

test("取消：now 一步做完回现场；会话留着，续派接着干", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold c",
    workspace: "shared",
  });
  await until(() =>
    w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold c")),
  );
  const c = await w.call("jobs__cancel", { job: r.job, mode: "now" });
  assert.equal(c.state, "idle");
  assert.equal(c.outcome, "cancelled");
  assert.ok(c.scene, "回现场清单");
  const again = await w.call("jobs__cancel", { job: r.job, mode: "now" });
  assert.equal(again.note, "No turn is running.");
  const sent = await w.call("jobs__send", {
    job: r.job,
    message: "TASK:echo go on",
  });
  assert.equal(sent.delivery, "started a new turn");
  await until(
    () => w.events.filter((e) => e.kind === "turn_ended").length >= 2,
  );
});

test("时限：到软时限插话收尾，到硬时限硬停，记成 timed_out，不删东西", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold t",
    workspace: "shared",
  });
  const job = w.store.job(String(r.job));
  assert.ok(job);
  job.limits = { softS: 0.05, graceS: 0.1, minWorkS: 0 };
  w.jobs.engine.rearm(job);
  await until(() => w.events.find((e) => e.kind === "deadline_soft"), 3000);
  const end = await until(
    () => w.events.find((e) => e.kind === "turn_ended"),
    4000,
  );
  assert.match(end.line, /TURN_ENDED timed_out/);
  assert.equal(job.outcome, "timed_out");
  assert.ok(w.ctx.sessions.raw(String(r.session)), "会话还在");
});

test("名额满了就排队，不回错；前面的收了后面的自动开始", async () => {
  const w = await world({ total: 1 });
  const a = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold one",
    workspace: "shared",
  });
  const b = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold two",
    workspace: "shared",
  });
  assert.equal(a.state, "running");
  assert.equal(b.state, "queued");
  assert.ok((b.queued_for as string[]).some((x) => x.startsWith("slots")));
  await until(() =>
    w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold one")),
  );
  w.ctx.agents.release("one");
  await until(
    () => w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold two")),
    3000,
  );
  assert.ok(w.events.some((e) => e.kind === "started"));
  w.ctx.agents.release("two");
});

test("评分了才能关；关单撤掉工作区（干净、没有没合回的提交时），会话归档", async () => {
  const w = await world({ git: true });
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo done",
    label: "g1",
  });
  const ws = r.workspace as { path: string; branch: string };
  assert.ok(ws.path && fs.existsSync(ws.path));
  // 上锁了：手滑删不掉
  assert.throws(() =>
    execFileSync("git", ["worktree", "remove", "--force", ws.path], {
      cwd: w.ctx.work,
      stdio: "pipe",
    }),
  );
  await until(() => w.events.find((e) => e.kind === "turn_ended"));
  const early = await w.call("jobs__close", { job: r.job });
  assert.equal((early.error as { code: string }).code, "E_NOT_RATED");
  const rated = await w.call("jobs__rate", {
    job: r.job,
    dimensions: { correct: 80, complete: 60 },
    task_type: "test",
    reason: "ok",
  });
  assert.equal(rated.score, 70);
  assert.ok(rated.objective);
  const closed = await w.call("jobs__close", { job: r.job });
  assert.equal((closed.workspace as { removed: boolean }).removed, true);
  assert.equal(fs.existsSync(ws.path), false);
  assert.ok(w.ctx.sessions.raw(String(r.session))?.archivedAt);
});

test("权限：超过管理者上限的档拒派；禁用的命令当场停这一轮", async () => {
  const w = await world();
  const over = await w.call("jobs__start", {
    role: "worker",
    task: "x",
    permissions: { tier: "full" },
  });
  assert.equal((over.error as { code: string }).code, "E_PERMISSION_CEILING");
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold v",
    workspace: "shared",
    permissions: { deny_commands: ["make up"] },
  });
  const s = String(r.session);
  await until(() =>
    w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold v")),
  );
  w.jobs.tool(s, { id: "c1", kind: "execute", input: "cd x && make up" });
  const v = await until(() => w.events.find((e) => e.kind === "violation"));
  assert.match(v.line, /forbidden command/);
  await until(() => w.events.find((e) => e.kind === "turn_ended"), 3000);
  assert.equal(w.store.job(String(r.job))?.outcome, "stalled");
});

test("agent 自己的权限请求交给管理者答；超出管理者上限、或没人答，开卡片找主人（只一张）", async () => {
  const w = await world();
  // edit 档的它要跑命令：管理者（上限 auto）放得了
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:perm",
    workspace: "shared",
    permissions: { tier: "edit", commit: "system" },
  });
  const ev = await until(
    () => w.events.find((e) => e.kind === "permission"),
    3000,
  );
  assert.match(ev.line, /PERMISSION r1/);
  await w.call("jobs__answer", {
    job: r.job,
    request_id: "r1",
    decision: "allow",
  });
  await until(() => w.events.find((e) => e.kind === "turn_ended"), 3000);
  const said = () =>
    w.ctx.sessions
      .get(String(r.session))
      .events.filter((e) => e.type === "text")
      .map((e) => (e as { text: string }).text)
      .join("");
  assert.match(said(), /perm .*selected.*yes/);
  assert.equal(w.ctx.owner.list().length, 0, "管理者答了的不找主人");
  // 第二回没人答：到点开给主人，只一张，不再绕回管理者
  await w.call("jobs__send", { job: r.job, message: "TASK:perm" });
  await until(() => w.ctx.owner.list().length === 1, 4000);
  assert.equal(
    w.events.filter(
      (e) => e.kind === "permission" && / · no default · /.test(e.line),
    ).length,
    2,
  );
  const req = w.ctx.owner.list()[0];
  assert.ok(req);
  w.ctx.owner.answer(req.id, { kind: "permission", optionId: "no" });
  await until(
    () => w.events.filter((e) => e.kind === "turn_ended").length >= 2,
    3000,
  );
  assert.match(said(), /perm .*selected.*no/);
});

test("事件按游标取；jobs__wait 等到下一条叫醒的事件就回，带着还在跑的", async () => {
  const w = await world();
  const before = w.store.lastSeq;
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold e",
    workspace: "shared",
  });
  const waiting = w.call("jobs__wait", { after: before, timeout_s: 5 });
  await until(() =>
    w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold e")),
  );
  void w.task(String(r.session), "task__tell", {
    text: "the brief is wrong about X",
    kind: "risk",
    level: "attention",
  });
  const got = await waiting;
  assert.ok((got.events as JobEvent[]).some((e) => e.kind === "tell"));
  assert.equal((got.still_running as unknown[]).length, 1);
  const ev = await w.call("jobs__events", { after: before });
  assert.ok((ev.events as JobEvent[]).every((e) => e.seq > before));
  w.ctx.agents.release("e");
});

test("上下文快满：续派前带交接换一个新会话，活单、工作区不变", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo first",
    workspace: "shared",
  });
  await until(() => w.events.find((e) => e.kind === "turn_ended"));
  const raw = w.ctx.sessions.raw(String(r.session));
  assert.ok(raw);
  raw.usage = { used: 90, size: 100 };
  const sent = await w.call("jobs__send", {
    job: r.job,
    message: "TASK:echo second",
  });
  assert.equal(sent.handoff, true);
  assert.notEqual(sent.session, r.session);
  const job = w.store.job(String(r.job));
  assert.equal(job?.sessions.length, 2);
  const p = await until(() =>
    w.ctx.agents.seen.prompts.find((x) => x.includes("TASK:echo second")),
  );
  assert.match(p, /You are taking over a job from a previous session/);
  // 旧会话的工具不再算数
  const old = await w.task(String(r.session), "task__report", {
    summary: "x",
    items: [],
  });
  assert.equal(old.isError, true);
});
