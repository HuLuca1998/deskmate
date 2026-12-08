import { randomUUID } from "node:crypto";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { Caps, WorkspaceGrants } from "./grants.ts";

/** 客户端重连时重建授权卡所需的信息，不把安装来源交给插件决定。 */
export interface GrantRequest {
  requestId: string;
  plugin: string;
  project: { id: string; name: string; path: string };
  caps: Caps;
}
interface Waiting {
  payload: GrantRequest;
  source: string;
  promise: Promise<boolean>;
  resolve(value: boolean): void;
  timer: ReturnType<typeof setTimeout>;
}
/** 主人拒了或十分钟没理：这段时间里同一个插件对同一个项目再请求，直接回「不给」，不再弹卡 */
export const DENY_COOLDOWN_MS = 10 * 60_000;

/** 暂存十分钟的授权问答，同插件同项目只弹一张卡。 */
export class GrantRequests {
  private waiting = new Map<string, Waiting>();
  private denied = new Map<string, number>();
  private grants: WorkspaceGrants;
  private events: EventHub;
  private project: (id: string) => GrantRequest["project"];
  constructor(
    grants: WorkspaceGrants,
    events: EventHub,
    project: (id: string) => GrantRequest["project"],
  ) {
    this.grants = grants;
    this.events = events;
    this.project = project;
  }
  request(
    plugin: string,
    source: string,
    project: string,
    caps: Caps,
  ): Promise<boolean> {
    const p = this.project(project);
    if (
      (["files", "git"] as const).every(
        (cap) =>
          !caps[cap] || this.grants.allowed(plugin, source, project, cap),
      )
    )
      return Promise.resolve(true);
    const at = this.denied.get(`${plugin}\0${project}`);
    if (at !== undefined && Date.now() - at < DENY_COOLDOWN_MS)
      return Promise.resolve(false);
    const old = [...this.waiting.values()].find(
      (w) => w.payload.plugin === plugin && w.payload.project.id === project,
    );
    if (old) return old.promise;
    const requestId = randomUUID();
    const payload: GrantRequest = {
      requestId,
      plugin,
      project: { id: p.id, name: p.name, path: p.path },
      caps: { ...caps },
    };
    let resolve!: (value: boolean) => void;
    const promise = new Promise<boolean>((done) => {
      resolve = done;
    });
    const timer = setTimeout(
      () => this.close(requestId, false, true),
      10 * 60_000,
    );
    timer.unref();
    this.waiting.set(requestId, { payload, source, promise, resolve, timer });
    this.events.publish("workspace.grantRequested", payload);
    return promise;
  }
  /** 主人答了 */
  answer(requestId: string, allow: boolean): void {
    this.close(requestId, allow, !allow);
  }
  /** cool：主人拒了或超时，记下冷却；插件停用、退出时取消不算 */
  private close(requestId: string, allow: boolean, cool: boolean): void {
    const w = this.waiting.get(requestId);
    if (!w) throw new ApiError(ERRORS.invalid, { field: "requestId" });
    this.waiting.delete(requestId);
    clearTimeout(w.timer);
    const key = `${w.payload.plugin}\0${w.payload.project.id}`;
    if (cool) this.denied.set(key, Date.now());
    else this.denied.delete(key);
    if (allow)
      this.grants.grant(
        w.payload.plugin,
        w.source,
        w.payload.project.id,
        w.payload.caps,
      );
    w.resolve(allow);
    this.events.publish("workspace.grantClosed", { requestId });
  }
  pending(): GrantRequest[] {
    return [...this.waiting.values()].map((w) => structuredClone(w.payload));
  }
  cancelPlugin(plugin: string): void {
    for (const [id, w] of this.waiting)
      if (w.payload.plugin === plugin) this.close(id, false, false);
  }
  dispose(): void {
    for (const id of this.waiting.keys()) this.close(id, false, false);
  }
}
