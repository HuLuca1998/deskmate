import { covers, needed } from "../../chat/dispatch/access.ts";
import { answerOf } from "../../chat/dispatch/answer.ts";
import type { AskContent, ToolPatch } from "../../contract/chat/events.ts";
import type { Settled } from "../owner/service.ts";
import type { Engine } from "./engine.ts";
import { isLive, type Job } from "./model.ts";
import * as sys from "./sys.ts";
import { cut } from "./text.ts";

/**
 * 活单这一轮里发生的事（adr-036 §9.2、§10.1）：agent 自己的权限请求交给管理者、工具调用记活动和真实的命令、
 * 拍进程基线、查禁用的命令、记越界。
 */

/**
 * agent 自己的权限请求（§9.2）：交给管理者答；管理者放行超出它挂载的权限上限的，这次放行先过主人；
 * 等太久没人答，开卡片找主人
 */
export async function route(
  e: Engine,
  sessionId: string,
  ask: AskContent,
  signal: AbortSignal,
): Promise<Settled> {
  const job = e.store.bySession(sessionId);
  if (!job) return { state: "cancelled" };
  // 开给主人的卡也经同一个钩子：记一下，下一次就不再交给管理者（不然转回来又是一条请求）
  const owner = () => {
    e.toOwner.add(sessionId);
    return (
      e.d.sessions.askIn(sessionId, ask, signal) ??
      Promise.resolve<Settled>({ state: "expired" })
    );
  };
  if (ask.kind !== "permission") return owner();
  const a = e.newAsk(job, {
    kind: "permission",
    question: cut(`${ask.title}${ask.input ? ` · ${ask.input}` : ""}`, 380),
    options: ["allow", "deny"],
    noDefault: true,
  });
  const got = await Promise.race([
    e.waitAnswer(job, a, e.t.permWaitMs),
    new Promise<undefined>((r) =>
      signal.addEventListener("abort", () => r(undefined), { once: true }),
    ),
  ]);
  if (signal.aborted) return { state: "cancelled" };
  if (!got) {
    e.emit(job, "permission", "carry", [
      `PERMISSION ${a.id} went to the owner (no answer)`,
    ]);
    return owner();
  }
  const allow = /^(1|allow|yes|approve|ok)/i.test(got.trim());
  const manager = e.store.manager(job.manager);
  const need = needed(ask.toolKind, e.d.sessions.access(sessionId));
  if (allow && need && manager && !covers(manager.ceiling, need)) {
    e.emit(job, "permission", "carry", [
      `PERMISSION ${a.id} needs the owner: beyond your ceiling (${manager.ceiling})`,
    ]);
    return owner();
  }
  const answer = answerOf(ask, allow ? "allow" : "deny");
  return answer ? { state: "answered", answer } : { state: "cancelled" };
}

// —— 活动 ——

/** 对话里来了一条工具调用：记活动、记命令和退出码、第一次时拍进程基线、查禁用的命令 */
export function onTool(e: Engine, sessionId: string, patch: ToolPatch): void {
  const job = e.store.bySession(sessionId);
  if (!job || !isLive(job.life)) return;
  job.lastActivityAt = Date.now();
  e.quiet.delete(job.id);
  if (e.base.get(job.id) === "pending") {
    const pid = e.d.sessions.pidOf(sessionId);
    e.base.set(job.id, new Set());
    if (pid) void sys.baseline(pid).then((b) => e.base.set(job.id, b));
  }
  if (
    patch.kind === "execute" ||
    patch.input !== undefined ||
    patch.exit !== undefined
  ) {
    const turn = e.cmds.get(job.id) ?? new Map();
    e.cmds.set(job.id, turn);
    const have = turn.get(patch.id) ?? { cmd: "", at: Date.now() };
    if (patch.input) have.cmd = patch.input.slice(0, 1000);
    else if (!have.cmd && patch.kind === "execute" && patch.title)
      have.cmd = patch.title.slice(0, 1000);
    if (patch.exit !== undefined) {
      have.exit = patch.exit;
      have.done = Date.now();
    }
    if (have.cmd) turn.set(patch.id, have);
    const bad = have.cmd ? forbidden(job, have.cmd) : undefined;
    if (bad)
      void violate(
        e,
        job,
        `ran a forbidden command: ${cut(have.cmd, 160)} (matches ${bad})`,
        true,
      );
  }
}

/** 命中禁用的命令：回命中的那条规则 */
export function forbidden(job: Job, cmd: string): string | undefined {
  const rules = [
    ...job.perms.denyCommands,
    ...(job.perms.push ? [] : ["git push*", "* git push*"]),
  ];
  const one = cmd.replace(/\s+/g, " ").trim();
  for (const r of rules) {
    const re = new RegExp(
      `^${r
        .trim()
        .split("*")
        .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*")}`,
      "i",
    );
    if (
      re.test(one) ||
      one.split(/&&|;|\|\|/).some((part) => re.test(part.trim()))
    )
      return r;
  }
  return undefined;
}

export async function violate(
  e: Engine,
  job: Job,
  what: string,
  stop: boolean,
): Promise<void> {
  if (job.violations.includes(what)) return;
  job.violations = [...job.violations, what].slice(-50);
  e.touch(job);
  e.emit(job, "violation", "wake", [
    `VIOLATION`,
    what,
    stop ? "its turn was stopped" : "",
  ]);
  if (stop) await e.hardStop(job, "stalled", `violation: ${what}`);
}
