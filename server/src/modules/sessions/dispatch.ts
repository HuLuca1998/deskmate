import { AGENTS } from "../../chat/agents/index.ts";
import { capChosen } from "../../chat/dispatch/access.ts";
import { jobOf, planOf } from "../../chat/dispatch/answer.ts";
import {
  lastReply,
  nativeAgentNotice,
  rules,
  taskEnvelope,
} from "../../chat/dispatch/text.ts";
import {
  isKernelTool,
  type KernelTool,
  kernelTools,
  SEND_MODES,
  type SendMode,
  T,
} from "../../chat/dispatch/tools.ts";
import {
  activeIn,
  childrenOf,
  depthOf,
  rootOf,
} from "../../chat/dispatch/tree.ts";
import type { StoredSession } from "../../chat/store.ts";
import type { AskContent } from "../../contract/chat/events.ts";
import { isRec } from "../../contract/chat/shape.ts";
import type { AgentId, JobState } from "../../contract/chat/views.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { Settled } from "../owner/service.ts";
import type { RoleService } from "../roles/service.ts";
import { archiveTree } from "./dispatch-archive.ts";
import { Asks } from "./dispatch-asks.ts";
import { Consults } from "./dispatch-consult.ts";
import { Courier } from "./dispatch-courier.ts";
import { type Reply, roleTool } from "./dispatch-roles.ts";
import {
  closeSpace,
  openSpace,
  type Spaces,
  spaceBrief,
  spaceOf,
} from "./dispatch-space.ts";
import { Watch } from "./dispatch-watch.ts";
import type { SessionService } from "./service.ts";

/**
 * 派子 agent（adr-026）：一个 agent 经网关的工具启动另一个 agent 的对话当下级，可以多层。
 * - 下级就是一个带「上级」的普通对话；
 * - 下级交活、要权限、要回答，都变成一条给上级的通知：上级在等就立刻返回，空闲就发一轮话叫醒，正忙就等它这一轮结束；
 * - 下级的权限请求和提问不找主人，由上级用工具答；
 * - 通知先落盘（Outbox），投出去才删。
 * 会话服务不认识这里：这里装好后把自己填进它的 hooks。
 */

export interface DispatchDeps {
  sessions: SessionService;
  /** 角色和调用记录：派活必须带角色代码，每次调用记一行（§3.9） */
  roles: RoleService;
  file: JsonFile;
  /** 留给某家 agent 写文件的目录（拦自带子 agent 的钩子之类）；不给就少一道硬拦 */
  agentDir?(agent: AgentId): string | undefined;
  /** 通知攒多久再叫醒上级：前后脚到的并成一轮 */
  wakeMs?: number;
  /** 最多几层（主对话是第 0 层）；到顶的那一层拿不到派遣工具 */
  maxDepth?: number;
  /** 一棵树里同时在干活的下级最多几个 */
  maxActive?: number;
  /** 归档时等上级补评分最多等多久 */
  rateMs?: number;
  /** 目标的验收角色最多看多久 */
  reviewMs?: number;
  /** 给下级单独开工作区、归档时收（§3.3、§3.10）；不给就都在项目目录里干 */
  spaces?: Spaces;
  /** 一轮里同一个调用连着失败几次、连着一模一样做几次算空转 */
  spin?: { failing: number; polling: number };
  /** 上级看到下级的请求不答，提醒几次之后升一级 */
  nudges?: number;
  /** 上级的放行超出它自己的权限档时，等主人确认最多等多久 */
  confirmMs?: number;
  /**
   * 主对话一轮结束、没有要发给它的话、名下没有在干的下级：目标那一层接着看要不要续跑（§3.14）。
   * stop 是这一轮怎么结束的
   */
  idle?(id: string, stop: string): void;
  /** 没有上级的对话因为空转被停下了（§3.15）：外部管理者派的活单要把它报给管理者（adr-036） */
  spun?(id: string, why: string): void;
}

const WAKE_MS = 1500;
/** 同一对会话之间一模一样的话连着第几次算来回空转 */
const ECHOES = 3;
const REVIEW_MS = 15 * 60_000;
const MAX_DEPTH = 3;
const MAX_ACTIVE = 8;
const RATE_MS = 120_000;

const text = (v: unknown) => (typeof v === "string" ? v : undefined);

