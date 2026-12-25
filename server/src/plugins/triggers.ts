import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginTrigger } from "../contract/plugins/commands.ts";
import type { Presence } from "./presence.ts";

/**
 * 触发器（插件接口 3.0，adr-034 §2.4）：宿主替插件「听」，到时候跑它清单里写的命令。
 * 写了 visible 的只在那些组件露着时才听，露出来那一刻先跑一次；藏起来就停（定时器、正在播放、路径监听都撤）。
 * 同一个触发器上一次还没跑完就不叠：记一笔，跑完再补一次。
 */

export interface TriggerDeps {
  presence: Presence;
  /** 跑一条命令（宿主起进程、等结果）；错误只记日志 */
  /** background：没写 visible 的（没人看着也跑）：跑完不必保温 */
  run(
    id: string,
    command: string,
    background: boolean,
    params?: unknown,
  ): Promise<unknown>;
  /** 正在播放：订一份，回退订 */
  media?(): { subscribe(fn: (s: unknown) => void): () => void } | undefined;
  /**
   * 不带 visible 的定时触发器上次跑在什么时候（存盘）：app 重启不从头计时，过了点的开起来补跑一次。
   * 没给就只在内存里记
   */
  lastRun?: {
    get(key: string): number | undefined;
    set(key: string, at: number): void;
  };
  /** 路径还不存在时隔多久再看（测试里给小的） */
  pathRetryMs?: number;
  log(line: string): void;
}

interface Armed {
  /** 存「上次跑」用的键：插件 + 命令 + 间隔 */
  key: string;
  spec: PluginTrigger;
  active: boolean;
  busy: boolean;
  again: boolean;
  timer?: ReturnType<typeof setInterval>;
  first?: ReturnType<typeof setTimeout>;
  watchers: fs.FSWatcher[];
  /** 路径还不存在时的重试 */
  retries: ReturnType<typeof setTimeout>[];
  debounce?: ReturnType<typeof setTimeout>;
  /** 这一批变化是从什么时候开始攒的 */
  pendingSince?: number;
  mediaOff?: () => void;
  /** 还没告诉插件的：删掉的对话（chatDeleted），攒着一次交 */
  gone: string[];
}

/** 路径里的东西变了，合一批再跑 */
const PATH_DEBOUNCE_MS = 300;
/**
 * 一批变化最多攒多久：去抖只等「安静下来」的话，一直有东西在写的目录（日志、构建、下载）永远安静不下来，
 * 触发器一次都不跑。攒到这么久就先跑一次，后面的变化算下一批
 */
const PATH_MAX_WAIT_MS = 2000;
/** 要听的路径还不存在：隔多久再看一次（只在触发器开着时） */
export const PATH_RETRY_MS = 5_000;
/** 过了点的定时触发器开起来后等多久补跑：别挤在 app 刚启动那一下 */
const CATCH_UP_MS = 30_000;

/** 「上次跑」存在一个 JSON 文件里（plugins/triggers.json）：读坏了当没跑过 */
export function lastRunStore(file: {
  read(): unknown;
  write(value: unknown): void;
}): NonNullable<TriggerDeps["lastRun"]> {
  const raw = file.read();
  const map = new Map<string, number>();
  if (raw && typeof raw === "object" && !Array.isArray(raw))
    for (const [k, v] of Object.entries(raw))
      if (typeof v === "number" && Number.isFinite(v)) map.set(k, v);
  return {
    get: (key) => map.get(key),
    set(key, at) {
      map.set(key, at);
      file.write(Object.fromEntries(map));
    },
  };
}

export function expandHome(p: string): string {
  return p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}

export class Triggers {
  private readonly d: TriggerDeps;
  private readonly armed = new Map<string, Armed[]>();
  private readonly off: () => void;

  constructor(deps: TriggerDeps) {
    this.d = deps;
    this.off = deps.presence.onChange((id) => this.sync(id));
  }

  arm(id: string, specs: readonly PluginTrigger[]): void {
    this.disarm(id);
    if (specs.length === 0) return;
    this.armed.set(
      id,
      specs.map((spec) => ({
        key: `${id}:${spec.command}:${spec.everyMs ?? 0}`,
        spec,
        active: false,
        busy: false,
        again: false,
        watchers: [],
        retries: [],
        gone: [],
      })),
    );
    this.sync(id);
  }

  disarm(id: string): void {
    for (const a of this.armed.get(id) ?? []) this.deactivate(a);
    this.armed.delete(id);
  }

  /** 主人改了这个插件的设置 */
  settingsChanged(id: string): void {
    for (const a of this.armed.get(id) ?? [])
      if (a.spec.settings && a.active) this.fire(id, a);
  }

