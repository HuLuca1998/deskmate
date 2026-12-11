import { covers, needed } from "../../chat/dispatch/access.ts";
import type { AskAnswer, AskContent } from "../../contract/chat/events.ts";
import { LIMITS } from "../../contract/chat/events.ts";
import type { SessionService } from "./service.ts";

/**
 * 上级替下级放行时的护栏（adr-026 §3.5）：放行的范围不能超过上级自己被允许的。
 * 超出的，这次放行先过主人：卡片开在上级的对话里，写明是替哪个下级要的。
 * 上级自己也是别人的下级时，这张卡照旧交给它的上级，一层层往上，到主对话才是主人。
 */

export interface Vouching {
  child: string;
  ask: AskContent;
  /** 正在等主人确认：同一个请求不开第二张卡 */
  checking?: boolean;
  /** 等主人的时候这条请求没了（下级撤回、被停）：把那张卡收掉 */
  withdraw?(): void;
}

export type Vouched =
  /** overruled：主人不同意，answer 已经换成拒绝 */
  { answer: AskAnswer; overruled?: true } | { error: string };

const CONFIRM_MS = 10 * 60_000;

export async function vouched(
  sessions: SessionService,
  me: string,
  p: Vouching,
  answer: AskAnswer,
  waitMs = CONFIRM_MS,
): Promise<Vouched> {
  const ask = p.ask;
  if (ask.kind !== "permission" || answer.kind !== "permission")
    return { answer };
  const picked = ask.options.find((o) => o.id === answer.optionId);
  if (!picked?.kind.startsWith("allow")) return { answer };
  const need = needed(ask.toolKind, sessions.access(p.child));
  if (!need || covers(sessions.access(me), need)) return { answer };
  if (p.checking)
    return {
      error:
        "This approval is already waiting for the owner's confirmation. Do not answer it again.",
    };
  const child = sessions.raw(p.child);
  p.checking = true;
  const gone = new AbortController();
  p.withdraw = () => gone.abort();
  let got: Awaited<ReturnType<SessionService["askIn"]>>;
  try {
    got = await sessions.askIn(
      me,
      {
        kind: "permission",
        title:
          `[helper ${child?.role ?? child?.agent ?? p.child}] ${ask.title}`.slice(
            0,
            LIMITS.title,
          ),
        ...(ask.toolKind ? { toolKind: ask.toolKind } : {}),
        ...(ask.input === undefined ? {} : { input: ask.input }),
        options: [
          { id: "once", name: "Allow once", kind: "allow_once" },
          { id: "deny", name: "Reject", kind: "reject_once" },
        ],
      },
      AbortSignal.any([AbortSignal.timeout(waitMs), gone.signal]),
    );
  } finally {
    p.checking = false;
    p.withdraw = undefined;
  }
  if (got?.state === "answered" && got.answer.kind === "permission") {
    if (got.answer.optionId === "once") return { answer };
    const no = ask.options.find((o) => o.kind.startsWith("reject"));
    if (no)
      return {
        answer: { kind: "permission", optionId: no.id },
        overruled: true,
      };
  }
  return {
    error:
      "Allowing this goes beyond your own access level, and the owner has not confirmed it. The request is still pending: answer deny, or try allow again later.",
  };
}
