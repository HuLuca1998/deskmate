import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isMissingProcess, readStartTime } from "./reap.ts";

/** 由看护器起的三类进程。 */
export type ChildKind = "agent" | "mcp" | "plugin";
/** 一次子进程运行的生命周期。 */
export type ChildState = "starting" | "running" | "stopping" | "exited";
/** 起一个独立进程组所需的参数。 */
export interface ChildSpec {
  key: string;
  kind: ChildKind;
  command: string;
  args: readonly string[];
  env: Record<string, string>;
  cwd?: string;
}
/** 供查询和推送使用的运行快照。 */
export interface ChildInfo {
  key: string;
  kind: ChildKind;
  pid: number | undefined;
  state: ChildState;
  startedAt: number;
  exitedAt?: number;
  exit?: string;
  stderrTail: string;
}
/** 调用方持有的进程和生命周期操作。 */
export interface SupervisedChild {
  proc: ChildProcess;
  info(): ChildInfo;
  stop(graceMs?: number): Promise<void>;
  onExit(cb: (detail: string) => void): void;
}

class ManagedChild implements SupervisedChild {
  readonly proc;
  started: Promise<string> = Promise.resolve("");
  private readonly snapshot: ChildInfo;
  private readonly exited: Promise<void>;
  private readonly exitCallbacks: ((detail: string) => void)[] = [];
  private detail: string | undefined;
  private stopping: Promise<void> | undefined;
  private forced = false;

  constructor(spec: ChildSpec, started: () => void, exited: () => void) {
    const proc = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc = proc;
    this.snapshot = {
      key: spec.key,
      kind: spec.kind,
      pid: proc.pid,
      state: "starting",
      startedAt: Date.now(),
      stderrTail: "",
    };
    proc.stdin.on("error", () => {
      // 子进程退出和写入之间有竞态，调用方也可以在流上处理写入错误。
    });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk: string) => {
      this.snapshot.stderrTail = (this.snapshot.stderrTail + chunk)
        .slice(-64 * 1024)
        .split("\n")
        .slice(chunk.endsWith("\n") ? -21 : -20)
        .join("\n");
    });
    proc.once("spawn", () => {
      if (this.snapshot.state === "starting") this.snapshot.state = "running";
      started();
    });
    this.exited = new Promise((resolve) => {
      const finish = (reason: string) => {
        if (this.detail !== undefined) return;
        const tail = this.snapshot.stderrTail.trimEnd();
        this.detail = tail.split("\n").slice(-4).join("\n") || reason;
        this.snapshot.state = "exited";
        this.snapshot.exitedAt = Date.now();
        this.snapshot.exit = reason;
        resolve();
        exited();
        for (const cb of this.exitCallbacks.splice(0)) cb(this.detail);
      };
      proc.on("error", (err) => finish(err.message));
      proc.once("exit", (code, signal) => {
        finish(`exit ${code ?? signal}`);
        // 自己退的（崩了）：组里它起的进程（插件起的浏览器、MCP 派生的进程）不会跟着走，
        // run 文件又随即删掉这一条、下次启动也清不到——这里整组收掉。组还在时 pid 不会被复用
        if (!this.stopping && !this.forced) this.reapGroup();
      });
    });
  }

  info(): ChildInfo {
    return { ...this.snapshot, stderrTail: this.snapshot.stderrTail.trimEnd() };
  }

  onExit(cb: (detail: string) => void): void {
    if (this.detail === undefined) this.exitCallbacks.push(cb);
    else cb(this.detail);
  }

  stop(graceMs = 3000): Promise<void> {
    if (this.stopping) return this.stopping;
    if (this.snapshot.state === "exited") return this.exited;
    this.snapshot.state = "stopping";
    this.stopping = this.stopGroup(graceMs).finally(() => {
      this.stopping = undefined;
    });
    return this.stopping;
  }

  stopped(): Promise<void> {
    return this.stopping ?? this.exited;
  }

  replace(): void {
    if (this.snapshot.state === "exited" && !this.stopping) return;
    // spawn 同步交出新进程的管道，同名替换在起新进程前强制停旧组。
    if (
      this.snapshot.state !== "stopping" &&
      this.snapshot.state !== "exited"
    ) {
      this.snapshot.state = "stopping";
      this.signal("SIGTERM");
    }
    this.signal("SIGKILL");
    this.forced = true;
  }

  private signal(signal: NodeJS.Signals | 0): boolean {
    if (!this.proc.pid) return false;
    try {
      process.kill(-this.proc.pid, signal);
      return true;
    } catch (err) {
      // macOS：组里只剩还没回收的僵尸时，对整组发信号回 EPERM 而不是 ESRCH——当没有活的了，接着等 exit
      if (
        isMissingProcess(err) ||
        (err as NodeJS.ErrnoException).code === "EPERM"
      )
        return false;
      throw err;
    }
  }

  /** 领头的已经没了：给剩下的发 SIGTERM，1 秒后还在就 SIGKILL */
  private reapGroup(): void {
    if (!this.signal("SIGTERM")) return;
    setTimeout(() => this.signal("SIGKILL"), 1000).unref();
  }

  private async stopGroup(graceMs: number): Promise<void> {
    const deadline = performance.now() + graceMs;
    if (this.signal("SIGTERM")) {
      // 父进程先退时，组里的孙进程仍可能在跑。
      while (!this.forced && this.signal(0)) {
        const remaining = deadline - performance.now();
        if (remaining <= 0) {
          this.signal("SIGKILL");
          break;
        }
        await delay(Math.min(remaining, 20));
      }
    }
    await this.exited;
  }
}

