import { Archive, ArchiveRestore, LoaderCircle, MessagesSquare, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { badgeOf } from "../../components/shell/project-menu.ts";
import { ConfirmDialog } from "../../components/shell/project-menu-dialogs.tsx";
import { BADGES } from "../../components/shell/project-menu-items.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useChatActions, useProjects, useSessions } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId, relativeTime } from "../chat/chat-panels.ts";
import {
  type SessionRowData,
  type SessionsTab,
  scopeOf,
  sessionsView,
  subscribeSessionsScope,
  takeSessionsScope,
} from "./sessions.ts";

/**
 * 「对话」页（product.md 第 90 条 2026-12-04 追加，参考 Claude 桌面版的会话页、Codex 的归档列表）：
 * 活跃 / 已归档两栏，按项目筛、按字搜；一行一个对话，点开就是对话面板，悬停露出归档（或取消归档）和删除。
 */
export function SessionsPanel({ onOpenPanel }: { onOpenPanel(id: string): void }) {
  const { t } = useT();
  const sessions = useSessions();
  const projects = useProjects();
  const actions = useChatActions();
  const [tab, setTab] = useState<SessionsTab>("active");
  const [query, setQuery] = useState("");
  const [projectId, setProjectId] = useState<string | undefined>();
  const [deleting, setDeleting] = useState<{ session: SessionMeta; open: boolean }>();
  const now = useClock();

  // 侧栏项目的「查看全部对话」带着项目过来：换成只看它、回到活跃、清掉搜索
  const applyScope = useCallback(() => {
    const scope = takeSessionsScope();
    if (!scope) return;
    setProjectId(scope.projectId);
    setTab("active");
    setQuery("");
  }, []);
  useEffect(() => {
    applyScope();
    return subscribeSessionsScope(applyScope);
  }, [applyScope]);

  const untitled = t("chat:untitled");
  const scoped = projectId ? projects?.find((p) => p.id === projectId) : undefined;
  // 筛着的项目被移除了：退回看全部（不然筛选条没了、列表一直是空的）
  const scope = scopeOf(projectId, projects);
  const view = useMemo(
    () => sessionsView(sessions, projects, { tab, query, projectId: scope, untitled }),
    [sessions, projects, tab, query, scope, untitled],
  );
  const archive = (s: SessionMeta, archived: boolean) => void actions.update.run(s.id, { archived });

  return (
    <div className="h-full overflow-y-auto overscroll-contain bg-background text-foreground [background-image:var(--panel-glow)]">
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-4 px-5 pt-6 pb-[max(5rem,var(--safe-bottom))]">
        <header className="flex items-start gap-3.5">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary shadow-[inset_0_0_0_1px_var(--border)]">
            <MessagesSquare className="size-5" aria-hidden />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="m-0 text-lg font-semibold tracking-tight">{t("shell:sessions.title")}</h1>
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("shell:sessions.subtitle")}</p>
          </div>
        </header>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            className="inline-flex h-7 items-center gap-0.5 rounded-md bg-secondary/75 p-0.5 shadow-[inset_0_0_0_1px_var(--border)]"
          >
            {(["active", "archived"] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                data-sessions-tab={id}
                onClick={() => setTab(id)}
                className={cn(
                  "dm-press flex h-6 items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  tab === id
                    ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`shell:sessions.${id}`)}
                <span
                  className={cn(
                    "text-caption tabular-nums",
                    tab === id ? "text-primary-text/80" : "text-muted-foreground",
                  )}
                >
                  {view.counts[id]}
                </span>
              </button>
            ))}
          </div>
          {scoped ? (
            <span className="flex h-7 items-center gap-1 rounded-full bg-primary-soft pr-1 pl-2.5 text-xs text-primary-text ring-1 ring-inset ring-primary-border">
              <span className="max-w-48 truncate">{t("shell:sessions.onlyProject", { name: scoped.name })}</span>
              <Tip label={t("shell:sessions.allProjects")}>
                <button
                  type="button"
                  aria-label={t("shell:sessions.allProjects")}
                  onClick={() => setProjectId(undefined)}
                  className="dm-press-icon dm-touch-target grid size-5 place-items-center rounded-full outline-none hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3" />
                </button>
              </Tip>
            </span>
          ) : null}
          <div className="relative ml-auto w-full sm:w-60">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              enterKeyHint="search"
              value={query}
              placeholder={t("shell:sessions.search")}
              aria-label={t("shell:sessions.search")}
              className={cn("h-8 pl-8 text-xs select-text md:text-xs", query && "pr-8")}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
            {query ? (
              <Tip label={t("shell:sessions.clearSearch")}>
                <button
                  type="button"
                  aria-label={t("shell:sessions.clearSearch")}
                  onClick={() => setQuery("")}
                  className="dm-press-icon dm-touch-target absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3.5" />
                </button>
              </Tip>
            ) : null}
          </div>
        </div>

        {sessions === undefined ? (
          <div className="grid place-items-center py-16 text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin" aria-hidden />
          </div>
        ) : view.rows.length === 0 ? (
          <p className="m-0 rounded-xl bg-secondary/25 px-4 py-12 text-center text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
            {query.trim()
              ? t("shell:sessions.noMatch")
              : t(tab === "active" ? "shell:sessions.emptyActive" : "shell:sessions.emptyArchived")}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0" data-sessions-list={tab}>
            {view.rows.map((row) => (
              <Row
                key={row.session.id}
                row={row}
                now={now}
                untitled={untitled}
                onOpen={() => onOpenPanel(chatPanelId(row.session.id))}
                onArchive={(archived) => archive(row.session, archived)}
                onDelete={() => setDeleting({ session: row.session, open: true })}
              />
            ))}
          </ul>
        )}
      </div>
      {deleting ? (
        <ConfirmDialog
          open={deleting.open}
          pending={actions.remove.pending}
          title={t("shell:projects.deleteSessionTitle", { name: deleting.session.title.trim() || untitled })}
          note={t("shell:projects.deleteSessionNote")}
          confirm={t("shell:projects.deleteConfirm")}
          onClose={() => setDeleting((d) => d && { ...d, open: false })}
          onConfirm={() =>
            void actions.remove.run(deleting.session.id).then(() => setDeleting((d) => d && { ...d, open: false }))
          }
        />
      ) : null}
    </div>
  );
}

