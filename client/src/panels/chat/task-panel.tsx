import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Check,
  ChevronRight,
  Circle,
  GitBranch,
  ListTree,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { placeChildren, progressOf, type TaskNode } from "../../../../server/src/contract/chat/tree.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { Collapse } from "../../components/collapse.tsx";
import { useOpenPanel } from "../../components/shell/shell-context.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId, percent } from "./chat-panels.ts";
import { cleanSessionTitle } from "./notice.ts";
import { attentionNodes, hasTaskOverview, type NodeBadge, nodeBadge, nodePlanProgress } from "./task-tree.ts";

/**
 * 任务面板（adr-026 §3.11，product.md 第 128 条）：
 * 贴在对话正文顶上的汇总条 + 可折叠多层任务树。没派过下级也没报过计划时不占地方；
 * 顶上汇总整棵树的计划进度与下级状态；等答复与异常下级跨层置顶提醒；
 * 主对话的每一步下面挂着对应下级（placeChildren），点任意下级可打开它的完整对话。
 */

const BADGE_STYLE: Record<NodeBadge, string> = {
  waiting: "bg-warn-soft text-warn ring-warn-border",
  working: "bg-primary-soft text-primary-text ring-primary-border",
  done: "bg-ok-soft text-ok ring-ok-border",
  failed: "bg-destructive-soft text-destructive ring-destructive-border",
  exhausted: "bg-warn-soft text-warn ring-warn-border",
  stopped: "bg-secondary text-muted-foreground ring-border",
};

function StepIcon({ status }: { status: TaskNode["plan"][number]["status"] }) {
  if (status === "completed") return <Check className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />;
  if (status === "in_progress")
    return <LoaderCircle className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary" aria-hidden />;
  return <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
}

