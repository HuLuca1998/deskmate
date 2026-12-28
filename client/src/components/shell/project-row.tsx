import {
  Copy,
  Folder,
  FolderOpen,
  FolderX,
  MessagesSquare,
  MoreHorizontal,
  Plus,
  Settings2,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { AgentId, AgentInfo, Project, SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { useT } from "../../i18n/use-t.ts";
import { copyText } from "../../lib/copy-text.ts";
import { isDesktop } from "../../lib/platform.ts";
import { chatPanelId } from "../../panels/chat/chat-panels.ts";
import { AgentIcon } from "../agent-icon.tsx";
import { Collapse } from "../collapse.tsx";
import { Tip } from "../tooltip.tsx";
import { nested } from "./project-menu.ts";
import { ICON_BTN, Menu, SessionRow } from "./project-menu-items.tsx";
import { useShell } from "./shell-context.ts";

interface RowProps {
  project: Project;
  sessions: readonly SessionMeta[];
  agents: readonly AgentInfo[];
  collapsed: boolean;
  draggable?: boolean;
  now: number;
  creating: boolean;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
  onToggle(): void;
  onCreate(agent: AgentId): void;
  onReveal(): void;
  onRemove(): void;
  onSettings(): void;
  onViewAll(): void;
  onOpen(sessionId: string): void;
  onSplitRight?(sessionId: string): void;
  onRename(session: SessionMeta): void;
  onArchive(session: SessionMeta): void;
  onDelete(session: SessionMeta): void;
}

/** 一个项目：文件夹 + 名字，悬停露出「⋯」和「+」；展开时下面缩进列出它的对话 */
export function ProjectRow(p: RowProps) {
  const { t } = useT();
  // 子代理的对话挂在派它的那个对话下面（product.md 第 145 条）
  const rows = useMemo(() => nested(p.sessions), [p.sessions]);
  // 「⋯」菜单自己管开合：右键项目行、⇧F10、菜单键也开它（product.md 第 90 条写的是「右键」，以前只有悬停的「⋯」）
  const [moreOpen, setMoreOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const menus = (moreOpen ? 1 : 0) + (adding ? 1 : 0);
  const { openSettings } = useShell();
  // 项目的文件夹不在了（被删、挪走、外接盘没挂上）：这一行标出来，说清怎么办；这时开新对话也起不来，「+」先不给点
  const missing = p.project.missing === true;
  const gone = t("shell:projects.missing", { path: p.project.path });
  const newChat = missing ? gone : t("shell:projects.newChat", { name: p.project.name });
  const more = t("shell:projects.more");
  const FolderIcon = missing ? FolderX : p.collapsed ? Folder : FolderOpen;
  // 只认识一家且装着才直接开；有没装的也列出来，点它去设置的「环境」装（product.md 第 91 条）
  const only = p.agents.length === 1 && p.agents[0]?.installed ? p.agents[0] : undefined;
  const firstReady = p.agents.find((a) => a.installed);
  return (
    <div className="flex flex-col">
      <div
        data-project-id={p.project.id}
        data-project-missing={missing ? "" : undefined}
        className="group/project relative flex h-[30px] items-center rounded-lg transition-colors duration-(--dur-1) hover:bg-sidebar-accent/55"
      >
        <Tip label={missing ? gone : p.project.path} side="right" disabled={menus > 0}>
          <button
            type="button"
            aria-expanded={!p.collapsed}
            aria-label={`${t(p.collapsed ? "shell:projects.expandProject" : "shell:projects.collapseProject", {
              name: p.project.name,
            })}${missing ? ` · ${gone}` : ""}`}
            onClick={p.onToggle}
            onContextMenu={(e) => {
              e.preventDefault();
              setMoreOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
                e.preventDefault();
                setMoreOpen(true);
              }
            }}
            className="dm-press-row flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg pr-2 pl-2 text-left text-body font-medium text-sidebar-foreground/90 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring"
          >
            <FolderIcon
              className={cn("size-3.5 shrink-0", missing ? "text-warn" : "text-muted-foreground")}
              aria-hidden
            />
            {/* 名字平时用满整行；露出右边两个按钮时在按钮底下淡掉（只是遮罩，不重排） */}
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                menus > 0
                  ? "[mask-image:linear-gradient(to_left,transparent_3.25rem,black_4.5rem)]"
                  : "group-focus-within/project:[mask-image:linear-gradient(to_left,transparent_3.25rem,black_4.5rem)] group-hover/project:[mask-image:linear-gradient(to_left,transparent_3.25rem,black_4.5rem)]",
                missing && "text-muted-foreground",
              )}
            >
              {p.project.name}
            </span>
          </button>
        </Tip>
        <div
          className={cn(
            "absolute right-1 flex items-center gap-0.5 transition-opacity duration-(--dur-1)",
            menus > 0
              ? "opacity-100"
              : "opacity-0 group-focus-within/project:opacity-100 group-hover/project:opacity-100",
          )}
        >
          <Menu
            label={more}
            icon={<MoreHorizontal className="size-3.5" />}
            open={moreOpen}
            onOpenChange={setMoreOpen}
            width="w-52"
          >
            <DropdownMenuItem
              onClick={() =>
                void copyText(p.project.name).then((ok) =>
                  ok ? toast.success(t("shell:projects.copiedName")) : toast.error(t("common:copyFailed")),
                )
              }
            >
              <Copy />
              {t("shell:projects.copyName")}
            </DropdownMenuItem>
            {isDesktop ? (
              <DropdownMenuItem onClick={p.onReveal}>
                <FolderOpen />
                {t("shell:projects.revealInFinder")}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem data-project-settings-open="" onClick={p.onSettings}>
              <Settings2 />
              {t("shell:projects.settings")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={p.onViewAll}>
              <MessagesSquare />
              {t("shell:projects.viewProject")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={p.onRemove}>
              <Trash2 />
              {t("shell:projects.removeProject")}
            </DropdownMenuItem>
          </Menu>
          {only ? (
            <Tip label={newChat}>
              <button
                type="button"
                aria-label={newChat}
                disabled={p.creating || missing}
                onClick={() => p.onCreate(only.id)}
                className={ICON_BTN}
              >
                <Plus className="size-3.5" />
              </button>
            </Tip>
          ) : (
            <Menu
              label={newChat}
              icon={<Plus className="size-3.5" />}
              onOpenChange={setAdding}
              disabled={p.creating || missing}
            >
              {/* 组标题必须在组里：Base UI 的 GroupLabel 不在 Group 里会抛错，整个页面被卸掉、黑屏（2026-12-04） */}
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("shell:projects.chooseAgent")}</DropdownMenuLabel>
                {p.agents.length === 0 ? (
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">
                    {t("shell:projects.noInstalledAgents")}
                  </div>
                ) : (
                  p.agents.map((agent) => (
                    <DropdownMenuItem
                      key={agent.id}
                      disabled={p.creating}
                      onClick={() => (agent.installed ? p.onCreate(agent.id) : openSettings("environment"))}
                      className="justify-between"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <AgentIcon
                          icon={agent.icon}
                          className={cn("size-3.5", !agent.installed && "text-muted-foreground opacity-70")}
                        />
                        <span className={cn("truncate", !agent.installed && "text-muted-foreground")}>
                          {agent.name}
                        </span>
                      </span>
                      {agent.installed ? null : (
                        <span className="ml-2 shrink-0 rounded bg-secondary px-1.5 py-0.5 text-2xs text-muted-foreground">
                          {t("shell:projects.installInSettings")}
                        </span>
                      )}
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuGroup>
            </Menu>
          )}
        </div>
      </div>
      <Collapse open={!p.collapsed}>
        <div className="flex flex-col gap-0.5 pt-0.5 pl-4">
          {p.sessions.length === 0 ? (
            // 空项目：直接给一个看得见的「新建对话」，不用先悬停找「+」（找茬外壳 #10）
            firstReady ? (
              <button
                type="button"
                data-project-empty-new=""
                disabled={p.creating}
                onClick={() => p.onCreate(firstReady.id)}
                className="dm-press-row flex h-[30px] items-center gap-1.5 rounded-lg px-2.5 text-left text-xs text-muted-foreground outline-none hover:bg-sidebar-accent/55 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring"
              >
                <Plus className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{t("shell:projects.startChat", { agent: firstReady.name })}</span>
              </button>
            ) : (
              <p className="m-0 px-2.5 py-1 text-xs text-muted-foreground">{t("shell:projects.noSessions")}</p>
            )
          ) : (
            rows.map(({ session, depth }) => {
              const pid = chatPanelId(session.id);
              // 一个项目只占一个 Tab 停靠点（当前开着的那行，没有就第一行），组内用上下键走（找茬 C21）
              const stop = p.sessions.find((s) => p.activePanel === chatPanelId(s.id))?.id ?? rows[0]?.session.id;
              return (
                <SessionRow
                  key={session.id}
                  session={session}
                  depth={depth}
                  now={p.now}
                  open={p.openPanels.has(pid)}
                  active={p.activePanel === pid}
                  tabStop={session.id === stop}
                  draggable={p.draggable}
                  onOpen={() => p.onOpen(session.id)}
                  onSplitRight={p.onSplitRight ? () => p.onSplitRight?.(session.id) : undefined}
                  onRename={() => p.onRename(session)}
                  onArchive={() => p.onArchive(session)}
                  onDelete={() => p.onDelete(session)}
                />
              );
            })
          )}
        </div>
      </Collapse>
    </div>
  );
}
