import type { DockviewApi } from "dockview-react";
import {
  AlertCircle,
  Copy,
  Folder,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  LoaderCircle,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { AgentId, AgentInfo, Project, SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { useAgents, useChatActions, useProjects, useSessions } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId, relativeTime } from "../../panels/chat/chat-panels.ts";
import { openPanel } from "./menu-panel.tsx";
import { badgeOf, byProject, loadCollapsed, popoverAt, saveCollapsed, toggled } from "./project-menu.ts";
import { ConfirmDialog, RenameDialog } from "./project-menu-dialogs.tsx";

/**
 * 侧栏「项目」区块（adr-017，product.md 第 90 条），在固定面板和插件分组之间。完整档直接列出项目和缩进的对话；
 * 仅图标档收成一个按钮，点开在旁边浮出同一张清单。对话行前的标记看对话状态（有卡片在等、在跑、出错）。
 */

const ICON_BTN =
  "grid size-6 place-items-center rounded-md text-muted-foreground transition-[opacity,background-color,color,transform] duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.92] disabled:opacity-40";
const POPOVER_H = 420;

type Dialog =
  | { kind: "remove"; project: Project }
  | { kind: "rename"; session: SessionMeta }
  | { kind: "delete"; session: SessionMeta };

interface Props {
  containerApi: DockviewApi;
  compact: boolean;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
}

export function ProjectMenuGroup({ containerApi, compact, openPanels, activePanel }: Props) {
  const { t } = useT();
  const projects = useProjects();
  const sessions = useSessions();
  const agents = useAgents() ?? [];
  const actions = useChatActions();
  const grouped = useMemo(() => byProject(sessions), [sessions]);
  const [collapsed, setCollapsedState] = useState<ReadonlySet<string>>(loadCollapsed);
  // 关的时候留着内容，弹窗淡出时字不会先变空；n 让每次打开都是新的一份（改名框从当前标题开始）
  const [dialog, setDialog] = useState<{ d: Dialog; open: boolean; n: number }>();
  const [popover, setPopover] = useState<{ top: number; left: number }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const floating = useRef<HTMLDivElement>(null);
  const now = useMinuteClock();

  const setCollapsed = (id: string, collapse?: boolean) =>
    setCollapsedState((prev) => {
      const next = toggled(prev, id, collapse);
      if (next !== prev) saveCollapsed(next);
      return next;
    });
  const show = (d: Dialog) => setDialog((prev) => ({ d, open: true, n: (prev?.n ?? 0) + 1 }));
  const hide = () => setDialog((prev) => prev && { ...prev, open: false });
  const open = (sessionId: string) => {
    openPanel(containerApi, chatPanelId(sessionId));
    setPopover(undefined);
  };
  const create = async (projectId: string, agent: AgentId) => {
    const meta = await actions.create.run(projectId, agent);
    if (!meta) return;
    setCollapsed(projectId, false);
    open(meta.id);
  };

  useEffect(() => {
    if (!compact) setPopover(undefined);
  }, [compact]);
  useDismiss(popover !== undefined, [trigger, floating], () => setPopover(undefined));

  const add = t("shell:projects.add");
  const title = t("shell:projects.title");
  const addButton = (primary: boolean) => (
    <button
      type="button"
      title={add}
      aria-label={add}
      disabled={actions.addProject.pending}
      onClick={() => void actions.addProject.run()}
      className={cn(ICON_BTN, primary && "size-7 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90")}
    >
      <FolderPlus className="size-3.5" />
    </button>
  );
  const list = (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between px-2 pt-1 pb-0.5">
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground/85">{title}</span>
        {addButton(false)}
      </div>
      {projects?.length === 0 ? (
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
            now={now}
            creating={actions.create.pending}
            openPanels={openPanels}
            activePanel={activePanel}
            onToggle={() => setCollapsed(project.id)}
            onCreate={(agent) => void create(project.id, agent)}
            onReveal={() => void actions.revealProject.run(project.id)}
            onRemove={() => show({ kind: "remove", project })}
            onOpen={open}
            onRename={(session) => show({ kind: "rename", session })}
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
        <>
          <button
            ref={trigger}
            type="button"
            title={title}
            aria-label={title}
            aria-expanded={popover !== undefined}
            aria-current={chatActive ? "page" : undefined}
            onClick={() => {
              const rect = trigger.current?.getBoundingClientRect();
              setPopover((v) => (v || !rect ? undefined : popoverAt(rect, window.innerHeight, POPOVER_H)));
            }}
            className={cn(
              "relative flex h-[34px] w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-[background-color,color,transform] duration-(--dur-1) outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.97]",
              (chatActive || popover) && "bg-sidebar-accent text-sidebar-foreground",
            )}
          >
            <FolderKanban className="size-4" />
            {anyWaiting ? (
              <i aria-hidden className="absolute top-[6px] right-[6px] size-1.5 rounded-full bg-primary" />
            ) : null}
          </button>
          {popover
            ? createPortal(
                <div
                  ref={floating}
                  style={{ ...popover, maxHeight: POPOVER_H }}
                  className="fixed z-50 w-64 animate-[dm-pop-in_var(--dur-2)_var(--ease-pop)_backwards] overflow-y-auto rounded-xl bg-popover p-2 text-popover-foreground shadow-dialog ring-1 ring-border motion-reduce:animate-none"
                >
                  {list}
                </div>,
                document.body,
              )
            : null}
        </>
      ) : (
        <section aria-label={title} className="my-2 flex flex-col border-y border-sidebar-border/70 py-2">
          {list}
        </section>
      )}
      {dialog ? <MenuDialog key={dialog.n} {...dialog} onClose={hide} /> : null}
    </>
  );
}

/** 当前那个弹窗：改名成功了才关（失败 useAction 已经提示过，留着改）；确认框做完就关 */
function MenuDialog({ d, open, onClose }: { d: Dialog; open: boolean; onClose(): void }) {
  const { t } = useT();
  const actions = useChatActions();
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
  now: number;
  creating: boolean;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
  onToggle(): void;
  onCreate(agent: AgentId): void;
  onReveal(): void;
  onRemove(): void;
  onOpen(sessionId: string): void;
  onRename(session: SessionMeta): void;
  onDelete(session: SessionMeta): void;
}

/** 一个项目：文件夹 + 名字，悬停露出「⋯」和「+」；展开时下面缩进列出它的对话 */
function ProjectRow(p: RowProps) {
  const { t } = useT();
  const [menus, setMenus] = useState(0);
  const track = (open: boolean) => setMenus((n) => Math.max(0, n + (open ? 1 : -1)));
  const installed = p.agents.filter((a) => a.installed);
  const newChat = t("shell:projects.newChat", { name: p.project.name });
  const more = t("shell:projects.more");
  const FolderIcon = p.collapsed ? Folder : FolderOpen;
  const only = installed.length === 1 ? installed[0] : undefined;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="group/project relative flex h-[30px] items-center rounded-lg transition-colors duration-(--dur-1) hover:bg-sidebar-accent/55">
        <button
          type="button"
          title={p.project.path}
          aria-expanded={!p.collapsed}
          aria-label={t(p.collapsed ? "shell:projects.expandProject" : "shell:projects.collapseProject", {
            name: p.project.name,
          })}
          onClick={p.onToggle}
          className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg pr-14 pl-2 text-left text-[13px] font-medium text-sidebar-foreground/90 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{p.project.name}</span>
        </button>
        <div
          className={cn(
            "absolute right-1 flex items-center gap-0.5 transition-opacity duration-(--dur-1)",
            menus > 0
              ? "opacity-100"
              : "opacity-0 group-focus-within/project:opacity-100 group-hover/project:opacity-100",
          )}
        >
          <Menu label={more} icon={<MoreVertical className="size-3.5" />} onOpenChange={track} width="w-44">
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
            <DropdownMenuItem onClick={p.onReveal}>
              <FolderOpen />
              {t("shell:projects.revealInFinder")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={p.onRemove}>
              <Trash2 />
              {t("shell:projects.removeProject")}
            </DropdownMenuItem>
          </Menu>
          {only ? (
            <button
              type="button"
              title={newChat}
              aria-label={newChat}
              disabled={p.creating}
              onClick={() => p.onCreate(only.id)}
              className={ICON_BTN}
            >
              <Plus className="size-3.5" />
            </button>
          ) : (
            <Menu label={newChat} icon={<Plus className="size-3.5" />} onOpenChange={track} disabled={p.creating}>
              <DropdownMenuLabel>{t("shell:projects.chooseAgent")}</DropdownMenuLabel>
              {p.agents.length === 0 ? (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">{t("shell:projects.noInstalledAgents")}</div>
              ) : (
                p.agents.map((agent) => (
                  <DropdownMenuItem
                    key={agent.id}
                    disabled={!agent.installed || p.creating}
                    onClick={() => p.onCreate(agent.id)}
                    className="justify-between"
                  >
                    <span className="truncate">{agent.name}</span>
                    {agent.installed ? null : (
                      <span className="ml-2 shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {t("shell:projects.notInstalled")}
                      </span>
                    )}
                  </DropdownMenuItem>
                ))
              )}
            </Menu>
          )}
        </div>
      </div>
      {p.collapsed ? null : (
        <div className="flex flex-col gap-0.5 pl-4">
          {p.sessions.length === 0 ? (
            <p className="m-0 px-2.5 py-1 text-xs text-muted-foreground/65">{t("shell:projects.noSessions")}</p>
          ) : (
            p.sessions.map((session) => {
              const pid = chatPanelId(session.id);
              return (
                <SessionRow
                  key={session.id}
                  session={session}
                  now={p.now}
                  open={p.openPanels.has(pid)}
                  active={p.activePanel === pid}
                  onOpen={() => p.onOpen(session.id)}
                  onRename={() => p.onRename(session)}
                  onDelete={() => p.onDelete(session)}
                />
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

const BADGES = {
  waiting: <i aria-hidden className="size-[7px] shrink-0 rounded-full bg-primary ring-2 ring-primary/25" />,
  running: (
    <LoaderCircle
      aria-hidden
      className="size-3 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
    />
  ),
  error: <AlertCircle aria-hidden className="size-3 shrink-0 text-destructive" />,
};

/** 一个对话：状态标记、标题、相对时间；悬停或右键露出操作菜单 */
function SessionRow(p: {
  session: SessionMeta;
  now: number;
  open: boolean;
  active: boolean;
  onOpen(): void;
  onRename(): void;
  onDelete(): void;
}) {
  const { t } = useT();
  const [menu, setMenu] = useState(false);
  const title = p.session.title.trim() || t("chat:untitled");
  const rel = relativeTime(p.session.updatedAt, p.now);
  const badge = badgeOf(p.session.status);
  return (
    <div
      className={cn(
        "group/session relative flex h-[30px] items-center rounded-lg transition-[background-color,color] duration-(--dur-1)",
        p.active
          ? "bg-sidebar-accent text-sidebar-foreground shadow-[inset_0_0_0_1px_var(--border)]"
          : "hover:bg-sidebar-accent/65",
      )}
    >
      <button
        type="button"
        title={title}
        data-chat-session={p.session.id}
        aria-current={p.active ? "page" : undefined}
        onClick={p.onOpen}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(true);
        }}
        className={cn(
          "flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-lg pr-9 pl-2.5 text-left text-[12.5px] outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          p.active
            ? "font-medium text-sidebar-foreground"
            : p.open
              ? "text-sidebar-foreground/90"
              : "text-muted-foreground group-hover/session:text-sidebar-foreground",
        )}
      >
        {badge ? (
          <>
            {BADGES[badge]}
            <span className="sr-only">{t(`chat:status.${badge}`)}</span>
          </>
        ) : null}
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </button>
      {/* 平时显示相对时间，悬停或开着菜单时淡出，露出操作按钮 */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute right-2 text-[11px] text-muted-foreground/75 tabular-nums transition-opacity duration-(--dur-1)",
          menu ? "opacity-0" : "group-focus-within/session:opacity-0 group-hover/session:opacity-0",
        )}
      >
        {rel.key === "justNow" ? t("chat:time.justNow") : t(`chat:time.${rel.key}`, { count: rel.count })}
      </span>
      <Menu
        label={t("shell:projects.sessionMore")}
        icon={<MoreHorizontal className="size-3.5" />}
        open={menu}
        onOpenChange={setMenu}
        width="w-36"
        className={cn(
          "absolute right-1",
          menu ? "opacity-100" : "opacity-0 group-hover/session:opacity-100 focus-visible:opacity-100",
        )}
      >
        <DropdownMenuItem onClick={p.onRename}>
          <Pencil />
          {t("shell:projects.renameSession")}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={p.onDelete}>
          <Trash2 />
          {t("shell:projects.deleteSession")}
        </DropdownMenuItem>
      </Menu>
    </div>
  );
}

/** 图标按钮 + 往右弹的下拉菜单 */
function Menu(p: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange(open: boolean): void;
  disabled?: boolean;
  width?: string;
  className?: string;
}) {
  return (
    <DropdownMenu open={p.open} onOpenChange={p.onOpenChange}>
      <DropdownMenuTrigger
        title={p.label}
        aria-label={p.label}
        disabled={p.disabled}
        onClick={(e) => e.stopPropagation()}
        className={cn(ICON_BTN, p.className)}
      >
        {p.icon}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className={p.width ?? "w-48"}>
        {p.children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 相对时间（5m、3h）每 30 秒刷一次 */
function useMinuteClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** 浮层开着时：按 Esc、点到外面就关；点到它弹出的子菜单、对话框不算外面 */
function useDismiss(active: boolean, inside: RefObject<HTMLElement | null>[], close: () => void) {
  const latest = useRef({ inside, close });
  latest.current = { inside, close };
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && latest.current.close();
    const onDown = (e: PointerEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (latest.current.inside.some((r) => r.current?.contains(el))) return;
      if (el?.closest("[data-slot='dropdown-menu-content'], [data-slot='dialog-content']")) return;
      latest.current.close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [active]);
}
