import type { Engine } from "./engine.ts";
import { currentSession, isLive } from "./model.ts";
import { dequeue } from "./queue.ts";
import * as sys from "./sys.ts";
import { askLine, minutes } from "./text.ts";

/**
 * 定时巡一遍（adr-036 §7.1、§8.4、§11）：多久没动静、没人答的请求、排着的放行、资源警报；
 * 还有 Deskmate 重启后把断了的那一轮记下来。
 */

export class Patrol {
  private readonly e: Engine;
  private alert = { hot: 0, low: 0, warned: 0 };

  constructor(e: Engine) {
    this.e = e;
  }

  async round(): Promise<void> {
    const now = Date.now();
    const quietMs = this.e.store.settings.quietS * 1000;
    for (const job of this.e.store.jobs) {
      // 等答复的、交了活但卡在没人答的问题上的（idle + blocked）也要巡：最需要提醒的就是它们
      const waiting = job.life === "idle" && job.outcome === "blocked";
      if (!isLive(job.life) && !waiting) continue;
      if (
        isLive(job.life) &&
        quietMs > 0 &&
        job.lastActivityAt &&
        now - job.lastActivityAt > quietMs &&
        !this.e.quiet.has(job.id)
      ) {
        this.e.quiet.add(job.id);
        this.e.emit(job, "quiet", "wake", [
          `QUIET`,
          `no activity for ${minutes(now - job.lastActivityAt)} min`,
          `turn ${job.turn}, worked ${minutes(now - (job.turnStartedAt ?? now))} min`,
          "look with jobs__status",
        ]);
      }
      // 没默认做法、一直没人答的请求：提醒管理者，到次数开卡片找主人
      for (const a of job.asks)
        if (
          !a.answer &&
          a.kind === "question" &&
          a.noDefault &&
          (a.nudged ?? 0) < this.e.t.nudges &&
          now - a.at > ((a.nudged ?? 0) + 1) * 10 * 60_000
        ) {
          a.nudged = (a.nudged ?? 0) + 1;
          this.e.emit(job, "ask", "wake", [
            `REMINDER ${a.id}`,
            ...askLine(a).slice(1),
          ]);
          this.e.touch(job);
        }
    }
    if (this.e.store.jobs.some((j) => j.life === "queued")) this.e.pump();
    this.watchLoad();
  }

  /** 资源警报（§11，替掉 resmon.py）：负载、内存超线并持续一段时间才报；Deskmate 不自己杀 */
  private watchLoad(): void {
    if (!this.e.store.jobs.some((j) => isLive(j.life))) {
      this.alert = { hot: 0, low: 0, warned: this.alert.warned };
      return;
    }
    const m = (this.e.d.machine ?? sys.machine)();
    this.alert.hot = m.load1 > 2 * m.cores ? this.alert.hot + 1 : 0;
    this.alert.low =
      m.freePct < Math.max(5, this.e.store.settings.minFreeMemPct / 2)
        ? this.alert.low + 1
        : 0;
    const span = Math.ceil(180_000 / this.e.t.tickMs);
    const why =
      this.alert.hot >= span
        ? `load ${m.load1.toFixed(1)} on ${m.cores} cores for 3 min`
        : this.alert.low >= span
          ? `free memory ${m.freePct.toFixed(0)}% for 3 min`
          : undefined;
    if (!why || Date.now() - this.alert.warned < 15 * 60_000) return;
    this.alert.warned = Date.now();
    void this.hogs().then((top) => {
      for (const mgr of this.e.store.managers)
        this.e.emitRaw(mgr.id, "", "", "resource_alert", "wake", [
          `RESOURCES ${why}`,
          top,
        ]);
    });
  }

  /** 每路活单的进程树吃了多少 */
  private async hogs(): Promise<string> {
    const procs = await sys.listProcs();
    const rows: string[] = [];
    for (const j of this.e.store.jobs.filter((x) => isLive(x.life))) {
      const pid = this.e.d.sessions.pidOf(currentSession(j));
      if (!pid) continue;
      const tree = sys.descendants(procs, pid);
      const cpu = tree.reduce((a, p) => a + p.cpu, 0);
      const mb = tree.reduce((a, p) => a + p.rssKb, 0) / 1024;
      rows.push(`${j.label} cpu ${cpu.toFixed(0)}% mem ${mb.toFixed(0)}MB`);
    }
    return rows.join("; ") || "no job process stands out";
  }

  /** Deskmate 重启后：在跑的那一轮已经断了（§8.4） */
  recover(): void {
    for (const job of this.e.store.jobs) {
      // 等管理者答的权限请求：agent 进程没了，答不回去。记成失效，不然清单上一直是「等人答」，
      // 以后每一轮答完请求也回不到在跑（那要求没有任何没答的权限请求）。提问留着：晚到的答复还能当一句话送进去
      for (const a of job.asks)
        if (!a.answer && a.kind === "permission") {
          a.answer = "(expired: Deskmate restarted)";
          a.answeredAt = Date.now();
        }
      if (isLive(job.life)) {
        // 这一轮里交给管理者答的请求，对话记录里那张卡也补上着落
        this.e.d.sessions.expireAsks(currentSession(job));
        job.life = "idle";
        job.outcome = "interrupted";
        job.reason = "Deskmate restarted while it was working";
        job.leases = job.leases.filter((l) => l.when === "job");
        this.e.emit(job, "turn_ended", "wake", [
          `TURN_ENDED interrupted`,
          "Deskmate restarted during the turn",
          job.pending?.length
            ? `${job.pending.length} message(s) that were waiting for it are kept and go first`
            : "",
          "continue with jobs__send",
        ]);
      } else if (job.life === "queued" && !job.pending?.length && job.turn > 0)
        // 排着的留在队里接着排（话在存盘里；第一轮还没开的由任务书起头），启动后自己放行。
        // 放不回去的只有旧版本写的存盘（那时排着的话只在内存）：回到空着，叫醒管理者重发
        dequeue(
          this.e,
          job,
          "Deskmate restarted while it was queued and its message was not kept",
        );
      for (const s of job.services)
        if (s.state !== "exited") s.state = "exited";
    }
    this.e.store.saveJobs();
  }
}