export class DispatchService {
  private readonly d: DispatchDeps;
  /** 通知和排着的话怎么送到（dispatch-courier.ts） */
  private readonly mail: Courier;
  /** 下级挂着等上级答的请求（dispatch-asks.ts） */
  private readonly asks: Asks;
  /** Deskmate 自己请来看事的（目标的验收角色） */
  private readonly consults: Consults;
  /** 一轮里的空转、来回传同样的话（dispatch-watch.ts） */
  private readonly watch: Watch;
  /** 被上级暂停的：这一轮被取消不算交活，等上级再发话 */
  private readonly paused = new Set<string>();
  /** 这一轮已经因为用了自带子 agent 被停过：同一轮里再认出来不重复停 */
  private readonly guarded = new Set<string>();
  /** 发了一轮话、在等这一轮结束的（归档前的补评分） */
  private readonly asked = new Map<string, () => void>();

  constructor(deps: DispatchDeps) {
    this.d = deps;
    this.mail = new Courier({
      sessions: deps.sessions,
      file: deps.file,
      wakeMs: deps.wakeMs ?? WAKE_MS,
    });
    this.consults = new Consults(deps.sessions);
    this.watch = new Watch(deps.sessions, deps.spin);
    this.asks = new Asks({
      sessions: deps.sessions,
      mail: this.mail,
      confirmMs: deps.confirmMs,
      nudges: deps.nudges,
    });
    deps.sessions.hooks = {
      turnEnd: (id, stop) => this.onTurnEnd(id, stop),
      route: (id, ask, signal) => this.route(id, ask, signal),
      settle: (id, state) => this.asks.settle(id, state),
      nativeAgent: (id) => this.onNativeAgent(id),
      tool: (id, patch) => this.watch.tool(id, patch),
      archived: (id) => closeSpace(this.d.spaces, this.d.sessions, id),
      archiving: (id) =>
        archiveTree(id, {
          sessions: this.d.sessions,
          roles: this.d.roles,
          stop: (child) => this.stopTree(child),
          ask: (who, words) => this.askOnce(who, words),
          waitMs: this.d.rateMs ?? RATE_MS,
        }),
    };
    this.recover();
  }

  /** 给会话服务的：每次给一个对话开进程时要追加的系统提示词和留给这家 agent 的目录 */
  bridge(s: StoredSession): { systemPrompt: string; agentDir?: string } {
    const systemPrompt = rules({
      mark: markOf(s),
      canDelegate: this.canDelegate(s.id),
      ...(s.parent ? { helper: this.helperOf(s) } : {}),
    });
    const agentDir = this.d.agentDir?.(s.agent);
    return agentDir ? { systemPrompt, agentDir } : { systemPrompt };
  }

  /** 子对话的角色写进系统提示词：名字加角色介绍（角色后来被删了就只剩代码） */
  private helperOf(s: StoredSession): { role?: string } {
    if (!s.role) return {};
    const role = this.d.roles.get(s.role);
    return { role: role ? `${role.name}. ${role.intro}`.trim() : s.role };
  }

  /** 目标的第三道：在主对话名下请一个验收角色（尽量用另一家），回它最后说的话（§3.14） */
  review(session: string, prompt: string): Promise<string | undefined> {
    return this.consults.ask(session, prompt, {
      waitMs: this.d.reviewMs ?? REVIEW_MS,
      other: true,
    });
  }

  /** 给网关的：这个对话拿得到的派活工具 */
  tools(session: string): KernelTool[] {
    return this.consults.has(session)
      ? []
      : kernelTools(this.canDelegate(session));
  }

  /** 给网关的：调一个派活工具；不是派活的工具回 undefined */
  call(
    session: string,
    name: string,
    args: unknown,
  ): Promise<{ text: string; isError: boolean }> | undefined {
    if (!isKernelTool(name)) return undefined;
    const a = isRec(args) ? args : {};
    return this.run(session, name, a)
      .catch(
        (err): Reply => ({
          error: err instanceof Error ? err.message : String(err),
        }),
      )
      .then((r) =>
        "ok" in r
          ? { text: JSON.stringify(r.ok), isError: false }
          : { text: r.error, isError: true },
      );
  }

