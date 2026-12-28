/**
 * 路由表：唯一出处（docs/rules/15-api.md §2）。server 挂处理函数、界面和命令行发请求，都从这里取。
 * 路径 /api/v1/<模块>/<动词><实体>；方法跟着动词走（methodForAction），测试拦着对不上的。
 */
export type Method = "GET" | "POST" | "PUT" | "DELETE";

export interface RouteDef {
  method: Method;
  path: string;
  /** 请求体或回复是原始字节，不是 JSON 信封（附件的上传和取回，adr-033 §4） */
  raw?: true;
}

const route = (method: Method, path: string, raw?: "raw"): RouteDef =>
  raw ? { method, path, raw: true } : { method, path };

export const ROUTES = {
  appGetInfo: route("GET", "/api/v1/app/getInfo"),
  appListProcesses: route("GET", "/api/v1/app/listProcesses"),
  storageGetSummary: route("GET", "/api/v1/storage/getSummary"),
  storageClearCache: route("POST", "/api/v1/storage/clearCache"),
  storageOpenPath: route("POST", "/api/v1/storage/openPath"),
  settingsGet: route("GET", "/api/v1/settings/getSettings"),
  settingsUpdate: route("PUT", "/api/v1/settings/updateSettings"),
  dockGet: route("GET", "/api/v1/dock/getLayout"),
  dockSave: route("PUT", "/api/v1/dock/saveLayout"),
  dockGetWorkbench: route("GET", "/api/v1/dock/getWorkbench"),
  dockSaveWorkbench: route("PUT", "/api/v1/dock/saveWorkbench"),
  diagReportFrames: route("POST", "/api/v1/diag/reportFrames"),
  uiOpenSettings: route("POST", "/api/v1/ui/openSettings"),
  uiGetEditing: route("GET", "/api/v1/ui/getEditing"),
  uiSetEditing: route("POST", "/api/v1/ui/setEditing"),
  uiOpenTarget: route("POST", "/api/v1/ui/openTarget"),
  placementsGet: route("GET", "/api/v1/placements/getPlacements"),
  placementsSave: route("PUT", "/api/v1/placements/savePlacements"),
  updateGetState: route("GET", "/api/v1/update/getState"),
  updateCheck: route("POST", "/api/v1/update/checkUpdate"),
  updateApply: route("POST", "/api/v1/update/applyUpdate"),
  updatePause: route("POST", "/api/v1/update/pauseUpdate"),
  updateDiscard: route("POST", "/api/v1/update/discardUpdate"),
  pinsList: route("GET", "/api/v1/pins/listPins"),
  pinsPin: route("POST", "/api/v1/pins/pinPanel"),
  pinsUnpin: route("POST", "/api/v1/pins/unpinPanel"),
  islandGetLayout: route("GET", "/api/v1/island/getLayout"),
  islandReportHover: route("POST", "/api/v1/island/reportHover"),
  islandOpenClient: route("POST", "/api/v1/island/openClient"),
  islandToggleClient: route("POST", "/api/v1/island/toggleClient"),
  islandCloseClient: route("POST", "/api/v1/island/closeClient"),
  stageReportStep: route("POST", "/api/v1/stage/reportStep"),
  dragReport: route("POST", "/api/v1/drag/reportDrag"),
  dragReportScale: route("POST", "/api/v1/drag/reportScale"),
  permissionsList: route("GET", "/api/v1/permissions/listPermissions"),
  permissionsRequest: route("POST", "/api/v1/permissions/requestPermission"),
  permissionsOpenSettings: route("POST", "/api/v1/permissions/openSettings"),
  permissionsRequire: route("POST", "/api/v1/permissions/requirePermission"),
  mediaGet: route("GET", "/api/v1/media/getNowPlaying"),
  mediaControl: route("POST", "/api/v1/media/controlMedia"),
  discordGet: route("GET", "/api/v1/discord/getState"),
  discordUpdate: route("PUT", "/api/v1/discord/updateSettings"),
  pluginsRestart: route("POST", "/api/v1/plugins/restartPlugin"),
  pluginsList: route("GET", "/api/v1/plugins/listPlugins"),
  pluginsListUpdates: route("GET", "/api/v1/plugins/listUpdates"),
  pluginsInspect: route("POST", "/api/v1/plugins/inspectPlugin"),
  pluginsInstall: route("POST", "/api/v1/plugins/installPlugin"),
  pluginsUpgrade: route("POST", "/api/v1/plugins/upgradePlugin"),
  pluginsUpdate: route("PUT", "/api/v1/plugins/updatePlugin"),
  pluginsDelete: route("DELETE", "/api/v1/plugins/deletePlugin"),
  pluginsGetSettings: route("GET", "/api/v1/plugins/getSettings"),
  pluginsUpdateSettings: route("PUT", "/api/v1/plugins/updateSettings"),
  pluginsListDesktop: route("GET", "/api/v1/plugins/listDesktopCards"),
  pluginsOpenDesktop: route("POST", "/api/v1/plugins/openDesktopCard"),
  pluginsCloseDesktop: route("POST", "/api/v1/plugins/closeDesktopCard"),
  pluginsResizeDesktop: route("POST", "/api/v1/plugins/resizeDesktopCard"),
  pluginsListWidgetViews: route("GET", "/api/v1/plugins/listWidgetViews"),
  /** 插件页面的调用，父页面转来（插件 2.0，adr-030 补记）：{ id, method, params, frame } */
  pluginsRelay: route("POST", "/api/v1/plugins/relayPageCall"),
  /** 插件页面、组件格子露没露着：{ id, frame, visible: boolean | null, widget? }，null 是关了；格子带组件 id（插件接口 3.0） */
  pluginsPresence: route("POST", "/api/v1/plugins/reportPresence"),
  mcpList: route("GET", "/api/v1/mcp/listServers"),
  mcpAdd: route("POST", "/api/v1/mcp/addServers"),
  mcpUpdateServer: route("PUT", "/api/v1/mcp/updateServer"),
  mcpUpdateTool: route("PUT", "/api/v1/mcp/updateTool"),
  mcpUpdateSecret: route("PUT", "/api/v1/mcp/updateSecret"),
  mcpRestart: route("POST", "/api/v1/mcp/restartServer"),
  mcpDelete: route("DELETE", "/api/v1/mcp/deleteServer"),
  mcpCreateMount: route("POST", "/api/v1/mcp/createMount"),
  mcpDeleteMount: route("DELETE", "/api/v1/mcp/deleteMount"),
  /** 项目资源（adr-032 §4）：?project= 回按插件分组的清单和勾选 */
  resourcesList: route("GET", "/api/v1/resources/listResources"),
  /** { project, plugin, ids } */
  resourcesSave: route("PUT", "/api/v1/resources/saveSelection"),
  projectsList: route("GET", "/api/v1/projects/listProjects"),
  projectsAdd: route("POST", "/api/v1/projects/addProject"),
  projectsDelete: route("DELETE", "/api/v1/projects/deleteProject"),
  projectsOpen: route("POST", "/api/v1/projects/openProject"),
  projectsListFolders: route("GET", "/api/v1/projects/listFolders"),
  projectsGetPathKind: route("GET", "/api/v1/projects/getPathKind"),
  projectsPickFolder: route("POST", "/api/v1/projects/pickFolder"),
  projectsSaveVar: route("PUT", "/api/v1/projects/saveVar"),
  projectsDeleteVar: route("DELETE", "/api/v1/projects/deleteVar"),
  projectsListBranches: route("GET", "/api/v1/projects/listBranches"),
  projectsSaveBase: route("PUT", "/api/v1/projects/saveBase"),
  projectsSaveWorktree: route("PUT", "/api/v1/projects/saveWorktree"),
  goalsGet: route("GET", "/api/v1/goals/getGoal"),
  goalsSave: route("PUT", "/api/v1/goals/saveGoal"),
  goalsUpdate: route("PUT", "/api/v1/goals/updateGoal"),
  /** 外部管理者派活（adr-036） */
  jobsGetState: route("GET", "/api/v1/jobs/getState"),
  jobsGetJob: route("GET", "/api/v1/jobs/getJob"),
  jobsListEvents: route("GET", "/api/v1/jobs/listEvents"),
  jobsCreateManager: route("POST", "/api/v1/jobs/createManager"),
  jobsUpdateManager: route("PUT", "/api/v1/jobs/updateManager"),
  jobsDeleteManager: route("DELETE", "/api/v1/jobs/deleteManager"),
  jobsSaveSettings: route("PUT", "/api/v1/jobs/saveSettings"),
  jobsAnswerAsk: route("POST", "/api/v1/jobs/answerAsk"),
  jobsCancelJob: route("POST", "/api/v1/jobs/cancelJob"),
  jobsCloseJob: route("POST", "/api/v1/jobs/closeJob"),
  rolesList: route("GET", "/api/v1/roles/listRoles"),
  rolesSave: route("PUT", "/api/v1/roles/saveRole"),
  rolesDelete: route("DELETE", "/api/v1/roles/deleteRole"),
  rolesUpdateCall: route("PUT", "/api/v1/roles/updateCall"),
  sessionsListAgents: route("GET", "/api/v1/sessions/listAgents"),
  sessionsList: route("GET", "/api/v1/sessions/listSessions"),
  sessionsCreate: route("POST", "/api/v1/sessions/createSession"),
  sessionsGet: route("GET", "/api/v1/sessions/getSession"),
  sessionsGetEnvironment: route("GET", "/api/v1/sessions/getEnvironment"),
  sessionsGetTree: route("GET", "/api/v1/sessions/getTree"),
  sessionsUpdate: route("PUT", "/api/v1/sessions/updateSession"),
  sessionsDelete: route("DELETE", "/api/v1/sessions/deleteSession"),
  sessionsListKeptSpaces: route("GET", "/api/v1/sessions/listKeptSpaces"),
  sessionsDeleteKeptSpace: route("DELETE", "/api/v1/sessions/deleteKeptSpace"),
  sessionsSendPrompt: route("POST", "/api/v1/sessions/sendPrompt"),
  sessionsUploadFile: route("POST", "/api/v1/sessions/uploadFile", "raw"),
  sessionsGetFile: route("GET", "/api/v1/sessions/getFile", "raw"),
  sessionsListFiles: route("GET", "/api/v1/sessions/listFiles"),
  sessionsSteerTurn: route("POST", "/api/v1/sessions/steerTurn"),
  sessionsQueuePrompt: route("POST", "/api/v1/sessions/queuePrompt"),
  sessionsTakeQueued: route("POST", "/api/v1/sessions/takeQueued"),
  sessionsCancelTurn: route("POST", "/api/v1/sessions/cancelTurn"),
  sessionsStopTree: route("POST", "/api/v1/sessions/stopTree"),
  sessionsUndoReceipt: route("POST", "/api/v1/sessions/undoReceipt"),
  ownerListRequests: route("GET", "/api/v1/owner/listRequests"),
  ownerAnswerRequest: route("POST", "/api/v1/owner/answerRequest"),
  environmentGet: route("GET", "/api/v1/environment/getEnvironment"),
  environmentCheck: route("POST", "/api/v1/environment/checkEnvironment"),
  environmentUpdateChoice: route("PUT", "/api/v1/environment/updateChoice"),
  environmentPlanJobs: route("POST", "/api/v1/environment/planJobs"),
  environmentRunJobs: route("POST", "/api/v1/environment/runJobs"),
  environmentCancelJob: route("POST", "/api/v1/environment/cancelJob"),
  environmentOpenTerminal: route("POST", "/api/v1/environment/openTerminal"),
  environmentDeleteTool: route("DELETE", "/api/v1/environment/deleteTool"),
  codexGet: route("GET", "/api/v1/codex/getCodex"),
  codexUpdateConfig: route("PUT", "/api/v1/codex/updateConfig"),
  codexUpdateApiKey: route("PUT", "/api/v1/codex/updateApiKey"),
  agentsListSettings: route("GET", "/api/v1/agents/listSettings"),
  agentsRefreshCatalog: route("POST", "/api/v1/agents/refreshCatalog"),
  agentsUpdateDefault: route("PUT", "/api/v1/agents/updateDefault"),
  eventsStream: route("GET", "/api/v1/events/stream"),
  /** 推送的 WebSocket：窗口都走它（SSE 那条留给命令行），见 docs/rules/15-api.md §6 */
  eventsSocket: route("GET", "/api/v1/events/socket"),
} as const satisfies Record<string, RouteDef>;

export type RouteName = keyof typeof ROUTES;

export const PATH_PATTERN = /^\/api\/v1\/([a-z][a-zA-Z]*)\/([a-z][a-zA-Z]*)$/;

/** 动作名开头的动词决定方法：get/list → GET，update/save → PUT，delete → DELETE，别的 POST */
export function methodForAction(action: string): Method {
  if (/^(get|list|stream|socket)/.test(action)) return "GET";
  if (/^(update|save)/.test(action)) return "PUT";
  if (/^delete/.test(action)) return "DELETE";
  return "POST";
}
