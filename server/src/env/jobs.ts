import { spawn } from "node:child_process";
import type { JobAction, JobView, ToolId } from "../contract/environment.ts";

/**
 * 安装和更新的调度（adr-018 §4）：依赖没好的等着；Homebrew 有全局锁，它的几项排一条队；
 * 别的一起跑。一项失败只拖住依赖它的项。每项留最后 4 KB 的输出，能单独取消。
 */

const LOG_KEEP = 4096;
/** 输出最多这么久推一次；状态变了马上推 */
const LOG_PUSH_MS = 250;

export interface JobContext {
  log(chunk: string): void;
  signal: AbortSignal;
}

export interface JobSpec {
  id: string;
  tool: ToolId;
  action: JobAction;
  /** 给主人看的那一行 */
  command: string;
  after: string[];
  /** 更新的是哪一份（真实路径）：界面在那一行上转圈 */
  copy?: string;
  /** 同一条队里的一个接一个跑（brew 整体一条；npm 按装进哪个前缀分） */
  lane?: string;
  run(ctx: JobContext): Promise<void>;
}

interface Job {
  spec: JobSpec;
  view: JobView;
  abort: AbortController;
}

export class JobRunner {
  private jobs: Job[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  private readonly onChange: () => void;
  /** 一批里有项做完（成功或失败）：重扫环境 */
  private readonly onFinished: (job: JobView) => void;

  constructor(onChange: () => void, onFinished: (job: JobView) => void) {
    this.onChange = onChange;
    this.onFinished = onFinished;
  }

  views(): JobView[] {
    return this.jobs.map((j) => j.view);
  }

  busy(): boolean {
    return this.jobs.some(
      (j) => j.view.state === "queued" || j.view.state === "running",
    );
  }

  /**
   * 开一批：上一批做完了的清掉，还在跑的留着，和新的一起并发跑（主人可以接连点好几个更新）。
   * 同一项、同一份已经在装或在更新的不再开第二个（同一个目录同时跑两次 npm 会互相弄坏），
   * 新批里等它的改成等正在跑的那个
   */
  start(specs: JobSpec[]): void {
    this.jobs = this.jobs.filter(
      (j) => j.view.state === "queued" || j.view.state === "running",
    );
    const key = (s: JobSpec) => `${s.tool}:${s.action}:${s.copy ?? ""}`;
    const running = new Map(this.jobs.map((j) => [key(j.spec), j.spec.id]));
    const same = new Map<string, string>();
    for (const raw of specs) {
      const existing = running.get(key(raw));
      if (existing) {
        same.set(raw.id, existing);
        continue;
      }
      const spec = { ...raw, after: raw.after.map((id) => same.get(id) ?? id) };
      this.jobs.push({
        spec,
        abort: new AbortController(),
        view: {
          id: spec.id,
          tool: spec.tool,
          action: spec.action,
          command: spec.command,
          ...(spec.copy ? { copy: spec.copy } : {}),
          state: "queued",
          log: "",
          after: spec.after,
        },
      });
    }
    this.pump();
    this.onChange();
  }

  cancel(id: string): boolean {
    const job = this.jobs.find((j) => j.view.id === id);
    if (!job || (job.view.state !== "queued" && job.view.state !== "running"))
      return false;
    job.abort.abort();
    if (job.view.state === "queued") this.settle(job, "cancelled");
    return true;
  }

  private stateOf(id: string) {
    return this.jobs.find((j) => j.view.id === id)?.view.state;
  }

  private pump(): void {
    for (const job of this.jobs) {
      if (job.view.state !== "queued") continue;
      const deps = job.spec.after.map((id) => this.stateOf(id));
      if (deps.some((s) => s === "failed" || s === "cancelled")) {
        this.settle(job, "cancelled", "dependency");
        continue;
      }
      if (deps.some((s) => s !== "done" && s !== undefined)) continue;
      const lane = job.spec.lane;
      if (
        lane &&
        this.jobs.some(
          (j) => j.spec.lane === lane && j.view.state === "running",
        )
      )
        continue;
      this.launch(job);
    }
  }

  private launch(job: Job): void {
    job.view = { ...job.view, state: "running" };
    const log = (chunk: string) => {
      job.view = { ...job.view, log: (job.view.log + chunk).slice(-LOG_KEEP) };
      this.later();
    };
    job.spec
      .run({ log, signal: job.abort.signal })
      .then(() =>
        this.settle(job, job.abort.signal.aborted ? "cancelled" : "done"),
      )
      .catch((err: unknown) =>
        this.settle(
          job,
          job.abort.signal.aborted ? "cancelled" : "failed",
          err instanceof Error ? err.message : String(err),
        ),
      );
  }

  private settle(job: Job, state: JobView["state"], error?: string): void {
    // 记进 main.log：装、更新出了事能事后查（失败时带上原因）
    console.log(
      `env job ${job.view.tool} ${job.view.action} ${state}`,
      error ? error.slice(0, 500) : "",
    );
    job.view = {
      ...job.view,
      state,
      ...(error ? { error: error.slice(0, 2000) } : {}),
    };
    this.onFinished(job.view);
    this.pump();
    this.now();
  }

  private later(): void {
    this.timer ??= setTimeout(() => this.now(), LOG_PUSH_MS);
  }

  private now(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.onChange();
  }
}

/**
 * 跑一条命令，输出接到日志里；退出码不是 0 就算失败。
 * 测试态（core 以 mode=test 起，adr-030 §5）不跑：brew、npm、xcode-select 会改主人的系统，记一行就算失败
 */
export function runCommand(
  file: string,
  args: string[],
  opts: { env: Record<string, string>; ctx: JobContext; cwd?: string },
): Promise<void> {
  if (process.env.DESKMATE_MODE === "test") {
    opts.ctx.log(`test mode: not running ${file} ${args.join(" ")}\n`);
    return Promise.reject(new Error("test mode: system installs are off"));
  }
  return new Promise((resolve, reject) => {
    const proc = spawn(file, args, {
      env: opts.env,
      cwd: opts.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      signal: opts.ctx.signal,
    });
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", opts.ctx.log);
    proc.stderr.on("data", opts.ctx.log);
    proc.on("error", reject);
    proc.on("close", (code, signal) =>
      code === 0
        ? resolve()
        : reject(new Error(`exit ${code ?? signal ?? ""}`.trim())),
    );
  });
}
