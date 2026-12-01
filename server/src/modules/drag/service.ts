import {
  contains,
  type DragOver,
  type DragState,
  type DragUpdate,
} from "../../contract/drag.ts";
import type { Rect } from "../../contract/island.ts";
import type { EventHub } from "../../http/events-hub.ts";

/** 松手后影子层再留多久（影子淡出、首页的组件落位） */
export const RELEASE_MS = 200;
/** 拖着一直没有新位置报来：当作丢了，自己收场（05-electron §2：影子层拖着不动 10 秒） */
export const STALL_MS = 10_000;

/**
 * 跨窗口拖组件（contract/drag.ts）：收组件库报来的位置，判断在首页、岛上还是别处，推 drag.changed；
 * 管影子层什么时候露、什么时候藏。影子层盖满整屏、永远穿透（windows/overlay-window.ts），
 * 所以这里只管藏得及时：松手 0.2 秒藏，没了消息 10 秒藏。
 */
export class DragService {
  private readonly events: EventHub;
  private readonly deps: {
    layer: { show(): void; hide(): void };
    /** 岛展开的面板在屏幕上的哪（编辑时岛一直展开） */
    islandPanel(): Rect | undefined;
    /** 客户端窗口在屏幕上的哪；藏着是 undefined */
    clientBounds(): Rect | undefined;
  };
  private active: DragState | undefined;
  /** 这一次拖动处理到第几次报告了 */
  private lastSeq = -1;
  private homeScale = 1;
  private release: ReturnType<typeof setTimeout> | undefined;
  private stall: ReturnType<typeof setTimeout> | undefined;

  constructor(events: EventHub, deps: DragService["deps"]) {
    this.events = events;
    this.deps = deps;
  }

  /** 首页报它现在缩放的倍数（夹在 0.1～3） */
  reportScale(scale: number): void {
    this.homeScale = Math.min(3, Math.max(0.1, scale));
  }

  update(u: DragUpdate): DragState | null {
    // 没开始就报来的移动、松手：丢掉（比如上一次已经被看门狗收了）
    if (u.phase !== "start" && !this.active) return null;
    if (u.phase === "start") this.lastSeq = -1;
    // 后发先到的旧移动：丢掉，免得影子往回跳（开始、松手、取消不丢）
    if (u.phase === "move" && u.seq !== undefined && u.seq <= this.lastSeq)
      return this.active ?? null;
    if (u.seq !== undefined) this.lastSeq = Math.max(this.lastSeq, u.seq);
    const state: DragState = {
      ...u,
      over: this.over(u.x, u.y),
      homeScale: this.homeScale,
    };
    clearTimeout(this.release);
    clearTimeout(this.stall);
    if (u.phase === "start") this.deps.layer.show();
    if (u.phase === "end" || u.phase === "cancel") {
      this.active = undefined;
      this.release = setTimeout(() => this.deps.layer.hide(), RELEASE_MS);
    } else {
      this.active = state;
      this.stall = setTimeout(() => this.giveUp(), STALL_MS);
    }
    this.events.publish("drag.changed", state);
    return state;
  }

  stop(): void {
    clearTimeout(this.release);
    clearTimeout(this.stall);
  }

  private over(x: number, y: number): DragOver {
    const island = this.deps.islandPanel();
    if (island && contains(island, x, y)) return "island";
    const client = this.deps.clientBounds();
    if (client && contains(client, x, y)) return "home";
    return "free";
  }

  private giveUp(): void {
    const last = this.active;
    if (!last) return;
    this.update({ ...last, phase: "cancel" });
  }
}
