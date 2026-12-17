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
  run(id: string, command: string): Promise<unknown>;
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
  debounce?: ReturnType<typeof setTimeout>;
  mediaOff?: () => void;
}

/** 路径里的东西变了，合一批再跑 */
const PATH_DEBOUNCE_MS = 300;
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
    for (const p of s.paths ?? []) {
      try {
        const w = fs.watch(expandHome(p), { recursive: true }, () => {
          clearTimeout(a.debounce);
          a.debounce = setTimeout(() => this.fire(id, a), PATH_DEBOUNCE_MS);
        });
        w.on("error", () => w.close());
        a.watchers.push(w);
      } catch {
        // 路径还不存在：等下次露出来再试
      }
    }
    // 露出来那一刻先补一次（组件内容在藏着时没更新）
    if (s.visible) this.fire(id, a);
  }

  private deactivate(a: Armed): void {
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
    this.d
      .run(id, a.spec.command)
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
