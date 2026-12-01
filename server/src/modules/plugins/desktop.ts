import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { PluginManifest } from "../../contract/plugins/manifest.ts";
import type { EventHub } from "../../http/events-hub.ts";

/** 卡片窗口怎么开、关：由 windows/desktop-card-window.ts 交进来，service 不碰 Electron */
export interface CardWindows {
  /** key 是「插件.卡片」；窗口没了（关掉、插件停了）时调 onGone */
  open(
    key: string,
    plugin: string,
    card: string,
    size: { width: number; height: number },
    onGone: () => void,
  ): void;
  close(key: string): void;
  focus(key: string): void;
}

/**
 * 插件的桌面卡片开着哪些（docs/adr-010-歌词插件.md §5）：清单 contributes.desktop 里声明的小页面，
 * 开成透明无框的置顶窗口。只在这次运行里记着，重启后都关着（和固定到桌面的面板一样，product.md 第 59 条）。
 * 插件停了、关了、卸载了，它的卡片跟着关。
 */
export class DesktopCards {
  private readonly events: EventHub;
  private readonly windows: CardWindows;
  private readonly open = new Set<string>();

  constructor(events: EventHub, windows: CardWindows) {
    this.events = events;
    this.windows = windows;
  }

  list(): { cards: string[] } {
    return { cards: [...this.open] };
  }

  /** 开一张；已经开着的叫到前面。manifest 是开着的插件的清单，没开就是 undefined */
  show(
    plugin: string,
    card: string,
    manifest: PluginManifest | undefined,
  ): { cards: string[] } {
    if (!manifest) throw new ApiError(ERRORS.pluginNotFound, { id: plugin });
    const entry = manifest.desktop.find((d) => d.id === card);
    if (!entry) throw new ApiError(ERRORS.invalid, { field: "card" });
    const key = `${plugin}.${card}`;
    if (this.open.has(key)) {
      this.windows.focus(key);
      return this.list();
    }
    this.open.add(key);
    this.windows.open(
      key,
      plugin,
      card,
      { width: entry.width, height: entry.height },
      () => this.gone(key),
    );
    this.changed();
    return this.list();
  }

  hide(plugin: string, card: string): { cards: string[] } {
    const key = `${plugin}.${card}`;
    // 关窗口会走到 gone()，那里删记录、发推送
    if (this.open.has(key)) this.windows.close(key);
    return this.list();
  }

  /** 插件停了：它的卡片都关掉 */
  closePlugin(plugin: string): void {
    for (const key of [...this.open]) {
      if (key.startsWith(`${plugin}.`)) this.windows.close(key);
    }
  }

  private gone(key: string): void {
    if (!this.open.delete(key)) return;
    this.changed();
  }

  private changed(): void {
    this.events.publish("plugins.desktopChanged", this.list());
  }
}
