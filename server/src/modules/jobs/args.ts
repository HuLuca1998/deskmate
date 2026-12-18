import { TIERS } from "../../contract/jobs.ts";
import type { Acceptance, Charter, Perms, ResourceAsk } from "./model.ts";

/** 管理者工具的入参：逐项检查、给默认值（硬规矩 4） */

export type Out = { ok: unknown } | { error: string };

export const fail = (
  code: string,
  message: string,
  details?: unknown,
): Out => ({
  error: JSON.stringify({
    error: { code, message, ...(details === undefined ? {} : { details }) },
  }),
});
export const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export const num = (v: unknown, lo: number, hi: number, d: number) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.min(hi, Math.max(lo, Math.round(v)))
    : d;
export const strs = (v: unknown, max = 50, len = 1000) =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === "string" && x.trim() !== "")
        .map((x) => x.trim().slice(0, len))
        .slice(0, max)
    : [];
export const rec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

export function readPerms(raw: Record<string, unknown>): Perms {
  return {
    tier: TIERS.find((t) => t === raw.tier) ?? "auto",
    write: strs(raw.write, 50, 4000).length ? strs(raw.write, 50, 4000) : ["."],
    network: raw.network !== false,
    browser: raw.browser === true,
    commit:
      raw.commit === "system" || raw.commit === "no" ? raw.commit : "agent",
    push: raw.push === true,
    denyCommands: strs(raw.deny_commands, 50, 200),
  };
}

export function readCharter(
  raw: Record<string, unknown>,
  task: string,
): Charter | undefined {
  if (Object.keys(raw).length === 0)
    return {
      doneWhen: [],
      scope: [],
      decide: [],
      tellAfter: [],
      askFirst: [],
      language: /[\u4e00-\u9fff]/.test(task) ? "zh" : "en",
    };
  return {
    ...(str(raw.goal) ? { goal: str(raw.goal).slice(0, 4000) } : {}),
    doneWhen: strs(raw.done_when),
    scope: strs(raw.scope),
    decide: strs(raw.decide, 30, 400),
    tellAfter: strs(raw.tell_after, 30, 400),
    askFirst: strs(raw.ask_first, 30, 400),
    language:
      raw.language === "zh" || raw.language === "en"
        ? raw.language
        : /[\u4e00-\u9fff]/.test(task)
          ? "zh"
          : "en",
  };
}

export function readAcceptance(
  raw: Record<string, unknown>,
): Acceptance | undefined {
  const checks = (Array.isArray(raw.checks) ? raw.checks : [])
    .map(rec)
    .filter((c) => str(c.cmd))
    .slice(0, 20)
    .map((c, i) => ({
      name: (str(c.name) || `check${i + 1}`).slice(0, 64),
      cmd: str(c.cmd).slice(0, 4000),
      ...(str(c.on) ? { on: str(c.on).slice(0, 64) } : {}),
      baseline: c.baseline === true,
      timeoutS: num(c.timeout_s, 10, 4 * 3600, 30 * 60),
    }));
  const items = strs(raw.items, 100, 200);
  if (!checks.length && !items.length && raw.require_commit !== true)
    return undefined;
  return {
    checks,
    items,
    requireCommit: raw.require_commit === true,
    autoContinue: num(raw.auto_continue, 0, 2, 0),
  };
}

export function readResources(
  raw: Record<string, unknown>,
): ResourceAsk | undefined {
  const pools = (Array.isArray(raw.pools) ? raw.pools : [])
    .map(rec)
    .filter((p) => str(p.pool))
    .slice(0, 20)
    .map((p) => ({
      pool: str(p.pool).slice(0, 64),
      units: num(p.units, 1, 1000, 1),
    }));
  const locks = strs(raw.locks, 20, 120);
  const numbered = strs(raw.numbered, 20, 64);
  if (!pools.length && !locks.length && !numbered.length) return undefined;
  return { pools, locks, numbered, when: raw.when === "job" ? "job" : "turn" };
}
