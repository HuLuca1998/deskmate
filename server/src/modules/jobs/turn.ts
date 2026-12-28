import { lastReply } from "../../chat/dispatch/text.ts";
import type { JobState } from "../../contract/chat/views.ts";
import type { JobOutcome } from "../../contract/jobs.ts";
import { accept } from "./checks.ts";
import type { Engine } from "./engine.ts";
import { currentSession, isLive, type Job } from "./model.ts";
import { clear, push, take } from "./queue.ts";
import { dropWinding, isWinding, takeWinding } from "./stop.ts";
import * as sys from "./sys.ts";
import {
  cut,
  envelope,
  minutes,
  reportLine,
  reworkText,
  tooEarlyText,
} from "./text.ts";

/**
 * 一轮结束后的收尾（adr-036 §8、§10）：看工作区、跑验收、定这一轮怎么收的、出现场清单、放租约、
 * 给管理者一条事件（一轮只一条：有报告的是 REPORT，没有的是 TURN_ENDED）。
 * 派遣那一层确认这个对话安静了（没有排着的话、名下没有在干的下级）才叫到这里。
 */

const WORK_NUDGES = 2;

const stateOf = (o: JobOutcome): JobState =>
  o === "done" || o === "unverified"
    ? "done"
    : o === "timed_out" || o === "cancelled"
      ? "stopped"
      : o === "rejected" || o === "blocked" || o === "no_report"
        ? "exhausted"
        : "failed";

export class Turns {
  private readonly e: Engine;
  /** 正在收尾的（验收要跑一会儿）：同一轮不收两次 */
  private readonly busy = new Set<string>();

  constructor(e: Engine) {
    this.e = e;
    e.lateEnd = (s, stop) => void this.end(s, stop);
  }

  /** 空转被停下的主对话（派遣那一层报的）：这一路记成 stalled */
  spun(session: string, why: string): void {
    const job = this.e.store.bySession(session);
    if (!job || !isLive(job.life)) return;
    if (!this.e.stopping.has(job.id))
      this.e.stopping.set(job.id, {
        outcome: "stalled",
        reason: why.slice(0, 500),
        processes: [],
        cleanup: [],
        done: [],
      });
    void this.end(session, "cancelled");
  }

  /**
   * 这一路的对话被主人归档或删掉了。会话那一层这时不再往下报这一轮的结束（对话没了、归档了就到此为止），
   * 所以活单要自己当场收尾：以前一直停在「在跑」占着名额，到软时限往不存在的对话发话；
   * 归档的那种到时限会让对话自己取消归档再跑一轮
   */
  gone(session: string, how: "archived" | "deleted"): void {
    const e = this.e;
    const job = e.store.bySession(session);
    if (!job || currentSession(job) !== session || !isLive(job.life)) return;
    if (!e.stopping.has(job.id))
      e.stopping.set(job.id, {
        outcome: "cancelled",
        reason:
          how === "archived"
            ? "the owner archived its conversation in Deskmate"
            : "the owner deleted its conversation in Deskmate; close this job and start a new one",
        processes: [],
        cleanup: [],
        done: [],
      });
    e.settleAsks(job, "cancelled");
    void this.end(session, "cancelled").catch(() => undefined);
  }

  async end(session: string, stop: string): Promise<void> {
    const e = this.e;
    // app 在退出：对话是被关掉的，这一轮不在这里收（engine.halted）
    if (e.halted) return;
    const job = e.store.bySession(session);
    if (!job || currentSession(job) !== session || job.life === "closed")
      return;
    const st = e.stopping.get(job.id);
    // 等着发给它的话（插不进去排着的）：接着发，这一轮的结束不算交活
    if (!st) {
      const next = take(e, job);
      if (next !== undefined) {
        try {
          e.d.sessions.send(session, next, {});
        } catch {
          push(e, job, next, true);
        }
        return;
      }
    }
    if (!isLive(job.life)) {
      this.untracked(job, session);
      return;
    }
    if (this.busy.has(job.id)) return;
    this.busy.add(job.id);
    try {
      await this.finish(job, session, stop);
    } catch (err) {
      this.bail(job, session, err);
    } finally {
      this.busy.delete(job.id);
    }
  }