  private async run(
    me: string,
    name: string,
    a: Record<string, unknown>,
  ): Promise<Reply> {
    const role = roleTool(this.d.roles, me, name, a);
    if (role) return role;
    switch (name) {
      case T.list:
        return {
          ok: {
            agents: (await this.d.sessions.listAgents())
              .filter((x) => x.installed)
              .map((x) => ({ agent: x.id, name: x.name })),
          },
        };
      case T.start:
        return this.start(me, a);
      case T.wait:
        return { ok: await this.mail.wait(me, a.timeout_s) };
      case T.peek: {
        const c = this.childOf(me, a.id);
        if (!c) return { error: "No such helper of yours." };
        return { ok: this.look(c) };
      }
      case T.send:
        return this.sendTo(me, a);
      case T.answer:
        return this.asks.answer(me, a);
      case T.stop: {
        const c = this.childOf(me, a.id);
        if (!c) return { error: "No such helper of yours." };
        this.stopTree(c.id);
        return { ok: { stopped: c.id } };
      }
      case T.pause: {
        const c = this.childOf(me, a.id);
        if (!c) return { error: "No such helper of yours." };
        return { ok: { paused: this.pauseTree(c.id) } };
      }
      case T.plan: {
        const entries = planOf(a.steps);
        if (!entries)
          return { error: "steps must be a list of {text, status}." };
        this.d.sessions.note(me, { t: Date.now(), type: "plan", entries });
        return { ok: { recorded: entries.length } };
      }
    }
    return { error: `Unknown tool ${name}.` };
  }

  // —— 工具 ——

  private async start(me: string, a: Record<string, unknown>): Promise<Reply> {
    const lead = this.d.sessions.raw(me);
    if (!lead) return { error: "Your session is gone." };
    const task = text(a.task)?.trim();
    const role = this.d.roles.get(text(a.role) ?? "");
    if (!role) {
      const codes = this.d.roles.view().roles.map((r) => r.code);
      return {
        error: `role must be the code of an existing role (${codes.join(", ") || "none yet"}). See agents__roles, or create one for this task with agents__role_new.`,
      };
    }
    if (!task) return { error: "task is required." };
    if (!this.canDelegate(me))
      return { error: "You are at the deepest level and cannot delegate." };
    const root = rootOf(this.d.sessions, me);
    if (activeIn(this.d.sessions, root) >= (this.d.maxActive ?? MAX_ACTIVE))
      return {
        error:
          "Too many helpers are working in this task tree. Wait for some to finish before starting more.",
      };
    const step = text(a.step)?.trim().slice(0, 300);
    const space =
      a.workspace === "own"
        ? await openSpace(this.d.spaces, this.d.sessions, me, role.code)
        : undefined;
    if (a.workspace === "own" && !space)
      return {
        error:
          "Could not create a separate workspace (is the project a git repository with at least one commit?). Start the helper without workspace, or fix that first.",
      };
    // 角色里写的权限模式不能比上级现在的档高（角色是 agent 自己能建的）
    const chosen = capChosen(
      role.chosen,
      this.d.sessions.access(me),
      AGENTS[role.agent].access,
      AGENTS[role.agent].modeFor,
    );
    const meta = await this.d.sessions.create(lead.projectId, role.agent, {
      parent: me,
      role: role.code,
      chosen,
      ...(step ? { step } : {}),
      // 「共用」是和上级共用：上级在自己的工作区里干活时，下级也要在那里（adr-031 §5「子 agent 跟着走」），
      // 不然它落在项目的主检出，上下级互相看不到对方的改动。不带分支：这个目录不是它的，归档时不收
      ...(space ?? sharedWith(this.d.sessions, me)),
    });
    const child = this.d.sessions.raw(meta.id);
    if (!child) return { error: "Could not start the helper." };
    this.d.roles.began({
      id: child.id,
      role: role.code,
      agent: role.agent,
      chosen,
      parent: me,
    });
    // 标题用任务书的开头：不然会取到第一句话，那是 Deskmate 的信封
    await this.d.sessions.update(child.id, {
      title: task.replace(/\s+/g, " ").slice(0, 80),
    });
    const brief = space ? task + spaceBrief(space.branch) : task;
    this.d.sessions.send(child.id, taskEnvelope(markOf(child), me, brief), {
      from: me,
    });
    return {
      ok: {
        id: child.id,
        state: "working",
        ...spaceOf(child),
        note: "It works in the background. You will be notified when it finishes or needs a decision; do not poll and do not redo its work.",
      },
    };
  }

  private look(c: StoredSession): Record<string, unknown> {
    const detail = this.d.sessions.get(c.id);
    return {
      id: c.id,
      agent: c.agent,
      role: c.role,
      job: c.job,
      status: detail.meta.status,
      latest: lastReply(detail.events).slice(-2000),
      plan: detail.events.findLast((e) => e.type === "plan")?.entries,
      usage: c.usage,
      helpers: this.children(c.id).map((x) => ({ id: x.id, job: x.job })),
    };
  }

