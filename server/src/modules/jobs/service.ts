import { randomUUID } from "node:crypto";
import type { KernelTool } from "../../chat/dispatch/tools.ts";
import type { StoredSession } from "../../chat/store.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { AskContent, ToolPatch } from "../../contract/chat/events.ts";
import {
  DEFAULT_JOB_SETTINGS,
  type JobSettings,
  type JobsState,
  type ManagerView,
  readJobSettings,
  TIERS,
  type Tier,
} from "../../contract/jobs.ts";
import type { Settled } from "../owner/service.ts";
import type { SessionService } from "../sessions/service.ts";
import { Engine, type JobDeps } from "./engine.ts";
import { type ManagerCtx, managerCall } from "./manager.ts";
import { isLive, type Manager } from "./model.ts";
import { close } from "./ops.ts";
import { taskCall } from "./task.ts";
import { envelope, jobRules } from "./text.ts";
import { isManagerTool, isTaskTool, managerTools, taskTools } from "./tools.ts";
import { Turns } from "./turn.ts";

/**
 * 外部管理者派活（adr-036）的门面：管理者的连接（挂载）、两套工具的入口、接过来的对话钩子、给界面的状态。
 * 内核只认「带 manager 的对话」和「管理者的挂载」，不认识任何插件。
 */

export interface JobServiceDeps extends JobDeps {
  /** 发 / 撤管理者的挂载（MCP 网关） */
  mounts: {
    create(label: string): string;
    remove(token: string): void;
    /** 贴进 Claude Code 的那一段和挂监视的命令 */
    connect(
      token: string,
      managerId: string,
    ): { connect: string; watch: string };
  };
}

export class JobService {
  readonly engine: Engine;
  private readonly turns: Turns;
  private readonly deps: JobServiceDeps;
  private readonly ctx: ManagerCtx;

  constructor(deps: JobServiceDeps) {
    this.deps = deps;
    this.engine = new Engine(deps);
    this.turns = new Turns(this.engine);
    this.ctx = { watch: (m) => deps.mounts.connect(m.token, m.id).watch };
    this.engine.start();
  }

  private get store() {
    return this.engine.store;
  }

  // —— 管理者的连接（主人在设置里发、撤）——