function SubAgentNode({
  node,
  currentSessionId,
  depth,
  onOpen,
}: {
  node: TaskNode;
  currentSessionId: string;
  depth: number;
  onOpen(id: string): void;
}) {
  const { t } = useT();
  const hasNested = node.plan.length > 0 || node.children.length > 0 || Boolean(node.latest);
  // 默认展开两层（adr-026 §3.11）：depth 1（主对话直接下级）有计划或再派下级时默认展开
  const [open, setOpen] = useState(depth <= 1 && (node.plan.length > 0 || node.children.length > 0));
  const badge = nodeBadge(node);
  const plan = nodePlanProgress(node);
  const placed = placeChildren(node);
  const isCurrent = node.id === currentSessionId;
  const badgeLabel = badge === "waiting" ? t("dispatch:tasks.waiting") : t(`dispatch:roles.job.${badge}`);

  return (
    <div
      data-task-node={node.id}
      data-task-badge={badge}
      className={cn(
        "flex flex-col rounded-lg bg-card ring-1 ring-inset",
        isCurrent ? "ring-primary-border bg-primary-soft/20" : "ring-border",
        node.archived && "opacity-75",
      )}
    >
      <div className="flex items-start gap-1.5 px-2 py-1.5">
        {hasNested ? (
          <Tip label={t(open ? "dispatch:tasks.collapseNode" : "dispatch:tasks.expandNode")}>
            <button
              type="button"
              data-task-toggle={node.id}
              aria-expanded={open}
              aria-label={t(open ? "dispatch:tasks.collapseNode" : "dispatch:tasks.expandNode")}
              onClick={() => setOpen((v) => !v)}
              className="dm-press-icon dm-touch-target mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight
                className={cn("size-3.5 transition-transform duration-(--dur-1)", open && "rotate-90")}
                aria-hidden
              />
            </button>
          </Tip>
        ) : (
          <span aria-hidden className="mt-0.5 size-5 shrink-0" />
        )}

        <Tip label={t("dispatch:tasks.openChat")} side="top">
          <button
            type="button"
            data-task-open={node.id}
            onClick={() => onOpen(node.id)}
            className="dm-press-row flex min-w-0 flex-1 flex-col gap-1 rounded-md px-1 py-0.5 text-left outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {node.reviewer ? (
                <span className="inline-flex items-center gap-1 rounded bg-info-soft px-1.5 py-0.5 text-2xs font-medium text-info ring-1 ring-inset ring-info-border">
                  <ShieldCheck className="size-3 shrink-0" aria-hidden />
                  <span>{t("dispatch:tasks.reviewer")}</span>
                </span>
              ) : node.role ? (
                <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-2xs font-medium text-foreground">
                  {node.role}
                </span>
              ) : null}

              <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
                <AgentIconById id={node.agent} className="size-3 shrink-0" />
                <span>{node.agent}</span>
              </span>

              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium ring-1 ring-inset",
                  BADGE_STYLE[badge],
                )}
              >
                {badge === "working" ? <LoaderCircle className="size-2.5 animate-spin" aria-hidden /> : null}
                <span>{badgeLabel}</span>
              </span>

              {node.archived ? (
                <span className="inline-flex items-center gap-0.5 rounded bg-secondary px-1.5 py-0.5 text-2xs text-muted-foreground ring-1 ring-inset ring-border">
                  <Archive className="size-2.5" aria-hidden />
                  <span>{t("dispatch:tasks.archived")}</span>
                </span>
              ) : null}

              {plan.total > 0 ? (
                <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                  {t("dispatch:tasks.planProgress", plan)}
                </span>
              ) : null}

              {node.branch ? (
                <span className="inline-flex max-w-36 items-center gap-0.5 truncate rounded bg-secondary/60 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
                  <GitBranch className="size-2.5 shrink-0" aria-hidden />
                  <span className="truncate">{node.branch}</span>
                </span>
              ) : null}

              {node.usage && node.usage.size > 0 ? (
                <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                  {percent(node.usage.used, node.usage.size)}%
                </span>
              ) : null}

              {isCurrent ? (
                <span className="rounded bg-primary-soft px-1.5 py-0.5 text-2xs font-medium text-primary-text">
                  {t("dispatch:tasks.current")}
                </span>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                {cleanSessionTitle(node.title, { step: node.step, role: node.role, latest: node.latest })}
              </span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground opacity-70" aria-hidden />
            </div>
          </button>
        </Tip>
      </div>

      {hasNested ? (
        <Collapse open={open}>
          <div className="flex flex-col gap-2 border-t border-border/70 px-3 py-2 pl-7">
            {node.latest ? (
              <p className="m-0 line-clamp-2 text-caption leading-relaxed text-muted-foreground select-text">
                {node.latest}
              </p>
            ) : null}

            {node.plan.length > 0 ? (
              <PlanStepsList
                plan={node.plan}
                stepChildren={placed.steps}
                currentSessionId={currentSessionId}
                depth={depth + 1}
                onOpen={onOpen}
              />
            ) : null}

            {placed.loose.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                {placed.loose.map((child) => (
                  <SubAgentNode
                    key={child.id}
                    node={child}
                    currentSessionId={currentSessionId}
                    depth={depth + 1}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </Collapse>
      ) : null}
    </div>
  );
}

function PlanStepsList({
  plan,
  stepChildren,
  currentSessionId,
  depth,
  onOpen,
}: {
  plan: TaskNode["plan"];
  stepChildren: TaskNode[][];
  currentSessionId: string;
  depth: number;
  onOpen(id: string): void;
}) {
  return (
    <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
      {plan.map((step, i) => {
        const kids = stepChildren[i] ?? [];
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: 计划每次整份重报，下标即步骤次序
          <li key={i} className="flex flex-col gap-1.5">
            <div className="flex items-start gap-2 text-xs">
              <StepIcon status={step.status} />
              <span
                className={cn(
                  "min-w-0 flex-1 break-words select-text",
                  step.status === "completed" && "text-muted-foreground line-through decoration-muted-foreground/40",
                  step.status === "pending" && "text-muted-foreground",
                  step.status === "in_progress" && "font-medium text-foreground",
                )}
              >
                {step.content}
              </span>
            </div>
            {kids.length > 0 ? (
              <div className="ml-4 flex flex-col gap-1.5 border-l border-border pl-2.5">
                {kids.map((child) => (
                  <SubAgentNode
                    key={child.id}
                    node={child}
                    currentSessionId={currentSessionId}
                    depth={depth}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

export function TaskPanel({ tree, currentSessionId }: { tree: TaskNode | null; currentSessionId: string }) {
  const { t } = useT();
  const openPanel = useOpenPanel();
  const [open, setOpen] = useState(false);

  if (!hasTaskOverview(tree)) return null;

  const progress = progressOf(tree);
  const placed = placeChildren(tree);
  const urgent = attentionNodes(tree);
  const ratio = progress.total > 0 ? progress.done / progress.total : 0;
  const openChat = (id: string) => openPanel(chatPanelId(id));

  return (
    <section
      data-task-overview=""
      aria-label={t("dispatch:tasks.title")}
      className="relative shrink-0 border-b border-border bg-surface-tool/85"
    >
      {progress.total > 0 ? (
        <i
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-0.5 origin-left bg-primary transition-transform duration-(--dur-3) ease-(--ease-out-soft)"
          style={{ transform: `scaleX(${ratio})` }}
        />
      ) : null}

      <button
        type="button"
        data-task-strip=""
        aria-expanded={open}
        aria-label={t(open ? "dispatch:tasks.collapse" : "dispatch:tasks.expand")}
        onClick={() => setOpen((v) => !v)}
        className="dm-press-row flex w-full flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2 text-left text-xs outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--dur-1)",
            open && "rotate-90",
          )}
          aria-hidden
        />
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <ListTree className="size-3.5 shrink-0 text-primary-text" aria-hidden />
          <span>{t("dispatch:tasks.title")}</span>
        </span>

        {progress.total > 0 ? (
          <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-caption text-foreground tabular-nums">
            {t("dispatch:tasks.steps", { done: progress.done, total: progress.total })}
          </span>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
          {progress.working > 0 ? (
            <span className="inline-flex items-center gap-1 rounded bg-primary-soft px-1.5 py-0.5 text-caption font-medium text-primary-text ring-1 ring-inset ring-primary-border">
              <LoaderCircle className="size-3 animate-spin" aria-hidden />
              <span>{t("dispatch:tasks.working", { count: progress.working })}</span>
            </span>
          ) : null}
          {progress.finished > 0 ? (
            <span className="rounded bg-ok-soft px-1.5 py-0.5 text-caption font-medium text-ok ring-1 ring-inset ring-ok-border">
              {t("dispatch:tasks.finished", { count: progress.finished })}
            </span>
          ) : null}
          {progress.troubled > 0 ? (
            <span className="rounded bg-destructive-soft px-1.5 py-0.5 text-caption font-medium text-destructive ring-1 ring-inset ring-destructive-border">
              {t("dispatch:tasks.troubled", { count: progress.troubled })}
            </span>
          ) : null}
        </div>

        {urgent.length > 0 ? (
          <span className="ml-auto inline-flex items-center gap-1 rounded bg-warn-soft px-1.5 py-0.5 text-caption font-medium text-warn ring-1 ring-inset ring-warn-border">
            <AlertTriangle className="size-3 shrink-0" aria-hidden />
            <span>{t("dispatch:tasks.attention", { count: urgent.length })}</span>
          </span>
        ) : null}
      </button>

      <Collapse open={open}>
        <div
          data-task-panel=""
          className="max-h-[46dvh] overflow-y-auto overscroll-contain border-t border-border/80 bg-background/70 px-3 py-3"
        >
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-3">
            {urgent.length > 0 ? (
              <div
                data-task-attention=""
                className="flex flex-col gap-1.5 rounded-xl bg-warn-soft/50 p-2.5 ring-1 ring-inset ring-warn-border"
              >
                <div className="flex items-center gap-1.5 text-caption font-semibold text-warn">
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                  <span>{t("dispatch:tasks.attention", { count: urgent.length })}</span>
                </div>
                <div className="flex flex-col gap-1">
                  {urgent.map(({ node, badge }) => (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => openChat(node.id)}
                      className="dm-press-row flex items-center justify-between gap-2 rounded-md bg-card/85 px-2 py-1 text-left text-xs outline-none ring-1 ring-inset ring-border hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={cn(
                            "shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium ring-1 ring-inset",
                            BADGE_STYLE[badge],
                          )}
                        >
                          {badge === "waiting"
                            ? t("dispatch:tasks.attentionWaiting")
                            : t(`dispatch:roles.job.${badge}`)}
                        </span>
                        {node.role ? (
                          <span className="shrink-0 font-mono text-2xs text-muted-foreground">{node.role}</span>
                        ) : null}
                        <span className="min-w-0 truncate text-foreground">
                          {cleanSessionTitle(node.title, { step: node.step, role: node.role, latest: node.latest })}
                        </span>
                      </span>
                      <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {tree.plan.length > 0 ? (
              <div className="flex flex-col gap-2">
                <span className="text-caption font-medium text-muted-foreground">{t("dispatch:tasks.rootPlan")}</span>
                <PlanStepsList
                  plan={tree.plan}
                  stepChildren={placed.steps}
                  currentSessionId={currentSessionId}
                  depth={1}
                  onOpen={openChat}
                />
              </div>
            ) : null}

            {placed.loose.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-caption font-medium text-muted-foreground">{t("dispatch:tasks.loose")}</span>
                <div className="flex flex-col gap-1.5">
                  {placed.loose.map((child) => (
                    <SubAgentNode
                      key={child.id}
                      node={child}
                      currentSessionId={currentSessionId}
                      depth={1}
                      onOpen={openChat}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </Collapse>
    </section>
  );
}