  /**
   * 收尾的哪一步抛了（主人删了这一路的对话、移除了项目，读不到会话是最常见的）：不能就这么停在「在跑」——
   * 计时器已经撤了，名额、锁、编号都还占着，等着硬停返回的调用也永远等不到，只有重启才恢复。
   * 走一条最小的收尾：记成失败并写明原因、放掉占着的东西、回到空着、叫醒等硬停的人、让排队的往下走。
   */
  private bail(job: Job, session: string, err: unknown): void {
    const e = this.e;
    const text = err instanceof Error ? err.message : String(err);
    try {
      this.release(job);
    } catch {
      /* 放不掉也要往下走 */
    }
    dropWinding(e, job);
    job.life = "idle";
    job.outcome = "failed";
    job.reason = cut(`Deskmate could not close this turn: ${text}`, 400);
    e.touch(job);
    e.emit(job, "turn_ended", "wake", [
      `TURN ENDED ${job.label}: failed`,
      job.reason,
      `session ${session}`,
    ]);
    const waiting = e.stopping.get(job.id);
    if (waiting) {
      e.stopping.delete(job.id);
      for (const done of waiting.done) done();
    }
    e.pump();
  }

  /** 不是管理者开的一轮（主人直接在对话里说了话）：告诉管理者 */
  private untracked(job: Job, session: string): void {
    // 对话已经被删了：没什么可告诉管理者的
    if (!this.e.d.sessions.raw(session)) return;
    const events = this.e.d.sessions.get(session).events;
    let start = -1;
    for (let i = events.length - 1; i >= 0; i--)
      if (events[i]?.type === "turnStart") {
        start = i;
        break;
      }
    const opener = start > 0 ? events[start - 1] : undefined;
    if (opener?.type === "user")
      this.e.emit(job, "owner_spoke", "wake", [
        "OWNER spoke to it directly",
        `"${cut(opener.text, 160)}"`,
        `it answered: ${cut(lastReply(events), 160)}`,
      ]);
  }

