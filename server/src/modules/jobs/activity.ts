import { covers, needed } from "../../chat/dispatch/access.ts";
import { answerOf } from "../../chat/dispatch/answer.ts";
import type { AskContent, ToolPatch } from "../../contract/chat/events.ts";
import type { Settled } from "../owner/service.ts";
import type { Engine } from "./engine.ts";
import { type Ask, isLive, type Job } from "./model.ts";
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
  // 这一轮不是管理者开的（主人自己在这个对话里说话）、或管理者的连接已经撤了：直接问主人。
  // 以前照样先交给管理者，要等 10 分钟没人答才轮到主人
  if (!isLive(job.life) || !e.store.manager(job.manager)) return owner();
  // 管理者说过「这一轮同类的都放行」（jobs__answer 的 scope=turn）：不再问它
  const kind = ask.toolKind ?? "other";
  if (e.allowTurn.get(job.id)?.has(kind)) {
    const answer = answerOf(ask, "allow");
    if (answer) return { state: "answered", answer };
  }
  const a = e.newAsk(job, {
    kind: "permission",
    question: cut(
      `${ask.title}${ask.input && ask.input !== ask.title ? ` · ${ask.input}` : ""}`,
      380,
    ),
    options: ["allow", "deny"],
    noDefault: true,
  });
  const got = await Promise.race([
    e.waitAnswer(job, a, e.t.permWaitMs),
    new Promise<undefined>((r) =>
      signal.addEventListener("abort", () => r(undefined), { once: true }),
    ),
  ]);
  if (signal.aborted) {
    settleAsk(e, job, a, "withdrawn");
    return { state: "cancelled" };
  }
  if (!got) {
    e.emit(job, "permission", "carry", [
      `PERMISSION ${a.id} went to the owner (no answer)`,
    ]);
    settleAsk(e, job, a, "sent to the owner");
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
  if (allow && /\bfor this turn\b/i.test(got)) {
    const set = e.allowTurn.get(job.id) ?? new Set<string>();
    set.add(kind);
    e.allowTurn.set(job.id, set);
  }
  const answer = answerOf(ask, allow ? "allow" : "deny");
  return answer ? { state: "answered", answer } : { state: "cancelled" };
}

/**
 * 这条权限请求不会再有管理者的答复了（agent 撤回了、转给主人了）：记下来，不然它一直算「没答的权限请求」，
 * 活单永远回不到在跑
 */
export function settleAsk(e: Engine, job: Job, ask: Ask, how: string): void {
  if (!ask.answer) {
    ask.answer = `(${how})`;
    ask.answeredAt = Date.now();
  }
  backToRunning(e, job);
}

/**
 * 没有哪条请求还真的在等答复了（等不到就按默认做法走了、被撤回了）：把活单从「等答复」改回在跑。
 * 不改回的话清单上一直显示在等、卡住了不报安静、没人答的提醒也不发
 */
export function backToRunning(e: Engine, job: Job): void {
  if (
    job.life === "needs_input" &&
    !job.asks.some((x) => !x.answer && e.hasWaiter(job, x.id))
  )
    job.life = "running";
  e.touch(job);
}

// —— 活动 ——

/** 对话里来了一条工具调用：记活动、记命令和退出码、第一次时拍进程基线、查禁用的命令 */
export function onTool(e: Engine, sessionId: string, patch: ToolPatch): void {
  const job = e.store.bySession(sessionId);
  if (!job || !isLive(job.life)) return;
  job.lastActivityAt = Date.now();
  e.quiet.delete(job.id);
  // 只记真跑的命令：MCP 调用、codex 的审查这些也带 input，不是命令（实测混进来过）
  if (patch.kind !== undefined) kinds.set(patch.id, patch.kind);
  const kind = kinds.get(patch.id);
  if (
    kind === "execute" &&
    (patch.input !== undefined || patch.exit !== undefined || patch.title)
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
    // agy 的 MCP 调用、后台任务查询也报成 execute，输入是一段 JSON：不是命令
    if (!have.cmd || have.cmd.trimStart().startsWith("{")) return;
    turn.set(patch.id, have);
    const bad = forbidden(job, have.cmd);
    // 同一个调用会来好几次更新：只处理一次。按「这一轮的这个调用」认，不按文字认——
    // 以前按文字去重，返工那一轮再跑同一条禁用的命令就既不停也不报
    if (bad && !have.flagged) {
      have.flagged = true;
      void violate(
        e,
        job,
        `ran a forbidden command: ${cut(have.cmd, 160)} (matches ${bad})`,
        true,
      );
    }
  }
}

/** 每个工具调用的种类（种类只在第一条更新里带） */
const kinds = new Map<string, string>();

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
  // 清单里同一句只留一条；该报、该停的每次都做（去重由调用方按「哪一次」来做）
  if (!job.violations.includes(what))
    job.violations = [...job.violations, what].slice(-50);
  e.touch(job);
  e.emit(job, "violation", "wake", [
    `VIOLATION`,
    what,
    stop ? "its turn was stopped" : "",
  ]);
  if (stop) await e.hardStop(job, "stalled", `violation: ${what}`);
}
