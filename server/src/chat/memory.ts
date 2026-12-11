import type { EventHub } from "../http/events-hub.ts";
import { AgentSettingsService } from "../modules/agents/service.ts";
import { createGoals } from "../modules/goals/wire.ts";
import { OwnerService } from "../modules/owner/service.ts";
import { ProjectService } from "../modules/projects/service.ts";
import { RoleService } from "../modules/roles/service.ts";
import { DispatchService } from "../modules/sessions/dispatch.ts";
import { SessionService } from "../modules/sessions/service.ts";
import { JsonFile } from "../store/json-file.ts";
import type { Launch } from "./acp/process.ts";
import { AGENTS } from "./agents/index.ts";
import { SessionStore } from "./store.ts";

/**
 * 只放内存的对话这几样：接口测试挂路由用（选文件夹回取消）。不给 launch 就起不了 agent（没有 agent 装着）；
 * 无头自查给一个假 agent（headless/index.ts），这时每家都算装着。
 * 真用的在 create.ts 的 createChatWith。
 */
export function memoryChat(events: EventHub, launch?: Launch) {
  const installed = async () => launch !== undefined;
  const owner = new OwnerService(new JsonFile(undefined, "o.json"), events);
  let sessions: SessionService | undefined;
  let dispatch: DispatchService | undefined;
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
    launch:
      launch ??
      (() => {
        throw new Error("no agents in memory chat");
      }),
    installed,
    version: "0.0.0",
    idleMs: 60_000,
    bridge: (s) => dispatch?.bridge(s),
  });
  const agents = new AgentSettingsService({
    catalogs: new JsonFile(undefined, "c.json"),
    defaults: new JsonFile(undefined, "d.json"),
    events,
    name: (id) => AGENTS[id].name,
    installed,
    icon: () => undefined,
    probe: async () => {
      throw new Error("no agents in memory chat");
    },
  });
  const roles = new RoleService(
    new JsonFile(undefined, "r.json"),
    new JsonFile(undefined, "rc.json"),
    events,
  );
  const all = sessions;
  const goals = createGoals({
    file: new JsonFile(undefined, "g.json"),
    events,
    sessions: () => all,
    projects: () => projects,
    // 只放内存的这一套不跑主人的命令
    run: async () => ({ ok: false, tail: "checks do not run in memory chat" }),
    fingerprint: async () => "memory",
  });
  // 派子 agent（adr-026）：无头自查要有任务树可看；没有 launch 时起不了下级，装着也无妨
  dispatch = new DispatchService({
    sessions,
    roles,
    idle: (id, stop) => void goals.idle(id, stop),
    file: new JsonFile(undefined, "x.json"),
  });
  return { projects, sessions, owner, agents, roles, goals, dispatch };
}