  createManager(input: {
    projectId?: unknown;
    ceiling?: unknown;
    label?: unknown;
  }): ManagerView {
    const projectId =
      typeof input.projectId === "string" ? input.projectId : "";
    if (!this.deps.projectPath(projectId))
      throw new ApiError(ERRORS.invalid, { field: "projectId" });
    const ceiling: Tier = TIERS.find((t) => t === input.ceiling) ?? "auto";
    const label =
      typeof input.label === "string" && input.label.trim()
        ? input.label.trim().slice(0, 80)
        : "Claude Code";
    const id = `m_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const token = this.deps.mounts.create(`manager ${id}`);
    const m: Manager = {
      id,
      token,
      label,
      projectId,
      ceiling,
      createdAt: Date.now(),
    };
    this.store.managers.push(m);
    this.engine.touch();
    return this.viewOf(m);
  }

  updateManager(input: {
    id?: unknown;
    ceiling?: unknown;
    label?: unknown;
  }): ManagerView {
    const m = this.managerOrThrow(input.id);
    const ceiling = TIERS.find((t) => t === input.ceiling);
    if (input.ceiling !== undefined && !ceiling)
      throw new ApiError(ERRORS.invalid, { field: "ceiling" });
    if (ceiling) m.ceiling = ceiling;
    if (typeof input.label === "string" && input.label.trim())
      m.label = input.label.trim().slice(0, 80);
    this.engine.touch();
    return this.viewOf(m);
  }

  /** 撤一个连接：挂载失效；它派的活单照旧在，主人可以在界面里停、关 */
  deleteManager(id: unknown): void {
    const m = this.managerOrThrow(id);
    this.deps.mounts.remove(m.token);
    this.store.managers = this.store.managers.filter((x) => x.id !== m.id);
    this.engine.touch();
  }

  private managerOrThrow(id: unknown): Manager {
    const m = typeof id === "string" ? this.store.manager(id) : undefined;
    if (!m) throw new ApiError(ERRORS.invalid, { field: "id" });
    return m;
  }

  private viewOf(m: Manager): ManagerView {
    const c = this.deps.mounts.connect(m.token, m.id);
    return {
      id: m.id,
      label: m.label,
      projectId: m.projectId,
      ceiling: m.ceiling,
      createdAt: m.createdAt,
      connect: c.connect,
      watch: c.watch,
      ...(m.lastSeenAt ? { lastSeenAt: m.lastSeenAt } : {}),
    };
  }

  // —— 给界面、命令行 ——

  state(): JobsState {
    return {
      managers: this.store.managers.map((m) => this.viewOf(m)),
      jobs: this.store.jobs.slice(-300).map((j) => this.engine.view(j)),
      settings: this.store.settings,
      lastSeq: this.store.lastSeq,
    };
  }

  saveSettings(raw: unknown): JobSettings {
    const got = readJobSettings(raw);
    if (!got) throw new ApiError(ERRORS.invalid, { field: "settings" });
    const next: JobSettings = {
      ...DEFAULT_JOB_SETTINGS,
      ...got,
      total: Math.min(64, Math.max(1, got.total)),
      perAgent: {
        codex: Math.min(64, Math.max(0, got.perAgent.codex)),
        agy: Math.min(64, Math.max(0, got.perAgent.agy)),
      },
    };
    this.store.saveSettings(next);
    this.engine.touch();
    this.engine.pump();
    return next;
  }

  events(manager: string, after: number, limit = 200) {
    const got = this.store.eventsAfter(
      after,
      (e) => e.manager === manager,
      limit,
    );
    return {
      events: got.events,
      next: got.events.at(-1)?.seq ?? after,
      missed: got.gap,
    };
  }

  /** 一条活单的详情（界面的抽屉）：和管理者 jobs__status + jobs__result 看到的一样 */
  async detail(jobId: unknown): Promise<unknown> {
    const job = typeof jobId === "string" ? this.store.job(jobId) : undefined;
    if (!job) throw new ApiError(ERRORS.invalid, { field: "job" });
    const m = this.store.manager(job.manager);
    const status = m
      ? await managerCall(this.engine, this.ctx, m, "jobs__status", {
          job: job.id,
        })
      : undefined;
    const result = m
      ? await managerCall(this.engine, this.ctx, m, "jobs__result", {
          job: job.id,
        })
      : undefined;
    return {
      job: this.engine.view(job),
      status: status && "ok" in status ? status.ok : null,
      result: result && "ok" in result ? result.ok : null,
      report: job.report ?? null,
      checks: job.checks ?? [],
      scene: job.scene ?? null,
      rating: job.rating ?? null,
    };
  }

  /** 主人在界面里答一条请求（管理者一直不答、升到主人这里的） */
  ownerAnswer(input: {
    job?: unknown;
    ask?: unknown;
    decision?: unknown;
  }): void {
    const job =
      typeof input.job === "string" ? this.store.job(input.job) : undefined;
    const ask = job?.asks.find((a) => a.id === input.ask);
    const text =
      typeof input.decision === "string"
        ? input.decision.trim().slice(0, 2000)
        : "";
    if (!job || !ask) throw new ApiError(ERRORS.invalid, { field: "ask" });
    if (!text) throw new ApiError(ERRORS.invalid, { field: "decision" });
    const waiting = this.engine.hasWaiter(job, ask.id);
    this.engine.answer(job, ask, text, "owner");
    if (ask.kind === "question" && !waiting)
      void this.engine.deliver(
        job,
        envelope(job, "answer", `${text}\n(answered by the owner)`, ask.id),
      );
    this.engine.emit(job, "ask", "carry", [
      `ANSWERED ${ask.id} by the owner`,
      text,
    ]);
  }

  /** 主人在界面里停一路 */
  async ownerCancel(input: { job?: unknown; mode?: unknown }): Promise<void> {
    const job =
      typeof input.job === "string" ? this.store.job(input.job) : undefined;
    if (!job) throw new ApiError(ERRORS.invalid, { field: "job" });
    if (!isLive(job.life)) return;
    if (input.mode === "now")
      await this.engine.hardStop(job, "cancelled", "stopped by the owner");
    else await this.engine.graceful(job);
  }

  /**
   * 主人关一路：在跑的先马上停，再照关单收（放掉名额和锁、停它起的服务、解锁并收掉干净的工作区、对话归档）。
   * 管理者关单要先评分，主人不用——管理者的连接撤掉之后没人能评，活单就永远留着、工作区一直锁着
   */
  async ownerClose(input: { job?: unknown }): Promise<void> {
    const job =
      typeof input.job === "string" ? this.store.job(input.job) : undefined;
    if (!job) throw new ApiError(ERRORS.invalid, { field: "job" });
    if (isLive(job.life))
      await this.engine.hardStop(job, "cancelled", "closed by the owner");
    await close(this.engine, job, {}, true);
  }

  // —— MCP ——

  isManagerToken(token: string): boolean {
    return this.store.managerByToken(token) !== undefined;
  }

  managerTools(): KernelTool[] {
    return managerTools();
  }

  callManager(token: string, name: string, args: unknown) {
    const m = this.store.managerByToken(token);
    if (!m || !isManagerTool(name)) return undefined;
    const a =
      typeof args === "object" && args !== null && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {};
    return managerCall(this.engine, this.ctx, m, name, a).then(
      (r) =>
        "ok" in r
          ? { text: JSON.stringify(r.ok), isError: false }
          : { text: r.error, isError: true },
      (err: unknown) => ({
        text: JSON.stringify({
          error: {
            code: "E_INTERNAL",
            message: err instanceof Error ? err.message : String(err),
          },
        }),
        isError: true,
      }),
    );
  }

  /** 这个对话是外部管理者派来的活单 */
  isJob(session: string): boolean {
    return (
      this.store.bySession(session) !== undefined ||
      this.deps.sessions.raw(session)?.manager !== undefined
    );
  }

  taskTools(): KernelTool[] {
    return taskTools();
  }

  callTask(session: string, name: string, args: unknown) {
    if (!isTaskTool(name) || !this.isJob(session)) return undefined;
    const a =
      typeof args === "object" && args !== null && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {};
    return taskCall(this.engine, session, name, a).then(
      (r) =>
        "ok" in r
          ? {
              text: typeof r.ok === "string" ? r.ok : JSON.stringify(r.ok),
              isError: false,
            }
          : { text: r.error, isError: true },
      (err: unknown) => ({
        text: err instanceof Error ? err.message : String(err),
        isError: true,
      }),
    );
  }

  // —— 接过来的对话钩子 ——

  /** 建会话时追加的系统提示词（§4.6） */
  bridge(s: StoredSession): { systemPrompt: string } | undefined {
    // 建会话时进程马上就起，可能先于活单记下这个会话：凭会话上带的活单号认。
    // 以前是猜「这个管理者正在开、角色一样的那一路」：同一个角色同时开两路时，第二路拿到的是第一路的分支名和授权
    const job =
      this.store.bySession(s.id) ??
      this.store.jobs.find((j) => j.id === s.jobId && j.manager === s.manager);
    return job ? { systemPrompt: jobRules(job) } : undefined;
  }

  turnEnd(session: string, stop: string): void {
    // 兜住：这里没人等结果，抛出来就是未处理的拒绝
    void this.turns.end(session, stop).catch(() => undefined);
  }

  spun(session: string, why: string): void {
    this.turns.spun(session, why);
  }

  /** 这个对话被主人归档或删掉了：是活单在跑的那一路就当场收尾（turn.ts） */
  sessionGone(session: string, how: "archived" | "deleted"): void {
    this.turns.gone(session, how);
  }

  route(
    session: string,
    ask: AskContent,
    signal: AbortSignal,
  ): Promise<Settled> {
    return this.engine.route(session, ask, signal);
  }

  tool(session: string, patch: ToolPatch): void {
    this.engine.onTool(session, patch);
  }

  /** 起 agent 进程时多放进环境的：分到的编号（§11）。记下这次带的是什么，换了号时引擎凭它让进程重起 */
  envOf(session: string): Record<string, string> {
    // 建会话时进程马上就起，可能先于活单记下这个会话：和 bridge 一样凭会话上带的活单号认
    const s = this.deps.sessions.raw(session);
    const job =
      this.store.bySession(session) ??
      this.store.jobs.find((j) => j.id === s?.jobId && j.manager === s.manager);
    if (!job) return {};
    const env = this.engine.leaseEnv(job);
    this.engine.procEnv.set(job.id, JSON.stringify(env));
    return env;
  }

  shutdown(): void {
    this.engine.stop();
    this.store.flush();
  }
}

/** 对话的钩子接过来一层：带 manager 的对话（活单）的权限请求、工具调用先给活单那一层 */
export function wireJobHooks(sessions: SessionService, jobs: JobService): void {
  const base = sessions.hooks;
  if (!base) return;
  sessions.hooks = {
    ...base,
    route: (id, ask, signal) =>
      jobs.isJob(id) && !jobs.engine.ownerNext(id)
        ? jobs.route(id, ask, signal)
        : base.route(id, ask, signal),
    tool: (id, patch) => {
      base.tool?.(id, patch);
      if (jobs.isJob(id)) jobs.tool(id, patch);
    },
    // 归档、删除：派遣那一层从此不再往下报这个对话的一轮结束，活单这一层自己听
    archived: async (id) => {
      await base.archived?.(id);
      jobs.sessionGone(id, "archived");
    },
    removing: (id, below) => {
      jobs.sessionGone(id, "deleted");
      return base.removing?.(id, below) ?? Promise.resolve();
    },
  };
}
