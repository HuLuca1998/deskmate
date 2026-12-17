import {
  ArrowUpRight,
  CornerDownLeft,
  Eye,
  Hourglass,
  IdCard,
  ListTree,
  LoaderCircle,
  type LucideIcon,
  MessageSquare,
  PauseCircle,
  Send,
  Square,
  Star,
  Target,
  UserPlus,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Dispatch, DispatchItem } from "../../../../server/src/contract/chat/dispatch-view.ts";
import { Collapse } from "../../components/collapse.tsx";
import { useOpenPanel } from "../../components/shell/shell-context.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useSessionMeta } from "../../hooks/use-chat.ts";
import { type Translate, useT } from "../../i18n/use-t.ts";
import { chatPanelId } from "./chat-panels.ts";

/**
 * 派遣卡片（adr-026 2026-12-15 补记，product.md 第 145 条）：内核派遣工具的调用画成看得懂的样子。
 * - 涉及某个下级的动作（派出、等回结果、评分、发话…）是一张卡：动作、角色、摘要、评分、「打开子对话」；
 *   等回结果的那张逐个列出交回来的下级和它们最后说的话。
 * - 列角色、报计划这类收在工具组里，一行带过（compact）。
 * 原始参数和结果由外面（McpToolRow）传进来，点开看。
 */

const ICON: Record<Dispatch["action"], LucideIcon> = {
  start: Send,
  report: ListTree,
  rate: Star,
  stop: Square,
  pause: PauseCircle,
  message: MessageSquare,
  answer: CornerDownLeft,
  peek: Eye,
  list: Users,
  roles: IdCard,
  role_new: UserPlus,
  wait: Hourglass,
  goal: Target,
};

const JOB_STATES = new Set(["working", "done", "failed", "exhausted", "stopped"]);

/** 下级的结果或状态 → 徽标文字和色调；认不出的不显示 */
function statusOf(t: Translate, status: string | undefined): { label: string; tone: string } | undefined {
  if (status === undefined) return undefined;
  if (status === "needs_decision" || status === "needs_answer")
    return { label: t("dispatch:tasks.waiting"), tone: "bg-warn-soft text-warn ring-warn-border" };
  if (!JOB_STATES.has(status)) return undefined;
  const tone =
    status === "done"
      ? "bg-ok-soft text-ok ring-ok-border"
      : status === "working"
        ? "bg-primary-soft text-primary-text ring-primary-border"
        : status === "failed"
          ? "bg-destructive-soft text-destructive ring-destructive-border"
          : "bg-secondary text-muted-foreground ring-border";
  return { label: t(`dispatch:roles.job.${status}`), tone };
}

function RoleTag({ role }: { role: string }) {
  return (
    <span className="max-w-40 shrink-0 truncate rounded bg-secondary px-1.5 py-0.5 font-mono text-2xs font-medium text-foreground">
      {role}
    </span>
  );
}

function OpenChat({ session }: { session: string }) {
  const { t } = useT();
  const openPanel = useOpenPanel();
  const label = t("dispatch:card.openChat");
  return (
    <Tip label={label}>
      <button
        type="button"
        data-dispatch-open={session}
        aria-label={label}
        onClick={() => openPanel(chatPanelId(session))}
        className="dm-press-icon grid size-6 shrink-0 place-items-center rounded-md text-primary-text outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowUpRight className="size-3.5" aria-hidden />
      </button>
    </Tip>
  );
}

function ItemRow({ item }: { item: DispatchItem }) {
  const { t } = useT();
  const status = statusOf(t, item.status);
  return (
    <li data-dispatch-item={item.session} className="flex items-start gap-1.5 py-1">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {item.role ? <RoleTag role={item.role} /> : null}
          {status ? (
            <span className={cn("rounded px-1.5 py-0.5 text-2xs font-medium ring-1 ring-inset", status.tone)}>
              {status.label}
            </span>
          ) : null}
        </div>
        {item.text ? (
          <p className="m-0 line-clamp-3 text-caption leading-relaxed text-muted-foreground select-text">{item.text}</p>
        ) : null}
      </div>
      <OpenChat session={item.session} />
    </li>
  );
}

