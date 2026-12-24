import fs from "node:fs";
import path from "node:path";

/**
 * 页面按路径订文件变化（插件接口 3.1，adr-034 补记）：路径是运行时才知道的（工作区插件的项目目录、
 * git 目录），清单的触发器写不进去。页面说要听哪几处，宿主替它 fs.watch，有变化合一批只推给这个页面；
 * 页面关了、换了一组就停。插件进程不用为了盯文件一直活着。
 */

const MAX_PATHS = 32;
const MAX_PATH_LEN = 1024;
/** 一批最多报几个路径，多了只说 overflow（装依赖、切分支时一下改几万个） */
const MAX_REPORTED = 200;
const DEBOUNCE_MS = 100;
/** 一批变化最多攒多久：一直有东西在写的目录永远等不到「安静下来」，攒到这么久就先报一次（倍数是相对去抖时间的） */
const MAX_WAIT_FACTOR = 10;

/** 页面给的路径：绝对路径、不太多不太长；坏的整份不收 */
export function readWatchPaths(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_PATHS) return undefined;
  const out: string[] = [];
  for (const p of raw) {
    if (
      typeof p !== "string" ||
      p.length === 0 ||
      p.length > MAX_PATH_LEN ||
      p.includes("\0") ||
      !path.isAbsolute(p)
    )
      return undefined;
    out.push(path.normalize(p));
  }
  return [...new Set(out)];
}

interface Watch {
  watchers: fs.FSWatcher[];
  /** 这一批变化是从什么时候开始攒的 */
  since?: number;
  changed: Set<string>;
  overflow: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

export class PathWatch {
  private readonly watches = new Map<string, Watch>();

  private readonly report: (
    id: string,
    frame: string,
    batch: { paths: string[]; overflow: boolean },
  ) => void;
  private readonly debounceMs: number;

  /** report：一批变化（这个插件、这个页面、变了的绝对路径、是不是多到没列全） */
  constructor(
    report: (
      id: string,
      frame: string,
      batch: { paths: string[]; overflow: boolean },
    ) => void,
    debounceMs = DEBOUNCE_MS,
  ) {
    this.report = report;
    this.debounceMs = debounceMs;
  }

  /** 这个页面要听这几处（换掉上一组；空数组是不听了）。回真听上的个数（不存在的路径听不上） */
  set(id: string, frame: string, paths: readonly string[]): number {
    this.stop(id, frame);
    if (paths.length === 0) return 0;
    const w: Watch = { watchers: [], changed: new Set(), overflow: false };
    const key = `${id}\n${frame}`;
    for (const root of paths) {
      try {
        const watcher = fs.watch(root, { recursive: true }, (_e, name) => {
          const full = name ? path.join(root, name.toString()) : root;
          if (w.changed.size < MAX_REPORTED) w.changed.add(full);
          else w.overflow = true;
          clearTimeout(w.timer);
          const now = Date.now();
          w.since ??= now;
          const left = this.debounceMs * MAX_WAIT_FACTOR - (now - w.since);
          w.timer = setTimeout(
            () => {
              const batch = { paths: [...w.changed], overflow: w.overflow };
              w.changed.clear();
              w.overflow = false;
              delete w.since;
              if (this.watches.get(key) === w) this.report(id, frame, batch);
            },
            Math.max(0, Math.min(this.debounceMs, left)),
          );
        });
        watcher.on("error", () => watcher.close());
        w.watchers.push(watcher);
      } catch {
        // 不存在、没权限：这一处听不上，回的个数里少一个
      }
    }
    this.watches.set(key, w);
    return w.watchers.length;
  }

  /** 页面关了 */
  stop(id: string, frame: string): void {
    const key = `${id}\n${frame}`;
    const w = this.watches.get(key);
    if (!w) return;
    clearTimeout(w.timer);
    for (const x of w.watchers) x.close();
    this.watches.delete(key);
  }

  /** 插件停了：它的页面都不听了 */
  forget(id: string): void {
    for (const key of [...this.watches.keys()])
      if (key.startsWith(`${id}\n`)) {
        const [, frame = ""] = key.split("\n");
        this.stop(id, frame);
      }
  }

  stopAll(): void {
    for (const key of [...this.watches.keys()]) {
      const [id = "", frame = ""] = key.split("\n");
      this.stop(id, frame);
    }
  }
}
