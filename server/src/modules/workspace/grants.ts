import { PLUGIN_ID } from "../../contract/plugins/manifest.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/** 授权能力分别记账，绑定插件的安装来源。gitWrite 是更新、推送这类写操作（adr-025 §2），单独问。 */
export type Cap = "files" | "git" | "gitWrite";
export const CAPS: readonly Cap[] = ["files", "git", "gitWrite"];
export interface Caps {
  files: boolean;
  git: boolean;
  gitWrite?: boolean;
}
export interface Grant extends Caps {
  plugin: string;
  source: string;
  project: string;
  at: number;
}
/** 从不可信存盘逐项恢复，坏项丢弃，同插件同项目只留最新一条。 */
export class WorkspaceGrants {
  private grants: Grant[] = [];
  private file: JsonFile;
  private events: EventHub;
  private revoked = new Set<(plugin: string, project?: string) => void>();
  constructor(file: JsonFile, events: EventHub) {
    this.file = file;
    this.events = events;
    const raw: unknown = file.read();
    const list =
      raw && typeof raw === "object" && "grants" in raw
        ? raw.grants
        : undefined;
    if (Array.isArray(list))
      for (const r of list) {
        if (
          !r ||
          typeof r !== "object" ||
          typeof r.plugin !== "string" ||
          !PLUGIN_ID.test(r.plugin) ||
          typeof r.source !== "string" ||
          !r.source ||
          typeof r.project !== "string" ||
          !r.project ||
          typeof r.files !== "boolean" ||
          typeof r.git !== "boolean" ||
          typeof r.at !== "number" ||
          !Number.isFinite(r.at) ||
          r.at < 0
        )
          continue;
        const item: Grant = {
          plugin: r.plugin,
          source: r.source,
          project: r.project,
          files: r.files,
          git: r.git,
          ...(r.gitWrite === true ? { gitWrite: true } : {}),
          at: r.at,
        };
        const old = this.grants.find(
          (g) => g.plugin === item.plugin && g.project === item.project,
        );
        if (!old || old.at <= item.at) {
          this.grants = this.grants.filter((g) => g !== old);
          this.grants.push(item);
        }
      }
  }
  allowed(plugin: string, source: string, project: string, cap: Cap): boolean {
    return this.grants.some(
      (g) =>
        g.plugin === plugin &&
        g.source === source &&
        g.project === project &&
        g[cap] === true,
    );
  }
  /** 新给的并到已有的上面（同一个来源）：后来单独问「Git 写」时，先前给的读不会掉 */
  grant(plugin: string, source: string, project: string, caps: Caps): void {
    const old = this.grants.find(
      (g) =>
        g.plugin === plugin && g.project === project && g.source === source,
    );
    this.grants = this.grants.filter(
      (g) => g.plugin !== plugin || g.project !== project,
    );
    this.grants.push({
      plugin,
      source,
      project,
      files: caps.files || old?.files === true,
      git: caps.git || old?.git === true,
      ...(caps.gitWrite || old?.gitWrite ? { gitWrite: true } : {}),
      at: Date.now(),
    });
    this.changed();
  }
  revoke(plugin: string, project?: string): void {
    this.grants = this.grants.filter(
      (g) =>
        g.plugin !== plugin || (project !== undefined && g.project !== project),
    );
    for (const fn of this.revoked) fn(plugin, project);
    this.changed();
  }
  list(): Grant[] {
    return this.grants.map((g) => ({ ...g }));
  }
  /** 先释放订阅，再广播新的授权表。 */
  onRevoke(fn: (plugin: string, project?: string) => void): () => void {
    this.revoked.add(fn);
    return () => {
      this.revoked.delete(fn);
    };
  }
  flush(): void {
    this.file.flush();
  }
  private changed(): void {
    this.file.write({ grants: this.list() });
    this.events.publish("workspace.grantsChanged", { grants: this.list() });
  }
}
