/**
 * 缓存的键：唯一出处（docs/rules/15-api.md §8）。作废一律按前缀。
 * 推送事件到了按这张表写缓存（hooks/use-events.ts）。
 */
export const qk = {
  appInfo: ["app", "info"] as const,
  appProcesses: ["app", "processes"] as const,
  storage: ["storage", "summary"] as const,
  /** MCP 集中管理器的整张表（adr-016） */
  mcp: ["mcp"] as const,
  /** 项目资源（adr-032 §4）：一个项目能用哪些（作废整块用 ["resources"]） */
  resources: (project: string) => ["resources", project] as const,
  /** 对话与项目（adr-017）：项目清单、网页选文件夹、认识的 agent、对话清单、一个对话叠好的内容、环境信息、没答的主人请求 */
  projects: ["projects"] as const,
  folders: (path?: string) => ["projects", "folders", path ?? ""] as const,
  /** 项目里一个路径是文件还是文件夹（对话里的链接画什么图标、点了交给谁） */
  pathKind: (project: string, path: string) => ["projects", "pathKind", project, path] as const,
  /** 项目设置（adr-031）：分支清单、留着的工作区 */
  projectBranches: (id: string) => ["projects", "branches", id] as const,
  keptSpaces: (id: string) => ["projects", "kept", id] as const,
  agents: ["sessions", "agents"] as const,
  sessions: ["sessions", "list"] as const,
  session: (id: string) => ["sessions", "detail", id] as const,
  environment: (id: string) => ["sessions", "env", id] as const,
  /** 附件（adr-033）：一个附件的字节换成的 blob 地址（内容按哈希命名、不会变）；@ 引用的文件列表 */
  chatFile: (session: string, stored: string, as: "url" | "text") => ["attachments", session, stored, as] as const,
  fileHits: (session: string, q: string) => ["fileHits", session, q] as const,
  /** 派子 agent（adr-026）：角色和评分、某个主对话的目标、某个对话所在的任务树（作废整块用 ["sessions", "tree"]） */
  roles: ["roles"] as const,
  /** 外部管理者派的活单（adr-036）：连接、活单、名额设置一整张；一路活的详情 */
  jobs: ["jobs"] as const,
  job: (id: string) => ["jobs", "detail", id] as const,
  goal: (session: string) => ["goals", session] as const,
  taskTree: (id: string) => ["sessions", "tree", id] as const,
  /** 「环境」：本机依赖和安装任务（adr-018） */
  envTools: ["environment"] as const,
  codex: ["codex"] as const,
  agentSettings: ["agents", "settings"] as const,
  settings: ["settings"] as const,
  dock: ["dock"] as const,
  workbench: (session: string) => ["dock", "workbench", session] as const,
  update: ["update", "state"] as const,
  pins: ["pins"] as const,
  island: ["island", "layout"] as const,
  editing: ["ui", "editing"] as const,
  permissions: ["permissions"] as const,
  placements: (place: string) => ["placements", place] as const,
  /** 正在播放（带封面的那一份；推送来的不带封面，见 widgets/system/media-feed.ts） */
  media: ["media", "nowPlaying"] as const,
  /** Discord「正在收听」同步的状态和设置 */
  discord: ["discord", "state"] as const,
  /** 外来插件：装了哪些、组件现在的样子、某个插件的设置（作废整块用 ["plugins"]） */
  plugins: ["plugins", "list"] as const,
  /** 已装插件有没有新版本（product.md 第 103 条） */
  pluginUpdates: ["plugins", "updates"] as const,
  pluginViews: ["plugins", "views"] as const,
  pluginSettings: (id: string) => ["plugins", "settings", id] as const,
  desktopCards: ["plugins", "desktop"] as const,
  desktopExpanded: ["plugins", "desktop", "expanded"] as const,
};
