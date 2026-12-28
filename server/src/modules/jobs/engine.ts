import { randomUUID } from "node:crypto";
import type { AskContent, ToolPatch } from "../../contract/chat/events.ts";
import type { AgentId } from "../../contract/chat/views.ts";
import type { JobEventKind, JobView } from "../../contract/jobs.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { Settled } from "../owner/service.ts";
import type { RoleService } from "../roles/service.ts";
import type { SessionService } from "../sessions/service.ts";
import { onTool, route, violate } from "./activity.ts";
import { Health } from "./health.ts";
import { type Ask, currentSession, isLive, type Job } from "./model.ts";
import { failStart, isBusy, openJob } from "./open.ts";
import { Patrol } from "./patrol.ts";
import { pump, push, resume, take } from "./queue.ts";
import { leaseLines, Scheduler } from "./sched.ts";
import { graceful, hardStop, soft } from "./stop.ts";
import type { JobStore } from "./store.ts";
import * as sys from "./sys.ts";
import { askLine, briefOf, cut, envelope, line, minutes } from "./text.ts";
import { jobView, leaseEnv } from "./view.ts";

/**
 * 活单的引擎（adr-036 §4、§7、§8）：派出、送话、排队、计时、停、记事件。一轮结束后的收尾在 turn.ts。
 * 会话那一层不认识这里：装配把对话的钩子接过来（turnEnd、route、tool），只认带 manager 的对话。
 */

export interface Timing {
  /** task__ask 挂着等管理者答多久（在各家工具超时以内） */
  askWaitMs: number;
  /** 权限请求等管理者多久，过了找主人 */
  permWaitMs: number;
  /** 盯安静、负载、排队的间隔 */
  tickMs: number;
  /** 硬停之后等那一轮收尾多久 */
  stopWaitMs: number;
  /** 软时限前多久发「快到了」 */
  nearMs: number;
  /** 没默认做法的请求没人答，提醒几次后找主人 */
  nudges: number;
  /** 启动后多久开始放行重启前排着的（等接口、网关的端口都起好） */
  resumeMs: number;
}

const TIMING: Timing = {
  askWaitMs: 100_000,
  permWaitMs: 10 * 60_000,
  tickMs: 15_000,
  stopWaitMs: 15_000,
  nearMs: 5 * 60_000,
  nudges: 2,
  resumeMs: 3000,
};

export interface JobDeps {
  store: JobStore;
  sessions: SessionService;
  roles: RoleService;
  events: EventHub;
  projectPath(projectId: string): string | undefined;
  /** 活单的工作区放哪（数据目录下）；不给就在项目目录里干 */
  worktrees?: string;
  agents(): Promise<{ id: AgentId; installed: boolean }[]>;
  probe(agent: AgentId): Promise<unknown>;
  /** 起一个常驻服务（task__service）：在 agent 的进程之外，归活单所有 */
  spawn?(spec: {
    key: string;
    command: string;
    cwd: string;
    env: Record<string, string>;
  }): {
    pid?: number;
    stop(): void;
    onExit(cb: (detail: string) => void): void;
  };
  /** 权限档换成这家的模式取值（适配的 modeFor） */
  modeFor?(
    agent: AgentId,
    tier: "ask" | "edit" | "auto" | "full",
  ): string | undefined;
  /** 本机负载（测试换成固定值） */
  machine?(): { load1: number; cores: number; freePct: number };
  timing?: Partial<Timing>;
}

export interface Stopping {
  outcome: "timed_out" | "cancelled" | "interrupted" | "stalled";
  reason: string;
  processes: { pid: number; cmd: string; action: string }[];
  cleanup: { cmd: string; exit: number }[];
  done: Array<() => void>;
  /** 杀进程、跑收尾命令做完了（那一轮的收尾要等它，现场清单才全） */
  steps?: Promise<void>;
}

