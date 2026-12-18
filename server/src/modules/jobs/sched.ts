import type { JobSettings } from "../../contract/jobs.ts";
import { isLive, type Job, type Lease, type ResourceAsk } from "./model.ts";

/**
 * 调度器（adr-036 §11）：只认「池、容量、租约」，不认识浏览器、数据库这些具体的东西（硬规矩 2）。
 * - 并发：总数、每家 agent 各几路，按「这一轮在跑的」数；
 * - 计数池：主人配容量，活单占若干份；独占锁：按名字一次一个；编号池：发一个没人在用的值；
 * - 负载：放行前看负载和可用内存，过线先不放（只挡新派的）。
 * 全部拿齐才放行，拿不齐一样都不占，回在等什么。
 */

export interface Load {
  load1: number;
  cores: number;
  freePct: number;
}

export type Grant =
  | { ok: true; leases: Lease[] }
  | { ok: false; waiting: string[]; unknown?: string };

export class Scheduler {
  private readonly jobs: () => Job[];
  private readonly settings: () => JobSettings;
  private readonly load: () => Load;

  constructor(deps: {
    jobs: () => Job[];
    settings: () => JobSettings;
    load: () => Load;
  }) {
    this.jobs = deps.jobs;
    this.settings = deps.settings;
    this.load = deps.load;
  }

  /** 名字不认识的池：派活时直接回错，不排队 */
  unknownPool(ask: ResourceAsk | undefined): string | undefined {
    if (!ask) return undefined;
    const pools = this.settings().pools;
    for (const p of ask.pools)
      if (!pools.some((x) => x.name === p.pool && x.kind === "count"))
        return p.pool;
    for (const n of ask.numbered)
      if (!pools.some((x) => x.name === n && x.kind === "numbered")) return n;
    return undefined;
  }

  /** 给 job 这一轮放不放行；放行回这一轮新拿到的租约（已经拿着的「整单」租约不再拿） */
  grant(job: Job, opts: { mid?: boolean } = {}): Grant {
    const s = this.settings();
    const others = this.jobs().filter((j) => j.id !== job.id);
    const live = others.filter((j) => isLive(j.life));
    const waiting: string[] = [];
    if (!opts.mid) {
      if (live.length >= s.total) waiting.push(`slots (${s.total} running)`);
      const per = s.perAgent[job.agent];
      if (live.filter((j) => j.agent === job.agent).length >= per)
        waiting.push(`agent:${job.agent} (${per} running)`);
      const m = this.load();
      if (s.loadPerCore > 0 && m.load1 > s.loadPerCore * m.cores)
        waiting.push(`load (${m.load1.toFixed(1)} on ${m.cores} cores)`);
      if (m.freePct < s.minFreeMemPct)
        waiting.push(`memory (${m.freePct.toFixed(0)}% free)`);
    }
    const leases: Lease[] = [];
    const ask = job.resources;
    if (ask) {
      const when = ask.when;
      const held = (kind: Lease["kind"], name: string) =>
        job.leases.some((l) => l.kind === kind && l.name === name);
      for (const p of ask.pools) {
        if (held("pool", p.pool)) continue;
        const cap = s.pools.find((x) => x.name === p.pool)?.capacity ?? 0;
        const used = this.used(others, p.pool);
        if (used + p.units > cap)
          waiting.push(`pool:${p.pool} (${used}/${cap} in use)`);
        else leases.push({ kind: "pool", name: p.pool, units: p.units, when });
      }
      for (const name of ask.locks) {
        if (held("lock", name)) continue;
        const holder = this.holder(others, name);
        if (holder) waiting.push(`lock:${name} (held by ${holder})`);
        else leases.push({ kind: "lock", name, when });
      }
      for (const name of ask.numbered) {
        if (held("numbered", name)) continue;
        const value = this.freeValue(others, name);
        if (value === undefined) waiting.push(`numbered:${name} (all in use)`);
        else leases.push({ kind: "numbered", name, value, when });
      }
    }
    return waiting.length ? { ok: false, waiting } : { ok: true, leases };
  }

