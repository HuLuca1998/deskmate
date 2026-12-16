import { ArrowUpRight, ChevronRight, ListTree, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { TaskNode } from "../../../../server/src/contract/chat/tree.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { Collapse } from "../../components/collapse.tsx";
import { useOpenPanel } from "../../components/shell/shell-context.ts";
import { useTaskTree } from "../../hooks/use-dispatch.ts";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId } from "./chat-panels.ts";
import { cleanSessionTitle } from "./notice.ts";
import {
  flattenTasks,
  hasTaskOverview,
  isActiveTask,
  type NodeBadge,
  nodeBadge,
  nodeRuntime,
  type TaskRow,
} from "./task-tree.ts";
import { showWhenReady } from "./workbench/bus.ts";
import { TASKS_VIEW } from "./workbench/views.ts";

/**
 * 任务总览（adr-026 2026-12-15 补记，product.md 第 145 条）：对话工作台里的一个视图，和文件树、预览一样停靠在对话边上。
 * 这个对话所在那棵派遣树里每个进程一行——名称、运行时间、上下文占用、状态点；进行中的在上，已完成的折叠在下。
 * 点一行打开那个对话。对话顶上的 MonitorStrip 是它的入口。
 * token：各家 agent 不报累计 token（adr-026 §2.1），只拿得到上下文占用，所以这一列是上下文用量（用户 2026-12-15 选的）。
 */

const DOT: Record<NodeBadge, string> = {
  waiting: "bg-warn",
  working: "bg-primary",
  done: "bg-ok",
  failed: "bg-destructive",
  exhausted: "bg-warn",
  stopped: "bg-muted-foreground",
};

/** 上下文占用的 token 量，格式化成 k */
const tokens = (n: number): string => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));

/** 运行时间每 30 秒走一次：跑着的进程计时要动，又不值得每秒重画 */
function useClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function MonitorRow({
  node,
  now,
  current,
  onOpen,
}: {
  node: TaskNode;
  now: number;
  current: boolean;
  onOpen(id: string): void;
}) {
  const badge = nodeBadge(node);
  const title = cleanSessionTitle(node.title, { step: node.step, role: node.role, latest: node.latest });
  return (
    <button
      type="button"
      data-monitor-row={node.id}
      data-monitor-badge={badge}
      data-monitor-current={current ? "" : undefined}
      aria-current={current ? "true" : undefined}
      onClick={() => onOpen(node.id)}
      className={cn(
        "dm-press-row grid w-full grid-cols-[1fr_auto_auto] items-center gap-3 rounded-md px-2 py-1.5 text-left outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        current && "bg-secondary/50",
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className={cn("size-2 shrink-0 rounded-full", DOT[badge])} aria-hidden />
        {node.role ? (
          <span className="max-w-28 shrink-0 truncate rounded bg-secondary px-1.5 py-0.5 font-mono text-2xs font-medium text-foreground">
            {node.role}
          </span>
        ) : null}
        <AgentIconById id={node.agent} className="size-3 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-xs text-foreground">{title}</span>
      </span>
      <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
        {nodeRuntime(node, now) ?? ""}
      </span>
      <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
        {node.usage ? tokens(node.usage.used) : ""}
      </span>
    </button>
  );
}

export function TaskMonitorPanel({ sessionId }: { sessionId: string }) {
  const { t } = useT();
  const openPanel = useOpenPanel();
  const { tree } = useTaskTree(sessionId);
  const now = useClock();
  const [doneOpen, setDoneOpen] = useState(false);

  if (!hasTaskOverview(tree)) {
    return (
      <div className="grid h-full place-items-center p-6 text-center text-caption text-muted-foreground">
        {t("dispatch:monitor.empty")}
      </div>
    );
  }

  const rows: TaskRow[] = [];
  flattenTasks(tree, 0, rows);
  const active = rows.filter((r) => isActiveTask(r.node));
  const done = rows.filter((r) => !isActiveTask(r.node));
  const open = (id: string) => openPanel(chatPanelId(id));
  const row = (r: TaskRow) => (
    <MonitorRow key={r.node.id} node={r.node} now={now} current={r.node.id === sessionId} onOpen={open} />
  );

  return (
    <div className="flex h-full flex-col overflow-y-auto overscroll-contain p-2">
      <div className="grid grid-cols-[1fr_auto_auto] gap-3 px-2 pb-1 text-2xs text-muted-foreground">
        <span>{t("dispatch:monitor.name")}</span>
        <span className="text-right">{t("dispatch:monitor.runtime")}</span>
        <span className="text-right">{t("dispatch:monitor.context")}</span>
      </div>
      <div className="flex flex-col">{active.map(row)}</div>
      {done.length > 0 ? (
        <div className="mt-1 border-t border-border/70 pt-1">
          <button
            type="button"
            data-monitor-done-toggle=""
            aria-expanded={doneOpen}
            onClick={() => setDoneOpen((v) => !v)}
            className="dm-press-row flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-2xs text-muted-foreground outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <ChevronRight
              className={cn("size-3 shrink-0 transition-transform duration-(--dur-1)", doneOpen && "rotate-90")}
              aria-hidden
            />
            <span>{t("dispatch:monitor.done", { count: done.length })}</span>
          </button>
          <Collapse open={doneOpen}>
            <div className="flex flex-col opacity-80">{done.map(row)}</div>
          </Collapse>
        </div>
      ) : null}
    </div>
  );
}

/** 对话顶上的入口条：一行概要，点开在这个对话的工作台里打开任务总览 */
export function MonitorStrip({ sessionId }: { sessionId: string }) {
  const { t } = useT();
  const { tree } = useTaskTree(sessionId);
  if (!hasTaskOverview(tree)) return null;

  const rows: TaskRow[] = [];
  flattenTasks(tree, 0, rows);
  const working = rows.filter((r) => r.depth > 0 && isActiveTask(r.node)).length;
  const finished = rows.filter((r) => r.depth > 0 && !isActiveTask(r.node)).length;

  return (
    <button
      type="button"
      data-monitor-strip=""
      onClick={() => showWhenReady(sessionId, TASKS_VIEW.key)}
      className="dm-press-row flex shrink-0 items-center gap-2 border-b border-border bg-surface-tool/85 px-3 py-1.5 text-left text-xs outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <ListTree className="size-3.5 shrink-0 text-primary-text" aria-hidden />
      <span className="font-medium text-foreground">{t("dispatch:monitor.title")}</span>
      {working > 0 ? (
        <span className="inline-flex items-center gap-1 rounded bg-primary-soft px-1.5 py-0.5 text-caption font-medium text-primary-text">
          <LoaderCircle className="size-3 animate-spin" aria-hidden />
          {t("dispatch:monitor.working", { count: working })}
        </span>
      ) : null}
      {finished > 0 ? (
        <span className="rounded bg-ok-soft px-1.5 py-0.5 text-caption font-medium text-ok">
          {t("dispatch:monitor.finished", { count: finished })}
        </span>
      ) : null}
      <ArrowUpRight className="ml-auto size-3.5 shrink-0 text-muted-foreground opacity-70" aria-hidden />
    </button>
  );
}
