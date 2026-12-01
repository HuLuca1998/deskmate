import {
  type IslandLayout,
  islandLayout,
  type Rect,
} from "../../contract/island.ts";
import type { IslandSettings } from "../../contract/settings.ts";
import type { EventHub } from "../../http/events-hub.ts";

/** 岛摆在哪块屏幕上：取主屏 */
export interface ScreenInfo {
  bounds: Rect;
  workArea: Rect;
  internal: boolean;
}

/** 岛窗口要做的两件事：挪到哪、接不接收点击。由 windows/island-window.ts 交进来，service 不碰 Electron */
export interface IslandWindow {
  setBounds(rect: Rect): void;
  /** 鼠标在岛上：接收点击；离开：点击穿透 */
  setInteractive(inside: boolean): void;
}

/**
 * 灵动岛（product.md 第 20、22 条）：按主屏和设置算出岛窗口摆在哪、岛在窗口里多大，
 * 变了就挪窗口、推 island.changed；页面报鼠标进出岛，这里切窗口的点击穿透。
 */
export class IslandService {
  private readonly events: EventHub;
  private readonly deps: {
    screen(): ScreenInfo;
    settings(): IslandSettings;
    window: IslandWindow;
    openClient(): void;
    toggleClient(): void;
  };
  private last = "";
  private current: IslandLayout | undefined;
  /** 编辑时岛一直展开、一直接收点击（减号要能点、拖到岛上要能放；product.md 第 49 条） */
  private editing = false;

  constructor(events: EventHub, deps: IslandService["deps"]) {
    this.events = events;
    this.deps = deps;
  }

  getLayout(): IslandLayout {
    return this.current ?? this.sync();
  }

  /** 屏幕或设置变了：重算；真变了才挪窗口、发推送 */
  sync(): IslandLayout {
    const { window: rect, layout } = islandLayout(
      this.deps.screen(),
      this.deps.settings(),
    );
    const key = JSON.stringify({ rect, layout });
    this.current = layout;
    if (key !== this.last) {
      this.last = key;
      this.deps.window.setBounds(rect);
      this.events.publish("island.changed", layout);
    }
    return layout;
  }

  reportHover(inside: boolean): void {
    if (this.editing) return;
    this.deps.window.setInteractive(inside);
  }

  setEditing(editing: boolean): void {
    this.editing = editing;
    // 退出编辑时先回到穿透；鼠标要是还在岛上，下一次移动页面会再报进来
    this.deps.window.setInteractive(editing);
  }

  openClient(): void {
    this.deps.openClient();
  }

  toggleClient(): void {
    this.deps.toggleClient();
  }
}
