import type { DockviewApi } from "dockview-react";
import { FolderKanban, FolderPlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import type { AgentId, Project, SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { useAgents, useChatActions, useOwnerRequests, useProjects, useSessions } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId } from "../../panels/chat/chat-panels.ts";
import { openPanel } from "./menu-panel.tsx";
import { DeleteSessionDialog, RemoveProjectDialog, RenameSessionDialog } from "./project-menu-dialogs.tsx";
import { ProjectMenuRow } from "./project-menu-row.tsx";
import { loadCollapsedProjects, saveCollapsedProjects } from "./project-menu-storage.ts";

interface ProjectMenuGroupProps {
  containerApi: DockviewApi;
  compact: boolean;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
}

/**
 * 侧栏「项目」区块（docs/adr-017-对话与项目.md，product.md 第 90 条）：
 * 位于固定面板与插件菜单分组之间。完整档直接展开项目与缩进对话列表；
 * 仅图标档收成一枚图标触发器，点开或悬停在侧边浮出完整项目与对话列表。
 */
export function ProjectMenuGroup({ containerApi, compact, openPanels, activePanel }: ProjectMenuGroupProps) {
  const { t } = useT();
  const projects = useProjects();
  const sessions = useSessions();
  const agents = useAgents() ?? [];
  const ownerRequests = useOwnerRequests();
  const actions = useChatActions();

  const [collapsed, setCollapsed] = useState<Set<string>>(() => loadCollapsedProjects());
  const [removingProject, setRemovingProject] = useState<Project | null>(null);
  const [renamingSession, setRenamingSession] = useState<SessionMeta | null>(null);
  const [deletingSession, setDeletingSession] = useState<SessionMeta | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // 紧凑档浮层状态
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // 每 30 秒轻刷相对时间（5m / 3h / 1d）
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!compact) setPopoverOpen(false);
  }, [compact]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopoverOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      // 点击 Base UI 弹出的子菜单或对话框时不要把项目浮层误关掉
      if (
        target instanceof Element &&
        target.closest("[data-slot='dropdown-menu-content'], [data-slot='dialog-content']")
      ) {
        return;
      }
      setPopoverOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [popoverOpen]);

  const sessionsByProject = useMemo(() => {
    const map = new Map<string, SessionMeta[]>();
    for (const s of sessions ?? []) {
      const list = map.get(s.projectId);
      if (list) list.push(s);
      else map.set(s.projectId, [s]);
    }
    return map;
  }, [sessions]);

  const waitingSessions = useMemo(() => {
    const set = new Set<string>();
    for (const r of ownerRequests ?? []) set.add(r.sessionId);
    return set;
  }, [ownerRequests]);

  const anyChatActive = Boolean(activePanel?.startsWith("chat:"));
  const anyWaiting = waitingSessions.size > 0 || (sessions ?? []).some((s) => s.status === "waiting");

  const toggleCollapse = useCallback((projectId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      saveCollapsedProjects(next);
      return next;
    });
  }, []);

  const handleCreateSession = useCallback(
    async (projectId: string, agent: AgentId) => {
      const created = await actions.create.run(projectId, agent);
      if (!created) return;
      // 建好新对话时确保所属项目是展开的，并立刻打开面板
      setCollapsed((prev) => {
        if (!prev.has(projectId)) return prev;
        const next = new Set(prev);
        next.delete(projectId);
        saveCollapsedProjects(next);
        return next;
      });
      openPanel(containerApi, chatPanelId(created.id));
      setPopoverOpen(false);
    },
    [actions.create, containerApi],
  );

  const handleOpenSession = useCallback(
    (sessionId: string) => {
      openPanel(containerApi, chatPanelId(sessionId));
      setPopoverOpen(false);
    },
    [containerApi],
  );

  const addLabel = t("shell:projects.add");
  const titleLabel = t("shell:projects.title");

  const listBody = (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between px-2 pt-1 pb-0.5">
        <span className="text-[11px] font-semibold tracking-wide text-muted-foreground/85">{titleLabel}</span>
        <button
          type="button"
          title={addLabel}
          aria-label={addLabel}
          disabled={actions.addProject.pending}
          onClick={() => void actions.addProject.run()}
          className="grid size-6 place-items-center rounded-md text-muted-foreground transition-[background-color,color,transform] duration-(--dur-1) outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.92] disabled:opacity-40"
        >
          <FolderPlus className="size-3.5" />
        </button>
      </div>

      {projects === undefined ? null : projects.length === 0 ? (
        <div className="mx-1 flex flex-col items-start gap-2 rounded-xl bg-secondary/40 px-3 py-2.5 ring-1 ring-border/70">
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("shell:projects.emptyProjects")}</p>
          <button
            type="button"
            title={addLabel}
            aria-label={addLabel}
            disabled={actions.addProject.pending}
            onClick={() => void actions.addProject.run()}
            className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground transition-[opacity,transform] duration-(--dur-1) outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.94] disabled:opacity-40"
          >
            <FolderPlus className="size-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {projects.map((project) => (
            <ProjectMenuRow
              key={project.id}
              project={project}
              sessions={sessionsByProject.get(project.id) ?? []}
              agents={agents}
              collapsed={collapsed.has(project.id)}
              now={now}
              creating={actions.create.pending}
              openPanels={openPanels}
              activePanel={activePanel}
              waitingSessions={waitingSessions}
              onToggleCollapse={() => toggleCollapse(project.id)}
              onCreateSession={(agent) => void handleCreateSession(project.id, agent)}
              onRevealProject={() => void actions.revealProject.run(project.id)}
              onRemoveProject={() => setRemovingProject(project)}
              onOpenSession={handleOpenSession}
              onRenameSession={setRenamingSession}
              onDeleteSession={setDeletingSession}
            />
          ))}
        </div>
      )}
    </div>
  );

  const openCompactPopover = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const maxTop = Math.max(12, window.innerHeight - 420);
      setPos({ top: Math.min(rect.top, maxTop), left: rect.right + 8 });
    }
    setPopoverOpen((v) => !v);
  };

  return (
    <>
      {compact ? (
        <>
          <button
            ref={triggerRef}
            type="button"
            title={titleLabel}
            aria-label={titleLabel}
            aria-expanded={popoverOpen}
            aria-current={anyChatActive ? "page" : undefined}
            onClick={openCompactPopover}
            className={cn(
              "relative flex h-[34px] w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-[background-color,color,transform] duration-(--dur-1) outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-[0.97]",
              (anyChatActive || popoverOpen) && "bg-sidebar-accent text-sidebar-foreground",
            )}
          >
            <FolderKanban className="size-4" />
            {anyWaiting ? (
              <i aria-hidden className="absolute top-[6px] right-[6px] size-1.5 rounded-full bg-primary" />
            ) : null}
          </button>
          {popoverOpen
            ? createPortal(
                <div
                  ref={popoverRef}
                  style={{ top: pos.top, left: pos.left }}
                  className="fixed z-50 max-h-[420px] w-64 animate-[dm-pop-in_var(--dur-2)_var(--ease-pop)_backwards] overflow-y-auto rounded-xl bg-popover p-2 text-popover-foreground shadow-dialog ring-1 ring-border motion-reduce:animate-none"
                >
                  {listBody}
                </div>,
                document.body,
              )
            : null}
        </>
      ) : (
        <section aria-label={titleLabel} className="my-2 flex flex-col border-y border-sidebar-border/70 py-2">
          {listBody}
        </section>
      )}

      <RemoveProjectDialog
        project={removingProject}
        pending={actions.removeProject.pending}
        onClose={() => setRemovingProject(null)}
        onConfirm={(project) => {
          void actions.removeProject.run(project.id).then(() => setRemovingProject(null));
        }}
      />

      <RenameSessionDialog
        session={renamingSession}
        pending={actions.update.pending}
        onClose={() => setRenamingSession(null)}
        onConfirm={(session, title) => {
          void actions.update.run(session.id, { title }).then((res) => {
            if (res !== undefined) setRenamingSession(null);
          });
        }}
      />

      <DeleteSessionDialog
        session={deletingSession}
        pending={actions.remove.pending}
        onClose={() => setDeletingSession(null)}
        onConfirm={(session) => {
          void actions.remove.run(session.id).then(() => setDeletingSession(null));
        }}
      />
    </>
  );
}
