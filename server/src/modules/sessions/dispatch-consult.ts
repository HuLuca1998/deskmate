import { lastReply } from "../../chat/dispatch/text.ts";
import type { AgentId } from "../../contract/chat/views.ts";
import type { SessionService } from "./service.ts";

/**
 * Deskmate 自己请一个 agent 看一件事、拿一句回话（adr-026 §3.14 的验收角色）。
 * 它是挂在某个对话名下的子对话，但不是那个对话派的：干完不通知上级、不计入角色的调用、拿不到派活工具，
 * 它要权限一律不给（只看不动）。回话拿到就归档。
 */
/** 请来看事的子对话的 role：角色代码不许以 ~ 开头，撞不上真角色 */
export const CONSULT = "~reviewer";

export class Consults {
  private readonly sessions: SessionService;
  private readonly waiting = new Map<string, (reply?: string) => void>();

  constructor(sessions: SessionService) {
    this.sessions = sessions;
  }

  has(id: string): boolean {
    return this.sessions.raw(id)?.role === CONSULT;
  }

  /** 这一轮结束的是不是请来看事的那个：是就把回话交出去（没正常结束的算没有回话） */
  ended(id: string, stop: string): boolean {
    const done = this.waiting.get(id);
    if (!done) return this.has(id);
    done(
      stop === "end_turn" ? lastReply(this.sessions.get(id).events) : undefined,
    );
    return true;
  }

  /**
   * 在 under 名下请一个 agent：prefer 是想用的那一家（一般是和 under 不同的一家），没装就用 under 自己那家。
   * 到点没回、起不来都回 undefined
   */
  async ask(
    under: string,
    words: string,
    o: { waitMs: number; other?: boolean },
  ): Promise<string | undefined> {
    const lead = this.sessions.raw(under);
    if (!lead) return undefined;
    let agent: AgentId = lead.agent;
    if (o.other) {
      const others = (await this.sessions.listAgents()).filter(
        (a) => a.installed && a.id !== lead.agent,
      );
      agent = others[0]?.id ?? agent;
    }
    let id: string;
    try {
      id = (
        await this.sessions.create(lead.projectId, agent, {
          parent: under,
          role: CONSULT,
        })
      ).id;
    } catch {
      return undefined;
    }
    const reply = await new Promise<string | undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), o.waitMs);
      timer.unref?.();
      this.waiting.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      try {
        this.sessions.send(id, words, {});
      } catch {
        clearTimeout(timer);
        resolve(undefined);
      }
    });
    this.waiting.delete(id);
    // 不算一路在干的活，也不留在树上占名额
    this.sessions.mark(id, { job: reply === undefined ? "failed" : "done" });
    await this.sessions.update(id, { archived: true }).catch(() => undefined);
    return reply;
  }
}
