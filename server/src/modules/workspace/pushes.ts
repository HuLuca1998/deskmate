import { randomUUID } from "node:crypto";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { PushAction, PushPreview } from "../../contract/workspace-push.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { PushPlan } from "../../workspace/git-write.ts";

/** 确认框多久没人理就关掉，算取消 */
export const PUSH_TIMEOUT_MS = 10 * 60_000;

interface Waiting {
  preview: PushPreview;
  plan: PushPlan;
  resolve(answer: { action: PushAction; plan: PushPlan }): void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * 等主人答复的推送确认框（docs/adr-025-Git写操作第一批.md §3）。插件只能请宿主开框，
 * 点「推送」还是「强制推送」是主人在宿主画的框里选的；答了以后照框里锁住的那份预览去推。
 * 同一个插件对同一个项目同时只有一张：再来一次把旧的当取消关掉，换成新的预览。
 */
export class PushRequests {
  private waiting = new Map<string, Waiting>();
  private events: EventHub;
  constructor(events: EventHub) {
    this.events = events;
  }

  ask(
    plugin: string,
    project: { id: string; name: string },
    plan: PushPlan,
  ): Promise<{ action: PushAction; plan: PushPlan }> {
    for (const [id, w] of this.waiting)
      if (w.preview.plugin === plugin && w.preview.project.id === project.id)
        this.close(id, "cancel");
    const requestId = randomUUID();
    const preview: PushPreview = {
      requestId,
      plugin,
      project: { id: project.id, name: project.name },
      branch: plan.branch,
      remote: plan.remote,
      remoteBranch: plan.remoteBranch,
      localOid: plan.localOid,
      remoteOid: plan.remoteOid,
      ahead: plan.ahead.map(({ oid, author, time, subject }) => ({
        oid,
        author,
        time,
        subject,
      })),
      aheadTotal: plan.aheadTotal,
      behind: plan.behind,
      files: plan.files,
      filesTotal: plan.filesTotal,
    };
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => this.close(requestId, "cancel"),
        PUSH_TIMEOUT_MS,
      );
      timer.unref();
      this.waiting.set(requestId, { preview, plan, resolve, timer });
      this.events.publish("workspace.pushRequested", preview);
    });
  }

  /** 主人答了 */
  answer(requestId: string, action: PushAction): void {
    if (!this.waiting.has(requestId))
      throw new ApiError(ERRORS.invalid, { field: "requestId" });
    this.close(requestId, action);
  }

  pending(): PushPreview[] {
    return [...this.waiting.values()].map((w) => structuredClone(w.preview));
  }

  /** 插件停了、授权撤了：它开着的确认框当取消关掉 */
  cancelPlugin(plugin: string, project?: string): void {
    for (const [id, w] of this.waiting)
      if (
        w.preview.plugin === plugin &&
        (project === undefined || w.preview.project.id === project)
      )
        this.close(id, "cancel");
  }

  dispose(): void {
    for (const id of [...this.waiting.keys()]) this.close(id, "cancel");
  }

  private close(requestId: string, action: PushAction): void {
    const w = this.waiting.get(requestId);
    if (!w) return;
    this.waiting.delete(requestId);
    clearTimeout(w.timer);
    w.resolve({ action, plan: w.plan });
    this.events.publish("workspace.pushClosed", { requestId });
  }
}
