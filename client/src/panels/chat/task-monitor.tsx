import { OctagonX } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { TaskNode } from "../../../../server/src/contract/chat/tree.ts";
import { stopTaskTree } from "../../api/dispatch.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { Collapse, OpenChevron } from "../../components/collapse.tsx";
import { LoadFailed } from "../../components/load-failed.tsx";
import { useOpenPanel } from "../../components/shell/shell-context.ts";
import { TipButton } from "../../components/tooltip.tsx";
import { useAction } from "../../hooks/use-action.ts";
import { useMinuteClock } from "../../hooks/use-clock.ts";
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

/**
 * 任务总览（adr-026 2026-12-15 补记，product.md 第 145 条）：对话工作台里的一个视图，和文件树、预览一样停靠在对话边上。
 * 这个对话所在那棵派遣树里每个进程一行——名称、运行时间、上下文占用、状态点；进行中的在上，已完成的折叠在下。
 * 点一行打开那个对话。入口是对话顶栏的视图开关（和文件树排在一起，窄了收进下拉）。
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
  const { tree, failed, retrying, retry } = useTaskTree(sessionId);
  const now = useMinuteClock();
  const [doneOpen, setDoneOpen] = useState(false);
  // 「全部停下」先问一句（后果要主人拍板，按钮写字）；几秒没点就收回去
  const [arming, setArming] = useState(false);
  useEffect(() => {
    if (!arming) return;
    const id = setTimeout(() => setArming(false), 6000);
    return () => clearTimeout(id);
  }, [arming]);
  const stopAll = useAction(stopTaskTree);

  if (failed) return <LoadFailed onRetry={retry} busy={retrying} />;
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
  // 还在干的下级（不算主对话自己）：有才给「全部停下」
  const helpers = active.filter((r) => r.depth > 0).length;
  const open = (id: string) => openPanel(chatPanelId(id));
  const row = (r: TaskRow) => (
    <MonitorRow key={r.node.id} node={r.node} now={now} current={r.node.id === sessionId} onOpen={open} />
  );

  return (
    <div className="flex h-full flex-col overflow-y-auto overscroll-contain p-2">
      {helpers > 0 ? (
        <div data-monitor-stop-bar="" className="flex h-8 items-center justify-end gap-1.5 px-1 pb-1">
          {arming ? (
            <>
              <span className="mr-auto pl-1 text-2xs text-muted-foreground">
                {t("dispatch:monitor.stopAllAsk", { count: helpers })}
              </span>
              <Button size="xs" variant="ghost" onClick={() => setArming(false)}>
                {t("dispatch:monitor.stopAllCancel")}
              </Button>
              <Button
                size="xs"
                variant="destructive"
                data-monitor-stop-confirm=""
                disabled={stopAll.pending}
                onClick={() => {
                  setArming(false);
                  void stopAll.run(tree.id);
                }}
              >
                {t("dispatch:monitor.stopAllConfirm")}
              </Button>
            </>
          ) : (
            <TipButton
              label={t("dispatch:monitor.stopAll", { count: helpers })}
              variant="ghost"
              size="icon-xs"
              data-monitor-stop=""
              onClick={() => setArming(true)}
              className="shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
            >
              <OctagonX />
            </TipButton>
          )}
        </div>
      ) : null}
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
            <OpenChevron open={doneOpen} className="size-3 shrink-0" />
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