export class Engine {
  readonly d: JobDeps;
  readonly t: Timing;
  readonly store: JobStore;
  readonly sched: Scheduler;
  readonly health: Health;
  readonly timers = new Map<string, NodeJS.Timeout[]>();
  /** task__ask、权限请求挂着等答复的 */
  readonly waiters = new Map<string, (answer: string) => void>();
  private readonly eventWaiters = new Set<{
    manager: string;
    after: number;
    wake: () => void;
  }>();
  /** 这一轮跑过的命令和真实退出码（§10.1 observed.commands） */
  readonly cmds = new Map<
    string,
    Map<
      string,
      { cmd: string; exit?: number; at: number; done?: number; flagged?: true }
    >
  >();
  readonly stopping = new Map<string, Stopping>();
  /** 这一轮开始时主仓库的分支快照（§9.2 事后查） */
  readonly refs = new Map<string, Record<string, string>>();
  private readonly services = new Map<string, Map<string, { stop(): void }>>();
  readonly quiet = new Set<string>();
  /** 下一张卡直接开给主人的对话（管理者没答、或放行超出它的上限） */
  readonly toOwner = new Set<string>();
  /** 这一轮里管理者说过同类都放行的权限请求种类（jobs__answer scope=turn），开新一轮清掉 */
  readonly allowTurn = new Map<string, Set<string>>();
  /** 每路活单的 agent 进程起的时候环境里带的编号（service.envOf 记）：编号只在那一刻读 */
  readonly procEnv = new Map<string, string>();

  /** 这一张卡该不该直接开给主人（用一次就清） */
  ownerNext(session: string): boolean {
    return this.toOwner.delete(session);
  }
  private readonly patrol: Patrol;
  private tick: NodeJS.Timeout | undefined;
  private first: NodeJS.Timeout | undefined;
  /**
   * app 开始退出了（stop 置）。之后每个对话被关掉、那一轮以 cancelled 结束：那不是谁取消的，不收尾、不开新的一轮，
   * 存盘留在「在跑」，下次启动统一按「重启打断」收（收尾写的东西赶不上落盘，同一件事重启后时而是被停下、时而是被打断）
   */
  halted = false;
  /** 硬停后那一轮迟迟不收尾时替它收（service 填 turn.ts 的收尾） */
  lateEnd: ((session: string, stop: string) => void) | undefined;
  private changing = false;

  constructor(d: JobDeps) {
    this.d = d;
    this.patrol = new Patrol(this);
    this.t = { ...TIMING, ...d.timing };
    this.store = d.store;
    this.sched = new Scheduler({
      jobs: () => this.store.jobs,
      settings: () => this.store.settings,
      load: () => (d.machine ?? sys.machine)(),
    });
    this.health = new Health({
      agents: d.agents,
      probe: d.probe,
      onChange: (h, was) => {
        if (was === "unknown") return;
        for (const m of this.store.managers)
          this.emitRaw(
            m.id,
            "",
            "",
            h.state === "ok" ? "agent_recovered" : "agent_unavailable",
            h.state === "ok" ? "carry" : "wake",
            [
              h.state === "ok"
                ? `AGENT ${h.agent} available again`
                : `AGENT ${h.agent} unavailable (${h.reason})`,
              h.detail ? cut(h.detail, 160) : "",
            ],
          );
        if (h.state === "ok") this.pump();
      },
    });
  }

  // —— 事件 ——

  emit(
    job: Job,
    kind: JobEventKind,
    level: "wake" | "carry",
    parts: string[],
  ): void {
    this.emitRaw(job.manager, job.id, job.label, kind, level, parts);
  }

  emitRaw(
    manager: string,
    job: string,
    label: string,
    kind: JobEventKind,
    level: "wake" | "carry",
    parts: string[],
  ): void {
    const e = this.store.addEvent({
      manager,
      job,
      label,
      kind,
      level,
      line: line(label ? `[${label}]` : "[deskmate]", parts),
    });
    // 行首带上序号：监视里看得到连不连续
    this.d.events.publish("jobs.event", e);
    for (const w of this.eventWaiters)
      if (w.manager === manager && level === "wake") w.wake();
  }

  /** jobs__wait：等到有叫醒的事件或到点 */
  waitFor(manager: string, after: number, ms: number): Promise<void> {
    if (
      this.store.eventsAfter(
        after,
        (e) => e.manager === manager && e.level === "wake",
        1,
      ).events.length
    )
      return Promise.resolve();
    return new Promise((resolve) => {
      const w = {
        manager,
        after,
        wake: () => {
          clearTimeout(timer);
          this.eventWaiters.delete(w);
          resolve();
        },
      };
      const timer = setTimeout(w.wake, ms);
      this.eventWaiters.add(w);
    });
  }

