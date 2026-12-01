import type { EventHub } from "../../http/events-hub.ts";

/** 小窗口怎么开、关、叫到前面：由 windows/pin-window.ts 交进来，service 不碰 Electron */
export interface PinWindows {
  /** 开一个只画这个面板的置顶小窗口；窗口没了（主人关掉、放回去）时调 onGone */
  open(panel: string, onGone: () => void): void;
  close(panel: string): void;
  focus(panel: string): void;
}

/**
 * 固定到桌面（product.md 第 42、59 条）：把一个面板拿出来，成为置顶在桌面上的小窗口；
 * 放回去或关掉小窗口，面板回到客户端里。哪些固定着，变了就推 pins.changed。
 * 只在这次运行里记着，重启后都回到客户端里。
 */
export class PinService {
  private readonly events: EventHub;
  private readonly windows: PinWindows;
  private readonly pinned = new Set<string>();

  constructor(events: EventHub, windows: PinWindows) {
    this.events = events;
    this.windows = windows;
  }

  list(): { panels: string[] } {
    return { panels: [...this.pinned] };
  }

  /** 已经固定着的再点一次：把那个小窗口叫到前面 */
  pin(panel: string): { panels: string[] } {
    if (this.pinned.has(panel)) {
      this.windows.focus(panel);
      return this.list();
    }
    this.pinned.add(panel);
    this.windows.open(panel, () => this.gone(panel));
    this.changed();
    return this.list();
  }

  unpin(panel: string): { panels: string[] } {
    // 关窗口会走到 gone()，那里删记录、发推送
    if (this.pinned.has(panel)) this.windows.close(panel);
    return this.list();
  }

  private gone(panel: string): void {
    if (!this.pinned.delete(panel)) return;
    this.changed();
  }

  private changed(): void {
    this.events.publish("pins.changed", this.list());
  }
}