/** 统一登记、停止子进程，并为下次启动保留清理记录。 */
export class Supervisor {
  private readonly active = new Map<string, ManagedChild>();
  private readonly children = new Set<ManagedChild>();
  private readonly history: ChildInfo[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly runFile: string | undefined;
  private readonly log: ((line: string) => void) | undefined;
  private writeTimer: ReturnType<typeof setTimeout> | undefined;
  private writes = Promise.resolve();

  constructor(opts: { runFile?: string; log?: (line: string) => void }) {
    this.runFile = opts.runFile;
    this.log = opts.log;
  }

  spawn(spec: ChildSpec): SupervisedChild {
    this.active.get(spec.key)?.replace();
    const child = new ManagedChild(
      spec,
      () => {
        const pid = child.proc.pid;
        if (this.runFile && pid !== undefined)
          child.started = readStartTime(pid);
        this.changed();
      },
      () => {
        const remove = () => {
          if (this.active.get(spec.key) === child) this.active.delete(spec.key);
          this.children.delete(child);
        };
        void child.stopped().then(remove, remove);
        this.history.push(child.info());
        if (this.history.length > 50) this.history.shift();
        this.changed();
      },
    );
    this.active.set(spec.key, child);
    this.children.add(child);
    return child;
  }

  list(): ChildInfo[] {
    return [
      ...[...this.children]
        .map((child) => child.info())
        .filter((info) => info.state !== "exited"),
      ...this.history.map((info) => ({ ...info })),
    ];
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async stopAll(graceMs = 3000): Promise<void> {
    await Promise.all([...this.children].map((child) => child.stop(graceMs)));
    await this.flush();
  }

  private changed(): void {
    if (this.runFile && !this.writeTimer) {
      this.writeTimer = setTimeout(() => void this.flush(), 50);
    }
    for (const cb of this.listeners) cb();
  }

  private flush(): Promise<void> {
    const runFile = this.runFile;
    if (!runFile || !this.writeTimer) return this.writes;
    clearTimeout(this.writeTimer);
    this.writeTimer = undefined;
    this.writes = this.writes
      .then(() => this.writeRunFile(runFile))
      .catch((err: unknown) => {
        this.log?.(`write ${runFile}: ${String(err)}`);
      });
    return this.writes;
  }

  private async writeRunFile(runFile: string): Promise<void> {
    const entries = await Promise.all(
      [...this.children].map(async (child) => ({
        child,
        started: await child.started,
      })),
    );
    const children = entries.flatMap(({ child, started }) => {
      const { key, pid, state } = child.info();
      return pid !== undefined && (state === "running" || state === "stopping")
        ? [{ key, pid, started }]
        : [];
    });
    const tmp = `${runFile}.tmp`;
    await mkdir(dirname(runFile), { recursive: true });
    await writeFile(
      tmp,
      JSON.stringify({ version: 1, owner: process.pid, children }),
    );
    await rename(tmp, runFile);
  }
}
