import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Runner } from "../../contract/jobs.ts";
import type { Acceptance, Job, Report } from "./model.ts";
import { type Ran, runShell, withBaseTree } from "./sys.ts";

/**
 * 验收（adr-036 §10.2）：Deskmate 自己在它的工作区里跑完成标准里的命令，看退出码，不信它说的「测过了」。
 * 要了 baseline 的，同一条命令在基线提交上也跑一次（按「提交 + 命令」缓存），分得清它引入的回归和本来就有的失败。
 * 另查：清单里每条都有交代、标 done 的证据路径在、要求提交的没留下没提交的改动。
 */

export interface CheckResult {
  name: string;
  cmd: string;
  on?: string;
  exit: number;
  tookS: number;
  tail: string;
  baseline?: { sha: string; exit: number };
  verdict: "pass" | "fail" | "regression" | "pre_existing";
}

export interface Verdict {
  checks: CheckResult[];
  /** 没过的，一条一句（返工时原样发回去） */
  failures: string[];
}

const baseCache = new Map<string, number>();

/** 套上执行机的包装（§11）：{cmd} 换成命令，{workspace} 换成工作区 */
export function wrap(
  cmd: string,
  dir: string,
  on: string | undefined,
  runners: Runner[],
): { cmd: string } | { error: string } {
  if (!on) return { cmd };
  const r = runners.find((x) => x.name === on);
  if (!r) return { error: `unknown runner ${on}` };
  const quoted = `'${cmd.replace(/'/g, `'\\''`)}'`;
  return {
    cmd: r.template
      .replaceAll("{workspace}", dir)
      .replaceAll("{cmd}", quoted)
      .replaceAll("{args}", cmd),
  };
}

export async function accept(opts: {
  job: Job;
  dir: string;
  repo: string;
  base?: string;
  report?: Report;
  uncommitted: number;
  runners: Runner[];
  run?: (cwd: string, cmd: string, ms: number) => Promise<Ran>;
}): Promise<Verdict> {
  const a: Acceptance | undefined = opts.job.acceptance;
  const run = opts.run ?? runShell;
  const failures: string[] = [];
  const checks: CheckResult[] = [];
  if (!a) return { checks, failures };
  for (const c of a.checks) {
    const w = wrap(c.cmd, opts.dir, c.on, opts.runners);
    if ("error" in w) {
      failures.push(`check ${c.name}: ${w.error}`);
      continue;
    }
    const got = await run(opts.dir, w.cmd, c.timeoutS * 1000);
    let baseline: CheckResult["baseline"];
    if (got.exit !== 0 && c.baseline && opts.base) {
      const key = `${opts.base}\0${c.cmd}\0${c.on ?? ""}`;
      let exit = baseCache.get(key);
      if (exit === undefined) {
        const tmp = path.join(
          fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-base-")),
          "tree",
        );
        const b = await withBaseTree(opts.repo, opts.base, tmp, async (d) => {
          const bw = wrap(c.cmd, d, c.on, opts.runners);
          return "error" in bw ? undefined : run(d, bw.cmd, c.timeoutS * 1000);
        });
        fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
        if (b) {
          exit = b.exit;
          baseCache.set(key, exit);
        }
      }
      if (exit !== undefined) baseline = { sha: opts.base.slice(0, 12), exit };
    }
    const verdict: CheckResult["verdict"] =
      got.exit === 0
        ? "pass"
        : baseline === undefined
          ? "fail"
          : baseline.exit === 0
            ? "regression"
            : // 基线是在一个干净的检出里跑的（没有 node_modules、构建产物、.env）：超时、不能执行、找不到命令
              // 说明它在那里根本跑不起来，不是「本来就失败」。当成没过，不替这次改动担保
              [124, 126, 127].includes(baseline.exit)
              ? "fail"
              : "pre_existing";
    checks.push({
      name: c.name,
      cmd: c.cmd,
      ...(c.on ? { on: c.on } : {}),
      exit: got.exit,
      tookS: Math.round(got.ms / 1000),
      tail: got.tail.slice(-1500),
      ...(baseline ? { baseline } : {}),
      verdict,
    });
    if (verdict === "fail" || verdict === "regression")
      failures.push(
        `check ${c.name} (${c.cmd}) exited ${got.exit}${verdict === "regression" ? `; it passes on the base commit, so this is a regression` : ""}. Last output:\n${got.tail.slice(-600)}`,
      );
  }
  const r = opts.report;
  for (const id of a.items) {
    const hit = r?.items.find((i) =>
      i.criterion.toLowerCase().includes(id.toLowerCase()),
    );
    if (!hit) {
      failures.push(`item ${id}: not mentioned in your report`);
      continue;
    }
    if (hit.status === "done") {
      const ev = hit.evidence?.trim();
      const full = ev
        ? path.isAbsolute(ev)
          ? ev
          : path.join(opts.dir, ev)
        : undefined;
      if (!full || !fs.existsSync(full))
        failures.push(
          `item ${id}: marked done but its evidence ${ev ? `(${ev}) does not exist` : "is missing"}`,
        );
    }
  }
  if (a.requireCommit && opts.uncommitted > 0)
    failures.push(`${opts.uncommitted} file(s) are not committed`);
  return { checks, failures };
}
