import {
  Copy,
  Folder,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  History,
  MessagesSquare,
  MoreHorizontal,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { useAgents, useChatActions, useProjects, useSessions } from "../../hooks/use-chat.ts";
import { useMinuteClock } from "../../hooks/use-clock.ts";
import { useT } from "../../i18n/use-t.ts";
import { inClient, isDesktop } from "../../lib/platform.ts";
import { chatPanelId } from "../../panels/chat/chat-panels.ts";
import { requestSessionsScope } from "../../panels/sessions/sessions.ts";
import { AgentIcon } from "../agent-icon.tsx";
import { Collapse } from "../collapse.tsx";
import { Tip } from "../tooltip.tsx";
import { FolderPickerDialog } from "./folder-picker-dialog.tsx";
import { SESSIONS_PANEL } from "./panels.ts";
import { revealAddedProject } from "./project-added.ts";
import { byProject, loadCollapsed, reusableEmpty, saveCollapsed, toggled } from "./project-menu.ts";
import { ConfirmDialog, RenameDialog } from "./project-menu-dialogs.tsx";
import { ICON_BTN, Menu, SessionRow } from "./project-menu-items.tsx";
import { useShell } from "./shell-context.ts";
import { SIDEBAR_ROW } from "./sidebar-parts.tsx";

/**
 * 侧栏「项目」区块（adr-017，product.md 第 90 条），在插件分组下面（product.md 第 90 条，2026-12-04 用户定插件在上）。完整档直接列出项目和缩进的对话；
 * 仅图标档收成一个按钮，点开在旁边浮出同一张清单。对话行前的标记看对话状态（有卡片在等、在跑、出错）。
 */

const POPOVER_H = 420;

type Dialog =
  | { kind: "pickFolder" }
  | { kind: "remove"; project: Project }
  | { kind: "rename"; session: SessionMeta }
  | { kind: "delete"; session: SessionMeta };

interface Props {
  onOpenPanel(id: string): void;
  /** 桌面版右键「在右边分栏打开」；手机壳不传 */
  onSplitRight?(id: string): void;
  compact: boolean;
  /** 允许把对话行拖到右边 dockview 分栏（手机壳不开启） */
  draggable?: boolean;
  /** 手机抽屉模式：放大点按区至 >= 44px，悬停按钮改为常驻可见 */
  touch?: boolean;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
}

export function ProjectMenuGroup({
  onOpenPanel,
  onSplitRight,
  compact,
  draggable,
  touch,
  openPanels,
  activePanel,
}: Props) {
  const { t } = useT();
  const projects = useProjects();
  const sessions = useSessions();
  const agents = useAgents() ?? [];
  const actions = useChatActions();
  const grouped = useMemo(() => byProject(sessions), [sessions]);
  const [collapsed, setCollapsedState] = useState<ReadonlySet<string>>(loadCollapsed);
  // 关的时候留着内容，弹窗淡出时字不会先变空；n 让每次打开都是新的一份（改名框从当前标题开始）
  const [dialog, setDialog] = useState<{ d: Dialog; open: boolean; n: number }>();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const now = useMinuteClock();

  const setCollapsed = (id: string, collapse?: boolean) =>
    setCollapsedState((prev) => {
      const next = toggled(prev, id, collapse);
      if (next !== prev) saveCollapsed(next);
      return next;
    });
  const show = (d: Dialog) => {
    setPopoverOpen(false);
    setDialog((prev) => ({ d, open: true, n: (prev?.n ?? 0) + 1 }));
  };
  const hide = () => setDialog((prev) => prev && { ...prev, open: false });
  const open = (sessionId: string) => {
    onOpenPanel(chatPanelId(sessionId));
    setPopoverOpen(false);
  };
  const splitRight = onSplitRight
    ? (sessionId: string) => {
        onSplitRight(chatPanelId(sessionId));
        setPopoverOpen(false);
      }
    : undefined;
  /** 打开「对话」页：给了项目就只看它（侧栏项目的「查看这个项目的全部对话」），不给是全部 */
  const viewAll = (projectId?: string) => {
    requestSessionsScope(projectId);
    onOpenPanel(SESSIONS_PANEL);
    setPopoverOpen(false);
  };
  const archive = (session: SessionMeta) =>
    void actions.update.run(session.id, { archived: true }).then(
      (r) =>
        r &&
        // 行马上从侧栏消失：提示条上给一个「撤销」，不用去「全部对话 → 已归档」找（找茬 C17）
        toast.success(t("shell:projects.archivedToast", { name: session.title.trim() || t("chat:untitled") }), {
          action: {
            label: t("shell:projects.undoArchive"),
            onClick: () => void actions.update.run(session.id, { archived: false }),
          },
        }),
    );
  const create = async (projectId: string, agent: AgentId) => {
    const meta = reusableEmpty(sessions, projectId, agent) ?? (await actions.create.run(projectId, agent));
    if (!meta) return;
    setCollapsed(projectId, false);
    open(meta.id);
  };

  useEffect(() => {
    if (!compact) setPopoverOpen(false);
  }, [compact]);

  const add = t("shell:projects.add");
  const title = t("shell:projects.title");
  const allLabel = t("shell:projects.viewAll");
  const isEmpty = projects?.length === 0;
  const existingPaths = useMemo(() => new Set(projects?.map((p) => p.path)), [projects]);
  // 客户端内走系统选文件夹框；浏览器里打开自绘选文件夹对话框（product.md 第 117 条）
  const onAddProject = () =>
    inClient ? void actions.addProject.run().then(revealAddedProject) : show({ kind: "pickFolder" });
  const addButton = (primary: boolean) =>
    primary ? (
      <Tip label={add}>
        <Button
          size="icon-sm"
          data-project-add=""
          aria-label={add}
          disabled={actions.addProject.pending}
          onClick={onAddProject}
          className={cn("dm-touch-target rounded-md", touch && "size-11 rounded-lg")}
        >
          <FolderPlus />
        </Button>
      </Tip>
    ) : (
      <Tip label={add}>
        <button
          type="button"
          data-project-add=""
          aria-label={add}
          disabled={actions.addProject.pending}
          onClick={onAddProject}
          className={cn(ICON_BTN, touch && "size-11 rounded-md")}
        >
          <FolderPlus className={touch ? "size-4" : "size-3.5"} />
        </button>
      </Tip>
    );
  const list = (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between px-2 pt-1 pb-0.5">
        <span className="text-caption font-semibold tracking-wide text-muted-foreground">{title}</span>
        <span className="flex items-center gap-0.5">
          <Tip label={allLabel}>
            <button
              type="button"
              aria-label={allLabel}
              data-sessions-view-all
              onClick={() => viewAll()}
              className={cn(ICON_BTN, touch && "size-11 rounded-md")}
            >
              <History className={touch ? "size-4" : "size-3.5"} />
            </button>
          </Tip>
          {isEmpty ? null : addButton(false)}
        </span>
      </div>
      {isEmpty ? (
        <div className="mx-1 flex flex-col items-start gap-2 rounded-xl bg-secondary/40 px-3 py-2.5 ring-1 ring-border/70">
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("shell:projects.emptyProjects")}</p>
          {addButton(true)}
        </div>
      ) : (
        projects?.map((project) => (
          <ProjectRow
            key={project.id}
            project={project}
            sessions={grouped.get(project.id) ?? []}
            agents={agents}
            collapsed={collapsed.has(project.id)}
            draggable={draggable}
            touch={touch}
            now={now}
            creating={actions.create.pending}
            openPanels={openPanels}
            activePanel={activePanel}
            onToggle={() => setCollapsed(project.id)}
            onCreate={(agent) => void create(project.id, agent)}
            onReveal={() => void actions.revealProject.run(project.id)}
            onRemove={() => show({ kind: "remove", project })}
            onViewAll={() => viewAll(project.id)}
            onOpen={open}
            onSplitRight={splitRight}
            onRename={(session) => show({ kind: "rename", session })}
            onArchive={archive}
            onDelete={(session) => show({ kind: "delete", session })}
          />
        ))
      )}
    </div>
  );

  const chatActive = activePanel?.startsWith("chat:") ?? false;
  const anyWaiting = sessions?.some((s) => s.status === "waiting") ?? false;
  return (
    <>
      {compact ? (
        <DropdownMenu open={popoverOpen} onOpenChange={setPopoverOpen}>
          <Tip label={title} side="right" disabled={popoverOpen}>
            <DropdownMenuTrigger
              aria-label={title}
              aria-current={chatActive ? "page" : undefined}
              className={cn(
                SIDEBAR_ROW,
                "w-11 justify-center px-0",
                (chatActive || popoverOpen) && "bg-sidebar-accent text-sidebar-foreground",
              )}
            >
              <FolderKanban className="size-4" />
              {anyWaiting ? (
                <i aria-hidden className="absolute top-[6px] right-[6px] size-1.5 rounded-full bg-primary" />
              ) : null}
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent
            side="right"
            align="start"
            sideOffset={8}
            style={{ maxHeight: POPOVER_H }}
            className="w-64 rounded-xl p-2 shadow-dialog"
          >
            {list}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <section aria-label={title} className="mt-2 flex flex-col border-t border-sidebar-border/70 pt-2">
          {list}
        </section>
      )}
      {dialog ? <MenuDialog key={dialog.n} {...dialog} existingPaths={existingPaths} onClose={hide} /> : null}
    </>
  );
}

