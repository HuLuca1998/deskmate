import type { RouteName } from "../contract/api/routes.ts";
import { agentsApi } from "../modules/agents/api.ts";
import type { AgentSettingsService } from "../modules/agents/service.ts";
import { appApi } from "../modules/app/api.ts";
import type { AppService } from "../modules/app/service.ts";
import { codexApi } from "../modules/codex/api.ts";
import type { CodexService } from "../modules/codex/service.ts";
import { diagApi } from "../modules/diag/api.ts";
import type { DiagService } from "../modules/diag/service.ts";
import { discordApi } from "../modules/discord/api.ts";
import type { DiscordService } from "../modules/discord/service.ts";
import { dockApi } from "../modules/dock/api.ts";
import type { DockService } from "../modules/dock/service.ts";
import { dragApi } from "../modules/drag/api.ts";
import type { DragService } from "../modules/drag/service.ts";
import { environmentApi } from "../modules/environment/api.ts";
import type { EnvironmentService } from "../modules/environment/service.ts";
import { goalsApi } from "../modules/goals/api.ts";
import type { GoalService } from "../modules/goals/service.ts";
import { islandApi } from "../modules/island/api.ts";
import type { IslandService } from "../modules/island/service.ts";
import { type MountEndpoints, mcpApi } from "../modules/mcp/api.ts";
import type { McpService } from "../modules/mcp/service.ts";
import { mediaApi } from "../modules/media/api.ts";
import type { MediaService } from "../modules/media/service.ts";
import { ownerApi } from "../modules/owner/api.ts";
import type { OwnerService } from "../modules/owner/service.ts";
import { permissionsApi } from "../modules/permissions/api.ts";
import type { PermissionService } from "../modules/permissions/service.ts";
import { petApi } from "../modules/pet/api.ts";
import type { PetService } from "../modules/pet/service.ts";
import { pinsApi } from "../modules/pins/api.ts";
import type { PinService } from "../modules/pins/service.ts";
import { placementsApi } from "../modules/placements/api.ts";
import type { PlacementService } from "../modules/placements/service.ts";
import { pluginsApi } from "../modules/plugins/api.ts";
import type { DesktopCards } from "../modules/plugins/desktop.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { PluginState } from "../modules/plugins/state.ts";
import { projectsApi } from "../modules/projects/api.ts";
import type { ProjectService } from "../modules/projects/service.ts";
import { rolesApi } from "../modules/roles/api.ts";
import type { RoleService } from "../modules/roles/service.ts";
import { sessionsApi } from "../modules/sessions/api.ts";
import type { DispatchService } from "../modules/sessions/dispatch.ts";
import type { SessionService } from "../modules/sessions/service.ts";
import { settingsApi } from "../modules/settings/api.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import { stageApi } from "../modules/stage/api.ts";
import type { ClientMotion } from "../modules/stage/service.ts";
import { storageApi } from "../modules/storage/api.ts";
import type { StorageService } from "../modules/storage/service.ts";
import { systemMonitorApi } from "../modules/system-monitor/api.ts";
import type { SystemMonitorService } from "../modules/system-monitor/service.ts";
import { uiApi } from "../modules/ui/api.ts";
import type { UiService } from "../modules/ui/service.ts";
import { updateApi } from "../modules/update/api.ts";
import type { Updater } from "../modules/update/updater.ts";
import { workspaceApi } from "../modules/workspace/api.ts";
import type { WorkspaceService } from "../modules/workspace/service.ts";
import { type Handler, Router } from "./router.ts";

/**
 * 唯一的装配点（docs/rules/15-api.md §7）：每个模块在这里登记一次。
 * 没登记就不生效——不做目录扫描；漏了哪条路由，下面的类型检查当场报出来。
 */
export interface Services {
  workspace?: WorkspaceService;
  app: AppService;
  settings: SettingsService;
  dock: DockService;
  diag: DiagService;
  ui: UiService;
  pins: PinService;
  placements: PlacementService;
  island: IslandService;
  pet: PetService;
  motion: ClientMotion;
  drag: DragService;
  permissions: PermissionService;
  update: Updater;
  media: MediaService;
  discord: DiscordService;
  plugins: PluginService;
  pluginState: PluginState;
  desktop: DesktopCards;
  storage: StorageService;
  systemMonitor: SystemMonitorService;
  mcp: McpService;
  /** 环境与依赖（adr-018） */
  environment: EnvironmentService;
  /** Codex 自己的配置（product.md 第 92 条） */
  codex: CodexService;
  mcpEndpoints: MountEndpoints;
  /** 对话与项目（adr-017）：内核的会话、找主人 */
  chat: {
    projects: ProjectService;
    sessions: SessionService;
    owner: OwnerService;
    /** 每个 agent 的设置（adr-019） */
    agents: AgentSettingsService;
    /** 子代理的角色和调用记录（adr-026 §3.9） */
    roles: RoleService;
    /** 主对话的目标（adr-026 §3.14） */
    goals: GoalService;
    /** 派遣服务：接口不直接用它，无头自查拿它摆示例数据 */
    dispatch?: DispatchService;
  };
}

/** 要挂处理函数的路由：除了两条推送（它们由 http 服务自己接） */
type Mounted = Exclude<RouteName, "eventsStream" | "eventsSocket">;

export function mountAll(s: Services): Router {
  const router = new Router();
  // 每个模块的 api 对象是一张「路由名 → 处理函数」的表；合起来必须正好盖住路由表，少一条编译不过
  router.addAll({
    ...workspaceApi(s.workspace),
    ...appApi(s.app),
    ...storageApi(s.storage),
    ...systemMonitorApi(s.systemMonitor),
    ...settingsApi(s.settings),
    ...dockApi(s.dock),
    ...diagApi(s.diag),
    ...uiApi(s.ui),
    ...pinsApi(s.pins),
    ...placementsApi(s.placements),
    ...islandApi(s.island),
    ...petApi(s.pet),
    ...stageApi(s.motion),
    ...dragApi(s.drag),
    ...permissionsApi(s.permissions),
    ...updateApi(s.update),
    ...mediaApi(s.media),
    ...discordApi(s.discord),
    ...mcpApi(s.mcp, s.mcpEndpoints),
    ...environmentApi(s.environment),
    ...codexApi(s.codex),
    ...projectsApi(s.chat.projects),
    ...rolesApi(s.chat.roles),
    ...goalsApi(s.chat.goals),
    ...sessionsApi(s.chat.sessions),
    ...ownerApi(s.chat.owner),
    ...agentsApi(s.chat.agents),
    ...pluginsApi(s.plugins, s.pluginState, s.desktop),
  } satisfies Record<Mounted, Handler>);
  return router;
}
