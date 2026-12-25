import type { AgentId } from "../../contract/chat/views.ts";

/**
 * 派活前的健康检查和熔断（adr-036 §8.4）：
 * - 握手探测：起这家 agent、建一个会话再关掉。鉴权失效时两家都在建会话那一步回 -32000，不到一秒、不花额度（实测）；
 * - 一路活报了鉴权或额度错误，整家熔断：新派的直接拒，排着的留在队里；隔一会儿再探，探通了恢复。
 */

export type Reason = "auth" | "quota" | "not_installed" | "handshake_failed";

export interface AgentHealth {
  agent: AgentId;
  installed: boolean;
  state: "ok" | "unavailable" | "unknown";
  reason?: Reason;
  detail?: string;
  since?: number;
  checkedAt?: number;
  retryAfterS?: number;
}

const CACHE_MS = 60_000;
const RETRY_MS = 5 * 60_000;
/** 额度用尽后最久隔多久再探一次 */
const QUOTA_MAX_MS = 60 * 60_000;

/** 一段错误文字是鉴权还是额度（认得出的几种；认不出的不熔断） */
export function classify(detail: string): Reason | undefined {
  // 只认整词和固定的说法。以前 exceeded、login、credits 这样的散词也算：
  // 「context length exceeded」「ENOENT …/login.json」都会把整家 agent 熔断五分钟，新派的回不可用、排着的不放
  if (
    /authentication required|\bunauthori[sz]ed\b|not logged in|please (log ?in|sign ?in)|\bauth(entication)? (failed|expired)|(?<![\d.])401(?![\d.])|"code":\s*-32000/i.test(
      detail,
    )
  )
    return "auth";
  if (
    /\bquota\b|rate.?limit|usage limit|too many requests|(?<![\d.])429(?![\d.])|insufficient (credits?|balance|funds)|out of credits?|(credits?|quota|limit) (is |are |has been |have been )?(exhausted|used up|exceeded)|exceeded (your|the) (current )?(quota|usage|rate|limit)/i.test(
      detail,
    )
  )
    return "quota";
  return undefined;
}

export class Health {
  private readonly agents: () => Promise<{ id: AgentId; installed: boolean }[]>;
  private readonly probe: (agent: AgentId) => Promise<unknown>;
  private readonly onChange: (
    h: AgentHealth,
    was: AgentHealth["state"],
  ) => void;
  private readonly map = new Map<AgentId, AgentHealth>();
  private timer: NodeJS.Timeout | undefined;
  /** 每家因为额度连着熔断了几次、上一次是什么时候：决定下一次隔多久再探 */
  private readonly quota = new Map<AgentId, { n: number; at: number }>();

  constructor(deps: {
    agents: () => Promise<{ id: AgentId; installed: boolean }[]>;
    probe: (agent: AgentId) => Promise<unknown>;
    onChange: (h: AgentHealth, was: AgentHealth["state"]) => void;
  }) {
    this.agents = deps.agents;
    this.probe = deps.probe;
    this.onChange = deps.onChange;
  }

  get(agent: AgentId): AgentHealth | undefined {
    return this.map.get(agent);
  }

  /** 派这一家之前：熔断着的回原因 */
  blocked(agent: AgentId): AgentHealth | undefined {
    const h = this.map.get(agent);
    return h?.state === "unavailable" ? h : undefined;
  }

  async check(force = false): Promise<AgentHealth[]> {
    const list = await this.agents();
    const out: AgentHealth[] = [];
    await Promise.all(
      list.map(async (a) => {
        const have = this.map.get(a.id);
        if (!a.installed) {
          const h: AgentHealth = {
            agent: a.id,
            installed: false,
            state: "unavailable",
            reason: "not_installed",
            checkedAt: Date.now(),
          };
          this.set(h);
          out.push(h);
          return;
        }
        if (
          !force &&
          have?.checkedAt &&
          Date.now() - have.checkedAt < CACHE_MS
        ) {
          out.push(have);
          return;
        }
        // 额度用尽、还没到该再探的时候：握手探不出额度，探了只会把它误报成可用
        if (have?.state === "unavailable" && Date.now() < this.dueAt(have)) {
          out.push(have);
          return;
        }
        out.push(await this.probeOne(a.id));
      }),
    );
    return out.sort((x, y) => x.agent.localeCompare(y.agent));
  }

