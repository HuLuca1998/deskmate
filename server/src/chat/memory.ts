import type { EventHub } from "../http/events-hub.ts";
import { OwnerService } from "../modules/owner/service.ts";
import { ProjectService } from "../modules/projects/service.ts";
import { SessionService } from "../modules/sessions/service.ts";
import { JsonFile } from "../store/json-file.ts";
import { SessionStore } from "./store.ts";

/**
 * 只放内存、起不了 agent 的对话三件套：接口测试挂路由用（选文件夹回取消、没有 agent 装着）。
 * 真用的在 electron.ts 的 createChat。
 */
export function memoryChat(events: EventHub) {
  const owner = new OwnerService(new JsonFile(undefined, "o.json"), events);
  let sessions: SessionService | undefined;
  const projects = new ProjectService(
    new JsonFile(undefined, "p.json"),
    events,
    {
      pickFolder: async () => undefined,
      reveal: () => {},
      onRemoved: (id) => sessions?.removeProject(id),
    },
  );
  sessions = new SessionService({
    store: new SessionStore(undefined),
    projects: () => projects,
    owner,
    events,
    mounts: {
      ensure: () => "memory",
      remove: () => {},
      servers: () => [],
      toolCount: async () => 0,
    },
    launch: () => {
      throw new Error("no agents in memory chat");
    },
    installed: async () => false,
    version: "0.0.0",
    idleMs: 60_000,
  });
  return { projects, sessions, owner };
}