  private async finish(job: Job, session: string, stop: string): Promise<void> {
    const e = this.e;
    let st = e.stopping.get(job.id) ?? takeWinding(e, job);
    e.disarm(job.id);
    // 硬停的几步（杀进程、收尾命令）做完了再写现场
    if (st?.steps) await st.steps;
    const now = Date.now();
    const worked = now - (job.turnStartedAt ?? now);
    const report = job.report;
    const ws = job.workspace;
    const dir = ws?.dir ?? e.d.projectPath(job.projectId) ?? process.cwd();
    // 只在它自己的工作区里替它提交：共用主人的主检出时 git add -A 会把主人手头没提交的改动、没跟踪的文件一起提交掉
    if (ws?.own && job.perms.commit === "system")
      await sys.commitAll(
        dir,
        `${job.label}: ${cut(report?.summary.split(/[.\u3002\n]/)[0] || `turn ${job.turn}`, 64)}\n\n${report?.summary ?? ""}\n\nCommitted by Deskmate for job ${job.id}.`,
      );
    const obs = ws ? await sys.observe(dir, ws.base) : undefined;
    const commands = [...(e.cmds.get(job.id)?.values() ?? [])].map((c) => ({
      cmd: c.cmd,
      ...(c.exit !== undefined ? { exit: c.exit } : { exit: null }),
      ...(c.done ? { tookS: Math.round((c.done - c.at) / 1000) } : {}),
    }));
    const refs = report
      ? sys.checkRefs(
          dir,
          [
            report.summary,
            ...report.items.map((i) => `${i.evidence ?? ""}`),
            ...report.unfinished,
          ].join("\n"),
        )
      : [];
    await this.checkMain(job);
    // 对话可能刚被主人删了（gone）：没有记录可读，现场照出
    const raw = e.d.sessions.raw(session);
    const events = raw ? e.d.sessions.get(session).events : [];
    job.observed = {
      ...(obs ?? {}),
      commands: commands.slice(-80),
      refs,
      violations: job.violations,
      asks: job.asks.length,
      tells: job.tells,
      ...(raw?.usage ? { usage: raw.usage } : {}),
    };
    // —— 这一轮怎么收的 ——
    let outcome: JobOutcome;
    let reason: string | undefined;
    if (st) {
      outcome = st.outcome;
      reason = st.reason;
    } else if (stop === "cancelled") {
      outcome = "cancelled";
      reason =
        "the turn was cancelled (by the owner in the app, or by the agent)";
    } else if (stop === "max_tokens" || stop === "max_turn_requests") {
      outcome = "interrupted";
      reason =
        "its context or turn limit was reached; send again to continue in the same session";
    } else if (stop !== "end_turn") {
      const detail = events.findLast((x) => x.type === "error");
      const text =
        detail?.type === "error" ? `${detail.detail ?? detail.key}` : stop;
      const tripped = e.health.trip(job.agent, text);
      outcome = tripped ? "interrupted" : "failed";
      reason = tripped ? `${tripped}: ${cut(text, 300)}` : cut(text, 400);
    } else if (!report) {
      outcome = "no_report";
      // 最短工作时长没到、还没交报告：送回去接着干（不往上报）
      if (this.tooEarly(job, worked, now)) return;
    } else {
      if (this.tooEarly(job, worked, now, true)) return;
      outcome = "unverified";
      const blocked = job.asks.some(
        (a) => a.kind === "question" && a.noDefault && !a.answer,
      );
      if (blocked) outcome = "blocked";
      if (job.acceptance && !blocked) {
        job.life = "verifying";
        e.touch(job);
        const v = await accept({
          job,
          dir,
          repo: e.d.projectPath(job.projectId) ?? dir,
          ...(ws?.base ? { base: ws.base } : {}),
          report,
          uncommitted:
            (obs?.uncommitted.length ?? 0) + (obs?.untracked.length ?? 0),
          runners: e.store.settings.runners,
        });
        job.checks = v.checks.map((c) => ({ ...c }));
        // 验收在跑的时候来了硬停：照硬停来收，不再送回去返工（以前照样开出返工那一轮，等着硬停返回的调用要等到它自己跑完）
        const halted = e.stopping.get(job.id);
        if (halted) {
          if (halted.steps) await halted.steps;
          st = halted;
          outcome = halted.outcome;
          reason = halted.reason;
        } else if (v.failures.length === 0) outcome = "done";
        // 验收期间被温和取消的（isWinding）：不过也不返工，照实报不过
        else if (job.autoLeft > 0 && !isWinding(e, job)) {
          job.autoLeft -= 1;
          job.workedMs += worked;
          job.life = "idle";
          this.release(job);
          e.touch(job);
          await e.begin(
            job,
            envelope(job, "rework", reworkText(job, v.failures)),
          );
          return;
        } else {
          outcome = "rejected";
          reason = cut(v.failures.join(" | "), 600);
        }
      }
    }
    job.workedMs += worked;
    const abnormal =
      outcome === "timed_out" ||
      outcome === "cancelled" ||
      outcome === "interrupted" ||
      outcome === "stalled" ||
      outcome === "failed";
    if (abnormal)
      job.scene = {
        why: outcome,
        ...(reason ? { reason } : {}),
        at: now,
        ...(ws
          ? {
              workspace: {
                path: ws.dir,
                branch: ws.branch,
                base: ws.base,
                ...(obs ?? {}),
              },
            }
          : {}),
        wasDoing: commands.filter((c) => c.exit === null).slice(-3),
        lastMessage: cut(lastReply(events), 600),
        transcript: `session ${session}`,
        processes: st?.processes ?? [],
        leases: job.leases.filter((l) => l.when === "turn"),
        cleanup: st?.cleanup ?? [],
        report: { given: report !== undefined },
        unanswered: job.asks
          .filter((a) => !a.answer)
          .map((a) => ({ request_id: a.id, question: a.question })),
      };
    else delete job.scene;
    this.release(job);
    job.life = "idle";
    job.outcome = outcome;
    if (reason) job.reason = reason;
    else delete job.reason;
    e.d.roles.ended(session, stateOf(outcome), raw?.usage?.used);
    e.touch(job);
    e.emit(
      job,
      report && !abnormal ? "report" : "turn_ended",
      "wake",
      this.lineOf(
        job,
        outcome,
        reason,
        obs,
        commands.length,
        st?.processes.length ?? 0,
        worked,
      ),
    );
    dropWinding(e, job);
    // 取现在的那条：验收在跑的时候才来的硬停，开头取的 st 里没有它，不叫醒它那次调用就永远不返回
    const waiting = e.stopping.get(job.id) ?? st;
    if (waiting) {
      e.stopping.delete(job.id);
      for (const done of waiting.done) done();
    }
    e.pump();
    // 被管理者取消的：排着的话不再发（取消的那句指示插不进去时也是排着的，发出去等于又开一轮）
    if (st?.outcome === "cancelled") clear(e, job);
    e.resume(job);
  }

