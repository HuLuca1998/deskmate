import { protocol } from "electron";
import type { EventHub } from "../../http/events-hub.ts";
import { clearPluginStorage } from "../../plugins/electron.ts";
import { servePluginFile } from "../../plugins/files.ts";
import {
  API_PREFIX,
  closePluginStreams,
  handlePluginApi,
  type PluginApiDeps,
} from "../../plugins/plugin-api.ts";
import { JsonFile } from "../../store/json-file.ts";
import { GitReader } from "../../workspace/git.ts";
import type { PetService } from "../pet/service.ts";
import type { DesktopCards } from "../plugins/desktop.ts";
import type { ProjectService } from "../projects/service.ts";
import { WorkspaceGrants } from "./grants.ts";
import { WorkspaceHub } from "./hub.ts";
import { GrantRequests } from "./requests.ts";
import { WorkspaceService } from "./service.ts";

/** 在入口装配授权、项目和共享监听，不让插件模块认识工作区模块。 */
export function wireWorkspace(o: {
  configDir?: string;
  events: EventHub;
  projects(): ProjectService | undefined;
  desktop: DesktopCards;
  pet(): PetService | undefined;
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
    projects: {
      list: () => projects().list(),
      get: (id) => projects().get(id),
    },
  });
  return {
    service,
    lifecycle: {
      removed(id: string) {
        o.pet()?.forgetPlugin(id);
        void clearPluginStorage(id);
      },
      stopped(id: string) {
        requests.cancelPlugin(id);
        hub.dropOwner(id);
        closePluginStreams(id);
        o.desktop.closePlugin(id);
        o.pet()?.clearPlugin(id);
      },
      uninstalled(id: string) {
        grants.revoke(id);
      },
    },
    /** 协议装配迁到这里，保留原来的文件分发并注入工作区依赖。 */
    mount(deps: Omit<PluginApiDeps, "workspace">) {
      protocol.handle("deskmate-plugin", async (req) => {
        const url = new URL(req.url);
        const active = deps.service.active(url.hostname);
        if (!active) return new Response("not found", { status: 404 });
        if (url.pathname.startsWith(API_PREFIX))
          return handlePluginApi(req, url.hostname, {
            ...deps,
            workspace: service,
          });
        return servePluginFile(
          url,
          active.manifest,
          active.dir,
          undefined,
          active.commit,
        );
      });
    },
    dispose: () => service.dispose(),
  };
}