  /** 存盘并推一次整张（同一拍里的并成一次） */
  touch(job?: Job): void {
    if (job) job.updatedAt = Date.now();
    this.store.saveJobs();
    if (this.changing) return;
    this.changing = true;
    queueMicrotask(() => {
      this.changing = false;
      this.d.events.publish("jobs.changed", null);
    });
  }

  // —— 派出、送话 ——

  /**
   * 送一句话给它（§4.4）：在干活就插话（codex 专门的方法；agy 并进当前轮），插不进就等这一轮结束；
   * 空着就开新一轮（要先过调度）。interrupt：取消这一轮，新话排在最前面。
   */
  async deliver(
    job: Job,
    text: string,
    mode: "steer" | "queue" | "interrupt" = "steer",
  ): Promise<string> {
    const s = currentSession(job);
    if (job.life === "queued") {
      push(this, job, text);
      return "queued until it can start";
    }
    // 还在起（开工作区、起进程）或在验收：会话这时不忙，但现在开一轮会再开一次工作区 / 会话，
    // 或者开出一轮验收结束后没人收的活。先排着：起好后的第一轮结束、验收收完时接着发
    if (job.life === "starting" || job.life === "verifying") {
      push(this, job, text);
      return job.life === "starting"
        ? "queued until it has started"
        : "queued until acceptance checks finish";
    }
    if (this.d.sessions.busy(s)) {
      if (mode === "interrupt") {
        push(this, job, text, true);
        this.settleAsks(job, "cancelled");
        await this.d.sessions.cancel(s);
        return "interrupted; continuing with your message";
      }
      if (mode === "steer") {
        this.d.sessions.note(s, { t: Date.now(), type: "notice", text });
        const got = await this.d.sessions.steer(s, text);
        if (got === "injected") return "injected into its current turn";
      }
      push(this, job, text);
      return "queued until its current turn ends";
    }
    // 空着、却还有排着没发出去的（重启前排下的答复和指示）：先排的先发，这一句接在后面
    const earlier = take(this, job);
    if (earlier === undefined) return this.begin(job, text);
    push(this, job, text);
    return this.begin(job, earlier);
  }

  /** 开新一轮：拿不齐名额就排队（不报错，§11） */
  async begin(job: Job, text: string): Promise<string> {
    if (job.life === "closed") return "closed";
    const blocked = this.health.blocked(job.agent);
    // app 在退出：这一轮不开（放行排着的、送来的话都走到这里），留在队里，下次启动自己接着开
    const g = this.halted
      ? {
          ok: false as const,
          waiting: ["Deskmate is shutting down; it starts after the restart"],
        }
      : blocked
        ? {
            ok: false as const,
            waiting: [`agent:${job.agent} unavailable (${blocked.reason})`],
          }
        : this.sched.grant(job);
    if (!g.ok) {
      // 空的是「只有任务书」：不用排，开第一轮时现拼
      if (text) push(this, job, text, true);
      const was = job.life;
      job.life = "queued";
      job.queuedFor = g.waiting;
      this.touch(job);
      if (was !== "queued")
        this.emit(job, "queued", "carry", [
          `QUEUED`,
          `waiting for ${g.waiting.join(", ")}`,
        ]);
      return `queued: waiting for ${g.waiting.join(", ")}`;
    }
    const wasQueued = job.life === "queued";
    delete job.queuedFor;
    job.leases = [...job.leases, ...g.leases];
    if (job.sessions.length === 0) {
      // 第一轮：放行了才开工作区、起 agent（排着的不占进程和磁盘）
      job.life = "starting";
      this.touch(job);
      const err = await this.open(job).catch((e: unknown) =>
        String(e instanceof Error ? e.message : e),
      );
      if (err) {
        job.leases = job.leases.filter((l) => !g.leases.includes(l));
        job.life = "idle";
        job.outcome = "failed";
        job.reason = err;
        this.touch(job);
        this.emit(job, "turn_ended", "wake", [
          "TURN_ENDED failed",
          cut(err, 200),
        ]);
        this.pump();
        return `failed: ${err}`;
      }
    }
    // 这一轮拿到的编号和进程环境里的不一样（按轮拿的编号换了号）：先让 agent 进程重起再发话。
    // 不然话里说的是新号，进程环境变量里还是旧号，那个号可能正被别的活单用着
    const had = this.procEnv.get(job.id);
    if (had !== undefined && had !== JSON.stringify(leaseEnv(job)))
      this.d.sessions.restart(currentSession(job));
    const leasesNote = g.leases.length
      ? `\n\n${leaseLines(g.leases).join("\n")}`
      : "";
    // 这张活单还没成功开过一轮（排着时被取消、开工作区失败、重启时还在排）：任务书放在最前。
    // 以前任务书只随派活那一次调用发：第一轮没开成，之后管理者再发话，agent 收到的只有那一句指示
    const words =
      [job.turn === 0 ? this.firstText(job) : "", text]
        .filter(Boolean)
        .join("\n\n") + leasesNote;
    job.life = "running";
    job.turn += 1;
    job.turnStartedAt = Date.now();
    this.allowTurn.delete(job.id);
    job.lastActivityAt = Date.now();
    delete job.report;
    this.quiet.delete(job.id);
    this.cmds.set(job.id, new Map());
    this.arm(job);
    this.touch(job);
    const s = currentSession(job);
    const project = this.d.projectPath(job.projectId);
    if (project) void sys.refsOf(project).then((r) => this.refs.set(job.id, r));
    if (wasQueued)
      this.emit(job, "started", "carry", [`STARTED turn ${job.turn}`]);
    try {
      this.d.sessions.send(s, words, {});
    } catch (err) {
      // 正好又忙了（被下级的通知叫醒）：排到这一轮结束。别的错是这一轮根本没开成，不排
      if (!isBusy(err)) return failStart(this, job, err);
      push(this, job, words, true);
    }
    return job.turn === 1 ? "started" : "started a new turn";
  }