  /** 最短工作时长没到、活没做完：送回去接着干，时限接着原来的（§8.2） */
  private tooEarly(
    job: Job,
    worked: number,
    now: number,
    reported = false,
  ): boolean {
    const min = job.limits.minWorkS * 1000;
    if (min <= 0 || worked + job.workedMs >= min || job.nudges >= WORK_NUDGES)
      return false;
    if (
      reported &&
      job.report?.items.every((i) => i.status === "done") &&
      job.report.items.length > 0
    )
      return false;
    job.nudges += 1;
    const left = Math.round((min - worked - job.workedMs) / 60_000);
    const text = tooEarlyText(
      job,
      minutes(worked + job.workedMs),
      Math.round(min / 60_000),
      left,
    );
    void now;
    this.e.rearm(job, true);
    try {
      this.e.d.sessions.send(
        currentSession(job),
        envelope(job, "directive", text),
        {},
      );
    } catch {
      return false;
    }
    return true;
  }

  /** 这一轮拿的租约放掉（整单的留着） */
  private release(job: Job): void {
    job.leases = job.leases.filter((l) => l.when === "job");
  }

  /** 主仓库的分支在这一轮里被动过没有（§9.2 事后查）；活单自己的分支、别的活单的分支不算 */
  private async checkMain(job: Job): Promise<void> {
    const project = this.e.d.projectPath(job.projectId);
    const before = this.e.refs.get(job.id);
    this.e.refs.delete(job.id);
    if (!project || !before || !job.workspace?.own) return;
    const after = await sys.refsOf(project);
    const mine = new Set(
      this.e.store.jobs.map((j) => j.workspace?.branch).filter(Boolean),
    );
    const moved = Object.keys({ ...before, ...after }).filter(
      (b) => !mine.has(b) && before[b] !== after[b],
    );
    if (moved.length > 0)
      await this.e.violate(
        job,
        `branch(es) outside its worktree changed during its turn: ${moved.slice(0, 5).join(", ")} (it may also have been you or another tool)`,
        false,
      );
  }

  private lineOf(
    job: Job,
    outcome: JobOutcome,
    reason: string | undefined,
    obs: sys.Observed | undefined,
    commands: number,
    killed: number,
    worked: number,
  ): string[] {
    const repo = obs
      ? `${obs.commits.length} commit(s), ${obs.uncommitted.length + obs.untracked.length} uncommitted`
      : "";
    // 验收：每条一个词（pass / fail / regression / pre-existing：基线上也失败，不算它的）
    const checks = job.checks?.length
      ? `checks ${job.checks.map((c) => `${String(c.name)}:${String(c.verdict).replace("pre_existing", "pre-existing")}`).join(" ")}`
      : "";
    const r = job.report;
    if (
      r &&
      outcome !== "timed_out" &&
      outcome !== "cancelled" &&
      outcome !== "interrupted" &&
      outcome !== "failed" &&
      outcome !== "stalled"
    )
      return reportLine(r, [
        outcome,
        checks,
        repo,
        `${minutes(worked)} min`,
        reason ? cut(reason, 120) : "",
      ]);
    return [
      `TURN_ENDED ${outcome}`,
      reason ? cut(reason, 140) : "",
      `worked ${minutes(worked)} min`,
      repo,
      commands ? `${commands} command(s)` : "",
      killed ? `killed ${killed} process(es)` : "",
      outcome === "no_report"
        ? "no task__report; see jobs__result"
        : "scene in jobs__result",
    ];
  }
}
