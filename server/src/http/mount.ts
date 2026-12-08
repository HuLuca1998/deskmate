import { mountAgents } from "../modules/agents/router.ts";
import type { AgentSettingsService } from "../modules/agents/service.ts";
import { mountApp } from "../modules/app/router.ts";
import type { AppService } from "../modules/app/service.ts";
import { mountCodex } from "../modules/codex/router.ts";
import type { CodexService } from "../modules/codex/service.ts";
import { mountDiag } from "../modules/diag/router.ts";
import type { DiagService } from "../modules/diag/service.ts";
import { mountDiscord } from "../modules/discord/router.ts";
import type { DiscordService } from "../modules/discord/service.ts";
import { mountDock } from "../modules/dock/router.ts";
import type { DockService } from "../modules/dock/service.ts";
import { mountDrag } from "../modules/drag/router.ts";
import type { DragService } from "../modules/drag/service.ts";
import { mountEnvironment } from "../modules/environment/router.ts";
import type { EnvironmentService } from "../modules/environment/service.ts";
import { mountIsland } from "../modules/island/router.ts";
import type { IslandService } from "../modules/island/service.ts";
import type { MountEndpoints } from "../modules/mcp/api.ts";
import { mountMcp } from "../modules/mcp/router.ts";
import type { McpService } from "../modules/mcp/service.ts";
import { mountMedia } from "../modules/media/router.ts";
import type { MediaService } from "../modules/media/service.ts";
import { mountOwner } from "../modules/owner/router.ts";
import type { OwnerService } from "../modules/owner/service.ts";
import { mountPermissions } from "../modules/permissions/router.ts";
import type { PermissionService } from "../modules/permissions/service.ts";
import { mountPet } from "../modules/pet/router.ts";
import type { PetService } from "../modules/pet/service.ts";
import { mountPins } from "../modules/pins/router.ts";
import type { PinService } from "../modules/pins/service.ts";
import { mountPlacements } from "../modules/placements/router.ts";
import type { PlacementService } from "../modules/placements/service.ts";
import type { DesktopCards } from "../modules/plugins/desktop.ts";
import { mountPlugins } from "../modules/plugins/router.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { PluginState } from "../modules/plugins/state.ts";
import { mountProjects } from "../modules/projects/router.ts";
import type { ProjectService } from "../modules/projects/service.ts";
import { mountSessions } from "../modules/sessions/router.ts";
import type { SessionService } from "../modules/sessions/service.ts";
import { mountSettings } from "../modules/settings/router.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import { mountStage } from "../modules/stage/router.ts";
import type { ClientMotion } from "../modules/stage/service.ts";
import { mountStorage } from "../modules/storage/router.ts";
import type { StorageService } from "../modules/storage/service.ts";
import { mountSystemMonitor } from "../modules/system-monitor/router.ts";
import type { SystemMonitorService } from "../modules/system-monitor/service.ts";
import { mountUi } from "../modules/ui/router.ts";
import type { UiService } from "../modules/ui/service.ts";
import { mountUpdate } from "../modules/update/router.ts";
import type { Updater } from "../modules/update/updater.ts";
import { mountWorkspace } from "../modules/workspace/router.ts";
import type { WorkspaceService } from "../modules/workspace/service.ts";
import { Router } from "./router.ts";

/**
 * 唯一的装配点（docs/rules/15-api.md §7）：每个模块在这里登记一次。
 * 没登记就不生效——不做目录扫描，漏登记由 http 测试里「路由表每一条都挂上了」那条拦。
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
  };
}

export function mountAll(services: Services): Router {
  const router = new Router();
  mountWorkspace(router, services.workspace);
  mountApp(router, services.app);
  mountStorage(router, services.storage);
  mountSystemMonitor(router, services.systemMonitor);
  mountSettings(router, services.settings);
  mountDock(router, services.dock);
  mountDiag(router, services.diag);
  mountUi(router, services.ui);
  mountPins(router, services.pins);
  mountPlacements(router, services.placements);
  mountIsland(router, services.island);
  mountPet(router, services.pet);
  mountStage(router, services.motion);
  mountDrag(router, services.drag);
  mountPermissions(router, services.permissions);
  mountUpdate(router, services.update);
  mountMedia(router, services.media);
  mountDiscord(router, services.discord);
  mountMcp(router, services.mcp, services.mcpEndpoints);
  mountEnvironment(router, services.environment);
  mountCodex(router, services.codex);
  mountProjects(router, services.chat.projects);
  mountSessions(router, services.chat.sessions);
  mountOwner(router, services.chat.owner);
  mountAgents(router, services.chat.agents);
  mountPlugins(
    router,
    services.plugins,
    services.pluginState,
    services.desktop,
  );
  return router;
}