/** 当前那个弹窗：改名与选文件夹成功了才关（失败 useAction 已经提示过，留着改）；确认框做完就关 */
function MenuDialog({
  d,
  open,
  existingPaths,
  onClose,
}: {
  d: Dialog;
  open: boolean;
  existingPaths: ReadonlySet<string>;
  onClose(): void;
}) {
  const { t } = useT();
  const actions = useChatActions();
  if (d.kind === "pickFolder")
    return (
      <FolderPickerDialog
        open={open}
        pending={actions.addProject.pending}
        existingPaths={existingPaths}
        onClose={onClose}
        onConfirm={(path) =>
          void actions.addProject.run(path).then((p) => {
            if (!p) return;
            onClose();
            revealAddedProject(p);
          })
        }
      />
    );
  if (d.kind === "rename")
    return (
      <RenameDialog
        open={open}
        pending={actions.update.pending}
        initial={d.session.title}
        onClose={onClose}
        onConfirm={(title) => void actions.update.run(d.session.id, { title }).then((r) => r && onClose())}
      />
    );
  const remove = d.kind === "remove";
  const name = remove ? d.project.name : d.session.title.trim() || t("chat:untitled");
  return (
    <ConfirmDialog
      open={open}
      pending={remove ? actions.removeProject.pending : actions.remove.pending}
      title={t(remove ? "shell:projects.removeProjectTitle" : "shell:projects.deleteSessionTitle", { name })}
      note={t(remove ? "shell:projects.removeProjectNote" : "shell:projects.deleteSessionNote")}
      confirm={t(remove ? "shell:projects.removeConfirm" : "shell:projects.deleteConfirm")}
      onClose={onClose}
      onConfirm={() =>
        void (remove ? actions.removeProject.run(d.project.id) : actions.remove.run(d.session.id)).then(onClose)
      }
    />
  );
}

