import { randomUUID } from "node:crypto";
import type { AskContent } from "../contract/chat/events.ts";
import { isRec } from "../contract/chat/shape.ts";
import type { Settled } from "../modules/owner/service.ts";
import { formAsk, permissionAsk, toolPatch } from "./acp/normalize.ts";
import type { AgentAdapter } from "./agents/index.ts";
import type { LiveDeps } from "./live-deps.ts";
import { elicitReply, gatewayAllow, permissionReply } from "./live-launch.ts";

/** LiveSession 那边要给的几样：这家的适配、状态重新报一遍、这条消息是不是别的会话漏出来的 */
interface Host {
  agent(): AgentAdapter;
  report(): void;
  foreign(params: unknown): boolean;
}

/**
 * 一个连着的对话里「开卡等主人」的那一半（从 live.ts 拆出来，那边顶到了单文件 500 行）：
 * agent 的权限请求、提问表单、网关替别人开的卡，都记成一张卡等答复；期间这个对话算在等。
 */
export class LiveAsks {
  /** 现在有几张卡在等 */
  waiting = 0;
  private readonly d: LiveDeps;
  private readonly id: string;
  private readonly host: Host;

  constructor(deps: LiveDeps, id: string, host: Host) {
    this.d = deps;
    this.id = id;
    this.host = host;
  }

  /** 开一张卡等主人：期间状态是 waiting，agent 撤回请求（signal）就判成取消 */
  async ask(ask: AskContent, signal: AbortSignal): Promise<Settled> {
    const d = this.d;
    const routed = d.route?.(ask, signal);
    const { id, settled } = routed
      ? { id: randomUUID(), settled: routed }
      : d.owner.open(this.id, ask);
    const card = { t: Date.now(), type: "ask" as const, id, ask };
    d.record(routed ? { ...card, routed: true } : card, true);
    this.waiting += 1;
    this.host.report();
    // 改交出去的请求由接手的一方自己看 signal
    const onAbort = () => {
      if (!routed) d.owner.close(id, "cancelled");
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const got = await settled;
    signal.removeEventListener("abort", onAbort);
    this.waiting -= 1;
    const t = Date.now();
    d.record(
      got.state === "answered"
        ? { t, type: "answer", id, state: got.state, answer: got.answer }
        : { t, type: "answer", id, state: got.state },
      true,
    );
    this.host.report();
    return got;
  }

  /** agent 的权限请求 */
  async permission(params: unknown, signal: AbortSignal) {
    const ask = permissionAsk(params, this.host.agent());
    if (!ask || this.host.foreign(params))
      return permissionReply({ state: "cancelled" });
    // 这家 agent 调我们网关的工具前自己先问一遍：放行，把关交给网关（它会在对话里问主人），不然主人被问两遍
    const allow = gatewayAllow(params, ask, this.host.agent());
    if (allow) return { outcome: { outcome: "selected", optionId: allow } };
    // 先把这次工具调用记成一张卡（有的 agent 先问后发 tool_call）
    const tool =
      isRec(params) && isRec(params.toolCall)
        ? toolPatch(params.toolCall, this.host.agent())
        : undefined;
    if (tool) this.d.record({ t: Date.now(), type: "tool", tool });
    return permissionReply(await this.ask(ask, signal));
  }

  /** agent 的提问表单 */
  async elicit(params: unknown, signal: AbortSignal) {
    const ask = formAsk(params, this.host.agent());
    if (!ask || this.host.foreign(params)) return { action: "decline" };
    return elicitReply(await this.ask(ask, signal));
  }
}
