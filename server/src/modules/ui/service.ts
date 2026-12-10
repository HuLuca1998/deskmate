import type { OpenRequest } from "../../contract/open.ts";
import type { EventHub } from "../../http/events-hub.ts";

/**
 * 叫界面做事：打开设置、关掉设置、恢复默认版面。只是往推送流里发事件，界面收到了自己做。
 * 应用菜单的「设置…」（⌘,）、命令行、自查脚本都走这里。
 */
export class UiService {
  private readonly events: EventHub;
  private editing = false;
  /** 最近一次变更编辑态时发出的事件序号，界面靠它滤掉快速进出编辑时的过期推送回声 */
  private editingSeq = 0;
  /** 进出编辑时主进程要做的事（开关组件库窗口、岛保持展开），由入口交进来 */
  onEditing: (editing: boolean) => void = () => {};

  constructor(events: EventHub) {
    this.events = events;
  }

  /** 首页（和灵动岛）是不是在编辑（product.md 第 48、49 条） */
  getEditing(): { editing: boolean; seq: number } {
    return { editing: this.editing, seq: this.editingSeq };
  }

  setEditing(editing: boolean): { editing: boolean; seq: number } {
    if (editing !== this.editing) {
      this.editing = editing;
      this.onEditing(editing);
      this.editingSeq = this.events.publish("ui.editingChanged", {
        editing,
      }).seq;
    }
    return this.getEditing();
  }

  openSettings(tab?: string): void {
    this.events.publish("ui.openSettings", tab ? { tab } : {});
  }

  /**
   * 把一个「打开」请求交给所有窗口（adr-022 补记）：客户端窗口发现要开的面板固定在桌面上时走这里，
   * 那个小窗口收到后送进自己的页面
   */
  openTarget(request: OpenRequest): void {
    this.events.publish("ui.openTarget", request);
  }

  closeSettings(): void {
    this.events.publish("ui.closeSettings");
  }

  /** ⌘W 在客户端窗口里：关当前面板，只剩最后一个时界面自己收起窗口（product.md 第 59 条 2026-12-07） */
  closePanel(): void {
    this.events.publish("ui.closePanel");
  }

  resetDock(): void {
    this.events.publish("ui.resetDock");
  }
}