  private async sendTo(me: string, a: Record<string, unknown>): Promise<Reply> {
    const c = this.childOf(me, a.id);
    const message = text(a.message)?.trim();
    if (!c) return { error: "No such helper of yours." };
    if (!message) return { error: "message is required." };
    // 一模一样的话连着发给同一个下级：不再送（§3.15）
    if (this.watch.echoes.add(me, c.id, message) >= ECHOES)
      return {
        error:
          "You already sent this exact message to this helper several times in a row. It was not delivered again: change the instruction, use another helper, or stop it.",
      };
    const mode: SendMode = SEND_MODES.find((m) => m === a.mode) ?? "queue";
    const wrapped = taskEnvelope(markOf(c), me, message);
    if (c.job !== "working") this.d.sessions.mark(c.id, { job: "working" });
    this.paused.delete(c.id);
    if (!this.d.sessions.busy(c.id)) {
      this.d.sessions.send(c.id, wrapped, { from: me });
      return { ok: { delivery: "started now" } };
    }
    if (mode === "steer") {
      const got = await this.d.sessions.steer(c.id, wrapped);
      if (got === "injected")
        return { ok: { delivery: "injected into its current turn" } };
    }
    if (mode === "interrupt") {
      // 打断：挂着的请求撤掉，新方向排在最前面（有话排着，这一轮的收尾就不算交活）
      this.asks.settle(c.id, "cancelled");
      this.mail.queue(c.id, { text: wrapped, from: me }, true);
      await this.d.sessions.cancel(c.id);
      return { ok: { delivery: "interrupted; continuing with your message" } };
    }
    this.mail.queue(c.id, { text: wrapped, from: me });
    return {
      ok: {
        delivery:
          mode === "steer"
            ? "this agent cannot be steered; queued until its current turn ends"
            : "queued until its current turn ends",
      },
    };
  }

  // —— 会话那一层来的 ——

  private onTurnEnd(id: string, stop: string): void {
    const s = this.d.sessions.raw(id);
    if (!s || this.consults.ended(id, stop)) return;
    this.guarded.delete(id);
    // 这一轮是因为空转被停下的（§3.15）：下级的直接报给上级；主对话的那句话已经记在对话里，等主人
    const spun = this.watch.ended(id);
    if (spun) {
      if (s.parent && s.job === "working") this.finish(s, "failed", spun);
      else if (!s.parent) this.d.spun?.(id, spun);
      return;
    }
    // 归档前那一轮补评分结束了：交回去接着归档，不做别的
    const asked = this.asked.get(id);
    if (asked) {
      this.asked.delete(id);
      asked();
      return;
    }
    // 被上级暂停的：被取消的这一轮不算交活，排着的话也先不发，等上级再发话。
    // 之后它正常跑完一轮（上级发了话，或者被它下级的通知叫醒）就算恢复了
    if (this.paused.has(id)) {
      if (stop === "cancelled") return;
      this.paused.delete(id);
    }
    // 等着发给它的话（上级排队的、打断后的新方向）：有就接着发，这一轮的结束不算交活
    const next = this.mail.next(id);
    if (next) {
      try {
        this.d.sessions.send(id, next.text, {
          ...(next.from === undefined ? {} : { from: next.from }),
        });
      } catch {
        // 没发出去（正好又忙了）：放回去，它下一轮结束再发
        this.mail.queue(id, next, true);
      }
      return;
    }
    // 它自己的下级来的通知还没投：叫醒它
    if (this.mail.has(id)) {
      this.mail.wake(id);
      return;
    }
    // 该它答的请求还挂着：提醒它（§3.15），这一轮的结束不算交活
    if (this.asks.overdue(id)) return;
    // 名下还有下级没交活：这一轮结束不算交活（主对话也不算空下来），等下级的通知把它叫醒
    if (this.children(id).some((c) => c.job === "working")) return;
    if (!s.parent) {
      this.d.idle?.(id, stop);
      return;
    }
    if (s.job !== "working") return;
    this.finish(s, jobOf(stop));
  }

  /** 一路活交了：记结果、告诉上级。why 是 Deskmate 替它说的话（被停下的原因），放在它自己的话前面 */
  private finish(s: StoredSession, job: JobState, why?: string): void {
    if (!s.parent) return;
    this.d.sessions.mark(s.id, { job });
    this.d.roles.ended(s.id, job, s.usage?.used);
    const said = lastReply(this.d.sessions.get(s.id).events);
    const report = why ? `${why}\n\n${said}`.trim() : said;
    // 和上次交的一模一样、连着好几次了：告诉上级照原样再派没有用（§3.15）
    const times = this.watch.echoes.add(s.id, s.parent, report);
    this.mail.post({
      to: s.parent,
      from: s.id,
      kind: "finished",
      body: {
        result: job,
        ...(s.role ? { role: s.role } : {}),
        report,
        ...spaceOf(s),
        ...(times >= ECHOES
          ? {
              repeated: `Identical to its previous ${times - 1} report(s). Sending the same instruction again will not help: change the approach, use another helper, or stop.`,
            }
          : {}),
      },
    });
  }

