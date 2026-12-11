import { execFile } from "node:child_process";

/** ps 的累计 CPU 时间（[[天-]时:]分:秒.百分秒）换成毫秒；认不出回 undefined */
export function parseCpuTime(text: string): number | undefined {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(text.trim());
  if (!m) return undefined;
  const [, d = "0", h = "0", min = "0", s = "0"] = m;
  return Math.round(
    (((Number(d) * 24 + Number(h)) * 60 + Number(min)) * 60 + Number(s)) * 1000,
  );
}

/** 一次 ps 量一批进程的内存（KB）和累计 CPU（毫秒）；量不到的不在结果里 */
export function processStats(
  pids: number[],
): Promise<Map<number, { rssKb: number; cpuMs: number }>> {
  const out = new Map<number, { rssKb: number; cpuMs: number }>();
  if (pids.length === 0) return Promise.resolve(out);
  return new Promise((resolve) => {
    execFile(
      "ps",
      ["-o", "pid=,rss=,time=", "-p", pids.join(",")],
      { timeout: 3000 },
      (_err, stdout) => {
        // ps 有进程不在了时退出码非零，但在的那些照样打出来
        for (const line of String(stdout ?? "").split("\n")) {
          const [pid, rss, time] = line.trim().split(/\s+/);
          const cpuMs = parseCpuTime(time ?? "");
          if (pid && rss && cpuMs !== undefined)
            out.set(Number(pid), { rssKb: Number(rss), cpuMs });
        }
        resolve(out);
      },
    );
  });
}
