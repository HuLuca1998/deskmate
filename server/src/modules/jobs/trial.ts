import { fail, type Out, str } from "./args.ts";
import type { Engine } from "./engine.ts";
import { isLive, type Job, type Manager } from "./model.ts";
import { minutes } from "./text.ts";

/**
 * 对照（adr-036 §4.8，product.md 第 129 条）：同一件活派给只差模型的几个角色，trial 填同一个编号。
 * 这里出一张对照表：一行一路，只摆客观数（做完没有、验收、回归、返工、提问、越界、用时、用量、改动）。
 * 蒙眼：每一路都评过分之前，行只叫甲乙丙（A、B、C…），不露角色、agent、模型；全评完或 reveal=true 才揭开。
 */

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function trial(e: Engine, m: Manager, a: Record<string, unknown>): Out {
  const id = str(a.trial);
  const mine = e.store.jobs.filter((j) => j.manager === m.id && j.trial);
  if (!id) {
    // 不带编号：列出有哪些对照、各几路、评完没有
    const ids = [...new Set(mine.map((j) => j.trial as string))];
    return {
      ok: {
        trials: ids.map((t) => {
          const js = mine.filter((j) => j.trial === t);
          return {
            trial: t,
            jobs: js.length,
            running: js.filter((j) => isLive(j.life) || j.life === "queued")
              .length,
            rated: js.filter((j) => j.rating).length,
          };
        }),
      },
    };
  }
  const jobs = mine
    .filter((j) => j.trial === id)
    .sort((x, y) => x.createdAt - y.createdAt);
  if (jobs.length === 0)
    return fail(
      "E_NOT_FOUND",
      `No job of yours has trial ${id}. Pass trial when you call jobs__start.`,
    );
  const allRated = jobs.every((j) => j.rating);
  const reveal = allRated || a.reveal === true;
  const rows = jobs.map((j, i) =>
    row(e, j, LETTERS[i] ?? String(i + 1), reveal),
  );
  return {
    ok: {
      trial: id,
      blind: !reveal,
      note: reveal
        ? allRated
          ? "All rated: identities shown."
          : "Revealed before every job was rated: later scores are not blind."
        : "Rows are blind (A, B, …) until every job is rated. Rate each with jobs__rate using its job id; one run each says little, repeat before concluding.",
      rows,
      ...(jobs.some((j) => isLive(j.life) || j.life === "queued")
        ? {
            still_running: jobs
              .filter((j) => isLive(j.life) || j.life === "queued")
              .map((j) => j.id),
          }
        : {}),
    },
  };
}

function row(e: Engine, j: Job, letter: string, reveal: boolean) {
  const o = j.observed ?? {};
  const checks = (j.checks ?? []).map((c) => String(c.verdict ?? ""));
  const commits = (o.commits as { files?: string[] }[] | undefined) ?? [];
  const files = new Set(commits.flatMap((c) => c.files ?? []));
  const usage = o.usage as { used?: number } | undefined;
  const role = reveal ? e.d.roles.get(j.role) : undefined;
  return {
    row: letter,
    job: j.id,
    state: j.life,
    ...(j.outcome ? { outcome: j.outcome } : {}),
    delivered: j.outcome === "done" || j.outcome === "unverified",
    checks_pass: checks.filter((v) => v === "pass").length,
    checks_fail: checks.filter((v) => v === "fail").length,
    regressions: checks.filter((v) => v === "regression").length,
    pre_existing: checks.filter((v) => v === "pre_existing").length,
    turns: j.turn,
    asks: j.asks.length,
    violations: j.violations.length,
    worked_min: minutes(e.view(j).workedMs),
    ...(usage?.used ? { context_tokens: usage.used } : {}),
    commits: commits.length,
    files_changed: files.size,
    ...(typeof o.diffstat === "string" && o.diffstat
      ? { diffstat: o.diffstat }
      : {}),
    ...(j.rating ? { score: j.rating.score } : {}),
    ...(reveal
      ? {
          role: j.role,
          agent: j.agent,
          ...(role?.chosen && Object.keys(role.chosen).length
            ? { config: role.chosen }
            : {}),
        }
      : {}),
  };
}
