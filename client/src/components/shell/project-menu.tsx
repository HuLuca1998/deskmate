import { FolderKanban, FolderPlus, History } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { AgentId, Project, SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { useAgents, useAllSessions, useChatActions, useProjects } from "../../hooks/use-chat.ts";
import { useMinuteClock } from "../../hooks/use-clock.ts";
import { useT } from "../../i18n/use-t.ts";
import { inClient } from "../../lib/platform.ts";
import { chatPanelId } from "../../panels/chat/chat-panels.ts";
import { requestSessionsScope } from "../../panels/sessions/sessions.ts";
import { ProjectSettingsDialog } from "../projects/project-settings.tsx";
import { Tip, TipButton } from "../tooltip.tsx";
import { FolderPickerDialog } from "./folder-picker-dialog.tsx";
import { SESSIONS_PANEL } from "./panels.ts";
import { revealAddedProject } from "./project-added.ts";
import { byProject, loadCollapsed, reusableEmpty, saveCollapsed, toggled } from "./project-menu.ts";
import { ConfirmDialog, RenameDialog } from "./project-menu-dialogs.tsx";
import { ICON_BTN } from "./project-menu-items.tsx";
import { ProjectRow } from "./project-row.tsx";
import { SIDEBAR_ROW } from "./sidebar-parts.tsx";

/**
 * 侧栏「项目」区块（adr-017，product.md 第 90 条），在插件分组下面（product.md 第 90 条，2026-12-04 用户定插件在上）。完整档直接列出项目和缩进的对话；
 * 仅图标档收成一个按钮，点开在旁边浮出同一张清单。对话行前的标记看对话状态（有卡片在等、在跑、出错）。
 */

const POPOVER_H = 420;

type Dialog =
  | { kind: "pickFolder" }
  | { kind: "remove"; project: Project }
  | { kind: "settings"; project: Project }
  | { kind: "rename"; session: SessionMeta }
  | { kind: "delete"; session: SessionMeta };

interface Props {
  onOpenPanel(id: string): void;
  /** 右键「在右边分栏打开」 */
  onSplitRight?(id: string): void;
  compact: boolean;
  /** 允许把对话行拖到右边 dockview 分栏 */
  draggable?: boolean;
  openPanels: ReadonlySet<string>;
  activePanel: string | undefined;
}

export function ProjectMenuGroup({ onOpenPanel, onSplitRight, compact, draggable, openPanels, activePanel }: Props) {
  const { t } = useT();
  const projects = useProjects();
  // 含子代理的对话：在侧栏里挂在上级下面（product.md 第 145 条，改掉 adr-026 §7 的「不进侧栏」）
  const sessions = useAllSessions();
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
    inClient
      ? void actions.addProject.run().then((p) => revealAddedProject(p, !!p && existingPaths.has(p.path)))
      : show({ kind: "pickFolder" });
  const addButton = (primary: boolean) =>
    primary ? (
      <TipButton
        label={add}
        size="icon-sm"
        data-project-add=""
        disabled={actions.addProject.pending}
        onClick={onAddProject}
        className="rounded-md"
      >
        <FolderPlus />
      </TipButton>
    ) : (
      <Tip label={add}>
        <button
          type="button"
          data-project-add=""
          aria-label={add}
          disabled={actions.addProject.pending}
          onClick={onAddProject}
          className={ICON_BTN}
        >
          <FolderPlus className="size-3.5" />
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
              className={ICON_BTN}
            >
              <History className="size-3.5" />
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
            now={now}
            creating={actions.create.pending}
            openPanels={openPanels}
            activePanel={activePanel}
            onToggle={() => setCollapsed(project.id)}
            onCreate={(agent) => void create(project.id, agent)}
            onReveal={() => void actions.revealProject.run(project.id)}
            onRemove={() => show({ kind: "remove", project })}
            onSettings={() => show({ kind: "settings", project })}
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
  const sessions = useAllSessions();
  const projects = useProjects();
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
            revealAddedProject(p, !!p && existingPaths.has(p.path));
          })
        }
      />
    );
  if (d.kind === "settings") {
    // 弹窗开着时项目清单可能更新（改了变量、基础分支）：拿最新的那份
    const project = projects?.find((p) => p.id === d.project.id) ?? d.project;
    return <ProjectSettingsDialog open={open} project={project} onClose={onClose} />;
  }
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
  const doomed = remove ? (sessions?.filter((s) => s.projectId === d.project.id).length ?? 0) : 0;
  const name = remove ? d.project.name : d.session.title.trim() || t("chat:untitled");
  return (
    <ConfirmDialog
      open={open}
      pending={remove ? actions.removeProject.pending : actions.remove.pending}
      title={t(remove ? "shell:projects.removeProjectTitle" : "shell:projects.deleteSessionTitle", { name })}
      note={
        remove
          ? // 会删掉多少条对话写明白（含归档的）：一个项目可能有几十条，「对话记录会删掉」看不出分量
            doomed > 0
            ? t("shell:projects.removeProjectNoteCount", { count: doomed })
            : t("shell:projects.removeProjectNote")
          : t("shell:projects.deleteSessionNote")
      }
      confirm={t(remove ? "shell:projects.removeConfirm" : "shell:projects.deleteConfirm")}
      onClose={onClose}
      onConfirm={() =>
        void (remove ? actions.removeProject.run(d.project.id) : actions.remove.run(d.session.id)).then(onClose)
      }
    />
  );
}
