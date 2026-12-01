import type { EventHub } from "../../http/events-hub.ts";

/**
 * 叫界面做事：打开设置、关掉设置、恢复默认版面。只是往推送流里发事件，界面收到了自己做。
 * 应用菜单的「设置…」（⌘,）、命令行、自查脚本都走这里。
 */
export class UiService {
  private readonly events: EventHub;

  constructor(events: EventHub) {
    this.events = events;
  }

  openSettings(tab?: string): void {
    this.events.publish("ui.openSettings", tab ? { tab } : {});
  }

  closeSettings(): void {
    this.events.publish("ui.closeSettings");
  }

  resetDock(): void {
    this.events.publish("ui.resetDock");
  }
}