  /** 一路活报了错：认得出是鉴权、额度就熔断这一家 */
  trip(agent: AgentId, detail: string): Reason | undefined {
    const reason = classify(detail);
    if (!reason) return undefined;
    const retry = detail.match(
      /(?:retry|try again)[^\d]{0,20}(\d+)\s*(s|sec|seconds|m|min|minutes|h|hours)/i,
    );
    const retryAfterS = retry
      ? Number(retry[1]) *
        (/^h/i.test(retry[2] ?? "")
          ? 3600
          : /^m/i.test(retry[2] ?? "")
            ? 60
            : 1)
      : undefined;
    // 这一家已经因为额度熔断着：同一次额度用尽，并行的几路各报一次，只算一轮
    // （以前每报一次就加一档：四路同时报错，第一次再探就从 5 分钟跳到 40 分钟）
    const have = this.map.get(agent);
    const open = have?.state === "unavailable" && have.reason === "quota";
    if (reason === "quota" && !open) {
      // 上一次熔断过去不久又撞上：算连着的，下一次等得更久
      const last = this.quota.get(agent);
      const again = last && Date.now() - last.at < 2 * QUOTA_MAX_MS;
      this.quota.set(agent, { n: again ? last.n + 1 : 1, at: Date.now() });
    }
    this.set({
      agent,
      installed: true,
      state: "unavailable",
      reason,
      detail: detail.slice(0, 500),
      since: Date.now(),
      checkedAt: Date.now(),
      ...(retryAfterS ? { retryAfterS } : {}),
    });
    this.arm();
    return reason;
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  private async probeOne(agent: AgentId): Promise<AgentHealth> {
    try {
      await this.probe(agent);
      const h: AgentHealth = {
        agent,
        installed: true,
        state: "ok",
        checkedAt: Date.now(),
      };
      this.set(h);
      return h;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const h: AgentHealth = {
        agent,
        installed: true,
        state: "unavailable",
        reason: classify(detail) ?? "handshake_failed",
        detail: detail.slice(0, 500),
        since: this.map.get(agent)?.since ?? Date.now(),
        checkedAt: Date.now(),
      };
      this.set(h);
      this.arm();
      return h;
    }
  }

  private set(h: AgentHealth): void {
    const was = this.map.get(h.agent)?.state ?? "unknown";
    this.map.set(h.agent, h);
    if (was !== h.state) this.onChange(h, was);
  }

  /**
   * 这一家什么时候值得再探。额度用尽的不能每五分钟探一次：探测只是握手建会话（不花额度），
   * 额度没恢复也会通过——状态回到可用、排着的全放出去、每路再撞一次额度、再熔断，这样来回抖。
   * 对面说了多久之后再试就等那么久；没说就 5、10、20……分钟，最久一小时
   */
  private dueAt(h: AgentHealth): number {
    if (h.reason !== "quota") return 0;
    const since = h.since ?? h.checkedAt ?? 0;
    if (h.retryAfterS) return since + h.retryAfterS * 1000;
    const n = this.quota.get(h.agent)?.n ?? 1;
    return since + Math.min(RETRY_MS * 2 ** (n - 1), QUOTA_MAX_MS);
  }

  /** 熔断着的隔一会儿再探 */
  private arm(): void {
    if (this.timer) return;
    this.timer = setTimeout(async () => {
      this.timer = undefined;
      const down = [...this.map.values()].filter(
        (h) => h.state === "unavailable" && h.installed,
      );
      for (const h of down)
        if (Date.now() >= this.dueAt(h)) await this.probeOne(h.agent);
      if (
        [...this.map.values()].some(
          (h) => h.state === "unavailable" && h.installed,
        )
      )
        this.arm();
    }, RETRY_MS);
    this.timer.unref?.();
  }
}