interface RowProps {
  project: Project;
  sessions: readonly SessionMeta[];
  agents: readonly AgentInfo[];
  collapsed: boolean;
  draggable?: boolean;
  touch?: boolean;
  now: number;
  creating: boolean;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
  onToggle(): void;
  onCreate(agent: AgentId): void;
  onReveal(): void;
  onRemove(): void;
  onViewAll(): void;
  onOpen(sessionId: string): void;
  onSplitRight?(sessionId: string): void;
  onRename(session: SessionMeta): void;
  onArchive(session: SessionMeta): void;
  onDelete(session: SessionMeta): void;
}

/** 一个项目：文件夹 + 名字，悬停露出「⋯」和「+」；展开时下面缩进列出它的对话 */
function ProjectRow(p: RowProps) {
  const { t } = useT();
  const [menus, setMenus] = useState(0);
  const track = (open: boolean) => setMenus((n) => Math.max(0, n + (open ? 1 : -1)));
  const { openSettings } = useShell();
  const newChat = t("shell:projects.newChat", { name: p.project.name });
  const more = t("shell:projects.more");
  const FolderIcon = p.collapsed ? Folder : FolderOpen;
  // 只认识一家且装着才直接开；有没装的也列出来，点它去设置的「环境」装（product.md 第 91 条）
  const only = p.agents.length === 1 && p.agents[0]?.installed ? p.agents[0] : undefined;
  const firstReady = p.agents.find((a) => a.installed);
  return (
    <div className="flex flex-col">
      <div
        data-project-id={p.project.id}
        className={cn(
          "group/project relative flex items-center rounded-lg transition-colors duration-(--dur-1) hover:bg-sidebar-accent/55",
          p.touch ? "min-h-11" : "h-[30px]",
        )}
      >
        <Tip label={p.project.path} side="right" disabled={menus > 0}>
          <button
            type="button"
            aria-expanded={!p.collapsed}
            aria-label={t(p.collapsed ? "shell:projects.expandProject" : "shell:projects.collapseProject", {
              name: p.project.name,
            })}
            onClick={p.onToggle}
            className={cn(
              "dm-press-row flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg pl-2 text-left text-body font-medium text-sidebar-foreground/90 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring",
              p.touch ? "min-h-11 pr-24" : "pr-2",
            )}
          >
            <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            {/* 名字平时用满整行；露出右边两个按钮时在按钮底下淡掉（只是遮罩，不重排） */}
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                !p.touch &&
                  (menus > 0
                    ? "[mask-image:linear-gradient(to_left,transparent_3.25rem,black_4.5rem)]"
                    : "group-focus-within/project:[mask-image:linear-gradient(to_left,transparent_3.25rem,black_4.5rem)] group-hover/project:[mask-image:linear-gradient(to_left,transparent_3.25rem,black_4.5rem)]"),
              )}
            >
              {p.project.name}
            </span>
          </button>
        </Tip>
        <div
          className={cn(
            "absolute right-1 flex items-center gap-0.5 transition-opacity duration-(--dur-1)",
            p.touch || menus > 0
              ? "opacity-100"
              : "dm-hover-reveal opacity-0 group-focus-within/project:opacity-100 group-hover/project:opacity-100",
          )}
        >
          <Menu
            label={more}
            icon={<MoreHorizontal className={p.touch ? "size-4" : "size-3.5"} />}
            onOpenChange={track}
            width="w-52"
            className={p.touch ? "size-11 rounded-md" : undefined}
          >
            <DropdownMenuItem
              onClick={() =>
                void navigator.clipboard
                  .writeText(p.project.name)
                  .then(() => toast.success(t("shell:projects.copiedName")))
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
                disabled={p.creating}
                onClick={() => p.onCreate(only.id)}
                className={cn(ICON_BTN, p.touch && "size-11 rounded-md")}
              >
                <Plus className={p.touch ? "size-4" : "size-3.5"} />
              </button>
            </Tip>
          ) : (
            <Menu
              label={newChat}
              icon={<Plus className={p.touch ? "size-4" : "size-3.5"} />}
              onOpenChange={track}
              disabled={p.creating}
              className={p.touch ? "size-11 rounded-md" : undefined}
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
            p.sessions.map((session) => {
              const pid = chatPanelId(session.id);
              // 一个项目只占一个 Tab 停靠点（当前开着的那行，没有就第一行），组内用上下键走（找茬 C21）
              const stop = p.sessions.find((s) => p.activePanel === chatPanelId(s.id))?.id ?? p.sessions[0]?.id;
              return (
                <SessionRow
                  key={session.id}
                  session={session}
                  now={p.now}
                  open={p.openPanels.has(pid)}
                  active={p.activePanel === pid}
                  tabStop={session.id === stop}
                  draggable={p.draggable}
                  touch={p.touch}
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
