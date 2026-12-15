import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  CirclePause,
  ListTodo,
  LoaderCircle,
} from "lucide-react";
import { createContext, useContext, useState } from "react";
import { cn } from "@/lib/utils";
import type { PlanEntry } from "../../../../server/src/contract/chat/events.ts";
import { Collapse } from "../../components/collapse.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { planProgress } from "./chat-panels.ts";

/** agent 的计划（ACP plan）：对话里的卡片，和这一轮还在跑时钉在输入框上方的那张 */

/** 这一轮还在不在跑：停了以后「进行中」那步不再转圈，标成停在这儿（找茬 C04） */
export const PlanLive = createContext(true);

export function PlanStepIcon({ status }: { status: PlanEntry["status"] }) {
  const live = useContext(PlanLive);
  const { t } = useT();
  // 只有「正在做」的那步是前景色，其余退到次要色：一张卡上不同时出现绿勾、强调色转圈两种颜色
  if (status === "completed") return <Check className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
  if (status === "in_progress" && live)
    return <LoaderCircle className="mt-0.5 size-3.5 shrink-0 animate-spin text-foreground/70" aria-hidden />;
  if (status === "in_progress")
    return (
      <Tip label={t("chat:plan.stopped")}>
        <CirclePause className="mt-0.5 size-3.5 shrink-0 text-warn" aria-label={t("chat:plan.stopped")} />
      </Tip>
    );
  return <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
}

function Entries({ entries }: { entries: readonly PlanEntry[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-body">
      {entries.map((e, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 计划每次整张换，位置就是身份
        <li key={i} className="flex items-start gap-2">
          <PlanStepIcon status={e.status} />
          <span
            className={cn(
              "min-w-0 break-words select-text",
              e.status === "completed" && "text-muted-foreground line-through decoration-muted-foreground/40",
              e.status === "pending" && "text-muted-foreground",
              e.status === "in_progress" && "text-foreground",
            )}
          >
            {e.content}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * 对话里的计划：照 AI Elements 官网——一行「计划 · 3/3 已完成 ⌄」，点开是挂在左边一条细竖线下的各步，
 * 不套卡片；做完的用圆圈勾，不划删除线
 */
export function Plan({ entries }: { entries: readonly PlanEntry[] }) {
  const { t } = useT();
  const [open, setOpen] = useState(true);
  const { done, total } = planProgress(entries);
  const label = t(open ? "chat:plan.collapse" : "chat:plan.expand");
  return (
    <section data-plan aria-label={t("chat:plan.title")} className="flex flex-col gap-2">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-fit items-center gap-2 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ListTodo className="size-4" aria-hidden />
        <span className="text-foreground">{t("chat:plan.title")}</span>
        <span className="tabular-nums">{t("chat:plan.done", { done, total })}</span>
        <ChevronDown
          className={cn("size-4 transition-transform duration-(--dur-1)", !open && "-rotate-90")}
          aria-hidden
        />
      </button>
      <Collapse open={open}>
        <ul className="m-0 ml-2 flex list-none flex-col gap-1.5 border-l border-border py-0.5 pl-4 text-sm">
          {entries.map((e, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 计划每次整张换，位置就是身份
            <li key={i} className="flex items-start gap-2 text-muted-foreground">
              {e.status === "completed" ? (
                <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
              ) : (
                <PlanStepIcon status={e.status} />
              )}
              <span className={cn("min-w-0 break-words select-text", e.status === "in_progress" && "text-foreground")}>
                {e.content}
              </span>
            </li>
          ))}
        </ul>
      </Collapse>
    </section>
  );
}

/**
 * 钉在输入框上方：任务长了往下滚也看得见进度（标题行的「1/5」），
 * 点标题行收起成一行，只留眼下在做的那项
 */
export function PinnedPlan({ entries }: { entries: readonly PlanEntry[] }) {
  const { t } = useT();
  const [open, setOpen] = useState(true);
  const { done, total, current } = planProgress(entries);
  const label = t(open ? "chat:plan.collapse" : "chat:plan.expand");
  return (
    <div data-pinned-plan className="shrink-0 px-4 pt-2">
      <section
        aria-label={t("chat:plan.title")}
        className="relative mx-auto w-full max-w-[760px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-hidden rounded-xl bg-card shadow-[inset_0_0_0_1px_var(--group-ring)]"
      >
        <Tip label={label}>
          <button
            type="button"
            aria-label={label}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="dm-press-row flex w-full items-center gap-2 px-3 py-2 text-left text-xs outline-none hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 opacity-50 transition-transform duration-(--dur-1)",
                open && "rotate-90",
              )}
              aria-hidden
            />
            <span className="shrink-0 font-medium">{t("chat:plan.title")}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {done}/{total}
            </span>
            {!open && current ? (
              <span className="min-w-0 truncate text-muted-foreground">{current.content}</span>
            ) : null}
          </button>
        </Tip>
        <Collapse open={open}>
          <div className="max-h-40 overflow-y-auto overscroll-contain px-3 pb-2.5 pl-8.5">
            <Entries entries={entries} />
          </div>
        </Collapse>
      </section>
    </div>
  );
}