  /** 下级的权限请求、提问：正在替上级干活时交给上级，回那个答复；干完活后主人直接插话或没有上级照旧找主人 */
  private route(
    id: string,
    ask: AskContent,
    signal: AbortSignal,
  ): Promise<Settled> | undefined {
    const s = this.d.sessions.raw(id);
    if (!s?.parent || s.job !== "working" || !this.d.sessions.raw(s.parent))
      return undefined;
    // 验收角色不是上级派的：它要权限直接找主人（卡片开在它自己的对话里）
    if (this.consults.has(id)) return undefined;
    return this.asks.route(id, ask, signal);
  }

  /** 发一轮话并等它结束（或到点）；正忙、发不出去就不等 */
  private askOnce(id: string, words: string): Promise<void> {
    if (this.d.sessions.busy(id)) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.asked.delete(id);
        resolve();
      }, this.d.rateMs ?? RATE_MS);
      timer.unref?.();
      this.asked.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        this.d.sessions.send(id, words, {});
      } catch {
        this.asked.delete(id);
        clearTimeout(timer);
        resolve();
      }
    });
  }

  /** 硬开关漏了：停下这一轮，让它改走我们的工具 */
  private onNativeAgent(id: string): void {
    const s = this.d.sessions.raw(id);
    if (!s || this.guarded.has(id)) return;
    this.guarded.add(id);
    this.mail.queue(id, { text: nativeAgentNotice(markOf(s)) }, true);
    void this.d.sessions.cancel(id);
  }

  // —— 树 ——

  private children(id: string): StoredSession[] {
    return childrenOf(this.d.sessions, id);
  }

  private childOf(me: string, id: unknown): StoredSession | undefined {
    const c = typeof id === "string" ? this.d.sessions.raw(id) : undefined;
    // 验收角色不是它派的：看不了、发不了话、停不了
    return c?.parent === me && !this.consults.has(c.id) ? c : undefined;
  }

  private canDelegate(id: string): boolean {
    return depthOf(this.d.sessions, id) < (this.d.maxDepth ?? MAX_DEPTH);
  }

  /** 暂停一个下级和它名下的全部：正在跑的那一轮取消，活还算在做，上下文留着。回暂停了哪几个 */
  private pauseTree(id: string): string[] {
    const out = this.children(id).flatMap((c) => this.pauseTree(c.id));
    if (this.d.sessions.raw(id)?.job !== "working") return out;
    this.paused.add(id);
    this.asks.settle(id, "cancelled");
    void this.d.sessions.cancel(id);
    return [...out, id];
  }

  /** 停掉一个下级和它名下的全部：先标成被停（它们的收尾不再往上报），再取消 */
  private stopTree(id: string): void {
    for (const c of this.children(id)) this.stopTree(c.id);
    const s = this.d.sessions.raw(id);
    if (!s) return;
    if (s.job === "working") {
      this.d.sessions.mark(id, { job: "stopped" });
      this.d.roles.ended(id, "stopped", s.usage?.used);
    }
    this.paused.delete(id);
    this.asks.settle(id, "cancelled");
    this.mail.forget(id);
    this.watch.forget(id);
    void this.d.sessions.cancel(id);
  }

  /**
   * app 重启后：进程都没了。还标着在干活的下级，它那一轮已经断了：记成出错并告诉上级；
   * 等上级答的请求答不回去了，丢掉。没投出去的「交活」通知留着，等上级下次结束一轮时投
   */
  private recover(): void {
    this.mail.outbox.drop((n) => n.kind !== "finished");
    for (const s of this.d.sessions.all()) {
      if (!s.parent || s.job !== "working") continue;
      this.d.sessions.mark(s.id, { job: "failed" });
      this.d.roles.ended(s.id, "failed", s.usage?.used);
      if (this.d.sessions.raw(s.parent))
        this.mail.outbox.add({
          to: s.parent,
          from: s.id,
          kind: "finished",
          body: {
            result: "failed",
            report: "Interrupted: Deskmate was restarted while it was working.",
          },
        });
    }
  }
}

const markOf = (s: StoredSession) => s.mark ?? s.id.slice(0, 8);

/** 上级有自己的工作区（还在）：回那个目录，下级共用它；上级就在项目目录里：什么都不带 */
function sharedWith(
  sessions: SessionService,
  lead: string,
): { cwd: string } | Record<string, never> {
  return sessions.raw(lead)?.cwd ? { cwd: sessions.cwdOf(lead) } : {};
}
