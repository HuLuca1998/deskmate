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

/** 岛窗口要做的几件事：挪到哪、接不接收点击、显隐。由 windows/island-window.ts 交进来，service 不碰 Electron */
export interface IslandWindow {
  setBounds(rect: Rect): void;
  /** 鼠标在岛上：接收点击；离开：点击穿透 */
  setInteractive(inside: boolean): void;
  /** 显示或隐藏灵动岛窗口（product.md 第 86 条） */
  setVisible(visible: boolean): void;
}

/**
 * 灵动岛（product.md 第 20、22、86 条）：按主屏和设置算出岛窗口摆在哪、岛在窗口里多大，
 * 变了就挪窗口、推 island.changed；页面报鼠标进出岛，这里切窗口的点击穿透；
 * 开关关闭或开发态隐藏时收起岛窗口并禁止接收鼠标事件。
 */
export class IslandService {
  private readonly events: EventHub;
  private readonly deps: {
    screen(): ScreenInfo;
    settings(): IslandSettings;
    /** 当前是否允许显示灵动岛；默认跟 settings().enabled 一致，开发态可覆盖 */
    visible?(): boolean;
    window: IslandWindow;
    openClient(): void;
    toggleClient(): void;
    closeClient(): void;
  };
  private last = "";
  private lastVisible: boolean | undefined;
  private current: IslandLayout | undefined;
  /** 编辑时岛一直展开、一直接收点击（减号要能点、拖到岛上要能放；product.md 第 49 条） */
  private editing = false;

  constructor(events: EventHub, deps: IslandService["deps"]) {
    this.events = events;
    this.deps = deps;
  }

  isVisible(): boolean {
    return this.deps.visible
      ? this.deps.visible()
      : this.deps.settings().enabled;
  }

  getLayout(): IslandLayout {
    return this.current ?? this.sync();
  }

  /** 屏幕或设置变了：重算；真变了才挪窗口、发推送；显隐变化同步岛窗口 */
  sync(): IslandLayout {
    const visible = this.isVisible();
    if (visible !== this.lastVisible) {
      this.lastVisible = visible;
      this.deps.window.setVisible(visible);
      if (!visible) this.deps.window.setInteractive(false);
    }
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
    if (!this.isVisible()) {
      this.deps.window.setInteractive(false);
      return;
    }
    if (this.editing) return;
    this.deps.window.setInteractive(inside);
  }

  setEditing(editing: boolean): void {
    this.editing = editing;
    // 退出编辑时先回到穿透；鼠标要是还在岛上，下一次移动页面会再报进来
    this.deps.window.setInteractive(editing && this.isVisible());
  }

  openClient(): void {
    this.deps.openClient();
  }

  toggleClient(): void {
    this.deps.toggleClient();
  }

  /** 收回岛上（⌘W 关到只剩最后一个面板时界面调它；页面自己 window.close() 会把窗口销毁掉） */
  closeClient(): void {
    this.deps.closeClient();
  }
}
