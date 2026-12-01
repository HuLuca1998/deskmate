import type {
  PermissionId,
  PermissionInfo,
  PermissionStatus,
} from "../../contract/permissions.ts";
import { PERMISSION_IDS } from "../../contract/permissions.ts";
import type { EventHub } from "../../http/events-hub.ts";

/** 问系统的那几件事（system.ts 交进来，service 不碰 Electron） */
export interface PermissionSystem {
  status(id: PermissionId): PermissionStatus;
  /** 能弹系统询问的就弹（还没问过时）；返回之后状态可能变了 */
  ask(id: PermissionId): Promise<void>;
  /** 打开系统设置里对应的那一页 */
  openSettings(id: PermissionId): void;
}

/** 请求之后过多久再查一次：系统弹框、设置页改完，状态不是立刻就变 */
const RECHECK_MS = 1_500;

/**
 * 系统权限（product.md 第 62 条）：查状态、请求、打开系统设置；变了推 permissions.changed。
 * 功能要用某个权限前调 require：没有就推 permissions.needed，客户端弹窗说明为什么、带去授权。
 * 主人从系统设置回到 Deskmate 时（入口里窗口拿到焦点）再查一次，改了开关这边马上知道。
 */
export class PermissionService {
  private readonly events: EventHub;
  private readonly system: PermissionSystem;
  private last = "";

  constructor(events: EventHub, system: PermissionSystem) {
    this.events = events;
    this.system = system;
  }

  list(): { items: PermissionInfo[] } {
    return {
      items: PERMISSION_IDS.map((id) => ({
        id,
        status: this.system.status(id),
      })),
    };
  }

  /** 再查一遍；和上次不一样才推 */
  refresh(): { items: PermissionInfo[] } {
    const now = this.list();
    const key = JSON.stringify(now);
    if (key !== this.last) {
      this.last = key;
      this.events.publish("permissions.changed", now);
    }
    return now;
  }

  /** 主人点了「去授权」：还没问过且能弹系统询问的就弹，否则打开系统设置那一页 */
  async request(id: PermissionId): Promise<{ items: PermissionInfo[] }> {
    const status = this.system.status(id);
    if (status === "notDetermined" || id === "accessibility")
      await this.system.ask(id);
    if (status !== "notDetermined") this.system.openSettings(id);
    setTimeout(() => this.refresh(), RECHECK_MS);
    return this.refresh();
  }

  openSettings(id: PermissionId): void {
    this.system.openSettings(id);
  }

  /** 功能要用之前问一声：有就 true；没有（或系统不告诉）就推 permissions.needed，客户端弹窗 */
  require(id: PermissionId): { granted: boolean } {
    const granted = this.system.status(id) === "granted";
    if (!granted) this.events.publish("permissions.needed", { id });
    return { granted };
  }
}
