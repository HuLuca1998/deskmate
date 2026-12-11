import type { AppInfo } from "../../contract/checks.ts";
import type { ProcessView } from "../../contract/processes.ts";
import { processStats } from "../../supervisor/stats.ts";
import type { ChildInfo } from "../../supervisor/supervisor.ts";

/** 主人是谁、app 是哪一版、起着哪些进程。取值的办法由入口交进来（os、electron 的 app），这里不认识它们 */
export class AppService {
  private readonly read: () => AppInfo;
  private readonly children: () => ChildInfo[];
  private readonly startedAt = Date.now() - Math.round(process.uptime() * 1000);

  constructor(read: () => AppInfo, children: () => ChildInfo[] = () => []) {
    this.read = read;
    this.children = children;
  }

  info(): AppInfo {
    return this.read();
  }

  /** 本体加经看护器起的子进程（含最近退掉的几个）；内存和 CPU 是这一刻量的 */
  async processes(): Promise<{ processes: ProcessView[] }> {
    const list: ProcessView[] = [
      {
        key: "core",
        kind: "core",
        pid: process.pid,
        state: "running",
        startedAt: this.startedAt,
      },
      ...this.children().map((c) => ({
        key: c.key,
        kind: c.kind,
        ...(c.pid ? { pid: c.pid } : {}),
        state: c.state,
        startedAt: c.startedAt,
        ...(c.exitedAt ? { exitedAt: c.exitedAt } : {}),
        ...(c.exit ? { exit: c.exit } : {}),
        ...(c.stderrTail ? { stderrTail: c.stderrTail } : {}),
      })),
    ];
    const live = list.filter((p) => p.pid && p.state !== "exited");
    const stats = await processStats(live.map((p) => p.pid as number));
    for (const p of live) Object.assign(p, stats.get(p.pid as number) ?? {});
    return { processes: list };
  }
}
