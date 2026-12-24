import { AGENTS } from "../../chat/agents/index.ts";
import { lastReply } from "../../chat/dispatch/text.ts";
import type { AgentId } from "../../contract/chat/views.ts";
import type { SessionService } from "./service.ts";

/**
 * Deskmate 自己请一个 agent 看一件事、拿一句回话（adr-026 §3.14 的验收角色）。
 * 它是挂在某个对话名下的子对话，但不是那个对话派的：干完不通知上级、不计入角色的调用、拿不到派活工具，
 * 优先用有只读模式的一家，这样它看东西不用问、也改不了东西。没有这种模式的（真 agy 实测：连 ls、cat 都要先问），
 * 它的权限请求直接找主人：一律不给它就什么都看不了；交给上级答也不行（真 codex 实测：不是它派的，它不答）。回话拿到就归档。
 */
/** 请来看事的子对话的 role：角色代码不许以 ~ 开头，撞不上真角色 */
export const CONSULT = "~reviewer";

/**
 * 请哪一家来看：先要有只读模式的（改不了东西、看东西不用问），其次才是「和上级不同的一家」；一家都没装就用上级那家
 */
export function pickConsult(
  installed: readonly AgentId[],
  lead: AgentId,
  other: boolean,
): AgentId {
  const score = (id: AgentId) =>
    (AGENTS[id].readOnlyMode ? 2 : 0) + (other && id !== lead ? 1 : 0);
  return [...installed].sort((a, b) => score(b) - score(a))[0] ?? lead;
}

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
    const installed = (await this.sessions.listAgents())
      .filter((a) => a.installed)
      .map((a) => a.id);
    const agent = pickConsult(installed, lead.agent, o.other === true);
    const mode = AGENTS[agent].readOnlyMode;
    let id: string;
    try {
      id = (
        await this.sessions.create(lead.projectId, agent, {
          parent: under,
          role: CONSULT,
          ...(mode ? { chosen: { mode } } : {}),
          // 验收的人要看的是上级真正干活的地方：上级在自己的工作区里时，它也在那里看
          ...(lead.cwd ? { cwd: this.sessions.cwdOf(under) } : {}),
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