  /** 排着的放行（queue.ts） */
  pump(): void {
    pump(this);
  }

  /** 任务书：第一轮的最前面（begin 自己带；放行时拿到的资源接在后面） */
  private firstText(job: Job): string {
    return envelope(job, "task", briefOf(job, {}));
  }

  // —— 计时 ——

  private arm(job: Job, keep = false): void {
    this.disarm(job.id);
    const now = Date.now();
    // keep：接着这一轮的时限（最短工作时长把它送回去接着干时），不重新算
    if (!keep || !job.softAt || !job.hardAt) {
      job.softAt = now + job.limits.softS * 1000;
      job.hardAt = job.softAt + job.limits.graceS * 1000;
    }
    const softMs = Math.max(0, job.softAt - now);
    const grace = Math.max(0, job.hardAt - job.softAt);
    const list: NodeJS.Timeout[] = [];
    const near = softMs - Math.min(this.t.nearMs, softMs / 5);
    if (near > 0)
      list.push(
        setTimeout(() => {
          if (!isLive(job.life)) return;
          this.emit(job, "deadline_near", "wake", [
            `DEADLINE soon`,
            `soft limit in ${softMs - near < 120_000 ? `${Math.round((softMs - near) / 1000)}s` : `${minutes(softMs - near)} min`}, worked ${minutes(Date.now() - (job.turnStartedAt ?? now))} min`,
            "extend with jobs__send limits",
          ]);
        }, near),
      );
    list.push(setTimeout(() => void soft(this, job), softMs));
    list.push(
      setTimeout(
        () => void this.hardStop(job, "timed_out", "hard time limit"),
        softMs + grace,
      ),
    );
    for (const x of list) x.unref?.();
    this.timers.set(job.id, list);
  }

  disarm(id: string): void {
    for (const x of this.timers.get(id) ?? []) clearTimeout(x);
    this.timers.delete(id);
  }

  /** 改时限（jobs__send 带 limits）：从现在起重新算；keep 是接着原来的 */
  rearm(job: Job, keep = false): void {
    if (isLive(job.life)) this.arm(job, keep);
  }

  // —— 请求 ——