  /** 中途要一把锁或一份池（task__lease）：拿到回租约，拿不到回谁占着 */
  take(
    job: Job,
    want: { lock?: string; pool?: string; units?: number },
  ): { lease: Lease } | { busy: string } | { unknown: string } {
    const s = this.settings();
    const others = this.jobs().filter((j) => j.id !== job.id);
    if (want.lock) {
      if (job.leases.some((l) => l.kind === "lock" && l.name === want.lock))
        return { lease: { kind: "lock", name: want.lock, when: "turn" } };
      const holder = this.holder(others, want.lock);
      return holder
        ? { busy: `held by job ${holder}` }
        : { lease: { kind: "lock", name: want.lock, when: "turn" } };
    }
    if (want.pool) {
      const p = s.pools.find((x) => x.name === want.pool);
      if (!p) return { unknown: want.pool };
      if (p.kind === "numbered") {
        const value = this.freeValue([...others, job], p.name);
        return value === undefined
          ? { busy: "all values in use" }
          : { lease: { kind: "numbered", name: p.name, value, when: "turn" } };
      }
      const units = Math.max(1, want.units ?? 1);
      const used = this.used([...others, job], p.name);
      return used + units > (p.capacity ?? 0)
        ? { busy: `${used}/${p.capacity ?? 0} in use` }
        : { lease: { kind: "pool", name: p.name, units, when: "turn" } };
    }
    return { unknown: "nothing asked" };
  }

  /** 各池现在的余量（给 jobs__catalog 和界面） */
  pools(): {
    name: string;
    kind: string;
    capacity?: number;
    used: number;
    holders: string[];
  }[] {
    const all = this.jobs();
    return this.settings().pools.map((p) => {
      const holding = all.filter((j) =>
        j.leases.some((l) => l.name === p.name),
      );
      return {
        name: p.name,
        kind: p.kind,
        ...(p.kind === "count"
          ? { capacity: p.capacity ?? 0 }
          : { capacity: p.values?.length ?? 0 }),
        used: p.kind === "count" ? this.used(all, p.name) : holding.length,
        holders: holding.map((j) => j.label),
      };
    });
  }

  locks(): { name: string; holder: string }[] {
    const out: { name: string; holder: string }[] = [];
    for (const j of this.jobs())
      for (const l of j.leases)
        if (l.kind === "lock") out.push({ name: l.name, holder: j.label });
    return out;
  }

  private used(jobs: Job[], pool: string): number {
    let n = 0;
    for (const j of jobs)
      for (const l of j.leases)
        if (l.kind === "pool" && l.name === pool) n += l.units ?? 1;
    return n;
  }

  private holder(jobs: Job[], lock: string): string | undefined {
    return jobs.find((j) =>
      j.leases.some((l) => l.kind === "lock" && l.name === lock),
    )?.label;
  }

  private freeValue(jobs: Job[], pool: string): string | undefined {
    const values =
      this.settings().pools.find((p) => p.name === pool)?.values ?? [];
    const taken = new Set(
      jobs.flatMap((j) =>
        j.leases
          .filter((l) => l.kind === "numbered" && l.name === pool)
          .map((l) => l.value),
      ),
    );
    return values.find((v) => !taken.has(v));
  }
}

/** 租约写成给子 agent 看的几行，并给出环境变量名 */
export function leaseLines(leases: Lease[]): string[] {
  return leases.map((l) =>
    l.kind === "numbered"
      ? `${l.name} = ${l.value} (env DESKMATE_RES_${envName(l.name)})`
      : l.kind === "lock"
        ? `lock ${l.name} is yours`
        : `${l.units ?? 1} unit(s) of ${l.name}`,
  );
}

export const envName = (name: string) =>
  name.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