const ROW_BTN =
  "dm-press-icon dm-touch-target grid size-7 place-items-center rounded-md text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/** 一行：agent 图标、标题、项目、时间；悬停时时间淡出、露出归档和删除（只动透明度，不重排） */
function Row(p: {
  row: SessionRowData;
  now: number;
  untitled: string;
  onOpen(): void;
  onArchive(archived: boolean): void;
  onDelete(): void;
}) {
  const { t } = useT();
  const { session, project } = p.row;
  const title = session.title.trim() || p.untitled;
  const archived = session.archivedAt !== undefined;
  const rel = relativeTime(archived ? (session.archivedAt ?? 0) : session.updatedAt, p.now);
  const time = rel.key === "justNow" ? t("chat:time.justNow") : t(`chat:time.${rel.key}`, { count: rel.count });
  const archiveLabel = t(archived ? "shell:sessions.unarchive" : "shell:sessions.archive");
  const badge = badgeOf(session.status);
  return (
    <li className="group/row relative flex h-12 items-center border-b border-border/60 last:border-b-0">
      <button
        type="button"
        data-sessions-row={session.id}
        aria-label={`${title} · ${t("shell:sessions.open")}`}
        onClick={p.onOpen}
        className="dm-press-row flex h-full min-w-0 flex-1 items-center rounded-lg pr-[15rem] pl-3 text-left outline-none hover:bg-secondary/45 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <AgentIconById id={session.agent} className="mr-2 size-4 text-muted-foreground" />
        {badge ? (
          <span className="mr-2 flex shrink-0 items-center">
            {BADGES[badge]}
            <span className="sr-only">{t(`chat:status.${badge}`)}</span>
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-body text-foreground">{title}</span>
      </button>
      {/* 项目名一直在；右边一格平时是时间，悬停时淡出换成两个按钮；触屏设备常显按钮并隐藏时间避免重叠 */}
      <span className="pointer-events-none absolute right-[6.5rem] max-w-32 truncate text-caption text-muted-foreground">
        {project?.name ?? t("shell:sessions.noProject")}
      </span>
      <span
        aria-hidden
        className="pointer-events-none absolute right-3 w-[5.5rem] truncate text-right text-caption text-muted-foreground tabular-nums transition-opacity duration-(--dur-1) group-focus-within/row:opacity-0 group-hover/row:opacity-0 [@media(hover:none),(pointer:coarse)]:hidden"
      >
        {archived ? t("shell:sessions.archivedAt", { time }) : time}
      </span>
      <span className="dm-hover-reveal absolute right-2 flex items-center gap-1 opacity-0 transition-opacity duration-(--dur-1) group-focus-within/row:opacity-100 group-hover/row:opacity-100">
        <Tip label={archiveLabel}>
          <button
            type="button"
            aria-label={archiveLabel}
            data-sessions-archive={session.id}
            onClick={() => p.onArchive(!archived)}
            className={ROW_BTN}
          >
            {archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
          </button>
        </Tip>
        <span aria-hidden className="h-3.5 w-px bg-border" />
        <Tip label={t("shell:sessions.delete")}>
          <button
            type="button"
            aria-label={t("shell:sessions.delete")}
            onClick={p.onDelete}
            className={cn(ROW_BTN, "hover:bg-destructive/12 hover:text-destructive")}
          >
            <Trash2 className="size-4" />
          </button>
        </Tip>
      </span>
    </li>
  );
}

/** 相对时间每 30 秒刷一次 */
function useClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
