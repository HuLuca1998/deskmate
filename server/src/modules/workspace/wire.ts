import type { EventHub } from "../../http/events-hub.ts";
import { closePluginStreams } from "../../plugins/plugin-api.ts";
import { JsonFile } from "../../store/json-file.ts";
import { GitReader } from "../../workspace/git.ts";
import { GitWriter } from "../../workspace/git-write.ts";
import type { DesktopCards } from "../plugins/desktop.ts";
import type { ProjectService } from "../projects/service.ts";
import { WorkspaceGrants } from "./grants.ts";
import { WorkspaceHub } from "./hub.ts";
import { PushRequests } from "./pushes.ts";
import { GrantRequests } from "./requests.ts";
import { WorkspaceService } from "./service.ts";

/** 在入口装配授权、项目和共享监听，不让插件模块认识工作区模块。 */
export function wireWorkspace(o: {
  configDir?: string;
  events: EventHub;
  projects(): ProjectService | undefined;
  desktop: DesktopCards;
  /** 插件卸掉后清它来源下浏览器自己存的东西：只有外壳里有，没有就不清 */
  clearStorage?: (id: string) => Promise<void>;
}) {
  const projects = () => {
    const p = o.projects();
    if (!p) throw new Error("Projects not ready");
    return p;
  };
  const grants = new WorkspaceGrants(
    new JsonFile(o.configDir, "workspace-grants-v1.json"),
    o.events,
  );
  const git = new GitReader({});
  const requests = new GrantRequests(grants, o.events, (id) =>
    projects().get(id),
  );
  const pushes = new PushRequests(o.events);
  const hub = new WorkspaceHub({
    git,
    root: (id) => projects().get(id).path,
  });
  const service = new WorkspaceService({
    open: (request) => o.events.publish("ui.openTarget", request),
    grants,
    requests,
    hub,
    git,
    writer: new GitWriter({}),
    pushes,
    projects: {
      list: () => projects().list(),
      get: (id) => projects().get(id),
    },
  });
  return {
    service,
    lifecycle: {
      removed(id: string) {
        void o.clearStorage?.(id);
      },
      stopped(id: string) {
        requests.cancelPlugin(id);
        pushes.cancelPlugin(id);
        hub.dropOwner(id);
        closePluginStreams(id);
        o.desktop.closePlugin(id);
      },
      uninstalled(id: string) {
        grants.revoke(id);
      },
    },
    dispose: () => service.dispose(),
  };
}
