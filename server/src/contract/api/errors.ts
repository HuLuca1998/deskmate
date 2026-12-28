/**
 * 错误码表：唯一出处（docs/rules/15-api.md §5）。
 * 码的前三位 = HTTP 状态，后两位在同一状态下编号；码不复用、不改义，作废的留着不删。
 * key 是词条的键（界面按它翻译，中英两份都要有），hint 是给命令行和 AI 看的英文说明。
 */
export interface ErrorDef {
  code: number;
  key: string;
  hint: string;
}

const def = (code: number, key: string, hint: string): ErrorDef => ({
  code,
  key,
  hint,
});

export const ERRORS = {
  badJson: def(
    40000,
    "err.request.badJson",
    "The request body is not valid JSON.",
  ),
  invalid: def(
    40001,
    "err.validation.invalid",
    "A field is missing or has a wrong value; see params.field.",
  ),
  unauthorized: def(
    40100,
    "err.auth.token",
    "Missing or wrong token; the CLI reads it from runtime.json.",
  ),
  forbidden: def(
    40300,
    "err.auth.host",
    "Only requests to 127.0.0.1 or localhost are accepted.",
  ),
  notFound: def(
    40400,
    "err.route.notFound",
    "No such endpoint; run `deskmate routes` to list them.",
  ),
  methodNotAllowed: def(
    40500,
    "err.route.method",
    "Wrong HTTP method for this endpoint.",
  ),
  updateDevBuild: def(
    40900,
    "err.update.devBuild",
    "Development builds only announce updates; install a packaged build.",
  ),
  updateNoTarget: def(
    40901,
    "err.update.noTarget",
    "There is no newer version to install; check for updates first.",
  ),
  updateNoAsset: def(
    40902,
    "err.update.noAsset",
    "The release has no download for this machine (params.arch).",
  ),
  tooLarge: def(
    41300,
    "err.request.tooLarge",
    "The request body is over 1 MB.",
  ),
  tooManyStreams: def(
    42900,
    "err.events.tooMany",
    "Too many event streams are open.",
  ),
  internal: def(
    50000,
    "err.internal",
    "Something went wrong inside Deskmate; look up the traceId in the log.",
  ),
  /** 界面、命令行这一头连不上本机服务（server 自己不会回这两个） */
  offline: def(
    50300,
    "err.network.offline",
    "Cannot reach the local Deskmate service; is the app running?",
  ),
  timeout: def(
    50400,
    "err.network.timeout",
    "The local Deskmate service did not answer in time.",
  ),
  updateNoReleases: def(
    50201,
    "err.update.noReleases",
    "The release repository has no published versions (params.repo).",
  ),
  updateGithub: def(
    50202,
    "err.update.github",
    "GitHub answered with an error (params.status).",
  ),
  updateNetwork: def(
    50203,
    "err.update.network",
    "Could not reach the release server (params.detail).",
  ),
  updateDownload: def(
    50204,
    "err.update.download",
    "The download failed (params.detail).",
  ),
  updateStalled: def(
    50205,
    "err.update.stalled",
    "No bytes arrived for too long (params.seconds); it will resume.",
  ),
  updateBadBundle: def(
    50206,
    "err.update.badBundle",
    "The downloaded package is not a complete Deskmate.app.",
  ),
  updateChecksum: def(
    50213,
    "err.update.checksum",
    "The update package failed SHA-256 verification.",
  ),
  updateReplace: def(
    50207,
    "err.update.replace",
    "Could not replace the installed app (params.detail).",
  ),
  pluginBadSource: def(
    40002,
    "err.plugin.badSource",
    "The plugin source must be an https/ssh git URL or a local path.",
  ),
  pluginNotFound: def(
    40401,
    "err.plugin.notFound",
    "No installed plugin has this id (params.id).",
  ),
  pluginStageGone: def(
    40402,
    "err.plugin.stageGone",
    "The checked plugin expired; inspect it again before installing.",
  ),
  pluginExists: def(
    40903,
    "err.plugin.exists",
    "Another plugin with this id is installed from a different source (params.id).",
  ),
  pluginBadManifest: def(
    42200,
    "err.plugin.badManifest",
    "The plugin manifest deskmate-plugin.json is missing or wrong; see params.fields.",
  ),
  pluginIncompatible: def(
    42201,
    "err.plugin.incompatible",
    "The plugin needs plugin API params.need, this app has params.have.",
  ),
  pluginPermission: def(
    40302,
    "err.plugin.permission",
    "The plugin did not declare this permission (params.name).",
  ),
  mediaUnavailable: def(
    50301,
    "err.media.unavailable",
    "Now playing is not available on this Mac (media-control missing or not working).",
  ),
  pluginRateLimited: def(
    42901,
    "err.plugin.rateLimited",
    "The plugin called the host too often; slow down and retry.",
  ),
  pluginFetch: def(
    50209,
    "err.plugin.fetch",
    "The request the plugin asked for failed (params.detail).",
  ),
  pluginCallFailed: def(
    50214,
    "err.plugin.callFailed",
    "The plugin's backend threw while handling a page call; params.detail is its message.",
  ),
  pluginGit: def(
    50208,
    "err.plugin.git",
    "Git failed while fetching the plugin (params.detail).",
  ),
  mcpNotFound: def(
    40403,
    "err.mcp.notFound",
    "No MCP server has this id (params.id); list them with GET /api/v1/mcp/listServers.",
  ),
  mcpBadConfig: def(
    40003,
    "err.mcp.badConfig",
    "The MCP server config is wrong; params.bad lists the server names that could not be read.",
  ),
  chatBadPath: def(
    40004,
    "err.chat.badPath",
    "The project path is not an existing folder on this computer (params.path).",
  ),
  chatProjectNotFound: def(
    40404,
    "err.chat.projectNotFound",
    "No project has this id (params.id); list them with GET /api/v1/projects/listProjects.",
  ),
  chatProjectDirMissing: def(
    40410,
    "err.chat.projectDirMissing",
    "The project's folder is no longer on this computer (params.path); put it back and the project works again.",
  ),
  chatSessionNotFound: def(
    40405,
    "err.chat.sessionNotFound",
    "No conversation has this id (params.id); list them with GET /api/v1/sessions/listSessions.",
  ),
  chatAttachmentNotFound: def(
    40411,
    "err.chat.attachmentNotFound",
    "This conversation has no stored attachment with that name (it was deleted or never uploaded).",
  ),
  chatAskNotFound: def(
    40406,
    "err.chat.askNotFound",
    "This request is no longer waiting for an answer (answered, expired or cancelled).",
  ),
  chatReceiptNotFound: def(
    40409,
    "err.chat.receiptNotFound",
    "This conversation has no undoable receipt with this call id (params.call).",
  ),
  chatReceiptFailed: def(
    50212,
    "err.chat.receiptFailed",
    "The plugin could not undo or redo its change; params.detail has its reason.",
  ),
  chatSpaceNotRemoved: def(
    50215,
    "err.chat.spaceNotRemoved",
    "The kept worktree folder could not be deleted (params.path); check its permissions or delete it by hand.",
  ),
  chatBusy: def(
    40904,
    "err.chat.busy",
    "A turn is still running in this conversation; wait for it or cancel it first.",
  ),
  chatSteerFailed: def(
    40910,
    "err.chat.steerFailed",
    "The running turn cannot take this message right now (the agent is starting, compacting, or cannot be steered); send it with sendPrompt after the turn ends.",
  ),
  chatQueueFull: def(
    40912,
    "err.chat.queueFull",
    "Too many messages are already queued in this conversation; wait for the turn to end or take some back with takeQueued.",
  ),
  chatAgentMissing: def(
    42202,
    "err.chat.agentMissing",
    "The agent command (params.command) was not found; install it under Settings → Environment.",
  ),
  envNoCopy: def(
    40407,
    "err.env.noCopy",
    "That path is not one of the copies found for this tool (params.tool); rescan with POST /api/v1/environment/checkEnvironment.",
  ),
  envNotRemovable: def(
    40905,
    "err.env.notRemovable",
    "Only the copy Deskmate installed itself can be removed here (params.tool).",
  ),
  envNothingToRun: def(
    42203,
    "err.env.nothingToRun",
    "None of the requested items can be installed or updated from here; see the tool's link instead.",
  ),
  codexLocked: def(
    40906,
    "err.codex.locked",
    "This key in config.toml is written in a form Deskmate does not edit (params.key: multi-line, array or inline table); edit the file by hand.",
  ),
  codexProviderInUse: def(
    40907,
    "err.codex.providerInUse",
    "This provider (params.id) is the one model_provider points at; switch model_provider first, then remove it.",
  ),
  codexAuthUnreadable: def(
    40908,
    "err.codex.authUnreadable",
    "The codex auth.json exists but is not a JSON object; Deskmate will not overwrite it. Fix or move the file first.",
  ),
  codexConfigUnreadable: def(
    40911,
    "err.codex.configUnreadable",
    "The codex config.toml exists but cannot be read (params.path: no permission, or it is not a file); Deskmate will not overwrite it. Fix or move the file first.",
  ),
  agentNoCatalog: def(
    40909,
    "err.agents.noCatalog",
    "The model list for this agent (params.agent) has not been fetched yet; refresh it first.",
  ),
  chatAgentFailed: def(
    50210,
    "err.chat.agentFailed",
    "The agent failed to start or answer (params.detail).",
  ),
  gitFailed: def(
    50211,
    "err.git.failed",
    "Git exited with an error; params.detail has the last line of stderr.",
  ),
  gitTimeout: def(50401, "err.git.timeout", "Git did not finish in time."),
} as const satisfies Record<string, ErrorDef>;

/** 码对应的 HTTP 状态：前三位 */
export function httpStatus(code: number): number {
  return code === 0 ? 200 : Math.floor(code / 100);
}

/**
 * 接口和业务层抛的错：带码和参数，不带句子。接口层把它包成信封；
 * 别的异常一律当 50000，细节只进日志（15-api §5）。
 */
export class ApiError extends Error {
  readonly def: ErrorDef;
  readonly params: Record<string, string | number>;

  constructor(def: ErrorDef, params: Record<string, string | number> = {}) {
    super(def.key);
    this.def = def;
    this.params = params;
  }
}

/** 给人看的一句：界面按 key 翻译，这里给命令行和日志用 hint */
export function describe(code: number): ErrorDef | undefined {
  return Object.values(ERRORS).find((e) => e.code === code);
}
