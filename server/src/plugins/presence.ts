/**
 * 插件的东西有没有人在看（插件接口 3.0，adr-034 §2.4）：页面（菜单页、视图、桌面卡片的 iframe）和
 * 固定样式组件（首页、灵动岛上的格子）各自经父页面报「露着 / 藏着 / 关了」。
 * 触发器按它决定听不听；页面订的正在播放按它退订。界面每 30 秒重报一次，90 秒没报的当关了。
 */

/** 多久不报就当关了 */
const TTL_MS = 90_000;

interface Seen {
  visible: boolean;
  at: number;
  /** 是固定样式组件的格子：组件 id */
  widget?: string;
}

export class Presence {
  private readonly frames = new Map<string, Map<string, Seen>>();
  private readonly listeners = new Set<(id: string) => void>();
  private readonly closed = new Set<(id: string, frame: string) => void>();
  private sweeper: ReturnType<typeof setInterval> | undefined;

  /** 报一次；visible 是 null = 关了 */
  report(
    id: string,
    frame: string,
    visible: boolean | null,
    widget?: string,
  ): void {
    let set = this.frames.get(id);
    if (!set) {
      set = new Map();
      this.frames.set(id, set);
    }
    const before = this.key(id);
    if (visible === null) {
      if (set.delete(frame)) for (const fn of this.closed) fn(id, frame);
    } else
      set.set(frame, {
        visible,
        at: Date.now(),
        ...(widget ? { widget } : {}),
      });
    if (set.size === 0) this.frames.delete(id);
    this.ensureSweeper();
    if (this.key(id) !== before) for (const fn of this.listeners) fn(id);
  }

  /** 这个插件的页面：开着几个、露着几个 */
  pages(id: string): { open: number; visible: number } {
    const all = [...(this.frames.get(id)?.values() ?? [])].filter(
      (f) => !f.widget,
    );
    return {
      open: all.length,
      visible: all.filter((f) => f.visible).length,
    };
  }

  /** 这个插件露着的固定样式组件 */
  widgets(id: string): Set<string> {
    const out = new Set<string>();
    for (const f of this.frames.get(id)?.values() ?? [])
      if (f.widget && f.visible) out.add(f.widget);
    return out;
  }

  /** 这个页面还开着没有 */
  isOpen(id: string, frame: string): boolean {
    return this.frames.get(id)?.has(frame) ?? false;
  }

  /** 露着的东西变了 */
  onChange(fn: (id: string) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 一个页面关了（或太久没报） */
  onClosed(fn: (id: string, frame: string) => void): () => void {
    this.closed.add(fn);
    return () => this.closed.delete(fn);
  }

  /** 插件停了：它的页面都算关了，不发通知 */
  forget(id: string): void {
    this.frames.delete(id);
  }

  stop(): void {
    clearInterval(this.sweeper);
    this.sweeper = undefined;
  }

  private key(id: string): string {
    const p = this.pages(id);
    return `${p.open}/${p.visible}/${[...this.widgets(id)].sort().join(",")}`;
  }

  /** 太久没报的页面当关了；没有开着的页面就不转 */
  private ensureSweeper(): void {
    if (this.frames.size === 0) {
      this.stop();
      return;
    }
    if (this.sweeper) return;
    this.sweeper = setInterval(() => {
      const now = Date.now();
      for (const [id, set] of this.frames)
        for (const [frame, f] of set)
          if (now - f.at > TTL_MS) this.report(id, frame, null);
    }, 30_000);
    this.sweeper.unref?.();
  }
}