  /** 挂一个请求并等管理者答；到点回 undefined */
  waitAnswer(job: Job, ask: Ask, ms: number): Promise<string | undefined> {
    return new Promise((resolve) => {
      const key = `${job.id}:${ask.id}`;
      const timer = setTimeout(() => {
        this.waiters.delete(key);
        resolve(undefined);
      }, ms);
      this.waiters.set(key, (a) => {
        clearTimeout(timer);
        this.waiters.delete(key);
        resolve(a);
      });
    });
  }

  /** 答一条请求（管理者、主人，或默认做法生效） */
  answer(job: Job, ask: Ask, text: string, by: "manager" | "owner"): void {
    ask.answer = text.slice(0, 2000);
    ask.answeredAt = Date.now();
    ask.by = by;
    if (
      job.life === "needs_input" &&
      !job.asks.some((a) => !a.answer && a.kind === "permission")
    )
      job.life = "running";
    this.touch(job);
    const w = this.waiters.get(`${job.id}:${ask.id}`);
    if (w) w(text);
  }

  hasWaiter(job: Job, askId: string): boolean {
    return this.waiters.has(`${job.id}:${askId}`);
  }

  settleAsks(job: Job, _state: "cancelled"): void {
    for (const [key, w] of this.waiters)
      if (key.startsWith(`${job.id}:`)) w("");
  }

  /** 回到空着之后：排着的话接着发（queue.ts） */
  resume(job: Job): void {
    resume(this, job);
  }

  newAsk(job: Job, a: Omit<Ask, "id" | "at">): Ask {
    // 编号用只增的计数，不用数组长度：请求只留最近 100 条，过了 100 条长度就不变了，新请求全叫 r101，答复会落到别的请求上
    job.askSeq = Math.max(job.askSeq ?? 0, job.asks.length) + 1;
    const ask: Ask = { ...a, id: `r${job.askSeq}`, at: Date.now() };
    job.asks = [...job.asks, ask].slice(-100);
    if (isLive(job.life) && job.life !== "wrapping") job.life = "needs_input";
    this.touch(job);
    this.emit(
      job,
      ask.kind === "permission" ? "permission" : "ask",
      "wake",
      askLine(ask),
    );
    return ask;
  }

  // —— 开工作区、停（open.ts、stop.ts）——

  open(job: Job): Promise<string | undefined> {
    return openJob(this, job);
  }

  graceful(job: Job): Promise<"wrapping" | "verifying" | "none"> {
    return graceful(this, job);
  }

  hardStop(
    job: Job,
    outcome: Stopping["outcome"],
    reason: string,
  ): Promise<void> {
    return hardStop(this, job, outcome, reason);
  }

  // —— 活动、权限请求（activity.ts）——

  route(
    sessionId: string,
    ask: AskContent,
    signal: AbortSignal,
  ): Promise<Settled> {
    return route(this, sessionId, ask, signal);
  }

  onTool(sessionId: string, patch: ToolPatch): void {
    onTool(this, sessionId, patch);
  }

  violate(job: Job, what: string, stop: boolean): Promise<void> {
    return violate(this, job, what, stop);
  }

  view(job: Job): JobView {
    return jobView(job);
  }

  leaseEnv(job: Job): Record<string, string> {
    return leaseEnv(job);
  }

  // —— 定时巡一遍 ——

  start(): void {
    this.patrol.recover();
    this.tick = setInterval(() => void this.patrol.round(), this.t.tickMs);
    this.tick.unref?.();
    // 重启前排着的接着排：等整个 app 起好再放行第一趟，不等到第一次巡查
    this.first = setTimeout(() => this.pump(), this.t.resumeMs);
    this.first.unref?.();
  }

  stop(): void {
    this.halted = true;
    clearInterval(this.tick);
    clearTimeout(this.first);
    for (const id of this.timers.keys()) this.disarm(id);
    this.health.stop();
    for (const list of this.services.values())
      for (const s of list.values()) s.stop();
  }

  // —— 常驻服务（§8.6）——

  serviceOf(job: Job, name: string, handle: { stop(): void }): void {
    const m = this.services.get(job.id) ?? new Map();
    m.get(name)?.stop();
    m.set(name, handle);
    this.services.set(job.id, m);
  }

  stopServices(job: Job): void {
    for (const s of this.services.get(job.id)?.values() ?? []) s.stop();
    this.services.delete(job.id);
    for (const s of job.services) s.state = "exited";
  }

  newId(): string {
    return `j_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  }
}