  /** 主人删了一个对话：命令收 { sessions }；上一次还没跑完就攒着，一个不丢 */
  chatDeleted(session: string): void {
    for (const [id, list] of this.armed)
      for (const a of list)
        if (a.spec.chatDeleted && a.active) {
          a.gone.push(session);
          this.fire(id, a);
        }
  }

  stop(): void {
    this.off();
    for (const id of [...this.armed.keys()]) this.disarm(id);
  }

  /** 按露着的组件开关每个触发器 */
  private sync(id: string): void {
    const list = this.armed.get(id);
    if (!list) return;
    const shown = this.d.presence.widgets(id);
    for (const a of list) {
      const want = !a.spec.visible || a.spec.visible.some((w) => shown.has(w));
      if (want && !a.active) this.activate(id, a);
      else if (!want && a.active) this.deactivate(a);
    }
  }

  private activate(id: string, a: Armed): void {
    a.active = true;
    const s = a.spec;
    if (s.everyMs !== undefined) {
      const every = s.everyMs;
      const start = () => {
        a.timer = setInterval(() => this.fire(id, a), every);
        a.timer.unref?.();
      };
      // 带 visible 的露出来就先跑了，按间隔接着来；不带的按上次跑的时间接上，过了点的稍后补一次
      if (s.visible) start();
      else {
        const now = Date.now();
        const last = this.d.lastRun?.get(a.key);
        if (last === undefined) this.d.lastRun?.set(a.key, now);
        const due = last === undefined ? now + every : last + every;
        a.first = setTimeout(
          () => {
            this.fire(id, a);
            start();
          },
          Math.max(due - now, last === undefined ? 0 : CATCH_UP_MS),
        );
        a.first.unref?.();
      }
    }
    if (s.media) {
      a.mediaOff = this.d.media?.()?.subscribe(() => this.fire(id, a));
    }
    for (const p of s.paths ?? []) this.watchPath(id, a, expandHome(p), false);
    // 露出来那一刻先补一次（组件内容在藏着时没更新）
    if (s.visible) this.fire(id, a);
  }

  /**
   * 听一个路径。还不存在（浏览器管家的 ~/.agent-browser 没建出来）、听着听着被删了：开着时隔几秒再试，
   * 等它出现了先跑一次（这期间的变化没听到）
   */
  private watchPath(id: string, a: Armed, dir: string, late: boolean): void {
    if (!a.active) return;
    const retry = () => {
      if (!a.active) return;
      const t = setTimeout(() => {
        a.retries = a.retries.filter((x) => x !== t);
        this.watchPath(id, a, dir, true);
      }, this.d.pathRetryMs ?? PATH_RETRY_MS);
      t.unref?.();
      a.retries.push(t);
    };
    try {
      const w = fs.watch(dir, { recursive: true }, () => {
        clearTimeout(a.debounce);
        const now = Date.now();
        a.pendingSince ??= now;
        const left = PATH_MAX_WAIT_MS - (now - a.pendingSince);
        a.debounce = setTimeout(
          () => {
            delete a.pendingSince;
            this.fire(id, a);
          },
          Math.max(0, Math.min(PATH_DEBOUNCE_MS, left)),
        );
      });
      w.on("error", () => {
        w.close();
        a.watchers = a.watchers.filter((x) => x !== w);
        retry();
      });
      a.watchers.push(w);
      if (late) this.fire(id, a);
    } catch {
      retry();
    }
  }

  private deactivate(a: Armed): void {
    for (const t of a.retries.splice(0)) clearTimeout(t);
    a.active = false;
    clearTimeout(a.first);
    a.first = undefined;
    clearInterval(a.timer);
    a.timer = undefined;
    clearTimeout(a.debounce);
    a.mediaOff?.();
    a.mediaOff = undefined;
    for (const w of a.watchers.splice(0)) w.close();
  }

  private fire(id: string, a: Armed): void {
    if (!a.active) return;
    if (a.busy) {
      a.again = true;
      return;
    }
    a.busy = true;
    if (a.spec.everyMs !== undefined && !a.spec.visible)
      this.d.lastRun?.set(a.key, Date.now());
    const gone = a.gone.splice(0);
    this.d
      .run(
        id,
        a.spec.command,
        !a.spec.visible,
        gone.length > 0 ? { sessions: gone } : undefined,
      )
      .catch((err: unknown) =>
        this.d.log(
          `[plugin ${id}] trigger ${a.spec.command}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
      .finally(() => {
        a.busy = false;
        if (a.again) {
          a.again = false;
          this.fire(id, a);
        }
      });
  }
}