export function DispatchCard({
  dispatch,
  running,
  compact,
  rawToggle,
  raw,
  showRaw,
}: {
  dispatch: Dispatch;
  /** 调用还没结束 */
  running: boolean;
  /** 收在工具组里：一行带过 */
  compact: boolean;
  rawToggle: ReactNode;
  raw: ReactNode;
  showRaw: boolean;
}) {
  const { t } = useT();
  const { action, session, text, score, items, status } = dispatch;
  // 卡片记的是调用那一刻；角色缺了（评分、停止这些只带下级 id）、派出的下级现在干到哪了，都按 id 去清单里现查
  const helper = useSessionMeta(session);
  const role = dispatch.role ?? helper?.role;
  const Icon = running ? LoaderCircle : ICON[action];
  const label = t(`dispatch:card.action.${action}`);
  // 派遣卡跟着下级当前的状态走（在干 / 已完成 / 出错…），不停在派出那一刻
  const badge = statusOf(t, status ?? (action === "start" ? helper?.job : undefined));

  if (compact) {
    return (
      <div data-dispatch-card={action} data-dispatch-compact="" className="min-w-0">
        <div className="flex h-7 min-w-0 items-center gap-2 px-1.5 text-body text-muted-foreground">
          <Icon className={cn("size-3.5 shrink-0 opacity-70", running && "animate-spin")} aria-hidden />
          <span className="shrink-0 text-foreground/85">{label}</span>
          {role ? <RoleTag role={role} /> : null}
          {text ? <span className="min-w-0 flex-1 truncate text-caption">{text}</span> : <span className="flex-1" />}
          {session ? <OpenChat session={session} /> : null}
          {rawToggle}
        </div>
        <Collapse open={showRaw}>
          <div className="pt-0.5 pb-1.5 pl-6">{raw}</div>
        </Collapse>
      </div>
    );
  }

  return (
    <div
      data-dispatch-card={action}
      data-dispatch-running={running ? "" : undefined}
      data-dispatch-status={status ?? (action === "start" ? helper?.job : undefined)}
      className="flex flex-col gap-1 rounded-lg bg-card px-2.5 py-2 ring-1 ring-inset ring-border"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Icon className={cn("size-3.5 shrink-0 text-primary-text", running && "animate-spin")} aria-hidden />
        <span className="text-xs font-medium text-foreground">{label}</span>
        {role ? <RoleTag role={role} /> : null}
        {badge ? (
          <span className={cn("rounded px-1.5 py-0.5 text-2xs font-medium ring-1 ring-inset", badge.tone)}>
            {badge.label}
          </span>
        ) : null}
        {score !== undefined ? (
          <span
            data-dispatch-score={score}
            className="inline-flex items-center gap-0.5 text-2xs font-medium text-foreground tabular-nums"
          >
            <Star className="size-3 shrink-0 text-warn" aria-hidden />
            <span aria-hidden>{score}</span>
            <span className="sr-only">{t("dispatch:card.scoreLabel", { score })}</span>
          </span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {session ? <OpenChat session={session} /> : null}
          {rawToggle}
        </span>
      </div>
      {text ? (
        <p className="m-0 line-clamp-2 text-caption leading-relaxed text-muted-foreground select-text">{text}</p>
      ) : null}
      {action === "wait" && !running ? (
        items && items.length > 0 ? (
          <ul className="m-0 flex list-none flex-col divide-y divide-border/60 p-0">
            {items.map((item, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 同一个下级可能在一次等待里交回两条（交活前先问过一次）
              <ItemRow key={`${item.session}-${i}`} item={item} />
            ))}
          </ul>
        ) : (
          <p className="m-0 text-caption text-muted-foreground">{t("dispatch:card.waitEmpty")}</p>
        )
      ) : null}
      <Collapse open={showRaw}>
        <div className="pt-1">{raw}</div>
      </Collapse>
    </div>
  );
}
