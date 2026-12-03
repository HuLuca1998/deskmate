import {
  AlertCircle,
  Copy,
  Folder,
  FolderOpen,
  LoaderCircle,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { AgentId, AgentInfo, Project, SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId, relativeTimeParts } from "../../panels/chat/chat-panels.ts";

interface SessionItemProps {
  session: SessionMeta;
  now: number;
  isOpen: boolean;
  isActive: boolean;
  waiting: boolean;
  onOpen(): void;
  onRename(): void;
  onDelete(): void;
}

/** 单个项目下缩进排列的对话行：标题、状态标记、相对时间、悬停/右键操作菜单 */
function SessionRow({ session, now, isOpen, isActive, waiting, onOpen, onRename, onDelete }: SessionItemProps) {
  const { t } = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const title = session.title.trim() || t("chat:untitled");
  const rel = relativeTimeParts(session.updatedAt, now);
  const relText = rel.key === "justNow" ? t("chat:time.justNow") : t(`chat:time.${rel.key}`, { count: rel.count });
  const running = session.status === "running" || session.status === "starting";
  const failed = session.status === "error";

  return (
    <div
      className={cn(
        "group/session relative flex h-[30px] items-center rounded-lg transition-[background-color,color] duration-(--dur-1)",
        isActive
          ? "bg-sidebar-accent text-sidebar-foreground shadow-[inset_0_0_0_1px_var(--border)]"
          : "hover:bg-sidebar-accent/65",
      )}
    >
      <button
        type="button"
        title={title}
        data-chat-session={session.id}
        aria-current={isActive ? "page" : undefined}
        onClick={onOpen}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuOpen(true);
        }}
        className={cn(
          "flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-lg pr-9 pl-2.5 text-left text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          isActive
            ? "font-medium text-sidebar-foreground"
            : isOpen
              ? "text-sidebar-foreground/90"
              : "text-muted-foreground group-hover/session:text-sidebar-foreground",
        )}
      >
        {waiting ? (
          <>
            <i aria-hidden className="size-[7px] shrink-0 rounded-full bg-primary ring-2 ring-primary/25" />
            <span className="sr-only">{t("chat:status.waiting")}</span>
          </>
        ) : running ? (
          <>
            <LoaderCircle
              aria-hidden
              className="size-3 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
            />
            <span className="sr-only">{t("chat:status.running")}</span>
          </>
        ) : failed ? (
          <>
            <AlertCircle aria-hidden className="size-3 shrink-0 text-destructive" />
            <span className="sr-only">{t("chat:status.error")}</span>
          </>
        ) : null}
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </button>

      {/* 右侧：平时显示相对时间，悬停或打开菜单时淡出露出操作按钮 */}
      <span
        aria-hidden={menuOpen}
        className={cn(
          "pointer-events-none absolute right-2 text-[11px] text-muted-foreground/75 tabular-nums transition-opacity duration-(--dur-1)",
          menuOpen ? "opacity-0" : "opacity-100 group-hover/session:opacity-0 group-focus-within/session:opacity-0",
        )}
      >
        {relText}
      </span>

      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          title={t("shell:projects.sessionMore")}
          aria-label={t("shell:projects.sessionMore")}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "absolute right-1 grid size-6 place-items-center rounded-md text-muted-foreground transition-[opacity,background-color,color] duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            menuOpen ? "opacity-100" : "opacity-0 group-hover/session:opacity-100",
          )}
        >
          <MoreHorizontal className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="w-36">
          <DropdownMenuItem onClick={onRename}>
            <Pencil />
            {t("shell:projects.renameSession")}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2 />
            {t("shell:projects.deleteSession")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export interface ProjectMenuRowProps {
  project: Project;
  sessions: readonly SessionMeta[];
  agents: readonly AgentInfo[];
  collapsed: boolean;
  now: number;
  creating: boolean;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
  waitingSessions: ReadonlySet<string>;
  onToggleCollapse(): void;
  onCreateSession(agent: AgentId): void;
  onRevealProject(): void;
  onRemoveProject(): void;
  onOpenSession(sessionId: string): void;
  onRenameSession(session: SessionMeta): void;
  onDeleteSession(session: SessionMeta): void;
}

/** 单个项目行（文件夹图标 + 名字 + 悬停操作）以及其下缩进排列的对话列表 */
export function ProjectMenuRow(props: ProjectMenuRowProps) {
  const { project, sessions, agents, collapsed } = props;
  const { t } = useT();
  const [moreOpen, setMoreOpen] = useState(false);
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);

  const installedAgents = agents.filter((a) => a.installed);
  const singleAgent = installedAgents.length === 1 ? installedAgents[0] : undefined;
  const newChatLabel = t("shell:projects.newChat", { name: project.name });
  const moreLabel = t("shell:projects.more");
  const toggleLabel = t(collapsed ? "shell:projects.expandProject" : "shell:projects.collapseProject", {
    name: project.name,
  });

  const actionsVisible = moreOpen || agentMenuOpen;

  const copyName = () => {
    void navigator.clipboard.writeText(project.name).then(() => {
      toast.success(t("shell:projects.copiedName"));
    });
  };

  return (
    <div className="flex flex-col gap-0.5">
      <div className="group/project relative flex h-[30px] items-center rounded-lg transition-colors duration-(--dur-1) hover:bg-sidebar-accent/55">
        <button
          type="button"
          title={project.path}
          aria-expanded={!collapsed}
          aria-label={toggleLabel}
          onClick={props.onToggleCollapse}
          className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg pr-14 pl-2 text-left text-[13px] font-medium text-sidebar-foreground/90 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          {collapsed ? (
            <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="min-w-0 flex-1 truncate">{project.name}</span>
        </button>

        {/* 悬停项目行右侧露出「⋯」与「+」图标按钮（对齐参考截图） */}
        <div
          className={cn(
            "absolute right-1 flex items-center gap-0.5 transition-opacity duration-(--dur-1)",
            actionsVisible
              ? "opacity-100"
              : "opacity-0 group-hover/project:opacity-100 group-focus-within/project:opacity-100",
          )}
        >
          <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
            <DropdownMenuTrigger
              title={moreLabel}
              aria-label={moreLabel}
              onClick={(e) => e.stopPropagation()}
              className="grid size-6 place-items-center rounded-md text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <MoreVertical className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="start" className="w-44">
              <DropdownMenuItem onClick={copyName}>
                <Copy />
                {t("shell:projects.copyName")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={props.onRevealProject}>
                <FolderOpen />
                {t("shell:projects.revealInFinder")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={props.onRemoveProject}>
                <Trash2 />
                {t("shell:projects.removeProject")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {singleAgent ? (
            <button
              type="button"
              title={newChatLabel}
              aria-label={newChatLabel}
              disabled={props.creating}
              onClick={(e) => {
                e.stopPropagation();
                props.onCreateSession(singleAgent.id);
              }}
              className="grid size-6 place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.92] disabled:opacity-40"
            >
              <Plus className="size-3.5" />
            </button>
          ) : (
            <DropdownMenu open={agentMenuOpen} onOpenChange={setAgentMenuOpen}>
              <DropdownMenuTrigger
                title={newChatLabel}
                aria-label={newChatLabel}
                disabled={props.creating}
                onClick={(e) => e.stopPropagation()}
                className="grid size-6 place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.92] disabled:opacity-40"
              >
                <Plus className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="start" className="w-48">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("shell:projects.chooseAgent")}</DropdownMenuLabel>
                  {agents.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">
                      {t("shell:projects.noInstalledAgents")}
                    </div>
                  ) : (
                    agents.map((agent) => (
                      <DropdownMenuItem
                        key={agent.id}
                        disabled={!agent.installed || props.creating}
                        onClick={() => props.onCreateSession(agent.id)}
                        className="justify-between"
                      >
                        <span className="truncate">{agent.name}</span>
                        {!agent.installed ? (
                          <span className="ml-2 shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {t("shell:projects.notInstalled")}
                          </span>
                        ) : null}
                      </DropdownMenuItem>
                    ))
                  )}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* 缩进的对话清单 */}
      {!collapsed ? (
        <div className="flex flex-col gap-0.5 pl-4">
          {sessions.length === 0 ? (
            <p className="m-0 px-2.5 py-1 text-xs text-muted-foreground/65">{t("shell:projects.noSessions")}</p>
          ) : (
            sessions.map((session) => {
              const pid = chatPanelId(session.id);
              const waiting = props.waitingSessions.has(session.id) || session.status === "waiting";
              return (
                <SessionRow
                  key={session.id}
                  session={session}
                  now={props.now}
                  isOpen={props.openPanels.has(pid)}
                  isActive={props.activePanel === pid}
                  waiting={waiting}
                  onOpen={() => props.onOpenSession(session.id)}
                  onRename={() => props.onRenameSession(session)}
                  onDelete={() => props.onDeleteSession(session)}
                />
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
